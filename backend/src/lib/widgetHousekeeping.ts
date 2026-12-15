import fs from 'fs';
import path from 'path';
import { prisma } from './prisma';

const MESSAGES_DIR = path.resolve(__dirname, '../../uploads/messages');

function messageFilePath(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = String(url).match(/\/uploads\/messages\/([^/?#]+)/);
  if (!match) return null;
  let filename: string;
  try {
    filename = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const fullPath = path.resolve(MESSAGES_DIR, filename);
  if (!fullPath.startsWith(MESSAGES_DIR + path.sep)) return null;
  return fullPath;
}

export async function deleteMessageFiles(urls: Iterable<string | null | undefined>): Promise<void> {
  const files = new Set<string>();
  for (const url of urls) {
    const filePath = messageFilePath(url);
    if (filePath) files.add(filePath);
  }

  await Promise.all([...files].map(async (filePath) => {
    try {
      await fs.promises.unlink(filePath);
    } catch (err: any) {
      if (err?.code !== 'ENOENT') {
        console.warn('⚠️  Could not delete widget attachment:', filePath, err?.message || err);
      }
    }
  }));
}

export async function collectAttachmentUrls(where: Record<string, any>): Promise<(string | null | undefined)[]> {
  if (!prisma.message.findMany) return [];
  const messages = (await prisma.message.findMany({
    where,
    select: { content: true, type: true, fileUrl: true },
  })) || [];

  const urls: (string | null | undefined)[] = [];
  for (const message of messages) {
    urls.push(message.fileUrl);
    if (message.content && /\/uploads\/messages\//.test(message.content)) {
      urls.push(message.content);
    }
  }
  return urls;
}

async function deleteVisitorEvents(where: Record<string, any>): Promise<void> {
  if (!prisma.visitorEvent?.deleteMany) return;
  await prisma.visitorEvent.deleteMany({ where });
}

/** Delete one widget guest and all of their conversation data and attachments. */
export async function deleteWidgetGuestData(guestId: string): Promise<void> {
  const whereMessages = { OR: [{ senderId: guestId }, { recipientId: guestId }] };
  const attachmentUrls = await collectAttachmentUrls(whereMessages);

  await prisma.message.deleteMany({ where: whereMessages });
  await prisma.conversation.deleteMany({
    where: { OR: [{ participantA: guestId }, { participantB: guestId }] },
  });
  await deleteVisitorEvents({ visitorId: guestId });
  await prisma.user.delete({ where: { id: guestId } });

  await deleteMessageFiles(attachmentUrls);
}

/** Delete a batch of stale widget guests and their message attachments. */
export async function deleteWidgetGuestBatch(guestIds: string[]): Promise<void> {
  if (!guestIds.length) return;
  const whereMessages = {
    OR: [
      { senderId: { in: guestIds } },
      { recipientId: { in: guestIds } },
    ],
  };
  const attachmentUrls = await collectAttachmentUrls(whereMessages);

  await prisma.message.deleteMany({ where: whereMessages });
  await prisma.conversation.deleteMany({
    where: {
      OR: [
        { participantA: { in: guestIds } },
        { participantB: { in: guestIds } },
      ],
    },
  });
  await deleteVisitorEvents({ visitorId: { in: guestIds } });
  await prisma.user.deleteMany({ where: { id: { in: guestIds } } });

  await deleteMessageFiles(attachmentUrls);
}
