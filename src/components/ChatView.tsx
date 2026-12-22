import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  CheckCheck,
  Eraser,
  File as FileIcon,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Paperclip,
  Search,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { ChatAttachment, ChatMessage, ChatRoom, PadminiUser, RoomFilter } from '../types';
import {
  ALLOWED_ATTACHMENT_MIMES,
  FILE_UPLOAD_MAX_BYTES,
  MESSAGE_MAX_LENGTH,
  classifyAttachmentKind,
  formatChatListTime,
  formatFileSize,
  formatMessageClock,
  formatPhone,
  getRoomDisplayInfo,
  getSeenByMessageMap,
  isMessageReadByAll,
  isRoomUnread,
  validateMessageText,
} from '../utils/chatLogic';
import { Avatar, GroupAvatar } from './Avatar';
import { ChatAttachmentBubble, ImageLightbox } from './ChatAttachmentView';
import { ChatInfoView } from './ChatInfoView';

interface ChatViewProps {
  self: PadminiUser;
  users: PadminiUser[];
  onlineUserIds: string[];
  rooms: ChatRoom[];
  messagesByRoom: Record<string, ChatMessage[]>;
  activeRoomId: string | null;
  onSelectRoom: (roomId: string | null) => void;
  onOpenDm: (otherUserId: string) => Promise<void>;
  onOpenNewGroup: () => void;
  onSendMessage: (roomId: string, text: string) => Promise<void>;
  onUploadAttachment: (
    roomId: string,
    payload: { name: string; mimeType: string; dataBase64: string; caption?: string },
  ) => Promise<void>;
  onMarkRead: (roomId: string, seenAtMs: number) => void;
  onClearRoom: (roomId: string) => Promise<void>;
  onAddGroupMember: (roomId: string, userId: string) => Promise<void>;
  onDeleteGroup: (roomId: string) => Promise<void>;
}

const SENDER_NAME_COLORS = [
  'text-[#008069]',
  'text-[#1D4ED8]',
  'text-[#7C3AED]',
  'text-[#BE185D]',
  'text-[#B45309]',
];

function getSenderColor(senderId: string): string {
  let hash = 0;
  for (let i = 0; i < senderId.length; i += 1) {
    hash = (hash * 31 + senderId.charCodeAt(i)) % 997;
  }
  return SENDER_NAME_COLORS[hash % SENDER_NAME_COLORS.length];
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Invalid file data.'));
      }
    };
    reader.readAsDataURL(file);
  });
}

function inferMimeType(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'pdf': return 'application/pdf';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'png': return 'image/png';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'txt': return 'text/plain';
    case 'csv': return 'text/csv';
    case 'doc': return 'application/msword';
    case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xls': return 'application/vnd.ms-excel';
    case 'xlsx': return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'ppt': return 'application/vnd.ms-powerpoint';
    case 'pptx': return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'zip': return 'application/zip';
    default: return '';
  }
}

export function ChatView({
  self,
  users,
  onlineUserIds,
  rooms,
  messagesByRoom,
  activeRoomId,
  onSelectRoom,
  onOpenDm,
  onOpenNewGroup,
  onSendMessage,
  onUploadAttachment,
  onMarkRead,
  onClearRoom,
  onAddGroupMember,
  onDeleteGroup,
}: ChatViewProps) {
  const [filter, setFilter] = useState<RoomFilter>('all');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'clear' | 'delete' | null>(null);
  const [infoOpenRoomId, setInfoOpenRoomId] = useState<string | null>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [pendingFile, setPendingFile] = useState<{
    name: string;
    mimeType: string;
    sizeBytes: number;
    kind: 'image' | 'pdf' | 'file';
    dataBase64: string;
  } | null>(null);
  const [lightboxItem, setLightboxItem] = useState<{
    attachment: ChatAttachment;
    blobUrl: string;
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastMarkedRef = useRef<string>('');
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const onlineSet = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);

  const userMap = useMemo(() => {
    const map: Record<string, PadminiUser> = { [self.id]: self };
    for (const u of users) map[u.id] = u;
    return map;
  }, [self, users]);

  const sortedRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...rooms]
      .filter((r) => {
        if (filter === 'dm' && r.type !== 'dm') return false;
        if (filter === 'group' && r.type !== 'group') return false;
        if (!q) return true;
        const info = getRoomDisplayInfo(r, self.id, userMap);
        return (
          info.title.toLowerCase().includes(q) ||
          r.lastMessageText.toLowerCase().includes(q) ||
          info.subtitle.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.lastMessageAtMs || b.updatedAtMs) - (a.lastMessageAtMs || a.updatedAtMs));
  }, [rooms, filter, search, self.id, userMap]);

  const otherUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return users
      .filter((u) => u.id !== self.id)
      .filter((u) => {
        if (!q) return true;
        return u.name.toLowerCase().includes(q) || (digits.length >= 2 && u.phone.includes(digits));
      })
      .sort((a, b) => {
        const aOn = onlineSet.has(a.id) ? 1 : 0;
        const bOn = onlineSet.has(b.id) ? 1 : 0;
        if (aOn !== bOn) return bOn - aOn;
        return a.name.localeCompare(b.name);
      });
  }, [users, self.id, search, onlineSet]);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.roomId === activeRoomId) ?? null,
    [rooms, activeRoomId],
  );

  const activeMessages = useMemo(
    () => (activeRoom ? messagesByRoom[activeRoom.roomId] ?? [] : []),
    [activeRoom, messagesByRoom],
  );

  const activeInfo = useMemo(
    () => (activeRoom ? getRoomDisplayInfo(activeRoom, self.id, userMap) : null),
    [activeRoom, self.id, userMap],
  );

  const seenByMsg = useMemo(() => {
    if (!activeRoom) return {};
    return getSeenByMessageMap(
      activeMessages,
      activeRoom.readBy,
      self.id,
      userMap,
      activeRoom.participantIds,
    );
  }, [activeRoom, activeMessages, self.id, userMap]);

  useEffect(() => {
    setInfoOpenRoomId(null);
    setAttachMenuOpen(false);
    setPendingFile(null);
    setErrorMsg('');
  }, [activeRoomId]);

  useEffect(() => {
    if (!activeRoom || infoOpenRoomId === activeRoom.roomId) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeRoom, activeMessages.length, infoOpenRoomId]);

  useEffect(() => {
    if (!activeRoom || activeMessages.length === 0) return;
    const latest = activeMessages[activeMessages.length - 1];
    const myRead = activeRoom.readBy[self.id] ?? 0;
    const key = `${activeRoom.roomId}:${latest.ts}`;
    if (latest.ts > myRead && lastMarkedRef.current !== key) {
      lastMarkedRef.current = key;
      onMarkRead(activeRoom.roomId, latest.ts);
    }
  }, [activeRoom, activeMessages, self.id, onMarkRead]);

  const nonMemberUsers = useMemo(() => {
    if (!activeRoom || activeRoom.type !== 'group') return [];
    const members = new Set(activeRoom.participantIds);
    return users.filter((u) => !members.has(u.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [activeRoom, users]);

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setAttachMenuOpen(false);
    if (!file) return;

    const mimeType = inferMimeType(file);
    if (!mimeType || !ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
      setErrorMsg('Allowed files: Photo (JPG/PNG/WebP/GIF), PDF, Word, Excel, PowerPoint, TXT, CSV, ZIP.');
      return;
    }
    if (file.size === 0 || file.size > FILE_UPLOAD_MAX_BYTES) {
      setErrorMsg('File size must be under 10 MB.');
      return;
    }

    try {
      const dataBase64 = await readFileAsBase64(file);
      setPendingFile({
        name: file.name,
        mimeType,
        sizeBytes: file.size,
        kind: classifyAttachmentKind(mimeType, file.name),
        dataBase64,
      });
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not read selected file.');
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeRoom || sending) return;

    if (pendingFile) {
      const fileToSend = pendingFile;
      const caption = draft.trim();
      setSending(true);
      setErrorMsg('');
      try {
        await onUploadAttachment(activeRoom.roomId, {
          name: fileToSend.name,
          mimeType: fileToSend.mimeType,
          dataBase64: fileToSend.dataBase64,
          caption,
        });
        setPendingFile(null);
        setDraft('');
      } catch (uploadErr) {
        setErrorMsg(uploadErr instanceof Error ? uploadErr.message : 'Failed to upload file.');
      } finally {
        setSending(false);
      }
      return;
    }

    const err = validateMessageText(draft);
    if (err) {
      setErrorMsg(err);
      return;
    }
    const textToSend = draft.trim();
    setDraft('');
    setErrorMsg('');
    setSending(true);
    try {
      await onSendMessage(activeRoom.roomId, textToSend);
    } catch (sendErr) {
      setDraft(textToSend);
      setErrorMsg(sendErr instanceof Error ? sendErr.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!activeRoom || !confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);
    if (action === 'clear') {
      await onClearRoom(activeRoom.roomId);
    } else if (action === 'delete') {
      await onDeleteGroup(activeRoom.roomId);
    }
  };

  const isShowingInfo = Boolean(activeRoom && infoOpenRoomId === activeRoom.roomId);

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden bg-white">
      {/* Hidden File Inputs */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={(e) => void handleFileSelected(e)}
        className="hidden"
      />
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={(e) => void handleFileSelected(e)}
        className="hidden"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,image/*"
        onChange={(e) => void handleFileSelected(e)}
        className="hidden"
      />

      {/* Left Sidebar: Chats & All Joined Users */}
      <aside
        className={`${
          activeRoom ? 'hidden md:flex' : 'flex'
        } h-full w-full flex-col border-r border-[#E9EDEF] bg-white md:w-[360px] md:shrink-0`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#E9EDEF] px-3.5 py-2.5">
          <h2 className="text-[18px] font-semibold text-[#111B21]">Chats</h2>
          <button
            type="button"
            onClick={onOpenNewGroup}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#E7F8EE] px-3 text-[12px] font-semibold text-[#008069] transition-colors hover:bg-[#D5F2E1]"
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            New Group
          </button>
        </div>

        <div className="space-y-2 border-b border-[#E9EDEF] px-3 py-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667781]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats or contacts"
              className="h-9 w-full rounded-lg bg-[#F0F2F5] pl-9 pr-3 text-[16px] text-[#111B21] placeholder:text-[#667781] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#008069] sm:text-[13px]"
            />
          </div>
          <div className="flex items-center gap-1.5">
            {([
              { id: 'all', label: 'All' },
              { id: 'dm', label: 'Direct' },
              { id: 'group', label: 'Groups' },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                  filter === item.id
                    ? 'bg-[#D9FDD3] text-[#005C4B]'
                    : 'bg-[#F0F2F5] text-[#54656F] hover:bg-[#E9EDEF]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="wa-scroll flex-1 overflow-y-auto overscroll-contain">
          {sortedRooms.map((room) => {
            const info = getRoomDisplayInfo(room, self.id, userMap);
            const selected = room.roomId === activeRoomId;
            const unread = isRoomUnread(room, self.id);
            const isOtherOnline = info.otherUser ? onlineSet.has(info.otherUser.id) : false;
            const memberAvatars =
              room.type === 'group'
                ? room.participantIds
                    .slice(0, 2)
                    .map((id) => userMap[id])
                    .filter(Boolean)
                    .map((u) => ({ name: u.name, avatar: u.avatar }))
                : [];

            return (
              <button
                key={room.roomId}
                type="button"
                onClick={() => onSelectRoom(room.roomId)}
                className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors ${
                  selected ? 'bg-[#F0F2F5]' : 'hover:bg-[#F5F6F6]'
                }`}
              >
                <div className="relative shrink-0">
                  {room.type === 'group' ? (
                    <GroupAvatar members={memberAvatars} size="md" />
                  ) : (
                    <Avatar src={info.primaryAvatar} name={info.title} size="lg" />
                  )}
                  {isOtherOnline && (
                    <span
                      aria-label="Online"
                      className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-white bg-[#00A884]"
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1 border-b border-[#F0F2F5] pb-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[15px] font-semibold text-[#111B21]">
                      {info.title}
                    </p>
                    <span
                      className={`shrink-0 text-[11px] tabular-nums ${
                        unread ? 'font-semibold text-[#00A884]' : 'text-[#667781]'
                      }`}
                    >
                      {formatChatListTime(room.lastMessageAtMs || room.updatedAtMs)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <p
                      className={`truncate text-[13px] ${
                        unread ? 'font-medium text-[#111B21]' : 'text-[#667781]'
                      }`}
                    >
                      {room.lastMessageText
                        ? room.type === 'group' && room.lastMessageSender
                          ? `${room.lastMessageSender.split(' ')[0]}: ${room.lastMessageText}`
                          : room.lastMessageText
                        : info.subtitle || 'Tap to start chatting'}
                    </p>
                    {unread && (
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#00A884]" />
                    )}
                  </div>
                </div>
              </button>
            );
          })}

          {filter !== 'group' && otherUsers.length > 0 && (
            <div className="border-t border-[#E9EDEF]">
              <p className="bg-[#F7F9F8] px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#008069]">
                Contacts ({otherUsers.length})
              </p>
              {otherUsers.map((user) => {
                const isOnline = onlineSet.has(user.id);
                return (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => void onOpenDm(user.id)}
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#F5F6F6]"
                  >
                    <div className="relative shrink-0">
                      <Avatar src={user.avatar} name={user.name} size="md" />
                      {isOnline && (
                        <span
                          aria-label="Online"
                          className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#00A884]"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 border-b border-[#F0F2F5] pb-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-[14px] font-medium text-[#111B21]">{user.name}</p>
                        {isOnline && (
                          <span className="shrink-0 text-[11px] font-medium text-[#008069]">Online</span>
                        )}
                      </div>
                      <p className="truncate text-[12px] text-[#667781]">
                        {user.about || formatPhone(user.phone)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {sortedRooms.length === 0 && otherUsers.length === 0 && (
            <div className="px-6 py-12 text-center">
              <MessageCircle className="mx-auto h-9 w-9 text-[#8696A0]" aria-hidden="true" />
              <p className="mt-2 text-[14px] font-medium text-[#111B21]">No chats yet</p>
              <p className="mt-1 text-[12px] text-[#667781]">
                New users who join Padmini Chat will appear right here.
              </p>
            </div>
          )}
        </div>
      </aside>

      {/* Right Stage: Thread OR Contact/Group Info Page */}
      <section className={`${activeRoom ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col overflow-hidden`}>
        {activeRoom && activeInfo ? (
          isShowingInfo ? (
            <ChatInfoView
              room={activeRoom}
              self={self}
              userMap={userMap}
              onlineUserIds={onlineUserIds}
              messages={activeMessages}
              onBack={() => setInfoOpenRoomId(null)}
              onMessageUser={async (uid) => {
                setInfoOpenRoomId(null);
                await onOpenDm(uid);
              }}
              onOpenAddMember={() => setAddMemberOpen(true)}
              onClearRoom={() => setConfirmAction('clear')}
              onDeleteGroup={() => setConfirmAction('delete')}
              onPreviewImage={(attachment, blobUrl) => setLightboxItem({ attachment, blobUrl })}
            />
          ) : (
            <>
              {/* Solid NO-BLUR Thread Header (safe-area aware for iPhone 16 / iOS 27.1) */}
              <header
                className="flex shrink-0 items-center justify-between gap-2 bg-[#008069] px-2 pb-2.5 text-white md:border-b md:border-[#E9EDEF] md:bg-[#F0F2F5] md:px-4 md:py-2 md:text-[#111B21]"
                style={{ paddingTop: 'calc(env(safe-area-inset-top) + 10px)' }}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectRoom(null)}
                    aria-label="Back to chats"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/15 md:hidden"
                  >
                    <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                  </button>

                  {/* Clickable Contact / Group Header -> opens Info Page */}
                  <button
                    type="button"
                    onClick={() => setInfoOpenRoomId(activeRoom.roomId)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-0.5 pr-2 text-left transition-colors hover:bg-white/10 md:hover:bg-[#E2E6EA]"
                    aria-label={`Open info for ${activeInfo.title}`}
                  >
                    {activeRoom.type === 'group' ? (
                      <GroupAvatar
                        members={activeRoom.participantIds
                          .slice(0, 2)
                          .map((id) => userMap[id])
                          .filter(Boolean)
                          .map((u) => ({ name: u.name, avatar: u.avatar }))}
                        size="sm"
                      />
                    ) : (
                      <Avatar src={activeInfo.primaryAvatar} name={activeInfo.title} size="md" />
                    )}
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-[15px] font-semibold leading-tight">
                        {activeInfo.title}
                      </h3>
                      <p className="truncate text-[12px] leading-tight text-white/80 md:text-[#667781]">
                        {activeRoom.type === 'group'
                          ? `${activeRoom.participantIds.length} members · Tap for info`
                          : activeInfo.otherUser && onlineSet.has(activeInfo.otherUser.id)
                            ? 'online · Tap for info'
                            : 'Tap for contact info'}
                      </p>
                    </div>
                  </button>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  {activeRoom.type === 'group' && nonMemberUsers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAddMemberOpen(true)}
                      title="Add member"
                      aria-label="Add member to group"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-white hover:bg-white/15 md:text-[#54656F] md:hover:bg-[#E2E6EA]"
                    >
                      <UserPlus className="h-4.5 w-4.5" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmAction('clear')}
                    title="Clear messages"
                    aria-label="Clear chat messages"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-white hover:bg-white/15 md:text-[#54656F] md:hover:bg-[#E2E6EA]"
                  >
                    <Eraser className="h-4.5 w-4.5" aria-hidden="true" />
                  </button>
                  {activeRoom.type === 'group' && activeRoom.createdById === self.id && (
                    <button
                      type="button"
                      onClick={() => setConfirmAction('delete')}
                      title="Delete group"
                      aria-label="Delete group"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-white hover:bg-white/15 md:text-[#54656F] md:hover:bg-[#E2E6EA]"
                    >
                      <Trash2 className="h-4.5 w-4.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </header>

              {/* Message Canvas (only this scrolls — never outer page!) */}
              <div className="wa-wallpaper wa-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-6 sm:py-4">
                {activeMessages.length === 0 ? (
                  <div className="mx-auto my-8 max-w-xs rounded-lg bg-[#FFF5C4] px-4 py-2.5 text-center text-[12px] text-[#54656F] shadow-sm">
                    Send a message, photo, PDF, or file to start chatting!
                  </div>
                ) : (
                  <div className="mx-auto flex max-w-3xl flex-col gap-1.5">
                    {activeMessages.map((msg, idx) => {
                      const isMine = msg.senderId === self.id;
                      const prev = activeMessages[idx - 1];
                      const showSender =
                        !isMine &&
                        activeRoom.type === 'group' &&
                        (!prev || prev.senderId !== msg.senderId);
                      const readByAll = isMine ? isMessageReadByAll(msg, activeRoom, self.id) : false;
                      const seenList = seenByMsg[msg.id] ?? [];

                      return (
                        <div key={msg.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                          <div
                            className={`relative max-w-[84%] rounded-lg px-2.5 py-1.5 text-[15px] leading-relaxed text-[#111B21] sm:max-w-[68%] sm:text-[14px] ${
                              isMine
                                ? 'wa-bubble-out-shadow rounded-tr-none bg-[#D9FDD3]'
                                : 'wa-bubble-in-shadow rounded-tl-none bg-white'
                            }`}
                          >
                            {showSender && (
                              <p className={`mb-0.5 text-[12px] font-semibold ${getSenderColor(msg.senderId)}`}>
                                {userMap[msg.senderId]?.name ?? msg.senderName}
                              </p>
                            )}

                            {msg.attachment && (
                              <ChatAttachmentBubble
                                attachment={msg.attachment}
                                isMine={isMine}
                                onPreviewImage={(attachment, blobUrl) =>
                                  setLightboxItem({ attachment, blobUrl })
                                }
                              />
                            )}

                            <div className="flex flex-wrap items-end gap-x-2">
                              {msg.text && (
                                <span className="whitespace-pre-wrap break-words">{msg.text}</span>
                              )}
                              <span className="ml-auto inline-flex items-center gap-0.5 self-end text-[10px] text-[#667781] tabular-nums whitespace-nowrap">
                                {formatMessageClock(msg.ts)}
                                {isMine && (
                                  <CheckCheck
                                    className={`h-3.5 w-3.5 ${
                                      readByAll ? 'text-[#53BDEB]' : 'text-[#8696A0]'
                                    }`}
                                    aria-label={readByAll ? 'Read' : 'Delivered'}
                                  />
                                )}
                              </span>
                            </div>
                          </div>

                          {activeRoom.type === 'group' && seenList.length > 0 && (
                            <div
                              className={`mt-1 flex items-center gap-1 px-1 ${
                                isMine ? 'justify-end' : 'justify-start'
                              }`}
                              title={`Seen by ${seenList.map((s) => s.name).join(', ')}`}
                            >
                              <div className="flex -space-x-1">
                                {seenList.slice(0, 6).map((s) => (
                                  <Avatar
                                    key={s.userId}
                                    src={s.avatar}
                                    name={s.name}
                                    size="xs"
                                    className="ring-1 ring-white"
                                  />
                                ))}
                              </div>
                              {seenList.length > 6 && (
                                <span className="text-[10px] font-medium text-[#667781]">
                                  +{seenList.length - 6}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div ref={messagesEndRef} />
                  </div>
                )}
              </div>

              {/* Pending Attachment Preview Bar */}
              {pendingFile && (
                <div className="flex shrink-0 items-center gap-3 border-t border-[#D9E7E2] bg-[#F2FBF6] px-3 py-2">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#008069] text-white overflow-hidden">
                    {pendingFile.kind === 'image' ? (
                      <img src={pendingFile.dataBase64} alt={pendingFile.name} className="h-full w-full object-cover" />
                    ) : pendingFile.kind === 'pdf' ? (
                      <FileText className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <FileIcon className="h-5 w-5" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-[#111B21]">{pendingFile.name}</p>
                    <p className="text-[11px] text-[#54656F] tabular-nums">
                      {formatFileSize(pendingFile.sizeBytes)} · Add caption or tap send
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingFile(null)}
                    aria-label="Remove attachment"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#54656F] hover:bg-black/10"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}

              {errorMsg && (
                <div className="shrink-0 border-t border-[#F2C7C3] bg-[#FDF3F2] px-4 py-1.5 text-[12px] text-[#B24020]" role="alert">
                  {errorMsg}
                </div>
              )}

              {/* Solid Composer Bar with Safe-Area Bottom & Attachment Picker */}
              <div
                className="relative shrink-0 border-t border-[#E9EDEF] bg-[#F0F2F5] px-2 pt-2 sm:px-4"
                style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 8px)' }}
              >
                {attachMenuOpen && (
                  <div className="absolute bottom-full left-3 mb-2 w-48 overflow-hidden rounded-xl border border-[#E9EDEF] bg-white shadow-xl">
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left text-[14px] font-medium text-[#111B21] hover:bg-[#F5F6F6]"
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#7C3AED] text-white">
                        <ImageIcon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      Photo
                    </button>
                    <button
                      type="button"
                      onClick={() => pdfInputRef.current?.click()}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left text-[14px] font-medium text-[#111B21] hover:bg-[#F5F6F6]"
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#D93025] text-white">
                        <FileText className="h-4 w-4" aria-hidden="true" />
                      </span>
                      PDF Document
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left text-[14px] font-medium text-[#111B21] hover:bg-[#F5F6F6]"
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#008069] text-white">
                        <FileIcon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      Any File
                    </button>
                  </div>
                )}

                <form onSubmit={handleSend} className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => setAttachMenuOpen((v) => !v)}
                    aria-label="Attach photo, PDF, or file"
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
                      attachMenuOpen
                        ? 'bg-[#D9FDD3] text-[#005C4B]'
                        : 'text-[#54656F] hover:bg-[#E2E6EA]'
                    }`}
                  >
                    <Paperclip className="h-5 w-5" aria-hidden="true" />
                  </button>

                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    maxLength={MESSAGE_MAX_LENGTH}
                    placeholder={pendingFile ? 'Add a caption (optional)' : 'Type a message'}
                    className="h-10 min-w-0 flex-1 rounded-full bg-white px-4 text-[16px] text-[#111B21] placeholder:text-[#667781] shadow-sm focus:outline-none focus:ring-1 focus:ring-[#008069] sm:text-[14px]"
                  />

                  <button
                    type="submit"
                    disabled={(!draft.trim() && !pendingFile) || sending}
                    aria-label="Send message"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#008069] text-white transition-colors hover:bg-[#006654] disabled:bg-[#9DC7BF]"
                  >
                    {sending ? (
                      <Loader2 className="h-4.5 w-4.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4.5 w-4.5" aria-hidden="true" />
                    )}
                  </button>
                </form>
              </div>
            </>
          )
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center bg-[#F0F2F5] p-8 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#E7F8EE] text-[#008069]">
              <MessageCircle className="h-10 w-10" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-[22px] font-light text-[#41525D]">Padmini Chat</h3>
            <p className="mt-2 max-w-sm text-[13px] text-[#667781]">
              Select a chat or contact to send messages, photos, PDFs, and files in real time.
            </p>
          </div>
        )}
      </section>

      {/* Fullscreen Photo Preview Lightbox */}
      <ImageLightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />

      {/* Add Group Member Modal */}
      {addMemberOpen && activeRoom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add member to group"
        >
          <div className="flex max-h-[80vh] w-full max-w-sm flex-col overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between bg-[#008069] px-4 py-3 text-white">
              <h3 className="text-[15px] font-semibold">Add Member</h3>
              <button
                type="button"
                onClick={() => setAddMemberOpen(false)}
                aria-label="Close add member modal"
                className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="wa-scroll flex-1 overflow-y-auto divide-y divide-[#F0F2F5]">
              {nonMemberUsers.length === 0 ? (
                <p className="px-4 py-8 text-center text-[13px] text-[#667781]">
                  All users are already in this group.
                </p>
              ) : (
                nonMemberUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={async () => {
                      await onAddGroupMember(activeRoom.roomId, u.id);
                      setAddMemberOpen(false);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#F5F6F6]"
                  >
                    <Avatar src={u.avatar} name={u.name} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold text-[#111B21]">{u.name}</p>
                      <p className="text-[12px] text-[#667781] tabular-nums">{formatPhone(u.phone)}</p>
                    </div>
                    <span className="rounded-full bg-[#E7F8EE] px-2.5 py-1 text-[11px] font-semibold text-[#008069]">
                      Add
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Clear / Delete Confirmation Dialog */}
      {confirmAction && activeRoom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xs overflow-hidden rounded-xl bg-white p-5 shadow-xl">
            <h3 className="text-[16px] font-semibold text-[#111B21]">
              {confirmAction === 'clear' ? 'Clear chat messages?' : 'Delete this group?'}
            </h3>
            <p className="mt-1.5 text-[13px] text-[#667781]">
              {confirmAction === 'clear'
                ? 'This will remove all messages and files in this chat for everyone.'
                : 'This will permanently delete the group and all its messages and files.'}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="h-9 rounded-full px-4 text-[13px] font-semibold text-[#54656F] hover:bg-[#F0F2F5]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAction()}
                className="h-9 rounded-full bg-[#B24020] px-4 text-[13px] font-semibold text-white hover:bg-[#933217]"
              >
                {confirmAction === 'clear' ? 'Clear' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
