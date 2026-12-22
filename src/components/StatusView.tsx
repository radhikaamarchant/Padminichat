import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Eye,
  Image as ImageIcon,
  Loader2,
  Plus,
  Send,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import type { PadminiUser, UserStatus } from '../types';
import {
  STATUS_BG_COLORS,
  STATUS_IMAGE_MAX_LENGTH,
  STATUS_TEXT_MAX_LENGTH,
  formatStatusTime,
} from '../utils/chatLogic';
import { Avatar } from './Avatar';

interface StatusViewProps {
  self: PadminiUser;
  users: PadminiUser[];
  statuses: UserStatus[];
  onPostStatus: (payload: {
    kind: 'text' | 'image';
    text?: string;
    bgColor?: string;
    imageUrl?: string;
  }) => Promise<void>;
  onViewStatus: (statusId: string) => Promise<void>;
  onDeleteStatus: (statusId: string) => Promise<void>;
}

interface StatusGroup {
  user: PadminiUser;
  items: UserStatus[];
  hasUnviewed: boolean;
  latestAtMs: number;
}

function resizeStatusImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photo.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Invalid photo.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Could not load photo.'));
      img.onload = () => {
        const maxSide = 720;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not process photo.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        let q = 0.78;
        let dataUrl = canvas.toDataURL('image/jpeg', q);
        while (dataUrl.length > STATUS_IMAGE_MAX_LENGTH && q > 0.3) {
          q -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', q);
        }
        if (dataUrl.length > STATUS_IMAGE_MAX_LENGTH) {
          reject(new Error('Photo is still too large. Please pick a simpler image.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export function StatusView({
  self,
  users,
  statuses,
  onPostStatus,
  onViewStatus,
  onDeleteStatus,
}: StatusViewProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerKind, setComposerKind] = useState<'text' | 'image'>('text');
  const [draftText, setDraftText] = useState('');
  const [draftColor, setDraftColor] = useState(STATUS_BG_COLORS[0]);
  const [draftImage, setDraftImage] = useState('');
  const [posting, setPosting] = useState(false);
  const [composerError, setComposerError] = useState('');

  const [viewerGroupUserId, setViewerGroupUserId] = useState<string | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [showViewersDrawer, setShowViewersDrawer] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const userMap = useMemo(() => {
    const map: Record<string, PadminiUser> = { [self.id]: self };
    for (const u of users) map[u.id] = u;
    return map;
  }, [self, users]);

  const myStatuses = useMemo(
    () =>
      statuses
        .filter((s) => s.userId === self.id)
        .sort((a, b) => a.createdAtMs - b.createdAtMs),
    [statuses, self.id],
  );

  const otherGroups = useMemo<StatusGroup[]>(() => {
    const byUser = new Map<string, UserStatus[]>();
    for (const s of statuses) {
      if (s.userId === self.id) continue;
      if (!userMap[s.userId]) continue;
      const list = byUser.get(s.userId) ?? [];
      list.push(s);
      byUser.set(s.userId, list);
    }

    const groups: StatusGroup[] = [];
    for (const [uid, list] of byUser.entries()) {
      const sorted = [...list].sort((a, b) => a.createdAtMs - b.createdAtMs);
      const hasUnviewed = sorted.some((s) => !s.viewerIds.includes(self.id));
      groups.push({
        user: userMap[uid],
        items: sorted,
        hasUnviewed,
        latestAtMs: sorted[sorted.length - 1].createdAtMs,
      });
    }

    return groups.sort((a, b) => {
      if (a.hasUnviewed !== b.hasUnviewed) return a.hasUnviewed ? -1 : 1;
      return b.latestAtMs - a.latestAtMs;
    });
  }, [statuses, self.id, userMap]);

  const activeGroupItems = useMemo(() => {
    if (!viewerGroupUserId) return [];
    if (viewerGroupUserId === self.id) return myStatuses;
    return otherGroups.find((g) => g.user.id === viewerGroupUserId)?.items ?? [];
  }, [viewerGroupUserId, self.id, myStatuses, otherGroups]);

  const activeStatus = activeGroupItems[viewerIndex] ?? null;
  const activeOwner = viewerGroupUserId ? userMap[viewerGroupUserId] ?? null : null;

  // Mark status as viewed when opening someone else's status
  useEffect(() => {
    if (!activeStatus) return;
    if (activeStatus.userId === self.id) return;
    if (activeStatus.viewerIds.includes(self.id)) return;
    void onViewStatus(activeStatus.id);
  }, [activeStatus, self.id, onViewStatus]);

  // Close viewer if all items were deleted
  useEffect(() => {
    if (viewerGroupUserId && activeGroupItems.length === 0) {
      setViewerGroupUserId(null);
      setViewerIndex(0);
      setShowViewersDrawer(false);
    } else if (viewerIndex >= activeGroupItems.length && activeGroupItems.length > 0) {
      setViewerIndex(activeGroupItems.length - 1);
    }
  }, [viewerGroupUserId, activeGroupItems.length, viewerIndex]);

  const openViewer = (userId: string) => {
    setViewerGroupUserId(userId);
    setViewerIndex(0);
    setShowViewersDrawer(false);
  };

  const openComposer = (kind: 'text' | 'image') => {
    setComposerKind(kind);
    setDraftText('');
    setDraftImage('');
    setComposerError('');
    setComposerOpen(true);
  };

  const handleImagePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setComposerError('Please choose a JPG, PNG, or WebP photo.');
      return;
    }
    setComposerError('');
    try {
      const compact = await resizeStatusImage(file);
      setDraftImage(compact);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Could not process image.');
    }
  };

  const handleSubmitStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (composerKind === 'text' && !draftText.trim()) {
      setComposerError('Write something for your status.');
      return;
    }
    if (composerKind === 'image' && !draftImage) {
      setComposerError('Please select a photo first.');
      return;
    }
    setPosting(true);
    setComposerError('');
    try {
      await onPostStatus({
        kind: composerKind,
        text: draftText.trim(),
        bgColor: draftColor,
        imageUrl: composerKind === 'image' ? draftImage : '',
      });
      setComposerOpen(false);
      setDraftText('');
      setDraftImage('');
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Failed to post status.');
    } finally {
      setPosting(false);
    }
  };

  const handleDeleteCurrent = async () => {
    if (!activeStatus || deleting) return;
    setDeleting(true);
    try {
      await onDeleteStatus(activeStatus.id);
    } finally {
      setDeleting(false);
    }
  };

  const recentUnviewed = otherGroups.filter((g) => g.hasUnviewed);
  const viewedGroups = otherGroups.filter((g) => !g.hasUnviewed);

  return (
    <div className="flex h-full min-h-0 flex-1 bg-white md:bg-[#F0F2F5]">
      {/* Left Status Rail */}
      <aside className="flex h-full w-full flex-col border-r border-[#E9EDEF] bg-white md:w-[360px] md:shrink-0">
        <div className="flex items-center justify-between border-b border-[#E9EDEF] px-4 py-3">
          <h2 className="text-[18px] font-semibold text-[#111B21]">Status</h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => openComposer('text')}
              title="Add text status"
              aria-label="Add text status"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#54656F] transition-colors hover:bg-[#F0F2F5] hover:text-[#008069]"
            >
              <Type className="h-4.5 w-4.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => openComposer('image')}
              title="Add photo status"
              aria-label="Add photo status"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#54656F] transition-colors hover:bg-[#F0F2F5] hover:text-[#008069]"
            >
              <ImageIcon className="h-4.5 w-4.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="wa-scroll flex-1 overflow-y-auto">
          {/* My Status row */}
          <div className="flex items-center gap-3 px-4 py-3 hover:bg-[#F5F6F6]">
            <button
              type="button"
              onClick={() => (myStatuses.length > 0 ? openViewer(self.id) : openComposer('text'))}
              className="relative flex flex-1 items-center gap-3 text-left min-w-0"
            >
              <div
                className={`relative rounded-full p-0.5 ${
                  myStatuses.length > 0 ? 'ring-2 ring-[#00A884]' : ''
                }`}
              >
                <Avatar src={self.avatar} name={self.name} size="lg" />
                {myStatuses.length === 0 && (
                  <span className="absolute -right-0.5 -bottom-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-[#00A884] text-white">
                    <Plus className="h-3 w-3" aria-hidden="true" />
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-[#111B21]">My Status</p>
                <p className="truncate text-[13px] text-[#667781]">
                  {myStatuses.length > 0
                    ? `${myStatuses.length} update${myStatuses.length > 1 ? 's' : ''} · ${formatStatusTime(
                        myStatuses[myStatuses.length - 1].createdAtMs,
                      )}`
                    : 'Tap to add status update'}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => openComposer('text')}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#E7F8EE] px-3 text-[12px] font-semibold text-[#008069] hover:bg-[#D5F2E1]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </button>
          </div>

          <div className="border-t border-[#E9EDEF] bg-[#F7F9F8] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#008069]">
            Visible to all joined users
          </div>

          {/* Recent unviewed updates */}
          {recentUnviewed.length > 0 && (
            <div className="py-1">
              <p className="px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-[#667781]">
                Recent updates
              </p>
              {recentUnviewed.map((group) => (
                <button
                  key={group.user.id}
                  type="button"
                  onClick={() => openViewer(group.user.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[#F5F6F6]"
                >
                  <div className="rounded-full p-0.5 ring-2 ring-[#00A884]">
                    <Avatar src={group.user.avatar} name={group.user.name} size="lg" />
                  </div>
                  <div className="min-w-0 flex-1 border-b border-[#F0F2F5] pb-2.5">
                    <p className="truncate text-[15px] font-semibold text-[#111B21]">{group.user.name}</p>
                    <p className="truncate text-[13px] text-[#667781]">
                      {formatStatusTime(group.latestAtMs)} · {group.items.length} update
                      {group.items.length > 1 ? 's' : ''}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Viewed updates */}
          {viewedGroups.length > 0 && (
            <div className="py-1">
              <p className="px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-[#667781]">
                Viewed updates
              </p>
              {viewedGroups.map((group) => (
                <button
                  key={group.user.id}
                  type="button"
                  onClick={() => openViewer(group.user.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[#F5F6F6]"
                >
                  <div className="rounded-full p-0.5 ring-2 ring-[#C5CFD6]">
                    <Avatar src={group.user.avatar} name={group.user.name} size="lg" />
                  </div>
                  <div className="min-w-0 flex-1 border-b border-[#F0F2F5] pb-2.5">
                    <p className="truncate text-[15px] font-medium text-[#111B21]">{group.user.name}</p>
                    <p className="truncate text-[13px] text-[#667781]">
                      {formatStatusTime(group.latestAtMs)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}

          {otherGroups.length === 0 && (
            <div className="px-6 py-10 text-center">
              <CircleDashed className="mx-auto h-9 w-9 text-[#8696A0]" aria-hidden="true" />
              <p className="mt-2 text-[14px] font-medium text-[#111B21]">No status updates yet</p>
              <p className="mt-1 text-[12px] text-[#667781]">
                Post a status update — every user on Padmini Chat sees it instantly.
              </p>
            </div>
          )}
        </div>
      </aside>

      {/* Right Desktop Preview Stage */}
      <section className="hidden flex-1 flex-col items-center justify-center bg-[#222E35] p-8 text-center text-white md:flex">
        <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-dashed border-white/30">
          <CircleDashed className="h-10 w-10 text-white/70" aria-hidden="true" />
        </div>
        <h3 className="mt-4 text-[18px] font-medium text-white/95">Share your Status</h3>
        <p className="mt-1.5 max-w-xs text-[13px] text-white/65">
          Click on a contact to view their status updates, or post your own text or photo status for everyone.
        </p>
        <div className="mt-6 flex items-center gap-3">
          <button
            type="button"
            onClick={() => openComposer('text')}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[#00A884] px-5 text-[13px] font-semibold text-white hover:bg-[#008F72]"
          >
            <Type className="h-4 w-4" aria-hidden="true" />
            Text Status
          </button>
          <button
            type="button"
            onClick={() => openComposer('image')}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-white/25 bg-white/10 px-5 text-[13px] font-semibold text-white hover:bg-white/20"
          >
            <ImageIcon className="h-4 w-4" aria-hidden="true" />
            Photo Status
          </button>
        </div>
      </section>

      {/* Status Composer Modal */}
      {composerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Post a status"
        >
          <form
            onSubmit={handleSubmitStatus}
            className="flex w-full max-w-md flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between bg-[#008069] px-4 py-3 text-white">
              <h3 className="text-[15px] font-semibold">New Status Update</h3>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label="Close status composer"
                className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Kind toggle */}
            <div className="grid grid-cols-2 border-b border-[#E9EDEF] bg-[#F7F9F8]">
              <button
                type="button"
                onClick={() => {
                  setComposerKind('text');
                  setComposerError('');
                }}
                className={`flex h-10 items-center justify-center gap-1.5 text-[13px] font-semibold border-b-2 ${
                  composerKind === 'text'
                    ? 'border-[#008069] bg-white text-[#008069]'
                    : 'border-transparent text-[#54656F]'
                }`}
              >
                <Type className="h-4 w-4" aria-hidden="true" />
                Text
              </button>
              <button
                type="button"
                onClick={() => {
                  setComposerKind('image');
                  setComposerError('');
                }}
                className={`flex h-10 items-center justify-center gap-1.5 text-[13px] font-semibold border-b-2 ${
                  composerKind === 'image'
                    ? 'border-[#008069] bg-white text-[#008069]'
                    : 'border-transparent text-[#54656F]'
                }`}
              >
                <ImageIcon className="h-4 w-4" aria-hidden="true" />
                Photo
              </button>
            </div>

            <div className="p-4 space-y-3">
              {composerKind === 'text' ? (
                <>
                  <div
                    className="flex min-h-[210px] items-center justify-center rounded-xl p-5 transition-colors"
                    style={{ backgroundColor: draftColor }}
                  >
                    <textarea
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      maxLength={STATUS_TEXT_MAX_LENGTH}
                      rows={4}
                      placeholder="Type a status…"
                      className="w-full resize-none bg-transparent text-center text-[20px] font-medium leading-snug text-white placeholder:text-white/65 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {STATUS_BG_COLORS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setDraftColor(color)}
                          aria-label={`Select color ${color}`}
                          className={`h-6 w-6 rounded-full transition-transform ${
                            draftColor === color ? 'scale-110 ring-2 ring-[#111B21] ring-offset-2' : ''
                          }`}
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                    <span className="text-[11px] text-[#667781] tabular-nums">
                      {draftText.length}/{STATUS_TEXT_MAX_LENGTH}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleImagePick}
                    className="hidden"
                  />
                  {draftImage ? (
                    <div className="relative overflow-hidden rounded-xl bg-[#111B21]">
                      <img
                        src={draftImage}
                        alt="Status preview"
                        className="max-h-[260px] w-full object-contain"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="absolute right-2 bottom-2 rounded-full bg-black/65 px-3 py-1 text-[12px] font-medium text-white hover:bg-black/80"
                      >
                        Change Photo
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex h-[200px] w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#CBD5E1] bg-[#F7F9F8] text-[#54656F] hover:border-[#008069] hover:text-[#008069]"
                    >
                      <ImageIcon className="h-8 w-8" aria-hidden="true" />
                      <span className="text-[14px] font-semibold">Choose a Photo</span>
                      <span className="text-[12px] text-[#667781]">Auto-resized for fast live sharing</span>
                    </button>
                  )}
                  <input
                    type="text"
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    maxLength={STATUS_TEXT_MAX_LENGTH}
                    placeholder="Add a caption (optional)…"
                    className="h-10 w-full rounded-lg border border-[#D1D7DB] px-3 text-[13px] text-[#111B21] focus:border-[#008069] focus:outline-none"
                  />
                </>
              )}

              {composerError && (
                <p className="rounded-lg border border-[#F2C7C3] bg-[#FDF3F2] px-3 py-2 text-[12px] text-[#B24020]" role="alert">
                  {composerError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="h-10 rounded-full px-4 text-[13px] font-semibold text-[#54656F] hover:bg-[#F0F2F5]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={posting}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-[#008069] px-5 text-[13px] font-semibold text-white hover:bg-[#006654] disabled:opacity-60"
                >
                  {posting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  Post Status
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Fullscreen Status Viewer Modal */}
      {activeStatus && activeOwner && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#0B141A] text-white"
          role="dialog"
          aria-modal="true"
          aria-label={`${activeOwner.name}'s status`}
        >
          {/* Progress segments */}
          <div className="flex gap-1.5 px-3 pt-3 sm:mx-auto sm:w-full sm:max-w-lg">
            {activeGroupItems.map((s, idx) => (
              <div key={s.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
                <div
                  className={`h-full rounded-full bg-white transition-all ${
                    idx <= viewerIndex ? 'w-full' : 'w-0'
                  }`}
                />
              </div>
            ))}
          </div>

          {/* Header */}
          <div className="flex items-center justify-between px-3 py-3 sm:mx-auto sm:w-full sm:max-w-lg">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar src={activeOwner.avatar} name={activeOwner.name} size="md" className="border-white/40" />
              <div className="min-w-0">
                <p className="truncate text-[14px] font-semibold">
                  {activeOwner.id === self.id ? 'My Status' : activeOwner.name}
                </p>
                <p className="text-[11px] text-white/70">{formatStatusTime(activeStatus.createdAtMs)}</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {activeStatus.userId === self.id && (
                <button
                  type="button"
                  onClick={handleDeleteCurrent}
                  disabled={deleting}
                  aria-label="Delete status"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-white/80 hover:bg-white/15 hover:text-white disabled:opacity-50"
                >
                  <Trash2 className="h-4.5 w-4.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setViewerGroupUserId(null);
                  setShowViewersDrawer(false);
                }}
                aria-label="Close status viewer"
                className="flex h-9 w-9 items-center justify-center rounded-full text-white/85 hover:bg-white/15"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Stage */}
          <div className="relative flex flex-1 items-center justify-center overflow-hidden px-4 py-4">
            {viewerIndex > 0 && (
              <button
                type="button"
                onClick={() => {
                  setViewerIndex((i) => Math.max(0, i - 1));
                  setShowViewersDrawer(false);
                }}
                aria-label="Previous status"
                className="absolute left-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white hover:bg-black/65"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}

            {activeStatus.kind === 'image' ? (
              <div className="flex max-h-full w-full max-w-lg flex-col items-center justify-center gap-3">
                <img
                  src={activeStatus.imageUrl}
                  alt={activeStatus.text || 'Status photo'}
                  className="max-h-[68vh] w-auto rounded-lg object-contain"
                />
                {activeStatus.text && (
                  <p className="rounded-lg bg-black/55 px-4 py-2 text-center text-[15px] leading-snug text-white">
                    {activeStatus.text}
                  </p>
                )}
              </div>
            ) : (
              <div
                className="flex min-h-[55vh] w-full max-w-lg items-center justify-center rounded-2xl p-8 text-center shadow-2xl"
                style={{ backgroundColor: activeStatus.bgColor || '#008069' }}
              >
                <p className="whitespace-pre-wrap break-words text-[24px] font-medium leading-snug text-white sm:text-[28px]">
                  {activeStatus.text}
                </p>
              </div>
            )}

            {viewerIndex < activeGroupItems.length - 1 && (
              <button
                type="button"
                onClick={() => {
                  setViewerIndex((i) => Math.min(activeGroupItems.length - 1, i + 1));
                  setShowViewersDrawer(false);
                }}
                aria-label="Next status"
                className="absolute right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white hover:bg-black/65"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Own status viewers footer */}
          {activeStatus.userId === self.id && (
            <div className="border-t border-white/15 bg-[#111B21] px-4 py-3 sm:mx-auto sm:w-full sm:max-w-lg sm:rounded-t-xl">
              <button
                type="button"
                onClick={() => setShowViewersDrawer((v) => !v)}
                className="flex w-full items-center justify-center gap-2 text-[13px] font-medium text-white"
              >
                <Eye className="h-4 w-4 text-[#00A884]" aria-hidden="true" />
                <span>
                  {activeStatus.viewerIds.length} view{activeStatus.viewerIds.length === 1 ? '' : 's'}
                </span>
              </button>
              {showViewersDrawer && (
                <div className="mt-3 max-h-40 space-y-2 overflow-y-auto border-t border-white/10 pt-2.5">
                  {activeStatus.viewerIds.length === 0 ? (
                    <p className="text-center text-[12px] text-white/60">No viewers yet</p>
                  ) : (
                    activeStatus.viewerIds.map((vid) => {
                      const viewer = userMap[vid];
                      if (!viewer) return null;
                      return (
                        <div key={vid} className="flex items-center gap-2.5">
                          <Avatar src={viewer.avatar} name={viewer.name} size="sm" />
                          <span className="truncate text-[13px] text-white">{viewer.name}</span>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
