import { useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Info,
  Loader2,
  LogOut,
  Phone,
  User,
} from 'lucide-react';
import type { PadminiUser } from '../types';
import {
  ABOUT_MAX_LENGTH,
  NAME_MAX_LENGTH,
  formatPhone,
  validateMemberName,
} from '../utils/chatLogic';
import { Avatar } from './Avatar';
import { ImageCropModal } from './ImageCropModal';
import { PWAInstallButton } from './PWAInstallButton';

interface ProfileViewProps {
  self: PadminiUser;
  onSaveProfile: (payload: { name: string; avatar: string; about: string }) => Promise<void>;
  onLogout: () => Promise<void>;
}

export function ProfileView({ self, onSaveProfile, onLogout }: ProfileViewProps) {
  const [name, setName] = useState(self.name);
  const [about, setAbout] = useState(self.about);
  const [avatar, setAvatar] = useState(self.avatar);
  const [cropOpen, setCropOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [saveErr, setSaveErr] = useState('');
  const [copied, setCopied] = useState(false);

  const handleCopyPhone = async () => {
    try {
      await navigator.clipboard.writeText(self.phone);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateMemberName(name);
    if (err) {
      setSaveErr(err);
      return;
    }
    setSaving(true);
    setSaveErr('');
    setSaveMsg('');
    try {
      await onSaveProfile({
        name: name.trim(),
        avatar,
        about: about.trim() || 'Hey there! I am using Padmini Chat.',
      });
      setSaveMsg('Profile saved');
      window.setTimeout(() => setSaveMsg(''), 2500);
    } catch (errObj) {
      setSaveErr(errObj instanceof Error ? errObj.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="wa-scroll flex-1 overflow-y-auto bg-[#F0F2F5]">
      <div className="mx-auto max-w-lg px-0 py-0 sm:px-4 sm:py-6">
        <div className="overflow-hidden bg-white shadow-sm sm:rounded-xl sm:border sm:border-[#E9EDEF]">
          {/* Avatar Hero Section */}
          <div className="flex flex-col items-center border-b border-[#E9EDEF] bg-white px-4 py-7">
            <button
              type="button"
              onClick={() => setCropOpen(true)}
              className="relative rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008069]"
              aria-label="Edit profile photo"
            >
              <Avatar src={avatar} name={name || self.name} size="2xl" className="h-32 w-32 text-3xl" />
              <span className="absolute right-1 bottom-1 flex h-10 w-10 items-center justify-center rounded-full border-2 border-white bg-[#008069] text-white shadow">
                <Camera className="h-5 w-5" aria-hidden="true" />
              </span>
            </button>
            <p className="mt-3 text-[18px] font-semibold text-[#111B21]">{self.name}</p>
            <p className="mt-0.5 text-[13px] text-[#667781] tabular-nums">{formatPhone(self.phone)}</p>
          </div>

          {/* WhatsApp-style Profile Fields */}
          <form onSubmit={handleSave} className="divide-y divide-[#F0F2F5]">
            <div className="flex items-start gap-3.5 px-5 py-4">
              <User className="mt-2 h-5 w-5 shrink-0 text-[#008069]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <label htmlFor="wa-profile-name" className="block text-[12px] font-medium text-[#008069]">
                  Name
                </label>
                <input
                  id="wa-profile-name"
                  type="text"
                  maxLength={NAME_MAX_LENGTH}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (saveErr) setSaveErr('');
                  }}
                  className="mt-1 w-full border-b border-[#D1D7DB] bg-transparent pb-1.5 text-[16px] text-[#111B21] focus:border-[#008069] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#667781]">
                  This name is visible to all Padmini Chat users.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3.5 px-5 py-4">
              <Info className="mt-2 h-5 w-5 shrink-0 text-[#008069]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <label htmlFor="wa-profile-about" className="block text-[12px] font-medium text-[#008069]">
                  About
                </label>
                <input
                  id="wa-profile-about"
                  type="text"
                  maxLength={ABOUT_MAX_LENGTH}
                  value={about}
                  onChange={(e) => setAbout(e.target.value)}
                  className="mt-1 w-full border-b border-[#D1D7DB] bg-transparent pb-1.5 text-[16px] text-[#111B21] focus:border-[#008069] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-3.5 px-5 py-4">
              <Phone className="h-5 w-5 shrink-0 text-[#008069]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-medium text-[#008069]">Padmini Number</p>
                <p className="mt-0.5 text-[16px] font-semibold text-[#111B21] tabular-nums">
                  {formatPhone(self.phone)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyPhone()}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#E7F8EE] px-3 text-[12px] font-semibold text-[#008069] hover:bg-[#D5F2E1]"
              >
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>

            <div className="space-y-2.5 bg-[#F7F9F8] px-5 py-4">
              {saveErr && (
                <p className="rounded-lg border border-[#F2C7C3] bg-[#FDF3F2] px-3 py-2 text-[12px] text-[#B24020]" role="alert">
                  {saveErr}
                </p>
              )}

              {saveMsg && (
                <p className="flex items-center justify-center gap-1.5 rounded-lg bg-[#E7F8EE] px-3 py-2 text-[13px] font-semibold text-[#005C4B]">
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {saveMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={saving}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#008069] text-[14px] font-semibold text-white hover:bg-[#006654] disabled:opacity-60"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Save Profile
              </button>

              <PWAInstallButton />

              <button
                type="button"
                onClick={() => void onLogout()}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-full border border-[#E2E6EA] bg-white text-[13px] font-semibold text-[#B24020] hover:bg-[#FDF3F2]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Logout
              </button>
            </div>
          </form>
        </div>
      </div>

      <ImageCropModal
        isOpen={cropOpen}
        initialImage={avatar}
        onClose={() => setCropOpen(false)}
        onSave={(dataUrl) => setAvatar(dataUrl)}
      />
    </div>
  );
}
