export type Receipt = 'sent' | 'delivered' | 'read';

export function ChatStatus({ status }: { status: Receipt | 'typing' }) {
  if (status === 'typing') return <span role="status">Visitor is typing…</span>;
  return <span>{status === 'read' ? 'Read' : status === 'delivered' ? 'Delivered' : 'Sent'}</span>;
}
