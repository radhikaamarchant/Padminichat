import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowLeft,
  Clock,
  Info,
  Plus,
  Search,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Avatar, GroupAvatar } from './Avatar';
import {
  MESSAGE_MAX_LENGTH,
  MESSAGE_TTL_MS,
  formatMemberLocation,
  formatMessageClock,
  formatRelativeTime,
  formatRemainingTime,
  getRoomDisplayInfo,
  getSeenByMessageMap,
  isRoomPreviewActive,
  isRoomUnread,
  pruneExpiredMessages,
  validateMessageText,
} from '../utils/chatLogic';
import type { ChatMessage, ChatRoom, MemberEntry, RoomFilter } from '../types';

interface ChatViewProps {
  self: MemberEntry;
  rooms: ChatRoom[];
  activeRoomId: string | null;
  messages: ChatMessage[];
  memberMap: Record<string, MemberEntry>;
  onSelectRoom: (roomId: string | null) => void;
  onSendMessage: (text: string) => Promise<void>;
  onClearRoom: () => Promise<void>;
  onDeleteGroup: (roomId: string) => Promise<void>;
  onOpenNewGroup: () => void;
  onOpenMembersDirectory: () => void;
  onAddMemberToGroup: (room: ChatRoom, member: MemberEntry) => Promise<void>;
  allLoadedMembers: MemberEntry[];
  sending: boolean;
  chatError: string;
}

export function ChatView({
  self,
  rooms,
  activeRoomId,
  messages,
  memberMap,
  onSelectRoom,
  onSendMessage,
  onClearRoom,
  onDeleteGroup,
  onOpenNewGroup,
  onOpenMembersDirectory,
  onAddMemberToGroup,
  allLoadedMembers,
  sending,
  chatError,
}: ChatViewProps) {
  const [filter, setFilter] = useState<RoomFilter>('all');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState('');
  const [showInfo, setShowInfo] = useState(false);
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedSeenMsgId, setSelectedSeenMsgId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Lightweight 1-second local tick for 10-minute auto-delete expiry & countdown (0 Firestore reads!)
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.roomId === activeRoomId) ?? null,
    [rooms, activeRoomId],
  );

  // Instantly remove expired (>10m) messages from the rendered thread
  const visibleMessages = useMemo(
    () => pruneExpiredMessages(messages, nowMs, MESSAGE_TTL_MS),
    [messages, nowMs],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleMessages.length, activeRoomId]);

  useEffect(() => {
    setShowInfo(false);
    setShowAddPicker(false);
    setSelectedSeenMsgId(null);
    setDraftError('');
  }, [activeRoomId]);

  const filteredRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rooms.filter((room) => {
      if (filter === 'dm' && room.type !== 'dm') return false;
      if (filter === 'group' && room.type !== 'group') return false;
      if (!q) return true;
      const info = getRoomDisplayInfo(room, self.memberId, memberMap);
      return (
        info.title.toLowerCase().includes(q) ||
        info.subtitle.toLowerCase().includes(q) ||
        room.lastMessageText.toLowerCase().includes(q)
      );
    });
  }, [rooms, filter, search, self.memberId, memberMap]);

  const activeInfo = useMemo(
    () => (activeRoom ? getRoomDisplayInfo(activeRoom, self.memberId, memberMap) : null),
    [activeRoom, self.memberId, memberMap],
  );

  const activeParticipants = useMemo(() => {
    if (!activeRoom) return [];
    return activeRoom.participantIds.map((slotId) => {
      const m = memberMap[slotId];
      return {
        memberId: slotId,
        name: m?.name ?? slotId,
        avatar: m?.avatar ?? '',
        role: m?.role ?? 'employee',
        floor: m?.floor ?? 4,
        table: m?.table ?? 0,
        uid: m?.uid ?? '',
        updatedAtMs: m?.updatedAtMs ?? 0,
      };
    });
  }, [activeRoom, memberMap]);

  const seenMap = useMemo(() => {
    if (!activeRoom) return {};
    return getSeenByMessageMap(
      visibleMessages,
      activeRoom.readBy,
      self.memberId,
      memberMap,
      activeRoom.participantIds,
    );
  }, [activeRoom, visibleMessages, self.memberId, memberMap]);

  const candidateMembersToAdd = useMemo(() => {
    if (!activeRoom) return [];
    const current = new Set(activeRoom.participantIds);
    return allLoadedMembers.filter((m) => !current.has(m.memberId));
  }, [activeRoom, allLoadedMembers]);

  const submitMessage = async () => {
    const err = validateMessageText(draft);
    if (err) {
      setDraftError(err);
      return;
    }
    const textToSend = draft.trim();
    setDraft('');
    setDraftError('');
    try {
      await onSendMessage(textToSend);
      inputRef.current?.focus();
    } catch (e) {
      setDraft(textToSend);
      setDraftError(e instanceof Error ? e.message : 'Failed to send message.');
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage();
    }
  };

  return (
    <div className="mx-auto flex h-[calc(100dvh-46px)] max-w-[1128px] flex-col sm:h-[calc(100dvh-52px)] sm:px-6 sm:py-4">
      <div className="flex min-h-0 flex-1 overflow-hidden border-[#E0DFDC] bg-white sm:rounded-lg sm:border">
        {/* Left Pane: Conversation List */}
        <aside
          aria-label="Conversations"
          className={`flex w-full shrink-0 flex-col border-r border-[#E0DFDC] bg-white md:w-[320px] lg:w-[340px] ${
            activeRoom ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="border-b border-[#EBEBEB] px-3 py-2.5 sm:px-4 sm:py-3">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-[15px] font-semibold text-[#191919] sm:text-base">Messaging</h1>
              <div className="flex items-center gap-0.5 sm:gap-1">
                <button
                  type="button"
                  onClick={onOpenNewGroup}
                  aria-label="Create new group chat"
                  title="New Group"
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-[#0A66C2] transition-colors hover:bg-[#E8F3FF] whitespace-nowrap sm:min-h-[36px] sm:gap-1.5 sm:px-3"
                >
                  <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                  Group
                </button>
                <button
                  type="button"
                  onClick={onOpenMembersDirectory}
                  aria-label="Browse members to start chat"
                  title="Find Member"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#5E5E5E] transition-colors hover:bg-[#F4F2EE] hover:text-[#191919] sm:h-9 sm:w-9"
                >
                  <Users className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="relative mt-2 sm:mt-2.5">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#5E5E5E] sm:left-3 sm:h-4 sm:w-4"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search chats & groups"
                aria-label="Search conversations"
                className="min-h-[34px] w-full rounded bg-[#EDF3F8] pr-3 pl-8 text-[13px] text-[#191919] placeholder:text-[#5E5E5E] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[36px] sm:pl-9 sm:text-sm"
              />
            </div>

            {/* Interactive Filter Tabs */}
            <div className="mt-2 flex items-center gap-1.5 sm:mt-2.5" role="group" aria-label="Filter chats">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'dm', label: 'Direct' },
                  { id: 'group', label: 'Groups' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[28px] rounded-full px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap sm:min-h-[32px] sm:px-3 sm:text-xs ${
                    filter === tab.id
                      ? 'bg-[#057642] text-white'
                      : 'border border-[#E0DFDC] bg-white text-[#5E5E5E] hover:bg-[#F4F2EE] hover:text-[#191919]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto pb-16 md:pb-0 chat-scroll">
            {filteredRooms.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-sm font-medium text-[#191919]">No conversations found</p>
                <p className="mt-1 text-xs text-[#5E5E5E]">
                  Pick a teammate in Members or create a new team group.
                </p>
                <button
                  type="button"
                  onClick={onOpenNewGroup}
                  className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#0A66C2] px-4 text-xs font-semibold text-[#0A66C2] hover:bg-[#E8F3FF]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Group
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-[#EBEBEB]">
                {filteredRooms.map((room) => {
                  const info = getRoomDisplayInfo(room, self.memberId, memberMap);
                  const isActive = room.roomId === activeRoomId;
                  const unread = !isActive && isRoomUnread(room, self.memberId, nowMs);
                  const previewLive = isRoomPreviewActive(room, nowMs);
                  const groupAvatars =
                    room.type === 'group'
                      ? room.participantIds
                          .slice(0, 2)
                          .map((id) => ({
                            name: memberMap[id]?.name ?? id,
                            avatar: memberMap[id]?.avatar ?? '',
                          }))
                      : [];
                  const relTime = formatRelativeTime(room.lastMessageAtMs, nowMs);

                  return (
                    <li key={room.roomId}>
                      <button
                        type="button"
                        onClick={() => onSelectRoom(room.roomId)}
                        className={`flex min-h-[58px] w-full items-center gap-2.5 px-3 py-2 text-left transition-colors sm:min-h-[68px] sm:gap-3 sm:px-4 sm:py-2.5 ${
                          isActive
                            ? 'bg-[#EDF3F8]'
                            : unread
                              ? 'bg-[#F6FAFD] hover:bg-[#EDF3F8]'
                              : 'bg-white hover:bg-[#F4F2EE]'
                        }`}
                      >
                        {room.type === 'group' ? (
                          <GroupAvatar members={groupAvatars} />
                        ) : (
                          <Avatar src={info.primaryAvatar} name={info.title} size="md" className="h-9 w-9 sm:h-10 sm:w-10" />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <p
                              className={`truncate text-[13.5px] sm:text-sm ${
                                unread || isActive ? 'font-semibold text-[#191919]' : 'font-medium text-[#191919]'
                              }`}
                            >
                              {info.title}
                            </p>
                            {relTime && (
                              <span className="shrink-0 text-[10.5px] text-[#5E5E5E] tabular-nums sm:text-[11px]">
                                {relTime}
                              </span>
                            )}
                          </div>

                          <p className="mt-0.5 truncate text-[12px] text-[#5E5E5E]">
                            {previewLive && room.lastMessageText
                              ? room.type === 'group' && room.lastMessageSender
                                ? `${room.lastMessageSender.split(' ')[0]}: ${room.lastMessageText}`
                                : room.lastMessageText
                              : `${info.subtitle} · auto-cleared`}
                          </p>
                        </div>

                        {unread && (
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#0A66C2]"
                            aria-label="Unread messages"
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Right Pane: Active Message Thread */}
        <section
          aria-label="Active conversation"
          className={`min-w-0 flex-1 flex-col bg-white ${
            activeRoom ? 'flex' : 'hidden md:flex'
          }`}
        >
          {!activeRoom || !activeInfo ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#EDF3F8] text-[#0A66C2]">
                <Users className="h-7 w-7" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-semibold text-[#191919]">Select a conversation</h2>
              <p className="mt-1 max-w-sm text-sm text-[#5E5E5E]">
                Choose a teammate or group chat on the left. All messages auto-delete after 10 minutes.
              </p>
              <button
                type="button"
                onClick={onOpenNewGroup}
                className="mt-5 inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#0A66C2] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#004182]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Start a Group
              </button>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="flex min-h-[50px] shrink-0 items-center gap-2 border-b border-[#E0DFDC] px-2 py-1.5 sm:min-h-[58px] sm:gap-3 sm:px-4 sm:py-2">
                <button
                  type="button"
                  onClick={() => onSelectRoom(null)}
                  aria-label="Back to conversations"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#5E5E5E] hover:bg-[#F4F2EE] md:hidden"
                >
                  <ArrowLeft className="h-4.5 w-4.5" aria-hidden="true" />
                </button>

                {activeRoom.type === 'group' ? (
                  <GroupAvatar
                    members={activeParticipants.slice(0, 2).map((p) => ({
                      name: p.name,
                      avatar: p.avatar,
                    }))}
                  />
                ) : (
                  <Avatar src={activeInfo.primaryAvatar} name={activeInfo.title} size="md" className="h-8 w-8 sm:h-10 sm:w-10" />
                )}

                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[13.5px] font-semibold leading-tight text-[#191919] sm:text-[15px]">
                    {activeInfo.title}
                  </h2>
                  <p className="flex items-center gap-1 truncate text-[11px] text-[#5E5E5E] sm:gap-1.5 sm:text-xs">
                    <span>{activeInfo.subtitle}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-0.5 tabular-nums sm:gap-1">
                      <Clock className="h-2.5 w-2.5 sm:h-3 sm:w-3" aria-hidden="true" />
                      10m auto-delete
                    </span>
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                  {visibleMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void onClearRoom()}
                      aria-label="Clear messages now"
                      title="Clear messages now"
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[#5E5E5E] transition-colors hover:bg-[#FDF3F2] hover:text-[#B24020] sm:h-9 sm:w-9"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowInfo((v) => !v)}
                    aria-label="Conversation details and seen receipts"
                    aria-expanded={showInfo}
                    className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors sm:h-9 sm:w-9 ${
                      showInfo
                        ? 'bg-[#E8F3FF] text-[#0A66C2]'
                        : 'text-[#5E5E5E] hover:bg-[#F4F2EE] hover:text-[#191919]'
                    }`}
                  >
                    <Info className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Message Stream + Optional Info Drawer */}
              <div className="flex min-h-0 flex-1 overflow-hidden">
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex-1 overflow-y-auto bg-[#FAFAF8] px-2.5 py-3 sm:px-5 sm:py-4 chat-scroll">
                    {visibleMessages.length === 0 ? (
                      <div className="flex h-full flex-col items-center justify-center py-10 text-center">
                        <Clock className="mb-2 h-6 w-6 text-[#8C8C8C] sm:h-7 sm:w-7" aria-hidden="true" />
                        <p className="text-[13px] font-medium text-[#191919] sm:text-sm">No active messages</p>
                        <p className="mt-1 max-w-xs text-[11px] text-[#5E5E5E] sm:text-xs">
                          Messages sent here automatically disappear 10 minutes after sending to keep storage minimal.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2 sm:space-y-2.5">
                        {visibleMessages.map((msg, idx) => {
                          const isMine = msg.senderSlot === self.memberId;
                          const prev = visibleMessages[idx - 1];
                          const groupedWithPrev =
                            prev && prev.senderSlot === msg.senderSlot && msg.ts - prev.ts < 120_000;
                          const senderInfo = memberMap[msg.senderSlot];
                          const seenByHere = seenMap[msg.id] ?? [];
                          const remainingMs = msg.ts + MESSAGE_TTL_MS - nowMs;
                          const expiringSoon = remainingMs < 120_000;
                          const isSeenExpanded = selectedSeenMsgId === msg.id;

                          return (
                            <div
                              key={msg.id}
                              className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                            >
                              <div
                                className={`flex max-w-[84%] items-end gap-1.5 sm:max-w-[74%] sm:gap-2 ${
                                  isMine ? 'flex-row-reverse' : 'flex-row'
                                }`}
                              >
                                {!isMine && activeRoom.type === 'group' && (
                                  <div className="w-6 shrink-0 sm:w-7">
                                    {!groupedWithPrev && (
                                      <Avatar
                                        src={senderInfo?.avatar}
                                        name={msg.senderName}
                                        size="sm"
                                        className="h-6 w-6 sm:h-7 sm:w-7"
                                      />
                                    )}
                                  </div>
                                )}

                                <div className="min-w-0">
                                  {!groupedWithPrev && (
                                    <div
                                      className={`mb-0.5 flex flex-wrap items-center gap-x-1 gap-y-0 text-[10px] text-[#5E5E5E] sm:mb-1 sm:gap-1.5 sm:text-[11px] ${
                                        isMine ? 'justify-end' : 'justify-start'
                                      }`}
                                    >
                                      {!isMine && (
                                        <span className="font-semibold text-[#191919]">
                                          {msg.senderName}
                                        </span>
                                      )}
                                      {!isMine && senderInfo && (
                                        <span className="tabular-nums">
                                          {formatMemberLocation(senderInfo.role, senderInfo.table)}
                                        </span>
                                      )}
                                      <span className="tabular-nums">
                                        {formatMessageClock(msg.ts)}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span
                                        className={`tabular-nums ${
                                          expiringSoon ? 'font-medium text-[#B24020]' : ''
                                        }`}
                                      >
                                        {formatRemainingTime(msg.ts, nowMs)}
                                      </span>
                                    </div>
                                  )}

                                  <div
                                    className={`rounded-2xl px-3 py-1.5 text-[13px] leading-[1.42] break-words whitespace-pre-wrap sm:px-3.5 sm:py-2 sm:text-[14px] sm:leading-relaxed ${
                                      isMine
                                        ? 'rounded-br-sm bg-[#0A66C2] text-white'
                                        : 'rounded-bl-sm border border-[#E0DFDC] bg-white text-[#191919]'
                                    }`}
                                  >
                                    {msg.text}
                                  </div>
                                </div>
                              </div>

                              {/* Seen Receipts with Member Avatar Images */}
                              {seenByHere.length > 0 && (
                                <div
                                  className={`mt-0.5 flex flex-col sm:mt-1 ${
                                    isMine
                                      ? 'items-end'
                                      : activeRoom.type === 'group'
                                        ? 'ml-7.5 items-start sm:ml-9'
                                        : 'items-start'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedSeenMsgId((prevId) =>
                                        prevId === msg.id ? null : msg.id,
                                      )
                                    }
                                    aria-label={`Seen by ${seenByHere.map((s) => s.name).join(', ')}`}
                                    className="flex items-center gap-1 rounded px-1 py-0.5 text-[10px] text-[#5E5E5E] transition-colors hover:bg-[#EBEBEB] sm:gap-1.5 sm:text-[11px]"
                                  >
                                    <span>Seen</span>
                                    <span className="flex -space-x-1.5">
                                      {seenByHere.slice(0, 6).map((person) => (
                                        <Avatar
                                          key={person.memberId}
                                          src={person.avatar}
                                          name={person.name}
                                          size="xs"
                                          alt={`Seen by ${person.name}`}
                                          className="h-4 w-4 border border-white ring-1 ring-white sm:h-4.5 sm:w-4.5"
                                        />
                                      ))}
                                      {seenByHere.length > 6 && (
                                        <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-white bg-[#E0DFDC] text-[8.5px] font-semibold text-[#191919] tabular-nums sm:h-4.5 sm:w-4.5 sm:text-[9px]">
                                          +{seenByHere.length - 6}
                                        </span>
                                      )}
                                    </span>
                                  </button>

                                  {isSeenExpanded && (
                                    <div className="mt-1 rounded-md border border-[#E0DFDC] bg-white px-2.5 py-1.5 shadow-sm">
                                      <p className="mb-1 text-[10.5px] font-semibold text-[#191919]">
                                        Seen by
                                      </p>
                                      <ul className="space-y-1">
                                        {seenByHere.map((person) => (
                                          <li
                                            key={person.memberId}
                                            className="flex items-center gap-1.5 text-[11px] text-[#5E5E5E] sm:text-xs"
                                          >
                                            <Avatar
                                              src={person.avatar}
                                              name={person.name}
                                              size="xs"
                                              className="h-4 w-4"
                                            />
                                            <span className="font-medium text-[#191919]">
                                              {person.name}
                                            </span>
                                            <span className="tabular-nums">
                                              {formatMemberLocation(person.role, person.table)}
                                            </span>
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                        <div ref={endRef} />
                      </div>
                    )}
                  </div>

                  {/* Error Banner */}
                  {(draftError || chatError) && (
                    <div
                      role="alert"
                      className="border-t border-[#E5B8B4] bg-[#FDF3F2] px-3 py-1.5 text-[11px] text-[#B24020] sm:px-4 sm:py-2 sm:text-xs"
                    >
                      {draftError || chatError}
                    </div>
                  )}

                  {/* LinkedIn-style Composer */}
                  <form
                    onSubmit={handleFormSubmit}
                    className="shrink-0 border-t border-[#E0DFDC] bg-white px-2.5 py-1.5 pb-safe sm:px-4 sm:py-2.5"
                  >
                    <div className="flex items-end gap-2">
                      <label htmlFor="chat-message-input" className="sr-only">
                        Write a message
                      </label>
                      <textarea
                        id="chat-message-input"
                        ref={inputRef}
                        rows={1}
                        value={draft}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          if (draftError) setDraftError('');
                        }}
                        onKeyDown={handleKeyDown}
                        maxLength={MESSAGE_MAX_LENGTH}
                        placeholder="Write a message…"
                        className="max-h-24 min-h-[36px] flex-1 resize-none rounded-2xl border border-[#E0DFDC] bg-[#F4F2EE] px-3.5 py-2 text-[13.5px] leading-snug text-[#191919] placeholder:text-[#5E5E5E] focus:border-[#0A66C2] focus:bg-white focus:outline-none sm:max-h-28 sm:min-h-[40px] sm:px-4 sm:text-[14px]"
                      />
                      <button
                        type="submit"
                        disabled={sending || !draft.trim()}
                        aria-label="Send message"
                        className="flex h-[36px] w-[36px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0A66C2] text-sm font-semibold text-white transition-colors hover:bg-[#004182] disabled:bg-[#B8CBE0] sm:h-[40px] sm:w-auto sm:px-4"
                      >
                        <Send className="h-4 w-4" aria-hidden="true" />
                        <span className="hidden sm:inline">Send</span>
                      </button>
                    </div>
                    {draft.length > 850 && (
                      <p className="mt-1 text-right text-[11px] text-[#5E5E5E] tabular-nums">
                        {draft.length}/{MESSAGE_MAX_LENGTH}
                      </p>
                    )}
                  </form>
                </div>

                {/* Toggleable Right Info / Members & Seen Panel */}
                {showInfo && (
                  <aside
                    aria-label="Room members and details"
                    className="absolute inset-0 z-20 flex flex-col border-l border-[#E0DFDC] bg-white sm:static sm:w-[260px] sm:shrink-0"
                  >
                    <div className="flex items-center justify-between border-b border-[#E0DFDC] px-4 py-3">
                      <h3 className="text-sm font-semibold text-[#191919]">
                        {activeRoom.type === 'group' ? 'Group Details' : 'Chat Details'}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowInfo(false)}
                        aria-label="Close details panel"
                        className="flex h-8 w-8 items-center justify-center rounded-full text-[#5E5E5E] hover:bg-[#F4F2EE]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-4 chat-scroll">
                      <p className="text-xs leading-relaxed text-[#5E5E5E]">
                        Messages automatically delete after <strong className="text-[#191919]">10 minutes</strong> and are stored in a single rolling stream to protect your Spark plan limits.
                      </p>

                      <div className="mt-4 flex items-center justify-between">
                        <h4 className="text-xs font-semibold text-[#191919] tabular-nums">
                          Members ({activeParticipants.length})
                        </h4>
                        {activeRoom.type === 'group' &&
                          activeRoom.createdByUid === self.uid &&
                          candidateMembersToAdd.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setShowAddPicker((v) => !v)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A66C2] hover:underline"
                            >
                              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                              Add
                            </button>
                          )}
                      </div>

                      {showAddPicker && (
                        <div className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded border border-[#E0DFDC] bg-[#FAFAF8] p-2 chat-scroll">
                          {candidateMembersToAdd.map((m) => (
                            <button
                              key={m.memberId}
                              type="button"
                              onClick={() => {
                                void onAddMemberToGroup(activeRoom, m);
                                setShowAddPicker(false);
                              }}
                              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[#E8F3FF]"
                            >
                              <Avatar src={m.avatar} name={m.name} size="sm" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-[#191919]">{m.name}</p>
                                <p className="text-[11px] text-[#5E5E5E] tabular-nums">
                                  {formatMemberLocation(m.role, m.table)}
                                </p>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}

                      <ul className="mt-2 divide-y divide-[#EBEBEB]">
                        {activeParticipants.map((p) => {
                          const lastSeen = activeRoom.readBy[p.memberId];
                          const seenTime =
                            lastSeen && nowMs - lastSeen < MESSAGE_TTL_MS
                              ? formatMessageClock(lastSeen)
                              : '';
                          return (
                            <li key={p.memberId} className="flex items-center gap-2.5 py-2.5">
                              <Avatar src={p.avatar} name={p.name} size="md" className="h-9 w-9" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-semibold text-[#191919]">
                                  {p.name}
                                  {p.memberId === self.memberId ? ' (You)' : ''}
                                </p>
                                <p className="text-[11px] text-[#5E5E5E] tabular-nums">
                                  {formatMemberLocation(p.role, p.table)}
                                  {seenTime ? ` · seen ${seenTime}` : ''}
                                </p>
                              </div>
                            </li>
                          );
                        })}
                      </ul>

                      {activeRoom.type === 'group' && activeRoom.createdByUid === self.uid && (
                        <button
                          type="button"
                          onClick={() => void onDeleteGroup(activeRoom.roomId)}
                          className="mt-5 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-full border border-[#E5B8B4] text-xs font-semibold text-[#B24020] transition-colors hover:bg-[#FDF3F2]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Delete Group
                        </button>
                      )}
                    </div>
                  </aside>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
