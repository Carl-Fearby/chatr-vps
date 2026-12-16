'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { getApiBase } from '@/lib/api';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { resolveAssetUrl } from '@/lib/imageUrl';
import Lightbox, { type LightboxMediaType } from '@/components/Lightbox/Lightbox';
import styles from './admin.module.css';
import { ChatStatus, WidgetPanelStatus, type Receipt } from './ChatStatus';
import { useVisitorChat } from './useVisitorChat';
import VisitorIpAddress from './VisitorIpAddress';

interface WidgetContact {
  id: string;
  name: string;
  contactEmail: string | null;
  phoneNumber?: string | null;
  createdAt: string;
  hasConversation: boolean;
  totalMessages: number;
  unreadCount?: number;
  online: boolean;
  widgetPanels?: Record<string, boolean | null>;
  status: 'online' | 'away' | 'offline';
  firstMessage: { content: string; createdAt: string } | null;
  currentPage: string | null; pageTitle: string | null; pathHistory: { url: string; title?: string | null; at?: string }[];
  sessionStartedAt: string; lastSeen: string | null; browser: string | null; operatingSystem: string | null;
  userAgent: string | null; screen: string | null; language: string | null; timezone: string | null; referrer: string | null;
  entryUrl?: string | null; entryAt?: string | null; landingReferrer?: string | null; utm?: Record<string, string> | null;
  returningVisitor: boolean; detailsEntered: boolean; detailsRequested?: boolean; conversationStatus?: string; visitCount: number;
  location: { ipAddress: string | null; matchesViewerIp?: boolean; countryCode: string | null; country: string | null; region: string | null; city: string | null; postalCode?: string | null; latitude?: number | null; longitude?: number | null; timezone?: string | null; isp?: string | null; organization?: string | null; asn?: string | null };
  mergedSessionCount?: number;
  archived?: boolean;
  archivedAt?: string | null;
}

interface VisitorEventDetail {
  id: string;
  type: string;
  pageUrl: string | null;
  pageTitle: string | null;
  metadata: Record<string, any> | null;
  occurredAt: string;
}

interface MessageDetail {
  status?: Receipt;
  id: string;
  content: string;
  type: string;
  senderId: string;
  recipientId: string;
  createdAt: string;
  fileUrl?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  fileType?: string | null;
  audioWaveform?: number[] | null;
  audioDuration?: number | null;
  sender: { displayName: string; isGuest: boolean; isSupport: boolean };
}

function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface AttachmentPreview {
  url: string;
  name: string;
  mediaType: LightboxMediaType;
}

function updateGuestQuery(guestId: string | null) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (guestId) url.searchParams.set('guestId', guestId);
  else url.searchParams.delete('guestId');
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

function attachmentMediaType(message: MessageDetail): LightboxMediaType {
  const { type, fileType, fileUrl, content } = message;
  const mime = (fileType || '').toLowerCase();
  if (type === 'image' || mime.startsWith('image/')) return 'image';
  if (type === 'video' || mime.startsWith('video/')) return 'video';
  if (type === 'audio' || mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf' || /\.pdf(?:$|[?#])/i.test(fileUrl || content || '')) return 'pdf';
  return 'file';
}

function MessageContent({ message, onOpenAttachment }: { message: MessageDetail; onOpenAttachment: (attachment: AttachmentPreview) => void }) {
  const { type, content, fileUrl, fileName, fileSize, fileType } = message;
  const src = resolveAssetUrl(fileUrl || content) || fileUrl || content;
  const mediaType = attachmentMediaType(message);

  if (type === 'image' && src) {
    return (
      <button
        type="button"
        className={styles.attachmentLink}
        onClick={() => onOpenAttachment({ url: src, name: fileName || 'Shared image', mediaType: 'image' })}
        aria-label={`Open ${fileName || 'shared image'}`}
      >
        <img src={src} alt={fileName || 'Shared image'} className={styles.msgImage} loading="lazy" />
      </button>
    );
  }

  if (type === 'video' && src) {
    return (
      <button
        type="button"
        className={`${styles.attachmentLink} ${styles.videoLink}`}
        onClick={() => onOpenAttachment({ url: src, name: fileName || 'Video', mediaType: 'video' })}
        aria-label={`Open ${fileName || 'video'}`}
      >
        <video src={src} className={styles.msgVideo} preload="metadata" muted playsInline />
        <span className={styles.playBadge} aria-hidden="true"><i className="fas fa-play" /></span>
      </button>
    );
  }

  if ((type === 'audio' || (type === 'file' && fileType?.startsWith('audio/'))) && src) {
    return (
      <button
        type="button"
        className={styles.msgFile}
        onClick={() => onOpenAttachment({ url: src, name: fileName || 'Audio message', mediaType: 'audio' })}
      >
        <i className="fas fa-headphones" aria-hidden="true" />
        <span className={styles.msgFileName}>{fileName || 'Audio message'}</span>
      </button>
    );
  }

  if (type === 'file' && src) {
    return (
      <button
        type="button"
        className={styles.msgFile}
        onClick={() => onOpenAttachment({ url: src, name: fileName || 'Attachment', mediaType })}
      >
        <i className="fas fa-paperclip" aria-hidden="true" />
        <span className={styles.msgFileName}>{fileName || 'Attachment'}</span>
        {formatFileSize(fileSize) && <small className={styles.msgFileSize}>{formatFileSize(fileSize)}</small>}
      </button>
    );
  }

  return <>{content}</>;
}

const CANNED_REPLIES = [
  ['How can we assist you today?', 'How can we assist you today?'],
  ['Welcome and discover needs', 'Welcome — what brings you here today?'],
  ['Ask what they are looking for', 'What information can I help you find?'],
  ['Offer help choosing', 'Would you like help finding the right option for you?'],
  ['Ask about a product or service', 'Is there a particular product or service you would like to know more about?'],
  ['Offer pricing help', 'Would you like me to talk you through our pricing and options?'],
  ['Offer a demonstration', 'Would you like to arrange a demonstration or a quick chat with our team?'],
  ['Invite questions', 'Please let me know if you have any questions — I’m happy to help.'],
  ['Offer follow-up', 'Would you like us to follow up with you after this conversation?'],
  ['Ask about their goal', 'What would you like to achieve today?'],
  ['Ask about their business', 'Could you tell me a little about your business and what you are looking for?'],
  ['Ask about their project', 'What are you working on at the moment?'],
  ['Ask what matters most', 'What is most important to you when choosing a solution?'],
  ['Ask about priorities', 'Which features or benefits are your top priorities?'],
  ['Ask about timing', 'Are you looking to get started soon, or are you still exploring your options?'],
  ['Ask about team size', 'How many people would be using the service?'],
  ['Ask about current solution', 'Are you currently using another solution, or starting from scratch?'],
  ['Ask about challenges', 'What challenge are you hoping we can help you solve?'],
  ['Ask about experience', 'Have you used a service like this before?'],
  ['Explain how we can help', 'I would be happy to explain how we can help with that.'],
  ['Share more information', 'I can share some more information to help you make a decision.'],
  ['Offer a quick overview', 'Would you like a quick overview of how it works?'],
  ['Offer a tailored recommendation', 'If you tell me a little more about your needs, I can suggest the best option.'],
  ['Ask what they have seen', 'Was there anything specific on our website that caught your attention?'],
  ['Ask about a feature', 'Is there a particular feature you would like me to explain?'],
  ['Ask about integrations', 'Would you like to know more about how this connects with your existing tools?'],
  ['Ask about support', 'Would it be helpful to explain the support available to you?'],
  ['Ask about setup', 'Would you like to know what getting started involves?'],
  ['Explain the next step', 'I can talk you through the next steps whenever you are ready.'],
  ['Offer to answer questions', 'I’m here to answer any questions you have.'],
  ['Offer a personal walkthrough', 'Would you like me to walk you through the options?'],
  ['Offer a consultation', 'Would a short consultation with someone from our team be useful?'],
  ['Ask for preferred contact', 'What is the best way for us to contact you?'],
  ['Ask for preferred time', 'Is there a convenient time for us to follow up with you?'],
  ['Reassure while exploring', 'There is no pressure — I’m happy to help you explore your options.'],
  ['Acknowledge interest', 'Thanks for your interest — I’d be glad to help you find the right fit.'],
  ['Invite them to continue', 'Whenever you are ready, tell me a little more about what you need.'],
  ['Check for anything else', 'Is there anything else you would like to know before we continue?'],
  ['Warm welcome', 'It is great to have you here — how can our team help?'],
] as const;

const engagementLabels: Record<string, string> = {
  widget_open: 'Chat opened',
  chat_started: 'Chat started',
  message_sent: 'Message sent',
  contact_details_submitted: 'Details submitted',
  cta_clicked: 'Call to action clicked',
};

export default function AdminPage() {
  type ResizeColumn = 'list' | 'details';
  const [contacts, setContacts] = useState<WidgetContact[]>([]);
  const [view, setView] = useState<'live' | 'archive'>('live');
  const [mobilePanel, setMobilePanel] = useState<'list' | 'chat' | 'details'>('list');
  const [archiving, setArchiving] = useState(false);
  const [autoReplyOpen, setAutoReplyOpen] = useState(false);
  const [autoReplySettings, setAutoReplySettings] = useState<{ enabled: boolean; message: string } | null>(null);
  const [autoReplyLoading, setAutoReplyLoading] = useState(false);
  const [autoReplySaving, setAutoReplySaving] = useState(false);
  const [autoReplyStatus, setAutoReplyStatus] = useState('');
  const [archiveSearch, setArchiveSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedGuest, setSelectedGuest] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageDetail[]>([]);
  const [visitorEvents, setVisitorEvents] = useState<VisitorEventDetail[]>([]);
  const [lightbox, setLightbox] = useState<AttachmentPreview | null>(null);
  const [metrics, setMetrics] = useState<{ visitors: number; activeVisitors: number; chatsStarted: number; chatConversionRate: number; pageViews: number; messagesSent: number } | null>(null);
  const [guestInfo, setGuestInfo] = useState<{ displayName: string; contactEmail: string | null; widgetContext?: Record<string, any> | null } | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyFile, setReplyFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [requestingDetails, setRequestingDetails] = useState(false);
  const [cannedRepliesOpen, setCannedRepliesOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [listWidth, setListWidth] = useState(340);
  const [detailsWidth, setDetailsWidth] = useState(440);
  const resizeRef = useRef<{ column: ResizeColumn; startX: number; startWidth: number } | null>(null);
  const pendingPanelUpdates = useRef<Map<string, boolean | null> | null>(null);
  const contactsLoadedRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const cannedRepliesRef = useRef<HTMLDivElement>(null);
  const replyFileInputRef = useRef<HTMLInputElement>(null);
  const { socket } = useWebSocket();
  const chat = useVisitorChat(socket, selectedGuest);
  const isVisitorTyping = (contact: WidgetContact) =>
    chat.typingVisitors.has(contact.id) || Object.keys(contact.widgetPanels ?? {}).some(id => chat.typingVisitors.has(id));
  const selectedContact = contacts.find((contact) => contact.id === selectedGuest) || null;
  const visitorDraft = (contact: WidgetContact) => {
    const ids = [contact.id, ...Object.keys(contact.widgetPanels ?? {})];
    for (const id of ids) {
      const draft = chat.typingDrafts[id];
      if (draft) return draft;
    }
    return '';
  };
  const selectedDraft = selectedContact && !selectedContact.archived && view === 'live' ? visitorDraft(selectedContact) : '';

  useEffect(() => {
    if (selectedDraft) messagesEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [selectedDraft]);

  useEffect(() => {
    if (!cannedRepliesOpen) return;
    const closeMenu = (event: MouseEvent) => {
      if (!cannedRepliesRef.current?.contains(event.target as Node)) setCannedRepliesOpen(false);
    };
    document.addEventListener('mousedown', closeMenu);
    return () => document.removeEventListener('mousedown', closeMenu);
  }, [cannedRepliesOpen]);

  const startResize = useCallback((column: ResizeColumn, event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    resizeRef.current = {
      column,
      startX: event.clientX,
      startWidth: column === 'list' ? listWidth : detailsWidth,
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, [listWidth, detailsWidth]);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const resize = resizeRef.current;
      if (!resize) return;
      const nextWidth = resize.startWidth + event.clientX - resize.startX;
      if (resize.column === 'list') setListWidth(Math.max(220, Math.min(480, nextWidth)));
      else setDetailsWidth(Math.max(300, Math.min(680, nextWidth)));
    };
    const stopResize = () => {
      resizeRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
    };
  }, []);

  useEffect(() => {
    setToken(localStorage.getItem('token'));
  }, []);

  function applyPanelUpdates(contact: WidgetContact, updates: Map<string, boolean | null>) {
    const panels = { ...contact.widgetPanels };
    for (const [guestId, open] of updates) {
      if (contact.id === guestId || guestId in panels) panels[guestId] = open;
    }
    return { ...contact, widgetPanels: panels };
  }

  const fetchContacts = useCallback(async () => {
    if (!token) return;
    const updates = new Map<string, boolean | null>();
    pendingPanelUpdates.current = updates;
    try {
      if (!contactsLoadedRef.current) setLoading(true);
      const params = new URLSearchParams();
      if (view === 'archive') params.set('archived', '1');
      if (!contactsLoadedRef.current) params.set('view', 'summary');
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`${getApiBase()}/api/admin/widget-contacts${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (pendingPanelUpdates.current !== updates) return;
      if (res.status === 401 || res.status === 403) {
        contactsLoadedRef.current = false;
        setContacts([]);
        setError(res.status === 403 ? 'Support access required' : 'Sign in to see live visitors');
        return;
      }
      if (!res.ok) throw new Error('Contact request failed');
      const data = await res.json();
      if (pendingPanelUpdates.current !== updates) return;
      setContacts(data.map((contact: WidgetContact) => applyPanelUpdates(contact, updates)));
      contactsLoadedRef.current = true;
      setError(null);
    } catch {
      if (pendingPanelUpdates.current === updates && !contactsLoadedRef.current) {
        setError(view === 'archive' ? 'Could not load archived conversations. Retrying…' : 'Could not load live visitors. Retrying…');
      }
    } finally {
      if (pendingPanelUpdates.current === updates) {
        pendingPanelUpdates.current = null;
        setLoading(false);
      }
    }
  }, [token, view]);

  useEffect(() => {
    if (!token) return;
    fetch(`${getApiBase()}/api/admin/widget-metrics?days=30`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => data && setMetrics(data))
      .catch(() => undefined);
  }, [token]);

  useEffect(() => {
    if (!token) return;
    fetchContacts();
    const timer = window.setInterval(fetchContacts, 10000);
    return () => {
      window.clearInterval(timer);
      pendingPanelUpdates.current = null;
    };
  }, [token, fetchContacts]);

  useEffect(() => {
    if (!socket) return;
    const onMessage = (data: any) => {
      if (!selectedGuest || (data.senderId !== selectedGuest && data.recipientId !== selectedGuest)) return;
      const message: MessageDetail = {
        id: data.id || data.messageId,
        content: data.content || '',
        type: data.type || 'text',
        senderId: data.senderId,
        recipientId: data.recipientId,
        createdAt: data.timestamp || data.createdAt || new Date().toISOString(),
        fileUrl: data.fileUrl || null,
        fileName: data.fileName || null,
        fileSize: data.fileSize ?? null,
        fileType: data.fileType || data.mimeType || null,
        sender: {
          displayName: data.senderDisplayName || data.senderUsername || (data.senderId === selectedGuest ? 'Visitor' : 'Support'),
          isGuest: data.senderIsGuest ?? data.senderId === selectedGuest,
          isSupport: data.senderIsSupport ?? data.senderId !== selectedGuest,
        },
      };
      setMessages((previous) => previous.some((item) => item.id === message.id) ? previous : [...previous, message]);
      setContacts((previous) => previous.map((contact) => contact.id === selectedGuest ? { ...contact, hasConversation: true, totalMessages: contact.totalMessages + 1, ...(message.senderId === selectedGuest ? { conversationStatus: 'active', unreadCount: 0 } : {}) } : contact));
      if (message.senderId === selectedGuest && token) {
        fetch(`${getApiBase()}/api/admin/widget-contacts/${selectedGuest}/read`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => undefined);
      }
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    };
    const onReceipts = (event: { guestId: string; messages: { id: string; status: Receipt }[] }) => {
      if (event.guestId !== selectedGuest) return;
      setMessages(previous => previous.map(message => {
        const update = event.messages.find(item => item.id === message.id);
        return update ? { ...message, status: update.status } : message;
      }));
    };
    socket.on('message:received', onMessage);
    socket.on('widget:receipts', onReceipts);
    return () => { socket.off('message:received', onMessage); socket.off('widget:receipts', onReceipts); };
  }, [socket, selectedGuest, token]);

  useEffect(() => {
    if (!socket) return;
    const onNewWidgetMessage = ({ guestId }: { guestId: string }) => {
      if (!guestId || guestId === selectedGuest) return;
      setContacts((previous) => previous.map((contact) => contact.id === guestId ? { ...contact, unreadCount: (contact.unreadCount ?? 0) + 1 } : contact));
    };
    const onUnread = ({ guestId, unreadCount }: { guestId: string; unreadCount: number }) => {
      setContacts((previous) => previous.map((contact) => contact.id === guestId ? { ...contact, unreadCount } : contact));
    };
    socket.on('widget:message:new', onNewWidgetMessage);
    socket.on('widget:unread', onUnread);
    return () => {
      socket.off('widget:message:new', onNewWidgetMessage);
      socket.off('widget:unread', onUnread);
    };
  }, [socket, selectedGuest]);

  useEffect(() => {
    if (!socket) return;
    const onGuestLeft = (data: { guestId: string; messageId?: string; message?: string }) => {
      if (!selectedGuest || data.guestId !== selectedGuest) return;
      const systemMessage: MessageDetail = {
        id: data.messageId || `guest-left-${Date.now()}`,
        content: data.message || 'The visitor ended the chat.',
        type: 'system',
        senderId: data.guestId,
        recipientId: '',
        createdAt: new Date().toISOString(),
        sender: { displayName: 'System', isGuest: false, isSupport: false },
      };
      setMessages((previous) => previous.some((item) => item.id === systemMessage.id) ? previous : [...previous, systemMessage]);
    };
    socket.on('guest:left', onGuestLeft);
    return () => { socket.off('guest:left', onGuestLeft); };
  }, [socket, selectedGuest]);

  useEffect(() => {
    if (!socket) return;
    const onVisitorContext = (event: { visitorId: string; context: Record<string, any> }) => {
      setContacts((previous) => previous.map((contact) => contact.id !== event.visitorId ? contact : {
        ...contact,
        currentPage: event.context.pageUrl || contact.currentPage,
        pageTitle: event.context.pageTitle || contact.pageTitle,
        pathHistory: Array.isArray(event.context.pathHistory) ? event.context.pathHistory : contact.pathHistory,
        sessionStartedAt: event.context.sessionStartedAt || contact.sessionStartedAt,
        browser: event.context.browser || contact.browser,
        operatingSystem: event.context.operatingSystem || contact.operatingSystem,
        referrer: event.context.referrer || contact.referrer,
        returningVisitor: !!event.context.returningVisitor,
        visitCount: Number(event.context.visitCount || contact.visitCount),
        detailsEntered: !!event.context.detailsEntered || !!contact.detailsEntered,
        detailsRequested: !!event.context.detailsRequested,
        conversationStatus: event.context.conversationStatus || contact.conversationStatus,
      }));
    };
    const onPanel = ({ guestId, open }: { guestId: string; open: boolean | null }) => {
      pendingPanelUpdates.current?.set(guestId, open);
      const update = new Map([[guestId, open]]);
      setContacts(previous => previous.map(contact => applyPanelUpdates(contact, update)));
    };
    const onArchived = () => { fetchContacts(); };
    socket.on('widget:panel', onPanel);
    socket.on('widget:visitor:context', onVisitorContext);
    socket.on('widget:visitor:new', fetchContacts);
    socket.on('widget:visitor:archived', onArchived);
    socket.on('socket:ready', fetchContacts);
    return () => {
      socket.off('widget:visitor:context', onVisitorContext);
      socket.off('widget:visitor:new', fetchContacts);
      socket.off('widget:visitor:archived', onArchived);
      socket.off('socket:ready', fetchContacts);
      socket.off('widget:panel', onPanel);
    };
  }, [socket, fetchContacts]);

  const openAutoReply = useCallback(async () => {
    if (!token) return;
    setAutoReplyOpen(true);
    setAutoReplyLoading(true);
    setAutoReplyStatus('');
    try {
      const res = await fetch(`${getApiBase()}/api/admin/auto-reply`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Could not load auto-reply settings.');
      const data = await res.json();
      setAutoReplySettings({
        enabled: data.enabled !== false,
        message: typeof data.message === 'string' ? data.message : '',
      });
    } catch {
      setAutoReplySettings(null);
      setAutoReplyStatus('Could not load auto-reply settings.');
    } finally {
      setAutoReplyLoading(false);
    }
  }, [token]);

  const saveAutoReply = async () => {
    if (!token || !autoReplySettings) return;
    setAutoReplySaving(true);
    setAutoReplyStatus('');
    try {
      const res = await fetch(`${getApiBase()}/api/admin/auto-reply`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(autoReplySettings),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save auto-reply settings.');
      setAutoReplySettings({ enabled: !!data.enabled, message: data.message || '' });
      setAutoReplyStatus('Auto-reply settings saved.');
    } catch (err) {
      setAutoReplyStatus(err instanceof Error ? err.message : 'Could not save auto-reply settings.');
    } finally {
      setAutoReplySaving(false);
    }
  };

  const loadMessages = useCallback(async (guestId: string) => {
    if (!token) return;
    if (guestId !== selectedGuest) { setReplyText(''); clearReplyFile(); }
    setSelectedGuest(guestId);
    setMobilePanel('chat');
    updateGuestQuery(guestId);
    setMessagesLoading(true);
    try {
      const res = await fetch(`${getApiBase()}/api/admin/widget-contacts/${guestId}/messages`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error("Unable to load conversation");
      setMessages(data.messages);
      setVisitorEvents(data.events || []);
      setGuestInfo(data.guest);
      if (typeof data.draft === 'string' && data.draft && !data.guest?.widgetContext?.archivedAt) chat.seedDraft(guestId, data.draft);
      setContacts((previous) => previous.map((contact) => contact.id === guestId ? { ...contact, unreadCount: 0 } : contact));
    } catch {
      setMessages([]);
      setVisitorEvents([]);
    } finally {
      setMessagesLoading(false);
    }
  }, [token, selectedGuest, chat.seedDraft]);

  // Allow the normal Chats list to deep-link directly to a visitor here.
  // The contacts request may finish after the route loads, so wait for both.
  useEffect(() => {
    const guestId = new URLSearchParams(window.location.search).get('guestId');
    if (!guestId || !token || !contacts.length || selectedGuest) return;
    const contact = contacts.find((item) => item.id === guestId);
    if (contact) loadMessages(contact.id);
  }, [contacts, token, selectedGuest, loadMessages]);

  const deleteGuest = async (guestId: string) => {
    if (!token || !confirm('Delete this contact and all their messages?')) return;
    await fetch(`${getApiBase()}/api/admin/widget-contacts/${guestId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    setContacts((prev) => prev.filter((c) => c.id !== guestId));
    if (selectedGuest === guestId) {
      setSelectedGuest(null);
      setMobilePanel('list');
      setMessages([]);
      setGuestInfo(null);
      updateGuestQuery(null);
    }
  };

  const clearReplyFile = () => {
    setReplyFile(null);
    if (replyFileInputRef.current) replyFileInputRef.current.value = '';
  };

  const switchView = (nextView: 'live' | 'archive') => {
    if (nextView === view) return;
    contactsLoadedRef.current = false;
    pendingPanelUpdates.current = null;
    setView(nextView);
    setContacts([]);
    setSelectedGuest(null);
    setMobilePanel('list');
    setMessages([]);
    setVisitorEvents([]);
    setGuestInfo(null);
    setReplyText('');
    clearReplyFile();
    setArchiveSearch('');
    setLoading(true);
    updateGuestQuery(null);
  };

  const archiveConversation = async (guestId: string, archived: boolean) => {
    if (!token || archiving) return;
    setArchiving(true);
    try {
      const res = await fetch(`${getApiBase()}/api/admin/widget-contacts/${guestId}/archive`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived }),
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const movedIds = new Set<string>(Array.isArray(data.guestIds) ? data.guestIds : [guestId]);
      movedIds.add(guestId);
      setContacts((previous) => previous.filter((contact) => !movedIds.has(contact.id)));
      if (selectedGuest && movedIds.has(selectedGuest)) {
        setSelectedGuest(null);
        setMobilePanel('list');
        setMessages([]);
        setVisitorEvents([]);
        setGuestInfo(null);
        updateGuestQuery(null);
      }
    } finally {
      setArchiving(false);
    }
  };

  const sendReply = async () => {
    if (!token || !selectedGuest || sending || view === 'archive' || selectedContact?.archived) return;
    const content = replyText.trim();
    if (!content && !replyFile) return;
    chat.stop();
    setSending(true);
    try {
      const url = `${getApiBase()}/api/admin/widget-contacts/${selectedGuest}/reply`;
      let res: Response;
      if (replyFile) {
        const formData = new FormData();
        formData.append('file', replyFile);
        if (content) formData.append('content', content);
        res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        });
      } else {
        res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ content }),
        });
      }
      if (res.ok) {
        const data = await res.json();
        setMessages((prev) => [...prev, data.message]);
        setContacts((previous) => previous.map((contact) => contact.id === selectedGuest ? { ...contact, conversationStatus: 'waiting' } : contact));
        setReplyText('');
        clearReplyFile();
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
      }
    } catch { /* ignore */ } finally {
      setSending(false);
    }
  };

  const requestDetails = async () => {
    if (!token || !selectedGuest || requestingDetails || view === 'archive' || selectedContact?.archived) return;
    setRequestingDetails(true);
    try {
      const res = await fetch(`${getApiBase()}/api/admin/widget-contacts/${selectedGuest}/request-details`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setContacts((previous) => previous.map((contact) => contact.id === selectedGuest ? { ...contact, detailsRequested: true } : contact));
      }
    } finally {
      setRequestingDetails(false);
    }
  };

  const formatDate = (iso: string) => {
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) +
      ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  };

  const formatDuration = (start: string, end?: string | null) => {
    const seconds = Math.max(0, Math.floor(((end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime()) / 1000));
    if (seconds < 60) return `${seconds}s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  };

  const siteName = (url: string | null | undefined) => {
    if (!url) return null;
    try { return new URL(url).host; } catch { return url; }
  };

  const pagePath = (url: string | null | undefined) => {
    if (!url) return '';
    try { return new URL(url).pathname || '/'; } catch { return url; }
  };

  const searchQuery = archiveSearch.trim().toLowerCase();
  const visibleContacts = view === 'archive' && searchQuery
    ? contacts.filter((contact) => [
        contact.name, contact.contactEmail, contact.phoneNumber, contact.firstMessage?.content,
      ].some((value) => value?.toLowerCase().includes(searchQuery)))
    : contacts;
  const isArchivedConversation = view === 'archive' || !!selectedContact?.archived;

  if (error) {
    return (
      <div className={styles.container}>
        <div className={styles.error}>
          <i className="fas fa-lock" /> {error}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container} data-mobile-panel={mobilePanel}>
      {view === 'live' && metrics && !loading && <div className={styles.metricsBar}>
        <span><strong>{contacts.filter(c => c.online || c.status === 'away').length}</strong> active</span>
        <span><strong>{metrics.visitors}</strong> visitors</span>
        <span><strong>{metrics.pageViews}</strong> page views</span>
        <span><strong>{metrics.chatsStarted}</strong> chats</span>
        <span><strong>{metrics.chatConversionRate}%</strong> conversion</span>
        <span><strong>{metrics.messagesSent}</strong> messages</span>
      </div>}
      <div className={styles.layout} style={{ gridTemplateColumns: `${listWidth}px 9px ${detailsWidth}px 9px minmax(320px, 1fr)` }}>
        <div className={styles.list}>
          <div className={styles.viewTabs} role="tablist" aria-label="Support inbox views">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'live'}
              className={`${styles.viewTab} ${view === 'live' ? styles.viewTabActive : ''}`}
              onClick={() => switchView('live')}
            >
              <i className="fas fa-bolt" aria-hidden="true" /> Live
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'archive'}
              className={`${styles.viewTab} ${view === 'archive' ? styles.viewTabActive : ''}`}
              onClick={() => switchView('archive')}
            >
              <i className="fas fa-box-archive" aria-hidden="true" /> Archive
            </button>
            <button
              type="button"
              className={styles.autoReplyBtn}
              onClick={openAutoReply}
              title="Auto-reply settings"
              aria-label="Auto-reply settings"
            >
              <i className="fas fa-robot" aria-hidden="true" /> <span>Auto reply</span>
            </button>
          </div>
          {view === 'archive' && (
            <input
              type="search"
              className={styles.archiveSearch}
              value={archiveSearch}
              onChange={(event) => setArchiveSearch(event.target.value)}
              placeholder="Search archived chats…"
              aria-label="Search archived conversations"
            />
          )}
          {loading ? (
            <div className={styles.loading}>Loading contacts…</div>
          ) : visibleContacts.length === 0 ? (
            <div className={styles.emptyState}>
              <i className={view === 'archive' ? 'fas fa-box-archive' : 'fas fa-inbox'} />
              <p className={styles.emptyTitle}>
                {view === 'archive'
                  ? (archiveSearch.trim() ? 'No archived chats match your search' : 'No archived conversations yet')
                  : 'No live visitors yet'}
              </p>
              <p className={styles.emptySubtitle}>
                {view === 'archive'
                  ? (archiveSearch.trim() ? 'Try another name, email, or message.' : 'Archive a conversation from Live Visitors to keep it here.')
                  : 'Contacts will appear here when visitors use the chat widget'}
              </p>
            </div>
          ) : (
            visibleContacts.map((c) => (
              <div
                key={c.id}
                className={`${styles.card} ${!c.archived && c.unreadCount ? styles.unread : ''} ${selectedGuest === c.id ? styles.selected : ''}`}
                onClick={() => loadMessages(c.id)}
              >
                {(() => {
                  const contactStatus = c.status || (c.online ? 'online' : 'offline');
                  return (
                <div className={styles.cardTop}>
                  <div className={styles.cardNameRow}>
                    <div className={styles.cardName}>{c.name || 'Anonymous'}</div>
                    <VisitorIpAddress matchesViewerIp={c.location?.matchesViewerIp} />
                    <button
                      type="button"
                      className={`${styles.chatBubble} ${c.hasConversation ? styles.chatBubbleActive : ''}`}
                      aria-label={`Open chat with ${c.name || 'visitor'}`}
                      title={c.hasConversation ? (c.archived ? 'Open archived chat' : 'Open live chat') : 'Start live chat'}
                      onClick={(event) => { event.stopPropagation(); loadMessages(c.id); }}
                    >
                      <i className="fas fa-comment-dots" />
                      {c.hasConversation && <span>{c.totalMessages}</span>}
                    </button>
                    {c.archived ? (
                      <span className={`${styles.presence} ${styles.presenceArchived}`}>
                        <i className="fas fa-box-archive" aria-hidden="true" /> Archived
                      </span>
                    ) : (
                      <span className={`${styles.presence} ${styles[`presence${contactStatus[0].toUpperCase()}${contactStatus.slice(1)}`]}`}>
                        <span className={styles.presenceDot} />
                        {isVisitorTyping(c) ? <ChatStatus status="typing" /> : c.online ? 'Online' : contactStatus === 'away' ? 'Away' : 'Offline'}
                      </span>
                    )}
                  </div>
                  <div className={styles.cardDate}>{c.archived ? `Archived ${formatDate(c.archivedAt || c.createdAt)}` : formatDate(c.createdAt)}</div>
                </div>
                  );
                })()}
                {c.contactEmail && (
                  <div className={styles.cardEmail}>
                    <i className="fas fa-envelope" /> {c.contactEmail}
                  </div>
                )}
                {c.phoneNumber && (
                  <div className={styles.cardEmail}>
                    <i className="fas fa-phone" /> {c.phoneNumber}
                  </div>
                )}
                <div className={styles.cardPage}>
                  <i className="fas fa-globe" /> {siteName(c.currentPage) || 'Site not reported'}
                  {c.currentPage && <span className={styles.urlHighlight} title={c.currentPage}>{c.pageTitle || pagePath(c.currentPage)}</span>}
                </div>
                <div className={styles.cardHistory}>{c.pathHistory?.length || 0} page{c.pathHistory?.length === 1 ? '' : 's'} viewed{(c.mergedSessionCount || 1) > 1 ? ` · ${c.mergedSessionCount} sessions merged` : ''}</div>
                <div className={styles.cardMeta}>
                  <span className={styles.badgeMuted}><WidgetPanelStatus panels={c.widgetPanels} /></span>
                  {!c.archived && !!c.unreadCount && (
                    <span className={styles.unreadBadge}>
                      <i className="fas fa-circle" aria-hidden="true" /> {c.unreadCount} unread
                    </span>
                  )}
                  {c.hasConversation ? (
                    <span className={styles.badge}>{c.totalMessages} message{c.totalMessages !== 1 ? 's' : ''}</span>
                  ) : (
                    <span className={styles.badgeMuted}>No conversation</span>
                  )}
                </div>
                {c.firstMessage && (
                  <div className={styles.cardPreview}>{c.firstMessage.content}</div>
                )}
                <div className={styles.cardMeta}>
                  <span className={styles.badgeMuted}><i className="fas fa-clock" /> {formatDuration(c.sessionStartedAt, c.online ? null : c.lastSeen)}</span>
                  <span className={styles.badgeMuted}><i className="fas fa-browser" /> {c.browser || 'Unknown'} · {c.operatingSystem || 'Unknown'}</span>
                </div>
                <button
                  className={styles.deleteBtn}
                  onClick={(e) => { e.stopPropagation(); deleteGuest(c.id); }}
                  title="Delete contact"
                >
                  <i className="fas fa-trash" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className={styles.divider} role="separator" aria-label="Resize visitor list" onPointerDown={(event) => startResize('list', event)} />

        <aside className={styles.detailsPanel}>
          {!selectedContact ? (
            <div className={styles.placeholder}><i className="fas fa-chart-line" /><p>Select a visitor to see details</p></div>
          ) : (
            <>
              <div className={styles.detailHeader}>
                <button
                  type="button"
                  className={styles.mobileBackBtn}
                  onClick={() => setMobilePanel('chat')}
                  aria-label="Back to conversation"
                  title="Back to conversation"
                >
                  <i className="fas fa-chevron-left" aria-hidden="true" />
                </button>
                <div><h2>Visitor details</h2><div className={styles.detailSub}>{selectedContact.name || 'Anonymous visitor'}</div></div>
              </div>
              <div className={styles.detailsScroll}>
                <div className={styles.infoSection}><div className={styles.infoTitle}>Current browsing</div>
                  <div className={styles.infoLine}><span>Site</span><span>{siteName(selectedContact.currentPage) || 'Not reported'}</span></div>
                  <div className={styles.infoLine}><span>Page</span><span className={styles.urlValue}>{selectedContact.currentPage || 'Not reported'}</span></div>
                  <div className={styles.infoLine}><span>Entry page</span><span className={styles.urlValue}>{selectedContact.entryUrl || 'Not reported'}</span></div>
                  <div className={styles.infoLine}><span>Referrer</span><span>{selectedContact.landingReferrer || selectedContact.referrer || 'Direct visit'}</span></div>
                  <div className={styles.infoLine}><span>Campaign</span><span>{selectedContact.utm ? Object.entries(selectedContact.utm).map(([key, value]) => `${key.replace('utm_', '')}: ${value}`).join(' · ') : 'Organic / direct'}</span></div>
                </div>
                <div className={styles.infoSection}><div className={styles.infoTitle}>Session</div>
                  {selectedContact.archived && <div className={styles.infoLine}><span>Conversation</span><strong>Archived{selectedContact.archivedAt ? ` · ${formatDate(selectedContact.archivedAt)}` : ''}</strong></div>}
                  <div className={styles.infoLine}><span>Status</span><strong className={selectedContact.online ? styles.onlineText : ''}>{selectedContact.status}</strong></div>
                  <div className={styles.infoLine}><span>Chat widget</span><WidgetPanelStatus panels={selectedContact.widgetPanels} /></div>
                  <div className={styles.infoLine}><span>Time online</span><span>{formatDuration(selectedContact.sessionStartedAt, selectedContact.online ? null : selectedContact.lastSeen)}</span></div>
                  <div className={styles.infoLine}><span>Visitor</span><span>{selectedContact.returningVisitor ? 'Returning' : 'New'} · {selectedContact.visitCount} page visits</span></div>
                  <div className={styles.infoLine}><span>Details</span><span>{selectedContact.detailsEntered ? selectedContact.contactEmail || 'Entered' : 'Anonymous'}</span></div>
                </div>
                <div className={styles.infoSection}><div className={styles.infoTitle}>Device and location</div>
                  <div className={styles.infoLine}><span>Browser</span><span>{selectedContact.browser || 'Unknown'}</span></div>
                  <div className={styles.infoLine}><span>Operating system</span><span>{selectedContact.operatingSystem || 'Unknown'}</span></div>
                  <div className={styles.infoLine}><span>Screen</span><span>{selectedContact.screen || 'Unknown'}</span></div>
                  <div className={styles.infoLine}><span>Location</span><span>{[selectedContact.location?.city, selectedContact.location?.region, selectedContact.location?.countryCode].filter(Boolean).join(', ') || 'Unavailable'}</span></div>
                  {selectedContact.location?.ipAddress && <div className={styles.infoLine}><span>IP address</span><VisitorIpAddress address={selectedContact.location.ipAddress} matchesViewerIp={selectedContact.location.matchesViewerIp} /></div>}
                  {selectedContact.location?.postalCode && <div className={styles.infoLine}><span>Postcode</span><span>{selectedContact.location.postalCode}</span></div>}
                  {(selectedContact.location?.latitude != null && selectedContact.location?.longitude != null) && <div className={styles.infoLine}><span>Coordinates</span><span>{selectedContact.location.latitude.toFixed(4)}, {selectedContact.location.longitude.toFixed(4)}</span></div>}
                  {selectedContact.location?.timezone && <div className={styles.infoLine}><span>Timezone</span><span>{selectedContact.location.timezone}</span></div>}
                  {selectedContact.location?.isp && <div className={styles.infoLine}><span>Network</span><span>{selectedContact.location.isp}</span></div>}
                  <div className={styles.infoLine}><span>Language / zone</span><span>{selectedContact.language || '—'} · {selectedContact.timezone || '—'}</span></div>
                </div>
                <div className={styles.infoSection}><div className={styles.infoTitle}>Site history</div>
                  {selectedContact.pathHistory?.length ? <ol className={styles.historyList}>{selectedContact.pathHistory.map((path, index) => <li className={styles.historyEntry} key={`${path.url}-${index}`}><span className={styles.historyUrl}>{path.url}</span>{path.title && <span className={styles.historyTitleInline}>{path.title}</span>}{path.at && <span className={styles.historyTimestamp}>{formatDate(path.at)}</span>}</li>)}</ol> : <div className={styles.mutedText}>No page journey recorded yet.</div>}
                </div>
                <div className={styles.infoSection}><div className={styles.infoTitle}>Engagement timeline</div>
                  {visitorEvents.filter((event) => event.type !== 'page_view').length ? <ol className={styles.timelineList}>{visitorEvents.filter((event) => event.type !== 'page_view').slice(-40).map((event) => <li key={event.id}><span className={styles.timelineType}>{engagementLabels[event.type] || event.type.replace(/_/g, ' ')}</span><span className={styles.historyTimestamp}>{formatDate(event.occurredAt)}</span></li>)}</ol> : <div className={styles.mutedText}>No engagement events yet.</div>}
                </div>
              </div>
            </>
          )}
        </aside>

        <div className={styles.divider} role="separator" aria-label="Resize visitor details" onPointerDown={(event) => startResize('details', event)} />

        <section className={styles.chatPanel}>
          {!selectedGuest ? (
            <div className={styles.placeholder}><i className={view === 'archive' ? 'fas fa-box-archive' : 'fas fa-comments'} /><p>{view === 'archive' ? 'Select an archived conversation to read it' : 'Select a contact to open the live chat'}</p></div>
          ) : messagesLoading ? (
            <div className={styles.loading}>Loading messages…</div>
          ) : (
            <>
              <div className={styles.detailHeader}>
                <button
                  type="button"
                  className={styles.mobileBackBtn}
                  onClick={() => setMobilePanel('list')}
                  aria-label="Back to visitors"
                  title="Back to visitors"
                >
                  <i className="fas fa-chevron-left" aria-hidden="true" />
                </button>
                <div>
                  <h2>{isArchivedConversation ? 'Archived conversation' : 'Live chat'}</h2>
                  <div className={styles.detailSub}>
                    {guestInfo?.displayName || selectedContact?.name || 'Visitor'}
                    {isArchivedConversation
                      ? ` · Read-only${selectedContact?.archivedAt ? ` · Archived ${formatDate(selectedContact.archivedAt)}` : ''}`
                      : <>{' · '}{selectedContact && isVisitorTyping(selectedContact) ? <ChatStatus status="typing" /> : selectedContact?.online ? 'Online' : 'Offline'}</>}
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.mobileDetailsBtn}
                  onClick={() => setMobilePanel('details')}
                  aria-label="Show visitor details"
                  title="Visitor details"
                >
                  <i className="fas fa-id-card" aria-hidden="true" />
                </button>
                {isArchivedConversation ? (
                  <button
                    type="button"
                    className={styles.archiveActionBtn}
                    onClick={() => archiveConversation(selectedGuest, false)}
                    disabled={archiving}
                    title="Restore conversation to live"
                  >
                    <i className="fas fa-rotate-left" aria-hidden="true" /> {archiving ? 'Restoring…' : 'Restore to live'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.archiveActionBtn}
                    onClick={() => archiveConversation(selectedGuest, true)}
                    disabled={archiving}
                    title="Archive conversation"
                  >
                    <i className="fas fa-box-archive" aria-hidden="true" /> {archiving ? 'Archiving…' : 'Archive'}
                  </button>
                )}
              </div>
              <div className={styles.messageList}>
                {messages.length === 0 ? <div className={styles.empty}>{isArchivedConversation ? 'No messages in this conversation.' : 'No messages yet — send the first message.'}</div> : messages.map((m) => <div key={m.id} className={`${styles.msg} ${m.type === 'system' ? styles.msgSystem : m.sender.isGuest ? styles.msgGuest : styles.msgAgent}`}><div className={styles.msgSender}>{m.sender.displayName}</div><div className={styles.msgContent}><MessageContent message={m} onOpenAttachment={setLightbox} /></div><div className={styles.msgTime}>{formatDate(m.createdAt)}
                  {!m.sender.isGuest && m.type !== 'system' && <> · <ChatStatus status={m.status === 'read' ? 'read' : chat.receipts[m.id] || m.status || 'sent'} /></>}
                </div></div>)}
                {!isArchivedConversation && selectedDraft && (
                  <div className={`${styles.msg} ${styles.msgGuest} ${styles.msgDraft}`} aria-label="Visitor draft message">
                    <div className={styles.msgSender}>Draft</div>
                    <div className={`${styles.msgContent} ${styles.msgDraftContent}`}>{selectedDraft}</div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
              {!isArchivedConversation && ((selectedContact ? selectedContact.conversationStatus === 'resolved' : guestInfo?.widgetContext?.conversationStatus === 'resolved')) && <div className={styles.endedNotice}><i className="fas fa-check-circle" /> Visitor ended this chat</div>}
              {isArchivedConversation && <div className={styles.archivedNotice}><i className="fas fa-box-archive" aria-hidden="true" /> This conversation is archived. Restore it to live to reply.</div>}
              {!isArchivedConversation && <>
              <div className={styles.chatActions} aria-label="Visitor actions">
                <button className={styles.requestDetailsBtn} onClick={requestDetails} disabled={requestingDetails || selectedContact?.detailsEntered || selectedContact?.detailsRequested} title={selectedContact?.detailsEntered ? 'Visitor details already supplied' : selectedContact?.detailsRequested ? 'Waiting for visitor response' : 'Ask the visitor to fill in their details'}>
                  <i className="fas fa-id-card" /> {selectedContact?.detailsEntered ? 'Details supplied' : selectedContact?.detailsRequested ? 'Details requested' : requestingDetails ? 'Requesting…' : 'Ask for details'}
                </button>
                <div className={styles.cannedReplyWrap} ref={cannedRepliesRef}>
                  <button type="button" className={styles.cannedReplyTrigger} aria-label="Canned replies" aria-expanded={cannedRepliesOpen} onClick={() => setCannedRepliesOpen((open) => !open)}>
                    <i className="fas fa-comment-alt" /> <span>Canned replies</span><span className={styles.cannedReplyChevron} />
                  </button>
                  {cannedRepliesOpen && <div className={styles.cannedReplyMenu} role="menu">
                    {CANNED_REPLIES.map(([label, text]) => <button type="button" role="menuitem" key={label} className={styles.cannedReplyItem} onClick={() => { setReplyText(text); setCannedRepliesOpen(false); }}>{label}</button>)}
                  </div>}
                </div>
              </div>
              <div className={styles.replyArea}>
                {replyFile && (
                  <div className={styles.replyFilePreview}>
                    <i className="fas fa-paperclip" aria-hidden="true" />
                    <span className={styles.replyFileName}>{replyFile.name}</span>
                    <span className={styles.replyFileSize}>{formatFileSize(replyFile.size)}</span>
                    <button type="button" className={styles.replyFileRemove} onClick={clearReplyFile} disabled={sending} aria-label="Remove attachment">×</button>
                  </div>
                )}
                <div className={styles.replyBar}>
                  <input
                    ref={replyFileInputRef}
                    type="file"
                    className={styles.replyFileInput}
                    accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
                    onChange={(e) => setReplyFile(e.target.files?.[0] || null)}
                    disabled={sending}
                    aria-label="Attach file to reply"
                  />
                  <button type="button" className={styles.replyAttachBtn} onClick={() => replyFileInputRef.current?.click()} disabled={sending} title="Attach file" aria-label="Attach file"><i className="fas fa-paperclip" /></button>
                  <input type="text" className={styles.replyInput} placeholder={replyFile ? 'Add a caption (optional)…' : 'Type a reply…'} value={replyText} onBlur={chat.stop} onChange={(e) => { setReplyText(e.target.value); chat.input(e.target.value); }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(); } }} disabled={sending} />
                  <button className={styles.replyBtn} onClick={sendReply} disabled={sending || (!replyText.trim() && !replyFile)} title="Send a live reply"><i className="fas fa-paper-plane" /></button>
                </div>
              </div>
              </>}
            </>
          )}
        </section>
      </div>
      {autoReplyOpen && (
        <div
          className={styles.autoReplyBackdrop}
          role="presentation"
          onClick={() => { if (!autoReplySaving) setAutoReplyOpen(false); }}
        >
          <div
            className={styles.autoReplyModal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="auto-reply-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles.autoReplyHeader}>
              <div>
                <h2 id="auto-reply-title">Offline auto-reply</h2>
                <p className={styles.autoReplyHint}>Sent when a visitor messages you and no support agent is online.</p>
              </div>
              <button
                type="button"
                className={styles.autoReplyClose}
                onClick={() => setAutoReplyOpen(false)}
                disabled={autoReplySaving}
                aria-label="Close auto-reply settings"
              >
                <i className="fas fa-xmark" aria-hidden="true" />
              </button>
            </div>
            {autoReplyLoading ? (
              <div className={styles.loading}>Loading auto-reply settings…</div>
            ) : autoReplySettings ? (
              <div className={styles.autoReplyBody}>
                <label className={styles.autoReplyToggleRow}>
                  <span>
                    <strong>Send auto-reply when no one is online</strong>
                    <span className={styles.autoReplyHint}>Visitors get one reply, then another only after a short pause.</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={autoReplySettings.enabled}
                    onChange={(event) => setAutoReplySettings({ ...autoReplySettings, enabled: event.target.checked })}
                  />
                </label>
                <label className={styles.autoReplyLabel} htmlFor="auto-reply-message">Auto-reply message</label>
                <textarea
                  id="auto-reply-message"
                  className={styles.autoReplyTextarea}
                  rows={4}
                  maxLength={1000}
                  value={autoReplySettings.message}
                  onChange={(event) => setAutoReplySettings({ ...autoReplySettings, message: event.target.value })}
                  placeholder="Thanks for your message. Our team is offline right now and will reply as soon as we can."
                />
                <div className={styles.autoReplyMeta}>
                  <span>Sent from the support agent account.</span>
                  <span>{autoReplySettings.message.length}/1000</span>
                </div>
                {autoReplyStatus && <div className={styles.autoReplyStatus} role="status">{autoReplyStatus}</div>}
                <div className={styles.autoReplyActions}>
                  <button type="button" className={styles.autoReplyCancel} onClick={() => setAutoReplyOpen(false)} disabled={autoReplySaving}>Cancel</button>
                  <button
                    type="button"
                    className={styles.autoReplySave}
                    onClick={saveAutoReply}
                    disabled={autoReplySaving || (autoReplySettings.enabled && !autoReplySettings.message.trim())}
                  >
                    {autoReplySaving ? 'Saving…' : 'Save auto-reply'}
                  </button>
                </div>
              </div>
            ) : (
              <div className={styles.autoReplyBody}>
                <div className={styles.autoReplyStatus} role="status">{autoReplyStatus || 'Could not load auto-reply settings.'}</div>
                <div className={styles.autoReplyActions}>
                  <button type="button" className={styles.autoReplyCancel} onClick={() => setAutoReplyOpen(false)}>Close</button>
                  <button type="button" className={styles.autoReplySave} onClick={openAutoReply}>Retry</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {lightbox && (
        <Lightbox
          isOpen
          imageUrl={lightbox.url}
          imageName={lightbox.name}
          mediaType={lightbox.mediaType}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
