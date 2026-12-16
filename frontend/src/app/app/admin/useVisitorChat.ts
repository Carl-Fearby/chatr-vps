import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Receipt } from './ChatStatus';

export function useVisitorChat(socket: Socket | null, guestId: string | null) {
  const [typing, setTyping] = useState(false);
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
    setTyping(false);
    setReceipts({});
    if (!socket || !guestId) return;
    let expiry: ReturnType<typeof setTimeout>;
    function clear() { clearTimeout(expiry); setTyping(false); }
    function onTyping(event: { userId: string; isTyping: boolean }) {
      if (event.userId !== guestId) return;
      clear();
      if (event.isTyping) {
        setTyping(true);
        expiry = setTimeout(clear, 3500);
      }
    }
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
    socket.on('widget:typing', onTyping);
    socket.on('widget:receipts', onReceipts);
    socket.on('disconnect', clear);
    window.addEventListener('blur', stop);
    return () => {
      stop();
      clearTimeout(expiry);
      socket.off('widget:typing', onTyping);
      socket.off('widget:receipts', onReceipts);
      socket.off('disconnect', clear);
      window.removeEventListener('blur', stop);
    };
  }, [socket, guestId, stop]);

  return { typing, receipts, input, stop };
}
