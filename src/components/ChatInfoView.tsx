import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Eraser,
  File as FileIcon,
  FileText,
  Image as ImageIcon,
  MessageCircle,
  Phone,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type { ChatAttachment, ChatMessage, ChatRoom, PadminiUser } from '../types';
import { formatChatListTime, formatFileSize, formatPhone, getRoomDisplayInfo } from '../utils/chatLogic';
import { Avatar, GroupAvatar } from './Avatar';
import { MediaImageTile, downloadAttachment } from './ChatAttachmentView';

interface ChatInfoViewProps {
  room: ChatRoom;
  self: PadminiUser;
  userMap: Record<string, PadminiUser>;
  onlineUserIds: string[];
  messages: ChatMessage[];
  onBack: () => void;
  onMessageUser: (userId: string) => Promise<void>;
  onOpenAddMember: () => void;
  onClearRoom: () => void;
  onDeleteGroup: () => void;
  onPreviewImage: (attachment: ChatAttachment, blobUrl: string) => void;
}

type MediaTab = 'photos' | 'pdfs' | 'files';

export function ChatInfoView({
  room,
  self,
  userMap,
  onlineUserIds,
  messages,
  onBack,
  onMessageUser,
  onOpenAddMember,
  onClearRoom,
  onDeleteGroup,
  onPreviewImage,
}: ChatInfoViewProps) {
  const [mediaTab, setMediaTab] = useState<MediaTab>('photos');
  const onlineSet = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);
  const info = useMemo(() => getRoomDisplayInfo(room, self.id, userMap), [room, self.id, userMap]);

  const { photos, pdfs, files } = useMemo(() => {
    const p: Array<{ attachment: ChatAttachment; ts: number; senderName: string }> = [];
    const d: Array<{ attachment: ChatAttachment; ts: number; senderName: string }> = [];
    const f: Array<{ attachment: ChatAttachment; ts: number; senderName: string }> = [];

    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (!m.attachment) continue;
      const entry = { attachment: m.attachment, ts: m.ts, senderName: m.senderName };
      if (m.attachment.kind === 'image') p.push(entry);
      else if (m.attachment.kind === 'pdf') d.push(entry);
      else f.push(entry);
    }
    return { photos: p, pdfs: d, files: f };
  }, [messages]);

  const groupMembers = useMemo(() => {
    if (room.type !== 'group') return [];
    return room.participantIds
      .map((id) => userMap[id])
      .filter((u): u is PadminiUser => Boolean(u))
      .sort((a, b) => {
        if (a.id === self.id) return -1;
        if (b.id === self.id) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [room, userMap, self.id]);

  const otherUser = info.otherUser;
  const isOtherOnline = otherUser ? onlineSet.has(otherUser.id) : false;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[#F0F2F5]">
      {/* Solid no-blur header */}
      <header
        className="flex shrink-0 items-center gap-3 bg-[#008069] px-3 pb-3 text-white"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}
      >
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to chat"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-white/15"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <h2 className="truncate text-[16px] font-semibold">
          {room.type === 'group' ? 'Group Info' : 'Contact Info'}
        </h2>
      </header>

      <div
        className="wa-scroll flex-1 overflow-y-auto"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }}
      >
        <div className="mx-auto max-w-2xl space-y-2.5 p-0 sm:p-4">
          {/* Hero Identity Card */}
          <section className="flex flex-col items-center bg-white px-4 py-6 text-center shadow-sm sm:rounded-xl">
            <div className="relative">
              {room.type === 'group' ? (
                <GroupAvatar
                  members={groupMembers.slice(0, 2).map((u) => ({ name: u.name, avatar: u.avatar }))}
                  size="lg"
                />
              ) : (
                <Avatar src={info.primaryAvatar} name={info.title} size="2xl" className="h-28 w-28 text-3xl" />
              )}
              {isOtherOnline && (
                <span className="absolute right-1 bottom-1 h-4 w-4 rounded-full border-2 border-white bg-[#00A884]" />
              )}
            </div>

            <h3 className="mt-3 text-[20px] font-semibold text-[#111B21]">{info.title}</h3>
            {room.type === 'dm' && otherUser ? (
              <>
                <p className="mt-1 inline-flex items-center gap-1.5 text-[14px] text-[#54656F] tabular-nums">
                  <Phone className="h-3.5 w-3.5 text-[#008069]" aria-hidden="true" />
                  {formatPhone(otherUser.phone)}
                </p>
                {isOtherOnline && (
                  <p className="mt-1 text-[12px] font-semibold text-[#008069]">Online now</p>
                )}
                {otherUser.about && (
                  <p className="mt-3 max-w-md rounded-lg bg-[#F7F9F8] px-4 py-2 text-[13px] text-[#54656F]">
                    {otherUser.about}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-1 text-[13px] text-[#54656F]">
                Group · {groupMembers.length} member{groupMembers.length === 1 ? '' : 's'}
              </p>
            )}
          </section>

          {/* Shared Media, PDFs & Files */}
          <section className="overflow-hidden bg-white shadow-sm sm:rounded-xl">
            <div className="border-b border-[#E9EDEF] px-4 pt-3 pb-2">
              <p className="text-[12px] font-semibold uppercase tracking-wide text-[#008069]">
                Media, PDFs &amp; Files ({photos.length + pdfs.length + files.length})
              </p>
            </div>

            <div className="grid grid-cols-3 border-b border-[#E9EDEF] bg-[#F7F9F8]">
              {([
                { id: 'photos', label: `Photos (${photos.length})`, icon: ImageIcon },
                { id: 'pdfs', label: `PDFs (${pdfs.length})`, icon: FileText },
                { id: 'files', label: `Files (${files.length})`, icon: FileIcon },
              ] as const).map((t) => {
                const Icon = t.icon;
                const active = mediaTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setMediaTab(t.id)}
                    className={`flex h-11 items-center justify-center gap-1.5 border-b-2 text-[12px] font-semibold transition-colors ${
                      active
                        ? 'border-[#008069] bg-white text-[#008069]'
                        : 'border-transparent text-[#54656F]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="truncate">{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="p-3.5">
              {mediaTab === 'photos' && (
                photos.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-[#667781]">No photos shared yet</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {photos.map((item) => (
                      <MediaImageTile
                        key={item.attachment.fileId}
                        attachment={item.attachment}
                        onOpen={onPreviewImage}
                      />
                    ))}
                  </div>
                )
              )}

              {mediaTab === 'pdfs' && (
                pdfs.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-[#667781]">No PDFs shared yet</p>
                ) : (
                  <div className="divide-y divide-[#F0F2F5]">
                    {pdfs.map((item) => (
                      <button
                        key={item.attachment.fileId}
                        type="button"
                        onClick={() => void downloadAttachment(item.attachment)}
                        className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-[#F7F9F8]"
                      >
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#D93025] text-white">
                          <FileText className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-semibold text-[#111B21]">
                            {item.attachment.name}
                          </p>
                          <p className="text-[11px] text-[#667781] tabular-nums">
                            {formatFileSize(item.attachment.sizeBytes)} · {formatChatListTime(item.ts)} · {item.senderName}
                          </p>
                        </div>
                        <Download className="h-4 w-4 shrink-0 text-[#54656F]" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )
              )}

              {mediaTab === 'files' && (
                files.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-[#667781]">No other files shared yet</p>
                ) : (
                  <div className="divide-y divide-[#F0F2F5]">
                    {files.map((item) => (
                      <button
                        key={item.attachment.fileId}
                        type="button"
                        onClick={() => void downloadAttachment(item.attachment)}
                        className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-[#F7F9F8]"
                      >
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#008069] text-white">
                          <FileIcon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-semibold text-[#111B21]">
                            {item.attachment.name}
                          </p>
                          <p className="text-[11px] text-[#667781] tabular-nums">
                            {formatFileSize(item.attachment.sizeBytes)} · {formatChatListTime(item.ts)} · {item.senderName}
                          </p>
                        </div>
                        <Download className="h-4 w-4 shrink-0 text-[#54656F]" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )
              )}
            </div>
          </section>

          {/* Group Participants */}
          {room.type === 'group' && (
            <section className="overflow-hidden bg-white shadow-sm sm:rounded-xl">
              <div className="flex items-center justify-between border-b border-[#E9EDEF] px-4 py-3">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#008069]">
                  <Users className="h-4 w-4" aria-hidden="true" />
                  <span>{groupMembers.length} participants</span>
                </div>
                <button
                  type="button"
                  onClick={onOpenAddMember}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-[#E7F8EE] px-3 text-[12px] font-semibold text-[#008069] hover:bg-[#D5F2E1]"
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add
                </button>
              </div>
              <div className="divide-y divide-[#F0F2F5]">
                {groupMembers.map((member) => {
                  const isMe = member.id === self.id;
                  const on = onlineSet.has(member.id);
                  return (
                    <div key={member.id} className="flex items-center gap-3 px-4 py-2.5">
                      <div className="relative shrink-0">
                        <Avatar src={member.avatar} name={member.name} size="md" />
                        {on && (
                          <span className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#00A884]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-semibold text-[#111B21]">
                          {isMe ? `${member.name} (You)` : member.name}
                        </p>
                        <p className="truncate text-[12px] text-[#667781] tabular-nums">
                          {formatPhone(member.phone)}
                        </p>
                      </div>
                      {!isMe && (
                        <button
                          type="button"
                          onClick={() => void onMessageUser(member.id)}
                          aria-label={`Message ${member.name}`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#E7F8EE] text-[#008069] hover:bg-[#008069] hover:text-white"
                        >
                          <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Actions */}
          <section className="overflow-hidden bg-white shadow-sm sm:rounded-xl divide-y divide-[#F0F2F5]">
            <button
              type="button"
              onClick={onClearRoom}
              className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-[14px] font-semibold text-[#B24020] hover:bg-[#FDF3F2]"
            >
              <Eraser className="h-4.5 w-4.5" aria-hidden="true" />
              Clear chat messages
            </button>
            {room.type === 'group' && room.createdById === self.id && (
              <button
                type="button"
                onClick={onDeleteGroup}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-[14px] font-semibold text-[#B24020] hover:bg-[#FDF3F2]"
              >
                <Trash2 className="h-4.5 w-4.5" aria-hidden="true" />
                Delete group
              </button>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
