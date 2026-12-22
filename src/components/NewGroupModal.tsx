import { useMemo, useState } from 'react';
import { Check, Loader2, Search, Users, X } from 'lucide-react';
import type { PadminiUser } from '../types';
import { formatPhone, validateGroupTitle } from '../utils/chatLogic';
import { Avatar } from './Avatar';

interface NewGroupModalProps {
  isOpen: boolean;
  users: PadminiUser[];
  selfId: string;
  onClose: () => void;
  onCreate: (title: string, participantIds: string[]) => Promise<void>;
}

export function NewGroupModal({ isOpen, users, selfId, onClose, onCreate }: NewGroupModalProps) {
  const [title, setTitle] = useState('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter((u) => u.id !== selfId)
      .filter((u) => {
        if (!q) return true;
        return u.name.toLowerCase().includes(q) || u.phone.includes(q.replace(/\D/g, ''));
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [users, selfId, search]);

  if (!isOpen) return null;

  const toggleMember = (uid: string) => {
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
    if (errorMsg) setErrorMsg('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateGroupTitle(title);
    if (err) {
      setErrorMsg(err);
      return;
    }
    if (selectedIds.length < 1) {
      setErrorMsg('Select at least 1 other member for the group.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      await onCreate(title.trim(), selectedIds);
      setTitle('');
      setSearch('');
      setSelectedIds([]);
      onClose();
    } catch (submitErr) {
      setErrorMsg(submitErr instanceof Error ? submitErr.message : 'Failed to create group.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-group-title"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-[#E9EDEF] bg-white shadow-xl"
      >
        <div className="flex items-center justify-between bg-[#008069] px-4 py-3 text-white">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5" aria-hidden="true" />
            <h2 id="new-group-title" className="text-[15px] font-semibold">
              New Group
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new group dialog"
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-3 border-b border-[#E9EDEF] p-4">
          <div>
            <label htmlFor="group-name-input" className="mb-1 block text-[12px] font-medium text-[#54656F]">
              Group Name
            </label>
            <input
              id="group-name-input"
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              placeholder="e.g. Friends, Office Team, Family"
              maxLength={80}
              className="h-10 w-full rounded-lg border border-[#D1D7DB] px-3 text-[14px] text-[#111B21] focus:border-[#008069] focus:outline-none"
            />
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667781]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contacts…"
              className="h-9 w-full rounded-lg border border-[#E9EDEF] bg-[#F0F2F5] pl-9 pr-3 text-[13px] text-[#111B21] placeholder:text-[#667781] focus:border-[#008069] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        <div className="wa-scroll flex-1 overflow-y-auto divide-y divide-[#F0F2F5]">
          {candidates.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-[#667781]">No users found.</p>
          ) : (
            candidates.map((user) => {
              const checked = selectedIds.includes(user.id);
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => toggleMember(user.id)}
                  className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                    checked ? 'bg-[#E7F8EE]' : 'hover:bg-[#F5F6F6]'
                  }`}
                >
                  <Avatar src={user.avatar} name={user.name} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-semibold text-[#111B21]">{user.name}</p>
                    <p className="truncate text-[12px] text-[#667781] tabular-nums">{formatPhone(user.phone)}</p>
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      checked
                        ? 'border-[#008069] bg-[#008069] text-white'
                        : 'border-[#C5CFD6] bg-white'
                    }`}
                  >
                    {checked && <Check className="h-3 w-3" aria-hidden="true" />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {errorMsg && (
          <p className="mx-4 mt-2 rounded-lg border border-[#F2C7C3] bg-[#FDF3F2] px-3 py-2 text-[12px] text-[#B24020]" role="alert">
            {errorMsg}
          </p>
        )}

        <div className="flex items-center justify-between border-t border-[#E9EDEF] bg-[#F7F9F8] px-4 py-3">
          <span className="text-[12px] font-medium text-[#54656F]">
            {selectedIds.length} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-full px-3.5 text-[13px] font-semibold text-[#54656F] hover:bg-[#E9EDEF]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#008069] px-4 text-[13px] font-semibold text-white hover:bg-[#006654] disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              Create Group
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
