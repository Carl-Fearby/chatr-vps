'use client';

import { useState, useEffect, useRef } from 'react';
import type { PresenceInfo } from '@/types/types';
import type { ConversationUser } from '@/hooks/useConversationList';
import type { GroupSummary, GroupInvite } from '@/hooks/useGroupsList';
import PresenceLabel from '@/components/PresenceLabel/PresenceLabel';
import PresenceAvatar from '@/components/PresenceAvatar/PresenceAvatar';
import PaneSearchBox from '@/components/common/PaneSearchBox/PaneSearchBox';
import { useOpenUserProfile } from '@/hooks/useOpenUserProfile';
import { useWebSocket } from '@/contexts/WebSocketContext';
import styles from './ConversationsList.module.css';

function TypingBubble() {
  return (
    <span className={styles.typingBubble}>
      <span /><span /><span />
    </span>
  );
}

function formatGroupTyping(typers: Array<{ name: string }>): string {
  if (typers.length === 1) return `${typers[0].name} is typing`;
  if (typers.length === 2) return `${typers[0].name} and ${typers[1].name} are typing`;
  return `${typers[0].name} and ${typers.length - 1} others are typing`;
}

function formatTime(date: Date): string {
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  if (isToday) return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86400000);
  if (diffDays < 7) return date.toLocaleDateString([], { weekday: 'short' });
  return date.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

function previewContent(raw: string): string {
  const stripped = raw.replace(/```/g, '').trim();
  return stripped || 'Code block';
}


type Tab = 'chats' | 'requests' | 'search';

interface Props {
  isDark: boolean;
  conversations: ConversationUser[];
  selectedUserId: string;
  userPresence: Record<string, PresenceInfo>;
  currentUserId: string;
  onSelectUser: (id: string, userData?: { displayName: string | null; username: string; profileImage: string | null }) => void;
  search: string;
  onSearchChange: (val: string) => void;
  loading: boolean;
  syncing?: boolean;
  groups: GroupSummary[];
  groupsLoading: boolean;
  selectedGroupId: string;
  onSelectGroup: (group: GroupSummary) => void;
  groupInvites?: GroupInvite[];
  onAcceptGroupInvite?: (groupId: string) => void;
  onDeclineGroupInvite?: (groupId: string) => void;
}

export default function ConversationsList({
  isDark,
  conversations,
  selectedUserId,
  userPresence,
  currentUserId,
  onSelectUser,
  search,
  onSearchChange,
  loading,
  syncing,
  groups,
  groupsLoading,
  selectedGroupId,
  onSelectGroup,
  groupInvites = [],
  onAcceptGroupInvite,
  onDeclineGroupInvite,
}: Props) {
  const [activeTab, setActiveTab] = useState<Tab>('chats');
  const [flipPhase, setFlipPhase] = useState<0 | 1 | 2>(0); // 0=message, 1=AI summary, 2=presence
  const prevFlipRef = useRef(0);
  const openUserProfile = useOpenUserProfile();
  const { socket } = useWebSocket();

  // Typing state: DM userId → displayName, Group groupId → list of typing users
  const [dmTyping, setDmTyping] = useState<Record<string, string>>({});
  const [groupTyping, setGroupTyping] = useState<Record<string, Array<{ userId: string; name: string }>>>({});
  const dmTimeoutsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const groupTimeoutsRef = useRef<Record<string, Record<string, ReturnType<typeof setTimeout>>>>({});

  useEffect(() => {
    const t = setTimeout(() => { prevFlipRef.current = flipPhase; }, 550);
    return () => clearTimeout(t);
  }, [flipPhase]);

  useEffect(() => {
    const durations = [4000, 6000, 4000];
    let phase = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      phase = (phase + 1) % 3;
      setFlipPhase(phase as 0 | 1 | 2);
      timer = setTimeout(tick, durations[phase]);
    };
    timer = setTimeout(tick, durations[0]);
    return () => clearTimeout(timer);
  }, []);

  // Listen for typing events from socket
  useEffect(() => {
    if (!socket) return;

    const handleDmTyping = (data: { userId: string; username: string; isTyping: boolean; type: string }) => {
      if (data.userId === currentUserId || data.type !== 'direct') return;
      const name = (data.username?.replace(/^@/, '') || 'Someone').split(' ')[0];

      if (dmTimeoutsRef.current[data.userId]) {
        clearTimeout(dmTimeoutsRef.current[data.userId]);
        delete dmTimeoutsRef.current[data.userId];
      }

      if (data.isTyping) {
        setDmTyping(prev => ({ ...prev, [data.userId]: name }));
        dmTimeoutsRef.current[data.userId] = setTimeout(() => {
          setDmTyping(prev => { const n = { ...prev }; delete n[data.userId]; return n; });
          delete dmTimeoutsRef.current[data.userId];
        }, 6000);
      } else {
        setDmTyping(prev => { const n = { ...prev }; delete n[data.userId]; return n; });
      }
    };

    const handleGroupTyping = (data: { groupId: string; userId: string; displayName: string; isTyping: boolean }) => {
      if (data.userId === currentUserId) return;
      const name = (data.displayName || 'Someone').split(' ')[0];

      if (!groupTimeoutsRef.current[data.groupId]) groupTimeoutsRef.current[data.groupId] = {};
      if (groupTimeoutsRef.current[data.groupId][data.userId]) {
        clearTimeout(groupTimeoutsRef.current[data.groupId][data.userId]);
        delete groupTimeoutsRef.current[data.groupId][data.userId];
      }

      const removeTyper = () => {
        setGroupTyping(prev => {
          const arr = (prev[data.groupId] ?? []).filter(u => u.userId !== data.userId);
          if (arr.length === 0) { const n = { ...prev }; delete n[data.groupId]; return n; }
          return { ...prev, [data.groupId]: arr };
        });
      };

      if (data.isTyping) {
        setGroupTyping(prev => {
          const existing = (prev[data.groupId] ?? []).filter(u => u.userId !== data.userId);
          return { ...prev, [data.groupId]: [...existing, { userId: data.userId, name }] };
        });
        groupTimeoutsRef.current[data.groupId][data.userId] = setTimeout(() => {
          removeTyper();
          delete groupTimeoutsRef.current[data.groupId]?.[data.userId];
        }, 6000);
      } else {
        removeTyper();
      }
    };

    socket.on('typing:status', handleDmTyping);
    socket.on('group:typing', handleGroupTyping);

    return () => {
      socket.off('typing:status', handleDmTyping);
      socket.off('group:typing', handleGroupTyping);
      Object.values(dmTimeoutsRef.current).forEach(clearTimeout);
      Object.values(groupTimeoutsRef.current).forEach(g => Object.values(g).forEach(clearTimeout));
    };
  }, [socket, currentUserId]);

  // Syncing banner: show while syncing, keep visible for exit animation
  const [showSyncBanner, setShowSyncBanner] = useState(false);
  const [syncExiting, setSyncExiting] = useState(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (syncing) {
      clearTimeout(syncTimerRef.current);
      setSyncExiting(false);
      setShowSyncBanner(true);
    } else if (showSyncBanner) {
      setSyncExiting(true);
      syncTimerRef.current = setTimeout(() => {
        setShowSyncBanner(false);
        setSyncExiting(false);
      }, 250);
    }
    return () => clearTimeout(syncTimerRef.current);
  }, [syncing]);

  const isSearching = search.trim().length > 0;

  const requests = conversations.filter(c =>
    c.conversationStatus === 'pending' && !c.isInitiator
  );

  const hasRequests = requests.length > 0;
  const requestUnreadCount = requests.reduce((sum, r) => sum + (r.unreadCount ?? 0), 0);
  const groupInviteCount = groupInvites.length;

  const chats = conversations.filter(c => {
    if (!c.conversationStatus) return true;
    if (c.conversationStatus === 'accepted') return true;
    if (c.conversationStatus === 'pending' && c.isInitiator) return true;
    return false;
  });

  const chatsUnreadCount = chats.reduce((sum, c) => sum + (c.unreadCount ?? 0), 0);
  const groupsUnreadCount = (groups ?? []).reduce((sum, g) => sum + (g.unreadCount ?? 0), 0);
  const totalChatsUnread = chatsUnreadCount + groupsUnreadCount + groupInviteCount;

  const effectiveTab: Tab = isSearching ? 'search' : activeTab;
  const displayList = isSearching ? conversations : effectiveTab === 'requests' ? requests : chats;

  useEffect(() => {
    if (!hasRequests && activeTab === 'requests') setActiveTab('chats');
  }, [hasRequests, activeTab]);

  const tabStyle = (tab: Tab, active: boolean) => ({
    flex: 1,
    padding: '8px 0',
    border: 'none',
    borderBottom: active ? '2px solid var(--glass-cyan, #42faff)' : '2px solid transparent',
    backgroundColor: 'transparent',
    color: active ? (isDark ? '#f8faff' : '#07213f') : (isDark ? '#9bb8d7' : '#5f82a5'),
    fontWeight: active ? '600' : '400',
    fontSize: '13px',
    cursor: 'pointer',
    transition: 'all 0.15s',
    display: 'flex' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: '6px',
  });

  const badge = (count: number, amber = false) => count > 0 ? (
    <span style={{
      minWidth: '18px', height: '18px', borderRadius: '9px',
      backgroundColor: amber ? '#f59e0b' : '#ef4444', color: '#fff',
      fontSize: '10px', fontWeight: '700',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      padding: '0 4px',
    }}>
      {count > 99 ? '99+' : count}
    </span>
  ) : null;

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

      {/* Search */}
      <PaneSearchBox value={search} onChange={onSearchChange} placeholder="Search messages..." />

      {/* Syncing banner */}
      {showSyncBanner && (
        <div className={`${styles.syncBanner} ${syncExiting ? styles.syncBannerHide : ''}`}>
          <div className={styles.syncSpinner} />
          Syncing…
        </div>
      )}

      {/* Tabs — only shown when there is more than one tab to display */}
      {(isSearching || hasRequests) && (
      <div style={{ display: 'flex', borderBottom: `1px solid ${isDark ? 'rgba(98,164,255,0.16)' : 'rgba(0,102,255,0.14)'}` }}>
        {isSearching ? (
          <button style={tabStyle('search', true)}>
            <i className="fas fa-search" style={{ fontSize: '11px' }} />
            Search
            {displayList.length > 0 && (
              <span style={{ fontSize: '11px', opacity: 0.6, fontWeight: '400' }}>
                ({displayList.length})
              </span>
            )}
          </button>
        ) : (
          <>
            <button style={tabStyle('chats', activeTab === 'chats')} onClick={() => setActiveTab('chats')}>
              Chats
              {badge(totalChatsUnread, groupInviteCount > 0 && chatsUnreadCount === 0 && groupsUnreadCount === 0)}
            </button>
            {hasRequests && (
              <button style={tabStyle('requests', activeTab === 'requests')} onClick={() => setActiveTab('requests')}>
                Requests
                {badge(requestUnreadCount)}
              </button>
            )}
          </>
        )}
      </div>
      )}

      {/* Merged chats + groups list */}
      {(isSearching || activeTab === 'chats') && (
        <div style={{ flex: 1, overflowY: 'auto' }}>

          {/* Group invites inline */}
          {!isSearching && groupInvites.length > 0 && (
            <div style={{ padding: '8px 12px 0' }}>
              <div style={{
                fontSize: '11px', fontWeight: '700', letterSpacing: '0.05em',
                color: '#42faff', textTransform: 'uppercase', marginBottom: '6px',
                display: 'flex', alignItems: 'center', gap: '6px',
              }}>
                <i className="fas fa-envelope" style={{ fontSize: '10px' }} />
                Group Invites ({groupInvites.length})
              </div>
              {groupInvites.map(invite => (
                <div key={invite.groupId} style={{
                  background: isDark ? 'rgba(0,134,255,0.10)' : 'rgba(0,102,255,0.06)',
                  border: `1px solid ${isDark ? 'rgba(66,250,255,0.25)' : 'rgba(0,102,255,0.2)'}`,
                  borderRadius: '10px', padding: '10px 12px', marginBottom: '8px',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                    <PresenceAvatar
                      displayName={invite.groupName}
                      profileImage={null}
                      info={{ status: 'offline', lastSeen: null }}
                      size={36}
                      showDot={false}
                      isGroup
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{
                        fontWeight: '600', fontSize: '13px',
                        color: isDark ? '#f8faff' : '#07213f',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}>
                        {invite.groupName}
                      </div>
                      <div style={{ fontSize: '11px', color: isDark ? '#9bb8d7' : '#5f82a5' }}>
                        Invited by {invite.invitedBy} · {invite.memberCount} member{invite.memberCount !== 1 ? 's' : ''}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button onClick={() => onAcceptGroupInvite?.(invite.groupId)} style={{
                      flex: 1, padding: '6px 0', border: 'none', borderRadius: '7px', cursor: 'pointer',
                      background: 'linear-gradient(110deg, #0086ff, #0042f7)', color: '#fff', fontSize: '12px', fontWeight: '600',
                      boxShadow: 'inset 0 1px rgba(48,197,255,0.9), 0 6px 16px rgba(0,100,255,0.35)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px',
                      fontFamily: 'inherit',
                    }}>
                      <i className="fas fa-check" style={{ fontSize: '11px' }} /> Accept
                    </button>
                    <button onClick={() => onDeclineGroupInvite?.(invite.groupId)} style={{
                      flex: 1, padding: '6px 0', cursor: 'pointer',
                      background: 'transparent',
                      border: `1px solid ${isDark ? 'rgba(98,164,255,0.28)' : 'rgba(0,102,255,0.22)'}`,
                      borderRadius: '7px',
                      color: isDark ? '#9bb8d7' : '#5f82a5', fontSize: '12px', fontWeight: '600',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px',
                      fontFamily: 'inherit',
                    }}>
                      <i className="fas fa-xmark" style={{ fontSize: '11px' }} /> Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Merged & sorted conversations + groups */}
          {(() => {
            const mergedItems: Array<{ type: 'dm'; data: ConversationUser; sortTime: number } | { type: 'group'; data: GroupSummary; sortTime: number }> = [];

            if (!isSearching && !groupsLoading) {
              for (const g of groups) {
                const t = g.lastMessage ? new Date(g.lastMessage.createdAt).getTime() : 0;
                mergedItems.push({ type: 'group', data: g, sortTime: t });
              }
            }
            for (const u of displayList) {
              const t = u.lastMessageAt ? new Date(u.lastMessageAt).getTime() : 0;
              mergedItems.push({ type: 'dm', data: u, sortTime: t });
            }

            mergedItems.sort((a, b) => b.sortTime - a.sortTime);

            if ((loading || groupsLoading) && mergedItems.length === 0) {
              return (
                <div style={{ padding: '40px 16px', textAlign: 'center', opacity: 0.4 }}>
                  <div style={{ fontSize: '13px' }}>Loading...</div>
                </div>
              );
            }
            if (mergedItems.length === 0) {
              return (
                <div style={{ padding: '40px 16px', textAlign: 'center', opacity: 0.4 }}>
                  <div style={{ fontSize: '28px', marginBottom: '8px' }}>{isSearching ? '🔍' : '💬'}</div>
                  <div style={{ fontSize: '13px' }}>{isSearching ? 'No matching conversations' : 'No conversations yet'}</div>
                </div>
              );
            }

            return mergedItems.map(item => {
              if (item.type === 'group') {
                const group = item.data;
                const isSelected = group.id === selectedGroupId;
                const unread = group.unreadCount ?? 0;
                const lastMsg = group.lastMessage;
                const lastMsgTime = lastMsg ? new Date(lastMsg.createdAt) : null;
                const memberCount = group.members.length;
                return (
                  <button key={`g-${group.id}`} onClick={() => onSelectGroup(group)} style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: '12px',
                    padding: '12px 16px', border: 'none', cursor: 'pointer', textAlign: 'left',
                    backgroundColor: isSelected
                      ? (isDark ? 'rgba(66,250,255,0.10)' : 'rgba(0,102,255,0.08)')
                      : unread > 0
                        ? (isDark ? 'rgba(0,134,255,0.10)' : 'rgba(0,102,255,0.05)')
                        : 'transparent',
                    borderLeft: unread > 0 || isSelected ? '3px solid #42faff' : '3px solid transparent',
                    transition: 'background-color 0.15s',
                    fontFamily: 'inherit',
                  }}>
                    <PresenceAvatar
                      displayName={group.name}
                      profileImage={group.profileImage ?? null}
                      info={{ status: 'offline', lastSeen: null }}
                      size={50}
                      showDot={false}
                      isGroup
                      onClick={(e) => {
                        e.stopPropagation();
                        window.dispatchEvent(new CustomEvent('chatr:group-profile-open', { detail: { groupId: group.id } }));
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '4px' }}>
                        <div style={{
                          fontWeight: unread > 0 ? '700' : '600', fontSize: '14px',
                          color: isDark ? '#f8faff' : '#07213f',
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          {group.name}
                        </div>
                        {lastMsgTime && (
                          <div style={{ fontSize: '11px', color: isDark ? '#f8faff' : '#07213f', flexShrink: 0 }}>
                            {formatTime(lastMsgTime)}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                        {(() => {
                          const groupTypers = groupTyping[group.id];
                          if (groupTypers && groupTypers.length > 0) {
                            return (
                              <div style={{ flex: 1, minWidth: 0, height: '16px', overflow: 'hidden' }}>
                                <div className={styles.typingIndicator}>
                                  <TypingBubble />
                                  <span className={styles.typingLabel}>{formatGroupTyping(groupTypers)}</span>
                                </div>
                              </div>
                            );
                          }

                          const gHas = !!group.summary;
                          const gE = gHas ? (flipPhase === 1 ? 1 : 0) : 0;
                          const gP = gHas ? (prevFlipRef.current === 1 ? 1 : 0) : 0;
                          const gChanged = gE !== gP;
                          const gb: React.CSSProperties = { position: 'absolute', left: 0, right: 0, pointerEvents: 'none' };
                          const gMsgText = lastMsg
                            ? `${lastMsg.sender.displayName || lastMsg.sender.username.replace(/^@/, '')}: ${previewContent(lastMsg.content)}`
                            : `${memberCount} member${memberCount !== 1 ? 's' : ''}`;
                          const gc = (s: number) => s === gE && gChanged ? styles.flipIn : s === gP && gChanged ? styles.flipOut : '';
                          const gv = (s: number): React.CSSProperties => s === gE && !gChanged ? { transform: 'translateY(0)', opacity: 1 } : { transform: 'translateY(100%)', opacity: 0 };

                          return (
                            <div style={{ flex: 1, minWidth: 0, position: 'relative', height: '16px', overflow: 'hidden' }}>
                              <div className={gc(0)} style={{ ...gb, ...gv(0), fontSize: '12px', color: isDark ? '#9bb8d7' : '#5f82a5', fontWeight: unread > 0 ? '500' : 'normal', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: '16px' }}>
                                {gMsgText}
                              </div>
                              {gHas && (
                                <div className={gc(1)} style={{ ...gb, ...gv(1), fontSize: '11px', color: isDark ? '#6edfff' : '#0b6ea8', display: 'flex', alignItems: 'flex-start', gap: '4px', lineHeight: '1.3' }}>
                                  <i className={`fas fa-sparkles ${styles.sparkleIcon}`} />
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{group.summary}</span>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{
                            fontSize: '9px', fontWeight: '700', color: 'var(--glass-cyan, #42faff)',
                            border: '1px solid var(--glass-cyan, #42faff)',
                            borderRadius: '4px', padding: '1px 4px', lineHeight: '1.2',
                          }}>Group</span>
                          {unread > 0 && (
                            <div style={{
                              minWidth: '20px', height: '20px', borderRadius: '10px',
                              backgroundColor: '#ef4444', color: '#fff',
                              fontSize: '11px', fontWeight: '700',
                              display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px',
                            }}>{unread > 99 ? '99+' : unread}</div>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              }

              const user = item.data;
              const isSelected = user.id === selectedUserId;
              const unread = user.unreadCount ?? 0;
              const displayName = user.displayName || user.username.replace(/^@/, '');
              const lastMsg = user.lastMessage;
              const lastMsgTime = user.lastMessageAt ? new Date(user.lastMessageAt) : null;
              const isPending = user.conversationStatus === 'pending';
              const isIncomingRequest = isPending && !user.isInitiator && !user.isBot;
              const isOutgoingPending = isPending && user.isInitiator && !user.isBot;
              const info: PresenceInfo = (isOutgoingPending && !user.isBot)
                ? { status: 'offline', lastSeen: null, hidden: true }
                : (userPresence[user.id] ?? { status: 'offline', lastSeen: null });
              const isHidden = !!info.hidden;
              const hasSummary = !!user.summary;
              const canFlip = !!lastMsg && !isHidden && !user.isBot;
              const isGuest = user.isGuest ?? false;

              // Effective phase: items without summary skip phase 1 → jump to presence
              let ePhase = flipPhase;
              if (!canFlip) ePhase = 0;
              else if (!hasSummary && ePhase === 1) ePhase = 2;
              let ePrev = prevFlipRef.current;
              if (!canFlip) ePrev = 0;
              else if (!hasSummary && ePrev === 1) ePrev = 2;
              const phaseChanged = ePhase !== ePrev;

              return (
                <button key={user.id} onClick={() => onSelectUser(user.id)} style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: '12px',
                  padding: '12px 16px', border: 'none', cursor: 'pointer', textAlign: 'left',
                  backgroundColor: isSelected
                    ? (isDark ? 'rgba(66,250,255,0.10)' : 'rgba(0,102,255,0.08)')
                    : unread > 0
                      ? (isDark ? 'rgba(0,134,255,0.10)' : 'rgba(0,102,255,0.05)')
                      : 'transparent',
                  borderLeft: unread > 0 || isSelected ? '3px solid #42faff' : '3px solid transparent',
                  transition: 'background-color 0.15s',
                }}>
                  <PresenceAvatar
                    displayName={displayName}
                    profileImage={user.profileImage}
                    info={user.isBot ? { status: 'online', lastSeen: null } : info}
                    size={50}
                    isBot={user.isBot}
                    isGuest={isGuest}
                    showDot={!user.isBot && !isGuest}
                    onClick={(e) => { e.stopPropagation(); if (!user.isBot) openUserProfile(user.id, displayName, user.profileImage); }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '4px' }}>
                      <div style={{
                        fontWeight: unread > 0 ? '700' : '600', fontSize: '14px',
                        color: isDark ? '#f8faff' : '#07213f',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        display: 'flex', alignItems: 'center', gap: '5px',
                      }}>
                        {displayName}
                        {isIncomingRequest && <i className="fas fa-inbox" title="Message request" style={{ fontSize: '10px', color: '#42faff', flexShrink: 0 }} />}
                      </div>
                      {lastMsgTime && (
                        <div style={{ fontSize: '11px', color: isDark ? '#f8faff' : '#07213f', flexShrink: 0 }}>
                          {formatTime(lastMsgTime)}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                      {(() => {
                        const isDmTyping = !!dmTyping[user.id];
                        if (isDmTyping) {
                          return (
                            <div style={{ flex: 1, minWidth: 0, height: '16px', overflow: 'hidden' }}>
                              <div className={styles.typingIndicator}>
                                <TypingBubble />
                                <span className={styles.typingLabel}>typing</span>
                              </div>
                            </div>
                          );
                        }

                        const msgColor = user.isBot ? (isDark ? '#42faff' : '#0b6ea8') : isGuest ? 'var(--guest-color-from, #16a34a)' : (isDark ? '#9bb8d7' : '#5f82a5');
                        const msgText = lastMsg
                          ? `${lastMsg.senderId === currentUserId ? 'You: ' : ''}${previewContent(lastMsg.content)}`
                          : user.isBot ? 'Your AI assistant Luna — say hello! 👋' : '';
                        const b: React.CSSProperties = { position: 'absolute', left: 0, right: 0, pointerEvents: 'none' };
                        const ac = (s: number) => s === ePhase && phaseChanged ? styles.flipIn : s === ePrev && phaseChanged ? styles.flipOut : '';
                        const av = (s: number): React.CSSProperties => s === ePhase && !phaseChanged ? { transform: 'translateY(0)', opacity: 1 } : { transform: 'translateY(100%)', opacity: 0 };

                        return (
                          <div style={{ flex: 1, minWidth: 0, position: 'relative', height: '16px', overflow: 'hidden' }}>
                            <div className={ac(0)} style={{ ...b, ...av(0), fontSize: '12px', color: msgColor, fontWeight: unread > 0 ? '500' : 'normal', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: '16px' }}>
                              {msgText}
                            </div>
                            {hasSummary && (
                              <div className={ac(1)} style={{ ...b, ...av(1), fontSize: '11px', color: isDark ? '#6edfff' : '#0b6ea8', display: 'flex', alignItems: 'flex-start', gap: '4px', lineHeight: '1.3' }}>
                                <i className={`fas fa-sparkles ${styles.sparkleIcon}`} />
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{user.summary}</span>
                              </div>
                            )}
                            <div className={ac(2)} style={{ ...b, ...av(2), fontSize: '12px', color: isDark ? '#9bb8d7' : '#5f82a5', display: 'flex', alignItems: 'center' }}>
                              <PresenceLabel info={info} showDot={false} />
                            </div>
                          </div>
                        );
                      })()}
                      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {user.isBot ? (
                          <span style={{ fontSize: '9px', fontWeight: '700', color: '#42faff', border: '1px solid #42faff', borderRadius: '4px', padding: '1px 4px', lineHeight: '1.2' }}>AI</span>
                        ) : isGuest ? (
                          <span style={{ fontSize: '9px', fontWeight: '700', color: 'var(--guest-color-from, #16a34a)', border: '1px solid var(--guest-color-from, #16a34a)', borderRadius: '4px', padding: '1px 4px', lineHeight: '1.2' }}>Guest</span>
                        ) : user.blockedByMe ? (
                          <span style={{ fontSize: '9px', fontWeight: '600', color: '#ef4444', border: '1px solid #ef4444', borderRadius: '4px', padding: '1px 4px', lineHeight: '1.2' }}>Blocked</span>
                        ) : user.isFriend ? (
                          <span style={{ fontSize: '9px', fontWeight: '600', color: '#22c55e', border: '1px solid #22c55e', borderRadius: '4px', padding: '1px 4px', lineHeight: '1.2' }}>Friend</span>
                        ) : isOutgoingPending ? (
                          <span style={{ fontSize: '9px', fontWeight: '600', color: isDark ? '#9bb8d7' : '#5f82a5', border: `1px solid ${isDark ? 'rgba(98,164,255,0.3)' : 'rgba(0,102,255,0.24)'}`, borderRadius: '4px', padding: '1px 4px', lineHeight: '1.2' }}>Pending</span>
                        ) : null}
                        {unread > 0 && (
                          <div style={{
                            minWidth: '20px', height: '20px', borderRadius: '10px',
                            backgroundColor: '#ef4444', color: '#fff',
                            fontSize: '11px', fontWeight: '700',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px',
                          }}>{unread > 99 ? '99+' : unread}</div>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            });
          })()}
        </div>
      )}

      {/* Requests tab */}
      {!isSearching && activeTab === 'requests' && (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {requests.length === 0 ? (
            <div style={{ padding: '40px 16px', textAlign: 'center', color: '#9bb8d7', opacity: 0.85 }}>
              <div style={{ fontSize: '28px', marginBottom: '8px' }}>📩</div>
              <div style={{ fontSize: '13px' }}>No message requests</div>
            </div>
          ) : (
            requests.map(user => {
              const isSelected = user.id === selectedUserId;
              const unread = user.unreadCount ?? 0;
              const displayName = user.displayName || user.username.replace(/^@/, '');
              const lastMsg = user.lastMessage;
              const lastMsgTime = user.lastMessageAt ? new Date(user.lastMessageAt) : null;
              const info: PresenceInfo = userPresence[user.id] ?? { status: 'offline', lastSeen: null };
              const isGuest = user.isGuest ?? false;
              return (
                <button key={user.id} onClick={() => onSelectUser(user.id)} style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: '12px',
                  padding: '12px 16px', border: 'none', cursor: 'pointer', textAlign: 'left',
                  backgroundColor: isSelected
                    ? (isDark ? 'rgba(66,250,255,0.10)' : 'rgba(0,102,255,0.08)')
                    : unread > 0
                      ? (isDark ? 'rgba(0,134,255,0.10)' : 'rgba(0,102,255,0.05)')
                      : 'transparent',
                  borderLeft: unread > 0 || isSelected ? '3px solid #42faff' : '3px solid transparent',
                  transition: 'background-color 0.15s',
                }}>
                  <PresenceAvatar
                    displayName={displayName}
                    profileImage={user.profileImage}
                    info={info}
                    size={50}
                    showDot={false}
                    isGuest={isGuest}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '4px' }}>
                      <div style={{ fontWeight: '600', fontSize: '14px', color: isDark ? '#f8faff' : '#07213f', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '5px' }}>
                        {displayName}
                        {isGuest && <span style={{ fontSize: '9px', fontWeight: '700', color: 'var(--guest-color-from, #16a34a)', border: '1px solid var(--guest-color-from, #16a34a)', borderRadius: '4px', padding: '1px 4px', lineHeight: '1.2', flexShrink: 0 }}>Guest</span>}
                        <i className="fas fa-inbox" title="Message request" style={{ fontSize: '10px', color: '#42faff' }} />
                      </div>
                      {lastMsgTime && <div style={{ fontSize: '11px', color: isDark ? '#f8faff' : '#07213f', flexShrink: 0 }}>{formatTime(lastMsgTime)}</div>}
                    </div>
                    <div style={{ fontSize: '12px', color: isDark ? '#9bb8d7' : '#5f82a5', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: '2px' }}>
                      {lastMsg ? previewContent(lastMsg.content) : ''}
                    </div>
                  </div>
                  {unread > 0 && (
                    <div style={{ flexShrink: 0, minWidth: '20px', height: '20px', borderRadius: '10px', backgroundColor: '#ef4444', color: '#fff', fontSize: '11px', fontWeight: '700', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px' }}>{unread > 99 ? '99+' : unread}</div>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
