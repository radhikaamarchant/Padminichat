import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleDashed, Loader2, MessageCircle, UserCircle2, Users } from 'lucide-react';
import type { AppTab, ChatMessage, ChatRoom, PadminiUser, UserStatus } from './types';
import {
  addGroupMember,
  clearRoom,
  connectSocket,
  createGroup,
  deleteGroup,
  deleteStatus,
  fetchSync,
  getMe,
  logout,
  markRoomRead,
  openDm,
  postStatus,
  sendMessage,
  setSessionToken,
  subscribeRoomMessages,
  updateProfile,
  uploadAttachment,
  viewStatus,
  type ServerEvent,
} from './services/api';
import { isRoomUnread } from './utils/chatLogic';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { ChatView } from './components/ChatView';
import { StatusView } from './components/StatusView';
import { MemberView } from './components/MemberView';
import { ProfileView } from './components/ProfileView';
import { NewGroupModal } from './components/NewGroupModal';
import { Avatar } from './components/Avatar';

function PadminiApp() {
  const [booting, setBooting] = useState(true);
  const [self, setSelf] = useState<PadminiUser | null>(null);
  const [users, setUsers] = useState<PadminiUser[]>([]);
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, ChatMessage[]>>({});
  const [statuses, setStatuses] = useState<UserStatus[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  const [activeTab, setActiveTab] = useState<AppTab>('chats');
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [newGroupOpen, setNewGroupOpen] = useState(false);

  const loadFullSync = useCallback(async () => {
    const data = await fetchSync();
    setSelf(data.self);
    setUsers(data.users);
    setRooms(data.rooms);
    setMessagesByRoom(data.messagesByRoom);
    setStatuses(data.statuses);
    setOnlineUserIds(data.onlineUserIds);
    setActiveRoomId((prev) => {
      if (prev && data.rooms.some((r) => r.roomId === prev)) return prev;
      if (window.innerWidth >= 768 && data.rooms.length > 0) {
        return data.rooms[0].roomId;
      }
      return null;
    });
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const me = await getMe();
        if (active && me?.user) {
          setSelf(me.user);
          await loadFullSync();
        }
      } catch {
        // Stay on LoginScreen
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadFullSync]);

  const handleServerEvent = useCallback((event: ServerEvent) => {
    switch (event.type) {
      case 'auth:ok':
      case 'presence:update':
        setOnlineUserIds(event.onlineUserIds);
        break;
      case 'users:sync':
        setUsers(event.users);
        setOnlineUserIds(event.onlineUserIds);
        setSelf((prev) => {
          if (!prev) return prev;
          const updated = event.users.find((u) => u.id === prev.id);
          return updated ?? prev;
        });
        break;
      case 'rooms:sync':
        setRooms(event.rooms);
        setActiveRoomId((prev) => {
          if (!prev) return null;
          return event.rooms.some((r) => r.roomId === prev) ? prev : null;
        });
        break;
      case 'statuses:sync':
        setStatuses(event.statuses);
        break;
      case 'user:joined':
        setUsers((prev) =>
          prev.some((u) => u.id === event.user.id)
            ? prev.map((u) => (u.id === event.user.id ? event.user : u))
            : [...prev, event.user],
        );
        break;
      case 'user:updated':
        setUsers((prev) =>
          prev.some((u) => u.id === event.user.id)
            ? prev.map((u) => (u.id === event.user.id ? event.user : u))
            : [...prev, event.user],
        );
        setSelf((prev) => (prev?.id === event.user.id ? event.user : prev));
        break;
      case 'room:updated':
        setRooms((prev) => {
          const exists = prev.some((r) => r.roomId === event.room.roomId);
          return exists
            ? prev.map((r) => (r.roomId === event.room.roomId ? event.room : r))
            : [event.room, ...prev];
        });
        break;
      case 'message:new':
        setRooms((prev) => {
          const exists = prev.some((r) => r.roomId === event.room.roomId);
          return exists
            ? prev.map((r) => (r.roomId === event.room.roomId ? event.room : r))
            : [event.room, ...prev];
        });
        setMessagesByRoom((prev) => {
          const list = prev[event.roomId] ?? [];
          if (list.some((m) => m.id === event.message.id)) return prev;
          return { ...prev, [event.roomId]: [...list, event.message] };
        });
        break;
      case 'room:read':
        setRooms((prev) =>
          prev.map((r) => {
            if (r.roomId !== event.roomId) return r;
            const prevSeen = r.readBy[event.userId] ?? 0;
            if (event.seenAtMs <= prevSeen) return r;
            return { ...r, readBy: { ...r.readBy, [event.userId]: event.seenAtMs } };
          }),
        );
        break;
      case 'room:cleared':
        setMessagesByRoom((prev) => ({ ...prev, [event.roomId]: [] }));
        setRooms((prev) => prev.map((r) => (r.roomId === event.roomId ? event.room : r)));
        break;
      case 'room:deleted':
        setRooms((prev) => prev.filter((r) => r.roomId !== event.roomId));
        setMessagesByRoom((prev) => {
          const next = { ...prev };
          delete next[event.roomId];
          return next;
        });
        setActiveRoomId((prev) => (prev === event.roomId ? null : prev));
        break;
      case 'status:new':
        setStatuses((prev) =>
          prev.some((s) => s.id === event.status.id) ? prev : [event.status, ...prev],
        );
        break;
      case 'status:viewed':
        setStatuses((prev) =>
          prev.map((s) =>
            s.id === event.statusId && !s.viewerIds.includes(event.viewerId)
              ? { ...s, viewerIds: [...s.viewerIds, event.viewerId] }
              : s,
          ),
        );
        break;
      case 'status:deleted':
        setStatuses((prev) => prev.filter((s) => s.id !== event.statusId));
        break;
      default:
        break;
    }
  }, []);

  useEffect(() => {
    if (!self) return;
    return connectSocket(handleServerEvent);
  }, [self?.id, handleServerEvent]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!self || !activeRoomId) return;
    return subscribeRoomMessages(activeRoomId, (roomId, liveMessages) => {
      setMessagesByRoom((prev) => ({ ...prev, [roomId]: liveMessages }));
    });
  }, [self?.id, activeRoomId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAuthenticated = async (user: PadminiUser, sessionToken?: string) => {
    if (sessionToken) {
      setSessionToken(sessionToken);
    }
    setSelf(user);
    await loadFullSync();
  };

  const handleLogout = async () => {
    await logout();
    setSelf(null);
    setUsers([]);
    setRooms([]);
    setMessagesByRoom({});
    setStatuses([]);
    setOnlineUserIds([]);
    setActiveRoomId(null);
    setActiveTab('chats');
  };

  const handleOpenDm = async (otherUserId: string) => {
    const res = await openDm(otherUserId);
    setRooms((prev) => {
      const exists = prev.some((r) => r.roomId === res.room.roomId);
      return exists
        ? prev.map((r) => (r.roomId === res.room.roomId ? res.room : r))
        : [res.room, ...prev];
    });
    setMessagesByRoom((prev) => ({
      ...prev,
      [res.room.roomId]: res.messages,
    }));
    setActiveTab('chats');
    setActiveRoomId(res.room.roomId);
  };

  const handleCreateGroup = async (title: string, participantIds: string[]) => {
    const res = await createGroup(title, participantIds);
    setRooms((prev) =>
      prev.some((r) => r.roomId === res.room.roomId) ? prev : [res.room, ...prev],
    );
    setMessagesByRoom((prev) => ({ ...prev, [res.room.roomId]: res.messages }));
    setActiveTab('chats');
    setActiveRoomId(res.room.roomId);
  };

  const handleSendMessage = async (roomId: string, text: string) => {
    const res = await sendMessage(roomId, text);
    setRooms((prev) => prev.map((r) => (r.roomId === roomId ? res.room : r)));
    setMessagesByRoom((prev) => {
      const list = prev[roomId] ?? [];
      if (list.some((m) => m.id === res.message.id)) return prev;
      return { ...prev, [roomId]: [...list, res.message] };
    });
  };

  const handleUploadAttachment = async (
    roomId: string,
    payload: { name: string; mimeType: string; dataBase64: string; caption?: string },
  ) => {
    const res = await uploadAttachment(roomId, payload);
    setRooms((prev) => prev.map((r) => (r.roomId === roomId ? res.room : r)));
    setMessagesByRoom((prev) => {
      const list = prev[roomId] ?? [];
      if (list.some((m) => m.id === res.message.id)) return prev;
      return { ...prev, [roomId]: [...list, res.message] };
    });
  };

  const handleMarkRead = useCallback((roomId: string, seenAtMs: number) => {
    void markRoomRead(roomId, seenAtMs).catch(() => {});
  }, []);

  const handleClearRoom = async (roomId: string) => {
    const res = await clearRoom(roomId);
    setMessagesByRoom((prev) => ({ ...prev, [roomId]: [] }));
    setRooms((prev) => prev.map((r) => (r.roomId === roomId ? res.room : r)));
  };

  const handleAddGroupMember = async (roomId: string, userId: string) => {
    const res = await addGroupMember(roomId, userId);
    setRooms((prev) => prev.map((r) => (r.roomId === roomId ? res.room : r)));
  };

  const handleDeleteGroup = async (roomId: string) => {
    await deleteGroup(roomId);
    setRooms((prev) => prev.filter((r) => r.roomId !== roomId));
    setActiveRoomId((prev) => (prev === roomId ? null : prev));
  };

  const handlePostStatus = async (payload: {
    kind: 'text' | 'image';
    text?: string;
    bgColor?: string;
    imageUrl?: string;
  }) => {
    const res = await postStatus(payload);
    setStatuses((prev) =>
      prev.some((s) => s.id === res.status.id) ? prev : [res.status, ...prev],
    );
  };

  const handleViewStatus = useCallback(async (statusId: string) => {
    try {
      const res = await viewStatus(statusId);
      setStatuses((prev) => prev.map((s) => (s.id === statusId ? res.status : s)));
    } catch {
      // Ignore transient view receipt errors
    }
  }, []);

  const handleDeleteStatus = async (statusId: string) => {
    await deleteStatus(statusId);
    setStatuses((prev) => prev.filter((s) => s.id !== statusId));
  };

  const handleSaveProfile = async (payload: { name: string; avatar: string; about: string }) => {
    const res = await updateProfile(payload);
    setSelf(res.user);
    setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
  };

  const unreadChatCount = useMemo(() => {
    if (!self) return 0;
    return rooms.filter((r) => isRoomUnread(r, self.id)).length;
  }, [rooms, self]);

  const unviewedStatusCount = useMemo(() => {
    if (!self) return 0;
    const uniqueUsers = new Set<string>();
    for (const s of statuses) {
      if (s.userId !== self.id && !s.viewerIds.includes(self.id)) {
        uniqueUsers.add(s.userId);
      }
    }
    return uniqueUsers.size;
  }, [statuses, self]);

  if (booting) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-[#F0F2F5]">
        <div className="flex flex-col items-center gap-3 text-[#008069]">
          <Loader2 className="h-8 w-8 animate-spin" aria-hidden="true" />
          <p className="text-[14px] font-medium text-[#54656F]">Loading Padmini Chat…</p>
        </div>
      </div>
    );
  }

  if (!self) {
    return <LoginScreen onAuthenticated={handleAuthenticated} />;
  }

  const hideMobileChrome = activeTab === 'chats' && Boolean(activeRoomId);
  const navTabs = [
    { id: 'chats' as const, label: 'Chats', icon: MessageCircle, badge: unreadChatCount },
    { id: 'status' as const, label: 'Status', icon: CircleDashed, badge: unviewedStatusCount },
    { id: 'people' as const, label: 'People', icon: Users, badge: 0 },
    { id: 'profile' as const, label: 'Profile', icon: UserCircle2, badge: 0 },
  ];

  return (
    <div className="fixed inset-0 flex h-[100dvh] w-full flex-col overflow-hidden bg-[#F0F2F5]">
      {/* Solid NO-BLUR Top Navigation Bar extending cleanly into iPhone safe area */}
      <header
        className={`${
          hideMobileChrome ? 'hidden md:flex' : 'flex'
        } shrink-0 items-center justify-between bg-[#008069] px-3.5 pb-2.5 text-white sm:px-5 md:pb-3`}
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 10px)' }}
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15">
            <MessageCircle className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <span className="text-[17px] font-semibold tracking-tight">Padmini Chat</span>
        </div>

        {/* Desktop 4-Tab Bar */}
        <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative inline-flex h-9 items-center gap-2 rounded-full px-4 text-[13px] font-semibold transition-colors ${
                  active ? 'bg-white text-[#008069]' : 'text-white hover:bg-white/15'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {tab.label}
                {tab.badge > 0 && (
                  <span
                    className={`flex h-4.5 min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                      active ? 'bg-[#00A884] text-white' : 'bg-[#D9FDD3] text-[#005C4B]'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setActiveTab('profile')}
          className="flex items-center gap-2 rounded-full py-0.5 pl-0.5 pr-2 transition-colors hover:bg-white/15"
          title="Open Profile"
        >
          <Avatar src={self.avatar} name={self.name} size="sm" className="border-white/50" />
          <span className="hidden max-w-[120px] truncate text-[13px] font-medium sm:inline">
            {self.name}
          </span>
        </button>
      </header>

      {/* Main Scroll-Isolated Stage */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {activeTab === 'chats' && (
          <ChatView
            self={self}
            users={users}
            onlineUserIds={onlineUserIds}
            rooms={rooms}
            messagesByRoom={messagesByRoom}
            activeRoomId={activeRoomId}
            onSelectRoom={setActiveRoomId}
            onOpenDm={handleOpenDm}
            onOpenNewGroup={() => setNewGroupOpen(true)}
            onSendMessage={handleSendMessage}
            onUploadAttachment={handleUploadAttachment}
            onMarkRead={handleMarkRead}
            onClearRoom={handleClearRoom}
            onAddGroupMember={handleAddGroupMember}
            onDeleteGroup={handleDeleteGroup}
          />
        )}

        {activeTab === 'status' && (
          <StatusView
            self={self}
            users={users}
            statuses={statuses}
            onPostStatus={handlePostStatus}
            onViewStatus={handleViewStatus}
            onDeleteStatus={handleDeleteStatus}
          />
        )}

        {activeTab === 'people' && (
          <MemberView
            self={self}
            users={users}
            onlineUserIds={onlineUserIds}
            onMessageUser={handleOpenDm}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileView
            self={self}
            onSaveProfile={handleSaveProfile}
            onLogout={handleLogout}
          />
        )}
      </main>

      {/* Solid NO-BLUR Mobile 4-Tab Bottom Navigation (safe-area aware) */}
      {!hideMobileChrome && (
        <nav
          className="grid shrink-0 grid-cols-4 border-t border-[#E9EDEF] bg-white pt-1.5 md:hidden"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 6px)' }}
          aria-label="Mobile navigation"
        >
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                  active ? 'text-[#008069]' : 'text-[#54656F]'
                }`}
              >
                <span className="relative flex h-6 w-12 items-center justify-center rounded-full">
                  {active && <span className="absolute inset-0 rounded-full bg-[#D9FDD3]" />}
                  <Icon className="relative h-4.5 w-4.5" aria-hidden="true" />
                  {tab.badge > 0 && (
                    <span className="absolute -top-0.5 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#00A884] px-1 text-[9px] font-bold text-white">
                      {tab.badge}
                    </span>
                  )}
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      <NewGroupModal
        isOpen={newGroupOpen}
        users={users}
        selfId={self.id}
        onClose={() => setNewGroupOpen(false)}
        onCreate={handleCreateGroup}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PadminiApp />
    </ErrorBoundary>
  );
}
