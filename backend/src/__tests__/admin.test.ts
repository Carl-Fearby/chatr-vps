import request from 'supertest';
import express from 'express';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@/generated/prisma/client';

jest.mock('../lib/redis', () => ({
  redis: { get: jest.fn().mockResolvedValue('{}') },
  checkRateLimit: jest.fn().mockResolvedValue({ allowed: true, remaining: 999, retryAfter: 0 }),
  isTokenBlacklisted: jest.fn().mockResolvedValue(false),
  getPresence: jest.fn().mockResolvedValue(null),
}));

import adminRouter from '../routes/admin';
import { isTokenBlacklisted, redis } from '../lib/redis';
import { clearWidgetDraft, setWidgetDraft } from '../socket/widgetDrafts';

const prisma = new PrismaClient();

const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);

const supportUserId = 'user-support-1';
const regularUserId = 'user-regular-2';
const guestUserId = 'guest-widget-3';

function makeToken(userId: string) {
  return jwt.sign({ userId }, process.env.JWT_SECRET || 'test-secret', { expiresIn: '24h' });
}

const supportToken = makeToken(supportUserId);
const regularToken = makeToken(regularUserId);

const mockGuest = {
  id: guestUserId,
  displayName: 'Test Visitor',
  contactEmail: 'visitor@example.com',
  createdAt: new Date('2026-03-27T10:00:00Z'),
  isGuest: true,
  sentMessages: [
    { id: 'msg-1', content: 'Hello, I need help', type: 'text', createdAt: new Date('2026-03-27T10:01:00Z') },
  ],
  _count: { sentMessages: 1, receivedMessages: 2 },
};

describe('Admin Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (isTokenBlacklisted as jest.Mock).mockResolvedValue(false);
  });

  describe('auto-reply settings', () => {
    it('returns default auto-reply settings when none are saved', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.appSetting.findUnique as jest.Mock).mockResolvedValue(null);

      const res = await request(app)
        .get('/api/admin/auto-reply')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body.enabled).toBe(true);
      expect(res.body.message).toMatch(/offline right now/i);
    });

    it('saves auto-reply settings for support users', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.appSetting.upsert as jest.Mock).mockResolvedValue({});

      const res = await request(app)
        .put('/api/admin/auto-reply')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ enabled: true, message: ' We are offline right now. ' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ enabled: true, message: 'We are offline right now.' });
      expect(prisma.appSetting.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { key: 'widget:auto-reply' },
        update: { value: { enabled: true, message: 'We are offline right now.' } },
      }));
    });

    it('rejects an empty auto-reply when enabled', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });

      const res = await request(app)
        .put('/api/admin/auto-reply')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ enabled: true, message: '   ' });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/auto-reply message is required/i);
    });

    it('rejects non-support users', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: false });

      const res = await request(app)
        .get('/api/admin/auto-reply')
        .set('Authorization', `Bearer ${regularToken}`);

      expect(res.status).toBe(403);
    });
  });

  describe('GET /api/admin/widget-contacts', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).get('/api/admin/widget-contacts');
      expect(res.status).toBe(401);
    });

    it('should return 403 when user is not support', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: false });

      const res = await request(app)
        .get('/api/admin/widget-contacts')
        .set('Authorization', `Bearer ${regularToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Support access required');
    });

    it('should return empty array when no guests exist', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([]);

      const res = await request(app)
        .get('/api/admin/widget-contacts')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it('should return contacts when guests exist', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([mockGuest]);

      const res = await request(app)
        .get('/api/admin/widget-contacts')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({
        id: guestUserId,
        name: 'Test Visitor',
        contactEmail: 'visitor@example.com',
        hasConversation: true,
        totalMessages: 3,
        unreadCount: 0,
      });
      expect(res.body[0].firstMessage).toMatchObject({
        content: 'Hello, I need help',
      });
    });

    it('counts visitor messages that have no later support reply as unread', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([mockGuest]);
      (prisma.message.findMany as jest.Mock).mockResolvedValue([
        { senderId: guestUserId, createdAt: new Date('2026-03-27T10:03:00Z') },
      ]);

      const res = await request(app)
        .get('/api/admin/widget-contacts')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body[0].unreadCount).toBe(1);
    });

    it('does not count visitor messages that a later support reply already answered', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([{
        ...mockGuest,
        receivedMessages: [{ createdAt: new Date('2026-03-27T10:04:00Z') }],
      }]);
      (prisma.message.findMany as jest.Mock).mockResolvedValue([
        { senderId: guestUserId, createdAt: new Date('2026-03-27T10:03:00Z') },
      ]);

      const res = await request(app)
        .get('/api/admin/widget-contacts')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body[0].unreadCount).toBe(0);
    });

    it('returns the startup snapshot even when an IP has no cached location', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([{ ...mockGuest, widgetContext: { ipAddress: '192.0.2.10' } }]);
      (redis.get as jest.Mock).mockResolvedValueOnce(null);
      const provider = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unavailable'));
      try {
        const res = await request(app).get('/api/admin/widget-contacts?view=summary')
          .set('Authorization', `Bearer ${supportToken}`).set('X-Forwarded-For', '192.0.2.10');
        expect(res.status).toBe(200);
        expect(res.body[0].location.matchesViewerIp).toBe(true);
        expect(provider).not.toHaveBeenCalled();
      } finally {
        provider.mockRestore();
      }
    });

    it.each([
      ['192.0.2.10, 10.0.0.1', '::ffff:c000:20a', true],
      ['2001:db8::8', '2001:0DB8:0:0:0:0:0:8', true],
      ['192.0.2.10', '192.0.2.11', false],
      ['unknown', 'unknown', false],
      ['192.0.2.10', null, false],
    ])('compares the viewer IP %s with visitor IP %s', async (viewer, visitor, expected) => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([{ ...mockGuest, widgetContext: { ipAddress: visitor } }]);
      const res = await request(app).get('/api/admin/widget-contacts')
        .set('Authorization', `Bearer ${supportToken}`).set('X-Forwarded-For', String(viewer));
      expect(res.status).toBe(200);
      expect(res.body[0].location).toMatchObject({ ipAddress: visitor, matchesViewerIp: expected });
    });

    it('should query only guest users', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([]);

      await request(app)
        .get('/api/admin/widget-contacts')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { isGuest: true } })
      );
    });

    it('hides archived conversations from the live list', async () => {
      const archivedGuest = {
        ...mockGuest,
        id: 'guest-archived-4',
        contactEmail: 'archived@example.com',
        widgetContext: { visitorKey: 'visitor-archived', archivedAt: '2026-12-16T10:00:00.000Z' },
      };
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([mockGuest, archivedGuest]);
      (prisma.message.findMany as jest.Mock).mockResolvedValue([]);

      const res = await request(app)
        .get('/api/admin/widget-contacts')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body.map((contact: any) => contact.id)).toEqual([guestUserId]);
      expect(res.body[0].archived).toBe(false);
    });

    it('returns archived conversations when the archive view is requested', async () => {
      const archivedGuest = {
        ...mockGuest,
        id: 'guest-archived-4',
        contactEmail: null,
        widgetContext: { visitorKey: 'visitor-archived', archivedAt: '2026-12-16T10:00:00.000Z' },
      };
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findMany as jest.Mock).mockResolvedValue([mockGuest, archivedGuest]);
      (prisma.message.findMany as jest.Mock).mockResolvedValue([
        { senderId: 'guest-archived-4', createdAt: new Date('2026-12-16T09:58:00.000Z') },
      ]);

      const res = await request(app)
        .get('/api/admin/widget-contacts?archived=1')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({
        id: 'guest-archived-4',
        archived: true,
        archivedAt: '2026-12-16T10:00:00.000Z',
        unreadCount: 0,
      });
    });
  });

  describe('PATCH /api/admin/widget-contacts/:guestId/archive', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).patch(`/api/admin/widget-contacts/${guestUserId}/archive`).send({ archived: true });
      expect(res.status).toBe(401);
    });

    it('should return 403 when user is not support', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: false });
      const res = await request(app)
        .patch(`/api/admin/widget-contacts/${guestUserId}/archive`)
        .set('Authorization', `Bearer ${regularToken}`)
        .send({ archived: true });
      expect(res.status).toBe(403);
    });

    it('should return 404 when guest does not exist', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);
      const res = await request(app)
        .patch('/api/admin/widget-contacts/nonexistent/archive')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ archived: true });
      expect(res.status).toBe(404);
    });

    it('archives a conversation and matching browser sessions', async () => {
      const guest = { id: guestUserId, contactEmail: null, widgetContext: { visitorKey: 'visitor-1' } };
      const sibling = { id: 'guest-sibling-5', contactEmail: null, widgetContext: { visitorKey: 'visitor-1' } };
      const other = { id: 'guest-other-6', contactEmail: null, widgetContext: { visitorKey: 'visitor-2' } };
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(guest);
      (prisma.user.findMany as jest.Mock).mockResolvedValue([guest, sibling, other]);
      (prisma.user.update as jest.Mock).mockResolvedValue({});

      const res = await request(app)
        .patch(`/api/admin/widget-contacts/${guestUserId}/archive`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ archived: true });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        success: true,
        archived: true,
        guestIds: [guestUserId, 'guest-sibling-5'],
      });
      expect(res.body.archivedAt).toEqual(expect.any(String));
      expect(prisma.user.update).toHaveBeenCalledTimes(2);
      expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: guestUserId },
        data: { widgetContext: { visitorKey: 'visitor-1', archivedAt: expect.any(String) } },
      }));
    });

    it('restores an archived conversation', async () => {
      const guest = {
        id: guestUserId,
        contactEmail: 'visitor@example.com',
        widgetContext: { visitorKey: 'visitor-1', archivedAt: '2026-12-16T10:00:00.000Z' },
      };
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(guest);
      (prisma.user.findMany as jest.Mock).mockResolvedValue([guest]);
      (prisma.user.update as jest.Mock).mockResolvedValue({});

      const res = await request(app)
        .patch(`/api/admin/widget-contacts/${guestUserId}/archive`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ archived: false });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, archived: false, archivedAt: null });
      const update = (prisma.user.update as jest.Mock).mock.calls[0][0];
      expect(update.data.widgetContext).not.toHaveProperty('archivedAt');
    });
  });

  describe('GET /api/admin/widget-contacts/:guestId/messages', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).get(`/api/admin/widget-contacts/${guestUserId}/messages`);
      expect(res.status).toBe(401);
    });

    it('should return 403 when user is not support', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: false });

      const res = await request(app)
        .get(`/api/admin/widget-contacts/${guestUserId}/messages`)
        .set('Authorization', `Bearer ${regularToken}`);

      expect(res.status).toBe(403);
    });

    it('should return 404 when guest does not exist', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);

      const res = await request(app)
        .get('/api/admin/widget-contacts/nonexistent/messages')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Guest not found');
    });

    it('should return guest info and messages', async () => {
      const guest = { id: guestUserId, displayName: 'Test Visitor', contactEmail: 'visitor@example.com' };
      const messages = [
        {
          id: 'msg-1', content: 'Hello', type: 'text',
          senderId: guestUserId, recipientId: supportUserId,
          createdAt: new Date('2026-03-27T10:01:00Z'),
          sender: { displayName: 'Test Visitor', isGuest: true, isSupport: false },
        },
        {
          id: 'msg-2', content: 'Hi, how can I help?', type: 'text',
          senderId: supportUserId, recipientId: guestUserId,
          createdAt: new Date('2026-03-27T10:02:00Z'),
          sender: { displayName: 'Support Agent', isGuest: false, isSupport: true },
        },
      ];

      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(guest);
      (prisma.message.findMany as jest.Mock).mockResolvedValue(messages);

      const res = await request(app)
        .get(`/api/admin/widget-contacts/${guestUserId}/messages`)
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body.guest).toMatchObject({ id: guestUserId, displayName: 'Test Visitor' });
      expect(res.body.messages).toHaveLength(2);
      expect(res.body.messages[0].sender.isGuest).toBe(true);
      expect(res.body.messages[1].sender.isSupport).toBe(true);
      expect(prisma.message.updateMany).toHaveBeenCalledWith({
        where: { senderId: guestUserId, status: { not: 'read' }, deletedAt: null },
        data: { status: 'read', readAt: expect.any(Date), isRead: true },
      });
    });

    it('returns the active visitor draft with the conversation', async () => {
      const guest = { id: guestUserId, displayName: 'Test Visitor', contactEmail: 'visitor@example.com' };
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(guest);
      (prisma.message.findMany as jest.Mock).mockResolvedValue([]);
      setWidgetDraft(guestUserId, 'Typing a reply');

      try {
        const res = await request(app)
          .get(`/api/admin/widget-contacts/${guestUserId}/messages`)
          .set('Authorization', `Bearer ${supportToken}`);

        expect(res.status).toBe(200);
        expect(res.body.draft).toBe('Typing a reply');
      } finally {
        clearWidgetDraft(guestUserId);
      }
    });
  });

  describe('POST /api/admin/widget-contacts/:guestId/read', () => {
    it('marks visitor messages as read and returns an empty unread count', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: guestUserId, isGuest: true });
      (prisma.message.updateMany as jest.Mock).mockResolvedValue({ count: 2 });

      const res = await request(app)
        .post(`/api/admin/widget-contacts/${guestUserId}/read`)
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, unreadCount: 0 });
      expect(prisma.message.updateMany).toHaveBeenCalledWith({
        where: { senderId: guestUserId, status: { not: 'read' }, deletedAt: null },
        data: { status: 'read', readAt: expect.any(Date), isRead: true },
      });
    });

    it('returns 404 when the guest does not exist', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);

      const res = await request(app)
        .post('/api/admin/widget-contacts/nonexistent/read')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /api/admin/widget-contacts/:guestId', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).delete(`/api/admin/widget-contacts/${guestUserId}`);
      expect(res.status).toBe(401);
    });

    it('should return 403 when user is not support', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: false });

      const res = await request(app)
        .delete(`/api/admin/widget-contacts/${guestUserId}`)
        .set('Authorization', `Bearer ${regularToken}`);

      expect(res.status).toBe(403);
    });

    it('should return 404 when guest does not exist', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);

      const res = await request(app)
        .delete('/api/admin/widget-contacts/nonexistent')
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Guest not found');
    });

    it('should delete guest and cascade delete messages and conversations', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: guestUserId, isGuest: true });
      (prisma.message.deleteMany as jest.Mock).mockResolvedValue({ count: 5 });
      (prisma.conversation.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });
      (prisma.user.delete as jest.Mock).mockResolvedValue({ id: guestUserId });

      const res = await request(app)
        .delete(`/api/admin/widget-contacts/${guestUserId}`)
        .set('Authorization', `Bearer ${supportToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      expect(prisma.message.deleteMany).toHaveBeenCalledWith({
        where: { OR: [{ senderId: guestUserId }, { recipientId: guestUserId }] },
      });
      expect(prisma.conversation.deleteMany).toHaveBeenCalledWith({
        where: { OR: [{ participantA: guestUserId }, { participantB: guestUserId }] },
      });
      expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: guestUserId } });
    });
  });

  describe('POST /api/admin/widget-contacts/:guestId/reply', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app)
        .post(`/api/admin/widget-contacts/${guestUserId}/reply`)
        .send({ content: 'Hello' });
      expect(res.status).toBe(401);
    });

    it('should return 403 when user is not support', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: false });

      const res = await request(app)
        .post(`/api/admin/widget-contacts/${guestUserId}/reply`)
        .set('Authorization', `Bearer ${regularToken}`)
        .send({ content: 'Hello' });

      expect(res.status).toBe(403);
    });

    it('should return 400 when content is empty', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });

      const res = await request(app)
        .post(`/api/admin/widget-contacts/${guestUserId}/reply`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ content: '' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Message content is required');
    });

    it('should return 404 when guest does not exist', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);

      const res = await request(app)
        .post('/api/admin/widget-contacts/nonexistent/reply')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ content: 'Hello there' });

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Guest not found');
    });

    it('should reject replies to archived conversations', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue({
        id: guestUserId,
        isGuest: true,
        widgetContext: { archivedAt: '2026-12-16T10:00:00.000Z' },
      });

      const res = await request(app)
        .post(`/api/admin/widget-contacts/${guestUserId}/reply`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ content: 'Hello again' });

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/archived/i);
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it('should create message and return it on success', async () => {
      const mockMessage = {
        id: 'msg-reply-1',
        senderId: supportUserId,
        recipientId: guestUserId,
        content: 'Hello, how can I help?',
        type: 'text',
        createdAt: new Date('2026-03-28T10:00:00Z'),
        sender: { displayName: 'Support Agent', isGuest: false, isSupport: true },
      };

      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: guestUserId, isGuest: true });
      (prisma.conversation.findFirst as jest.Mock).mockResolvedValue({ id: 'conv-1' });
      (prisma.message.create as jest.Mock).mockResolvedValue(mockMessage);

      const res = await request(app)
        .post(`/api/admin/widget-contacts/${guestUserId}/reply`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ content: 'Hello, how can I help?' });

      expect(res.status).toBe(200);
      expect(res.body.message).toMatchObject({
        id: 'msg-reply-1',
        content: 'Hello, how can I help?',
        senderId: supportUserId,
        recipientId: guestUserId,
      });
    });

    it('should create conversation if none exists', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: guestUserId, isGuest: true });
      (prisma.conversation.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.conversation.create as jest.Mock).mockResolvedValue({ id: 'new-conv' });
      (prisma.message.create as jest.Mock).mockResolvedValue({
        id: 'msg-new', senderId: supportUserId, recipientId: guestUserId,
        content: 'Hi', type: 'text', createdAt: new Date(),
        sender: { displayName: 'Agent', isGuest: false, isSupport: true },
      });

      const res = await request(app)
        .post(`/api/admin/widget-contacts/${guestUserId}/reply`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ content: 'Hi' });

      expect(res.status).toBe(200);
      expect(prisma.conversation.create).toHaveBeenCalled();
    });

    it('should upload and send an image attachment', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ isSupport: true });
      (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: guestUserId, isGuest: true });
      (prisma.conversation.findFirst as jest.Mock).mockResolvedValue({ id: 'conv-1' });
      (prisma.message.create as jest.Mock).mockImplementation(async ({ data }: any) => ({
        id: 'msg-file-1',
        ...data,
        createdAt: new Date('2026-03-28T10:01:00Z'),
        sender: { displayName: 'Support Agent', isGuest: false, isSupport: true },
      }));

      const res = await request(app)
        .post(`/api/admin/widget-contacts/${guestUserId}/reply`)
        .set('Authorization', `Bearer ${supportToken}`)
        .field('content', 'Here is the photo')
        .attach('file', Buffer.from('fake-image'), { filename: 'photo.png', contentType: 'image/png' });

      try {
        expect(res.status).toBe(200);
        expect(res.body.message).toMatchObject({
          type: 'image',
          fileName: 'photo.png',
          fileType: 'image/png',
          content: 'Here is the photo',
        });
        expect(res.body.message.fileUrl).toMatch(/^\/uploads\/messages\/support-.*\.png$/);
        expect(prisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({
            type: 'image',
            fileUrl: expect.stringMatching(/^\/uploads\/messages\/support-.*\.png$/),
            fileName: 'photo.png',
            fileType: 'image/png',
          }),
        }));
        expect(fs.existsSync(path.join(__dirname, '../../', res.body.message.fileUrl))).toBe(true);
      } finally {
        if (res.body.message?.fileUrl) {
          const uploadedPath = path.join(__dirname, '../../', res.body.message.fileUrl);
          if (fs.existsSync(uploadedPath)) fs.unlinkSync(uploadedPath);
        }
      }
    });
  });
});
