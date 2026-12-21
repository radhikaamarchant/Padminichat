import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { LogOut, MessageSquare, Users } from 'lucide-react';
import { auth, googleProvider, isQuotaExceededError, testConnection } from './services/firebase';
import {
  addMemberToGroup,
  clearRoomMessages,
  createGroupRoom,
  createOrOpenDmRoom,
  deleteGroupRoom,
  fetchFloorMembers,
  fetchUserProfile,
  markRoomRead,
  saveUserProfileToFirestore,
  sendRoomMessage,
  subscribeRoomMessages,
  subscribeUserRooms,
} from './services/chatStore';
import {
  SAMPLE_AVATARS,
  loadPreviewState,
  previewAddMemberToGroup,
  previewClearMessages,
  previewCreateGroup,
  previewCreateOrOpenDm,
  previewDeleteGroup,
  previewMarkRead,
  previewSaveProfile,
  previewSendMessage,
  subscribePreviewSync,
} from './services/previewStore';
import { Avatar } from './components/Avatar';
import { ChatView } from './components/ChatView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { MemberView } from './components/MemberView';
import { NewGroupModal } from './components/NewGroupModal';
import { formatMemberLocation, isRoomUnread, parseSlotId } from './utils/chatLogic';
import type { AppMode, BackendMode, ChatMessage, ChatRoom, MemberEntry, WorkRole } from './types';

const PREVIEW_SESSION_KEY = 'padmini_preview_session_v2';

function groupMembersByFloor(map: Record<string, MemberEntry>): Record<number, Record<string, MemberEntry>> {
  const byFloor: Record<number, Record<string, MemberEntry>> = {};
  for (const m of Object.values(map)) {
    if (!byFloor[m.floor]) byFloor[m.floor] = {};
    byFloor[m.floor][m.memberId] = m;
  }
  return byFloor;
}

function AppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [backendMode, setBackendMode] = useState<BackendMode | null>(null);
  const [selfProfile, setSelfProfile] = useState<MemberEntry | null>(null);

  const [mode, setMode] = useState<AppMode>('chat');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [selectedFloor, setSelectedFloor] = useState<number>(0);
  const [membersByFloor, setMembersByFloor] = useState<Record<number, Record<string, MemberEntry>>>({});
  const [loadingFloor, setLoadingFloor] = useState<number | null>(null);

  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState('');
  const [newGroupOpen, setNewGroupOpen] = useState(false);

  const loadedFloorsRef = useRef<Set<number>>(new Set());
  const readDebounceRef = useRef<number | null>(null);

  // Startup connection check (mandatory Firebase pattern)
  useEffect(() => {
    void testConnection();
  }, []);

  // Flattened member lookup map across all loaded floors for fast avatar & seen receipt display
  const memberMap = useMemo(() => {
    const map: Record<string, MemberEntry> = {};
    for (const fMap of Object.values(membersByFloor)) {
      for (const m of Object.values(fMap)) {
        map[m.memberId] = m;
      }
    }
    if (selfProfile) {
      map[selfProfile.memberId] = selfProfile;
    }
    return map;
  }, [membersByFloor, selfProfile]);

  const allLoadedMembers = useMemo(
    () =>
      Object.values(memberMap)
        .filter((m) => !selfProfile || m.memberId !== selfProfile.memberId)
        .sort((a, b) => a.floor - b.floor || a.table - b.table),
    [memberMap, selfProfile],
  );

  // Load preview state helper (updates selfProfile only when values change to prevent render loops)
  const refreshPreviewSnapshot = useCallback((currentSlot?: string) => {
    const st = loadPreviewState();
    setMembersByFloor(groupMembersByFloor(st.members));
    const roomList = Object.values(st.rooms).sort(
      (a, b) => (b.lastMessageAtMs || b.updatedAtMs || 0) - (a.lastMessageAtMs || a.updatedAtMs || 0),
    );
    const activeSlot = currentSlot ?? localStorage.getItem(PREVIEW_SESSION_KEY) ?? '';
    const filteredRooms = activeSlot
      ? roomList.filter((r) => r.participantIds.includes(activeSlot))
      : roomList;
    setRooms(filteredRooms);
    if (activeSlot && st.members[activeSlot]) {
      const next = st.members[activeSlot];
      setSelfProfile((prev) => {
        if (
          prev &&
          prev.memberId === next.memberId &&
          prev.name === next.name &&
          prev.role === next.role &&
          prev.floor === next.floor &&
          prev.table === next.table &&
          prev.avatar === next.avatar &&
          prev.updatedAtMs === next.updatedAtMs
        ) {
          return prev;
        }
        return next;
      });
    }
  }, []);

  // Firebase Auth listener + ?autostart=1 support for seamless preview boot
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        setBackendMode('firebase');
        setAuthError('');
        try {
          const profile = await fetchUserProfile(user.uid);
          if (profile) {
            setSelfProfile(profile);
            setSelectedFloor(profile.floor);
          } else {
            setSelfProfile(null);
          }
        } catch (err) {
          setAuthError(
            isQuotaExceededError(err)
              ? 'Firebase daily free quota exceeded. Try again after midnight Pacific.'
              : 'Could not load your profile from Firebase.',
          );
        } finally {
          setAuthReady(true);
        }
      } else {
        // Check saved preview session or ?autostart=1
        const params = new URLSearchParams(window.location.search);
        const autoStart = params.get('autostart') === '1';
        const savedPreviewSlot = localStorage.getItem(PREVIEW_SESSION_KEY);
        if (autoStart || savedPreviewSlot) {
          const st = loadPreviewState();
          const chosenSlot =
            savedPreviewSlot && st.members[savedPreviewSlot] ? savedPreviewSlot : 'WORK_FOUNDER';
          localStorage.setItem(PREVIEW_SESSION_KEY, chosenSlot);
          const profile = st.members[chosenSlot];
          if (profile) {
            setBackendMode('preview');
            setSelfProfile(profile);
            setSelectedFloor(profile.floor);
            refreshPreviewSnapshot(chosenSlot);
            // Default open the seeded team group on desktop so screen is rich & live
            if (window.innerWidth >= 768 && st.rooms['grp_padmini_core']) {
              setActiveRoomId('grp_padmini_core');
            }
          }
        } else {
          setBackendMode(null);
          setSelfProfile(null);
        }
        setAuthReady(true);
      }
    });
    return () => unsubscribe();
  }, [refreshPreviewSnapshot]);

  // Floor directory loader (cached in localStorage, 1 Firestore read per floor)
  const loadFloor = useCallback(
    async (floor: number, forceRefresh = false) => {
      setSelectedFloor(floor);
      if (backendMode === 'preview') {
        refreshPreviewSnapshot(selfProfile?.memberId);
        return;
      }
      if (backendMode !== 'firebase' || !firebaseUser) return;
      if (!forceRefresh && loadedFloorsRef.current.has(floor)) return;

      setLoadingFloor(floor);
      try {
        const members = await fetchFloorMembers(floor, forceRefresh);
        loadedFloorsRef.current.add(floor);
        setMembersByFloor((prev) => ({ ...prev, [floor]: members }));
      } catch (err) {
        setChatError(
          isQuotaExceededError(err)
            ? 'Daily Firebase read quota exceeded. Using cached data.'
            : 'Unable to load floor directory right now.',
        );
      } finally {
        setLoadingFloor((curr) => (curr === floor ? null : curr));
      }
    },
    [backendMode, firebaseUser, refreshPreviewSnapshot, selfProfile?.memberId],
  );

  const selfMemberId = selfProfile?.memberId ?? '';
  const selfFloor = selfProfile?.floor ?? -1;
  const firebaseUid = firebaseUser?.uid ?? '';

  // Load user's own floor once logged in
  useEffect(() => {
    if (!selfMemberId || !backendMode || selfFloor < 0) return;
    if (backendMode === 'firebase') {
      void loadFloor(selfFloor);
    }
  }, [selfMemberId, selfFloor, backendMode, loadFloor]);

  // Subscribe to rooms (Firebase onSnapshot OR Preview BroadcastChannel)
  useEffect(() => {
    if (!selfMemberId || !backendMode) return;

    if (backendMode === 'preview') {
      refreshPreviewSnapshot(selfMemberId);
      const unsub = subscribePreviewSync(() => {
        refreshPreviewSnapshot(selfMemberId);
      });
      return unsub;
    }

    if (!firebaseUid) return;
    const unsub = subscribeUserRooms(
      firebaseUid,
      (liveRooms) => {
        setRooms(liveRooms);
        // Fetch any missing participant floors (1 read per floor, cached) so seen avatars always render!
        const floorsNeeded = new Set<number>();
        for (const r of liveRooms) {
          for (const slotId of r.participantIds) {
            const parsed = parseSlotId(slotId);
            if (parsed && !loadedFloorsRef.current.has(parsed.floor)) {
              floorsNeeded.add(parsed.floor);
            }
          }
        }
        for (const f of floorsNeeded) {
          void loadFloor(f);
        }
      },
      (err) => {
        setChatError(
          isQuotaExceededError(err)
            ? 'Daily Firebase read quota exceeded.'
            : 'Connection error while syncing conversations.',
        );
      },
    );
    return () => unsub();
  }, [backendMode, firebaseUid, selfMemberId, loadFloor, refreshPreviewSnapshot]);

  // Subscribe to messages for ONLY the currently open room (1 rolling doc = minimal reads!)
  useEffect(() => {
    if (!activeRoomId || !selfMemberId || !backendMode) {
      setMessages([]);
      return;
    }

    if (backendMode === 'preview') {
      const syncMessages = () => {
        const st = loadPreviewState();
        setMessages(st.messages[activeRoomId] ?? []);
      };
      syncMessages();
      const unsub = subscribePreviewSync(syncMessages);
      return unsub;
    }

    if (!firebaseUid) return;
    const unsub = subscribeRoomMessages(
      activeRoomId,
      (liveMessages) => {
        setMessages(liveMessages);
      },
      (err) => {
        setChatError(
          isQuotaExceededError(err)
            ? 'Daily Firebase read quota exceeded.'
            : 'Could not sync messages for this room.',
        );
      },
    );
    return () => unsub();
  }, [activeRoomId, backendMode, firebaseUid, selfMemberId]);

  // Debounced, non-redundant read receipt update (skips write if already seen!)
  const activeRoom = useMemo(
    () => rooms.find((r) => r.roomId === activeRoomId) ?? null,
    [rooms, activeRoomId],
  );

  useEffect(() => {
    if (!activeRoom || !selfProfile || messages.length === 0) return;
    const latestMsgTs = messages[messages.length - 1].ts;
    const myLastSeen = activeRoom.readBy[selfProfile.memberId] ?? 0;
    if (myLastSeen >= latestMsgTs) return;

    if (readDebounceRef.current) {
      window.clearTimeout(readDebounceRef.current);
    }
    readDebounceRef.current = window.setTimeout(() => {
      if (backendMode === 'preview') {
        previewMarkRead(activeRoom.roomId, selfProfile.memberId, latestMsgTs);
        refreshPreviewSnapshot(selfProfile.memberId);
      } else if (backendMode === 'firebase') {
        void markRoomRead(activeRoom.roomId, selfProfile.memberId, latestMsgTs).catch(() => {
          // Non-fatal; retried on next view
        });
      }
    }, 450);

    return () => {
      if (readDebounceRef.current) {
        window.clearTimeout(readDebounceRef.current);
      }
    };
  }, [activeRoom, messages, selfProfile, backendMode, refreshPreviewSnapshot]);

  // Unread badge count across rooms
  const unreadRoomCount = useMemo(() => {
    if (!selfProfile) return 0;
    const now = Date.now();
    return rooms.filter(
      (r) => r.roomId !== activeRoomId && isRoomUnread(r, selfProfile.memberId, now),
    ).length;
  }, [rooms, activeRoomId, selfProfile]);

  // Auth & profile handlers
  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAuthError('');
    try {
      localStorage.removeItem(PREVIEW_SESSION_KEY);
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Sign-in popup was closed. Please try again.');
      } else {
        setAuthError('Google sign-in could not complete. Try preview mode or retry.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSubmitFirebaseProfile = async (data: {
    name: string;
    role: WorkRole;
    table: number;
    avatar: string;
  }) => {
    if (!firebaseUser) return;
    setAuthBusy(true);
    setAuthError('');
    try {
      const saved = await saveUserProfileToFirestore({
        uid: firebaseUser.uid,
        name: data.name,
        role: data.role,
        table: data.table,
        avatar: data.avatar,
        previousProfile: selfProfile,
      });
      setSelfProfile(saved);
      setSelectedFloor(saved.floor);
      loadedFloorsRef.current.delete(saved.floor);
      await loadFloor(saved.floor, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save profile.';
      setAuthError(
        msg.startsWith('SLOT_OCCUPIED:')
          ? `That role/table is already taken by ${msg.split(':')[1] || 'another member'}.`
          : msg,
      );
      throw err;
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreatePreviewAccount = (data: {
    name: string;
    role: WorkRole;
    table: number;
    avatar: string;
  }) => {
    const saved = previewSaveProfile({
      name: data.name,
      role: data.role,
      table: data.table,
      avatar: data.avatar || SAMPLE_AVATARS.priya,
      previousProfile: null,
      isCreateMode: true,
    });
    localStorage.setItem(PREVIEW_SESSION_KEY, saved.memberId);
    setBackendMode('preview');
    setSelfProfile(saved);
    setSelectedFloor(saved.floor);
    refreshPreviewSnapshot(saved.memberId);
    if (window.innerWidth >= 768) {
      setActiveRoomId('grp_padmini_core');
    }
  };

  const handleLoginPreviewAccount = (member: MemberEntry) => {
    localStorage.setItem(PREVIEW_SESSION_KEY, member.memberId);
    setBackendMode('preview');
    setSelfProfile(member);
    setSelectedFloor(member.floor);
    refreshPreviewSnapshot(member.memberId);
    if (window.innerWidth >= 768) {
      setActiveRoomId('grp_padmini_core');
    }
  };

  const handleSaveProfileInMemberView = async (data: {
    name: string;
    role: WorkRole;
    table: number;
    avatar: string;
  }) => {
    if (!selfProfile) return;
    if (backendMode === 'preview') {
      const saved = previewSaveProfile({
        ...data,
        previousProfile: selfProfile,
      });
      localStorage.setItem(PREVIEW_SESSION_KEY, saved.memberId);
      setSelfProfile(saved);
      setSelectedFloor(saved.floor);
      refreshPreviewSnapshot(saved.memberId);
      return;
    }
    await handleSubmitFirebaseProfile(data);
  };

  const handleSignOut = async () => {
    if (backendMode === 'firebase' && firebaseUser) {
      await signOut(auth);
    }
    localStorage.removeItem(PREVIEW_SESSION_KEY);
    setBackendMode(null);
    setSelfProfile(null);
    setActiveRoomId(null);
    setRooms([]);
    setMessages([]);
    loadedFloorsRef.current.clear();
  };

  // Messaging handlers
  const handleStartDm = async (member: MemberEntry) => {
    if (!selfProfile) return;
    setChatError('');
    try {
      const room =
        backendMode === 'preview'
          ? previewCreateOrOpenDm(selfProfile, member)
          : await createOrOpenDmRoom(selfProfile, member);
      if (backendMode === 'preview') {
        refreshPreviewSnapshot(selfProfile.memberId);
      }
      setActiveRoomId(room.roomId);
      setMode('chat');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to open direct chat.');
    }
  };

  const handleCreateGroup = async (title: string, selectedMembers: MemberEntry[]) => {
    if (!selfProfile) return;
    setChatError('');
    const room =
      backendMode === 'preview'
        ? previewCreateGroup(selfProfile, title, selectedMembers)
        : await createGroupRoom(selfProfile, title, selectedMembers);
    if (backendMode === 'preview') {
      refreshPreviewSnapshot(selfProfile.memberId);
    }
    setActiveRoomId(room.roomId);
    setMode('chat');
  };

  const handleSendMessage = async (text: string) => {
    if (!activeRoom || !selfProfile) return;
    setSending(true);
    setChatError('');
    try {
      if (backendMode === 'preview') {
        previewSendMessage(activeRoom.roomId, selfProfile, text);
        const st = loadPreviewState();
        setMessages(st.messages[activeRoom.roomId] ?? []);
        refreshPreviewSnapshot(selfProfile.memberId);
      } else {
        await sendRoomMessage(activeRoom, selfProfile, text, messages);
      }
    } finally {
      setSending(false);
    }
  };

  const handleClearRoom = async () => {
    if (!activeRoom || !selfProfile) return;
    if (backendMode === 'preview') {
      previewClearMessages(activeRoom.roomId);
      setMessages([]);
      refreshPreviewSnapshot(selfProfile.memberId);
    } else {
      await clearRoomMessages(activeRoom, selfProfile);
    }
  };

  const handleDeleteGroup = async (roomId: string) => {
    if (backendMode === 'preview') {
      previewDeleteGroup(roomId);
      refreshPreviewSnapshot(selfProfile?.memberId);
    } else {
      await deleteGroupRoom(roomId);
    }
    setActiveRoomId(null);
  };

  const handleAddMemberToGroup = async (room: ChatRoom, member: MemberEntry) => {
    if (backendMode === 'preview') {
      previewAddMemberToGroup(room.roomId, member);
      refreshPreviewSnapshot(selfProfile?.memberId);
    } else {
      await addMemberToGroup(room, member);
    }
  };

  // Loading gate while checking auth state
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4F2EE]">
        <div className="flex items-center gap-3 rounded-lg border border-[#E0DFDC] bg-white px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-[#0A66C2] text-base font-bold text-white">
            P
          </div>
          <span className="text-sm font-medium text-[#5E5E5E]">Loading Padmini Chat…</span>
        </div>
      </div>
    );
  }

  // Login / Floor+Table setup screen
  if (!selfProfile || !backendMode) {
    return (
      <LoginScreen
        authMode={firebaseUser ? 'setup_profile' : 'unauthenticated'}
        googleDisplayName={firebaseUser?.displayName ?? ''}
        googleEmail={firebaseUser?.email ?? ''}
        existingSlotMembers={loadPreviewState().members}
        onGoogleSignIn={handleGoogleSignIn}
        onSubmitProfile={handleSubmitFirebaseProfile}
        onCreatePreviewAccount={handleCreatePreviewAccount}
        onLoginPreviewAccount={handleLoginPreviewAccount}
        onSignOut={() => void handleSignOut()}
        busy={authBusy}
        error={authError}
      />
    );
  }

  // On mobile, hide bottom nav inside an open conversation thread to maximize keyboard/message space
  const hideMobileBottomNav = mode === 'chat' && Boolean(activeRoomId);

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F2EE]">
      {/* LinkedIn Top Navigation Bar (compact 46px on mobile, 52px on desktop) */}
      <header className="sticky top-0 z-30 border-b border-[#E0DFDC] bg-white">
        <div className="mx-auto flex h-[46px] max-w-[1128px] items-center justify-between gap-2 px-3 sm:h-[52px] sm:gap-4 sm:px-6">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => {
              setMode('chat');
              if (window.innerWidth < 768) setActiveRoomId(null);
            }}
            className="flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2] sm:gap-2"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-[4px] bg-[#0A66C2] text-base font-bold leading-none text-white sm:h-8 sm:w-8 sm:text-lg">
              P
            </span>
            <span className="text-[15px] font-bold tracking-tight text-[#191919] sm:text-[17px]">
              Padmini Chat
            </span>
          </button>

          {/* Zone 2: Desktop Mode Switcher (Chat & Member) */}
          <nav className="hidden h-full items-center gap-2 md:flex" aria-label="Primary navigation">
            <button
              type="button"
              onClick={() => setMode('chat')}
              aria-current={mode === 'chat' ? 'page' : undefined}
              className={`relative flex h-full min-w-[88px] flex-col items-center justify-center gap-0.5 px-4 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mode === 'chat' ? 'text-[#191919]' : 'text-[#5E5E5E] hover:text-[#191919]'
              }`}
            >
              <span className="relative">
                <MessageSquare
                  className="h-5 w-5"
                  fill={mode === 'chat' ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
                {unreadRoomCount > 0 && (
                  <span className="absolute -top-1 -right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#B24020] px-1 text-[10px] font-bold text-white tabular-nums">
                    {unreadRoomCount}
                  </span>
                )}
              </span>
              <span>Chat</span>
              {mode === 'chat' && (
                <span className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#191919]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMode('member')}
              aria-current={mode === 'member' ? 'page' : undefined}
              className={`relative flex h-full min-w-[88px] flex-col items-center justify-center gap-0.5 px-4 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mode === 'member' ? 'text-[#191919]' : 'text-[#5E5E5E] hover:text-[#191919]'
              }`}
            >
              <Users
                className="h-5 w-5"
                fill={mode === 'member' ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
              <span>Member</span>
              {mode === 'member' && (
                <span className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#191919]" />
              )}
            </button>
          </nav>

          {/* Zone 3: Active member shortcut & Sign out */}
          <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
            <button
              type="button"
              onClick={() => setMode('member')}
              className="flex min-h-[34px] items-center gap-1.5 rounded-full p-0.5 transition-colors hover:bg-[#F4F2EE] whitespace-nowrap shrink-0 sm:min-h-[38px] sm:gap-2 sm:py-1 sm:pr-2.5 sm:pl-1"
              aria-label={`Open profile for ${selfProfile.name}`}
            >
              <Avatar src={selfProfile.avatar} name={selfProfile.name} size="sm" className="h-7 w-7" />
              <span className="hidden max-w-[140px] truncate text-xs font-semibold text-[#191919] sm:inline">
                {selfProfile.name}
              </span>
              <span className="hidden text-xs text-[#5E5E5E] tabular-nums lg:inline">
                {formatMemberLocation(selfProfile.role, selfProfile.table)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              aria-label="Sign out or switch account"
              title="Switch Account or Sign Out"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5E5E5E] transition-colors hover:bg-[#F4F2EE] hover:text-[#191919] sm:h-9 sm:w-9"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="min-h-0 flex-1">
        {mode === 'chat' ? (
          <ChatView
            self={selfProfile}
            rooms={rooms}
            activeRoomId={activeRoomId}
            messages={messages}
            memberMap={memberMap}
            onSelectRoom={(id) => {
              setChatError('');
              setActiveRoomId(id);
            }}
            onSendMessage={handleSendMessage}
            onClearRoom={handleClearRoom}
            onDeleteGroup={handleDeleteGroup}
            onOpenNewGroup={() => setNewGroupOpen(true)}
            onOpenMembersDirectory={() => setMode('member')}
            onAddMemberToGroup={handleAddMemberToGroup}
            allLoadedMembers={allLoadedMembers}
            sending={sending}
            chatError={chatError}
          />
        ) : (
          <MemberView
            backendMode={backendMode}
            self={selfProfile}
            selectedFloor={selectedFloor}
            membersByFloor={membersByFloor}
            loadingFloor={loadingFloor}
            onSelectFloor={(f, force) => void loadFloor(f, force)}
            onSaveProfile={handleSaveProfileInMemberView}
            onStartDm={handleStartDm}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (sleek 50px, combined with 46px header = 11.4% of 844px) */}
      {!hideMobileBottomNav && (
        <nav
          aria-label="Mobile navigation"
          className="fixed right-0 bottom-0 left-0 z-30 border-t border-[#E0DFDC] bg-white pb-safe md:hidden"
        >
          <div className="grid h-[50px] grid-cols-2">
            <button
              type="button"
              onClick={() => setMode('chat')}
              aria-current={mode === 'chat' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors ${
                mode === 'chat' ? 'text-[#0A66C2]' : 'text-[#5E5E5E]'
              }`}
            >
              {mode === 'chat' && (
                <span className="absolute top-0 right-8 left-8 h-[2px] bg-[#0A66C2]" />
              )}
              <span className="relative">
                <MessageSquare
                  className="h-[18px] w-[18px]"
                  fill={mode === 'chat' ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
                {unreadRoomCount > 0 && (
                  <span className="absolute -top-1 -right-2 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[#B24020] px-1 text-[9px] font-bold text-white tabular-nums">
                    {unreadRoomCount}
                  </span>
                )}
              </span>
              <span>Chat</span>
            </button>

            <button
              type="button"
              onClick={() => setMode('member')}
              aria-current={mode === 'member' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors ${
                mode === 'member' ? 'text-[#0A66C2]' : 'text-[#5E5E5E]'
              }`}
            >
              {mode === 'member' && (
                <span className="absolute top-0 right-8 left-8 h-[2px] bg-[#0A66C2]" />
              )}
              <Users
                className="h-[18px] w-[18px]"
                fill={mode === 'member' ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
              <span>Member</span>
            </button>
          </div>
        </nav>
      )}

      {/* Create New Group Modal */}
      <NewGroupModal
        isOpen={newGroupOpen}
        self={selfProfile}
        membersByFloor={membersByFloor}
        loadingFloor={loadingFloor}
        onSelectFloor={(f) => void loadFloor(f)}
        onClose={() => setNewGroupOpen(false)}
        onCreate={handleCreateGroup}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
