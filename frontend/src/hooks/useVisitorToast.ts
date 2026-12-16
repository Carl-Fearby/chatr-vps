'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { listenForMacMessages } from '@/lib/macMessageAlerts';
import { useToast } from '@/contexts/ToastContext';

export function useVisitorToast() {
  const { socket } = useWebSocket();
  const { showToast } = useToast();
  const router = useRouter();

  useEffect(() => {
    if (!socket || !window.chatrMessageAlert) return;
    const userId = JSON.parse(localStorage.getItem('user') || 'null')?.id;
    if (userId) return listenForMacMessages(socket, userId, window.chatrMessageAlert);
  }, [socket]);

  useEffect(() => {
    if (!socket) return;
    const onVisitor = (visitor: { name?: string; context?: { pageTitle?: string; pageUrl?: string } }) => {
      window.chatrVisitorAlerts?.('arrival').catch(() => console.warn('Mac visitor notification failed'));
      const name = visitor.name || 'Anonymous visitor';
      const page = visitor.context?.pageTitle || visitor.context?.pageUrl || 'your website';
      showToast(`${name} is viewing ${page}`, 'info', 8000, () => router.push('/app/admin'), 'View live visitor', 'New live visitor');
    };
    socket.on('widget:visitor:new', onVisitor);
    return () => { socket.off('widget:visitor:new', onVisitor); };
  }, [socket, showToast, router]);
}
