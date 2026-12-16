import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Receipt } from './ChatStatus';

export function useVisitorChat(socket: Socket | null, guestId: string | null) {
  const [typingVisitors, setTypingVisitors] = useState<ReadonlySet<string>>(() => new Set());
  const [typingDrafts, setTypingDrafts] = useState<Record<string, string>>({});
  // A socket receipt can beat the HTTP reply or history response.
  const [receipts, setReceipts] = useState<Record<string, Receipt>>({});
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPulse = useRef(0);
  const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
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

  const clearVisitor = useCallback((id: string) => {
    const timers = typingTimers.current;
    clearTimeout(timers.get(id));
    timers.delete(id);
    setTypingVisitors(previous => {
      if (!previous.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    setTypingDrafts(previous => {
      if (!(id in previous)) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }, []);

  const markTyping = useCallback((userId: string, text?: string) => {
    const timers = typingTimers.current;
    clearTimeout(timers.get(userId));
    timers.set(userId, setTimeout(() => clearVisitor(userId), 3500));
    setTypingVisitors(previous => previous.has(userId) ? previous : new Set([...previous, userId]));
    if (typeof text === 'string') {
      setTypingDrafts(previous => {
        if (!text) {
          if (!(userId in previous)) return previous;
          const next = { ...previous };
          delete next[userId];
          return next;
        }
        return previous[userId] === text ? previous : { ...previous, [userId]: text };
      });
    }
  }, [clearVisitor]);

  const seedDraft = useCallback((userId: string, text: string) => {
    if (!userId || !text) return;
    markTyping(userId, text);
  }, [markTyping]);

  useEffect(() => {
    const timers = typingTimers.current;
    function onTyping({ userId, isTyping, text }: { userId: string; isTyping: boolean; text?: string }) {
      if (!isTyping) return clearVisitor(userId);
      markTyping(userId, text);
    }
    function clearAll() {
      timers.forEach(timer => clearTimeout(timer));
      timers.clear();
      setTypingVisitors(new Set());
      setTypingDrafts({});
    }
    socket?.on('widget:typing', onTyping);
    socket?.on('disconnect', clearAll);
    return () => {
      socket?.off('widget:typing', onTyping);
      socket?.off('disconnect', clearAll);
      clearAll();
    };
  }, [socket, clearVisitor, markTyping]);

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

  return { typingVisitors, typingDrafts, receipts, input, stop, seedDraft };
}
