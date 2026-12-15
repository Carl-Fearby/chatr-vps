import * as bcrypt from 'bcryptjs';
import { prisma } from '../src/lib/prisma';

const EMAIL_DOMAIN = 'live-e2e.test.chatr-app.online';
const GROUP_NAME = 'Live E2E — Product Alpha';

const fixtures = [
  ['live-e2e-alex', 'Alex', 'Morgan'],
  ['live-e2e-jamie', 'Jamie', 'Chen'],
  ['live-e2e-olivia', 'Olivia', 'Park'],
  ['live-e2e-ethan', 'Ethan', 'Cole'],
  ['live-e2e-priya', 'Priya', 'Shah'],
] as const;

async function main() {
  const rawPassword = process.env.LIVE_E2E_PASSWORD;
  if (!rawPassword) throw new Error('Set LIVE_E2E_PASSWORD for the temporary fixture users.');
  const password = await bcrypt.hash(rawPassword, 12);
  const users = [];

  for (const [username, firstName, lastName] of fixtures) {
    users.push(await prisma.user.upsert({
      where: { username: `@${username}` },
      create: {
        username: `@${username}`,
        email: `${username}@${EMAIL_DOMAIN}`,
        password,
        firstName,
        lastName,
        displayName: `${firstName} ${lastName}`,
        emailVerified: true,
        phoneVerified: true,
      },
      update: {
        email: `${username}@${EMAIL_DOMAIN}`,
        password,
        firstName,
        lastName,
        displayName: `${firstName} ${lastName}`,
        emailVerified: true,
        phoneVerified: true,
      },
    }));
  }

  const [alex, jamie, olivia, ethan, priya] = users;
  const others = [jamie, olivia, ethan, priya];
  const primary = process.env.LIVE_E2E_PRIMARY_EMAIL
    ? await prisma.user.findUnique({ where: { email: process.env.LIVE_E2E_PRIMARY_EMAIL } })
    : null;
  const visibleContacts = primary ? [...others, primary] : others;

  for (const other of visibleContacts) {
    await prisma.friendship.upsert({
      where: { requesterId_addresseeId: { requesterId: alex.id, addresseeId: other.id } },
      create: { requesterId: alex.id, addresseeId: other.id, status: 'accepted' },
      update: { status: 'accepted' },
    });
    await prisma.conversation.upsert({
      where: { participantA_participantB: { participantA: alex.id, participantB: other.id } },
      create: { participantA: alex.id, participantB: other.id, initiatorId: alex.id, status: 'accepted' },
      update: { status: 'accepted' },
    });
    const existing = await prisma.message.count({
      where: { senderId: alex.id, recipientId: other.id, content: { startsWith: 'Live E2E:' } },
    });
    if (!existing) {
      await prisma.message.create({
        data: { senderId: alex.id, recipientId: other.id, content: `Live E2E: Welcome ${other.firstName}!`, status: 'sent' },
      });
    }
  }

  let group = await prisma.group.findFirst({ where: { ownerId: alex.id, name: GROUP_NAME } });
  if (!group) {
    group = await prisma.group.create({ data: { ownerId: alex.id, name: GROUP_NAME, description: 'Temporary live browser E2E fixture' } });
  }
  for (const user of primary ? [...users, primary] : users) {
    await prisma.groupMember.upsert({
      where: { userId_groupId: { userId: user.id, groupId: group.id } },
      create: { userId: user.id, groupId: group.id, role: user.id === alex.id ? 'owner' : 'member', status: 'accepted', invitedBy: alex.id },
      update: { status: 'accepted' },
    });
  }
  const groupMessages = [
    'Live E2E: Sprint review is ready for the browser test.',
    'Live E2E: The widget and real-time messaging flows are connected.',
    'Live E2E: Please check the populated group conversation.',
  ];
  for (const [index, content] of groupMessages.entries()) {
    const exists = await prisma.groupMessage.count({ where: { groupId: group.id, content } });
    if (!exists) await prisma.groupMessage.create({ data: { groupId: group.id, senderId: users[index % users.length].id, content } });
  }

  console.log(`Seeded ${users.length} temporary users, ${others.length} friendships, and ${GROUP_NAME}.`);
  console.log(`Primary seeded user: ${alex.email}`);
}

main().catch((error) => { console.error(error); process.exit(1); }).finally(() => prisma.$disconnect());
