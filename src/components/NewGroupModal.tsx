import { useMemo, useState, type FormEvent } from 'react';
import { Check, Search, Users, X } from 'lucide-react';
import { Avatar } from './Avatar';
import {
  ROLE_SHARD_INDEX,
  WORK_ROLES,
  formatMemberLocation,
  formatRoleLabel,
  validateGroupTitle,
} from '../utils/chatLogic';
import type { MemberEntry, WorkRole } from '../types';

interface NewGroupModalProps {
  isOpen: boolean;
  self: MemberEntry;
  membersByFloor: Record<number, Record<string, MemberEntry>>;
  loadingFloor: number | null;
  onSelectFloor: (floor: number) => void;
  onClose: () => void;
  onCreate: (title: string, selectedMembers: MemberEntry[]) => Promise<void>;
}

export function NewGroupModal({
  isOpen,
  self,
  membersByFloor,
  loadingFloor,
  onSelectFloor,
  onClose,
  onCreate,
}: NewGroupModalProps) {
  const [title, setTitle] = useState('');
  const [search, setSearch] = useState('');
  const [activeRole, setActiveRole] = useState<WorkRole | 'all'>('all');
  const [selectedMap, setSelectedMap] = useState<Record<string, MemberEntry>>({});
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  const allLoadedMembers = useMemo(() => {
    const out: Record<string, MemberEntry> = {};
    for (const fMap of Object.values(membersByFloor)) {
      for (const m of Object.values(fMap)) {
        if (m.memberId !== self.memberId) {
          out[m.memberId] = m;
        }
      }
    }
    return Object.values(out).sort((a, b) => a.floor - b.floor || a.table - b.table || a.name.localeCompare(b.name));
  }, [membersByFloor, self.memberId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allLoadedMembers.filter((m) => {
      if (!q && activeRole !== 'all' && m.role !== activeRole) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        formatMemberLocation(m.role, m.table).toLowerCase().includes(q) ||
        (m.table > 0 && `t${m.table}`.includes(q))
      );
    });
  }, [allLoadedMembers, activeRole, search]);

  if (!isOpen) return null;

  const selectedList = Object.values(selectedMap);

  const toggleMember = (member: MemberEntry) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[member.memberId]) {
        delete next[member.memberId];
      } else {
        next[member.memberId] = member;
      }
      return next;
    });
    setError('');
  };

  const handleRolePick = (role: WorkRole | 'all') => {
    setActiveRole(role);
    setSearch('');
    if (role !== 'all') {
      onSelectFloor(ROLE_SHARD_INDEX[role]);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const titleErr = validateGroupTitle(title);
    if (titleErr) {
      setError(titleErr);
      return;
    }
    if (selectedList.length === 0) {
      setError('Select at least 1 team member to start a group.');
      return;
    }
    setCreating(true);
    try {
      await onCreate(title.trim(), selectedList);
      setTitle('');
      setSelectedMap({});
      setSearch('');
      setError('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    } finally {
      setCreating(false);
    }
  };

  const activeShard = activeRole === 'all' ? -1 : ROLE_SHARD_INDEX[activeRole];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-group-title"
    >
      <div className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-[#E0DFDC] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#E0DFDC] px-4 py-2.5 sm:px-5 sm:py-3.5">
          <div className="flex items-center gap-2">
            <Users className="h-4.5 w-4.5 text-[#0A66C2] sm:h-5 sm:w-5" aria-hidden="true" />
            <h2 id="new-group-title" className="text-[15px] font-semibold text-[#191919] sm:text-base">
              Create Team Group
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new group dialog"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#5E5E5E] transition-colors hover:bg-[#F4F2EE] hover:text-[#191919] sm:h-9 sm:w-9"
          >
            <X className="h-4.5 w-4.5 sm:h-5 sm:w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-1 flex-col overflow-hidden">
          <div className="space-y-3 overflow-y-auto p-3.5 sm:space-y-4 sm:p-5 chat-scroll">
            <div>
              <label htmlFor="group-name-input" className="mb-1 block text-xs font-medium text-[#191919] sm:mb-1.5 sm:text-sm">
                Group Name
              </label>
              <input
                id="group-name-input"
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setError('');
                }}
                placeholder="e.g. Leadership Sync"
                maxLength={80}
                className="min-h-[38px] w-full rounded border border-[#8C8C8C] bg-white px-3 text-[13px] text-[#191919] focus:border-[#0A66C2] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[42px] sm:text-sm"
              />
            </div>

            {selectedList.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-[#5E5E5E] tabular-nums">
                  Selected ({selectedList.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedList.map((m) => (
                    <button
                      key={m.memberId}
                      type="button"
                      onClick={() => toggleMember(m)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#0A66C2]/30 bg-[#E8F3FF] py-0.5 pr-2 pl-1 text-xs font-medium text-[#0A66C2] hover:bg-[#D8EBFF]"
                    >
                      <Avatar src={m.avatar} name={m.name} size="xs" />
                      <span>{m.name}</span>
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#191919] sm:text-sm">Add Members by Role</span>
                <span className="text-[11px] text-[#5E5E5E] sm:text-xs">
                  {activeRole === 'all' ? 'All Roles' : formatRoleLabel(activeRole)}
                </span>
              </div>
              <div className="flex gap-1 overflow-x-auto pb-1.5 chat-scroll" role="group" aria-label="Filter members by role">
                <button
                  type="button"
                  onClick={() => handleRolePick('all')}
                  className={`min-h-[30px] shrink-0 rounded-full border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap sm:min-h-[34px] sm:px-3 sm:text-xs ${
                    activeRole === 'all' && !search
                      ? 'border-[#0A66C2] bg-[#0A66C2] text-white'
                      : 'border-[#E0DFDC] bg-white text-[#191919] hover:bg-[#F4F2EE]'
                  }`}
                >
                  All
                </button>
                {WORK_ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => handleRolePick(r)}
                    className={`min-h-[30px] shrink-0 rounded-full border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap sm:min-h-[34px] sm:px-3 sm:text-xs ${
                      activeRole === r && !search
                        ? 'border-[#0A66C2] bg-[#0A66C2] text-white'
                        : 'border-[#E0DFDC] bg-white text-[#191919] hover:bg-[#F4F2EE]'
                    }`}
                  >
                    {formatRoleLabel(r)}
                  </button>
                ))}
              </div>

              <div className="relative mt-2">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#5E5E5E] sm:h-4 sm:w-4" aria-hidden="true" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search members by name, role, or table…"
                  className="min-h-[36px] w-full rounded bg-[#EDF3F8] pr-3 pl-9 text-[13px] text-[#191919] placeholder:text-[#5E5E5E] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[40px] sm:text-sm"
                />
              </div>

              <div className="mt-2.5 divide-y divide-[#EBEBEB] rounded-lg border border-[#E0DFDC]">
                {activeShard >= 0 && loadingFloor === activeShard ? (
                  <div className="p-5 text-center text-xs text-[#5E5E5E] sm:text-sm">
                    Loading members…
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="p-5 text-center text-xs text-[#5E5E5E] sm:text-sm">
                    No members found for this role yet.
                  </div>
                ) : (
                  filtered.map((m) => {
                    const isSelected = Boolean(selectedMap[m.memberId]);
                    return (
                      <button
                        key={m.memberId}
                        type="button"
                        onClick={() => toggleMember(m)}
                        className={`flex min-h-[50px] w-full items-center gap-2.5 px-3 py-2 text-left transition-colors sm:min-h-[56px] sm:gap-3 ${
                          isSelected ? 'bg-[#E8F3FF]' : 'bg-white hover:bg-[#F4F2EE]'
                        }`}
                      >
                        <Avatar src={m.avatar} name={m.name} size="md" className="h-9 w-9 sm:h-10 sm:w-10" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold text-[#191919] sm:text-sm">{m.name}</p>
                          <p className="text-[11px] text-[#5E5E5E] tabular-nums sm:text-xs">
                            {formatMemberLocation(m.role, m.table)}
                          </p>
                        </div>
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            isSelected
                              ? 'border-[#0A66C2] bg-[#0A66C2] text-white'
                              : 'border-[#8C8C8C] bg-white'
                          }`}
                        >
                          {isSelected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {error && (
              <p className="rounded border border-[#E5B8B4] bg-[#FDF3F2] px-3 py-2 text-xs text-[#B24020]" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#E0DFDC] bg-[#FAFAF8] px-4 py-2.5 sm:px-5 sm:py-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] rounded-full px-4 text-[13px] font-semibold text-[#5E5E5E] transition-colors hover:bg-[#EBE9E4] sm:min-h-[40px] sm:text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="min-h-[36px] rounded-full bg-[#0A66C2] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#004182] disabled:bg-[#B8CBE0] sm:min-h-[40px] sm:text-sm"
            >
              {creating ? 'Creating…' : 'Create Group'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
