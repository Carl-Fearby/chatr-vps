import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Receipt } from './ChatStatus';

export function useVisitorChat(socket: Socket | null, guestId: string | null) {
  const [typingVisitors, setTypingVisitors] = useState<ReadonlySet<string>>(() => new Set());
  // A socket receipt can beat the HTTP reply or history response.
  const [receipts, setReceipts] = useState<Record<string, Receipt>>({});
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPulse = useRef(0);
  const stop = useCallback(() => {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    if (lastPulse.current && socket?.connected) socket.emit('widget:typing', { guestId, isTyping: false });
    stopTimer.current = null;
    lastPulse.current = 0;
  }, [socket, guestId]);

  function input(value: string) {
    if (!guestId || !socket?.connected || !value.trim()) return stop();
    if (Date.now() - lastPulse.current >= 1000) {
      socket.emit('widget:typing', { guestId, isTyping: true });
      lastPulse.current = Date.now();
    }
    if (stopTimer.current) clearTimeout(stopTimer.current);
    stopTimer.current = setTimeout(stop, 2000);
  }

  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    function clearVisitor(id: string) {
      clearTimeout(timers.get(id));
      timers.delete(id);
      setTypingVisitors(previous => {
        if (!previous.has(id)) return previous;
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
    }
    function onTyping({ userId, isTyping }: { userId: string; isTyping: boolean }) {
      if (!isTyping) return clearVisitor(userId);
      clearTimeout(timers.get(userId));
      timers.set(userId, setTimeout(() => clearVisitor(userId), 3500));
      setTypingVisitors(previous => previous.has(userId) ? previous : new Set([...previous, userId]));
    }
    function clearAll() {
      timers.forEach(timer => clearTimeout(timer));
      timers.clear();
      setTypingVisitors(new Set());
    }
    socket?.on('widget:typing', onTyping);
    socket?.on('disconnect', clearAll);
    return () => {
      socket?.off('widget:typing', onTyping);
      socket?.off('disconnect', clearAll);
      clearAll();
    };
  }, [socket]);

  useEffect(() => {
    setReceipts({});
    if (!socket || !guestId) return;
    function onReceipts(event: { guestId: string; messages: { id: string; status: Receipt }[] }) {
      if (event.guestId !== guestId) return;
      setReceipts(prev => {
        const next = { ...prev };
        for (const { id, status } of event.messages) {
          if (next[id] !== 'read' && status !== 'sent') next[id] = status;
        }
        return next;
      });
    }
    socket.on('widget:receipts', onReceipts);
    window.addEventListener('blur', stop);
    return () => {
      stop();
      socket.off('widget:receipts', onReceipts);
      window.removeEventListener('blur', stop);
    };
  }, [socket, guestId, stop]);

  return { typingVisitors, receipts, input, stop };
}
