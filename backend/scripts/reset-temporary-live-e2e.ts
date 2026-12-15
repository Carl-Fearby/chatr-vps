import { prisma } from '../src/lib/prisma';

const EMAIL_DOMAIN = 'live-e2e.test.chatr-app.online';
const GROUP_NAME = 'Live E2E — Product Alpha';
const CONFIRMATION = 'DELETE_LIVE_E2E_FIXTURE';

async function main() {
  if (process.env.LIVE_E2E_RESET_CONFIRM !== CONFIRMATION) {
    throw new Error(`Refusing reset. Set LIVE_E2E_RESET_CONFIRM=${CONFIRMATION} explicitly.`);
  }

  const users = await prisma.user.findMany({
    where: { email: { endsWith: `@${EMAIL_DOMAIN}` } },
    select: { id: true, email: true },
  });
  const ids = users.map((user) => user.id);
  if (!ids.length) { console.log('No temporary live E2E fixture found.'); return; }

  await prisma.$transaction(async (tx) => {
    const groups = await tx.group.findMany({ where: { name: GROUP_NAME, ownerId: { in: ids } }, select: { id: true } });
    const groupIds = groups.map((group) => group.id);
    if (groupIds.length) {
      await tx.groupMessage.deleteMany({ where: { groupId: { in: groupIds } } });
      await tx.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
      await tx.group.deleteMany({ where: { id: { in: groupIds } } });
    }
    await tx.message.deleteMany({ where: { OR: [{ senderId: { in: ids } }, { recipientId: { in: ids } }] } });
    await tx.friendship.deleteMany({ where: { OR: [{ requesterId: { in: ids } }, { addresseeId: { in: ids } }] } });
    await tx.conversation.deleteMany({ where: { OR: [{ participantA: { in: ids } }, { participantB: { in: ids } }] } });
    await tx.user.deleteMany({ where: { id: { in: ids } } });
  });
  console.log(`Removed ${users.length} temporary live E2E users and their fixture data.`);
}

main().catch((error) => { console.error(error); process.exit(1); }).finally(() => prisma.$disconnect());
