import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { authenticateToken } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { panelStates } from '../socket/widgetPanels';
import { getMultiplePresences } from '../lib/redis';
import { deleteWidgetGuestData } from '../lib/widgetHousekeeping';
import { canonicalIp, getVisitorIp, resolveVisitorLocationAsync } from '../lib/visitorLocation';
import { getWidgetDraft } from '../socket/widgetDrafts';
import visitorAlerts from './visitorAlerts';
import { getAutoReplySettings, saveAutoReplySettings, MAX_AUTO_REPLY_LENGTH } from '../services/widgetAutoReply';

const router = Router();
router.use('/visitor-alerts', visitorAlerts);

let _adminIo: any = null;
export function setAdminSocketIO(io: any) { _adminIo = io; }

const replyMessagesDir = path.join(__dirname, '../../uploads/messages');
if (!fs.existsSync(replyMessagesDir)) fs.mkdirSync(replyMessagesDir, { recursive: true });

const allowedReplyMimes = [
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/x-m4a',
  'video/mp4', 'video/quicktime', 'video/webm',
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', 'application/zip',
];

const adminReplyUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, replyMessagesDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname);
      cb(null, `support-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (allowedReplyMimes.includes(file.mimetype)) cb(null, true);
    else cb(new Error(`Invalid file type: ${file.mimetype}`));
  },
});

function uploadReplyFile(req: Request, res: Response, next: NextFunction) {
  adminReplyUpload.single('file')(req as any, res as any, (err: any) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 50MB)' : (err.message || 'Upload failed');
      return res.status(400).json({ error: message });
    }
    next();
  });
}

async function requireSupport(req: Request, res: Response): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: { isSupport: true },
  });
  if (!user?.isSupport) {
    res.status(403).json({ error: 'Support access required' });
    return false;
  }
  return true;
}

function widgetContextOf(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {};
}

function isArchivedContext(context: Record<string, any>): boolean {
  return typeof context.archivedAt === 'string' && context.archivedAt.length > 0;
}

function visitorGroupKey(guest: { id: string; contactEmail?: string | null; widgetContext?: unknown }): string {
  const context = widgetContextOf(guest.widgetContext);
  if (guest.contactEmail) return guest.id;
  const screen = context.screenWidth ? `${context.screenWidth}×${context.screenHeight || ''}` : '';
  const fingerprint = [context.ipAddress, context.userAgent, screen, context.language].filter(Boolean).join('|');
  return (typeof context.visitorKey === 'string' && context.visitorKey) || fingerprint || guest.id;
}

async function markWidgetGuestRead(guestId: string): Promise<number> {
  const result = await prisma.message.updateMany({
    where: { senderId: guestId, status: { not: 'read' }, deletedAt: null },
    data: { status: 'read', readAt: new Date(), isRead: true },
  });
  const count = result?.count ?? 0;
  if (count && _adminIo) {
    _adminIo.to('widget:support').emit('widget:unread', { guestId, unreadCount: 0 });
  }
  return count;
}

router.get('/auto-reply', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    res.set('Cache-Control', 'no-store');
    return res.json(await getAutoReplySettings());
  } catch (err) {
    console.error('Admin auto-reply load error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/auto-reply', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    const { enabled, message } = req.body as { enabled?: unknown; message?: unknown };
    if (typeof enabled !== 'boolean' || typeof message !== 'string') {
      return res.status(400).json({ error: 'enabled and message are required' });
    }
    const trimmed = message.trim();
    if (enabled && !trimmed) {
      return res.status(400).json({ error: 'Auto-reply message is required when auto-reply is on' });
    }
    if (trimmed.length > MAX_AUTO_REPLY_LENGTH) {
      return res.status(400).json({ error: `Auto-reply message must be ${MAX_AUTO_REPLY_LENGTH} characters or less` });
    }
    const saved = await saveAutoReplySettings({ enabled, message: trimmed });
    return res.json(saved);
  } catch (err) {
    console.error('Admin auto-reply save error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Support-only registered-user management.
router.get('/users', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    const users = await prisma.user.findMany({
      where: { isGuest: false, isBot: false },
      select: {
        id: true, email: true, username: true, displayName: true,
        firstName: true, lastName: true, isSupport: true,
        emailVerified: true, phoneVerified: true, createdAt: true, lastSeen: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return res.json(users);
  } catch (err) {
    console.error('Admin users error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.patch('/users/:userId/support', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    const { userId } = req.params as { userId: string };
    if (typeof req.body?.isSupport !== 'boolean') {
      return res.status(400).json({ error: 'isSupport must be a boolean' });
    }
    const target = await prisma.user.findFirst({ where: { id: userId, isGuest: false, isBot: false } });
    if (!target) return res.status(404).json({ error: 'Registered user not found' });
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { isSupport: req.body.isSupport },
      select: { id: true, isSupport: true },
    });
    return res.json(updated);
  } catch (err) {
    console.error('Admin support-role update error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// A cached presence can survive a restart. Only authenticated sockets join
// user rooms, and a room remains live until its last tab disconnects.
async function connectedUsers(): Promise<Set<string>> {
  const adapter = _adminIo?.of('/')?.adapter;
  if (!adapter) return new Set();
  const rooms: Iterable<string> = adapter.allRooms ? await adapter.allRooms() : adapter.rooms.keys();
  return new Set(Array.from(rooms).filter(room => room.startsWith('user:')).map(room => room.slice(5)));
}

async function livePresences() {
  const ids = Array.from(await connectedUsers());
  const cached = ids.length ? await getMultiplePresences(ids).catch(() => []) : [];
  return new Map(ids.map((id, index) => [id, {
    status: cached[index]?.status === 'away' ? 'away' : 'online',
    lastSeen: cached[index]?.lastSeen ?? null,
  }]));
}

router.get('/active-users', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    const presences = await livePresences();
    const activeIds = Array.from(presences.keys());
    if (!activeIds.length) return res.json([]);

    const guests = await prisma.user.findMany({
      where: { id: { in: activeIds }, isGuest: true },
      select: { id: true, displayName: true, contactEmail: true, createdAt: true, widgetContext: true },
    });
    const guestMap = new Map(guests.map(g => [g.id, g]));

    return res.json(activeIds.flatMap(id => {
      const guest = guestMap.get(id);
      if (!guest) return [];
      const presence = presences.get(id);
      const context = (guest.widgetContext && typeof guest.widgetContext === 'object')
        ? guest.widgetContext as Record<string, any> : {};
      return [{
        id: guest.id,
        name: guest.displayName || 'Anonymous visitor',
        contactEmail: guest.contactEmail,
        status: presence?.status || 'offline',
        sessionStartedAt: context.sessionStartedAt || guest.createdAt,
        lastSeen: presence?.lastSeen || null,
        currentPage: context.pageUrl || null,
        pageTitle: context.pageTitle || null,
        referrer: context.referrer || null,
        pathHistory: Array.isArray(context.pathHistory) ? context.pathHistory : (context.pageUrl ? [{ url: context.pageUrl }] : []),
        browser: context.browser || null,
        operatingSystem: context.operatingSystem || null,
        userAgent: context.userAgent || null,
        screen: context.screenWidth ? `${context.screenWidth}×${context.screenHeight || ''}` : null,
        language: context.language || null,
        timezone: context.timezone || null,
        returningVisitor: !!context.returningVisitor,
        detailsEntered: !!context.detailsEntered || !!guest.contactEmail,
        visitCount: Number(context.visitCount || 1),
      }];
    }));
  } catch (err) {
    console.error('Admin active-users error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/widget-contacts', authenticateToken, async (req: Request, res: Response) => {
  try {
  if (!(await requireSupport(req, res))) return;

  const viewerIp = canonicalIp(getVisitorIp(req.headers, req.ip));
  res.set('Cache-Control', 'private, no-store');
  const guests = await prisma.user.findMany({
    where: { isGuest: true },
    select: {
      id: true,
      displayName: true,
      contactEmail: true,
      phoneNumber: true,
      lastSeen: true,
      createdAt: true,
      visitorAssignedToId: true,
      visitorStatus: true,
      visitorTags: true,
      widgetContext: true,
      sentMessages: {
        select: { id: true, content: true, type: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
        take: 1,
      },
      receivedMessages: {
        select: { createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      _count: {
        select: {
          sentMessages: true,
          receivedMessages: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const [presences, tabs] = await Promise.all([
    livePresences(),
    _adminIo?.in?.('widget:guests').fetchSockets() ?? [],
  ]);
  const panels = panelStates(tabs);
  const cacheOnly = req.query.view === 'summary';
  const guestIds = guests.map((g) => g.id);
  const unreadRows = guestIds.length
    ? (await prisma.message.findMany({
        where: {
          senderId: { in: guestIds },
          status: { not: 'read' },
          deletedAt: null,
          type: { not: 'system' },
          recipient: { isSupport: true },
        },
        select: { senderId: true, createdAt: true },
      })) || []
    : [];
  const unreadByGuest = new Map<string, Date[]>();
  for (const row of unreadRows) {
    const createdAt = new Date(row.createdAt);
    const list = unreadByGuest.get(row.senderId) || [];
    list.push(createdAt);
    unreadByGuest.set(row.senderId, list);
  }
  const contacts = await Promise.all(guests.map(async (g) => {
    const totalMessages = g._count.sentMessages + g._count.receivedMessages;
    const firstMessage = g.sentMessages[0] || null;
    const lastReply = g.receivedMessages?.[0]?.createdAt;
    const lastReplyAt = lastReply ? new Date(lastReply).getTime() : 0;
    const presence = presences.get(g.id);
    const context = widgetContextOf(g.widgetContext);
    const archivedAt = isArchivedContext(context) ? context.archivedAt as string : null;
    const archived = !!archivedAt;
    const unreadCount = archived ? 0 : (unreadByGuest.get(g.id) || [])
      .filter((createdAt) => createdAt.getTime() > lastReplyAt).length;
    const resolvedLocation = await resolveVisitorLocationAsync(context.ipAddress || null, {}, { cacheOnly });

    return {
      id: g.id,
      name: g.displayName,
      contactEmail: g.contactEmail,
      phoneNumber: g.phoneNumber,
      assignedToId: g.visitorAssignedToId,
      visitorStatus: g.visitorStatus,
      visitorTags: Array.isArray(g.visitorTags) ? g.visitorTags : [],
      createdAt: g.createdAt,
      hasConversation: totalMessages > 0,
      totalMessages,
      unreadCount,
      archived,
      archivedAt,
          currentPage: context.pageUrl || null,
          pageTitle: context.pageTitle || null,
          pathHistory: Array.isArray(context.pathHistory) ? context.pathHistory : [],
          sessionStartedAt: context.sessionStartedAt || g.createdAt,
          lastSeen: presence?.lastSeen || g.lastSeen || null,
          browser: context.browser || null,
          operatingSystem: context.operatingSystem || null,
          userAgent: context.userAgent || null,
          screen: context.screenWidth ? `${context.screenWidth}×${context.screenHeight || ''}` : null,
          language: context.language || null,
          timezone: context.timezone || null,
          referrer: context.referrer || null,
          entryUrl: context.entryUrl || null,
          entryAt: context.entryAt || null,
          landingReferrer: context.landingReferrer || context.referrer || null,
          utm: context.utm || null,
          returningVisitor: !!context.returningVisitor,
          detailsEntered: !!context.detailsEntered || !!g.contactEmail,
          detailsRequested: !!context.detailsRequested,
          detailsRequestedAt: context.detailsRequestedAt || null,
          conversationStatus: context.conversationStatus || 'active',
          visitCount: Number(context.visitCount || 1),
          location: {
            ipAddress: context.ipAddress || null,
            matchesViewerIp: viewerIp !== null && viewerIp === canonicalIp(context.ipAddress),
            countryCode: resolvedLocation.countryCode || context.countryCode || null,
            country: resolvedLocation.country || context.country || null,
            region: resolvedLocation.region || context.region || null,
            city: resolvedLocation.city || context.city || null,
            postalCode: resolvedLocation.postalCode || null,
            latitude: resolvedLocation.latitude || null,
            longitude: resolvedLocation.longitude || null,
            timezone: resolvedLocation.timezone || context.timezone || null,
            isp: resolvedLocation.isp || null,
            organization: resolvedLocation.organization || null,
            asn: resolvedLocation.asn || null,
          },
      widgetPanels: { [g.id]: panels.has(g.id) ? panels.get(g.id) : presence ? null : false },
      online: presence?.status === 'online',
      status: presence?.status || 'offline',
      firstMessage: firstMessage
        ? { content: firstMessage.content, createdAt: firstMessage.createdAt }
        : null,
    };
  }));

    // Present one anonymous browser visitor instead of one row per short-lived
    // widget session. New widgets provide visitorKey; older local sessions use
    // the server-side browser fingerprint as a backwards-compatible fallback.
    const grouped = new Map<string, any>();
    for (const [index, contact] of contacts.entries()) {
      const stored = guests[index].widgetContext;
      const context = widgetContextOf(stored);
      const fingerprint = [context.ipAddress, contact.userAgent, contact.screen, contact.language].filter(Boolean).join('|');
      const rawKey = contact.contactEmail ? contact.id : ((typeof context.visitorKey === 'string' && context.visitorKey) || fingerprint || contact.id);
      const key = `${contact.archived ? 'archived' : 'live'}:${rawKey}`;
      const existing = grouped.get(key);
      if (!existing) {
        grouped.set(key, { ...contact, visitorGroupKey: rawKey, mergedSessionCount: 1 });
        continue;
      }

      const prefer = contact.online && !existing.online ? contact : existing;
      const history = [...(existing.pathHistory || []), ...(contact.pathHistory || [])]
        .filter((item, index, all) => all.findIndex((candidate) => candidate.url === item.url && candidate.at === item.at) === index)
        .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
      grouped.set(key, {
        ...existing,
        ...prefer,
        id: prefer.id,
        widgetPanels: { ...existing.widgetPanels, ...contact.widgetPanels },
        name: existing.name !== 'Anonymous visitor' ? existing.name : contact.name,
        contactEmail: existing.contactEmail || contact.contactEmail,
        hasConversation: existing.hasConversation || contact.hasConversation,
        totalMessages: existing.totalMessages + contact.totalMessages,
        unreadCount: existing.archived || contact.archived ? 0 : (existing.unreadCount || 0) + (contact.unreadCount || 0),
        firstMessage: existing.firstMessage || contact.firstMessage,
        pathHistory: history,
        visitCount: existing.visitCount + contact.visitCount,
        returningVisitor: existing.returningVisitor || contact.returningVisitor || existing.mergedSessionCount > 0,
        mergedSessionCount: existing.mergedSessionCount + 1,
        visitorGroupKey: rawKey,
        archived: !!(existing.archived || contact.archived),
        archivedAt: existing.archivedAt || contact.archivedAt || null,
      });
    }

    const archiveView = req.query.archived === '1' || req.query.archived === 'true';
    const visible = Array.from(grouped.values()).filter((contact) => archiveView ? contact.archived : !contact.archived);
    if (archiveView) visible.sort((a, b) => String(b.archivedAt || '').localeCompare(String(a.archivedAt || '')));
    return res.json(visible);
  } catch (err) {
    console.error('Admin widget-contacts error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Archive or restore a support conversation. Archived chats stay available in
// the workspace archive and are kept by guest housekeeping.
router.patch('/widget-contacts/:guestId/archive', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    const { guestId } = req.params as { guestId: string };
    const archived = req.body?.archived !== false;
    const guest = await prisma.user.findFirst({
      where: { id: guestId, isGuest: true },
      select: { id: true, contactEmail: true, widgetContext: true },
    });
    if (!guest) return res.status(404).json({ error: 'Guest not found' });

    const targetKey = visitorGroupKey(guest);
    const allGuests = (await prisma.user.findMany({
      where: { isGuest: true },
      select: { id: true, contactEmail: true, widgetContext: true },
    })) || [];
    let targets = allGuests.filter((candidate) => visitorGroupKey(candidate) === targetKey);
    if (!targets.length) targets = [guest];

    const archivedAt = archived ? new Date().toISOString() : null;
    const updatedIds = targets.map((target) => target.id);
    await Promise.all(targets.map((target) => {
      const previous = widgetContextOf(target.widgetContext);
      const next = { ...previous };
      if (archived) next.archivedAt = archivedAt;
      else delete next.archivedAt;
      return prisma.user.update({
        where: { id: target.id },
        data: { widgetContext: next },
      });
    }));

    if (_adminIo) {
      const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
      for (const support of supportUsers || []) {
        _adminIo.to(`user:${support.id}`).emit('widget:visitor:archived', {
          guestId, guestIds: updatedIds, archived, archivedAt,
        });
      }
    }

    return res.json({ success: true, archived, archivedAt, guestIds: updatedIds });
  } catch (err) {
    console.error('Admin archive widget-contact error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Ask a live visitor to provide contact details in their widget.
router.post('/widget-contacts/:guestId/request-details', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    const { guestId } = req.params as { guestId: string };
    const guest = await prisma.user.findFirst({
      where: { id: guestId, isGuest: true },
      select: { id: true, displayName: true, widgetContext: true },
    });
    if (!guest) return res.status(404).json({ error: 'Guest not found' });

    const requestedAt = new Date().toISOString();
    const previous = widgetContextOf(guest.widgetContext);
    if (isArchivedContext(previous)) {
      return res.status(409).json({ error: 'Conversation is archived. Restore it before requesting details.' });
    }
    await prisma.user.update({
      where: { id: guestId },
      data: { widgetContext: { ...previous, detailsRequested: true, detailsRequestedAt: requestedAt } },
    });

    if (_adminIo) {
      _adminIo.to(`user:${guestId}`).emit('widget:details-request', {
        guestId,
        requestedAt,
        requestedBy: req.user!.userId,
      });
    }
    return res.json({ success: true, requestedAt });
  } catch (err) {
    console.error('Admin request visitor details error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/widget-contacts/:guestId/messages', authenticateToken, async (req: Request, res: Response) => {
  try {
  if (!(await requireSupport(req, res))) return;

  const { guestId } = req.params as { guestId: string };

  const guest = await prisma.user.findFirst({
    where: { id: guestId, isGuest: true },
    select: { id: true, displayName: true, contactEmail: true, phoneNumber: true, widgetContext: true },
  });

  if (!guest) {
    return res.status(404).json({ error: 'Guest not found' });
  }

  await markWidgetGuestRead(guestId);

  const messages = await prisma.message.findMany({
    where: {
      OR: [{ senderId: guestId }, { recipientId: guestId }],
    },
    select: {
      id: true,
      content: true,
      type: true,
      senderId: true,
      recipientId: true,
      status: true,
      readAt: true,
      createdAt: true,
      fileUrl: true,
      fileName: true,
      fileSize: true,
      fileType: true,
      sender: { select: { displayName: true, isGuest: true, isSupport: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  const events = prisma.visitorEvent?.findMany
    ? await prisma.visitorEvent.findMany({
        where: { visitorId: guestId },
        select: { id: true, type: true, pageUrl: true, pageTitle: true, metadata: true, occurredAt: true },
        orderBy: { occurredAt: 'asc' },
        take: 200,
      })
    : [];

  return res.json({ guest, messages, events, draft: getWidgetDraft(guestId) });
  } catch (err) {
    console.error('Admin widget-contacts messages error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/widget-contacts/:guestId/read', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    const { guestId } = req.params as { guestId: string };
    const guest = await prisma.user.findFirst({
      where: { id: guestId, isGuest: true },
      select: { id: true },
    });
    if (!guest) return res.status(404).json({ error: 'Guest not found' });
    await markWidgetGuestRead(guestId);
    return res.json({ success: true, unreadCount: 0 });
  } catch (err) {
    console.error('Admin mark widget thread read error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/widget-metrics', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!(await requireSupport(req, res))) return;
    const days = Math.min(Math.max(Number(req.query.days || 30), 1), 90);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const [visitors, events] = await Promise.all([
      prisma.user.findMany({ where: { isGuest: true, createdAt: { gte: since } }, select: { id: true } }),
      prisma.visitorEvent.findMany({ where: { occurredAt: { gte: since } }, select: { visitorId: true, type: true, occurredAt: true } }),
    ]);
    const visitorIds = new Set(visitors.map((visitor) => visitor.id));
    const onlineIds = Array.from(await connectedUsers());
    const uniqueVisitors = new Set(events.map((event) => event.visitorId));
    const count = (type: string) => events.filter((event) => event.type === type).length;
    const chatVisitors = new Set(events.filter((event) => event.type === 'chat_started').map((event) => event.visitorId));
    return res.json({
      days,
      visitors: Math.max(visitorIds.size, uniqueVisitors.size),
      activeVisitors: onlineIds.filter((id) => visitorIds.has(id)).length,
      widgetOpens: count('widget_open'),
      pageViews: count('page_view'),
      chatsStarted: chatVisitors.size,
      messagesSent: count('message_sent'),
      detailsSubmitted: count('contact_details_submitted'),
      chatConversionRate: uniqueVisitors.size ? Math.round((chatVisitors.size / uniqueVisitors.size) * 1000) / 10 : 0,
    });
  } catch (err) {
    console.error('Admin widget metrics error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/widget-contacts/:guestId', authenticateToken, async (req: Request, res: Response) => {
  try {
  if (!(await requireSupport(req, res))) return;

  const { guestId } = req.params as { guestId: string };

  const guest = await prisma.user.findFirst({
    where: { id: guestId, isGuest: true },
  });

  if (!guest) {
    return res.status(404).json({ error: 'Guest not found' });
  }

  await deleteWidgetGuestData(guestId);
  _adminIo?.to(`user:${guestId}`).emit('widget:session-deleted', { guestId });

  return res.json({ success: true });
  } catch (err) {
    console.error('Admin delete widget-contact error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/widget-contacts/:guestId/reply', authenticateToken, uploadReplyFile, async (req: Request, res: Response) => {
  try {
    const uploadFile = (req as Request & { file?: Express.Multer.File }).file;
    if (!(await requireSupport(req, res))) {
      if (uploadFile?.path && fs.existsSync(uploadFile.path)) fs.unlinkSync(uploadFile.path);
      return;
    }

    const { guestId } = req.params as { guestId: string };
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';

    if (!content && !uploadFile) {
      return res.status(400).json({ error: 'Message content is required' });
    }

    const guest = await prisma.user.findFirst({
      where: { id: guestId, isGuest: true },
    });

    if (!guest) {
      if (uploadFile?.path && fs.existsSync(uploadFile.path)) fs.unlinkSync(uploadFile.path);
      return res.status(404).json({ error: 'Guest not found' });
    }

    if (isArchivedContext(widgetContextOf(guest.widgetContext))) {
      if (uploadFile?.path && fs.existsSync(uploadFile.path)) fs.unlinkSync(uploadFile.path);
      return res.status(409).json({ error: 'Conversation is archived. Restore it before replying.' });
    }

    const supportUserId = req.user!.userId;

    let conversation = await prisma.conversation.findFirst({
      where: {
        OR: [
          { participantA: supportUserId, participantB: guestId },
          { participantA: guestId, participantB: supportUserId },
        ],
      },
    });

    if (!conversation) {
      conversation = await prisma.conversation.create({
        data: { participantA: supportUserId, participantB: guestId, initiatorId: supportUserId, status: 'accepted' },
      });
    }

    const isAudio = Boolean(uploadFile?.mimetype.startsWith('audio/'));
    const messageType = uploadFile
      ? (uploadFile.mimetype.startsWith('image/') ? 'image'
        : uploadFile.mimetype.startsWith('video/') ? 'video'
        : isAudio ? 'audio' : 'file')
      : 'text';
    const fileUrl = uploadFile ? `/uploads/messages/${uploadFile.filename}` : null;
    const messageContent = uploadFile
      ? (isAudio ? 'Voice message' : (content || uploadFile.originalname))
      : content;

    const message = await prisma.message.create({
      data: {
        senderId: supportUserId,
        recipientId: guestId,
        content: messageContent,
        type: messageType,
        status: 'sent',
        ...(uploadFile ? {
          fileUrl,
          fileName: uploadFile.originalname,
          fileSize: uploadFile.size,
          fileType: uploadFile.mimetype,
        } : {}),
      },
      select: {
        id: true,
        senderId: true,
        recipientId: true,
        content: true,
        type: true,
        fileUrl: true,
        fileName: true,
        fileSize: true,
        fileType: true,
        status: true,
        createdAt: true,
        sender: { select: { displayName: true, profileImage: true, isGuest: true, isSupport: true } },
      },
    });

    await markWidgetGuestRead(guestId);

    const guestContext = guest.widgetContext && typeof guest.widgetContext === 'object' ? guest.widgetContext as Record<string, any> : {};
    const { autoReplySentAt: _autoReplySentAt, ...guestRest } = guestContext;
    const nextGuestContext = { ...guestRest, conversationStatus: 'waiting', lastAgentReplyAt: new Date().toISOString() };
    await prisma.user.update({
      where: { id: guestId },
      data: { widgetContext: nextGuestContext },
    });

    if (_adminIo) {
      _adminIo.to(`user:${guestId}`).emit('message:received', {
        ...message,
        senderDisplayName: message.sender.displayName,
        senderProfileImage: message.sender.profileImage,
        senderIsGuest: false,
        senderIsSupport: true,
        timestamp: message.createdAt,
      });
      const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
      for (const support of supportUsers) _adminIo.to(`user:${support.id}`).emit('widget:visitor:context', { visitorId: guestId, context: nextGuestContext });
    }

    return res.json({ message });
  } catch (err) {
    const uploadFile = (req as Request & { file?: Express.Multer.File }).file;
    if (uploadFile?.path && fs.existsSync(uploadFile.path)) {
      try { fs.unlinkSync(uploadFile.path); } catch { /* best effort */ }
    }
    console.error('Admin reply error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
