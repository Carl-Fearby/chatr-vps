import { EventEmitter } from 'events';
import type { Socket } from 'socket.io-client';
import { listenForMacMessages } from './macMessageAlerts';

test('forwards each incoming message once and removes listeners at sign-out', () => {
  const socket = new EventEmitter();
  const notify = jest.fn().mockResolvedValue('enabled');
  const stop = listenForMacMessages(socket as unknown as Socket, 'agent', notify);
  socket.emit('widget:message:new', { id: 'widget', guestId: 'guest' });
  socket.emit('message:received', { id: 'widget', senderId: 'guest', recipientId: 'agent', senderIsGuest: true });
  socket.emit('message:received', { id: 'dm', senderId: 'friend', recipientId: 'agent', content: 'private' });
  socket.emit('group:message', { id: 'group', senderId: 'friend' });
  socket.emit('group:message:received', { id: 'group', senderId: 'friend' });
  socket.emit('group:message', { id: 'own', senderId: 'agent' });
  socket.emit('group:message', { id: 'joined', senderId: 'friend', type: 'system' });
  stop();
  socket.emit('message:received', { id: 'late', senderId: 'friend' });
  expect(notify.mock.calls.flat()).toEqual([{ id: 'widget', guestId: 'guest' }, { id: 'dm' }, { id: 'group' }]);
});
