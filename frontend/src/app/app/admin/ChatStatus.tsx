export type Receipt = 'sent' | 'delivered' | 'read';

export function WidgetPanelStatus({ panels }: { panels?: Record<string, boolean | null> }) {
  const states = Object.values(panels ?? {});
  if (states.includes(true)) return <span>Widget open</span>;
  if (!states.length || states.includes(null)) return <span>Widget state unavailable</span>;
  return <span>Widget closed</span>;
}

export function ChatStatus({ status }: { status: Receipt | 'typing' }) {
  if (status === 'typing') return <span role="status">Visitor is typing…</span>;
  return <span>{status === 'read' ? 'Read' : status === 'delivered' ? 'Delivered' : 'Sent'}</span>;
}
