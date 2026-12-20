import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { createServer } from 'node:http';
import { Server as SocketServer } from 'socket.io';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { driveStatusFor, exchangeCode, googleAccount, legacyConnection, mirrorMaterial, oauthClient } from './drive.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
const DATA = process.env.SKYCHAT_DATA || path.join(ROOT, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const DB_PATH = path.join(DATA, 'skychat.db');
const WEB_DIST = process.env.SKYCHAT_WEB || path.join(ROOT, '..', 'web', 'dist');
const PORT = Number(process.env.PORT || 12001);
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
const SUPABASE_READY = Boolean(SUPABASE_URL && SUPABASE_KEY);
const MAX_FILE = Number(process.env.SKYCHAT_MAX_FILE || 250 * 1024 * 1024);

fs.mkdirSync(UPLOADS, { recursive: true });
const secretFile = path.join(DATA, '.secret');
if (!process.env.SKYCHAT_SECRET && !fs.existsSync(secretFile)) {
  fs.writeFileSync(secretFile, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
}
const SECRET = process.env.SKYCHAT_SECRET || fs.readFileSync(secretFile, 'utf8').trim();
const DRIVE_KEY = crypto.createHash('sha256').update(`drive:${SECRET}`).digest();

function encryptSecret(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DRIVE_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptSecret(value) {
  const [version, iv, tag, data] = String(value).split(':');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Stored Drive token is invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', DRIVE_KEY, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    password_salt TEXT,
    google_sub TEXT UNIQUE,
    avatar_url TEXT,
    accent TEXT NOT NULL DEFAULT 'sky',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS conversation_members (
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL,
    last_read_at TEXT,
    PRIMARY KEY (conversation_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    stored_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL DEFAULT '',
    file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
    reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
    forwarded INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'text',
    meta TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
  CREATE TABLE IF NOT EXISTS message_reactions (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'text',
    text TEXT NOT NULL DEFAULT '',
    caption TEXT NOT NULL DEFAULT '',
    gif_url TEXT NOT NULL DEFAULT '',
    music_url TEXT NOT NULL DEFAULT '',
    music_title TEXT NOT NULL DEFAULT '',
    background TEXT NOT NULL DEFAULT 'sky',
    file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stories_created ON stories(created_at);
  CREATE TABLE IF NOT EXISTS user_keys (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    public_jwk TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS study_materials (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    stored_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS study_results (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    score INTEGER NOT NULL,
    total INTEGER NOT NULL,
    taken_at TEXT NOT NULL,
    synced_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS study_attempts (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'practice',
    score INTEGER NOT NULL,
    total INTEGER NOT NULL,
    taken_at TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    payload TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_study_attempts_owner ON study_attempts(owner_id, taken_at);
  CREATE TABLE IF NOT EXISTS study_questions (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_id TEXT NOT NULL,
    source_id TEXT,
    created_at TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_questions_owner ON study_questions(owner_id, created_at);
  CREATE TABLE IF NOT EXISTS study_subjects (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_subjects_owner ON study_subjects(owner_id, created_at);
  CREATE TABLE IF NOT EXISTS study_ai_conversations (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_ai_conversations_owner ON study_ai_conversations(owner_id, updated_at);
  CREATE TABLE IF NOT EXISTS study_deletions (
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    target_id TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (owner_id, kind, target_id)
  );
  CREATE INDEX IF NOT EXISTS idx_study_deletions_owner ON study_deletions(owner_id, deleted_at);
  CREATE TABLE IF NOT EXISTS drive_connections (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    refresh_token TEXT NOT NULL,
    account_email TEXT,
    root_folder_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('messages', 'reply_to_id', 'TEXT');
ensureColumn('messages', 'forwarded', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('messages', 'kind', "TEXT NOT NULL DEFAULT 'text'");
ensureColumn('messages', 'meta', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('messages', 'delivered_at', 'TEXT');
ensureColumn('messages', 'read_at', 'TEXT');
ensureColumn('users', 'buddy_code', 'TEXT');
ensureColumn('conversations', 'theme', 'TEXT');
ensureColumn('study_materials', 'source_id', 'TEXT');
ensureColumn('study_materials', 'drive_file_id', 'TEXT');
ensureColumn('study_materials', 'drive_url', 'TEXT');
ensureColumn('study_materials', 'drive_synced_at', 'TEXT');
ensureColumn('study_materials', 'drive_error', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_buddy_code ON users(buddy_code)');

const BUDDY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function normalizeBuddyCode(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw ? (raw.startsWith('SKY') ? raw : `SKY${raw}`) : '';
}

function formatBuddyCode(value) {
  const code = normalizeBuddyCode(value);
  return code ? `${code.slice(0, 3)}-${code.slice(3)}` : '';
}

function newBuddyCode() {
  let code = '';
  do {
    code = `SKY${Array.from(crypto.randomBytes(6), (byte) => BUDDY_ALPHABET[byte % BUDDY_ALPHABET.length]).join('')}`;
  } while (db.prepare('SELECT 1 FROM users WHERE buddy_code = ?').get(code));
  return code;
}

function ensureBuddyCodes() {
  const rows = db.prepare("SELECT id FROM users WHERE buddy_code IS NULL OR buddy_code = ''").all();
  const assign = db.prepare('UPDATE users SET buddy_code = ? WHERE id = ?');
  for (const row of rows) assign.run(newBuddyCode(), row.id);
}

ensureBuddyCodes();

const app = express();
const server = createServer(app);
const io = new SocketServer(server, {
  cors: { origin: true, credentials: false },
  maxHttpBufferSize: 4.5e6,
});

app.use(cors({ origin: true }));
app.use(express.json({ limit: '4mb' }));
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (_req, _file, cb) => cb(null, crypto.randomBytes(18).toString('hex')),
  }),
  limits: { fileSize: MAX_FILE, files: 1 },
});

const now = () => new Date().toISOString();

function driveConnectionFor(user) {
  if (!user?.id) return null;
  const row = db.prepare('SELECT * FROM drive_connections WHERE user_id = ?').get(user.id);
  if (!row) return null;
  try {
    return {
      key: user.id,
      refresh_token: decryptSecret(row.refresh_token),
      root_folder_id: row.root_folder_id || '',
      account_email: row.account_email || '',
    };
  } catch {
    return null;
  }
}

function driveReadyFor(user) {
  return Boolean(driveConnectionFor(user));
}

function ensureLegacyDriveConnection() {
  const legacy = legacyConnection();
  if (!legacy?.account_email) return;
  const owner = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(legacy.account_email);
  if (!owner) return;
  const existing = db.prepare('SELECT 1 FROM drive_connections WHERE user_id = ?').get(owner.id);
  if (existing) return;
  db.prepare(
    'INSERT INTO drive_connections (user_id, refresh_token, account_email, root_folder_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(owner.id, encryptSecret(legacy.refresh_token), legacy.account_email, legacy.root_folder_id || '', now(), now());
}

ensureLegacyDriveConnection();
const id = (prefix) => `${prefix}_${crypto.randomBytes(12).toString('hex')}`;

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatar_url || '',
    accent: row.accent || 'sky',
    buddyCode: formatBuddyCode(row.buddy_code),
    hasE2eKey: Boolean(db.prepare('SELECT 1 FROM user_keys WHERE user_id = ?').get(row.id)),
    createdAt: row.created_at,
  };
}

function signToken(user) {
  const payload = Buffer.from(
    JSON.stringify({ sub: user.id, exp: Date.now() + 100 * 365 * 24 * 60 * 60 * 1000 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.sub || !data?.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function tokenFromReq(req) {
  const header = req.headers.authorization || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
  return bearer || (typeof req.query.token === 'string' ? req.query.token : '');
}

function requireUser(req, res, next) {
  const data = verifyToken(tokenFromReq(req));
  const user = data && db.prepare('SELECT * FROM users WHERE id = ?').get(data.sub);
  if (!user) return res.status(401).json({ error: 'Please sign in again.' });
  req.user = user;
  next();
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

function checkPassword(password, user) {
  if (!user?.password_hash || !user?.password_salt) return false;
  const actual = crypto.scryptSync(password, user.password_salt, 64);
  const expected = Buffer.from(user.password_hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function conversationFor(userA, userB) {
  const existing = db
    .prepare(
      `SELECT c.* FROM conversations c
       JOIN conversation_members a ON a.conversation_id = c.id AND a.user_id = ?
       JOIN conversation_members b ON b.conversation_id = c.id AND b.user_id = ?
       LIMIT 1`
    )
    .get(userA, userB);
  if (existing) return existing;
  const conversation = { id: id('conv'), created_at: now(), updated_at: now() };
  db.prepare('INSERT INTO conversations (id, created_at, updated_at) VALUES (?, ?, ?)').run(
    conversation.id,
    conversation.created_at,
    conversation.updated_at
  );
  const member = db.prepare(
    'INSERT INTO conversation_members (conversation_id, user_id, joined_at) VALUES (?, ?, ?)'
  );
  member.run(conversation.id, userA, now());
  member.run(conversation.id, userB, now());
  return conversation;
}

function isMember(conversationId, userId) {
  return Boolean(
    db
      .prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, userId)
  );
}

const onlineUsers = new Map();
const callSessions = new Map();

function setOnline(userId, socketId) {
  const sockets = onlineUsers.get(userId) || new Set();
  sockets.add(socketId);
  onlineUsers.set(userId, sockets);
}

function setOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;
  sockets.delete(socketId);
  if (!sockets.size) onlineUsers.delete(userId);
}

function peerFor(conversationId, userId) {
  return db
    .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ? LIMIT 1')
    .get(conversationId, userId)?.user_id;
}

function markDelivered(conversationId, userId) {
  const at = now();
  const result = db
    .prepare(
      `UPDATE messages SET delivered_at = ?
       WHERE conversation_id = ? AND sender_id <> ? AND delivered_at IS NULL`
    )
    .run(at, conversationId, userId);
  return result.changes ? at : null;
}

function markRead(conversationId, userId) {
  const at = now();
  const result = db
    .prepare(
      `UPDATE messages SET delivered_at = COALESCE(delivered_at, ?), read_at = ?
       WHERE conversation_id = ? AND sender_id <> ? AND read_at IS NULL`
    )
    .run(at, at, conversationId, userId);
  return result.changes ? at : null;
}

function isBuddy(userA, userB) {
  if (userA === userB) return true;
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM conversation_members a
         JOIN conversation_members b ON b.conversation_id = a.conversation_id
         WHERE a.user_id = ? AND b.user_id = ? LIMIT 1`
      )
      .get(userA, userB)
  );
}

function filePayload(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.original_name,
    mime: row.mime,
    size: row.size,
    url: `/api/files/${row.id}`,
  };
}

function reactionsFor(messageId) {
  const rows = db
    .prepare(
      `SELECT r.emoji, u.id, u.name FROM message_reactions r
       JOIN users u ON u.id = r.user_id
       WHERE r.message_id = ? ORDER BY r.created_at ASC`
    )
    .all(messageId);
  const grouped = new Map();
  for (const row of rows) {
    const current = grouped.get(row.emoji) || { emoji: row.emoji, count: 0, users: [] };
    current.count += 1;
    current.users.push({ id: row.id, name: row.name });
    grouped.set(row.emoji, current);
  }
  return [...grouped.values()];
}

function parseMeta(value) {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function replySummary(messageId) {
  if (!messageId) return null;
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
  if (!row) return null;
  const sender = db.prepare('SELECT * FROM users WHERE id = ?').get(row.sender_id);
  const file = row.file_id ? db.prepare('SELECT * FROM files WHERE id = ?').get(row.file_id) : null;
  const meta = parseMeta(row.meta);
  return {
    id: row.id,
    senderName: sender?.name || 'Someone',
    body: row.body,
    kind: row.kind || 'text',
    meta,
    encrypted: Boolean(meta.encrypted),
    fileName: file?.original_name || '',
  };
}

function messagePayload(row, viewerId = '') {
  if (!row) return null;
  const file = row.file_id ? db.prepare('SELECT * FROM files WHERE id = ?').get(row.file_id) : null;
  const sender = db.prepare('SELECT * FROM users WHERE id = ?').get(row.sender_id);
  const meta = parseMeta(row.meta);
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    sender: publicUser(sender),
    body: row.body,
    kind: row.kind || 'text',
    meta,
    encrypted: Boolean(meta.encrypted),
    forwarded: Boolean(row.forwarded),
    replyTo: replySummary(row.reply_to_id),
    reactions: reactionsFor(row.id),
    createdAt: row.created_at,
    deliveredAt: row.delivered_at || null,
    readAt: row.read_at || null,
    file: filePayload(file),
  };
}

function conversationTheme(raw) {
  if (!raw) return null;
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!value || typeof value !== 'object') return null;
    return {
      preset: String(value.preset || 'sky').slice(0, 40),
      photo: typeof value.photo === 'string' ? value.photo : '',
      transparency: Math.min(95, Math.max(0, Number(value.transparency) || 18)),
      size: Math.min(180, Math.max(40, Number(value.size) || 100)),
    };
  } catch {
    return null;
  }
}

function conversationsFor(userId) {
  const rows = db
    .prepare(
      `SELECT c.id, c.updated_at, c.theme,
        (SELECT id FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_id
       FROM conversations c
       JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = ?
       ORDER BY c.updated_at DESC`
    )
    .all(userId);
  return rows.map((row) => {
    const peer = db
      .prepare(
        `SELECT u.* FROM users u
         JOIN conversation_members m ON m.user_id = u.id
         WHERE m.conversation_id = ? AND u.id <> ? LIMIT 1`
      )
      .get(row.id, userId);
    const last = row.last_id ? db.prepare('SELECT * FROM messages WHERE id = ?').get(row.last_id) : null;
    return {
      id: row.id,
      updatedAt: row.updated_at,
      peer: publicUser(peer),
      theme: conversationTheme(row.theme),
      lastMessage: last ? messagePayload(last, userId) : null,
    };
  });
}

function broadcastMessage(conversationId, message) {
  const members = db
    .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
    .all(conversationId);
  io.to(`conversation:${conversationId}`).emit('message:new', message);
  for (const member of members) io.to(`user:${member.user_id}`).emit('conversation:changed', { conversationId });
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'skychat',
    time: now(),
    google: Boolean(GOOGLE_CLIENT_ID),
    supabase: SUPABASE_READY,
  });
});

app.get('/api/config', (_req, res) => {
  res.json({
    googleClientId: GOOGLE_CLIENT_ID,
    supabaseUrl: SUPABASE_URL,
    supabaseKey: SUPABASE_READY ? SUPABASE_KEY : '',
    skyprepUrl: process.env.SKYPREP_URL || '',
  });
});

app.post('/api/auth/register', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (name.length < 2) return res.status(400).json({ error: 'Enter your name.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email.' });
  if (password.length < 8) return res.status(400).json({ error: 'Use at least 8 characters for your password.' });
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'That email already has an account.' });
  }
  const { salt, hash } = hashPassword(password);
  const user = { id: id('user'), name, email, created_at: now(), buddy_code: newBuddyCode() };
  db.prepare(
    'INSERT INTO users (id, name, email, password_hash, password_salt, buddy_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(user.id, name, email, hash, salt, user.buddy_code, user.created_at);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !checkPassword(password, user)) {
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/google', async (req, res) => {
  if (!GOOGLE_CLIENT_ID) {
    return res.status(501).json({
      error:
        'Google sign-in is not configured. Set GOOGLE_CLIENT_ID on the server and VITE_GOOGLE_CLIENT_ID for the web build.',
    });
  }
  const credential = String(req.body?.credential || '');
  if (!credential) return res.status(400).json({ error: 'Google credential is missing.' });
  try {
    const response = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!response.ok) throw new Error('Google token was rejected.');
    const info = await response.json();
    if (info.aud !== GOOGLE_CLIENT_ID) throw new Error('Google token audience mismatch.');
    if (String(info.email_verified) !== 'true') throw new Error('Google email is not verified.');
    const email = String(info.email || '').toLowerCase();
    const sub = String(info.sub || '');
    if (!email || !sub) throw new Error('Google account did not return an email.');
    let user = db.prepare('SELECT * FROM users WHERE google_sub = ? OR email = ?').get(sub, email);
    if (!user) {
      const created = {
        id: id('user'),
        name: String(info.name || email.split('@')[0]).slice(0, 80),
        email,
        google_sub: sub,
        avatar_url: String(info.picture || ''),
        buddy_code: newBuddyCode(),
        created_at: now(),
      };
      db.prepare(
        'INSERT INTO users (id, name, email, google_sub, avatar_url, buddy_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(created.id, created.name, created.email, created.google_sub, created.avatar_url, created.buddy_code, created.created_at);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(created.id);
    } else if (!user.google_sub) {
      db.prepare(
        "UPDATE users SET google_sub = ?, avatar_url = COALESCE(NULLIF(avatar_url, ''), ?) WHERE id = ?"
      ).run(sub, String(info.picture || ''), user.id);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    }
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (error) {
    res.status(401).json({ error: error instanceof Error ? error.message : 'Google sign-in failed.' });
  }
});

app.post('/api/auth/supabase', async (req, res) => {
  if (!SUPABASE_READY) {
    return res.status(501).json({
      error: 'Supabase sign-in is not configured. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY on the server.',
    });
  }
  const accessToken = String(req.body?.accessToken || '');
  if (!accessToken) return res.status(400).json({ error: 'Supabase access token is missing.' });
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Supabase session was rejected.');
    const info = await response.json();
    const email = String(info.email || '').trim().toLowerCase();
    const sub = String(info.id || '');
    if (!email || !sub) throw new Error('Supabase account did not return an email.');
    const metadata = info.user_metadata || {};
    const googleSub = `supabase:${sub}`;
    let user = db.prepare('SELECT * FROM users WHERE google_sub = ? OR email = ?').get(googleSub, email);
    if (!user) {
      const created = {
        id: id('user'),
        name: String(metadata.full_name || metadata.name || metadata.user_name || email.split('@')[0]).trim().slice(0, 80),
        email,
        google_sub: googleSub,
        avatar_url: String(metadata.avatar_url || metadata.picture || ''),
        buddy_code: newBuddyCode(),
        created_at: now(),
      };
      db.prepare(
        'INSERT INTO users (id, name, email, google_sub, avatar_url, buddy_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(created.id, created.name, created.email, created.google_sub, created.avatar_url, created.buddy_code, created.created_at);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(created.id);
    } else if (!user.google_sub) {
      db.prepare(
        "UPDATE users SET google_sub = ?, avatar_url = COALESCE(NULLIF(avatar_url, ''), ?) WHERE id = ?"
      ).run(googleSub, String(metadata.avatar_url || metadata.picture || ''), user.id);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    }
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (error) {
    res.status(401).json({ error: error instanceof Error ? error.message : 'Supabase sign-in failed.' });
  }
});

app.get('/api/me', requireUser, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

app.patch('/api/me', requireUser, (req, res) => {
  const raw = req.body?.nickname ?? req.body?.name;
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return res.status(400).json({ error: 'Add a nickname first.' });
  if (name.length > 40) return res.status(400).json({ error: 'Keep the nickname to 40 characters or fewer.' });
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(user) });
});

app.get('/api/users', requireUser, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const code = normalizeBuddyCode(q);
  const rows = q
    ? db
        .prepare(
          `SELECT * FROM users WHERE id <> ?
           AND (LOWER(name) LIKE ? OR LOWER(email) LIKE ? OR buddy_code = ?)
           ORDER BY name LIMIT 20`
        )
        .all(req.user.id, `%${q}%`, `%${q}%`, code)
    : db.prepare('SELECT * FROM users WHERE id <> ? ORDER BY name LIMIT 20').all(req.user.id);
  res.json({ users: rows.map(publicUser) });
});

app.put('/api/keys', requireUser, (req, res) => {
  const key = req.body?.publicKey;
  if (!key || key.kty !== 'EC' || key.crv !== 'P-256' || !key.x || !key.y) {
    return res.status(400).json({ error: 'That public key is not valid.' });
  }
  db.prepare(
    `INSERT INTO user_keys (user_id, public_jwk, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET public_jwk = excluded.public_jwk, updated_at = excluded.updated_at`
  ).run(req.user.id, JSON.stringify(key), now());
  res.json({ ok: true });
});

app.get('/api/users/:id/key', requireUser, (req, res) => {
  if (req.params.id !== req.user.id && !isBuddy(req.user.id, req.params.id)) {
    return res.status(403).json({ error: 'You can only read keys from your study buddies.' });
  }
  const row = db.prepare('SELECT * FROM user_keys WHERE user_id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'This study buddy has not set up encryption yet.' });
  try {
    res.json({ publicKey: JSON.parse(row.public_jwk) });
  } catch {
    res.status(500).json({ error: 'The saved public key is not readable.' });
  }
});

function storyPayload(row) {
  const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(row.owner_id);
  const file = row.file_id ? db.prepare('SELECT * FROM files WHERE id = ?').get(row.file_id) : null;
  return {
    id: row.id,
    owner: publicUser(owner),
    kind: row.kind,
    text: row.text,
    caption: row.caption,
    gifUrl: row.gif_url,
    musicUrl: row.music_url,
    musicTitle: row.music_title,
    background: row.background,
    file: filePayload(file),
    createdAt: row.created_at,
    expiresAt: new Date(new Date(row.created_at).getTime() + 24 * 60 * 60 * 1000).toISOString(),
  };
}

function broadcastStory(ownerId, story) {
  const peers = db
    .prepare(
      `SELECT DISTINCT b.user_id FROM conversation_members a
       JOIN conversation_members b ON b.conversation_id = a.conversation_id
       WHERE a.user_id = ? AND b.user_id <> ?`
    )
    .all(ownerId, ownerId);
  for (const peer of peers) io.to(`user:${peer.user_id}`).emit('story:new', { story });
  io.to(`user:${ownerId}`).emit('story:new', { story });
}

app.get('/api/stories', requireUser, (req, res) => {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const rows = db.prepare('SELECT * FROM stories WHERE created_at >= ? ORDER BY created_at DESC LIMIT 80').all(cutoff);
  const visible = rows.filter((row) => row.owner_id === req.user.id || isBuddy(req.user.id, row.owner_id));
  res.json({ stories: visible.map(storyPayload) });
});

app.post('/api/stories', requireUser, upload.single('file'), (req, res) => {
  const kind = ['text', 'photo', 'gif', 'music', 'emoji'].includes(req.body?.kind) ? req.body.kind : 'text';
  const text = String(req.body?.text || '').slice(0, 600);
  const caption = String(req.body?.caption || '').slice(0, 300);
  const gifUrl = String(req.body?.gifUrl || '').slice(0, 1200);
  const musicUrl = String(req.body?.musicUrl || '').slice(0, 1200);
  const musicTitle = String(req.body?.musicTitle || '').slice(0, 120);
  const background = String(req.body?.background || 'sky').slice(0, 24);
  const safeUrl = (value) => (!value || /^https?:\/\//i.test(value) ? value : '');
  if (kind === 'photo' && !req.file) return res.status(400).json({ error: 'Choose a photo for your story.' });
  if (kind === 'gif' && !safeUrl(gifUrl) && !req.file) return res.status(400).json({ error: 'Add a GIF link or upload a GIF.' });
  if (kind === 'music' && !safeUrl(musicUrl) && !req.file) return res.status(400).json({ error: 'Add a music link or upload an audio file.' });
  if (kind === 'text' && !text.trim()) return res.status(400).json({ error: 'Write something for your story.' });
  let fileId = null;
  if (req.file) {
    const file = {
      id: id('file'),
      owner_id: req.user.id,
      original_name: req.file.originalname.slice(0, 180),
      mime: req.file.mimetype || 'application/octet-stream',
      size: req.file.size,
      stored_name: req.file.filename,
      created_at: now(),
    };
    db.prepare(
      'INSERT INTO files (id, owner_id, original_name, mime, size, stored_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(file.id, file.owner_id, file.original_name, file.mime, file.size, file.stored_name, file.created_at);
    fileId = file.id;
  }
  const story = {
    id: id('story'),
    owner_id: req.user.id,
    kind,
    text,
    caption,
    gif_url: safeUrl(gifUrl),
    music_url: safeUrl(musicUrl),
    music_title: musicTitle,
    background,
    file_id: fileId,
    created_at: now(),
  };
  db.prepare(
    'INSERT INTO stories (id, owner_id, kind, text, caption, gif_url, music_url, music_title, background, file_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(story.id, story.owner_id, story.kind, story.text, story.caption, story.gif_url, story.music_url, story.music_title, story.background, story.file_id, story.created_at);
  const payload = storyPayload(story);
  broadcastStory(req.user.id, payload);
  res.status(201).json({ story: payload });
});

app.delete('/api/stories/:id', requireUser, (req, res) => {
  const story = db.prepare('SELECT * FROM stories WHERE id = ?').get(req.params.id);
  if (!story) return res.status(404).json({ error: 'That story was not found.' });
  if (story.owner_id !== req.user.id) return res.status(403).json({ error: 'That is not your story.' });
  db.prepare('DELETE FROM stories WHERE id = ?').run(story.id);
  res.json({ ok: true });
});

app.get('/api/conversations', requireUser, (req, res) => {
  res.json({ conversations: conversationsFor(req.user.id) });
});

app.post('/api/conversations', requireUser, (req, res) => {
  let peerId = String(req.body?.peerId || '');
  const code = normalizeBuddyCode(req.body?.code);
  if (!peerId && code) {
    const byCode = db.prepare('SELECT * FROM users WHERE buddy_code = ?').get(code);
    if (!byCode) return res.status(404).json({ error: 'That study buddy code was not found.' });
    peerId = byCode.id;
  }
  if (!peerId) return res.status(400).json({ error: 'Choose a study buddy or enter their code.' });
  if (peerId === req.user.id) return res.status(400).json({ error: 'That is your own buddy code.' });
  const peer = db.prepare('SELECT * FROM users WHERE id = ?').get(peerId);
  if (!peer) return res.status(404).json({ error: 'That account was not found.' });
  const conversation = conversationFor(req.user.id, peerId);
  const all = conversationsFor(req.user.id);
  res.status(201).json({ conversation: all.find((item) => item.id === conversation.id) });
});

app.put('/api/conversations/:id/theme', requireUser, (req, res) => {
  const conversationId = req.params.id;
  if (!isMember(conversationId, req.user.id)) return res.status(403).json({ error: 'Not your conversation.' });
  const theme = conversationTheme(req.body?.theme);
  if (!theme) return res.status(400).json({ error: 'That theme could not be saved.' });
  if (theme.photo && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(theme.photo)) {
    return res.status(400).json({ error: 'That photo could not be saved.' });
  }
  if (theme.photo.length > 3_500_000) return res.status(413).json({ error: 'That photo is too large to share.' });
  db.prepare('UPDATE conversations SET theme = ? WHERE id = ?').run(JSON.stringify(theme), conversationId);
  io.to(`conversation:${conversationId}`).emit('conversation:theme', { conversationId, theme });
  res.json({ theme });
});

app.get('/api/conversations/:id/messages', requireUser, (req, res) => {
  const { id: conversationId } = req.params;
  if (!isMember(conversationId, req.user.id)) return res.status(403).json({ error: 'Not your conversation.' });
  const readAt = markRead(conversationId, req.user.id);
  if (readAt) {
    io.to(`conversation:${conversationId}`).emit('message:status', {
      conversationId,
      deliveredAt: readAt,
      readAt,
    });
  }
  const rows = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 500')
    .all(conversationId);
  res.json({ messages: rows.map((row) => messagePayload(row, req.user.id)) });
});

app.post('/api/conversations/:id/messages', requireUser, upload.single('file'), (req, res) => {
  const { id: conversationId } = req.params;
  if (!isMember(conversationId, req.user.id)) return res.status(403).json({ error: 'Not your conversation.' });
  const body = String(req.body?.body || '').slice(0, 20000);
  const kind = ['text', 'devotion', 'contact', 'encrypted', 'call', 'voice', 'system'].includes(req.body?.kind) ? req.body.kind : 'text';
  const replyToId = String(req.body?.replyToId || '') || null;
  let meta = {};
  try {
    const parsed = JSON.parse(String(req.body?.meta || '{}'));
    if (parsed && typeof parsed === 'object') meta = parsed;
  } catch {
    return res.status(400).json({ error: 'The message attachment is not valid.' });
  }
  let fileId = null;
  if (req.file) {
    const file = {
      id: id('file'),
      owner_id: req.user.id,
      original_name: req.file.originalname.slice(0, 180),
      mime: req.file.mimetype || 'application/octet-stream',
      size: req.file.size,
      stored_name: req.file.filename,
      created_at: now(),
    };
    db.prepare(
      'INSERT INTO files (id, owner_id, original_name, mime, size, stored_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(file.id, file.owner_id, file.original_name, file.mime, file.size, file.stored_name, file.created_at);
    fileId = file.id;
  }
  if (!body && !fileId && kind === 'text') return res.status(400).json({ error: 'Write a message or attach something.' });
  if (replyToId && !db.prepare('SELECT 1 FROM messages WHERE id = ? AND conversation_id = ?').get(replyToId, conversationId)) {
    return res.status(400).json({ error: 'The message you are replying to is no longer available.' });
  }
  const message = {
    id: id('msg'),
    conversation_id: conversationId,
    sender_id: req.user.id,
    body,
    file_id: fileId,
    reply_to_id: replyToId,
    forwarded: req.body?.forwarded === '1' ? 1 : 0,
    kind,
    meta: JSON.stringify(meta),
    created_at: now(),
  };
  db.prepare(
    'INSERT INTO messages (id, conversation_id, sender_id, body, file_id, reply_to_id, forwarded, kind, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(message.id, message.conversation_id, message.sender_id, message.body, message.file_id, message.reply_to_id, message.forwarded, message.kind, message.meta, message.created_at);
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(message.created_at, conversationId);
  const peerId = peerFor(conversationId, req.user.id);
  const deliveredAt = peerId && onlineUsers.has(peerId) ? now() : null;
  if (deliveredAt) {
    db.prepare('UPDATE messages SET delivered_at = ? WHERE id = ?').run(deliveredAt, message.id);
  }
  message.delivered_at = deliveredAt;
  message.read_at = null;
  const payload = messagePayload(message, req.user.id);
  broadcastMessage(conversationId, payload);
  res.status(201).json({ message: payload });
});

function deleteFileIfUnused(fileId) {
  if (!fileId) return;
  const stillUsed = db.prepare('SELECT 1 FROM messages WHERE file_id = ? LIMIT 1').get(fileId);
  if (stillUsed) return;
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  if (!file) return;
  try {
    fs.unlinkSync(path.join(UPLOADS, file.stored_name));
  } catch {
    // The file may already be gone; the database row is still safe to remove.
  }
  db.prepare('DELETE FROM files WHERE id = ?').run(fileId);
}

app.delete('/api/messages/:id', requireUser, (req, res) => {
  const message = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
  if (!message) return res.status(404).json({ error: 'That message was not found.' });
  if (!isMember(message.conversation_id, req.user.id)) return res.status(403).json({ error: 'Not your conversation.' });
  if (message.sender_id !== req.user.id) return res.status(403).json({ error: 'You can only unsend your own messages.' });
  db.prepare('DELETE FROM messages WHERE id = ?').run(message.id);
  deleteFileIfUnused(message.file_id);
  io.to(`conversation:${message.conversation_id}`).emit('message:deleted', {
    conversationId: message.conversation_id,
    messageId: message.id,
  });
  const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?').all(message.conversation_id);
  for (const member of members) io.to(`user:${member.user_id}`).emit('conversation:changed', { conversationId: message.conversation_id });
  res.json({ ok: true });
});

app.delete('/api/conversations/:id', requireUser, (req, res) => {
  const conversationId = req.params.id;
  if (!isMember(conversationId, req.user.id)) return res.status(403).json({ error: 'Not your conversation.' });
  const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?').all(conversationId);
  const files = db.prepare('SELECT file_id FROM messages WHERE conversation_id = ? AND file_id IS NOT NULL').all(conversationId);
  db.prepare('DELETE FROM conversations WHERE id = ?').run(conversationId);
  for (const row of files) deleteFileIfUnused(row.file_id);
  io.to(`conversation:${conversationId}`).emit('conversation:deleted', { conversationId });
  for (const member of members) io.to(`user:${member.user_id}`).emit('conversation:deleted', { conversationId });
  res.json({ ok: true });
});

function broadcastReaction(conversationId, messageId, reactions) {
  io.to(`conversation:${conversationId}`).emit('message:reaction', { conversationId, messageId, reactions });
  const members = db
    .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
    .all(conversationId);
  for (const member of members) io.to(`user:${member.user_id}`).emit('conversation:changed', { conversationId });
}

app.post('/api/messages/:id/reactions', requireUser, (req, res) => {
  const message = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
  if (!message) return res.status(404).json({ error: 'That message was not found.' });
  if (!isMember(message.conversation_id, req.user.id)) return res.status(403).json({ error: 'Not your conversation.' });
  const emoji = String(req.body?.emoji || '');
  const allowed = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  if (!allowed.includes(emoji)) return res.status(400).json({ error: 'Choose a supported reaction.' });
  const existing = db
    .prepare('SELECT * FROM message_reactions WHERE message_id = ? AND user_id = ?')
    .get(message.id, req.user.id);
  if (existing?.emoji === emoji) {
    db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').run(message.id, req.user.id);
  } else {
    db.prepare(
      `INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`
    ).run(message.id, req.user.id, emoji, now());
  }
  const reactions = reactionsFor(message.id);
  broadcastReaction(message.conversation_id, message.id, reactions);
  res.json({ reactions });
});

app.post('/api/messages/:id/forward', requireUser, (req, res) => {
  const source = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
  if (!source) return res.status(404).json({ error: 'That message was not found.' });
  if (!isMember(source.conversation_id, req.user.id)) return res.status(403).json({ error: 'Not your conversation.' });
  const targets = Array.isArray(req.body?.conversationIds) ? req.body.conversationIds.slice(0, 20) : [];
  if (!targets.length) return res.status(400).json({ error: 'Choose where to forward this message.' });
  const forwarded = [];
  for (const conversationId of targets) {
    if (!isMember(conversationId, req.user.id)) continue;
    const message = {
      id: id('msg'),
      conversation_id: conversationId,
      sender_id: req.user.id,
      body: source.body,
      file_id: source.file_id,
      reply_to_id: null,
      forwarded: 1,
      kind: source.kind || 'text',
      meta: source.meta || '{}',
      created_at: now(),
    };
    db.prepare(
      'INSERT INTO messages (id, conversation_id, sender_id, body, file_id, reply_to_id, forwarded, kind, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(message.id, message.conversation_id, message.sender_id, message.body, message.file_id, message.reply_to_id, message.forwarded, message.kind, message.meta, message.created_at);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(message.created_at, conversationId);
    const payload = messagePayload(message, req.user.id);
    broadcastMessage(conversationId, payload);
    forwarded.push(payload);
  }
  if (!forwarded.length) return res.status(400).json({ error: 'You are not a member of those chats.' });
  res.status(201).json({ messages: forwarded });
});

app.get('/api/files/:id', (req, res) => {
  if (!verifyToken(tokenFromReq(req))) return res.status(401).json({ error: 'Sign in to open this file.' });
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(req.params.id);
  if (!file) return res.status(404).json({ error: 'File not found.' });
  const full = path.join(UPLOADS, file.stored_name);
  if (!full.startsWith(UPLOADS) || !fs.existsSync(full)) return res.status(404).json({ error: 'File not found.' });
  res.type(file.mime);
  res.setHeader(
    'Content-Disposition',
    `${/^(image|video|audio)\//.test(file.mime) ? 'inline' : 'attachment'}; filename="${file.original_name.replace(/"/g, '')}"`
  );
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(full);
});

function materialPayload(row) {
  return {
    id: row.id,
    name: row.original_name,
    mime: row.mime,
    size: row.size,
    sourceId: row.source_id || null,
    createdAt: row.created_at,
    url: `/api/study/materials/${row.id}`,
    driveUrl: row.drive_url || null,
    driveSyncedAt: row.drive_synced_at || null,
    driveError: row.drive_error || null,
  };
}

async function mirrorMaterialFor(material, user) {
  const connection = driveConnectionFor(user);
  if (!connection) return;
  try {
    const uploaded = await mirrorMaterial(material, connection, UPLOADS);
    db.prepare(
      'UPDATE study_materials SET drive_file_id = ?, drive_url = ?, drive_synced_at = ?, drive_error = NULL WHERE id = ?'
    ).run(uploaded.id, uploaded.webViewLink || '', now(), material.id);
  } catch (error) {
    db.prepare('UPDATE study_materials SET drive_error = ? WHERE id = ?').run(
      String(error instanceof Error ? error.message : error).slice(0, 300),
      material.id
    );
  }
}

app.get('/api/study/materials', requireUser, (req, res) => {
  const rows = db.prepare('SELECT * FROM study_materials WHERE owner_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ materials: rows.map(materialPayload) });
});

function driveRedirectUri(req) {
  if (process.env.GOOGLE_DRIVE_REDIRECT_URI) return process.env.GOOGLE_DRIVE_REDIRECT_URI;
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  return `${proto}://${req.get('host')}/api/drive/oauth/callback`;
}

function signDriveState(userId, native = false) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      native: Boolean(native),
      exp: Date.now() + 10 * 60 * 1000,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(`drive:${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyDriveState(state) {
  if (!state || typeof state !== 'string' || !state.includes('.')) return null;
  const [payload, sig] = state.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(`drive:${payload}`).digest('base64url');
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.sub || !data?.exp || data.exp < Date.now()) return null;
    return { userId: String(data.sub), native: Boolean(data.native) };
  } catch {
    return null;
  }
}

function driveResultPage(ok, message, native = false) {
  const safe = String(message).replace(/[<>&"]/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[char]);
  const nativeLink = native ? '<p><a href="skyprep://drive-connected">Return to SkyPrep</a></p>' : '<p>You can close this window.</p>';
  const script = !ok
    ? ''
    : native
      ? "setTimeout(function(){window.location.href='skyprep://drive-connected'},900);"
      : "try{window.opener&&window.opener.postMessage({type:'skyprep:drive',connected:true},'*')}catch(e){};setTimeout(function(){window.close()},1400);";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SkyPrep Drive</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at top,#bae6fd,#f0f9ff 60%);font:16px/1.6 system-ui,sans-serif;color:#0f172a}main{max-width:420px;padding:32px;background:#fff;border:1px solid #bae6fd;border-radius:22px;box-shadow:0 24px 60px rgb(2 132 199/18%);text-align:center}h1{margin:0 0 8px;font-size:1.35rem}p{color:#475569}a{color:#0284c7}</style>
</head><body><main><h1>${ok ? 'Google Drive connected' : 'Drive connection failed'}</h1><p>${safe}</p>${nativeLink}</main>
<script>${script}</script>
</body></html>`;
}

app.get('/api/drive/connect-url', requireUser, (req, res) => {
  const client = oauthClient();
  if (!client) return res.status(503).json({ error: 'Google Drive is not configured on this server.' });
  const redirectUri = driveRedirectUri(req);
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', client.client_id);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email https://www.googleapis.com/auth/drive.file');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', signDriveState(req.user.id, req.query.native === '1'));
  res.json({ url: url.toString(), redirectUri });
});

app.get('/api/drive/oauth/callback', async (req, res) => {
  const { code, state, error } = req.query;
  if (error) return res.status(400).send(driveResultPage(false, String(error)));
  const stateData = verifyDriveState(String(state || ''));
  const user = stateData?.userId && db.prepare('SELECT * FROM users WHERE id = ?').get(stateData.userId);
  if (!user) return res.status(400).send(driveResultPage(false, 'This Drive connection link expired. Go back to SkyPrep and try again.'));
  if (!code) return res.status(400).send(driveResultPage(false, 'Google did not return an authorization code.'));
  try {
    const redirectUri = driveRedirectUri(req);
    const tokens = await exchangeCode(String(code), redirectUri);
    if (!tokens.access_token) throw new Error('Google did not return an access token.');
    let account = { email: '', name: '' };
    if (tokens.id_token) {
      try {
        const payload = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString('utf8'));
        account = { email: String(payload.email || ''), name: String(payload.name || '') };
      } catch {
        // Fall back to the Drive profile below.
      }
    }
    if (!account.email) account = await googleAccount(tokens.access_token);
    const existing = db.prepare('SELECT * FROM drive_connections WHERE user_id = ?').get(user.id);
    const refreshToken = tokens.refresh_token || (existing ? decryptSecret(existing.refresh_token) : '');
    if (!refreshToken) throw new Error('Google did not return a refresh token. Remove SkyPrep from your Google permissions, then try again.');
    const connection = {
      key: user.id,
      refresh_token: refreshToken,
      root_folder_id: existing?.root_folder_id || '',
      account_email: account.email || user.email,
    };
    const status = await driveStatusFor(connection);
    db.prepare(
      `INSERT INTO drive_connections (user_id, refresh_token, account_email, root_folder_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         refresh_token = excluded.refresh_token,
         account_email = excluded.account_email,
         root_folder_id = excluded.root_folder_id,
         updated_at = excluded.updated_at`
    ).run(user.id, encryptSecret(refreshToken), status.account || account.email || '', status.folder?.id || '', now(), now());
    res.send(driveResultPage(true, `Connected as ${status.account || account.email}. Your reviewers will now back up to ${status.folder?.name || 'SkyPrep'}.`, stateData.native));
  } catch (err) {
    res.status(502).send(driveResultPage(false, err instanceof Error ? err.message : 'Google Drive authorization failed.', stateData.native));
  }
});

app.get('/api/drive/status', requireUser, async (req, res) => {
  const connection = driveConnectionFor(req.user);
  if (!connection) return res.json({ connected: false });
  try {
    res.json(await driveStatusFor(connection));
  } catch (error) {
    res.status(502).json({ connected: false, error: error instanceof Error ? error.message : 'Drive is unavailable.' });
  }
});

app.post('/api/drive/backup', requireUser, async (req, res) => {
  const connection = driveConnectionFor(req.user);
  if (!connection) return res.status(503).json({ error: 'Google Drive is not connected.' });
  const rows = db.prepare('SELECT * FROM study_materials WHERE owner_id = ? ORDER BY created_at ASC').all(req.user.id);
  let synced = 0;
  let failed = 0;
  for (const row of rows) {
    if (row.drive_file_id) {
      synced += 1;
      continue;
    }
    await mirrorMaterialFor(row, req.user);
    const updated = db.prepare('SELECT * FROM study_materials WHERE id = ?').get(row.id);
    if (updated?.drive_file_id) synced += 1;
    else failed += 1;
  }
  res.json({ total: rows.length, synced, failed });
});

app.post('/api/study/materials/:id/drive', requireUser, async (req, res) => {
  const connection = driveConnectionFor(req.user);
  if (!connection) return res.status(503).json({ error: 'Google Drive is not connected.' });
  const material = db
    .prepare('SELECT * FROM study_materials WHERE id = ? AND owner_id = ?')
    .get(req.params.id, req.user.id);
  if (!material) return res.status(404).json({ error: 'Material not found.' });
  await mirrorMaterialFor(material, req.user);
  const updated = db.prepare('SELECT * FROM study_materials WHERE id = ?').get(material.id);
  if (!updated?.drive_file_id) {
    return res.status(502).json({ error: updated?.drive_error || 'The file could not be copied to Drive.' });
  }
  res.json({ material: materialPayload(updated) });
});

app.post('/api/study/materials', requireUser, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a file to sync.' });
  const sourceId = String(req.body?.sourceId || '').slice(0, 100) || null;
  const material = {
    id: id('study'),
    owner_id: req.user.id,
    original_name: req.file.originalname.slice(0, 180),
    mime: req.file.mimetype || 'application/octet-stream',
    size: req.file.size,
    stored_name: req.file.filename,
    source_id: sourceId,
    created_at: now(),
  };
  db.prepare(
    'INSERT INTO study_materials (id, owner_id, original_name, mime, size, stored_name, source_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(material.id, material.owner_id, material.original_name, material.mime, material.size, material.stored_name, material.source_id, material.created_at);
  res.status(201).json({ material: materialPayload(material) });
  void mirrorMaterialFor(material, req.user);
});

app.get('/api/study/materials/:id', requireUser, (req, res) => {
  const material = db
    .prepare('SELECT * FROM study_materials WHERE id = ? AND owner_id = ?')
    .get(req.params.id, req.user.id);
  if (!material) return res.status(404).json({ error: 'Material not found.' });
  const full = path.join(UPLOADS, material.stored_name);
  if (!full.startsWith(UPLOADS) || !fs.existsSync(full)) return res.status(404).json({ error: 'Material not found.' });
  res.type(material.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${material.original_name.replace(/"/g, '')}"`);
  res.sendFile(full);
});

app.post('/api/study/subjects', requireUser, (req, res) => {
  const list = Array.isArray(req.body?.subjects) ? req.body.subjects.slice(0, 200) : [];
  if (!list.length) return res.status(400).json({ error: 'Send at least one subject.' });
  const findOwner = db.prepare('SELECT owner_id FROM study_subjects WHERE id = ?');
  const save = db.prepare(
    `INSERT OR REPLACE INTO study_subjects
     (id, owner_id, name, created_at, synced_at, payload)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  let saved = 0;
  let skipped = 0;
  for (const item of list) {
    const subjectId = String(item?.id || '').slice(0, 100);
    const name = String(item?.name || '').trim().slice(0, 120);
    if (!subjectId || !name) {
      skipped += 1;
      continue;
    }
    const existing = findOwner.get(subjectId);
    if (existing && existing.owner_id !== req.user.id) {
      skipped += 1;
      continue;
    }
    let payload = '{}';
    try {
      payload = JSON.stringify(item).slice(0, 20000);
    } catch {
      payload = '{}';
    }
    save.run(subjectId, req.user.id, name, String(item?.createdAt || now()), now(), payload);
    saved += 1;
  }
  res.json({ saved, skipped });
});

app.get('/api/study/subjects', requireUser, (req, res) => {
  const rows = db
    .prepare('SELECT payload FROM study_subjects WHERE owner_id = ? ORDER BY created_at ASC LIMIT 200')
    .all(req.user.id);
  const subjects = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.payload);
      if (parsed && parsed.id) subjects.push(parsed);
    } catch {
      // Skip malformed rows instead of failing the whole sync.
    }
  }
  res.json({ subjects });
});

app.post('/api/study/questions', requireUser, (req, res) => {
  const list = Array.isArray(req.body?.questions) ? req.body.questions.slice(0, 1000) : [];
  if (!list.length) return res.status(400).json({ error: 'Send at least one question.' });
  const deletedSources = new Set(
    db
      .prepare("SELECT target_id FROM study_deletions WHERE owner_id = ? AND kind = 'source'")
      .all(req.user.id)
      .map((row) => row.target_id)
  );
  const deletedQuestions = new Set(
    db
      .prepare("SELECT target_id FROM study_deletions WHERE owner_id = ? AND kind = 'question'")
      .all(req.user.id)
      .map((row) => row.target_id)
  );
  const findOwner = db.prepare('SELECT owner_id FROM study_questions WHERE id = ?');
  const save = db.prepare(
    `INSERT OR REPLACE INTO study_questions
     (id, owner_id, subject_id, source_id, created_at, synced_at, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  let saved = 0;
  let skipped = 0;
  for (const item of list) {
    const questionId = String(item?.id || '').slice(0, 100);
    const subjectId = String(item?.subjectId || '').trim().slice(0, 100);
    const sourceId = String(item?.sourceId || '').slice(0, 100) || null;
    const stem = String(item?.stem || '').trim();
    const choices = Array.isArray(item?.choices) ? item.choices.slice(0, 8) : [];
    const answer = Number(item?.answer);
    if (!questionId || !subjectId || !stem || choices.length < 2 || !Number.isInteger(answer) || answer < 0 || answer >= choices.length) {
      skipped += 1;
      continue;
    }
    if (deletedQuestions.has(questionId) || (sourceId && deletedSources.has(sourceId))) {
      skipped += 1;
      continue;
    }
    const existing = findOwner.get(questionId);
    if (existing && existing.owner_id !== req.user.id) {
      skipped += 1;
      continue;
    }
    let payload = '{}';
    try {
      payload = JSON.stringify(item).slice(0, 100000);
    } catch {
      payload = '{}';
    }
    save.run(
      questionId,
      req.user.id,
      subjectId,
      sourceId,
      String(item?.createdAt || now()),
      now(),
      payload
    );
    saved += 1;
  }
  res.json({ saved, skipped });
});

app.post('/api/study/deletes', requireUser, async (req, res) => {
  const sourceIds = [...new Set((Array.isArray(req.body?.sourceIds) ? req.body.sourceIds : []).map(String).filter(Boolean))].slice(0, 200);
  const questionIds = [...new Set((Array.isArray(req.body?.questionIds) ? req.body.questionIds : []).map(String).filter(Boolean))].slice(0, 5000);
  if (!sourceIds.length && !questionIds.length) {
    return res.status(400).json({ error: 'Send at least one source or question to delete.' });
  }
  const markDeletion = db.prepare(
    'INSERT OR REPLACE INTO study_deletions (owner_id, kind, target_id, deleted_at) VALUES (?, ?, ?, ?)'
  );
  for (const sourceId of sourceIds) markDeletion.run(req.user.id, 'source', sourceId, now());
  for (const questionId of questionIds) markDeletion.run(req.user.id, 'question', questionId, now());

  const clauses = [];
  const params = [req.user.id];
  if (sourceIds.length) {
    clauses.push(`source_id IN (${sourceIds.map(() => '?').join(', ')})`);
    params.push(...sourceIds);
  }
  if (questionIds.length) {
    clauses.push(`id IN (${questionIds.map(() => '?').join(', ')})`);
    params.push(...questionIds);
  }
  const questions = db
    .prepare(`DELETE FROM study_questions WHERE owner_id = ? AND (${clauses.join(' OR ')})`)
    .run(...params).changes;

  let materials = 0;
  if (sourceIds.length) {
    const rows = db
      .prepare(
        `SELECT id, stored_name FROM study_materials WHERE owner_id = ? AND source_id IN (${sourceIds
          .map(() => '?')
          .join(', ')})`
      )
      .all(req.user.id, ...sourceIds);
    materials = db
      .prepare(
        `DELETE FROM study_materials WHERE owner_id = ? AND source_id IN (${sourceIds
          .map(() => '?')
          .join(', ')})`
      )
      .run(req.user.id, ...sourceIds).changes;
    for (const row of rows) {
      if (!row.stored_name) continue;
      const full = path.join(UPLOADS, row.stored_name);
      if (!full.startsWith(UPLOADS)) continue;
      await fs.promises.unlink(full).catch(() => {});
    }
  }
  res.json({ questions, materials });
});

app.get('/api/study/deletions', requireUser, (req, res) => {
  const rows = db
    .prepare(
      `SELECT kind, target_id FROM study_deletions
       WHERE owner_id = ?
       ORDER BY deleted_at DESC
       LIMIT 10000`
    )
    .all(req.user.id);
  res.json({
    sourceIds: rows.filter((row) => row.kind === 'source').map((row) => row.target_id),
    questionIds: rows.filter((row) => row.kind === 'question').map((row) => row.target_id),
  });
});

app.get('/api/study/questions', requireUser, (req, res) => {
  const rows = db
    .prepare(
      `SELECT q.payload FROM study_questions q
       WHERE q.owner_id = ?
       AND NOT EXISTS (
         SELECT 1 FROM study_deletions d
         WHERE d.owner_id = q.owner_id
         AND ((d.kind = 'question' AND d.target_id = q.id) OR (d.kind = 'source' AND d.target_id = q.source_id))
       )
       ORDER BY q.created_at DESC LIMIT 5000`
    )
    .all(req.user.id);
  const questions = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.payload);
      if (parsed && parsed.id) questions.push(parsed);
    } catch {
      // Skip malformed rows instead of failing the whole sync.
    }
  }
  res.json({ questions });
});

app.post('/api/study/ai-conversations', requireUser, (req, res) => {
  const list = Array.isArray(req.body?.conversations) ? req.body.conversations.slice(0, 20) : [];
  if (!list.length) return res.status(400).json({ error: 'Send at least one conversation.' });
  const findOwner = db.prepare('SELECT owner_id, updated_at FROM study_ai_conversations WHERE id = ?');
  const save = db.prepare(
    `INSERT OR REPLACE INTO study_ai_conversations
     (id, owner_id, title, created_at, updated_at, synced_at, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  let saved = 0;
  let skipped = 0;
  for (const item of list) {
    const conversationId = String(item?.id || '').slice(0, 100);
    const messages = Array.isArray(item?.messages)
      ? item.messages
          .slice(-200)
          .map((message) => ({
            role: message?.role === 'assistant' ? 'assistant' : 'user',
            content: String(message?.content || '').slice(0, 20000),
          }))
          .filter((message) => message.content.trim())
      : [];
    if (!conversationId || !messages.length) {
      skipped += 1;
      continue;
    }
    const createdMs = Date.parse(String(item?.createdAt || ''));
    const updatedMs = Date.parse(String(item?.updatedAt || ''));
    const createdAt = Number.isFinite(createdMs) ? new Date(createdMs).toISOString() : now();
    const updatedAt = Number.isFinite(updatedMs) ? new Date(updatedMs).toISOString() : now();
    const existing = findOwner.get(conversationId);
    if (existing && existing.owner_id !== req.user.id) {
      skipped += 1;
      continue;
    }
    if (existing && String(existing.updated_at) > updatedAt) {
      skipped += 1;
      continue;
    }
    let payload;
    try {
      payload = JSON.stringify({
        id: conversationId,
        title: String(item?.title || 'Untitled chat').slice(0, 160),
        createdAt,
        updatedAt,
        messages,
      });
    } catch {
      skipped += 1;
      continue;
    }
    if (payload.length > 400000) {
      skipped += 1;
      continue;
    }
    save.run(
      conversationId,
      req.user.id,
      String(item?.title || 'Untitled chat').slice(0, 160),
      createdAt,
      updatedAt,
      now(),
      payload
    );
    saved += 1;
  }
  res.json({ saved, skipped });
});

app.get('/api/study/ai-conversations', requireUser, (req, res) => {
  const rows = db
    .prepare('SELECT payload FROM study_ai_conversations WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 50')
    .all(req.user.id);
  const conversations = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.payload);
      if (parsed && parsed.id && Array.isArray(parsed.messages)) conversations.push(parsed);
    } catch {
      // Skip malformed rows instead of failing the whole sync.
    }
  }
  res.json({ conversations });
});

app.post('/api/study/ai-conversations/delete', requireUser, (req, res) => {
  const id = String(req.body?.id || '').slice(0, 100);
  if (!id) return res.status(400).json({ error: 'Missing conversation id.' });
  const result = db
    .prepare('DELETE FROM study_ai_conversations WHERE id = ? AND owner_id = ?')
    .run(id, req.user.id);
  res.json({ deleted: result.changes > 0 });
});

app.post('/api/study/attempts', requireUser, (req, res) => {
  const list = Array.isArray(req.body?.attempts) ? req.body.attempts.slice(0, 200) : [];
  if (!list.length) return res.status(400).json({ error: 'Send at least one attempt.' });
  const findOwner = db.prepare('SELECT owner_id FROM study_attempts WHERE id = ?');
  const save = db.prepare(
    `INSERT OR REPLACE INTO study_attempts
     (id, owner_id, subject, mode, score, total, taken_at, synced_at, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let saved = 0;
  let skipped = 0;
  for (const item of list) {
    const attemptId = String(item?.id || '').slice(0, 100);
    const subject = String(item?.subject || '').trim().slice(0, 160);
    const mode = String(item?.mode || 'practice').slice(0, 40);
    const score = Math.max(0, Math.round(Number(item?.score)));
    const total = Math.max(1, Math.round(Number(item?.total)));
    const takenAt = String(item?.takenAt || now());
    if (!attemptId || !subject || !Number.isFinite(score) || !Number.isFinite(total) || score > total) {
      skipped += 1;
      continue;
    }
    const existing = findOwner.get(attemptId);
    if (existing && existing.owner_id !== req.user.id) {
      skipped += 1;
      continue;
    }
    let payload = '{}';
    try {
      payload = JSON.stringify(item).slice(0, 200000);
    } catch {
      payload = '{}';
    }
    save.run(attemptId, req.user.id, subject, mode, score, total, takenAt, now(), payload);
    saved += 1;
  }
  res.json({ saved, skipped });
});

app.get('/api/study/attempts', requireUser, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM study_attempts WHERE owner_id = ? ORDER BY taken_at DESC LIMIT 500')
    .all(req.user.id);
  res.json({
    attempts: rows.map((row) => ({
      id: row.id,
      subject: row.subject,
      mode: row.mode,
      score: row.score,
      total: row.total,
      takenAt: row.taken_at,
      syncedAt: row.synced_at,
    })),
  });
});

app.get('/api/study/results', requireUser, (req, res) => {
  const rows = db.prepare('SELECT * FROM study_results WHERE owner_id = ? ORDER BY taken_at DESC').all(req.user.id);
  res.json({
    results: rows.map((row) => ({
      id: row.id,
      subject: row.subject,
      score: row.score,
      total: row.total,
      takenAt: row.taken_at,
      syncedAt: row.synced_at,
    })),
  });
});

app.post('/api/study/results', requireUser, (req, res) => {
  const subject = String(req.body?.subject || '').trim().slice(0, 120);
  const score = Math.max(0, Math.round(Number(req.body?.score)));
  const total = Math.max(1, Math.round(Number(req.body?.total)));
  const takenAt = String(req.body?.takenAt || now());
  if (!subject || !Number.isFinite(score) || !Number.isFinite(total) || score > total) {
    return res.status(400).json({ error: 'Send a subject, score, and total.' });
  }
  const row = { id: id('result'), owner_id: req.user.id, subject, score, total, taken_at: takenAt, synced_at: now() };
  db.prepare(
    'INSERT INTO study_results (id, owner_id, subject, score, total, taken_at, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(row.id, row.owner_id, row.subject, row.score, row.total, row.taken_at, row.synced_at);
  res.status(201).json({
    result: { id: row.id, subject, score, total, takenAt: row.taken_at, syncedAt: row.synced_at },
  });
});

app.get('/api/study/summary', requireUser, (req, res) => {
  const synced = db
    .prepare(
      `SELECT COUNT(*) AS attempts, COALESCE(SUM(score), 0) AS score, COALESCE(SUM(total), 0) AS total
       FROM study_attempts WHERE owner_id = ?`
    )
    .get(req.user.id);
  const manual = db
    .prepare(
      `SELECT COUNT(*) AS attempts, COALESCE(SUM(score), 0) AS score, COALESCE(SUM(total), 0) AS total
       FROM study_results WHERE owner_id = ?`
    )
    .get(req.user.id);
  const row = synced.attempts > 0 ? synced : manual;
  const materials = db.prepare('SELECT COUNT(*) AS count FROM study_materials WHERE owner_id = ?').get(req.user.id);
  res.json({
    attempts: row.attempts,
    score: row.score,
    total: row.total,
    accuracy: row.total ? Math.round((row.score / row.total) * 100) : 0,
    materials: materials.count,
  });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token || socket.handshake.query?.token;
  const data = verifyToken(token);
  const user = data && db.prepare('SELECT * FROM users WHERE id = ?').get(data.sub);
  if (!user) return next(new Error('unauthorized'));
  socket.user = publicUser(user);
  next();
});

io.on('connection', (socket) => {
  setOnline(socket.user.id, socket.id);
  socket.join(`user:${socket.user.id}`);
  const conversations = db
    .prepare('SELECT conversation_id FROM conversation_members WHERE user_id = ?')
    .all(socket.user.id);
  for (const row of conversations) {
    socket.join(`conversation:${row.conversation_id}`);
    const deliveredAt = markDelivered(row.conversation_id, socket.user.id);
    if (deliveredAt) {
      io.to(`conversation:${row.conversation_id}`).emit('message:status', {
        conversationId: row.conversation_id,
        deliveredAt,
      });
    }
  }

  socket.on('disconnect', () => {
    setOffline(socket.user.id, socket.id);
  });

  socket.on('conversation:join', (conversationId) => {
    if (!isMember(conversationId, socket.user.id)) return;
    socket.join(`conversation:${conversationId}`);
    const deliveredAt = markDelivered(conversationId, socket.user.id);
    if (deliveredAt) {
      io.to(`conversation:${conversationId}`).emit('message:status', { conversationId, deliveredAt });
    }
  });

  socket.on('conversation:read', ({ conversationId }) => {
    if (!isMember(conversationId, socket.user.id)) return;
    const readAt = markRead(conversationId, socket.user.id);
    if (readAt) {
      io.to(`conversation:${conversationId}`).emit('message:status', {
        conversationId,
        deliveredAt: readAt,
        readAt,
      });
    }
  });

  socket.on('typing', ({ conversationId, typing }) => {
    if (!isMember(conversationId, socket.user.id)) return;
    socket.to(`conversation:${conversationId}`).emit('typing', {
      conversationId,
      user: socket.user,
      typing: Boolean(typing),
    });
  });

  const relayCall = (event) => (payload) => {
    const conversationId = String(payload?.conversationId || '');
    if (!isMember(conversationId, socket.user.id)) return;
    const target = String(payload?.to || '');
    const peers = db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?')
      .all(conversationId, socket.user.id);
    for (const peer of peers) {
      if (target && peer.user_id !== target) continue;
      io.to(`user:${peer.user_id}`).emit(event, { ...payload, conversationId, from: socket.user });
    }
  };

  const finishCall = (conversationId, endedBy, payload = {}) => {
    const session = callSessions.get(conversationId);
    if (!session || session.ended) return;
    session.ended = true;
    if (session.timer) clearTimeout(session.timer);
    callSessions.delete(conversationId);

    const duration = session.answeredAt
      ? Math.max(1, Math.round((Date.now() - session.answeredAt) / 1000))
      : 0;
    const reason = String(payload?.reason || '');
    const status = session.answeredAt
      ? 'completed'
      : reason === 'declined'
        ? 'declined'
        : 'missed';

    const createdAt = now();
    const message = {
      id: id('msg'),
      conversation_id: conversationId,
      sender_id: session.callerId,
      body: '',
      file_id: null,
      reply_to_id: null,
      forwarded: 0,
      kind: 'call',
      meta: JSON.stringify({
        call: {
          type: session.video ? 'video' : 'audio',
          status,
          duration,
          endedBy,
        },
      }),
      created_at: createdAt,
    };
    db.prepare(
      'INSERT INTO messages (id, conversation_id, sender_id, body, file_id, reply_to_id, forwarded, kind, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(message.id, message.conversation_id, message.sender_id, message.body, message.file_id, message.reply_to_id, message.forwarded, message.kind, message.meta, message.created_at);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(createdAt, conversationId);

    const payloadMessage = messagePayload(message, session.callerId);
    broadcastMessage(conversationId, payloadMessage);
  };

  socket.on('call:offer', (payload = {}) => {
    const conversationId = String(payload.conversationId || '');
    if (!isMember(conversationId, socket.user.id)) return;
    const existing = callSessions.get(conversationId);
    if (!existing || existing.ended) {
      if (existing?.timer) clearTimeout(existing.timer);
      const session = {
        callerId: socket.user.id,
        video: Boolean(payload.video),
        startedAt: Date.now(),
        answeredAt: null,
        ended: false,
        timer: null,
      };
      session.timer = setTimeout(() => {
        const current = callSessions.get(conversationId);
        if (!current || current.answeredAt) return;
        try {
          finishCall(conversationId, current.callerId, { reason: 'timeout' });
        } catch (error) {
          console.error('[skychat] could not save missed call', error);
        }
        io.to(`conversation:${conversationId}`).emit('call:end', { conversationId, reason: 'timeout' });
      }, 45000);
      callSessions.set(conversationId, session);
    }
    relayCall('call:offer')(payload);
  });
  socket.on('call:answer', (payload = {}) => {
    const conversationId = String(payload.conversationId || '');
    if (!isMember(conversationId, socket.user.id)) return;
    const session = callSessions.get(conversationId);
    if (session && !session.answeredAt) {
      session.answeredAt = Date.now();
      if (session.timer) clearTimeout(session.timer);
      session.timer = null;
    }
    relayCall('call:answer')(payload);
  });
  socket.on('call:ice', relayCall('call:ice'));
  socket.on('call:joined', relayCall('call:joined'));
  socket.on('call:end', (payload = {}) => {
    const conversationId = String(payload.conversationId || '');
    if (!isMember(conversationId, socket.user.id)) return;
    try {
      finishCall(conversationId, socket.user.id, payload);
    } catch (error) {
      console.error('[skychat] could not save call log', error);
    }
    relayCall('call:end')(payload);
  });
});

if (fs.existsSync(WEB_DIST)) {
  app.use(express.static(WEB_DIST, { index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
} else {
  app.get('/', (_req, res) =>
    res.type('text/plain').send('SkyChat API is running. Build messenger/web to serve the chat UI.')
  );
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[skychat] listening on http://0.0.0.0:${PORT}`);
  console.log(`[skychat] database ${DB_PATH}`);
  console.log(`[skychat] google sign-in ${GOOGLE_CLIENT_ID ? 'enabled' : 'needs GOOGLE_CLIENT_ID'}`);
  console.log(`[skychat] supabase sign-in ${SUPABASE_READY ? 'enabled' : 'needs SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY'}`);
});
