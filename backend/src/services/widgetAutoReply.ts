import { prisma } from '../lib/prisma';

export const AUTO_REPLY_SETTING_KEY = 'widget:auto-reply';
export const DEFAULT_AUTO_REPLY_MESSAGE =
  "Thanks for your message. Our support team is offline right now. We'll get back to you as soon as we can.";
export const AUTO_REPLY_COOLDOWN_MS = 5 * 60 * 1000;
export const MAX_AUTO_REPLY_LENGTH = 1000;

export interface AutoReplySettings {
  enabled: boolean;
  message: string;
}

export function defaultAutoReplySettings(): AutoReplySettings {
  return { enabled: true, message: DEFAULT_AUTO_REPLY_MESSAGE };
}

export function normaliseAutoReplySettings(value: unknown): AutoReplySettings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const message = typeof raw.message === 'string' && raw.message.trim()
    ? raw.message.trim().slice(0, MAX_AUTO_REPLY_LENGTH)
    : DEFAULT_AUTO_REPLY_MESSAGE;
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    message,
  };
}

export async function getAutoReplySettings(): Promise<AutoReplySettings> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: AUTO_REPLY_SETTING_KEY } });
    return normaliseAutoReplySettings(row?.value);
  } catch (err) {
    console.error('Auto-reply settings load failed:', err);
    return defaultAutoReplySettings();
  }
}

export async function saveAutoReplySettings(settings: AutoReplySettings): Promise<AutoReplySettings> {
  const value: AutoReplySettings = normaliseAutoReplySettings(settings);
  const json = { enabled: value.enabled, message: value.message };
  await prisma.appSetting.upsert({
    where: { key: AUTO_REPLY_SETTING_KEY },
    update: { value: json },
    create: { key: AUTO_REPLY_SETTING_KEY, value: json },
  });
  return value;
}

export function shouldSendAutoReply(
  context: Record<string, any>,
  settings: AutoReplySettings,
  now = Date.now(),
): boolean {
  if (!settings.enabled || !settings.message.trim()) return false;
  const sentAt = typeof context.autoReplySentAt === 'string' ? Date.parse(context.autoReplySentAt) : NaN;
  if (Number.isFinite(sentAt) && now - sentAt < AUTO_REPLY_COOLDOWN_MS) return false;
  return true;
}
