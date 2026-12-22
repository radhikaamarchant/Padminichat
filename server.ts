import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import type { ChatAttachment, ChatMessage, ChatRoom, PadminiUser, UserStatus } from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_PATH = path.resolve(DATA_DIR, 'padmini-db.json');
const DIST_DIR = path.resolve(__dirname, 'dist');
const SESSION_COOKIE = 'padmini_sid';

const PHONE_REGEX = /^[6-9]\d{9}$/;
const NAME_MIN = 2;
const NAME_MAX = 60;
const ABOUT_MAX = 100;
const GROUP_TITLE_MAX = 80;
const MESSAGE_MAX = 2000;
const STATUS_TEXT_MAX = 220;
const AVATAR_MAX = 60000;
const STATUS_IMAGE_MAX = 220000;
const FILE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const PHONE_RESERVE_TTL_MS = 15 * 60 * 1000;
const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
]);
const INLINE_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
const OTP_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ALLOWED_STATUS_COLORS = new Set([
  '#008069',
  '#005C4B',
  '#128C7E',
  '#1D4ED8',
  '#6D28D9',
  '#BE185D',
  '#B45309',
  '#1F2937',
]);

interface SessionRecord {
  userId: string;
  createdAtMs: number;
  expiresAtMs: number;
}

interface OtpChallenge {
  challengeId: string;
  phone: string;
  otp: string;
  verified: boolean;
  verifiedToken: string;
  expiresAtMs: number;
}

interface StoredFileRecord {
  fileId: string;
  roomId: string;
  uploaderId: string;
  storedName: string;
  originalName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'file';
  sizeBytes: number;
  createdAtMs: number;
}

interface DatabaseState {
  users: Record<string, PadminiUser>;
  rooms: Record<string, ChatRoom>;
  messagesByRoom: Record<string, ChatMessage[]>;
  statuses: UserStatus[];
  sessions: Record<string, SessionRecord>;
  files: Record<string, StoredFileRecord>;
}

const otpChallenges = new Map<string, OtpChallenge>();
const reservedPhones = new Map<string, number>();

function sanitizeFileName(raw: string): string {
  const base = String(raw || 'file').split(/[/\\]/).pop() ?? 'file';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'file';
  return cleaned.length <= 120 ? cleaned : cleaned.slice(0, 120);
}

function classifyAttachmentKind(mimeType: string, filename: string): 'image' | 'pdf' | 'file' {
  const mime = mimeType.toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || filename.toLowerCase().endsWith('.pdf')) return 'pdf';
  return 'file';
}

function formatAttachmentPreview(attachment: ChatAttachment, caption: string): string {
  const trimmed = caption.trim();
  if (attachment.kind === 'image') {
    return trimmed ? `Photo · ${makePreview(trimmed)}` : 'Photo';
  }
  if (attachment.kind === 'pdf') {
    return `PDF · ${makePreview(attachment.name)}`;
  }
  return `File · ${makePreview(attachment.name)}`;
}

function removeStoredFile(fileId: string): void {
  const rec = db.files[fileId];
  if (!rec) return;
  delete db.files[fileId];
  const diskPath = path.resolve(UPLOAD_DIR, rec.storedName);
  if (diskPath.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(diskPath)) {
    try {
      fs.unlinkSync(diskPath);
    } catch {
      // Ignore cleanup error
    }
  }
}

function isValidImageUrl(url: string, maxLen: number): boolean {
  if (!url) return true;
  if (typeof url !== 'string' || url.length > maxLen) return false;
  if (url.startsWith('/src/assets/images/') && !url.includes('..')) return true;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

function makeDmRoomId(a: string, b: string): string {
  const [first, second] = [a, b].sort();
  return `dm_${first}__${second}`;
}

function makePreview(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length <= 120 ? compact : `${compact.slice(0, 119)}…`;
}

function buildSeedDb(): DatabaseState {
  // Clean start — NO demo users, NO demo messages, NO demo statuses
  return {
    users: {},
    rooms: {},
    messagesByRoom: {},
    statuses: [],
    sessions: {},
    files: {},
  };
}

function loadDb(): DatabaseState {
  try {
    if (fs.existsSync(DB_PATH)) {
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      const parsed = JSON.parse(raw) as DatabaseState;
      if (parsed && parsed.users && parsed.rooms && parsed.messagesByRoom) {
        return {
          users: parsed.users,
          rooms: parsed.rooms,
          messagesByRoom: parsed.messagesByRoom,
          statuses: Array.isArray(parsed.statuses) ? parsed.statuses : [],
          sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
          files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {},
        };
      }
    }
  } catch {
    // Start fresh if unreadable
  }
  const clean = buildSeedDb();
  persistDb(clean);
  return clean;
}

function persistDb(state: DatabaseState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

const db = loadDb();

function pruneExpiredPhoneLocks(): void {
  const now = Date.now();
  for (const [phone, expiry] of reservedPhones.entries()) {
    if (expiry < now) reservedPhones.delete(phone);
  }
  for (const [id, ch] of otpChallenges.entries()) {
    if (ch.expiresAtMs < now) otpChallenges.delete(id);
  }
}

function isPhoneTakenOrLocked(phone: string, ignoreChallengeId?: string): boolean {
  pruneExpiredPhoneLocks();
  for (const u of Object.values(db.users)) {
    if (u.phone === phone) return true;
  }
  for (const ch of otpChallenges.values()) {
    if (ch.challengeId !== ignoreChallengeId && ch.phone === phone) return true;
  }
  return false;
}

function generateUniquePhone(): string {
  pruneExpiredPhoneLocks();
  const used = new Set<string>();
  for (const u of Object.values(db.users)) used.add(u.phone);
  for (const phone of reservedPhones.keys()) used.add(phone);
  for (const ch of otpChallenges.values()) used.add(ch.phone);

  for (let i = 0; i < 200; i += 1) {
    const firstDigit = crypto.randomInt(6, 10);
    const rest = String(crypto.randomInt(0, 1_000_000_000)).padStart(9, '0');
    const candidate = `${firstDigit}${rest}`;
    if (PHONE_REGEX.test(candidate) && !used.has(candidate)) {
      reservedPhones.set(candidate, Date.now() + PHONE_RESERVE_TTL_MS);
      return candidate;
    }
  }
  const fallback = `9${String(crypto.randomInt(100_000_000, 999_999_999))}`;
  reservedPhones.set(fallback, Date.now() + PHONE_RESERVE_TTL_MS);
  return fallback;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function extractSessionToken(req: http.IncomingMessage): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || '';
}

function getAuthenticatedUser(req: http.IncomingMessage): PadminiUser | null {
  const token = extractSessionToken(req);
  if (!token) return null;
  const session = db.sessions[token];
  if (!session) return null;
  if (session.expiresAtMs < Date.now()) {
    delete db.sessions[token];
    persistDb(db);
    return null;
  }
  return db.users[session.userId] ?? null;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function createSession(userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  db.sessions[token] = {
    userId,
    createdAtMs: now,
    expiresAtMs: now + SESSION_TTL_MS,
  };
  persistDb(db);
  return token;
}

function verifySameOriginOrHeader(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const hasBearer =
    typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
  if (hasBearer || req.headers['x-requested-with'] === 'PadminiChat') {
    next();
    return;
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(String(origin)).host;
      if (originHost === String(host)) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }
  res.status(403).json({ error: 'Invalid request origin.' });
}

interface AuthedRequest extends Request {
  user?: PadminiUser;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Please login to continue.' });
    return;
  }
  req.user = user;
  next();
}

// ---------- Real-Time WebSocket Hub ----------
const app = express();
app.set('trust proxy', 1);
app.use('/api/rooms/:roomId/upload', express.json({ limit: '16mb' }));
app.use(express.json({ limit: '1mb' }));
app.use('/api', verifySameOriginOrHeader);

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const socketsByUser = new Map<string, Set<WebSocket>>();
const userBySocket = new WeakMap<WebSocket, string>();

function getOnlineUserIds(): string[] {
  return Array.from(socketsByUser.keys()).filter((uid) => {
    const set = socketsByUser.get(uid);
    return set && set.size > 0;
  });
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastAll(payload: Record<string, unknown>): void {
  const raw = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN && userBySocket.has(client)) {
      client.send(raw);
    }
  }
}

function broadcastToUsers(userIds: string[], payload: Record<string, unknown>): void {
  const raw = JSON.stringify(payload);
  const sent = new Set<WebSocket>();
  for (const uid of userIds) {
    const set = socketsByUser.get(uid);
    if (!set) continue;
    for (const ws of set) {
      if (!sent.has(ws) && ws.readyState === WebSocket.OPEN) {
        sent.add(ws);
        ws.send(raw);
      }
    }
  }
}

function attachSocketToUser(ws: WebSocket, userId: string): void {
  const existing = userBySocket.get(ws);
  if (existing === userId) return;
  if (existing) {
    detachSocket(ws);
  }
  userBySocket.set(ws, userId);
  let set = socketsByUser.get(userId);
  if (!set) {
    set = new Set();
    socketsByUser.set(userId, set);
  }
  set.add(ws);
  sendJson(ws, { type: 'auth:ok', userId, onlineUserIds: getOnlineUserIds() });
  broadcastAll({ type: 'presence:update', onlineUserIds: getOnlineUserIds() });
}

function detachSocket(ws: WebSocket): void {
  const uid = userBySocket.get(ws);
  if (!uid) return;
  userBySocket.delete(ws);
  const set = socketsByUser.get(uid);
  if (set) {
    set.delete(ws);
    if (set.size === 0) {
      socketsByUser.delete(uid);
    }
  }
  broadcastAll({ type: 'presence:update', onlineUserIds: getOnlineUserIds() });
}

wss.on('connection', (ws, req) => {
  const cookieUser = getAuthenticatedUser(req);
  if (cookieUser) {
    attachSocketToUser(ws, cookieUser.id);
  }

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(String(data)) as { type?: string; token?: string };
      if (msg.type === 'auth' && typeof msg.token === 'string') {
        const session = db.sessions[msg.token];
        if (session && session.expiresAtMs > Date.now() && db.users[session.userId]) {
          attachSocketToUser(ws, session.userId);
        } else {
          sendJson(ws, { type: 'auth:error', error: 'Invalid session' });
        }
      } else if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong' });
      }
    } catch {
      // Ignore malformed messages
    }
  });

  ws.on('close', () => detachSocket(ws));
  ws.on('error', () => detachSocket(ws));
});

// Clean up expired OTP challenges and reserved phone numbers periodically
setInterval(() => {
  pruneExpiredPhoneLocks();
}, 60_000).unref();

// ---------- Auth Endpoints (100% No Gmail / No Google!) ----------
app.get('/api/auth/me', (req: Request, res: Response) => {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.json({ user: null });
    return;
  }
  res.json({ user });
});

app.get('/api/auth/generate-number', (_req: Request, res: Response) => {
  res.json({ phone: generateUniquePhone() });
});

app.post('/api/auth/request-otp', (req: Request, res: Response) => {
  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.replace(/\D/g, '') : '';
  if (!PHONE_REGEX.test(rawPhone)) {
    res.status(400).json({ error: 'Please generate a valid 10-digit Padmini number.' });
    return;
  }
  if (isPhoneTakenOrLocked(rawPhone)) {
    res.status(409).json({ error: 'That number is already taken. Please generate a new unique number.' });
    return;
  }
  const challengeId = `otp_${crypto.randomBytes(12).toString('hex')}`;
  const otp = String(crypto.randomInt(100000, 999999));
  reservedPhones.set(rawPhone, Date.now() + PHONE_RESERVE_TTL_MS);
  otpChallenges.set(challengeId, {
    challengeId,
    phone: rawPhone,
    otp,
    verified: false,
    verifiedToken: '',
    expiresAtMs: Date.now() + OTP_TTL_MS,
  });
  res.json({ challengeId, phone: rawPhone, autoOtp: otp });
});

app.post('/api/auth/verify-otp', (req: Request, res: Response) => {
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.replace(/\D/g, '') : '';
  const challenge = otpChallenges.get(challengeId);
  if (!challenge || challenge.expiresAtMs < Date.now()) {
    res.status(400).json({ error: 'OTP expired. Please request a new number.' });
    return;
  }
  if (challenge.otp !== otp) {
    res.status(400).json({ error: 'Invalid OTP code.' });
    return;
  }
  challenge.verified = true;
  challenge.verifiedToken = crypto.randomBytes(24).toString('hex');
  res.json({ verifiedToken: challenge.verifiedToken, phone: challenge.phone });
});

app.post('/api/auth/create-account', (req: Request, res: Response) => {
  const verifiedToken = typeof req.body?.verifiedToken === 'string' ? req.body.verifiedToken : '';
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const avatar = typeof req.body?.avatar === 'string' ? req.body.avatar : '';
  const about =
    typeof req.body?.about === 'string' && req.body.about.trim()
      ? req.body.about.trim().slice(0, ABOUT_MAX)
      : 'Hey there! I am using Padmini Chat.';

  if (name.length < NAME_MIN || name.length > NAME_MAX) {
    res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    return;
  }
  if (!isValidImageUrl(avatar, AVATAR_MAX)) {
    res.status(400).json({ error: 'Invalid profile image format or size.' });
    return;
  }

  let matchedChallenge: OtpChallenge | null = null;
  for (const ch of otpChallenges.values()) {
    if (ch.verified && ch.verifiedToken === verifiedToken && ch.expiresAtMs >= Date.now()) {
      matchedChallenge = ch;
      break;
    }
  }
  if (!matchedChallenge) {
    res.status(400).json({ error: 'OTP verification expired. Please restart signup.' });
    return;
  }
  otpChallenges.delete(matchedChallenge.challengeId);
  reservedPhones.delete(matchedChallenge.phone);

  const taken = Object.values(db.users).some((u) => u.phone === matchedChallenge.phone);
  if (taken) {
    res.status(409).json({ error: 'That 10-digit number is already registered. Please generate a new one.' });
    return;
  }

  const nowMs = Date.now();
  const userId = `u_${crypto.randomBytes(8).toString('hex')}`;
  const user: PadminiUser = {
    id: userId,
    phone: matchedChallenge.phone,
    name,
    avatar,
    about,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  db.users[userId] = user;

  // Create shared Padmini Team Group when the first real user joins, and add every joined user
  let teamGroup = db.rooms['grp_padmini_team'];
  if (!teamGroup) {
    teamGroup = {
      roomId: 'grp_padmini_team',
      type: 'group',
      title: 'Padmini Team Group',
      participantIds: [userId],
      createdById: userId,
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      readBy: { [userId]: nowMs },
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    db.rooms['grp_padmini_team'] = teamGroup;
    db.messagesByRoom['grp_padmini_team'] = [];
  } else if (!teamGroup.participantIds.includes(userId)) {
    teamGroup.participantIds = [...teamGroup.participantIds, userId];
    teamGroup.updatedAtMs = nowMs;
  }

  const sessionToken = createSession(userId);
  setSessionCookie(req, res, sessionToken);

  broadcastAll({ type: 'user:joined', user });
  broadcastToUsers(teamGroup.participantIds, { type: 'room:updated', room: teamGroup });

  res.status(201).json({ user, sessionToken });
});

app.get('/api/auth/lookup', (req: Request, res: Response) => {
  const raw = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!raw) {
    res.json({ users: [] });
    return;
  }
  const qLower = raw.toLowerCase();
  const qDigits = raw.replace(/\D/g, '');
  const matches = Object.values(db.users)
    .filter((u) => {
      if (qDigits.length >= 3 && u.phone.includes(qDigits)) return true;
      return u.name.toLowerCase().includes(qLower);
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 12);

  res.json({ users: matches });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
  const agreed = req.body?.agreed === true;
  if (!agreed) {
    res.status(400).json({ error: 'Please confirm Agree to login.' });
    return;
  }
  const user = db.users[userId];
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const sessionToken = createSession(user.id);
  setSessionCookie(req, res, sessionToken);
  res.json({ user, sessionToken });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const token = extractSessionToken(req);
  if (token && db.sessions[token]) {
    delete db.sessions[token];
    persistDb(db);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// ---------- Sync Endpoint ----------
app.get('/api/sync', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const users = Object.values(db.users).sort((a, b) => a.name.localeCompare(b.name));
  const rooms = Object.values(db.rooms)
    .filter((r) => r.participantIds.includes(self.id))
    .sort((a, b) => (b.lastMessageAtMs || b.updatedAtMs) - (a.lastMessageAtMs || a.updatedAtMs));
  const messagesByRoom: Record<string, ChatMessage[]> = {};
  for (const r of rooms) {
    messagesByRoom[r.roomId] = db.messagesByRoom[r.roomId] ?? [];
  }
  const statuses = [...db.statuses].sort((a, b) => b.createdAtMs - a.createdAtMs);
  res.json({
    self,
    users,
    rooms,
    messagesByRoom,
    statuses,
    onlineUserIds: getOnlineUserIds(),
  });
});

// ---------- Profile ----------
app.patch('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const nextName =
    typeof req.body?.name === 'string' ? req.body.name.trim() : self.name;
  const nextAvatar =
    typeof req.body?.avatar === 'string' ? req.body.avatar : self.avatar;
  const nextAbout =
    typeof req.body?.about === 'string' ? req.body.about.trim().slice(0, ABOUT_MAX) : self.about;

  if (nextName.length < NAME_MIN || nextName.length > NAME_MAX) {
    res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    return;
  }
  if (!isValidImageUrl(nextAvatar, AVATAR_MAX)) {
    res.status(400).json({ error: 'Invalid profile image format or size.' });
    return;
  }

  self.name = nextName;
  self.avatar = nextAvatar;
  self.about = nextAbout || 'Hey there! I am using Padmini Chat.';
  self.updatedAtMs = Date.now();
  persistDb(db);

  broadcastAll({ type: 'user:updated', user: self });
  res.json({ user: self });
});

// ---------- Rooms & Persistent Messages ----------
app.post('/api/rooms/dm', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const otherUserId = typeof req.body?.otherUserId === 'string' ? req.body.otherUserId : '';
  const other = db.users[otherUserId];
  if (!other || other.id === self.id) {
    res.status(400).json({ error: 'Please select a valid user to chat with.' });
    return;
  }

  const roomId = makeDmRoomId(self.id, other.id);
  let room = db.rooms[roomId];
  if (!room) {
    const nowMs = Date.now();
    room = {
      roomId,
      type: 'dm',
      title: '',
      participantIds: [self.id, other.id],
      createdById: self.id,
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      readBy: { [self.id]: nowMs },
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    db.rooms[roomId] = room;
    db.messagesByRoom[roomId] = [];
    persistDb(db);
    broadcastToUsers(room.participantIds, { type: 'room:updated', room });
  }
  res.json({ room, messages: db.messagesByRoom[roomId] ?? [] });
});

app.post('/api/rooms/group', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const rawIds = Array.isArray(req.body?.participantIds) ? req.body.participantIds : [];
  if (title.length < 2 || title.length > GROUP_TITLE_MAX) {
    res.status(400).json({ error: 'Group name must be between 2 and 80 characters.' });
    return;
  }
  const validIds = Array.from(
    new Set([
      self.id,
      ...rawIds.filter((id: unknown): id is string => typeof id === 'string' && Boolean(db.users[id])),
    ]),
  ).slice(0, 100);

  if (validIds.length < 2) {
    res.status(400).json({ error: 'Select at least 1 other member for a group.' });
    return;
  }

  const nowMs = Date.now();
  const roomId = `grp_${crypto.randomBytes(6).toString('hex')}`;
  const room: ChatRoom = {
    roomId,
    type: 'group',
    title,
    participantIds: validIds,
    createdById: self.id,
    lastMessageText: '',
    lastMessageSender: '',
    lastMessageAtMs: 0,
    readBy: { [self.id]: nowMs },
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  db.rooms[roomId] = room;
  db.messagesByRoom[roomId] = [];
  persistDb(db);
  broadcastToUsers(room.participantIds, { type: 'room:updated', room });
  res.status(201).json({ room, messages: [] });
});

app.post('/api/rooms/:roomId/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const roomId = String(req.params.roomId || '');
  const room = db.rooms[roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > MESSAGE_MAX) {
    res.status(400).json({ error: `Message must be 1 to ${MESSAGE_MAX} characters.` });
    return;
  }

  const nowMs = Date.now();
  const message: ChatMessage = {
    id: `m_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    roomId,
    senderId: self.id,
    senderName: self.name,
    text,
    ts: nowMs,
  };

  if (!db.messagesByRoom[roomId]) {
    db.messagesByRoom[roomId] = [];
  }
  db.messagesByRoom[roomId].push(message);
  room.lastMessageText = makePreview(text);
  room.lastMessageSender = self.name;
  room.lastMessageAtMs = nowMs;
  room.readBy[self.id] = nowMs;
  room.updatedAtMs = nowMs;
  persistDb(db);

  broadcastToUsers(room.participantIds, { type: 'message:new', roomId, message, room });
  res.status(201).json({ message, room });
});

app.post('/api/rooms/:roomId/read', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const roomId = String(req.params.roomId || '');
  const room = db.rooms[roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const seenAtMs =
    typeof req.body?.seenAtMs === 'number' && Number.isFinite(req.body.seenAtMs)
      ? Math.min(Date.now() + 1000, Math.max(0, req.body.seenAtMs))
      : Date.now();
  if ((room.readBy[self.id] ?? 0) >= seenAtMs) {
    res.json({ room });
    return;
  }
  room.readBy[self.id] = seenAtMs;
  room.updatedAtMs = Date.now();
  persistDb(db);

  broadcastToUsers(room.participantIds, {
    type: 'room:read',
    roomId,
    userId: self.id,
    seenAtMs,
  });
  res.json({ room });
});

app.post('/api/rooms/:roomId/upload', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const roomId = String(req.params.roomId || '');
  const room = db.rooms[roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const originalName = sanitizeFileName(typeof req.body?.name === 'string' ? req.body.name : 'file');
  const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
  const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';
  const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim().slice(0, MESSAGE_MAX) : '';

  if (!ALLOWED_ATTACHMENT_MIMES.has(rawMime)) {
    res.status(400).json({ error: 'Unsupported file type. Allowed: Photo, PDF, Word, Excel, PowerPoint, TXT, CSV, ZIP.' });
    return;
  }
  if (!dataBase64) {
    res.status(400).json({ error: 'File data is missing.' });
    return;
  }

  const stripped = dataBase64.includes(',') ? dataBase64.split(',').pop() || '' : dataBase64;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
    res.status(400).json({ error: 'Invalid file encoding.' });
    return;
  }

  const buffer = Buffer.from(stripped, 'base64');
  if (buffer.length === 0 || buffer.length > FILE_UPLOAD_MAX_BYTES) {
    res.status(400).json({ error: 'File size must be under 10 MB.' });
    return;
  }

  const fileId = `f_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const storedName = `${crypto.randomBytes(16).toString('hex')}.bin`;
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const diskPath = path.resolve(UPLOAD_DIR, storedName);
  if (!diskPath.startsWith(UPLOAD_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid storage path.' });
    return;
  }
  fs.writeFileSync(diskPath, buffer);

  const kind = classifyAttachmentKind(rawMime, originalName);
  const nowMs = Date.now();
  db.files[fileId] = {
    fileId,
    roomId,
    uploaderId: self.id,
    storedName,
    originalName,
    mimeType: rawMime,
    kind,
    sizeBytes: buffer.length,
    createdAtMs: nowMs,
  };

  const attachment: ChatAttachment = {
    fileId,
    kind,
    name: originalName,
    mimeType: rawMime,
    sizeBytes: buffer.length,
    url: `/api/files/${fileId}`,
  };

  const message: ChatMessage = {
    id: `m_${nowMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    roomId,
    senderId: self.id,
    senderName: self.name,
    text: caption,
    ts: nowMs,
    attachment,
  };

  if (!db.messagesByRoom[roomId]) {
    db.messagesByRoom[roomId] = [];
  }
  db.messagesByRoom[roomId].push(message);
  room.lastMessageText = formatAttachmentPreview(attachment, caption);
  room.lastMessageSender = self.name;
  room.lastMessageAtMs = nowMs;
  room.readBy[self.id] = nowMs;
  room.updatedAtMs = nowMs;
  persistDb(db);

  broadcastToUsers(room.participantIds, { type: 'message:new', roomId, message, room });
  res.status(201).json({ message, room });
});

app.get('/api/files/:fileId', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const fileId = String(req.params.fileId || '');
  const rec = db.files[fileId];
  if (!rec) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  const room = db.rooms[rec.roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const diskPath = path.resolve(UPLOAD_DIR, rec.storedName);
  if (!diskPath.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(diskPath)) {
    res.status(404).json({ error: 'File missing on server.' });
    return;
  }

  const safeName = sanitizeFileName(rec.originalName).replace(/"/g, "'");
  const isInlineImage = INLINE_IMAGE_MIMES.has(rec.mimeType) && req.query.download !== '1';
  res.setHeader('Content-Type', rec.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', `${isInlineImage ? 'inline' : 'attachment'}; filename="${safeName}"`);
  res.sendFile(diskPath);
});

app.post('/api/rooms/:roomId/clear', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const roomId = String(req.params.roomId || '');
  const room = db.rooms[roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const oldMessages = db.messagesByRoom[roomId] ?? [];
  for (const m of oldMessages) {
    if (m.attachment?.fileId) removeStoredFile(m.attachment.fileId);
  }
  db.messagesByRoom[roomId] = [];
  room.lastMessageText = '';
  room.lastMessageSender = '';
  room.lastMessageAtMs = 0;
  room.updatedAtMs = Date.now();
  persistDb(db);

  broadcastToUsers(room.participantIds, { type: 'room:cleared', roomId, room });
  res.json({ room });
});

app.post('/api/rooms/:roomId/members', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const roomId = String(req.params.roomId || '');
  const room = db.rooms[roomId];
  if (!room || room.type !== 'group' || !room.participantIds.includes(self.id)) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }
  const memberId = typeof req.body?.userId === 'string' ? req.body.userId : '';
  if (!db.users[memberId]) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (!room.participantIds.includes(memberId)) {
    room.participantIds = [...room.participantIds, memberId];
    room.updatedAtMs = Date.now();
    persistDb(db);
    broadcastToUsers(room.participantIds, { type: 'room:updated', room });
  }
  res.json({ room });
});

app.delete('/api/rooms/:roomId', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const roomId = String(req.params.roomId || '');
  const room = db.rooms[roomId];
  if (!room || room.type !== 'group' || room.createdById !== self.id) {
    res.status(403).json({ error: 'Only the group creator can delete this group.' });
    return;
  }
  const oldMessages = db.messagesByRoom[roomId] ?? [];
  for (const m of oldMessages) {
    if (m.attachment?.fileId) removeStoredFile(m.attachment.fileId);
  }
  const participants = [...room.participantIds];
  delete db.rooms[roomId];
  delete db.messagesByRoom[roomId];
  persistDb(db);
  broadcastToUsers(participants, { type: 'room:deleted', roomId });
  res.json({ ok: true });
});

// ---------- User Status (Live to ALL Joined Users!) ----------
app.post('/api/statuses', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const kind = req.body?.kind === 'image' ? 'image' : 'text';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, STATUS_TEXT_MAX) : '';
  const bgColorRaw = typeof req.body?.bgColor === 'string' ? req.body.bgColor : '#008069';
  const bgColor = ALLOWED_STATUS_COLORS.has(bgColorRaw) ? bgColorRaw : '#008069';
  const imageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl : '';

  if (kind === 'text' && !text) {
    res.status(400).json({ error: 'Write something for your status.' });
    return;
  }
  if (kind === 'image' && (!imageUrl || !isValidImageUrl(imageUrl, STATUS_IMAGE_MAX))) {
    res.status(400).json({ error: 'Please select a valid photo for your status.' });
    return;
  }

  const status: UserStatus = {
    id: `st_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    userId: self.id,
    kind,
    text,
    bgColor,
    imageUrl: kind === 'image' ? imageUrl : '',
    createdAtMs: Date.now(),
    viewerIds: [],
  };

  db.statuses.unshift(status);
  // Keep latest 200 statuses bounded
  if (db.statuses.length > 200) {
    db.statuses.length = 200;
  }
  persistDb(db);

  broadcastAll({ type: 'status:new', status });
  res.status(201).json({ status });
});

app.post('/api/statuses/:statusId/view', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const statusId = String(req.params.statusId || '');
  const status = db.statuses.find((s) => s.id === statusId);
  if (!status) {
    res.status(404).json({ error: 'Status not found.' });
    return;
  }
  if (status.userId !== self.id && !status.viewerIds.includes(self.id)) {
    status.viewerIds.push(self.id);
    persistDb(db);
    broadcastAll({ type: 'status:viewed', statusId, viewerId: self.id });
  }
  res.json({ status });
});

app.delete('/api/statuses/:statusId', requireAuth, (req: AuthedRequest, res: Response) => {
  const self = req.user!;
  const statusId = String(req.params.statusId || '');
  const idx = db.statuses.findIndex((s) => s.id === statusId);
  if (idx === -1) {
    res.status(404).json({ error: 'Status not found.' });
    return;
  }
  if (db.statuses[idx].userId !== self.id) {
    res.status(403).json({ error: 'You can only delete your own status.' });
    return;
  }
  db.statuses.splice(idx, 1);
  persistDb(db);
  broadcastAll({ type: 'status:deleted', statusId });
  res.json({ ok: true });
});

// ---------- Vite Dev / Static Prod Serving ----------
async function start() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const indexFile = path.resolve(DIST_DIR, 'index.html');
      if (indexFile.startsWith(DIST_DIR + path.sep) && fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Padmini Chat server running on http://localhost:${PORT}`);
  });
}

void start();
