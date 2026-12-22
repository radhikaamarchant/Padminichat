import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { PadminiUser } from '../types';
import {
  createAccount,
  generateNumber,
  loginWithAgree,
  lookupAccounts,
  requestOtp,
  verifyOtp,
} from '../services/api';
import {
  ABOUT_MAX_LENGTH,
  NAME_MAX_LENGTH,
  formatPhone,
  validateMemberName,
} from '../utils/chatLogic';
import { Avatar } from './Avatar';
import { ImageCropModal } from './ImageCropModal';

interface LoginScreenProps {
  onAuthenticated: (user: PadminiUser, sessionToken?: string) => void;
}

type AuthMode = 'login' | 'create';
type SignupStep = 1 | 2 | 3;

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');

  // --- Login state ---
  const [searchQuery, setSearchQuery] = useState('');
  const [lookupResults, setLookupResults] = useState<PadminiUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [selectedUser, setSelectedUser] = useState<PadminiUser | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState('');

  // --- Create Account state ---
  const [step, setStep] = useState<SignupStep>(1);
  const [generatedPhone, setGeneratedPhone] = useState('');
  const [generatingPhone, setGeneratingPhone] = useState(false);
  const [confirmedPhone, setConfirmedPhone] = useState(false);

  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpStatus, setOtpStatus] = useState<'idle' | 'requesting' | 'filling' | 'verifying' | 'verified' | 'error'>('idle');
  const [verifiedToken, setVerifiedToken] = useState('');
  const [otpError, setOtpError] = useState('');

  const [name, setName] = useState('');
  const [about, setAbout] = useState('Hey there! I am using Padmini Chat.');
  const [avatar, setAvatar] = useState('');
  const [cropOpen, setCropOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const otpTimersRef = useRef<number[]>([]);

  const clearOtpTimers = () => {
    for (const id of otpTimersRef.current) {
      window.clearTimeout(id);
    }
    otpTimersRef.current = [];
  };

  useEffect(() => {
    return () => clearOtpTimers();
  }, []);

  // Load a fresh 10-digit number when switching to Create Account
  const loadFreshNumber = async () => {
    setGeneratingPhone(true);
    setCreateError('');
    setConfirmedPhone(false);
    try {
      const res = await generateNumber();
      setGeneratedPhone(res.phone);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not generate a number. Please try again.');
    } finally {
      setGeneratingPhone(false);
    }
  };

  useEffect(() => {
    if (mode === 'create' && !generatedPhone) {
      void loadFreshNumber();
    }
  }, [mode, generatedPhone]);

  // Debounced lookup for Login tab
  useEffect(() => {
    if (mode !== 'login') return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setLookupResults([]);
      setHasSearched(false);
      setSelectedUser(null);
      setSearching(false);
      setLoginError('');
      return;
    }

    let cancelled = false;
    setSearching(true);
    setLoginError('');
    const timer = window.setTimeout(async () => {
      try {
        const res = await lookupAccounts(trimmed);
        if (cancelled) return;
        setLookupResults(res.users);
        setHasSearched(true);
        // Auto-select if exact single match so "Agree you?" shows right away
        if (res.users.length === 1) {
          setSelectedUser(res.users[0]);
        } else if (selectedUser && !res.users.some((u) => u.id === selectedUser.id)) {
          setSelectedUser(null);
        }
      } catch (err) {
        if (cancelled) return;
        setLoginError(err instanceof Error ? err.message : 'Search failed.');
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAgreeLogin = async (user: PadminiUser) => {
    setLoggingIn(true);
    setLoginError('');
    try {
      const res = await loginWithAgree(user.id);
      onAuthenticated(res.user, res.sessionToken);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed. Please try again.');
    } finally {
      setLoggingIn(false);
    }
  };

  // Step 1 -> Step 2: Request & auto-fill OTP
  const startAutoOtp = async () => {
    if (!generatedPhone || !confirmedPhone) return;
    clearOtpTimers();
    setStep(2);
    setOtpDigits(['', '', '', '', '', '']);
    setOtpStatus('requesting');
    setOtpError('');
    setVerifiedToken('');

    try {
      const { challengeId, autoOtp } = await requestOtp(generatedPhone);
      setOtpStatus('filling');
      const digits = autoOtp.padStart(6, '0').slice(0, 6).split('');

      digits.forEach((digit, idx) => {
        const t = window.setTimeout(() => {
          setOtpDigits((prev) => {
            const next = [...prev];
            next[idx] = digit;
            return next;
          });
        }, 120 * (idx + 1));
        otpTimersRef.current.push(t);
      });

      const verifyTimer = window.setTimeout(async () => {
        setOtpStatus('verifying');
        try {
          const verified = await verifyOtp(challengeId, autoOtp);
          setVerifiedToken(verified.verifiedToken);
          setOtpStatus('verified');
        } catch (err) {
          setOtpStatus('error');
          setOtpError(err instanceof Error ? err.message : 'OTP verification failed.');
        }
      }, 120 * 6 + 220);
      otpTimersRef.current.push(verifyTimer);
    } catch (err) {
      setOtpStatus('error');
      setOtpError(err instanceof Error ? err.message : 'Could not request OTP.');
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateMemberName(name);
    if (validationErr) {
      setCreateError(validationErr);
      return;
    }
    if (!verifiedToken) {
      setCreateError('Please verify your OTP first.');
      setStep(2);
      return;
    }

    setCreating(true);
    setCreateError('');
    try {
      const res = await createAccount({
        verifiedToken,
        name: name.trim(),
        avatar,
        about: about.trim(),
      });
      onAuthenticated(res.user, res.sessionToken);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not create account.');
    } finally {
      setCreating(false);
    }
  };

  const resetToStep1 = () => {
    clearOtpTimers();
    setStep(1);
    setOtpStatus('idle');
    setOtpDigits(['', '', '', '', '', '']);
    setOtpError('');
    setVerifiedToken('');
  };

  return (
    <div className="fixed inset-0 flex flex-col overflow-y-auto bg-[#F0F2F5] wa-scroll">
      {/* Solid NO-BLUR WhatsApp green top backdrop extending into iPhone safe area */}
      <div
        className="w-full shrink-0 bg-[#008069] px-4 pb-28 sm:pb-32"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 20px)' }}
      >
        <div className="mx-auto flex max-w-[440px] items-center gap-2.5 text-white">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15">
            <MessageCircle className="h-5 w-5 text-white" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-[19px] font-semibold tracking-tight leading-tight">Padmini Chat</h1>
            <p className="text-[12px] text-white/85 leading-tight">Fast real-time messaging &amp; status</p>
          </div>
        </div>
      </div>

      {/* Main Card overlapping the solid green header */}
      <main
        className="-mt-20 flex-1 px-3 sm:-mt-24 sm:px-4"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}
      >
        <div className="mx-auto w-full max-w-[440px] overflow-hidden rounded-xl border border-[#E2E8E5] bg-white shadow-sm">
          {/* 2-Mode Switcher */}
          <div className="grid grid-cols-2 border-b border-[#E9EDEF] bg-[#F7F9F8]" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login');
                setCreateError('');
              }}
              className={`min-h-[46px] text-[14px] font-semibold transition-colors border-b-2 ${
                mode === 'login'
                  ? 'border-[#008069] bg-white text-[#008069]'
                  : 'border-transparent text-[#54656F] hover:text-[#111B21]'
              }`}
            >
              Login Account
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'create'}
              onClick={() => {
                setMode('create');
                setLoginError('');
              }}
              className={`min-h-[46px] text-[14px] font-semibold transition-colors border-b-2 ${
                mode === 'create'
                  ? 'border-[#008069] bg-white text-[#008069]'
                  : 'border-transparent text-[#54656F] hover:text-[#111B21]'
              }`}
            >
              Create Account
            </button>
          </div>

          <div className="p-4 sm:p-6">
            {/* ---------------- LOGIN MODE ---------------- */}
            {mode === 'login' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-[17px] font-semibold text-[#111B21]">Welcome back</h2>
                  <p className="mt-1 text-[13px] text-[#667781]">
                    Enter your name or 10-digit Padmini number to continue.
                  </p>
                </div>

                <div>
                  <label htmlFor="login-lookup-input" className="block text-[12px] font-medium text-[#54656F] mb-1.5">
                    Name or 10-digit Number
                  </label>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667781]"
                      aria-hidden="true"
                    />
                    <input
                      id="login-lookup-input"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="e.g. Priya or 9000100001"
                      autoComplete="off"
                      className="h-11 w-full rounded-lg border border-[#D1D7DB] bg-[#F7F9F8] pl-9 pr-9 text-[14px] text-[#111B21] placeholder:text-[#8696A0] focus:border-[#008069] focus:bg-white focus:outline-none"
                    />
                    {searching && (
                      <Loader2
                        className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#008069]"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                </div>

                {loginError && (
                  <p className="rounded-lg border border-[#F2C7C3] bg-[#FDF3F2] px-3 py-2 text-[12px] text-[#B24020]" role="alert">
                    {loginError}
                  </p>
                )}

                {/* Results list */}
                {hasSearched && lookupResults.length === 0 && !searching && (
                  <div className="rounded-lg border border-[#E9EDEF] bg-[#F7F9F8] px-4 py-5 text-center">
                    <p className="text-[13px] font-medium text-[#111B21]">No matching account found</p>
                    <p className="mt-1 text-[12px] text-[#667781]">
                      Try another name/number or create a new Padmini account.
                    </p>
                    <button
                      type="button"
                      onClick={() => setMode('create')}
                      className="mt-3 inline-flex h-9 items-center rounded-full bg-[#008069] px-4 text-[13px] font-semibold text-white hover:bg-[#006654]"
                    >
                      Create Padmini Account
                    </button>
                  </div>
                )}

                {lookupResults.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#667781]">
                      Select your account
                    </p>
                    <div className="divide-y divide-[#E9EDEF] overflow-hidden rounded-lg border border-[#E9EDEF]">
                      {lookupResults.map((user) => {
                        const isSelected = selectedUser?.id === user.id;
                        return (
                          <button
                            key={user.id}
                            type="button"
                            onClick={() => setSelectedUser(user)}
                            className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                              isSelected ? 'bg-[#E7F8EE]' : 'bg-white hover:bg-[#F5F6F6]'
                            }`}
                          >
                            <Avatar src={user.avatar} name={user.name} size="md" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[14px] font-semibold text-[#111B21]">{user.name}</p>
                              <p className="text-[12px] text-[#667781] tabular-nums">{formatPhone(user.phone)}</p>
                            </div>
                            {isSelected && (
                              <CheckCircle2 className="h-5 w-5 shrink-0 text-[#008069]" aria-hidden="true" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Agree you? confirmation card */}
                {selectedUser && (
                  <div className="rounded-xl border border-[#BCE3CE] bg-[#F2FBF6] p-4 text-center">
                    <div className="mx-auto flex justify-center">
                      <Avatar src={selectedUser.avatar} name={selectedUser.name} size="xl" />
                    </div>
                    <h3 className="mt-2.5 text-[16px] font-semibold text-[#111B21]">{selectedUser.name}</h3>
                    <p className="text-[13px] text-[#54656F] tabular-nums">{formatPhone(selectedUser.phone)}</p>
                    <p className="mt-2.5 text-[14px] font-semibold text-[#005C4B]">Agree you?</p>
                    <button
                      type="button"
                      disabled={loggingIn}
                      onClick={() => handleAgreeLogin(selectedUser)}
                      className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#008069] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#006654] disabled:opacity-60"
                    >
                      {loggingIn ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserCheck className="h-4 w-4" aria-hidden="true" />
                      )}
                      Yes, Agree &amp; Login
                    </button>
                  </div>
                )}

                {!searchQuery.trim() && (
                  <div className="rounded-lg border border-[#E9EDEF] bg-[#F7F9F8] px-3.5 py-3 text-[12px] text-[#54656F]">
                    Just search your name or 10-digit Padmini number and confirm to open your chats.
                  </div>
                )}
              </div>
            )}

            {/* ---------------- CREATE ACCOUNT MODE ---------------- */}
            {mode === 'create' && (
              <div className="space-y-4">
                {/* Step indicator */}
                <div className="flex items-center justify-between gap-2 pb-1">
                  {[
                    { num: 1, label: 'Number' },
                    { num: 2, label: 'OTP' },
                    { num: 3, label: 'Profile' },
                  ].map((item, idx) => {
                    const active = step === item.num;
                    const done = step > item.num;
                    return (
                      <div key={item.num} className="flex flex-1 items-center gap-2">
                        <div
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                            done
                              ? 'bg-[#008069] text-white'
                              : active
                                ? 'bg-[#00A884] text-white'
                                : 'bg-[#E9EDEF] text-[#667781]'
                          }`}
                        >
                          {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : item.num}
                        </div>
                        <span
                          className={`text-[12px] font-medium ${
                            active || done ? 'text-[#111B21]' : 'text-[#667781]'
                          }`}
                        >
                          {item.label}
                        </span>
                        {idx < 2 && (
                          <div className={`h-0.5 flex-1 rounded ${done ? 'bg-[#008069]' : 'bg-[#E9EDEF]'}`} />
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* STEP 1: Auto-generated 10-digit number */}
                {step === 1 && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-[17px] font-semibold text-[#111B21]">Create Padmini Account</h2>
                      <p className="mt-1 text-[13px] text-[#667781]">
                        Your unique 10-digit Padmini number is generated automatically.
                      </p>
                    </div>

                    <div className="rounded-xl border border-[#BCE3CE] bg-[#F2FBF6] p-4 text-center">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#005C4B]">
                        Your 10-Digit Padmini Number
                      </p>
                      <div className="mt-2 flex items-center justify-center gap-2">
                        {generatingPhone ? (
                          <Loader2 className="h-6 w-6 animate-spin text-[#008069]" aria-hidden="true" />
                        ) : (
                          <span
                            className="text-[26px] font-bold tracking-wider text-[#111B21] tabular-nums"
                            data-testid="generated-phone"
                          >
                            {generatedPhone ? formatPhone(generatedPhone) : '----- -----'}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={loadFreshNumber}
                        disabled={generatingPhone}
                        className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-[#BCE3CE] bg-white px-3 py-1.5 text-[12px] font-medium text-[#008069] hover:bg-[#E7F8EE] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${generatingPhone ? 'animate-spin' : ''}`} aria-hidden="true" />
                        Generate New Number
                      </button>
                    </div>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#E9EDEF] bg-[#F7F9F8] p-3">
                      <input
                        type="checkbox"
                        checked={confirmedPhone}
                        onChange={(e) => setConfirmedPhone(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-[#8696A0] accent-[#008069]"
                      />
                      <span className="text-[13px] text-[#111B21]">
                        I confirm this 10-digit number as my Padmini Chat account ID.
                      </span>
                    </label>

                    {createError && (
                      <p className="rounded-lg border border-[#F2C7C3] bg-[#FDF3F2] px-3 py-2 text-[12px] text-[#B24020]" role="alert">
                        {createError}
                      </p>
                    )}

                    <button
                      type="button"
                      disabled={!generatedPhone || !confirmedPhone || generatingPhone}
                      onClick={startAutoOtp}
                      className="flex h-11 w-full items-center justify-center rounded-full bg-[#008069] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#006654] disabled:bg-[#9DC7BF]"
                    >
                      Confirm &amp; Get OTP
                    </button>
                  </div>
                )}

                {/* STEP 2: Auto OTP Verification */}
                {step === 2 && (
                  <div className="space-y-4">
                    <button
                      type="button"
                      onClick={resetToStep1}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[#54656F] hover:text-[#111B21]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      Change number
                    </button>

                    <div className="text-center">
                      <h2 className="text-[17px] font-semibold text-[#111B21]">OTP Verification</h2>
                      <p className="mt-1 text-[13px] text-[#667781] tabular-nums">
                        Auto-verifying {formatPhone(generatedPhone)}
                      </p>
                    </div>

                    <div className="flex justify-center gap-2" aria-label="6 digit OTP code">
                      {otpDigits.map((digit, i) => (
                        <div
                          key={i}
                          className={`flex h-12 w-10 items-center justify-center rounded-lg border-2 text-[20px] font-bold tabular-nums transition-all ${
                            otpStatus === 'verified'
                              ? 'border-[#008069] bg-[#E7F8EE] text-[#005C4B]'
                              : digit
                                ? 'border-[#00A884] bg-white text-[#111B21]'
                                : 'border-[#D1D7DB] bg-[#F7F9F8] text-[#8696A0]'
                          }`}
                        >
                          {digit || '•'}
                        </div>
                      ))}
                    </div>

                    {otpStatus === 'verified' ? (
                      <div className="flex items-center justify-center gap-2 rounded-lg border border-[#BCE3CE] bg-[#E7F8EE] px-4 py-2.5 text-[14px] font-semibold text-[#005C4B]">
                        <ShieldCheck className="h-5 w-5 text-[#008069]" aria-hidden="true" />
                        OTP Verified ✓
                      </div>
                    ) : otpStatus === 'error' ? (
                      <div className="rounded-lg border border-[#F2C7C3] bg-[#FDF3F2] px-3 py-2 text-center text-[12px] text-[#B24020]" role="alert">
                        {otpError}
                      </div>
                    ) : (
                      <div className="flex items-center justify-center gap-2 text-[13px] text-[#54656F]">
                        <Loader2 className="h-4 w-4 animate-spin text-[#008069]" aria-hidden="true" />
                        <span>
                          {otpStatus === 'requesting'
                            ? 'Sending automatic OTP…'
                            : otpStatus === 'verifying'
                              ? 'Verifying code…'
                              : 'Auto-filling OTP…'}
                        </span>
                      </div>
                    )}

                    {otpStatus === 'error' ? (
                      <button
                        type="button"
                        onClick={startAutoOtp}
                        className="flex h-11 w-full items-center justify-center rounded-full bg-[#008069] px-5 text-[14px] font-semibold text-white hover:bg-[#006654]"
                      >
                        Retry Auto OTP
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={otpStatus !== 'verified'}
                        onClick={() => {
                          setCreateError('');
                          setStep(3);
                        }}
                        className="flex h-11 w-full items-center justify-center rounded-full bg-[#008069] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#006654] disabled:bg-[#9DC7BF]"
                      >
                        Next · Setup Profile
                      </button>
                    )}
                  </div>
                )}

                {/* STEP 3: Photo & Name */}
                {step === 3 && (
                  <form onSubmit={handleCreateSubmit} className="space-y-4">
                    <div className="text-center">
                      <h2 className="text-[17px] font-semibold text-[#111B21]">Profile Info</h2>
                      <p className="mt-1 text-[13px] text-[#667781]">
                        Add your photo and name to start chatting.
                      </p>
                    </div>

                    <div className="flex flex-col items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCropOpen(true)}
                        className="group relative rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008069]"
                        aria-label="Upload and crop profile photo"
                      >
                        <Avatar src={avatar} name={name || 'You'} size="2xl" />
                        <span className="absolute right-0 bottom-0 flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-[#008069] text-white shadow">
                          <Camera className="h-4 w-4" aria-hidden="true" />
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCropOpen(true)}
                        className="text-[12px] font-medium text-[#008069] hover:underline"
                      >
                        {avatar ? 'Change & crop photo' : 'Upload profile photo (optional)'}
                      </button>
                    </div>

                    <div>
                      <label htmlFor="signup-name-input" className="block text-[12px] font-medium text-[#54656F] mb-1">
                        Your Name
                      </label>
                      <input
                        id="signup-name-input"
                        type="text"
                        required
                        maxLength={NAME_MAX_LENGTH}
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          if (createError) setCreateError('');
                        }}
                        placeholder="Enter your name"
                        className="h-11 w-full rounded-lg border border-[#D1D7DB] bg-white px-3 text-[14px] text-[#111B21] placeholder:text-[#8696A0] focus:border-[#008069] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="signup-about-input" className="block text-[12px] font-medium text-[#54656F] mb-1">
                        About (optional)
                      </label>
                      <input
                        id="signup-about-input"
                        type="text"
                        maxLength={ABOUT_MAX_LENGTH}
                        value={about}
                        onChange={(e) => setAbout(e.target.value)}
                        placeholder="Hey there! I am using Padmini Chat."
                        className="h-10 w-full rounded-lg border border-[#D1D7DB] bg-white px-3 text-[13px] text-[#111B21] placeholder:text-[#8696A0] focus:border-[#008069] focus:outline-none"
                      />
                    </div>

                    <div className="rounded-lg border border-[#E9EDEF] bg-[#F7F9F8] px-3 py-2 text-center text-[12px] text-[#54656F] tabular-nums">
                      Verified ID: <strong className="text-[#005C4B]">{formatPhone(generatedPhone)}</strong>
                    </div>

                    {createError && (
                      <p className="rounded-lg border border-[#F2C7C3] bg-[#FDF3F2] px-3 py-2 text-[12px] text-[#B24020]" role="alert">
                        {createError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={creating}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#008069] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#006654] disabled:opacity-60"
                    >
                      {creating && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      Continue to Chat
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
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
