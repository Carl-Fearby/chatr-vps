import { createHash } from 'crypto';
import webpush, { PushSubscription } from 'web-push';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { sendEmail } from './email';

const deviceKey = (id: string) => 'chatr:visitor-push:' + id;
const fingerprint = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex');

export async function alertRecipient() {
  const email = process.env.WIDGET_ALERT_EMAIL?.trim();
  if (!email) return null;
  return prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, emailVerified: true, isSupport: true, isGuest: false },
    select: { id: true, email: true },
  });
}

export function pushConfig() {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = process.env;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: 'mailto:' + process.env.WIDGET_ALERT_EMAIL };
}

export function validSubscription(value: unknown): value is PushSubscription {
  const sub = value as Partial<PushSubscription> | null;
  if (typeof sub?.endpoint !== 'string' || sub.endpoint.length > 4096) return false;
  try {
    const url = new URL(sub.endpoint);
    const allowed = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !(allowed.includes(url.hostname) || url.hostname.endsWith('.push.apple.com') ||
          url.hostname.endsWith('.notify.windows.com'))) return false;
    return typeof sub.keys?.auth === 'string' && typeof sub.keys.p256dh === 'string' &&
      Buffer.from(sub.keys.auth, 'base64url').length === 16 &&
      Buffer.from(sub.keys.p256dh, 'base64url').length === 65;
  } catch { return false; }
}

export async function saveDevice(id: string, sub: PushSubscription) {
  const { endpoint, keys: { auth, p256dh } } = sub;
  await redis.hset(deviceKey(id), fingerprint(endpoint), JSON.stringify({ endpoint, keys: { auth, p256dh } }));
}

export async function removeDevice(id: string, endpoint: string) {
  await redis.hdel(deviceKey(id), fingerprint(endpoint));
}

async function pushToDevices(id: string, guestId: string) {
  const vapidDetails = pushConfig();
  if (!vapidDetails) return;
  const devices = await redis.hgetall(deviceKey(id));
  await Promise.all(Object.entries(devices).map(async ([key, raw]) => {
    try {
      const sub = JSON.parse(raw);
      if (!validSubscription(sub)) return;
      await webpush.sendNotification(sub, JSON.stringify({ guestId }), {
        vapidDetails, TTL: 300, urgency: 'high', timeout: 10000,
      });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await redis.hdel(deviceKey(id), key);
      else console.error('Visitor push failed', status ?? 'delivery error');
    }
  }));
}

export async function notifyVisitor(guestId: string) {
  const recipient = await alertRecipient();
  if (!recipient?.email) return;
  const url = new URL('/app/admin', process.env.FRONTEND_URL || 'https://app.chatr-app.online');
  url.searchParams.set('guestId', guestId);
  const sender = process.env.WIDGET_ALERT_FROM?.trim() || undefined;
  await Promise.all([
    sendEmail({
      to: recipient.email,
      from: sender ? `Chatr <${sender}>` : undefined,
      subject: 'Chatr | New live visitor',
      text: 'A new visitor has connected to the chat widget.\n\nOpen Live Visitors in Chatr:\n' + url.href,
    }, sender).catch(() => console.error('Visitor email failed')),
    pushToDevices(recipient.id, guestId).catch(() => console.error('Visitor push lookup failed')),
  ]);
}
