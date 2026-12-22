import type {
  ChatMessage,
  ChatRoom,
  InitialSyncPayload,
  PadminiUser,
  UserStatus,
} from '../types';
import {
  localAddGroupMember,
  localClearRoom,
  localConnectEvents,
  localCreateAccount,
  localCreateGroup,
  localDeleteGroup,
  localDeleteStatus,
  localFetchFileBlob,
  localFetchSync,
  localGenerateNumber,
  localGetMe,
  localLoginWithAgree,
  localLogout,
  localLookupAccounts,
  localMarkRoomRead,
  localOpenDm,
  localPostStatus,
  localRequestOtp,
  localSendMessage,
  localUpdateProfile,
  localUploadAttachment,
  localVerifyOtp,
  localViewStatus,
} from './localBackend';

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

const RAW_API_BASE =
  typeof import.meta.env.VITE_API_URL === 'string'
    ? import.meta.env.VITE_API_URL.trim().replace(/\/+$/, '')
    : '';

function buildUrl(path: string): string {
  return RAW_API_BASE ? `${RAW_API_BASE}${path}` : path;
}

let memorySessionToken = '';
let backendMode: 'unknown' | 'remote' | 'local' = 'unknown';
let probePromise: Promise<'remote' | 'local'> | null = null;

export function setSessionToken(token: string): void {
  memorySessionToken = token;
}

export function getSessionToken(): string {
  return memorySessionToken;
}

export function clearSessionToken(): void {
  memorySessionToken = '';
}

export function isLocalMode(): boolean {
  return backendMode === 'local';
}

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function detectBackendMode(): Promise<'remote' | 'local'> {
  if (backendMode !== 'unknown') return backendMode;
  if (probePromise) return probePromise;

  probePromise = (async () => {
    try {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 3500);
      const res = await fetch(buildUrl('/api/auth/me'), {
        credentials: 'include',
        headers: { 'X-Requested-With': 'PadminiChat' },
        signal: controller.signal,
      });
      window.clearTimeout(timeoutId);
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        backendMode = 'remote';
        return 'remote';
      }
      backendMode = 'local';
      return 'local';
    } catch {
      backendMode = 'local';
      return 'local';
    } finally {
      probePromise = null;
    }
  })();

  return probePromise;
}

function isStaticHostFallbackError(res: Response): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  if (res.status === 404 || res.status === 405 || res.status === 501) return true;
  return false;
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

  const res = await fetch(buildUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });

  if (isStaticHostFallbackError(res)) {
    backendMode = 'local';
    throw new ApiError('BACKEND_UNAVAILABLE', res.status || 404);
  }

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
  const mode = await detectBackendMode();
  if (mode === 'local') return localGetMe();
  try {
    const res = await request<{ user: PadminiUser | null }>('/api/auth/me');
    return res.user ? { user: res.user } : null;
  } catch (err) {
    if (err instanceof ApiError && err.message === 'BACKEND_UNAVAILABLE') {
      return localGetMe();
    }
    throw err;
  }
}

export async function generateNumber(): Promise<{ phone: string }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localGenerateNumber();
  try {
    return await request<{ phone: string }>('/api/auth/generate-number');
  } catch (err) {
    if (err instanceof ApiError && err.message === 'BACKEND_UNAVAILABLE') {
      return localGenerateNumber();
    }
    throw err;
  }
}

export async function requestOtp(
  phone: string,
): Promise<{ challengeId: string; phone: string; autoOtp: string }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localRequestOtp(phone);
  try {
    return await request('/api/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    });
  } catch (err) {
    if (err instanceof ApiError && err.message === 'BACKEND_UNAVAILABLE') {
      return localRequestOtp(phone);
    }
    throw err;
  }
}

export async function verifyOtp(
  challengeId: string,
  otp: string,
): Promise<{ verifiedToken: string; phone: string }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localVerifyOtp(challengeId, otp);
  try {
    return await request('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ challengeId, otp }),
    });
  } catch (err) {
    if (err instanceof ApiError && err.message === 'BACKEND_UNAVAILABLE') {
      return localVerifyOtp(challengeId, otp);
    }
    throw err;
  }
}

export async function createAccount(payload: {
  verifiedToken: string;
  name: string;
  avatar: string;
  about?: string;
}): Promise<{ user: PadminiUser; sessionToken: string }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localCreateAccount(payload);
  try {
    const res = await request<{ user: PadminiUser; sessionToken: string }>('/api/auth/create-account', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSessionToken(res.sessionToken);
    return res;
  } catch (err) {
    if (err instanceof ApiError && err.message === 'BACKEND_UNAVAILABLE') {
      return localCreateAccount(payload);
    }
    throw err;
  }
}

export async function lookupAccounts(query: string): Promise<{ users: PadminiUser[] }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localLookupAccounts(query);
  try {
    return await request(`/api/auth/lookup?q=${encodeURIComponent(query)}`);
  } catch (err) {
    if (err instanceof ApiError && err.message === 'BACKEND_UNAVAILABLE') {
      return localLookupAccounts(query);
    }
    throw err;
  }
}

export async function loginWithAgree(
  userId: string,
): Promise<{ user: PadminiUser; sessionToken: string }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localLoginWithAgree(userId);
  try {
    const res = await request<{ user: PadminiUser; sessionToken: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ userId, agreed: true }),
    });
    setSessionToken(res.sessionToken);
    return res;
  } catch (err) {
    if (err instanceof ApiError && err.message === 'BACKEND_UNAVAILABLE') {
      return localLoginWithAgree(userId);
    }
    throw err;
  }
}

export async function logout(): Promise<void> {
  if (backendMode === 'local') {
    localLogout();
    clearSessionToken();
    return;
  }
  try {
    await request('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ignore logout failure on static hosts
  } finally {
    clearSessionToken();
  }
}

// ---------- Data Sync & Profile ----------
export async function fetchSync(): Promise<InitialSyncPayload> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localFetchSync();
  return request<InitialSyncPayload>('/api/sync');
}

export async function updateProfile(payload: {
  name: string;
  avatar: string;
  about: string;
}): Promise<{ user: PadminiUser }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localUpdateProfile(payload);
  return request('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

// ---------- Rooms & Messages ----------
export async function openDm(otherUserId: string): Promise<{ room: ChatRoom; messages: ChatMessage[] }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localOpenDm(otherUserId);
  return request('/api/rooms/dm', {
    method: 'POST',
    body: JSON.stringify({ otherUserId }),
  });
}

export async function createGroup(
  title: string,
  participantIds: string[],
): Promise<{ room: ChatRoom; messages: ChatMessage[] }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localCreateGroup(title, participantIds);
  return request('/api/rooms/group', {
    method: 'POST',
    body: JSON.stringify({ title, participantIds }),
  });
}

export async function sendMessage(
  roomId: string,
  text: string,
): Promise<{ message: ChatMessage; room: ChatRoom }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localSendMessage(roomId, text);
  return request(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
}

export async function uploadAttachment(
  roomId: string,
  payload: {
    name: string;
    mimeType: string;
    dataBase64: string;
    caption?: string;
  },
): Promise<{ message: ChatMessage; room: ChatRoom }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localUploadAttachment(roomId, payload);
  return request(`/api/rooms/${encodeURIComponent(roomId)}/upload`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAuthorizedFileBlob(url: string, download = false): Promise<Blob> {
  if (url.startsWith('local-file://')) {
    return localFetchFileBlob(url);
  }
  const headers = new Headers();
  headers.set('X-Requested-With', 'PadminiChat');
  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }
  const target = download ? `${url}${url.includes('?') ? '&' : '?'}download=1` : url;
  const res = await fetch(buildUrl(target), {
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    throw new ApiError('Could not load file.', res.status);
  }
  return res.blob();
}

export async function markRoomRead(roomId: string, seenAtMs: number): Promise<{ room: ChatRoom }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localMarkRoomRead(roomId, seenAtMs);
  return request(`/api/rooms/${encodeURIComponent(roomId)}/read`, {
    method: 'POST',
    body: JSON.stringify({ seenAtMs }),
  });
}

export async function clearRoom(roomId: string): Promise<{ room: ChatRoom }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localClearRoom(roomId);
  return request(`/api/rooms/${encodeURIComponent(roomId)}/clear`, {
    method: 'POST',
  });
}

export async function addGroupMember(roomId: string, userId: string): Promise<{ room: ChatRoom }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localAddGroupMember(roomId, userId);
  return request(`/api/rooms/${encodeURIComponent(roomId)}/members`, {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });
}

export async function deleteGroup(roomId: string): Promise<{ ok: boolean }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localDeleteGroup(roomId);
  return request(`/api/rooms/${encodeURIComponent(roomId)}`, {
    method: 'DELETE',
  });
}

// ---------- Status ----------
export async function postStatus(payload: {
  kind: 'text' | 'image';
  text?: string;
  bgColor?: string;
  imageUrl?: string;
}): Promise<{ status: UserStatus }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localPostStatus(payload);
  return request('/api/statuses', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function viewStatus(statusId: string): Promise<{ status: UserStatus }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localViewStatus(statusId);
  return request(`/api/statuses/${encodeURIComponent(statusId)}/view`, {
    method: 'POST',
  });
}

export async function deleteStatus(statusId: string): Promise<{ ok: boolean }> {
  const mode = await detectBackendMode();
  if (mode === 'local') return localDeleteStatus(statusId);
  return request(`/api/statuses/${encodeURIComponent(statusId)}`, {
    method: 'DELETE',
  });
}

// ---------- WebSocket / BroadcastChannel Manager ----------
export function connectSocket(
  onEvent: (event: ServerEvent) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  if (backendMode === 'local') {
    return localConnectEvents(onEvent, onStatusChange);
  }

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

  const getWsUrl = () => {
    if (RAW_API_BASE) {
      const parsed = new URL(RAW_API_BASE);
      const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${parsed.host}/ws`;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  };

  const open = () => {
    if (closedByClient) return;
    socket = new WebSocket(getWsUrl());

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
