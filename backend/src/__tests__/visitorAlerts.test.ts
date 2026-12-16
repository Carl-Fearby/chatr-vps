import { notifyVisitor, validSubscription } from '../services/visitorAlerts';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { sendEmail } from '../services/email';
import webpush from 'web-push';

jest.mock('../lib/redis', () => ({ redis: { hgetall: jest.fn(), hdel: jest.fn() } }));
jest.mock('../services/email', () => ({ sendEmail: jest.fn() }));
jest.mock('web-push', () => ({ sendNotification: jest.fn() }));

const subscription = {
  endpoint: 'https://web.push.apple.com/device',
  keys: { auth: Buffer.alloc(16).toString('base64url'), p256dh: Buffer.alloc(65).toString('base64url') },
};

beforeEach(() => {
  jest.clearAllMocks();
  process.env.WIDGET_ALERT_EMAIL = 'support@example.com';
  process.env.WIDGET_ALERT_FROM = 'alerts@example.com';
  process.env.VAPID_PUBLIC_KEY = 'public';
  process.env.VAPID_PRIVATE_KEY = 'private';
  process.env.FRONTEND_URL = 'https://app.example.com';
  (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: 'support', email: 'support@example.com' });
  (redis.hgetall as jest.Mock).mockResolvedValue({ phone: JSON.stringify(subscription) });
  (sendEmail as jest.Mock).mockResolvedValue(true);
});

test('delivers both channels without an active support socket', async () => {
  await notifyVisitor('guest');
  expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { email: { equals: 'support@example.com', mode: 'insensitive' }, emailVerified: true, isSupport: true, isGuest: false },
  }));
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
    to: 'support@example.com', text: expect.stringContaining('https://app.example.com/app/admin?guestId=guest'),
    from: 'Chatr <alerts@example.com>',
  }), 'alerts@example.com');
  expect(webpush.sendNotification).toHaveBeenCalledWith(subscription, '{"guestId":"guest"}', expect.objectContaining({ TTL: 300 }));
});

test('no alerts after support access is revoked', async () => {
  (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);
  await notifyVisitor('guest');
  expect(sendEmail).not.toHaveBeenCalled();
  expect(webpush.sendNotification).not.toHaveBeenCalled();
});

test('removes expired subscriptions and keeps email delivery independent', async () => {
  (webpush.sendNotification as jest.Mock).mockRejectedValueOnce({ statusCode: 410 });
  await notifyVisitor('guest');
  expect(redis.hdel).toHaveBeenCalledWith('chatr:visitor-push:support', 'phone');
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

test('rejects invalid device registrations', () => {
  expect(validSubscription({ ...subscription, endpoint: 'https://example.com/invalid' })).toBe(false);
  expect(validSubscription({ ...subscription, keys: {} })).toBe(false);
});
