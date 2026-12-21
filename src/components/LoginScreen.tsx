import { useState, type FormEvent } from 'react';
import {
  Briefcase,
  Camera,
  Check,
  LogIn,
  MessageSquare,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { ImageCropModal } from './ImageCropModal';
import {
  TABLES,
  WORK_ROLES,
  formatMemberLocationLong,
  formatRoleLabel,
  isExecutiveRole,
  makeWorkSlotId,
  validateMemberName,
} from '../utils/chatLogic';
import type { LoginTab, MemberEntry, WorkRole } from '../types';

interface LoginScreenProps {
  authMode: 'unauthenticated' | 'setup_profile';
  googleDisplayName?: string;
  googleEmail?: string;
  existingSlotMembers?: Record<string, MemberEntry>;
  onGoogleSignIn: () => Promise<void>;
  onSubmitProfile: (data: {
    name: string;
    role: WorkRole;
    table: number;
    avatar: string;
  }) => Promise<void>;
  onCreatePreviewAccount: (data: {
    name: string;
    role: WorkRole;
    table: number;
    avatar: string;
  }) => void;
  onLoginPreviewAccount: (member: MemberEntry) => void;
  onSignOut?: () => void;
  busy?: boolean;
  error?: string;
}

export function LoginScreen({
  authMode,
  googleDisplayName = '',
  googleEmail = '',
  existingSlotMembers = {},
  onGoogleSignIn,
  onSubmitProfile,
  onCreatePreviewAccount,
  onLoginPreviewAccount,
  onSignOut,
  busy = false,
  error = '',
}: LoginScreenProps) {
  const [tab, setTab] = useState<LoginTab>('login');
  const [role, setRole] = useState<WorkRole>('founder');
  const [table, setTable] = useState<number>(15);
  const [name, setName] = useState<string>(googleDisplayName || '');
  const [avatar, setAvatar] = useState<string>('');
  const [cropOpen, setCropOpen] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string>('');

  const isExec = isExecutiveRole(role);
  const effectiveTable = isExec ? 0 : table;
  const selectedSlotId = makeWorkSlotId(role, effectiveTable);
  const matchedAccount = existingSlotMembers[selectedSlotId] ?? null;

  const handleTabSwitch = (nextTab: LoginTab) => {
    setTab(nextTab);
    setLocalError('');
  };

  const handleRoleChange = (nextRole: WorkRole) => {
    setRole(nextRole);
    setLocalError('');
    // Pick first registered table when switching to manager/employee in Login mode for instant preview
    if (tab === 'login' && !isExecutiveRole(nextRole)) {
      const currentKey = makeWorkSlotId(nextRole, table);
      if (!existingSlotMembers[currentKey]) {
        const firstMatch = Object.values(existingSlotMembers)
          .filter((m) => m.role === nextRole && m.table >= 1)
          .sort((a, b) => a.table - b.table)[0];
        if (firstMatch) {
          setTable(firstMatch.table);
        }
      }
    }
  };

  const handleTableChange = (nextTable: number) => {
    setTable(nextTable);
    setLocalError('');
  };

  const handleCreateOrSetupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError('');

    const trimmedName = name.trim();
    const nameErr = validateMemberName(trimmedName);
    if (nameErr) {
      setLocalError(nameErr);
      return;
    }

    if (authMode === 'setup_profile') {
      await onSubmitProfile({
        name: trimmedName,
        role,
        table: effectiveTable,
        avatar,
      });
      return;
    }

    if (matchedAccount) {
      setLocalError(
        `${formatMemberLocationLong(role, effectiveTable)} is already created (${matchedAccount.name}). Switch to Login Account.`,
      );
      return;
    }

    try {
      onCreatePreviewAccount({
        name: trimmedName,
        role,
        table: effectiveTable,
        avatar,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create account.';
      setLocalError(
        msg.startsWith('SLOT_OCCUPIED:')
          ? `Already registered to ${msg.split(':')[1] || 'another member'}. Switch to Login Account.`
          : msg,
      );
    }
  };

  const handleAgreeLogin = () => {
    setLocalError('');
    if (!matchedAccount) {
      setLocalError(
        isExec
          ? `No ${formatRoleLabel(role)} account found yet. Create one first.`
          : `No ${formatRoleLabel(role)} account found for Table ${table}.`,
      );
      return;
    }
    onLoginPreviewAccount(matchedAccount);
  };

  const shownError = localError || error;
  const isSetupMode = authMode === 'setup_profile';

  return (
    <div className="min-h-screen bg-[#F4F2EE]">
      {/* LinkedIn-style brand bar */}
      <header className="border-b border-[#E0DFDC] bg-white">
        <div className="mx-auto flex h-[46px] max-w-[1128px] items-center justify-between px-3 sm:h-[54px] sm:px-6">
          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap sm:gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-[4px] bg-[#0A66C2] text-base font-bold tracking-tight text-white sm:h-8 sm:w-8 sm:text-lg">
              P
            </div>
            <span className="text-[16px] font-bold tracking-tight text-[#0A66C2] sm:text-xl">
              Padmini Chat
            </span>
          </div>
          {isSetupMode && onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="rounded-full px-3 py-1 text-xs font-semibold text-[#5E5E5E] transition-colors hover:bg-[#F4F2EE] hover:text-[#191919] sm:px-3.5 sm:py-1.5 sm:text-sm"
            >
              Sign out
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto grid max-w-[1128px] items-center gap-5 px-3 py-4 sm:gap-8 sm:px-6 sm:py-8 lg:grid-cols-12 lg:py-12">
        {/* Left editorial welcome (below card on mobile) */}
        <section className="order-2 lg:order-1 lg:col-span-6">
          <h1 className="max-w-xl text-xl font-semibold leading-snug tracking-tight text-[#191919] sm:text-3xl lg:text-[40px] lg:leading-tight">
            Internal team messaging by role and table.
          </h1>
          <p className="mt-2 max-w-lg text-[13px] leading-relaxed text-[#5E5E5E] sm:mt-4 sm:text-base">
            Connect Founder, CEO, HR, Managers, and Employees instantly in one workspace.
            Built for fast discussions, group rooms, avatar seen receipts, and automatic
            10-minute chat cleanup.
          </p>

          <dl className="mt-4 space-y-2.5 border-t border-[#E0DFDC] pt-4 sm:mt-7 sm:space-y-4 sm:pt-6">
            <div className="flex items-start gap-2.5 sm:gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#E0DFDC] bg-white text-[#0A66C2] sm:h-9 sm:w-9">
                <Briefcase className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
              </div>
              <div>
                <dt className="text-[13px] font-semibold text-[#191919] sm:text-sm">
                  Role-Based Access &amp; Photo Verification
                </dt>
                <dd className="text-xs text-[#5E5E5E] sm:text-sm">
                  Founder, CEO, and HR sign in with no table number. Managers and Employees verify their photo by table before agreeing to enter.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-2.5 sm:gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#E0DFDC] bg-white text-[#0A66C2] sm:h-9 sm:w-9">
                <MessageSquare className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
              </div>
              <div>
                <dt className="text-[13px] font-semibold text-[#191919] sm:text-sm">
                  Fast Direct &amp; Group Messaging
                </dt>
                <dd className="text-xs text-[#5E5E5E] sm:text-sm">
                  Real-time rooms with live seen avatar indicators under every message.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-2.5 sm:gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#E0DFDC] bg-white text-[#0A66C2] sm:h-9 sm:w-9">
                <ShieldCheck className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
              </div>
              <div>
                <dt className="text-[13px] font-semibold text-[#191919] sm:text-sm">
                  10-Minute Auto-Delete · Spark Plan Friendly
                </dt>
                <dd className="text-xs text-[#5E5E5E] sm:text-sm">
                  Messages clear automatically every 10 minutes with minimal Firebase reads and writes.
                </dd>
              </div>
            </div>
          </dl>
        </section>

        {/* Right Card: 2 Modes (Login Account / Create Account) */}
        <section className="order-1 lg:order-2 lg:col-span-6 lg:flex lg:justify-end">
          <div className="mx-auto w-full max-w-[430px] overflow-hidden rounded-lg border border-[#E0DFDC] bg-white shadow-sm lg:mx-0">
            {/* 2-Mode Switcher */}
            {!isSetupMode && (
              <div
                className="grid grid-cols-2 border-b border-[#E0DFDC] bg-[#FAFAF8]"
                role="tablist"
                aria-label="Account mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'login'}
                  onClick={() => handleTabSwitch('login')}
                  className={`relative flex min-h-[42px] items-center justify-center gap-1.5 px-3 text-[13px] font-semibold transition-colors sm:min-h-[46px] sm:text-sm ${
                    tab === 'login'
                      ? 'bg-white text-[#0A66C2]'
                      : 'text-[#5E5E5E] hover:bg-[#F4F2EE] hover:text-[#191919]'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                  <span>Login Account</span>
                  {tab === 'login' && (
                    <span className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#0A66C2]" />
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'create'}
                  onClick={() => handleTabSwitch('create')}
                  className={`relative flex min-h-[42px] items-center justify-center gap-1.5 px-3 text-[13px] font-semibold transition-colors sm:min-h-[46px] sm:text-sm ${
                    tab === 'create'
                      ? 'bg-white text-[#0A66C2]'
                      : 'text-[#5E5E5E] hover:bg-[#F4F2EE] hover:text-[#191919]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                  <span>Create Account</span>
                  {tab === 'create' && (
                    <span className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#0A66C2]" />
                  )}
                </button>
              </div>
            )}

            <div className="p-4 sm:p-6">
              <h2 className="text-[17px] font-semibold text-[#191919] sm:text-xl">
                {isSetupMode
                  ? 'Complete your work profile'
                  : tab === 'login'
                    ? 'Login to Padmini Chat'
                    : 'Create your account'}
              </h2>
              <p className="mt-0.5 text-xs text-[#5E5E5E] sm:mt-1 sm:text-sm">
                {isSetupMode
                  ? `Signed in as ${googleEmail}. Select your work role${isExec ? '.' : ' and table number.'}`
                  : tab === 'login'
                    ? 'Select your work role to verify your photo and agree to continue.'
                    : 'Choose your photo, name, and work role to join your team.'}
              </p>

              {/* Work Role Picker (shared by both modes) */}
              <div className="mt-3.5 sm:mt-4">
                <span className="mb-1.5 block text-xs font-semibold text-[#191919] sm:text-sm">
                  Work Role
                </span>
                <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Select work role">
                  {WORK_ROLES.map((r) => {
                    const active = role === r;
                    const label = formatRoleLabel(r);
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => handleRoleChange(r)}
                        aria-pressed={active}
                        className={`min-h-[34px] rounded border px-2 text-xs font-semibold transition-colors sm:min-h-[38px] sm:text-[13px] ${
                          active
                            ? 'border-[#0A66C2] bg-[#0A66C2] text-white'
                            : 'border-[#E0DFDC] bg-white text-[#191919] hover:border-[#0A66C2] hover:bg-[#E8F3FF]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Conditional Table Number (ONLY for Manager & Employee) */}
              {!isExec ? (
                <div className="mt-3 sm:mt-4">
                  <label
                    htmlFor="work-table-select"
                    className="mb-1 block text-xs font-semibold text-[#191919] sm:text-sm"
                  >
                    Table Number <span className="font-normal text-[#5E5E5E]">(1–100)</span>
                  </label>
                  <select
                    id="work-table-select"
                    value={table}
                    onChange={(e) => handleTableChange(Number(e.target.value))}
                    className="min-h-[36px] w-full rounded border border-[#8C8C8C] bg-white px-2.5 text-[13px] text-[#191919] tabular-nums focus:border-[#0A66C2] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[40px] sm:px-3 sm:text-sm"
                  >
                    {TABLES.map((t) => {
                      const occ = existingSlotMembers[makeWorkSlotId(role, t)];
                      return (
                        <option key={t} value={t}>
                          Table {t}
                          {occ ? ` — ${occ.name}` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              ) : (
                <p className="mt-2.5 flex items-center gap-1.5 rounded-md border border-[#DCE6F1] bg-[#F3F8FD] px-2.5 py-1.5 text-[11.5px] font-medium text-[#0A66C2] sm:mt-3 sm:text-xs">
                  <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  No table number needed for {formatRoleLabel(role)}.
                </p>
              )}

              {/* MODE: LOGIN ACCOUNT (Photo Verification + Agree button) */}
              {!isSetupMode && tab === 'login' && (
                <div className="mt-3.5 space-y-3 sm:mt-4 sm:space-y-3.5">
                  {matchedAccount ? (
                    <div className="rounded-lg border border-[#DCE6F1] bg-[#FAFCFF] p-3.5 text-center sm:p-4">
                      <p className="mb-2 text-[11px] font-semibold tracking-wide text-[#0A66C2] uppercase">
                        Verify Your Photo
                      </p>
                      <div className="flex justify-center">
                        <Avatar
                          src={matchedAccount.avatar}
                          name={matchedAccount.name}
                          size="xl"
                          className="h-20 w-20 border-[3px] border-white shadow-md sm:h-24 sm:w-24"
                        />
                      </div>
                      <h3 className="mt-2.5 text-[16px] font-semibold text-[#191919] sm:text-lg">
                        {matchedAccount.name}
                      </h3>
                      <p className="text-xs font-medium text-[#5E5E5E] tabular-nums sm:text-[13px]">
                        {formatMemberLocationLong(matchedAccount.role, matchedAccount.table)}
                      </p>

                      <button
                        type="button"
                        onClick={handleAgreeLogin}
                        disabled={busy}
                        className="mt-3.5 flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full bg-[#0A66C2] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#004182] disabled:bg-[#B8CBE0] sm:min-h-[42px] sm:text-sm"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                        Agree &amp; Login
                      </button>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-[#C7C5C0] bg-[#FAFAF8] p-4 text-center">
                      <p className="text-[13px] font-medium text-[#191919]">
                        No {formatRoleLabel(role)} account found
                        {!isExec ? ` for Table ${table}` : ''}.
                      </p>
                      <p className="mt-1 text-xs text-[#5E5E5E]">
                        Create this account first to upload a photo and join chat.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleTabSwitch('create')}
                        className="mt-3 inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full border border-[#0A66C2] px-4 text-xs font-semibold text-[#0A66C2] transition-colors hover:bg-[#E8F3FF]"
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        Create {formatRoleLabel(role)} Account
                      </button>
                    </div>
                  )}

                  {shownError && (
                    <p
                      role="alert"
                      className="rounded border border-[#E5B8B4] bg-[#FDF3F2] px-2.5 py-1.5 text-xs text-[#B24020]"
                    >
                      {shownError}
                    </p>
                  )}
                </div>
              )}

              {/* MODE: CREATE ACCOUNT OR GOOGLE SETUP PROFILE */}
              {(isSetupMode || tab === 'create') && (
                <form
                  onSubmit={(e) => void handleCreateOrSetupSubmit(e)}
                  className="mt-3.5 space-y-3 sm:mt-4 sm:space-y-3.5"
                >
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setCropOpen(true)}
                      aria-label="Upload and crop profile photo"
                      className="group relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2]"
                    >
                      <Avatar
                        src={avatar}
                        name={name || formatRoleLabel(role)}
                        size="lg"
                        className="h-13 w-13 sm:h-14 sm:w-14"
                      />
                      <span className="absolute right-0 bottom-0 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-[#0A66C2] text-white transition-transform group-hover:scale-105 sm:h-6 sm:w-6">
                        <Camera className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                      </span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor="create-member-name"
                        className="mb-1 block text-xs font-semibold text-[#191919] sm:text-sm"
                      >
                        Full Name
                      </label>
                      <input
                        id="create-member-name"
                        type="text"
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          setLocalError('');
                        }}
                        placeholder="e.g. Priya Patel"
                        maxLength={60}
                        className="min-h-[36px] w-full rounded border border-[#8C8C8C] bg-white px-2.5 text-[13px] text-[#191919] placeholder:text-[#767676] focus:border-[#0A66C2] focus:outline-none focus:ring-1 focus:ring-[#0A66C2] sm:min-h-[40px] sm:px-3 sm:text-sm"
                      />
                    </div>
                  </div>

                  {shownError && (
                    <p
                      role="alert"
                      className="rounded border border-[#E5B8B4] bg-[#FDF3F2] px-2.5 py-1.5 text-xs text-[#B24020]"
                    >
                      {shownError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full bg-[#0A66C2] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#004182] disabled:bg-[#B8CBE0] sm:min-h-[42px] sm:text-sm"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {isSetupMode
                      ? busy
                        ? 'Saving Profile…'
                        : `Save & Enter (${formatMemberLocationLong(role, effectiveTable)})`
                      : `Create Account (${formatMemberLocationLong(role, effectiveTable)})`}
                  </button>
                </form>
              )}

              {/* Google Sign-In for Live Firebase Cloud Sync */}
              {!isSetupMode && (
                <>
                  <div className="my-3.5 flex items-center gap-2.5 text-[11px] text-[#5E5E5E] sm:my-4 sm:text-xs">
                    <span className="h-px flex-1 bg-[#E0DFDC]" />
                    <span>or live cloud sync</span>
                    <span className="h-px flex-1 bg-[#E0DFDC]" />
                  </div>
                  <button
                    type="button"
                    onClick={() => void onGoogleSignIn()}
                    disabled={busy}
                    className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-full border border-[#0A66C2] bg-white px-4 text-[13px] font-semibold text-[#0A66C2] transition-colors hover:bg-[#E8F3FF] disabled:opacity-60 sm:min-h-[40px] sm:text-sm"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      />
                    </svg>
                    {busy ? 'Connecting…' : 'Sign in with Google'}
                  </button>
                </>
              )}
            </div>
          </div>
        </section>
      </main>

      <ImageCropModal
        isOpen={cropOpen}
        initialImage={avatar}
        onClose={() => setCropOpen(false)}
        onSave={(dataUrl) => setAvatar(dataUrl)}
      />
    </div>
  );
}
