import type {
  ChatMessage,
  ChatRoom,
  InitialSyncPayload,
  PadminiUser,
  UserStatus,
} from '../types';

export type ServerEvent =
  | { type: 'auth:ok'; userId: string; onlineUserIds: string[] }
  | { type: 'auth:error'; error: string }
  | { type: 'presence:update'; onlineUserIds: string[] }
  | { type: 'user:joined'; user: PadminiUser }
  | { type: 'user:updated'; user: PadminiUser }
  | { type: 'room:updated'; room: ChatRoom }
  | { type: 'message:new'; roomId: string; message: ChatMessage; room: ChatRoom }
  | { type: 'room:read'; roomId: string; userId: string; seenAtMs: number }
  | { type: 'room:cleared'; roomId: string; room: ChatRoom }
  | { type: 'room:deleted'; roomId: string }
  | { type: 'status:new'; status: UserStatus }
  | { type: 'status:viewed'; statusId: string; viewerId: string }
  | { type: 'status:deleted'; statusId: string }
  | { type: 'pong' };

let memorySessionToken = '';

export function setSessionToken(token: string): void {
  memorySessionToken = token;
}

export function getSessionToken(): string {
  return memorySessionToken;
}

export function clearSessionToken(): void {
  memorySessionToken = '';
}

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'PadminiChat');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message =
      typeof data.error === 'string' && data.error.trim()
        ? data.error
        : 'Something went wrong. Please try again.';
    throw new ApiError(message, res.status);
  }
  return data as T;
}

// ---------- Auth ----------
export async function getMe(): Promise<{ user: PadminiUser } | null> {
  const res = await request<{ user: PadminiUser | null }>('/api/auth/me');
  return res.user ? { user: res.user } : null;
}

export function generateNumber(): Promise<{ phone: string }> {
  return request<{ phone: string }>('/api/auth/generate-number');
}

export function requestOtp(phone: string): Promise<{ challengeId: string; phone: string; autoOtp: string }> {
  return request('/api/auth/request-otp', {
    method: 'POST',
    body: JSON.stringify({ phone }),
  });
}

export function verifyOtp(challengeId: string, otp: string): Promise<{ verifiedToken: string; phone: string }> {
  return request('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({ challengeId, otp }),
  });
}

export async function createAccount(payload: {
  verifiedToken: string;
  name: string;
  avatar: string;
  about?: string;
}): Promise<{ user: PadminiUser; sessionToken: string }> {
  const res = await request<{ user: PadminiUser; sessionToken: string }>('/api/auth/create-account', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setSessionToken(res.sessionToken);
  return res;
}

export function lookupAccounts(query: string): Promise<{ users: PadminiUser[] }> {
  return request(`/api/auth/lookup?q=${encodeURIComponent(query)}`);
}

export async function loginWithAgree(userId: string): Promise<{ user: PadminiUser; sessionToken: string }> {
  const res = await request<{ user: PadminiUser; sessionToken: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ userId, agreed: true }),
  });
  setSessionToken(res.sessionToken);
  return res;
}

export async function logout(): Promise<void> {
  try {
    await request('/api/auth/logout', { method: 'POST' });
  } finally {
    clearSessionToken();
  }
}

// ---------- Data Sync & Profile ----------
export function fetchSync(): Promise<InitialSyncPayload> {
  return request<InitialSyncPayload>('/api/sync');
}

export function updateProfile(payload: {
  name: string;
  avatar: string;
  about: string;
}): Promise<{ user: PadminiUser }> {
  return request('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

// ---------- Rooms & Messages ----------
export function openDm(otherUserId: string): Promise<{ room: ChatRoom; messages: ChatMessage[] }> {
  return request('/api/rooms/dm', {
    method: 'POST',
    body: JSON.stringify({ otherUserId }),
  });
}

export function createGroup(
  title: string,
  participantIds: string[],
): Promise<{ room: ChatRoom; messages: ChatMessage[] }> {
  return request('/api/rooms/group', {
    method: 'POST',
    body: JSON.stringify({ title, participantIds }),
  });
}

export function sendMessage(
  roomId: string,
  text: string,
): Promise<{ message: ChatMessage; room: ChatRoom }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
}

export function uploadAttachment(
  roomId: string,
  payload: {
    name: string;
    mimeType: string;
    dataBase64: string;
    caption?: string;
  },
): Promise<{ message: ChatMessage; room: ChatRoom }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/upload`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAuthorizedFileBlob(url: string, download = false): Promise<Blob> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'PadminiChat');
  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }
  const target = download ? `${url}${url.includes('?') ? '&' : '?'}download=1` : url;
  const res = await fetch(target, {
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    throw new ApiError('Could not load file.', res.status);
  }
  return res.blob();
}

export function markRoomRead(roomId: string, seenAtMs: number): Promise<{ room: ChatRoom }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/read`, {
    method: 'POST',
    body: JSON.stringify({ seenAtMs }),
  });
}

export function clearRoom(roomId: string): Promise<{ room: ChatRoom }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/clear`, {
    method: 'POST',
  });
}

export function addGroupMember(roomId: string, userId: string): Promise<{ room: ChatRoom }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}/members`, {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });
}

export function deleteGroup(roomId: string): Promise<{ ok: boolean }> {
  return request(`/api/rooms/${encodeURIComponent(roomId)}`, {
    method: 'DELETE',
  });
}

// ---------- Status ----------
export function postStatus(payload: {
  kind: 'text' | 'image';
  text?: string;
  bgColor?: string;
  imageUrl?: string;
}): Promise<{ status: UserStatus }> {
  return request('/api/statuses', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function viewStatus(statusId: string): Promise<{ status: UserStatus }> {
  return request(`/api/statuses/${encodeURIComponent(statusId)}/view`, {
    method: 'POST',
  });
}

export function deleteStatus(statusId: string): Promise<{ ok: boolean }> {
  return request(`/api/statuses/${encodeURIComponent(statusId)}`, {
    method: 'DELETE',
  });
}

// ---------- WebSocket Manager ----------
export function connectSocket(
  onEvent: (event: ServerEvent) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  let closedByClient = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let pingTimer: number | null = null;
  let attempt = 0;

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const open = () => {
    if (closedByClient) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;
    socket = new WebSocket(wsUrl);

    socket.addEventListener('open', () => {
      attempt = 0;
      onStatusChange?.(true);
      if (memorySessionToken && socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'auth', token: memorySessionToken }));
      }
      if (pingTimer !== null) window.clearInterval(pingTimer);
      pingTimer = window.setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25_000);
    });

    socket.addEventListener('message', (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data)) as ServerEvent;
        if (parsed && typeof parsed.type === 'string') {
          onEvent(parsed);
        }
      } catch {
        // Ignore malformed payloads
      }
    });

    socket.addEventListener('close', () => {
      onStatusChange?.(false);
      clearTimers();
      if (closedByClient) return;
      const delay = Math.min(10_000, 800 * Math.pow(1.6, attempt));
      attempt += 1;
      reconnectTimer = window.setTimeout(open, delay);
    });

    socket.addEventListener('error', () => {
      socket?.close();
    });
  };

  open();

  return () => {
    closedByClient = true;
    clearTimers();
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      socket.close();
    }
  };
}
