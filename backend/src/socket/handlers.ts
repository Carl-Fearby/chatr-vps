import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { generateAIReply } from '../services/openai';
import { notifyVisitor } from '../services/visitorAlerts';
import { getAutoReplySettings, shouldSendAutoReply } from '../services/widgetAutoReply';
import {
  setPresence,
  getPresence,
  removePresence,
  setSocketMapping,
  getSocketId,
  removeSocketMapping,
  getAllOnlineUserIds,
  getMultiplePresences,
  invalidateConversationCache,
  PresenceData,
} from '../lib/redis';
import {
  getOrCreateConversation,
  acceptConversation,
  findConversation,
  getConnectedUserIds,
  getBlockBetween,
} from '../lib/conversation';
import { registerWidgetPanel } from './widgetPanels';
import { registerRPCHandlers } from './rpcHandlers';
import { clearWidgetDraft, setWidgetDraft } from './widgetDrafts';
import { getVisitorIp, resolveVisitorLocationAsync } from '../lib/visitorLocation';

interface AuthenticatedSocket extends Socket {
  userId?: string;
  username?: string;
  displayName?: string | null;
  profileImage?: string | null;
  isGuest?: boolean;
  isSupport?: boolean;
}

async function hasOnlineSupport(io: Server, supportUsers: { id: string }[]): Promise<boolean> {
  const rooms = io.sockets.adapter.rooms;
  const connected = supportUsers.filter((support) => {
    const room = rooms.get(`user:${support.id}`);
    return !!room && room.size > 0;
  });
  if (!connected.length) return false;
  const presences = await getMultiplePresences(connected.map((support) => support.id)).catch(() => []);
  return connected.some((_, index) => {
    const presence = presences[index];
    return !presence || presence.status === 'online';
  });
}

export function setupSocketHandlers(io: Server) {
  // Middleware for JWT authentication
  io.use(async (socket: AuthenticatedSocket, next) => {
    try {
      const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.split(' ')[1];

      if (!token) {
        console.warn('⚠️  WebSocket connection attempt without token');
        return next(new Error('Authentication error: No token provided'));
      }

      let decoded: { userId: string };
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key') as { userId: string };
      } catch (jwtError) {
        console.error('❌ JWT verification failed:', jwtError instanceof Error ? jwtError.message : 'Unknown error');
        return next(new Error('Authentication error: Invalid token'));
      }

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, username: true, email: true, profileImage: true, displayName: true, isGuest: true, isSupport: true, contactEmail: true, widgetContext: true }
      });

      if (!user) {
        console.warn(`⚠️  WebSocket auth failed: User ${decoded.userId} not found in database`);
        return next(new Error('Authentication error: User not found'));
      }

      socket.userId = user.id;
      socket.username = user.username;
      socket.displayName = user.displayName;
      socket.profileImage = user.profileImage;
      socket.isGuest = user.isGuest;
      socket.isSupport = user.isSupport;

      console.log(`✅ User authenticated via WebSocket: ${user.username} (${user.id})`);
      next();
    } catch (error) {
      console.error('❌ WebSocket auth error:', error);
      next(new Error('Authentication error: Invalid token'));
    }
  });

  io.on('connection', async (socket: AuthenticatedSocket) => {
    const userId = socket.userId!;
    const username = socket.username!;
    const displayName = socket.displayName ?? null;
    let profileImage = socket.profileImage ?? null;

    console.log(`🔌 User connected: ${username} (${socket.id})`);

    // Load the user's online-status preference from DB
    let hideOnlineStatus = false;
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { privacyOnlineStatus: true },
      });
      hideOnlineStatus = user ? user.privacyOnlineStatus === 'nobody' : false;
    } catch (e) {
      console.error('❌ Error loading privacyOnlineStatus:', e);
    }

    // Store user connection in Redis
    await setSocketMapping(userId, socket.id);
    await setPresence({
      userId,
      socketId: socket.id,
      status: 'online',
      lastSeen: new Date().toISOString(),
      hideOnlineStatus,
    });

    // Join user to their personal room
    socket.join(`user:${userId}`);

    // Route typing only between authenticated widget sessions and support.
    if (socket.isSupport && !socket.isGuest) socket.join('widget:support');
    if (socket.isGuest) {
      socket.join(`widget:guest:${userId}`);
      registerWidgetPanel(io, socket, userId);
    }
    let typingTarget: string | undefined;
    const stopWidgetTyping = () => {
      if (socket.isGuest) clearWidgetDraft(userId);
      if (typingTarget) io.to(typingTarget).emit('widget:typing', { userId, isTyping: false });
      typingTarget = undefined;
    };
    socket.on('widget:typing', (data: { guestId?: string; isTyping: boolean; text?: string }) => {
      if (typeof data?.isTyping !== 'boolean') return;
      if (!data.isTyping) return stopWidgetTyping();
      const target = socket.isGuest ? 'widget:support'
        : socket.isSupport && typeof data.guestId === 'string' && data.guestId.length <= 128
          ? `widget:guest:${data.guestId}` : undefined;
      if (!target) return;
      if (typingTarget !== target) stopWidgetTyping();
      typingTarget = target;
      const draftText = typeof data.text === 'string' ? data.text.slice(0, 1000) : '';
      if (socket.isGuest) setWidgetDraft(userId, draftText);
      // Draft text only travels from the visitor widget to support. Support
      // typing events go to the widget without text.
      io.to(target).emit('widget:typing', socket.isGuest
        ? { userId, isTyping: true, text: draftText }
        : { userId, isTyping: true });
    });
    socket.on('disconnecting', stopWidgetTyping);

    // Notify connected support users once when a new anonymous visitor session
    // first reaches the widget. Reconnects and page updates do not re-notify.
    if (socket.isGuest) {
      try {
        const guest = await prisma.user.findUnique({
          where: { id: userId },
          select: { displayName: true, contactEmail: true, widgetContext: true },
        });
        const context = guest?.widgetContext && typeof guest.widgetContext === 'object'
          ? guest.widgetContext as Record<string, any> : {};
        if (!context.visitorNotifiedAt) {
          const notifiedAt = new Date().toISOString();
          // Only one connection can claim a new guest, even across simultaneous tabs.
          const claimed = await prisma.$executeRaw`
            UPDATE "User"
            SET "widgetContext" = COALESCE(NULLIF("widgetContext", 'null'::jsonb), '{}'::jsonb)
              || jsonb_build_object('visitorNotifiedAt', ${notifiedAt}::text)
            WHERE id = ${userId} AND "isGuest" AND "widgetContext"->>'visitorNotifiedAt' IS NULL`;
          if (claimed) {
            void notifyVisitor(userId).catch(() => console.error('Visitor alert lookup failed'));
            const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
            const event = {
              visitorId: userId,
              name: guest?.displayName || 'Anonymous visitor',
              contactEmail: guest?.contactEmail || null,
              context: { ...context, visitorNotifiedAt: notifiedAt },
              createdAt: new Date().toISOString(),
            };
            for (const support of supportUsers) io.to(`user:${support.id}`).emit('widget:visitor:new', event);
          }
        }
      } catch (err) {
        console.error('❌ visitor notification error:', err);
      }
    }

    // Broadcast online status only to connected users (friends / conversations / pending recipients)
    // Exclude users to whom we only have a pending outgoing friend request
    // (recipient should not see requester's online status until accepted)
    const { all: connectedIds, pendingInitiatedByMe } = await getConnectedUserIds(userId);
    if (!hideOnlineStatus) {
      for (const cid of connectedIds) {
        // Don't broadcast to users we've only sent a pending friend request to
        if (pendingInitiatedByMe.has(cid)) continue;
        io.to(`user:${cid}`).emit('user:status', {
          userId,
          username,
          status: 'online',
          timestamp: new Date()
        });
      }
    }

    // Send user only the presence of their connected users (excluding pending outgoing recipients)
    const visibleIds = Array.from(connectedIds).filter(id => !pendingInitiatedByMe.has(id));
    const connectedPresences = visibleIds.length > 0
      ? await getMultiplePresences(visibleIds)
      : [];
    socket.emit('presence:update', {
      status: 'online',
      onlineUsers: connectedPresences
        .filter((p): p is PresenceData => p !== null && !p.hideOnlineStatus)
        .map(p => ({ userId: p.userId, status: p.status }))
    });

    // Signal to clients (especially the widget) that the server-side setup is
    // complete and all event handlers are registered — safe to send first message.
    socket.emit('socket:ready', { userId });

    // Widget visitors report the page they are currently viewing so support
    // can see a short journey, not just whether the visitor is connected.
    let contextUpdateQueue = Promise.resolve();
    socket.on('visitor:context', (context: Record<string, any>) => {
      if (!socket.isGuest || !context || typeof context !== 'object') return;
      contextUpdateQueue = contextUpdateQueue.then(async () => {
        const guest = await prisma.user.findUnique({ where: { id: userId }, select: { widgetContext: true } });
        if (!guest) return;
        const previous = (guest?.widgetContext && typeof guest.widgetContext === 'object')
          ? guest.widgetContext as Record<string, any> : {};
        const handshakeHeaders = socket.handshake.headers as Record<string, string | string[] | undefined>;
        const serverLocation = await resolveVisitorLocationAsync(
          getVisitorIp(handshakeHeaders, socket.handshake.address),
          handshakeHeaders,
        );
        const locationContext = {
          ipAddress: serverLocation.ipAddress || previous.ipAddress || null,
          countryCode: serverLocation.countryCode || previous.countryCode || null,
          country: serverLocation.country || previous.country || null,
          region: serverLocation.region || previous.region || null,
          city: serverLocation.city || previous.city || null,
        };
        const url = typeof context.pageUrl === 'string' ? context.pageUrl.slice(0, 1000) : null;
        const history = Array.isArray(previous.pathHistory) ? previous.pathHistory : [];
        const changedPage = !!url && history[history.length - 1]?.url !== url;
        const nextHistory = changedPage
          ? [...history, { url, title: context.pageTitle || null, at: new Date().toISOString() }].slice(-50)
          : history;
        const visitCount = Math.max(Number(previous.visitCount || 0), 1) + (changedPage ? 1 : 0);
        const detailsEntered = !!previous.detailsEntered || !!context.detailsEntered;
        const contextChanged = changedPage
          || detailsEntered !== !!previous.detailsEntered
          || context.pageTitle !== previous.pageTitle
          || context.referrer !== previous.referrer
          || Object.entries(locationContext).some(([key, value]) => value !== (previous as any)[key]);
        if (!contextChanged) return;
        const nextContext = {
          ...previous,
          ...context,
          ...locationContext,
          pageUrl: url || previous.pageUrl || null,
          pathHistory: nextHistory,
          visitCount,
          returningVisitor: visitCount > 1,
          detailsEntered,
          sessionStartedAt: previous.sessionStartedAt || new Date().toISOString(),
          lastContextAt: new Date().toISOString(),
        };
        await prisma.user.update({
          where: { id: userId },
          data: { widgetContext: nextContext },
        });
        const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
        for (const support of supportUsers) io.to(`user:${support.id}`).emit('widget:visitor:context', { visitorId: userId, context: nextContext });
      }).catch((err) => {
        if ((err as any)?.code !== 'P2025') console.error('❌ visitor:context error:', err);
      });
    });

    // ==================== MESSAGE HISTORY (via socket) ====================

    socket.on('messages:history', async (
      data: { recipientId: string; limit?: number; before?: string },
      ack?: (res: { messages: any[]; hasMore: boolean } | { error: string }) => void,
    ) => {
      try {
        const { recipientId, limit: rawLimit, before } = data;
        if (!recipientId) { ack?.({ error: 'recipientId is required' }); return; }
        const limitNum = Math.min(Math.max(rawLimit || 50, 1), 100);

        const whereClause: any = {
          OR: [
            { senderId: userId, recipientId },
            { senderId: recipientId, recipientId: userId },
          ],
        };

        if (before) {
          const cursor = await prisma.message.findUnique({ where: { id: before }, select: { createdAt: true } });
          if (cursor) whereClause.createdAt = { lt: cursor.createdAt };
        }

        const messages = await prisma.message.findMany({
          where: whereClause,
          orderBy: { createdAt: 'desc' },
          take: limitNum,
          include: {
            sender: { select: { id: true, username: true, displayName: true, profileImage: true } },
            reactions: { include: { user: { select: { id: true, username: true } } } },
          },
        });

        const unreadIds = messages.filter((m: any) => m.recipientId === userId && !m.isRead).map((m: any) => m.id);
        if (unreadIds.length) {
          await prisma.message.updateMany({ where: { id: { in: unreadIds } }, data: { isRead: true, readAt: new Date() } });
        }

        const formatted = messages.map((m: any) => ({
          id: m.id,
          senderId: m.senderId,
          senderUsername: m.sender.username,
          senderDisplayName: m.sender.displayName ?? null,
          senderProfileImage: m.sender.profileImage,
          recipientId: m.recipientId,
          content: m.deletedAt ? '' : m.content,
          unsent: !!m.deletedAt,
          edited: !m.deletedAt && !!m.edited,
          editedAt: !m.deletedAt && m.editedAt ? m.editedAt : null,
          type: m.deletedAt ? 'text' : m.type,
          status: m.status,
          isRead: m.isRead,
          readAt: m.readAt,
          createdAt: m.createdAt,
          fileUrl: m.deletedAt ? null : m.fileUrl,
          fileName: m.deletedAt ? null : m.fileName,
          fileSize: m.deletedAt ? null : m.fileSize,
          fileType: m.deletedAt ? null : m.fileType,
          waveform: m.deletedAt ? null : (m.audioWaveform as number[] | null),
          duration: m.deletedAt ? null : m.audioDuration,
          reactions: (m.reactions || []).map((r: any) => ({ userId: r.userId, username: r.user.username, emoji: r.emoji })),
          replyTo: m.replyToId ? {
            id: m.replyToId,
            content: m.replyToContent || '',
            senderDisplayName: m.replyToSenderName || null,
            senderUsername: m.replyToSenderName || '',
            type: m.replyToType || 'text',
            duration: m.replyToDuration || null,
          } : undefined,
          linkPreview: m.deletedAt ? null : (m.linkPreview ?? null),
        }));

        ack?.({ messages: formatted.reverse(), hasMore: messages.length === limitNum });
      } catch (err) {
        console.error('messages:history error:', err);
        ack?.({ error: 'Failed to load messages' });
      }
    });

    socket.on('group:messages:history', async (
      data: { groupId: string; limit?: number; before?: string },
      ack?: (res: { messages: any[] } | { error: string }) => void,
    ) => {
      try {
        const { groupId, limit: rawLimit, before } = data;
        if (!groupId) { ack?.({ error: 'groupId is required' }); return; }

        const member = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId, groupId } } });
        if (!member) { ack?.({ error: 'Not a member' }); return; }
        if (member.status !== 'accepted') { ack?.({ error: 'Accept the group invite first' }); return; }

        const limitNum = Math.min(Math.max(rawLimit || 50, 1), 100);

        const raw = await prisma.groupMessage.findMany({
          where: { groupId, ...(before ? { createdAt: { lt: new Date(before) } } : {}) },
          orderBy: { createdAt: 'asc' },
          take: limitNum,
          include: { sender: { select: { id: true, username: true, displayName: true, profileImage: true } } },
        });

        const messages = raw.map((m: any) => m.deletedAt ? {
          ...m,
          content: '',
          fileUrl: null, fileName: null, fileSize: null, fileType: null,
          audioWaveform: null, audioDuration: null, linkPreview: null,
          unsent: true,
        } : m);

        ack?.({ messages });
      } catch (err) {
        console.error('group:messages:history error:', err);
        ack?.({ error: 'Failed to load group messages' });
      }
    });

    // ==================== DIRECT MESSAGES ====================

    socket.on('message:send', async (data: {
      recipientId: string;
      content: string;
      type?: string;
      fileUrl?: string;
      fileName?: string;
      fileSize?: number;
      fileType?: string;
      waveform?: number[];
      duration?: number;
      messageId?: string;
      tempId?: string;
      linkPreview?: Record<string, any> | null;
      replyTo?: {
        id: string;
        content: string;
        senderDisplayName?: string | null;
        senderUsername?: string;
      };
    }) => {
      try {
        console.log(`💬 Message from ${username} to user ${data.recipientId}`, {
          type: data.type,
          hasFile: !!data.fileUrl,
          preExistingId: data.messageId,
        });

        if (!data.content || data.content.trim().length === 0) {
          socket.emit('error', { message: 'Message content is required' });
          return;
        }
        if (!data.recipientId) {
          socket.emit('error', { message: 'Recipient ID is required' });
          return;
        }

        // Block check — reject if either user has blocked the other
        const blockInfo = await getBlockBetween(userId, data.recipientId);
        if (blockInfo.blocked) {
          const iBlockedThem = blockInfo.blockerId === userId;
          socket.emit('message:blocked', {
            recipientId: data.recipientId,
            tempId: data.tempId,
            reason: iBlockedThem
              ? 'You have blocked this user'
              : "Could not deliver — you're blocked",
          });
          return;
        }

        // Get or create conversation (auto-accepted for friends, pending for non-friends)
        const convo = await getOrCreateConversation(userId, data.recipientId);

        // AI bot conversations are always immediately accepted
        const AI_BOT_CHECK = process.env.AI_BOT_USER_ID;
        if (AI_BOT_CHECK && data.recipientId === AI_BOT_CHECK && convo.status !== 'accepted') {
          await prisma.conversation.update({ where: { id: convo.id }, data: { status: 'accepted' } });
          convo.status = 'accepted';
        }

        // If the conversation is pending and this sender is the NON-initiator (recipient replying), auto-accept
        let wasAutoAccepted = false;
        if (convo.status === 'pending' && convo.initiatorId !== userId) {
          const accepted = await acceptConversation(convo.id, userId);
          if (accepted) {
            convo.status = 'accepted';
            wasAutoAccepted = true;
            // Notify the original sender that their request was accepted
            io.to(`user:${convo.initiatorId}`).emit('conversation:accepted', {
              conversationId: convo.id,
              acceptedBy: userId,
            });
            console.log(`✅ Conversation ${convo.id} auto-accepted (reply from ${username})`);
          }
        }

        const isPending = convo.status === 'pending';

        let message: any;

        if (data.messageId) {
          message = await prisma.message.findUnique({
            where: { id: data.messageId },
            include: { sender: { select: { id: true, username: true, email: true } } }
          });
          if (!message) {
            socket.emit('error', { message: 'Message not found' });
            return;
          }
          // Patch audioDuration/audioWaveform if the upload endpoint didn't save them
          if (data.duration && !message.audioDuration) {
            await prisma.message.update({
              where: { id: data.messageId },
              data: {
                audioDuration: data.duration,
                audioWaveform: message.audioWaveform ?? (data.waveform ? data.waveform : undefined),
              },
            });
            message.audioDuration = data.duration;
          }
        } else {
          message = await prisma.message.create({
            data: {
              senderId: userId,
              recipientId: data.recipientId,
              content: data.content,
              type: data.type || 'text',
              status: 'sent',
              fileUrl: data.fileUrl,
              fileName: data.fileName,
              fileSize: data.fileSize,
              fileType: data.fileType,
              audioWaveform: data.waveform ? data.waveform : undefined,
              audioDuration: data.duration,
              replyToId: data.replyTo?.id ?? null,
              replyToContent: data.replyTo?.content ?? null,
              replyToSenderName: data.replyTo?.senderDisplayName || data.replyTo?.senderUsername?.replace(/^@/, '') || null,
              replyToType: (data.replyTo as any)?.type ?? null,
              replyToDuration: (data.replyTo as any)?.duration ?? null,
              linkPreview: data.linkPreview ?? undefined,
            },
            include: { sender: { select: { id: true, username: true, email: true } } }
          });
        }

        let offlineAutoReply: {
          guestId: string;
          supportUsers: { id: string }[];
          context: Record<string, any>;
        } | null = null;

        if (socket.isGuest) {
          clearWidgetDraft(userId);
          const guest = await prisma.user.findUnique({ where: { id: userId }, select: { widgetContext: true } });
          const context = guest?.widgetContext && typeof guest.widgetContext === 'object' ? guest.widgetContext as Record<string, any> : {};
          const { archivedAt: _archivedAt, ...restContext } = context;
          const nextContext = { ...restContext, conversationStatus: 'active', conversationReopenedAt: new Date().toISOString() };
          await prisma.user.update({
            where: { id: userId },
            data: { widgetContext: nextContext },
          });
          const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
          if (supportUsers.some(support => support.id === message.recipientId) &&
              message.senderId === userId && message.type !== 'system') {
            io.to('widget:support').emit('widget:message:new', { id: message.id, guestId: userId });
          }
          if (message.senderId === userId && message.type === 'text' &&
              supportUsers.some(support => support.id === message.recipientId)) {
            offlineAutoReply = { guestId: userId, supportUsers, context: nextContext };
          }
          for (const support of supportUsers) {
            io.to(`user:${support.id}`).emit('widget:visitor:context', { visitorId: userId, context: nextContext });
          }
        }

        // Invalidate conversation cache for both parties
        await Promise.all([
          invalidateConversationCache(userId),
          invalidateConversationCache(data.recipientId),
        ]);

        // Check Redis for socket ID (used for delivered status only).
        // Even if Redis is down we still emit to the Socket.IO room — rooms are
        // in-memory and don't require Redis.
        const recipientSocketId = await getSocketId(data.recipientId);

        // Check if recipient is actually in the room (works without Redis)
        const recipientRoom = io.sockets.adapter.rooms.get(`user:${data.recipientId}`);
        const recipientOnline = (recipientRoom && recipientRoom.size > 0) || !!recipientSocketId;

        const fileUrl = message.fileUrl || data.fileUrl;
        const fileName = message.fileName || data.fileName;
        const fileSize = message.fileSize || data.fileSize;
        const fileType = message.fileType || data.fileType;
        const waveform = (message.audioWaveform as number[] | null) || data.waveform;
        const duration = message.audioDuration || data.duration;

        const replyToPayload = message.replyToId ? {
          id: message.replyToId,
          content: message.replyToContent || '',
          senderDisplayName: message.replyToSenderName || null,
          senderUsername: message.replyToSenderName || '',
          type: message.replyToType || 'text',
          duration: message.replyToDuration || null,
        } : undefined;

        // Always emit to the recipient's room — works even when Redis is down
        const senderUser = await prisma.user.findUnique({
          where: { id: userId },
          select: { isGuest: true, isSupport: true },
        });

        io.to(`user:${data.recipientId}`).emit('message:received', {
          id: message.id,
          senderId: userId,
          recipientId: data.recipientId,
          senderUsername: username,
          senderDisplayName: displayName,
          senderProfileImage: profileImage,
          senderIsGuest: senderUser?.isGuest ?? false,
          senderIsSupport: senderUser?.isSupport ?? false,
          content: message.content,
          type: message.type,
          timestamp: message.createdAt,
          status: recipientOnline && !isPending ? 'delivered' : 'sent',
          fileUrl,
          fileName,
          fileSize,
          fileType,
          waveform,
          duration,
          replyTo: replyToPayload,
          linkPreview: message.linkPreview ?? undefined,
          conversationId: convo.id,
          conversationStatus: convo.status,
        });

        // Only update status to delivered if conversation is accepted and recipient is online
        if (recipientOnline && !isPending) {
          await prisma.message.update({
            where: { id: message.id },
            data: { status: 'delivered' }
          });
        }

        // Confirm to sender — suppress delivered status for pending conversations
        socket.emit('message:sent', {
          id: message.id,
          senderId: userId,
          recipientId: data.recipientId,
          content: message.content,
          type: message.type,
          timestamp: message.createdAt,
          status: (recipientOnline && !isPending) ? 'delivered' : 'sent',
          replyTo: replyToPayload,
          linkPreview: message.linkPreview ?? undefined,
          fileUrl: message.fileUrl,
          fileName: message.fileName,
          fileSize: message.fileSize,
          fileType: message.fileType,
          waveform: (message.audioWaveform as number[] | null) || null,
          duration: message.audioDuration,
          conversationId: convo.id,
          conversationStatus: convo.status,
        });

        // ── Offline auto-reply ───────────────────────────────
        const pendingAutoReply = offlineAutoReply as {
          guestId: string;
          supportUsers: { id: string }[];
          context: Record<string, any>;
        } | null;
        if (pendingAutoReply) {
          try {
            const supportOnline = await hasOnlineSupport(io, pendingAutoReply.supportUsers);
            if (!supportOnline) {
              const settings = await getAutoReplySettings();
              if (shouldSendAutoReply(pendingAutoReply.context, settings)) {
                const agent = pendingAutoReply.supportUsers[0];
                if (agent) {
                  const autoMessage = await prisma.message.create({
                    data: {
                      senderId: agent.id,
                      recipientId: pendingAutoReply.guestId,
                      content: settings.message,
                      type: 'text',
                      status: 'delivered',
                    },
                    include: { sender: { select: { id: true, username: true, profileImage: true, displayName: true } } },
                  });
                  await prisma.user.update({
                    where: { id: pendingAutoReply.guestId },
                    data: {
                      widgetContext: {
                        ...pendingAutoReply.context,
                        autoReplySentAt: new Date().toISOString(),
                      },
                    },
                  });
                  await Promise.all([
                    invalidateConversationCache(pendingAutoReply.guestId),
                    invalidateConversationCache(agent.id),
                  ]);
                  io.to(`user:${pendingAutoReply.guestId}`).emit('message:received', {
                    id: autoMessage.id,
                    senderId: agent.id,
                    recipientId: pendingAutoReply.guestId,
                    senderUsername: autoMessage.sender?.username || '',
                    senderDisplayName: autoMessage.sender?.displayName || null,
                    senderProfileImage: autoMessage.sender?.profileImage || null,
                    senderIsGuest: false,
                    senderIsSupport: true,
                    content: settings.message,
                    type: 'text',
                    timestamp: autoMessage.createdAt,
                    createdAt: autoMessage.createdAt,
                    status: 'delivered',
                  });
                }
              }
            }
          } catch (err) {
            console.error('Offline auto-reply error:', err);
          }
        }

        // ── AI Bot reply ──────────────────────────────────────
        const AI_BOT_ID = process.env.AI_BOT_USER_ID;
        if (AI_BOT_ID && data.recipientId === AI_BOT_ID && message.type === 'text') {
          // Fire-and-forget — don't block the response to the sender
          (async () => {
            try {
              // Fetch conversation history for context (last 10 messages)
              const history = await prisma.message.findMany({
                where: {
                  deletedAt: null,
                  OR: [
                    { senderId: userId,   recipientId: AI_BOT_ID },
                    { senderId: AI_BOT_ID, recipientId: userId },
                  ],
                },
                orderBy: { createdAt: 'desc' },
                take: 10,
                select: { senderId: true, content: true, type: true },
              });

              // Reverse so oldest first and map to OpenAI format
              const chatHistory = history.reverse()
                .filter(m => m.type === 'text')
                .map(m => ({
                  role: (m.senderId === AI_BOT_ID ? 'assistant' : 'user') as 'user' | 'assistant',
                  content: m.content,
                }));

              // Emit typing indicator to sender
              io.to(`user:${userId}`).emit('typing:status', {
                userId: AI_BOT_ID,
                isTyping: true,
              });

              // Get the AI reply
              const replyContent = await generateAIReply(chatHistory, message.content);

              // Small delay to feel more natural
              await new Promise(resolve => setTimeout(resolve, 600));

              // Save the bot's reply to the database
              const botMessage = await prisma.message.create({
                data: {
                  senderId: AI_BOT_ID,
                  recipientId: userId,
                  content: replyContent,
                  type: 'text',
                  status: 'delivered',
                },
              });

              // Invalidate caches
              await Promise.all([
                invalidateConversationCache(userId),
                invalidateConversationCache(AI_BOT_ID),
              ]);

              // Stop typing indicator
              io.to(`user:${userId}`).emit('typing:status', {
                userId: AI_BOT_ID,
                isTyping: false,
              });

              // Deliver the bot reply to the sender
              const botUser = await prisma.user.findUnique({
                where: { id: AI_BOT_ID },
                select: { username: true, displayName: true, profileImage: true },
              });

              io.to(`user:${userId}`).emit('message:received', {
                id: botMessage.id,
                senderId: AI_BOT_ID,
                recipientId: userId,
                senderUsername: botUser?.username ?? '@chatr-ai',
                senderDisplayName: botUser?.displayName ?? 'Chatr AI',
                senderProfileImage: botUser?.profileImage ?? null,
                content: replyContent,
                type: 'text',
                timestamp: botMessage.createdAt,
                status: 'delivered',
                conversationId: convo.id,
                conversationStatus: convo.status,
              });

              console.log(`🤖 AI replied to ${username}`);
            } catch (aiError) {
              console.error('❌ AI bot reply error:', aiError);
              // Stop typing on error
              io.to(`user:${userId}`).emit('typing:status', {
                userId: AI_BOT_ID,
                isTyping: false,
              });
              // Send a friendly error message
              const fallbackMsg = await prisma.message.create({
                data: {
                  senderId: AI_BOT_ID,
                  recipientId: userId,
                  content: "Sorry, I'm having trouble thinking right now. Try again in a moment! 🤖",
                  type: 'text',
                  status: 'delivered',
                },
              });
              io.to(`user:${userId}`).emit('message:received', {
                id: fallbackMsg.id,
                senderId: AI_BOT_ID,
                recipientId: userId,
                senderUsername: '@chatr-ai',
                senderDisplayName: 'Chatr AI',
                senderProfileImage: null,
                content: fallbackMsg.content,
                type: 'text',
                timestamp: fallbackMsg.createdAt,
                status: 'delivered',
                conversationId: convo.id,
                conversationStatus: convo.status,
              });
            }
          })();
        }

      } catch (error) {
        console.error('❌ Error sending message:', error);
        socket.emit('error', { message: 'Failed to send message' });
      }
    });

    // ==================== GROUP MESSAGES ====================

    socket.on('group:join', async (groupId: string) => {
      try {
        const membership = await prisma.groupMember.findFirst({
          where: { groupId, userId }
        });

        if (!membership) {
          socket.emit('error', { message: 'Not a member of this group' });
          return;
        }

        socket.join(`group:${groupId}`);
        console.log(`👥 ${username} joined group room: ${groupId}`);

        socket.to(`group:${groupId}`).emit('group:user:joined', {
          groupId,
          userId,
          username,
          timestamp: new Date()
        });

      } catch (error) {
        console.error('❌ Error joining group:', error);
        socket.emit('error', { message: 'Failed to join group' });
      }
    });

    socket.on('group:leave', (groupId: string) => {
      socket.leave(`group:${groupId}`);
      console.log(`👥 ${username} left group room: ${groupId}`);

      socket.to(`group:${groupId}`).emit('group:user:left', {
        groupId,
        userId,
        username,
        timestamp: new Date()
      });
    });

    socket.on('group:message:send', async (data: { groupId: string; content: string; type?: string; linkPreview?: Record<string, any> | null }) => {
      try {
        console.log(`💬 Group message from ${username} to group ${data.groupId}`);

        if (!data.content || data.content.trim().length === 0) {
          socket.emit('error', { message: 'Message content is required' });
          return;
        }

        const membership = await prisma.groupMember.findFirst({
          where: { groupId: data.groupId, userId }
        });

        if (!membership) {
          socket.emit('error', { message: 'Not a member of this group' });
          return;
        }

        if (membership.status !== 'accepted') {
          socket.emit('error', { message: 'Accept the group invite before sending messages' });
          return;
        }

        const message = await prisma.groupMessage.create({
          data: {
            groupId: data.groupId,
            senderId: userId,
            content: data.content,
            type: data.type || 'text',
            linkPreview: data.linkPreview ?? undefined,
          },
          include: {
            sender: { select: { id: true, username: true, email: true } }
          }
        });

        io.to(`group:${data.groupId}`).emit('group:message:received', {
          id: message.id,
          groupId: data.groupId,
          senderId: userId,
          senderUsername: username,
          content: message.content,
          type: message.type,
          timestamp: message.createdAt,
          linkPreview: message.linkPreview ?? undefined,
        });

        console.log(`✅ Group message sent to group ${data.groupId}`);

      } catch (error) {
        console.error('❌ Error sending group message:', error);
        socket.emit('error', { message: 'Failed to send group message' });
      }
    });

    // ==================== MESSAGE STATUS ====================

    socket.on('message:received', async (messageId: string) => {
      try {
        const message = await prisma.message.findUnique({
          where: { id: messageId },
          select: { senderId: true, recipientId: true }
        });
        if (!message) return;

        // Check conversation status — suppress status events for pending requests
        const convo = await findConversation(message.senderId, message.recipientId);
        const isPending = convo?.status === 'pending';

        await prisma.message.update({
          where: { id: messageId },
          data: { status: 'delivered' }
        });

        if (!isPending) {
          io.to(`user:${message.senderId}`).emit('message:status', {
            messageId,
            status: 'delivered',
            timestamp: new Date()
          });
        }
      } catch (error) {
        console.error('❌ Error updating message status:', error);
      }
    });

    socket.on('message:read', async (messageId: string) => {
      try {
        const message = await prisma.message.findUnique({
          where: { id: messageId },
          select: { senderId: true, recipientId: true }
        });
        if (!message) return;

        // Check conversation status — suppress status events for pending requests
        const convo = await findConversation(message.senderId, message.recipientId);
        const isPending = convo?.status === 'pending';

        await prisma.message.update({
          where: { id: messageId },
          data: { status: 'read', readAt: new Date() }
        });

        if (!isPending) {
          io.to(`user:${message.senderId}`).emit('message:status', {
            messageId,
            status: 'read',
            timestamp: new Date()
          });
        }
      } catch (error) {
        console.error('❌ Error updating message read status:', error);
      }
    });

    // ==================== REACTIONS & UNSEND ====================

    socket.on('message:react', async (data: { messageId: string; emoji: string }) => {
      try {
        const message = await prisma.message.findUnique({
          where: { id: data.messageId },
          select: { senderId: true, recipientId: true }
        });
        if (!message) return;

        const existing = await (prisma as any).messageReaction.findUnique({
          where: { messageId_userId: { messageId: data.messageId, userId } }
        });

        if (existing && existing.emoji === data.emoji) {
          await (prisma as any).messageReaction.delete({
            where: { messageId_userId: { messageId: data.messageId, userId } }
          });
        } else {
          await (prisma as any).messageReaction.upsert({
            where: { messageId_userId: { messageId: data.messageId, userId } },
            update: { emoji: data.emoji },
            create: { messageId: data.messageId, userId, emoji: data.emoji }
          });
        }

        const reactions = await (prisma as any).messageReaction.findMany({
          where: { messageId: data.messageId },
          include: { user: { select: { id: true, username: true } } }
        });

        const payload = {
          messageId: data.messageId,
          reactions: reactions.map((r: any) => ({ userId: r.userId, username: r.user.username, emoji: r.emoji }))
        };

        io.to(`user:${message.senderId}`).emit('message:reaction', payload);
        io.to(`user:${message.recipientId}`).emit('message:reaction', payload);

        console.log(`💬 Reaction on message ${data.messageId} by ${username}: ${reactions.length} total`);
      } catch (error) {
        console.error('❌ Error updating reaction:', error);
      }
    });

    socket.on('message:unsend', async (messageId: string) => {
      try {
        const message = await prisma.message.findUnique({
          where: { id: messageId },
          select: { senderId: true, recipientId: true, deletedAt: true }
        });
        if (!message) return;
        if (message.senderId !== userId) return;
        if (message.deletedAt) return;

        await prisma.message.update({
          where: { id: messageId },
          data: { deletedAt: new Date() }
        });

        const payload = { messageId, senderDisplayName: displayName || username };
        io.to(`user:${message.senderId}`).emit('message:unsent', payload);
        io.to(`user:${message.recipientId}`).emit('message:unsent', payload);

        // Invalidate conversation cache
        await Promise.all([
          invalidateConversationCache(message.senderId),
          invalidateConversationCache(message.recipientId),
        ]);

        console.log(`🗑️  Message ${messageId} unsent by ${username}`);
      } catch (error) {
        console.error('❌ Error unsending message:', error);
      }
    });

    // ── Edit message ─────────────────────────────────────────────────────────
    socket.on('message:edit', async (data: { messageId: string; content: string }) => {
      try {
        const { messageId, content } = data;
        if (!messageId || !content?.trim()) return;

        const existing = await prisma.message.findUnique({
          where: { id: messageId },
          select: { senderId: true, recipientId: true, content: true, deletedAt: true, type: true }
        });

        if (!existing) { socket.emit('error', { message: 'Message not found' }); return; }
        if (existing.senderId !== userId) { socket.emit('error', { message: 'Not authorised to edit this message' }); return; }
        if (existing.deletedAt) { socket.emit('error', { message: 'Cannot edit an unsent message' }); return; }
        if (existing.type !== 'text') { socket.emit('error', { message: 'Only text messages can be edited' }); return; }

        const trimmed = content.trim();
        const now = new Date();

        await (prisma as any).messageEditHistory.create({
          data: {
            messageId,
            editedById: userId,
            previousContent: existing.content,
            editedAt: now,
          }
        });

        await prisma.message.update({
          where: { id: messageId },
          data: { content: trimmed, edited: true, editedAt: now }
        });

        const payload = {
          messageId,
          content: trimmed,
          editedAt: now.toISOString(),
        };
        io.to(`user:${existing.senderId}`).emit('message:edited', payload);
        io.to(`user:${existing.recipientId}`).emit('message:edited', payload);

        // Invalidate conversation cache (last message preview may have changed)
        await Promise.all([
          invalidateConversationCache(existing.senderId),
          invalidateConversationCache(existing.recipientId),
        ]);

        console.log(`✏️  Message ${messageId} edited by ${username}`);
      } catch (error) {
        console.error('❌ Error editing message:', error);
        socket.emit('error', { message: 'Failed to edit message' });
      }
    });

    // ==================== TYPING INDICATORS ====================

    socket.on('typing:start', (data: { recipientId?: string; groupId?: string }) => {
      if (data.recipientId) {
        findConversation(userId, data.recipientId)
          .then(convo => {
            // Suppress guest→agent typing in pending state (guest hasn't been accepted yet)
            // but always allow agent→guest typing so the widget shows the indicator
            if (convo?.status === 'pending' && convo.initiatorId === userId) return;
            io.to(`user:${data.recipientId!}`).emit('typing:status', {
              userId,
              username,
              isTyping: true,
              type: 'direct',
            });
          })
          .catch(() => {
            io.to(`user:${data.recipientId!}`).emit('typing:status', {
              userId,
              username,
              isTyping: true,
              type: 'direct',
            });
          });
      } else if (data.groupId) {
        socket.to(`group:${data.groupId}`).emit('typing:status', {
          userId,
          username,
          groupId: data.groupId,
          isTyping: true,
          type: 'group',
        });
      }
    });

    socket.on('typing:stop', (data: { recipientId?: string; groupId?: string }) => {
      if (data.recipientId) {
        findConversation(userId, data.recipientId)
          .then(convo => {
            if (convo?.status === 'pending' && convo.initiatorId === userId) return;
            io.to(`user:${data.recipientId!}`).emit('typing:status', {
              userId,
              username,
              isTyping: false,
              type: 'direct',
            });
          })
          .catch(() => {
            io.to(`user:${data.recipientId!}`).emit('typing:status', {
              userId,
              username,
              isTyping: false,
              type: 'direct',
            });
          });
      } else if (data.groupId) {
        socket.to(`group:${data.groupId}`).emit('typing:status', {
          userId,
          username,
          groupId: data.groupId,
          isTyping: false,
          type: 'group',
        });
      }
    });

    // ==================== AUDIO STATUS ====================

    socket.on('audio:recording', async (data: { recipientId: string; isRecording: boolean }) => {
      try {
        if (data.recipientId) {
          const convo = await findConversation(userId, data.recipientId);
          if (convo?.status === 'pending') return;
          io.to(`user:${data.recipientId}`).emit('audio:recording', {
            userId,
            username,
            isRecording: data.isRecording,
          });
          console.log(`🎙️ ${username} is ${data.isRecording ? 'recording' : 'stopped recording'} voice note`);
        }
      } catch (err) {
        console.error('❌ audio:recording error:', err);
      }
    });

    socket.on('audio:listening', async (data: { senderId: string; messageId: string; isListening: boolean; isEnded?: boolean }) => {
      if (data.senderId) {
        io.to(`user:${data.senderId}`).emit('audio:listening', {
          userId,
          username,
          messageId: data.messageId,
          isListening: data.isListening,
          isEnded: data.isEnded,
        });
        console.log(`🎧 ${username} ${data.isListening ? 'started' : data.isEnded ? 'finished (ended)' : 'paused'} listening to message ${data.messageId}`);

        if (data.isEnded === true && data.messageId) {
          try {
            await prisma.message.update({
              where: { id: data.messageId },
              data: { status: 'read', readAt: new Date() },
            });
            // Suppress status for pending conversations
            const convo = await findConversation(userId, data.senderId);
            if (convo?.status !== 'pending') {
              io.to(`user:${data.senderId}`).emit('message:status', {
                messageId: data.messageId,
                status: 'read',
                timestamp: new Date(),
              });
            }
            console.log(`✅ Message ${data.messageId} marked as read (100% listened)`);
          } catch (err) {
            console.error('❌ Failed to mark audio message as read:', err);
          }
        }
      }
    });

    // ==================== GHOST TYPING ====================

    socket.on('ghost:typing', async (data: { recipientId?: string; text: string }) => {
      try {
        if (data.recipientId) {
          const convo = await findConversation(userId, data.recipientId);
          if (convo?.status === 'pending') return;
          io.to(`user:${data.recipientId}`).emit('ghost:typing', {
            userId,
            username,
            text: data.text,
            type: 'direct'
          });
        }
      } catch (err) {
        console.error('❌ ghost:typing error:', err);
      }
    });

    // ==================== USER PRESENCE ====================

    socket.on('presence:update', async (status: 'online' | 'away') => {
      try {
        const presence = await getPresence(userId);
        if (presence) {
          await setPresence({
            ...presence,
            status,
            lastSeen: new Date().toISOString(),
          });

          if (!presence.hideOnlineStatus) {
            const { all: connected, pendingInitiatedByMe: pendingByMe } = await getConnectedUserIds(userId);
            for (const cid of connected) {
              if (pendingByMe.has(cid)) continue;
              io.to(`user:${cid}`).emit('user:status', {
                userId,
                username,
                status,
                timestamp: new Date()
              });
            }
          }
        }
      } catch (err) {
        console.error('❌ presence:update error:', err);
      }
    });

    socket.on('presence:request', async (userIds: string[]) => {
      try {
        const { all: connected, pendingInitiatedByMe } = await getConnectedUserIds(userId);

        const presences = await getMultiplePresences(userIds);

        // For visible users not in Redis (offline / never connected), fall back to DB lastSeen
        const visibleIds = userIds.filter(id => connected.has(id) && !pendingInitiatedByMe.has(id));
        const missingIds = visibleIds.filter((id) => {
          const idx = userIds.indexOf(id);
          return !presences[idx];
        });
        let dbLastSeen: Record<string, Date | null> = {};
        if (missingIds.length > 0) {
          try {
            const rows = await prisma.user.findMany({
              where: { id: { in: missingIds } },
              select: { id: true, lastSeen: true },
            });
            rows.forEach(r => { dbLastSeen[r.id] = r.lastSeen; });
          } catch (e) {
            console.error('❌ Error fetching lastSeen from DB:', e);
          }
        }

        const presenceData = userIds.map((id, i) => {
          if (!connected.has(id) || pendingInitiatedByMe.has(id)) {
            return { userId: id, status: 'offline', lastSeen: null, hidden: true };
          }
          const p = presences[i];
          const hidden = p?.hideOnlineStatus ?? false;
          return {
            userId: id,
            status: hidden ? 'offline' : (p?.status || 'offline'),
            lastSeen: p?.lastSeen || dbLastSeen[id]?.toISOString() || null,
            hidden,
          };
        });

        socket.emit('presence:response', presenceData);
      } catch (err) {
        console.error('❌ presence:request error:', err);
      }
    });

    // Fetch another user's profile with tiered privacy filtering
    socket.on('user:profile:request', async (data: { targetUserId: string }, ack?: (res: any) => void) => {
      try {
        const targetId = data.targetUserId;
        if (!targetId) { ack?.({ error: 'Missing targetUserId' }); return; }

        const user = await prisma.user.findUnique({
          where: { id: targetId },
          select: {
            id: true, username: true, displayName: true,
            firstName: true, lastName: true,
            profileImage: true, coverImage: true,
            lastSeen: true, emailVerified: true,
            privacyPhone: true, privacyEmail: true, privacyFullName: true,
            privacyGender: true, privacyJoinedDate: true,
            phoneNumber: true, email: true, gender: true, createdAt: true,
          },
        });
        if (!user) { ack?.({ error: 'User not found' }); return; }

        const block = await prisma.friendship.findFirst({
          where: { requesterId: targetId, addresseeId: userId, status: 'blocked' },
        });
        if (block) { ack?.({ blockedByThem: true }); return; }

        const friendship = await prisma.friendship.findFirst({
          where: {
            OR: [
              { requesterId: targetId, addresseeId: userId, status: 'accepted' },
              { requesterId: userId, addresseeId: targetId, status: 'accepted' },
            ],
          },
        });
        const isFriend = !!friendship;
        const canSee = (level: string) => level === 'everyone' || (level === 'friends' && isFriend);

        const { privacyPhone, privacyEmail, privacyFullName, privacyGender, privacyJoinedDate,
                phoneNumber, email, gender, firstName, lastName, createdAt, ...publicFields } = user;

        const profile = {
          ...publicFields,
          ...(canSee(privacyFullName)   ? { firstName, lastName } : {}),
          ...(canSee(privacyPhone)      ? { phoneNumber }         : {}),
          ...(canSee(privacyEmail)      ? { email }               : {}),
          ...(canSee(privacyGender)     ? { gender }              : {}),
          ...(canSee(privacyJoinedDate) ? { createdAt }           : {}),
        };

        ack?.({ user: profile });
      } catch (e) {
        console.error('❌ user:profile:request error:', e);
        ack?.({ error: 'Internal error' });
      }
    });

    // Register all RPC-style socket handlers (users, friends, groups, conversations)
    registerRPCHandlers(socket, io, userId);

    // Keep socket-level profileImage in sync when user uploads a new one
    socket.on('profile:imageUpdated', (data: { profileImage: string }) => {
      profileImage = data.profileImage;
      socket.profileImage = data.profileImage;
    });

    // ==================== FRIENDS ====================

    // Relay friend lifecycle events to the other user in real-time.
    // The FE emits this after every REST action (request, accept, decline, remove, block, unblock).
    socket.on('friend:notify', async (data: {
      type: 'request' | 'accepted' | 'declined' | 'removed' | 'blocked' | 'unblocked' | 'cancelled';
      addresseeId: string;
      friendshipId?: string;
    }) => {
      try {
        // Look up sender's display info fresh from DB
        const sender = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, profileImage: true },
        });
        if (!sender) return;

        // Emit to the other user's personal room
        io.to(`user:${data.addresseeId}`).emit('friend:update', {
          type: data.type,
          friendshipId: data.friendshipId,
          from: {
            id: sender.id,
            username: sender.username,
            displayName: sender.displayName,
            profileImage: sender.profileImage,
          },
        });

        // Also notify the sender themselves so any other open tabs/devices refresh
        io.to(`user:${userId}`).emit('friend:update', {
          type: data.type,
          friendshipId: data.friendshipId,
          from: {
            id: sender.id,
            username: sender.username,
            displayName: sender.displayName,
            profileImage: sender.profileImage,
          },
        });
      } catch (err) {
        console.error('❌ friend:notify error:', err);
      }
    });

    // Update user settings that affect socket behaviour
    socket.on('settings:update', async (data: { privacyOnlineStatus?: string }) => {
      try {
        if (typeof data.privacyOnlineStatus === 'string' && ['everyone', 'friends', 'nobody'].includes(data.privacyOnlineStatus)) {
          const hide = data.privacyOnlineStatus === 'nobody';
          const presence = await getPresence(userId);
          if (presence) {
            await setPresence({ ...presence, hideOnlineStatus: hide });
          }

          try {
            await prisma.user.update({
              where: { id: userId },
              data: { privacyOnlineStatus: data.privacyOnlineStatus },
            });
          } catch (e) {
            console.error('❌ Error updating privacyOnlineStatus:', e);
          }

          const effectiveStatus = hide ? 'offline' : (presence?.status || 'online');
          const { all: settingsConnected, pendingInitiatedByMe: settingsPending } = await getConnectedUserIds(userId);
          for (const cid of settingsConnected) {
            if (settingsPending.has(cid)) continue;
            io.to(`user:${cid}`).emit('user:status', {
              userId,
              username,
              status: effectiveStatus,
              hidden: hide,
              lastSeen: hide ? new Date() : null,
              timestamp: new Date(),
            });
          }
        }
      } catch (err) {
        console.error('❌ settings:update error:', err);
      }
    });

    // ==================== VOICE CALLS (WebRTC signaling) ====================

    socket.on('call:initiate', async (data: { receiverId: string }, ack?: (res: any) => void) => {
      try {
        if (!data.receiverId) { ack?.({ error: 'receiverId is required' }); return; }

        // Block check
        const blockInfo = await getBlockBetween(userId, data.receiverId);
        if (blockInfo.blocked) { ack?.({ error: 'Cannot call this user' }); return; }

        // Check if receiver is online
        const receiverRoom = io.sockets.adapter.rooms.get(`user:${data.receiverId}`);
        if (!receiverRoom || receiverRoom.size === 0) {
          ack?.({ error: 'User is offline' });
          return;
        }

        // Check if either party is already in a call
        const activeCall = await prisma.call.findFirst({
          where: {
            status: { in: ['ringing', 'active'] },
            OR: [
              { callerId: userId },
              { receiverId: userId },
              { callerId: data.receiverId },
              { receiverId: data.receiverId },
            ],
          },
        });
        if (activeCall) {
          ack?.({ error: activeCall.callerId === data.receiverId || activeCall.receiverId === data.receiverId ? 'User is on another call' : 'You are already in a call' });
          return;
        }

        const call = await prisma.call.create({
          data: { callerId: userId, receiverId: data.receiverId, status: 'ringing' },
        });

        const callerUser = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, profileImage: true },
        });

        io.to(`user:${data.receiverId}`).emit('call:incoming', {
          callId: call.id,
          caller: callerUser,
        });

        ack?.({ callId: call.id });
        console.log(`📞 ${username} is calling ${data.receiverId} (call ${call.id})`);

        // Auto-miss after 30s if not answered
        setTimeout(async () => {
          try {
            const c = await prisma.call.findUnique({ where: { id: call.id } });
            if (c && c.status === 'ringing') {
              await prisma.call.update({ where: { id: call.id }, data: { status: 'missed', endedAt: new Date() } });
              io.to(`user:${userId}`).emit('call:ended', { callId: call.id, reason: 'no_answer' });
              io.to(`user:${data.receiverId}`).emit('call:ended', { callId: call.id, reason: 'missed' });
              console.log(`📞 Call ${call.id} missed (timeout)`);
            }
          } catch (e) {
            console.error('❌ call:timeout error:', e);
          }
        }, 30_000);
      } catch (error) {
        console.error('❌ call:initiate error:', error);
        ack?.({ error: 'Failed to initiate call' });
      }
    });

    socket.on('call:accept', async (data: { callId: string }) => {
      try {
        const call = await prisma.call.findUnique({ where: { id: data.callId } });
        if (!call || call.receiverId !== userId || call.status !== 'ringing') return;

        await prisma.call.update({
          where: { id: data.callId },
          data: { status: 'active', startedAt: new Date() },
        });

        io.to(`user:${call.callerId}`).emit('call:accepted', { callId: data.callId });
        console.log(`📞 Call ${data.callId} accepted by ${username}`);
      } catch (error) {
        console.error('❌ call:accept error:', error);
      }
    });

    socket.on('call:reject', async (data: { callId: string }) => {
      try {
        const call = await prisma.call.findUnique({ where: { id: data.callId } });
        if (!call || call.receiverId !== userId) return;
        if (call.status !== 'ringing') return;

        await prisma.call.update({
          where: { id: data.callId },
          data: { status: 'rejected', endedAt: new Date() },
        });

        io.to(`user:${call.callerId}`).emit('call:ended', { callId: data.callId, reason: 'rejected' });
        console.log(`📞 Call ${data.callId} rejected by ${username}`);
      } catch (error) {
        console.error('❌ call:reject error:', error);
      }
    });

    socket.on('call:hangup', async (data: { callId: string }) => {
      try {
        const call = await prisma.call.findUnique({ where: { id: data.callId } });
        if (!call) return;
        if (call.callerId !== userId && call.receiverId !== userId) return;

        const duration = call.startedAt
          ? Math.round((Date.now() - call.startedAt.getTime()) / 1000)
          : null;

        await prisma.call.update({
          where: { id: data.callId },
          data: {
            status: 'ended',
            endedAt: new Date(),
            duration,
          },
        });

        const otherUserId = call.callerId === userId ? call.receiverId : call.callerId;
        io.to(`user:${otherUserId}`).emit('call:ended', { callId: data.callId, reason: 'hangup', duration });
        io.to(`user:${userId}`).emit('call:ended', { callId: data.callId, reason: 'hangup', duration });
        console.log(`📞 Call ${data.callId} ended by ${username} (${duration ?? 0}s)`);
      } catch (error) {
        console.error('❌ call:hangup error:', error);
      }
    });

    // WebRTC signaling — relay SDP offers/answers and ICE candidates
    socket.on('call:offer', (data: { callId: string; targetUserId: string; sdp: any }) => {
      io.to(`user:${data.targetUserId}`).emit('call:offer', {
        callId: data.callId,
        fromUserId: userId,
        sdp: data.sdp,
      });
    });

    socket.on('call:answer', (data: { callId: string; targetUserId: string; sdp: any }) => {
      io.to(`user:${data.targetUserId}`).emit('call:answer', {
        callId: data.callId,
        fromUserId: userId,
        sdp: data.sdp,
      });
    });

    socket.on('call:ice-candidate', (data: { callId: string; targetUserId: string; candidate: any }) => {
      io.to(`user:${data.targetUserId}`).emit('call:ice-candidate', {
        callId: data.callId,
        fromUserId: userId,
        candidate: data.candidate,
      });
    });

    // ==================== DISCONNECT ====================

    socket.on('disconnect', async () => {
      console.log(`🔌 User disconnected: ${username} (${socket.id})`);
      if (socket.isGuest) clearWidgetDraft(userId);

      try {
        // End any active/ringing calls for this user
        try {
          const activeCalls = await prisma.call.findMany({
            where: {
              status: { in: ['ringing', 'active'] },
              OR: [{ callerId: userId }, { receiverId: userId }],
            },
          });
          for (const call of activeCalls) {
            const duration = call.startedAt
              ? Math.round((Date.now() - call.startedAt.getTime()) / 1000)
              : null;
            await prisma.call.update({
              where: { id: call.id },
              data: {
                status: call.status === 'ringing' ? 'missed' : 'ended',
                endedAt: new Date(),
                duration,
              },
            });
            const otherUserId = call.callerId === userId ? call.receiverId : call.callerId;
            io.to(`user:${otherUserId}`).emit('call:ended', {
              callId: call.id,
              reason: 'disconnect',
              duration,
            });
          }
        } catch (e) {
          console.error('❌ Error ending calls on disconnect:', e);
        }

        const presence = await getPresence(userId);

        // Update presence to offline in Redis, then remove
        if (presence) {
          await setPresence({
            ...presence,
            status: 'offline',
            lastSeen: new Date().toISOString(),
          });
        }
        await removeSocketMapping(userId);
        await removePresence(userId);

        // Broadcast offline only to connected users (excluding pending request recipients)
        if (!presence?.hideOnlineStatus) {
          const { all: disconnConnected, pendingInitiatedByMe: disconnPending } = await getConnectedUserIds(userId);
          for (const cid of disconnConnected) {
            if (disconnPending.has(cid)) continue;
            io.to(`user:${cid}`).emit('user:status', {
              userId,
              username,
              status: 'offline',
              lastSeen: new Date()
            });
          }
        }

        // Persist lastSeen to database
        try {
          await prisma.user.update({
            where: { id: userId },
            data: { lastSeen: new Date() }
          });
        } catch (error) {
          if ((error as any)?.code !== 'P2025') console.error('❌ Error updating last seen:', error);
        }
      } catch (err) {
        console.error('❌ disconnect handler error:', err);
      }
    });

    // ==================== GROUPS ====================

    socket.on('group:message', async (data: {
      groupId: string; content: string; type?: string; tempId?: string;
      fileUrl?: string; fileName?: string; fileSize?: number; fileType?: string;
      waveform?: number[]; duration?: number; messageId?: string;
      linkPreview?: Record<string, any> | null;
    }) => {
      try {
        const { groupId, content, type = 'text', tempId, fileUrl, fileName, fileSize, fileType, waveform, duration, messageId: existingId, linkPreview } = data;
        if (!groupId || !content?.trim()) return;

        // Verify sender is a member
        const member = await prisma.groupMember.findFirst({
          where: { userId, groupId },
        });
        if (!member) {
          console.error(`❌ group:message membership check failed — userId: "${userId}", groupId: "${groupId}"`);
          socket.emit('error', 'Not a member of this group');
          return;
        }

        // If the message was already created by the upload endpoint, just fetch it
        let message: any;
        if (existingId) {
          message = await prisma.groupMessage.findUnique({
            where: { id: existingId },
            include: { sender: { select: { id: true, username: true, displayName: true, profileImage: true } } },
          });
          // Patch audioDuration if the upload endpoint didn't save it
          if (message && duration && !message.audioDuration) {
            await prisma.groupMessage.update({
              where: { id: existingId },
              data: {
                audioDuration: duration,
                audioWaveform: message.audioWaveform ?? (waveform ? waveform : undefined),
              },
            });
            message.audioDuration = duration;
          }
        }

        if (!message) {
          message = await prisma.groupMessage.create({
            data: {
              groupId, senderId: userId,
              content: content.trim(), type,
              fileUrl, fileName, fileSize, fileType,
              audioWaveform: waveform,
              audioDuration: duration,
              linkPreview: linkPreview ?? undefined,
            },
            include: { sender: { select: { id: true, username: true, displayName: true, profileImage: true } } },
          });
        }

        // Broadcast to all group members
        const members = await prisma.groupMember.findMany({ where: { groupId } });
        const payload = {
          ...message,
          tempId,
          waveform: (message.audioWaveform as number[] | null) || waveform,
          duration: message.audioDuration || duration,
        };
        for (const m of members) {
          io.to(`user:${m.userId}`).emit('group:message', payload);
        }
      } catch (err) {
        console.error('❌ group:message error', err);
        socket.emit('error', 'Failed to send group message');
      }
    });

    // ── Group message unsend ──────────────────────────────────────────────
    socket.on('group:message:unsend', async (messageId: string) => {
      try {
        const message = await prisma.groupMessage.findUnique({
          where: { id: messageId },
          select: { senderId: true, groupId: true, deletedAt: true },
        });
        if (!message) return;
        if (message.senderId !== userId) return;
        if (message.deletedAt) return;

        await prisma.groupMessage.update({
          where: { id: messageId },
          data: { deletedAt: new Date() },
        });

        const members = await prisma.groupMember.findMany({ where: { groupId: message.groupId } });
        const payload = { messageId, groupId: message.groupId, senderDisplayName: displayName || username };
        for (const m of members) {
          io.to(`user:${m.userId}`).emit('group:message:unsent', payload);
        }

        console.log(`🗑️  Group message ${messageId} unsent by ${username}`);
      } catch (error) {
        console.error('❌ Error unsending group message:', error);
      }
    });

    socket.on('group:typing', async (data: { groupId: string; isTyping: boolean }) => {
      try {
        const { groupId, isTyping } = data;
        const members = await prisma.groupMember.findMany({ where: { groupId } });
        const senderUser = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, displayName: true, username: true },
        });
        for (const m of members) {
          if (m.userId === userId) continue;
          io.to(`user:${m.userId}`).emit('group:typing', { groupId, userId, displayName: senderUser?.displayName || senderUser?.username, isTyping });
        }
      } catch (err) {
        console.error('❌ group:typing error', err);
      }
    });

  });
}


