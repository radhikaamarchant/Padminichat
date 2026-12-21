import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Camera,
  Check,
  Grid,
  List,
  MessageSquare,
  RefreshCw,
  Search,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { ImageCropModal } from './ImageCropModal';
import {
  ROLE_SHARD_INDEX,
  SHARD_TO_ROLE,
  TABLES,
  WORK_ROLES,
  formatMemberLocation,
  formatMemberLocationLong,
  formatRoleLabel,
  isExecutiveRole,
  makeWorkSlotId,
  validateMemberName,
} from '../utils/chatLogic';
import type { BackendMode, MemberEntry, WorkRole } from '../types';

interface MemberViewProps {
  backendMode: BackendMode;
  self: MemberEntry;
  selectedFloor: number;
  membersByFloor: Record<number, Record<string, MemberEntry>>;
  loadingFloor: number | null;
  onSelectFloor: (floor: number, forceRefresh?: boolean) => void;
  onSaveProfile: (data: {
    name: string;
    role: WorkRole;
    table: number;
    avatar: string;
  }) => Promise<void>;
  onStartDm: (member: MemberEntry) => Promise<void>;
}

export function MemberView({
  backendMode,
  self,
  selectedFloor,
  membersByFloor,
  loadingFloor,
  onSelectFloor,
  onSaveProfile,
  onStartDm,
}: MemberViewProps) {
  const [name, setName] = useState(self.name);
  const [role, setRole] = useState<WorkRole>(self.role);
  const [table, setTable] = useState<number>(self.table >= 1 ? self.table : 1);
  const [avatar, setAvatar] = useState(self.avatar);
  const [cropOpen, setCropOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [dirSearch, setDirSearch] = useState('');
  const [dirLayout, setDirLayout] = useState<'list' | 'tables'>('list');

  useEffect(() => {
    setName(self.name);
    setRole(self.role);
    setTable(self.table >= 1 ? self.table : 1);
    setAvatar(self.avatar);
  }, [self]);

  const selectedDirRole: WorkRole = SHARD_TO_ROLE[selectedFloor] ?? 'founder';
  const dirHasTables = !isExecutiveRole(selectedDirRole);
  const effectiveDirLayout: 'list' | 'tables' = dirHasTables ? dirLayout : 'list';

  const activeMembersMap = membersByFloor[selectedFloor] ?? {};
  const activeList = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return Object.values(activeMembersMap)
      .filter((m) => {
        if (!q) return true;
        return (
          m.name.toLowerCase().includes(q) ||
          formatRoleLabel(m.role).toLowerCase().includes(q) ||
          (m.table > 0 && (String(m.table).includes(q) || `t${m.table}`.includes(q)))
        );
      })
      .sort((a, b) => a.table - b.table || a.name.localeCompare(b.name));
  }, [activeMembersMap, dirSearch]);

  const profileIsExec = isExecutiveRole(role);

  const handleProfileSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaveFeedback(null);
    const err = validateMemberName(name);
    if (err) {
      setSaveFeedback({ type: 'err', text: err });
      return;
    }
    setSaving(true);
    try {
      await onSaveProfile({
        name: name.trim(),
        role,
        table: profileIsExec ? 0 : table,
        avatar,
      });
      setSaveFeedback({ type: 'ok', text: 'Profile saved & team directory updated.' });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to save profile.';
      setSaveFeedback({
        type: 'err',
        text: msg.startsWith('SLOT_OCCUPIED:')
          ? `That role/table is already taken by ${msg.split(':')[1] || 'another member'}.`
          : msg,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto grid w-full max-w-[1128px] grid-cols-1 gap-3 px-2.5 py-2.5 pb-16 sm:gap-5 sm:px-6 sm:py-5 lg:grid-cols-12 lg:py-6 lg:pb-8">
      {/* Left: My LinkedIn-style Profile Card */}
      <section className="min-w-0 lg:col-span-4" aria-label="My member profile">
        <div className="overflow-hidden rounded-lg border border-[#E0DFDC] bg-white">
          <div
            className="h-11 bg-gradient-to-r from-[#0A66C2] via-[#1C7AD4] to-[#004182] sm:h-16"
            aria-hidden="true"
          />

          <div className="px-3.5 pb-3.5 sm:px-5 sm:pb-5">
            <div className="-mt-7 flex items-end justify-between sm:-mt-10">
              <button
                type="button"
                onClick={() => setCropOpen(true)}
                aria-label="Upload and crop profile photo"
                className="group relative rounded-full border-[3px] border-white bg-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2] sm:border-4"
              >
                <Avatar src={avatar} name={name || self.name} size="xl" className="h-14 w-14 sm:h-24 sm:w-24" />
                <span className="absolute right-0 bottom-0 flex h-5.5 w-5.5 items-center justify-center rounded-full border-2 border-white bg-[#0A66C2] text-white transition-transform group-hover:scale-105 sm:right-0.5 sm:bottom-0.5 sm:h-7 sm:w-7">
                  <Camera className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                </span>
              </button>
              <button
                type="button"
                onClick={() => setCropOpen(true)}
                className="min-h-[30px] rounded-full border border-[#0A66C2] px-3 text-[11px] font-semibold text-[#0A66C2] transition-colors hover:bg-[#E8F3FF] sm:min-h-[34px] sm:px-3.5 sm:text-xs"
              >
                Edit Photo
              </button>
            </div>

            <div className="mt-2 sm:mt-3">
              <h2 className="text-[15px] font-semibold text-[#191919] sm:text-lg">{self.name}</h2>
              <p className="text-xs text-[#5E5E5E] tabular-nums sm:text-sm">
                {formatMemberLocationLong(self.role, self.table)}
              </p>
            </div>

            <form
              onSubmit={(e) => void handleProfileSave(e)}
              className="mt-3 space-y-2.5 border-t border-[#EBEBEB] pt-3 sm:mt-4 sm:space-y-3.5 sm:pt-4"
            >
              <div>
                <label htmlFor="profile-name" className="mb-1 block text-[11px] font-semibold text-[#191919] sm:text-xs">
                  Name
                </label>
                <input
                  id="profile-name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setSaveFeedback(null);
                  }}
                  maxLength={60}
                  className="min-h-[36px] w-full rounded border border-[#8C8C8C] bg-white px-2.5 text-[13px] text-[#191919] focus:border-[#0A66C2] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[40px] sm:px-3 sm:text-sm"
                />
              </div>

              <div className={profileIsExec ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2.5 sm:gap-3'}>
                <div className="min-w-0">
                  <label htmlFor="profile-role" className="mb-1 block text-[11px] font-semibold text-[#191919] sm:text-xs">
                    Work Role
                  </label>
                  <select
                    id="profile-role"
                    value={role}
                    onChange={(e) => {
                      setRole(e.target.value as WorkRole);
                      setSaveFeedback(null);
                    }}
                    className="min-h-[36px] w-full rounded border border-[#8C8C8C] bg-white px-2 text-[13px] text-[#191919] focus:border-[#0A66C2] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[40px] sm:px-2.5 sm:text-sm"
                  >
                    {WORK_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {formatRoleLabel(r)}
                      </option>
                    ))}
                  </select>
                </div>

                {!profileIsExec && (
                  <div className="min-w-0">
                    <label htmlFor="profile-table" className="mb-1 block text-[11px] font-semibold text-[#191919] sm:text-xs">
                      Table (1–100)
                    </label>
                    <select
                      id="profile-table"
                      value={table}
                      onChange={(e) => {
                        setTable(Number(e.target.value));
                        setSaveFeedback(null);
                      }}
                      className="min-h-[36px] w-full rounded border border-[#8C8C8C] bg-white px-2 text-[13px] text-[#191919] tabular-nums focus:border-[#0A66C2] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[40px] sm:px-2.5 sm:text-sm"
                    >
                      {TABLES.map((t) => (
                        <option key={t} value={t}>
                          Table {t}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {saveFeedback && (
                <p
                  role="status"
                  className={`rounded border px-2.5 py-1.5 text-[11px] sm:px-3 sm:py-2 sm:text-xs ${
                    saveFeedback.type === 'ok'
                      ? 'border-[#B6DAC8] bg-[#EFF8F3] text-[#057642]'
                      : 'border-[#E5B8B4] bg-[#FDF3F2] text-[#B24020]'
                  }`}
                >
                  {saveFeedback.text}
                </p>
              )}

              <button
                type="submit"
                disabled={saving}
                className="flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-full bg-[#0A66C2] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#004182] disabled:bg-[#B8CBE0] sm:min-h-[40px] sm:text-sm"
              >
                <Check className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                {saving ? 'Saving…' : 'Save Profile'}
              </button>
            </form>

            <p className="mt-3 border-t border-[#EBEBEB] pt-2.5 text-[11px] leading-snug text-[#5E5E5E] sm:mt-4 sm:pt-3 sm:text-xs sm:leading-relaxed">
              {backendMode === 'firebase'
                ? 'Live Firebase sync · Cached by role to keep Spark plan reads ultra-low. Messages auto-delete every 10 min.'
                : 'Preview mode synced across browser tabs · Messages auto-delete every 10 min.'}
            </p>
          </div>
        </div>
      </section>

      {/* Right: Role-Based Team Directory (1 read per role shard) */}
      <section className="min-w-0 lg:col-span-8" aria-label="Team directory">
        <div className="overflow-hidden rounded-lg border border-[#E0DFDC] bg-white">
          <div className="border-b border-[#E0DFDC] px-3.5 py-3 sm:px-5 sm:py-4">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-[15px] font-semibold text-[#191919] sm:text-lg">
                  Team Directory · {formatRoleLabel(selectedDirRole)}
                </h2>
                <p className="text-[11px] text-[#5E5E5E] tabular-nums sm:text-xs">
                  {Object.keys(activeMembersMap).length} joined
                  {dirHasTables ? ' · Tables 1–100' : ' · Executive (no table)'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2">
                {dirHasTables && (
                  <div className="flex rounded-md border border-[#E0DFDC] bg-[#F4F2EE] p-0.5" role="group" aria-label="Directory view mode">
                    <button
                      type="button"
                      onClick={() => setDirLayout('list')}
                      aria-label="List view"
                      className={`flex min-h-[28px] items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors sm:min-h-[32px] sm:px-2.5 sm:text-xs ${
                        dirLayout === 'list' ? 'bg-white text-[#191919] shadow-sm' : 'text-[#5E5E5E] hover:text-[#191919]'
                      }`}
                    >
                      <List className="h-3.5 w-3.5" aria-hidden="true" />
                      List
                    </button>
                    <button
                      type="button"
                      onClick={() => setDirLayout('tables')}
                      aria-label="Table grid view"
                      className={`flex min-h-[28px] items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors sm:min-h-[32px] sm:px-2.5 sm:text-xs ${
                        dirLayout === 'tables' ? 'bg-white text-[#191919] shadow-sm' : 'text-[#5E5E5E] hover:text-[#191919]'
                      }`}
                    >
                      <Grid className="h-3.5 w-3.5" aria-hidden="true" />
                      1–100
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onSelectFloor(selectedFloor, true)}
                  aria-label={`Refresh ${formatRoleLabel(selectedDirRole)}`}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E0DFDC] text-[#5E5E5E] transition-colors hover:bg-[#F4F2EE] hover:text-[#0A66C2] sm:h-9 sm:w-9"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${loadingFloor === selectedFloor ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>

            {/* Work Role Tabs */}
            <div className="mt-2.5 flex gap-1 overflow-x-auto pb-1 chat-scroll sm:mt-3.5 sm:gap-1.5" role="tablist" aria-label="Select work role directory">
              {WORK_ROLES.map((r) => {
                const shard = ROLE_SHARD_INDEX[r];
                const active = selectedFloor === shard;
                const count = Object.keys(membersByFloor[shard] ?? {}).length;
                return (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectFloor(shard)}
                    className={`min-h-[30px] shrink-0 rounded-full border px-2.5 text-[11px] font-semibold tabular-nums transition-colors whitespace-nowrap sm:min-h-[36px] sm:px-3.5 sm:text-xs ${
                      active
                        ? 'border-[#0A66C2] bg-[#0A66C2] text-white'
                        : 'border-[#E0DFDC] bg-white text-[#191919] hover:border-[#0A66C2] hover:bg-[#E8F3FF]'
                    }`}
                  >
                    {formatRoleLabel(r)}
                    {count > 0 ? ` (${count})` : ''}
                  </button>
                );
              })}
            </div>

            {/* Search */}
            <div className="relative mt-2 sm:mt-3">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#5E5E5E] sm:left-3 sm:h-4 sm:w-4" aria-hidden="true" />
              <input
                type="text"
                value={dirSearch}
                onChange={(e) => setDirSearch(e.target.value)}
                placeholder={`Search ${formatRoleLabel(selectedDirRole)}${dirHasTables ? ' by name or table…' : ' by name…'}`}
                className="min-h-[34px] w-full rounded bg-[#EDF3F8] pr-3 pl-8 text-[13px] text-[#191919] placeholder:text-[#5E5E5E] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[38px] sm:pl-9 sm:text-sm"
              />
            </div>
          </div>

          <div className="p-3 sm:p-5">
            {loadingFloor === selectedFloor ? (
              <div className="space-y-2.5 py-5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3">
                    <div className="h-9 w-9 animate-pulse rounded-full bg-[#EBEBEB] sm:h-11 sm:w-11" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3 w-32 animate-pulse rounded bg-[#EBEBEB]" />
                      <div className="h-2.5 w-20 animate-pulse rounded bg-[#EBEBEB]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : effectiveDirLayout === 'list' ? (
              activeList.length === 0 ? (
                <div className="py-8 text-center sm:py-12">
                  <p className="text-[13px] font-medium text-[#191919] sm:text-sm">
                    No {formatRoleLabel(selectedDirRole)} account listed
                    {dirSearch ? ' matching your search.' : ' yet.'}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[#EBEBEB]">
                  {activeList.map((member) => {
                    const isMe = member.memberId === self.memberId;
                    return (
                      <li
                        key={member.memberId}
                        className="flex items-center gap-2.5 py-2.5 first:pt-0.5 last:pb-0.5 sm:gap-3.5 sm:py-3"
                      >
                        <Avatar src={member.avatar} name={member.name} size="md" className="h-9 w-9 sm:h-11 sm:w-11" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-[13px] font-semibold text-[#191919] sm:text-sm">
                              {member.name}
                            </p>
                            {isMe && (
                              <span className="text-[11px] font-medium text-[#0A66C2] sm:text-xs">(You)</span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#5E5E5E] tabular-nums sm:text-xs">
                            {formatMemberLocation(member.role, member.table)}
                          </p>
                        </div>
                        {!isMe && (
                          <button
                            type="button"
                            onClick={() => void onStartDm(member)}
                            className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-full border border-[#0A66C2] px-3 text-[11px] font-semibold text-[#0A66C2] transition-colors hover:bg-[#E8F3FF] whitespace-nowrap sm:min-h-[34px] sm:gap-1.5 sm:px-3.5 sm:text-xs"
                          >
                            <MessageSquare className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                            Message
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )
            ) : (
              <div>
                <p className="mb-2.5 text-[11px] text-[#5E5E5E] sm:mb-3 sm:text-xs">
                  Occupied {formatRoleLabel(selectedDirRole)} tables show member photo. Tap to start a chat.
                </p>
                <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10 sm:gap-2">
                  {TABLES.map((t) => {
                    const slotId = makeWorkSlotId(selectedDirRole, t);
                    const occupant = activeMembersMap[slotId];
                    const isMe = occupant?.memberId === self.memberId;
                    if (!occupant) {
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            setRole(selectedDirRole);
                            setTable(t);
                            setSaveFeedback(null);
                          }}
                          title={`Table ${t} (Open)`}
                          className="flex min-h-[38px] flex-col items-center justify-center rounded border border-[#EBEBEB] bg-[#FAFAF8] text-[11px] font-medium text-[#767676] tabular-nums transition-colors hover:border-[#0A66C2] hover:bg-[#E8F3FF] hover:text-[#0A66C2] sm:min-h-[46px] sm:text-xs"
                        >
                          {t}
                        </button>
                      );
                    }
                    return (
                      <button
                        key={t}
                        type="button"
                        disabled={isMe}
                        onClick={() => !isMe && void onStartDm(occupant)}
                        title={`${occupant.name} — ${formatMemberLocationLong(occupant.role, occupant.table)}`}
                        className={`flex min-h-[38px] flex-col items-center justify-center gap-0.5 rounded border p-0.5 transition-colors sm:min-h-[46px] sm:p-1 ${
                          isMe
                            ? 'border-[#0A66C2] bg-[#E8F3FF]'
                            : 'border-[#0A66C2]/40 bg-white hover:border-[#0A66C2] hover:bg-[#E8F3FF]'
                        }`}
                      >
                        <Avatar src={occupant.avatar} name={occupant.name} size="sm" className="h-5 w-5 sm:h-6 sm:w-6" />
                        <span className="text-[9.5px] font-semibold leading-none text-[#191919] tabular-nums sm:text-[10px]">
                          {t}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <ImageCropModal
        isOpen={cropOpen}
        initialImage={avatar}
        onClose={() => setCropOpen(false)}
        onSave={(dataUrl) => setAvatar(dataUrl)}
      />
    </div>
  );
}
