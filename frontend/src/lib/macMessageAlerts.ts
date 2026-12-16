import type { Socket } from 'socket.io-client';
import type { MacAlertState } from './macVisitorAlerts';

type Incoming = { id: string; senderId: string; recipientId?: string; senderIsGuest?: boolean; type?: string };

export function listenForMacMessages(socket: Socket, userId: string,
  notify: (notice: { id: string; guestId?: string }) => Promise<MacAlertState>) {
  const recent = new Set<string>();
  function send(id: string, guestId?: string) {
    if (!id || recent.has(id)) return;
    // An agent can receive the same message through their personal and shared support rooms.
    recent.add(id);
    if (recent.size > 256) recent.delete(recent.values().next().value!);
    notify({ id, guestId }).catch(() => console.warn('Mac message notification failed'));
  }
  function incoming(message: Incoming) {
    if (!message.senderId || message.senderId === userId || message.type === 'system') return;
    if (message.recipientId && message.recipientId !== userId) return;
    send(message.id, message.senderIsGuest ? message.senderId : undefined);
  }
  function visitor({ id, guestId }: { id: string; guestId: string }) {
    if (guestId && guestId !== userId) send(id, guestId);
  }
  socket.on('message:received', incoming);
  socket.on('group:message', incoming);
  socket.on('group:message:received', incoming);
  socket.on('widget:message:new', visitor);
  return () => {
    socket.off('message:received', incoming);
    socket.off('group:message', incoming);
    socket.off('group:message:received', incoming);
    socket.off('widget:message:new', visitor);
  };
}
