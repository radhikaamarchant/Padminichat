import { useMemo, useState } from 'react';
import { MessageCircle, Search, Users } from 'lucide-react';
import type { PadminiUser } from '../types';
import { formatPhone } from '../utils/chatLogic';
import { Avatar } from './Avatar';

interface MemberViewProps {
  self: PadminiUser;
  users: PadminiUser[];
  onlineUserIds: string[];
  onMessageUser: (userId: string) => Promise<void>;
}

export function MemberView({
  self,
  users,
  onlineUserIds,
  onMessageUser,
}: MemberViewProps) {
  const [search, setSearch] = useState('');
  const onlineSet = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);

  const directory = useMemo(() => {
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

  return (
    <div className="wa-scroll flex-1 overflow-y-auto bg-white sm:bg-[#F0F2F5]">
      <div className="mx-auto max-w-3xl sm:px-4 sm:py-5">
        <section className="overflow-hidden bg-white sm:rounded-xl sm:border sm:border-[#E9EDEF] sm:shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E9EDEF] px-4 py-3">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-[#008069]" aria-hidden="true" />
              <div>
                <h2 className="text-[17px] font-semibold text-[#111B21]">
                  People ({directory.length})
                </h2>
                <p className="text-[12px] text-[#667781]">
                  Joined Padmini Chat users
                </p>
              </div>
            </div>
            <div className="relative w-full sm:w-60">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667781]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or number"
                className="h-10 w-full rounded-lg bg-[#F0F2F5] pl-9 pr-3 text-[16px] text-[#111B21] placeholder:text-[#667781] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#008069] sm:h-9 sm:text-[13px]"
              />
            </div>
          </div>

          <div className="divide-y divide-[#F0F2F5]">
            {directory.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <Users className="mx-auto h-10 w-10 text-[#8696A0]" aria-hidden="true" />
                <p className="mt-2.5 text-[15px] font-semibold text-[#111B21]">
                  {users.length <= 1 ? 'No other users have joined yet' : 'No matching users found'}
                </p>
                <p className="mt-1 text-[13px] text-[#667781]">
                  {users.length <= 1
                    ? 'When new users create a Padmini Chat account, they will appear here live.'
                    : 'Try searching a different name or 10-digit number.'}
                </p>
              </div>
            ) : (
              directory.map((user) => {
                const isOnline = onlineSet.has(user.id);
                return (
                  <div
                    key={user.id}
                    className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#F7F9F8]"
                  >
                    <div className="relative shrink-0">
                      <Avatar src={user.avatar} name={user.name} size="lg" />
                      {isOnline && (
                        <span
                          aria-label="Online"
                          className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-white bg-[#00A884]"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-[15px] font-semibold text-[#111B21]">{user.name}</p>
                        {isOnline && (
                          <span className="shrink-0 text-[11px] font-semibold text-[#008069]">
                            Online
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[12px] text-[#54656F] tabular-nums">
                        {formatPhone(user.phone)}
                      </p>
                      <p className="truncate text-[12px] text-[#667781]">{user.about}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onMessageUser(user.id)}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[#E7F8EE] px-3.5 text-[12px] font-semibold text-[#008069] transition-colors hover:bg-[#008069] hover:text-white"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Message
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
