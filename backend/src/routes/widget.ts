import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { authenticateToken } from '../middleware/auth';
import { getPresence } from '../lib/redis';
import { getOrCreateConversation } from '../lib/conversation';
import { deleteWidgetGuestBatch, deleteWidgetGuestData } from '../lib/widgetHousekeeping';
import { getVisitorIp, resolveVisitorLocationAsync } from '../lib/visitorLocation';
import { getAutoReplySettings, shouldSendAutoReply } from '../services/widgetAutoReply';

const router = Router();

// Socket.IO reference — set after server starts
let _widgetIo: any = null;
export function setWidgetSocketIO(io: any) { _widgetIo = io; }

// All widget endpoints are open to any origin (used by 3rd-party sites)
const widgetCors = cors({ origin: '*', credentials: false });
router.use(widgetCors);
router.options('/{*splat}', widgetCors);

async function hasOnlineSupport(agent: { id: string }): Promise<boolean> {
  let agents: { id: string }[] = [agent];
  try {
    const list = await prisma.user.findMany({
      where: { isSupport: true, emailVerified: true },
      select: { id: true },
    });
    if (list?.length) agents = list;
  } catch { /* fall back to the primary agent */ }
  for (const candidate of agents) {
    try {
      const presence = await getPresence(candidate.id);
      if (presence?.status === 'online') return true;
    } catch { /* Redis unavailable — treat as offline */ }
  }
  return false;
}

async function getVisitorServerContext(req: Request): Promise<Record<string, string | null>> {
  const ip = getVisitorIp(req.headers, req.ip);
  return resolveVisitorLocationAsync(ip, req.headers);
}

function mergeVisitorContext(previousValue: unknown, incoming: Record<string, any>, forceDetails = false): Record<string, any> {
  const previous = previousValue && typeof previousValue === 'object' ? previousValue as Record<string, any> : {};
  const url = typeof incoming.pageUrl === 'string' ? incoming.pageUrl.slice(0, 1000) : null;
  const history = Array.isArray(previous.pathHistory) ? previous.pathHistory : [];
  const changedPage = !!url && history[history.length - 1]?.url !== url;
  const nextHistory = changedPage
    ? [...history, { url, title: incoming.pageTitle || null, at: new Date().toISOString() }].slice(-50)
    : history;
  const visitCount = Math.max(Number(previous.visitCount || 0), 1) + (changedPage ? 1 : 0);
  return {
    ...previous,
    ...incoming,
    pageUrl: url || previous.pageUrl || null,
    pathHistory: nextHistory,
    visitCount,
    returningVisitor: !!previous.returningVisitor || visitCount > 1,
    detailsEntered: !!previous.detailsEntered || !!incoming.detailsEntered || forceDetails,
    sessionStartedAt: previous.sessionStartedAt || incoming.sessionStartedAt || new Date().toISOString(),
    lastContextAt: new Date().toISOString(),
    conversationStatus: previous.conversationStatus === 'resolved' ? 'reopened' : (previous.conversationStatus || 'active'),
    entryUrl: previous.entryUrl || incoming.pageUrl || null,
    entryAt: previous.entryAt || new Date().toISOString(),
    landingReferrer: previous.landingReferrer || incoming.referrer || null,
    utm: previous.utm || incoming.utm || null,
  };
}

// Creates an anonymous visitor record before the visitor submits the chat form.
// The returned JWT is used only for the visitor's presence socket and can later
// be upgraded by /guest-session when the visitor enters their details.
router.post('/visitor-session', async (req: Request, res: Response) => {
  try {
    const incomingContext = req.body?.context && typeof req.body.context === 'object' ? req.body.context : {};
    const context = {
      ...incomingContext,
      ...(await getVisitorServerContext(req)),
      sessionStartedAt: new Date().toISOString(),
      visitCount: 1,
      returningVisitor: false,
    };

    // The widget can call this endpoint again after a reload if its token was
    // lost during a script/certificate failure. Reuse the visitor-keyed guest
    // instead of creating another anonymous contact for the same browser.
    const visitorKey = typeof incomingContext.visitorKey === 'string' ? incomingContext.visitorKey : null;
    const browserFingerprint = [
      context.ipAddress,
      incomingContext.browser,
      incomingContext.operatingSystem,
      incomingContext.screenWidth,
      incomingContext.screenHeight,
      incomingContext.language,
      incomingContext.timezone,
    ].filter(Boolean).join('|');
    if (visitorKey || browserFingerprint) {
      const recentGuests = await prisma.user.findMany({
        where: { isGuest: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: { id: true, widgetContext: true, createdAt: true },
      });
      const existing = recentGuests.find((guest) => {
        const previous = guest.widgetContext && typeof guest.widgetContext === 'object' ? guest.widgetContext as Record<string, any> : null;
        const previousFingerprint = previous ? [
          previous.ipAddress,
          previous.browser,
          previous.operatingSystem,
          previous.screenWidth,
          previous.screenHeight,
          previous.language,
          previous.timezone,
        ].filter(Boolean).join('|') : '';
        return visitorKey ? previous?.visitorKey === visitorKey :
          (!!browserFingerprint && previousFingerprint === browserFingerprint);
      });
      if (existing) {
        const mergedContext = mergeVisitorContext(existing.widgetContext, context);
        await prisma.user.update({ where: { id: existing.id }, data: { widgetContext: mergedContext } });
        const token = jwt.sign({ userId: existing.id }, process.env.JWT_SECRET || 'your-secret-key', { expiresIn: '24h' });
        return res.json({ token, guestId: existing.id, reused: true });
      }
    }

    const slug = `widget_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const hashedPassword = await bcrypt.hash(slug + '_guest', 10);
    const guest = await prisma.user.create({
      data: {
        username: slug,
        displayName: 'Anonymous visitor',
        email: null,
        contactEmail: null,
        password: hashedPassword,
        emailVerified: true,
        isGuest: true,
        privacyOnlineStatus: 'nobody',
        widgetContext: mergeVisitorContext({}, context),
      },
      select: { id: true },
    });
    const token = jwt.sign({ userId: guest.id }, process.env.JWT_SECRET || 'your-secret-key', { expiresIn: '24h' });
    return res.json({ token, guestId: guest.id });
  } catch (err) {
    console.error('❌ widget/visitor-session error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Store meaningful engagement events in batches. Heartbeats and presence stay
// in widgetContext; this table is reserved for analytics-worthy actions.
router.post('/engagement-events', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const visitorId = req.user?.userId;
    if (!visitorId) return res.status(401).json({ error: 'Unauthorized' });
    const visitor = await prisma.user.findFirst({ where: { id: visitorId, isGuest: true }, select: { id: true } });
    if (!visitor) return res.status(403).json({ error: 'Guest session required' });

    const allowed = new Set(['page_view', 'widget_open', 'chat_started', 'message_sent', 'contact_details_submitted', 'cta_clicked']);
    const input = Array.isArray(req.body?.events) ? req.body.events.slice(0, 25) : [];
    const events = input
      .filter((event: any) => event && allowed.has(event.type))
      .map((event: any) => ({
        id: crypto.randomUUID(),
        visitorId,
        type: event.type,
        pageUrl: typeof event.pageUrl === 'string' ? event.pageUrl.slice(0, 1000) : null,
        pageTitle: typeof event.pageTitle === 'string' ? event.pageTitle.slice(0, 300) : null,
        metadata: event.metadata && typeof event.metadata === 'object' ? event.metadata : undefined,
        occurredAt: event.occurredAt ? new Date(event.occurredAt) : new Date(),
      }));
    if (events.length) await prisma.visitorEvent.createMany({ data: events });
    return res.json({ accepted: events.length });
  } catch (err) {
    console.error('❌ widget/engagement-events error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Development-only reset for the current widget visitor. This is deliberately
// unavailable in production so it cannot become a public guest-delete API.
router.post('/reset-session', authenticateToken as any, async (req: any, res: Response) => {
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_WIDGET_DEV_RESET !== '1') {
    return res.status(404).json({ error: 'Not found' });
  }
  try {
    const guestId = req.user?.userId;
    const guest = guestId ? await prisma.user.findFirst({ where: { id: guestId, isGuest: true }, select: { id: true } }) : null;
    if (!guest) return res.status(404).json({ error: 'Guest session not found' });
    await deleteGuestUser(guest.id);
    return res.json({ success: true });
  } catch (err) {
    console.error('❌ widget/reset-session error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Shared: delete a guest user and all their data ────────────────────────────
export async function deleteGuestUser(guestId: string): Promise<void> {
  try {
    // Delete messages, conversations, visitor events, uploads, and then the user.
    await deleteWidgetGuestData(guestId);
  } catch (err) {
    console.error('❌ deleteGuestUser error:', err);
  }
}

// ── Cleanup: delete disposable anonymous guests older than 24 hours ───────────
export async function cleanupStaleGuests(): Promise<void> {
  try {
    // Match the widget's 24-hour local session token lifetime so a retained
    // anonymous browser session is never pointed at a deleted guest record.
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Find all guest users created more than 24 hours ago
    const staleGuests = await prisma.user.findMany({
      where: { isGuest: true, createdAt: { lt: cutoff } },
      select: { id: true, contactEmail: true, widgetContext: true },
    });

    if (!staleGuests.length) return;

    // Find which of those have at least one conversation
    const guestIds = staleGuests.map(g => g.id);
    const withConversations = await prisma.conversation.findMany({
      where: {
        OR: [
          { participantA: { in: guestIds } },
          { participantB: { in: guestIds } },
        ],
      },
      select: { participantA: true, participantB: true },
    });

    const hasConvo = new Set<string>();
    for (const c of withConversations) {
      hasConvo.add(c.participantA);
      hasConvo.add(c.participantB);
    }

    const liveIds = new Set<string>();
    await Promise.all(staleGuests.map(async (guest) => {
      try {
        const presence = await getPresence(guest.id);
        if (presence?.status === 'online' || presence?.status === 'away') liveIds.add(guest.id);
      } catch { /* Redis may be unavailable during startup */ }
    }));

    // Keep conversations and visitors who supplied contact details. Anonymous
    // records with no conversation are disposable after the retention window.
    const toDelete = staleGuests.filter(g => {
      const context = g.widgetContext && typeof g.widgetContext === 'object' ? g.widgetContext as Record<string, any> : {};
      return !hasConvo.has(g.id) && !liveIds.has(g.id) && !g.contactEmail && !context.detailsEntered && !context.archivedAt;
    });
    if (!toDelete.length) return;

    // Delete their messages, conversations, visitor events, and uploaded files.
    await deleteWidgetGuestBatch(toDelete.map(g => g.id));

    console.log(`🧹 Cleaned up ${toDelete.length} stale guest user(s)`);
  } catch (err) {
    console.error('❌ cleanupStaleGuests error:', err);
  }
}

/**
 * @swagger
 * /api/widget/support-agent:
 *   get:
 *     summary: Get active support agent public info
 *     tags: [Widget]
 *     security: []
 *     responses:
 *       200:
 *         description: Support agent info
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                 displayName:
 *                   type: string
 *                 username:
 *                   type: string
 *                 profileImage:
 *                   type: string
 *                   nullable: true
 *       404:
 *         description: No support agent configured
 */
// ── GET /api/widget/support-agent ─────────────────────────────────────────────
// Returns the active support agent's public info so the widget can display it
router.get('/support-agent', async (_req: Request, res: Response) => {
  try {
    const agent = await prisma.user.findFirst({
      where: { isSupport: true, emailVerified: true },
      select: {
        id: true,
        displayName: true,
        username: true,
        profileImage: true,
      },
    });

    if (!agent) {
      return res.status(404).json({ error: 'No support agent configured' });
    }

    const online = await hasOnlineSupport(agent);

    return res.json({
      id: agent.id,
      displayName: agent.displayName || agent.username,
      username: agent.username,
      profileImage: agent.profileImage,
      online,
    });
  } catch (err) {
    console.error('❌ widget/support-agent error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * @swagger
 * /api/widget/guest-session:
 *   post:
 *     summary: Create or resume a guest chat session
 *     tags: [Widget]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [guestName]
 *             properties:
 *               guestName:
 *                 type: string
 *               guestId:
 *                 type: string
 *                 description: Provide to resume an existing session
 *     responses:
 *       200:
 *         description: Session created or resumed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token:
 *                   type: string
 *                 guestId:
 *                   type: string
 *                 guestName:
 *                   type: string
 *                 supportAgentId:
 *                   type: string
 *       503:
 *         description: No support agent available
 */
// ── POST /api/widget/guest-session ────────────────────────────────────────────
// Creates (or resumes) a guest user and returns a short-lived JWT
router.post('/guest-session', async (req: Request, res: Response) => {
  try {
    const { guestName, guestId, contactEmail, context } = req.body as {
      guestName: string;
      guestId?: string;
      contactEmail?: string;
      context?: Record<string, any>;
    };

    if (!guestName || !guestName.trim()) {
      return res.status(400).json({ error: 'guestName is required' });
    }

    const trimmedName = guestName.trim().slice(0, 60);
    const trimmedEmail = contactEmail?.trim().slice(0, 255) || null;
    const enrichedContext: Record<string, any> | undefined = context ? { ...context, ...(await getVisitorServerContext(req)), detailsEntered: true } : undefined;

    // Find support agent
    const agent = await prisma.user.findFirst({
      where: { isSupport: true, emailVerified: true },
      select: { id: true },
    });

    if (!agent) {
      return res.status(503).json({ error: 'Support is currently unavailable' });
    }

    let guestUser;

    // If the widget provides a guestId, try to resume that session
    if (guestId) {
      guestUser = await prisma.user.findFirst({
        where: { id: guestId, isGuest: true },
        select: { id: true, username: true, displayName: true, widgetContext: true },
      });
    }

    // If a refresh cleared the stored guest ID, recover the same anonymous
    // visitor from the stable widget key/device fingerprint before creating
    // anything new.
    if (!guestUser && enrichedContext) {
      const visitorKey = typeof enrichedContext.visitorKey === 'string' ? enrichedContext.visitorKey : null;
      const fingerprint = [
        enrichedContext.ipAddress,
        enrichedContext.browser,
        enrichedContext.operatingSystem,
        enrichedContext.screenWidth,
        enrichedContext.screenHeight,
        enrichedContext.language,
        enrichedContext.timezone,
      ].filter(Boolean).join('|');
      const recentGuests = await prisma.user.findMany({
        where: { isGuest: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: { id: true, username: true, displayName: true, widgetContext: true },
      });
      guestUser = recentGuests.find((candidate) => {
        const previous = candidate.widgetContext && typeof candidate.widgetContext === 'object' ? candidate.widgetContext as Record<string, any> : {};
        const previousFingerprint = [
          previous.ipAddress,
          previous.browser,
          previous.operatingSystem,
          previous.screenWidth,
          previous.screenHeight,
          previous.language,
          previous.timezone,
        ].filter(Boolean).join('|');
        return visitorKey ? previous.visitorKey === visitorKey : (!!fingerprint && previousFingerprint === fingerprint);
      });
    }

    // Create a new guest user if no existing session
    if (!guestUser) {
      const slug = `widget_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const hashedPassword = await bcrypt.hash(slug + '_guest', 10);

      guestUser = await prisma.user.create({
        data: {
          username: slug,
          displayName: trimmedName,
          email: null,
          contactEmail: trimmedEmail,
          password: hashedPassword,
          emailVerified: true,
          isGuest: true,
          privacyOnlineStatus: 'nobody',
          ...(enrichedContext && { widgetContext: mergeVisitorContext({}, enrichedContext, true) }),
        },
        select: { id: true, username: true, displayName: true },
      });
    } else {
      guestUser = await prisma.user.update({
        where: { id: guestUser.id },
        data: {
          displayName: trimmedName,
          ...(trimmedEmail && { contactEmail: trimmedEmail }),
          ...(enrichedContext && { widgetContext: mergeVisitorContext(guestUser.widgetContext, enrichedContext, true) }),
        },
        select: { id: true, username: true, displayName: true },
      });
    }

    // Issue a short-lived JWT (same shape as auth JWT so existing WS middleware accepts it)
    const token = jwt.sign(
      { userId: guestUser.id },
      process.env.JWT_SECRET || 'your-secret-key',
      { expiresIn: '24h' }
    );

    return res.json({
      token,
      guestId: guestUser.id,
      guestName: guestUser.displayName,
      supportAgentId: agent.id,
    });
  } catch (err) {
    console.error('❌ widget/guest-session error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// Save details requested by a support agent without creating a new account or
// replacing the visitor's persistent guest conversation.
router.patch('/guest-details', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const guestId = req.user?.userId;
    if (!guestId) return res.status(401).json({ error: 'Unauthorized' });
    const guest = await prisma.user.findFirst({
      where: { id: guestId, isGuest: true },
      select: { id: true, widgetContext: true },
    });
    if (!guest) return res.status(403).json({ error: 'Guest session required' });

    // The visitor can dismiss the request without changing their details.
    if (req.body?.dismiss === true) {
      const previous = guest.widgetContext && typeof guest.widgetContext === 'object'
        ? guest.widgetContext as Record<string, any> : {};
      const nextContext = {
        ...previous,
        detailsRequested: false,
        detailsRequestDismissedAt: new Date().toISOString(),
      };
      await prisma.user.update({ where: { id: guestId }, data: { widgetContext: nextContext } });
      if (_widgetIo) {
        const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
        for (const support of supportUsers) _widgetIo.to(`user:${support.id}`).emit('widget:visitor:context', { visitorId: guestId, context: nextContext });
      }
      return res.json({ success: true, dismissed: true });
    }

    const firstName = typeof req.body?.firstName === 'string' ? req.body.firstName.trim().slice(0, 60) : '';
    const contactEmail = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 255) : '';
    const phoneNumber = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber.trim().slice(0, 40) : '';
    if (!firstName) return res.status(400).json({ error: 'First name is required' });
    if (!contactEmail && !phoneNumber) return res.status(400).json({ error: 'Email or phone number is required' });
    if (contactEmail && !/^\S+@\S+\.\S+$/.test(contactEmail)) return res.status(400).json({ error: 'Enter a valid email address' });

    const previous = guest.widgetContext && typeof guest.widgetContext === 'object'
      ? guest.widgetContext as Record<string, any> : {};
    const nextContext = {
      ...previous,
      detailsEntered: true,
      detailsRequested: false,
      detailsSubmittedAt: new Date().toISOString(),
    };
    const updated = await prisma.user.update({
      where: { id: guestId },
      data: {
        displayName: firstName,
        ...(contactEmail ? { contactEmail } : {}),
        ...(phoneNumber ? { phoneNumber } : {}),
        widgetContext: nextContext,
      },
      select: { id: true, displayName: true, contactEmail: true, phoneNumber: true, widgetContext: true },
    });

    if (_widgetIo) {
      const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
      const event = { visitorId: guestId, context: nextContext };
      for (const support of supportUsers) _widgetIo.to(`user:${support.id}`).emit('widget:visitor:context', event);
    }
    return res.json({ success: true, guest: updated });
  } catch (err) {
    console.error('❌ widget/guest-details error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * @swagger
 * /api/widget/history:
 *   get:
 *     summary: Get message history for a resumed guest session
 *     description: Returns the last 100 messages for the authenticated guest.
 *     tags: [Widget]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Message history
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 messages:
 *                   type: array
 *                   items:
 *                     type: object
 *       403:
 *         description: Not a guest session
 */
// ── GET /api/widget/history ───────────────────────────────────────────────────
// Returns message history for a resumed guest session (last 100 messages)
// A missing guest is distinct from a new visitor who has never chatted.
router.get('/session-state', authenticateToken, async (req: Request, res: Response) => {
  const guestId = req.user!.userId;
  const guest = await prisma.user.findUnique({
    where: { id: guestId },
    select: { isGuest: true },
  });
  res.set('Cache-Control', 'no-store');
  if (!guest) return res.json({ exists: false });
  if (!guest.isGuest) return res.sendStatus(403);
  const [messages, conversation] = await Promise.all([
    prisma.message.count({ where: { type: { not: 'system' }, OR: [{ senderId: guestId }, { recipientId: guestId }] } }),
    prisma.conversation.findFirst({ where: { OR: [{ participantA: guestId }, { participantB: guestId }] }, select: { id: true } }),
  ]);
  return res.json({ exists: true, hasConversation: !!conversation, hasMessages: messages > 0 });
});

router.post('/receipts', authenticateToken, async (req: Request, res: Response) => {
  const guestId = req.user!.userId;
  const { ids, status } = req.body || {};
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      !ids.every(id => typeof id === 'string' && id.length <= 128) ||
      (status !== 'delivered' && status !== 'read')) return res.sendStatus(400);
  const guest = await prisma.user.findFirst({ where: { id: guestId, isGuest: true }, select: { id: true } });
  if (!guest) return res.sendStatus(403);
  const where = { id: { in: ids }, recipientId: guestId, sender: { isSupport: true } };
  const updated = await prisma.message.updateMany({
    where: { ...where, status: { in: status === 'read' ? ['sent', 'delivered'] : ['sent'] } },
    data: status === 'read' ? { status, readAt: new Date() } : { status },
  });
  if (updated.count && _widgetIo) {
    const messages = await prisma.message.findMany({ where, select: { id: true, status: true } });
    _widgetIo.to('widget:support').emit('widget:receipts', { guestId, messages });
  }
  return res.sendStatus(204);
});

router.get('/history', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const guestId = req.user?.userId;
    if (!guestId) return res.status(401).json({ error: 'Unauthorized' });

    const guest = await prisma.user.findUnique({
      where: { id: guestId },
      select: { id: true, isGuest: true },
    });
    if (!guest?.isGuest) return res.status(403).json({ error: 'Not a guest session' });

    const messages = await prisma.message.findMany({
      where: {
        type: { not: 'system' },
        OR: [
          // Keep the guest's complete persistent thread even if the assigned
          // support agent changes between visits.
          { senderId: guestId },
          { recipientId: guestId },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        id: true,
        status: true,
        senderId: true,
        recipientId: true,
        content: true,
        type: true,
        fileUrl: true,
        fileName: true,
        fileSize: true,
        fileType: true,
        audioWaveform: true,
        audioDuration: true,
        createdAt: true,
        sender: { select: { displayName: true, profileImage: true, isGuest: true, isSupport: true } },
      },
    });

    return res.json({ messages });
  } catch (err) {
    console.error('❌ widget/history error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * @swagger
 * /api/widget/upload:
 *   post:
 *     summary: Upload a file from a guest widget session
 *     tags: [Widget]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: File to upload (50 MB max)
 *     responses:
 *       200:
 *         description: File uploaded and message created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: object
 *       403:
 *         description: Not a guest session
 *       503:
 *         description: No support agent available
 */
// ── POST /api/widget/upload ───────────────────────────────────────────────────
// Allows guest users to upload file attachments
const messagesDir = path.join(__dirname, '../../uploads/messages');
if (!fs.existsSync(messagesDir)) fs.mkdirSync(messagesDir, { recursive: true });

const widgetStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, messagesDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `widget-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
  },
});

const allowedMimes = [
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/x-m4a',
  'video/mp4', 'video/quicktime', 'video/webm',
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain', 'application/zip',
];

const widgetUpload = multer({
  storage: widgetStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    cb(null, allowedMimes.includes(file.mimetype));
  },
});

/** POST /upload — Upload a file attachment from a guest widget session */
router.post('/upload', authenticateToken as any, widgetUpload.single('file') as any, async (req: any, res: Response) => {
  try {
    const guestId = req.user?.userId;
    if (!guestId) return res.status(401).json({ error: 'Unauthorized' });

    const guest = await prisma.user.findUnique({ where: { id: guestId }, select: { id: true, isGuest: true } });
    if (!guest?.isGuest) return res.status(403).json({ error: 'Not a guest session' });

    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const agent = await prisma.user.findFirst({ where: { isSupport: true, emailVerified: true }, select: { id: true } });
    if (!agent) return res.status(503).json({ error: 'Support unavailable' });

    const convo = await getOrCreateConversation(guestId, agent.id);
    const guestUser = await prisma.user.findUnique({
      where: { id: guestId },
      select: { username: true, displayName: true, profileImage: true, isGuest: true, isSupport: true, widgetContext: true },
    });

    const fileUrl = `/uploads/messages/${req.file.filename}`;

    const isImage = req.file.mimetype.startsWith('image/');
    const isVideo = req.file.mimetype.startsWith('video/');
    const msgType = isImage ? 'image' : isVideo ? 'video' : 'file';

    const message = await prisma.message.create({
      data: {
        senderId: guestId,
        recipientId: agent.id,
        content: fileUrl,
        type: msgType,
        fileUrl: fileUrl,
        fileName: req.file.originalname,
        fileSize: req.file.size,
        fileType: req.file.mimetype,
        status: 'sent',
      },
      select: { id: true, senderId: true, recipientId: true, content: true, type: true, fileUrl: true, fileName: true, fileSize: true, fileType: true, status: true, createdAt: true },
    });

    const uploadContext = guestUser?.widgetContext && typeof guestUser.widgetContext === 'object'
      ? guestUser.widgetContext as Record<string, any> : {};
    if (uploadContext.archivedAt) {
      const { archivedAt: _archivedAt, ...restContext } = uploadContext;
      const nextContext = { ...restContext, conversationStatus: 'active', conversationReopenedAt: new Date().toISOString() };
      await prisma.user.update({ where: { id: guestId }, data: { widgetContext: nextContext } });
      if (_widgetIo) {
        const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
        for (const support of supportUsers || []) {
          _widgetIo.to(`user:${support.id}`).emit('widget:visitor:context', { visitorId: guestId, context: nextContext });
        }
      }
    }

    if (_widgetIo) {
      if (guestUser?.isGuest) _widgetIo.to('widget:support').emit('widget:message:new', { id: message.id, guestId });
      _widgetIo.to(`user:${agent.id}`).emit('message:received', {
        id: message.id,
        senderId: message.senderId,
        recipientId: message.recipientId,
        senderUsername: guestUser?.username || '',
        senderDisplayName: guestUser?.displayName || null,
        senderProfileImage: guestUser?.profileImage || null,
        senderIsGuest: guestUser?.isGuest ?? true,
        senderIsSupport: guestUser?.isSupport ?? false,
        content: message.content,
        type: message.type,
        timestamp: message.createdAt,
        createdAt: message.createdAt,
        status: message.status,
        fileUrl: message.fileUrl,
        fileName: message.fileName,
        fileSize: message.fileSize,
        fileType: message.fileType,
        conversationId: convo.id,
        conversationStatus: convo.status,
      });
    }

    return res.json({ message });
  } catch (err) {
    console.error('❌ widget/upload error:', err);
    return res.status(500).json({ error: 'Upload failed' });
  }
});

/**
 * @swagger
 * /api/widget/end-chat:
 *   post:
 *     summary: End a widget chat session
 *     tags: [Widget]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Chat ended
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *       403:
 *         description: Not a guest session
 */
// ── POST /api/widget/offline-message ───────────────────────────────────────────
// Creates a guest session and stores an offline message when no agent is available
router.post('/offline-message', async (req: Request, res: Response) => {
  try {
    const { guestName, contactEmail, message, context } = req.body as {
      guestName: string;
      contactEmail?: string;
      message: string;
      context?: Record<string, any>;
    };

    if (!guestName?.trim() || !message?.trim()) {
      return res.status(400).json({ error: 'Name and message are required' });
    }

    const agent = await prisma.user.findFirst({
      where: { isSupport: true, emailVerified: true },
      select: { id: true },
    });

    if (!agent) {
      return res.status(503).json({ error: 'Support is currently unavailable' });
    }

    const slug = `widget_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const hashedPassword = await bcrypt.hash(slug + '_guest', 10);

    const guestUser = await prisma.user.create({
      data: {
        username: slug,
        displayName: guestName.trim().slice(0, 60),
        email: null,
        contactEmail: contactEmail?.trim().slice(0, 255) || null,
        password: hashedPassword,
        emailVerified: true,
        isGuest: true,
        privacyOnlineStatus: 'nobody',
        ...(context && { widgetContext: context }),
      },
    });

    await prisma.conversation.create({
      data: { participantA: guestUser.id, participantB: agent.id, initiatorId: guestUser.id, status: 'accepted' },
    });

    const incoming = await prisma.message.create({
      data: {
        senderId: guestUser.id,
        recipientId: agent.id,
        content: message.trim(),
        type: 'text',
      },
    });

    let autoReply: string | undefined;
    try {
      const settings = await getAutoReplySettings();
      const context = guestUser.widgetContext && typeof guestUser.widgetContext === 'object'
        ? guestUser.widgetContext as Record<string, any> : {};
      if (shouldSendAutoReply(context, settings) && !(await hasOnlineSupport(agent))) {
        await prisma.message.create({
          data: {
            senderId: agent.id,
            recipientId: guestUser.id,
            content: settings.message,
            type: 'text',
            status: 'delivered',
          },
        });
        autoReply = settings.message;
      }
    } catch (autoReplyError) {
      console.error('Offline auto-reply error:', autoReplyError);
    }

    if (_widgetIo) {
      _widgetIo.to('widget:support').emit('widget:message:new', { id: incoming.id, guestId: guestUser.id });
      _widgetIo.to(`user:${agent.id}`).emit('widget:offline-message', {
        guestId: guestUser.id,
        guestName: guestUser.displayName,
        contactEmail: guestUser.contactEmail,
        message: message.trim(),
      });
    }

    return res.json({ success: true, ...(autoReply ? { autoReply } : {}) });
  } catch (err) {
    console.error('❌ widget/offline-message error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ── POST /api/widget/end-chat ─────────────────────────────────────────────────
// Also disconnects cleanly — does NOT delete the user (agent may still want to review).

router.post('/end-chat', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const guestId = req.user?.userId;
    if (!guestId) return res.status(401).json({ error: 'Unauthorized' });

    // Verify this is actually a guest user
    const guest = await prisma.user.findUnique({
      where: { id: guestId },
      select: { id: true, isGuest: true, displayName: true, widgetContext: true },
    });
    if (!guest?.isGuest) return res.status(403).json({ error: 'Not a guest session' });

    // Find the support agent
    const agent = await prisma.user.findFirst({
      where: { isSupport: true, emailVerified: true },
      select: { id: true },
    });

    const guestName = guest.displayName || 'Guest';

    const previousContext = guest.widgetContext && typeof guest.widgetContext === 'object' ? guest.widgetContext as Record<string, any> : {};
    await prisma.user.update({
      where: { id: guestId },
      data: { widgetContext: { ...previousContext, conversationStatus: 'resolved', conversationResolvedAt: new Date().toISOString() } },
    });

    if (agent) {
      // Send a system message so it's visible in chat history
      const endedMessage = await prisma.message.create({
        data: {
          senderId: guestId,
          recipientId: agent.id,
          content: `The visitor ended the chat.`,
          type: 'system',
        },
      });

      // Emit real-time notification to the support agent
      if (_widgetIo) {
        const supportUsers = await prisma.user.findMany({ where: { isSupport: true, isGuest: false }, select: { id: true } });
        for (const support of supportUsers) {
          _widgetIo.to(`user:${support.id}`).emit('guest:left', {
            guestId,
            guestName,
            messageId: endedMessage.id,
            message: `The visitor ended the chat.`,
          });
          _widgetIo.to(`user:${support.id}`).emit('widget:visitor:context', {
            visitorId: guestId,
            context: { ...previousContext, conversationStatus: 'resolved', conversationResolvedAt: new Date().toISOString() },
          });
        }
      }
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('❌ widget/end-chat error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;

