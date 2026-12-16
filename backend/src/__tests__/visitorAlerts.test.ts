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
  process.env.VAPID_PUBLIC_KEY = 'public';
  process.env.VAPID_PRIVATE_KEY = 'private';
  (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: 'support', email: 'support@example.com' });
  (redis.hgetall as jest.Mock).mockResolvedValue({ phone: JSON.stringify(subscription) });
});

test('sends a visitor push without emailing support, even without an active support socket', async () => {
  await notifyVisitor('guest');
  expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { email: { equals: 'support@example.com', mode: 'insensitive' }, emailVerified: true, isSupport: true, isGuest: false },
  }));
  expect(sendEmail).not.toHaveBeenCalled();
  expect(webpush.sendNotification).toHaveBeenCalledWith(subscription, '{"guestId":"guest"}', expect.objectContaining({ TTL: 300 }));
});

test('no alerts after support access is revoked', async () => {
  (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);
  await notifyVisitor('guest');
  expect(sendEmail).not.toHaveBeenCalled();
  expect(webpush.sendNotification).not.toHaveBeenCalled();
});

test('removes expired subscriptions without falling back to email', async () => {
  (webpush.sendNotification as jest.Mock).mockRejectedValueOnce({ statusCode: 410 });
  await notifyVisitor('guest');
  expect(redis.hdel).toHaveBeenCalledWith('chatr:visitor-push:support', 'phone');
  expect(sendEmail).not.toHaveBeenCalled();
});

test('does not email support when there are no subscribed devices', async () => {
  (redis.hgetall as jest.Mock).mockResolvedValueOnce({});
  await notifyVisitor('guest');
  expect(webpush.sendNotification).not.toHaveBeenCalled();
  expect(sendEmail).not.toHaveBeenCalled();
});

test('rejects invalid device registrations', () => {
  expect(validSubscription({ ...subscription, endpoint: 'https://example.com/invalid' })).toBe(false);
  expect(validSubscription({ ...subscription, keys: {} })).toBe(false);
});
