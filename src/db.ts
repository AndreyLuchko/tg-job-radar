import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CandidateRef } from './discovery/candidates.js';
import type { PostLink, PostStatus, RawPost, StoredPost, Verdict } from './types.js';

/**
 * Ordered list of schema migrations. Entry N is applied when PRAGMA user_version <= N.
 * Append new migrations at the end; never edit or reorder existing ones.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE channel_state (
    channel_id TEXT PRIMARY KEY,
    last_message_id INTEGER NOT NULL
  );
  CREATE TABLE posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT NOT NULL,
    channel_username TEXT,
    channel_title TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    text TEXT NOT NULL,
    forwarded_from_channel_id TEXT,
    fingerprint TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending',
    verdict TEXT,
    notified_at TEXT
  );
  CREATE INDEX posts_status_idx ON posts (status);
  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE reports_seen (
    name TEXT PRIMARY KEY,
    seen_at TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE candidates (
    key TEXT PRIMARY KEY,
    username TEXT,
    channel_id TEXT,
    source TEXT NOT NULL,
    mentions INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'new',
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    status_changed_at TEXT
  );
  `,
  `
  ALTER TABLE posts ADD COLUMN links TEXT;
  `,
];

export interface Db {
  getLastMessageId(channelId: string): number | null;
  setLastMessageId(channelId: string, messageId: number): void;
  hasFingerprint(fp: string): boolean;
  insertPost(post: RawPost, fp: string): number;
  getPost(id: number): StoredPost | null;
  listPending(limit: number): StoredPost[];
  setVerdict(id: number, v: Verdict, status: 'relevant' | 'irrelevant'): void;
  listUnnotifiedRelevant(): StoredPost[];
  markNotified(id: number): void;
  setStatus(id: number, status: PostStatus): void;
  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;
  isReportSeen(name: string): boolean;
  markReportSeen(name: string): void;
  bumpCandidate(ref: CandidateRef, now: Date): void;
  listCandidates(minMentions: number, limit: number): (CandidateRef & { mentions: number })[];
  setCandidateStatus(key: string, status: 'reported' | 'ignored', now: Date): void;
  close(): void;
}

interface PostRow {
  id: number;
  channel_id: string;
  channel_username: string | null;
  channel_title: string;
  message_id: number;
  date: string;
  text: string;
  forwarded_from_channel_id: string | null;
  fingerprint: string;
  status: PostStatus;
  verdict: string | null;
  notified_at: string | null;
  links: string | null;
}

function parseLinks(raw: string | null): PostLink[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PostLink[]) : [];
  } catch {
    return [];
  }
}

function toStoredPost(row: PostRow): StoredPost {
  return {
    id: row.id,
    channelId: row.channel_id,
    channelUsername: row.channel_username,
    channelTitle: row.channel_title,
    messageId: row.message_id,
    date: new Date(row.date),
    text: row.text,
    forwardedFromChannelId: row.forwarded_from_channel_id,
    links: parseLinks(row.links),
    fingerprint: row.fingerprint,
    status: row.status,
    verdict: row.verdict === null ? null : (JSON.parse(row.verdict) as Verdict),
    notifiedAt: row.notified_at,
  };
}

function migrate(db: Database.Database): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current >= MIGRATIONS.length) return;
  db.transaction(() => {
    for (let i = current; i < MIGRATIONS.length; i++) {
      db.exec(MIGRATIONS[i]!);
    }
    db.pragma(`user_version = ${MIGRATIONS.length}`);
  })();
}

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  migrate(db);

  const getLast = db.prepare('SELECT last_message_id FROM channel_state WHERE channel_id = ?');
  const setLast = db.prepare(
    `INSERT INTO channel_state (channel_id, last_message_id) VALUES (?, ?)
     ON CONFLICT(channel_id) DO UPDATE SET last_message_id = excluded.last_message_id`,
  );
  const hasFp = db.prepare('SELECT 1 FROM posts WHERE fingerprint = ?');
  const insert = db.prepare(
    `INSERT INTO posts (channel_id, channel_username, channel_title, message_id, date, text,
       forwarded_from_channel_id, fingerprint, status, links)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  );
  const getById = db.prepare('SELECT * FROM posts WHERE id = ?');
  const pending = db.prepare("SELECT * FROM posts WHERE status = 'pending' ORDER BY id LIMIT ?");
  const setVerdictStmt = db.prepare('UPDATE posts SET verdict = ?, status = ? WHERE id = ?');
  const unnotified = db.prepare(
    "SELECT * FROM posts WHERE status = 'relevant' AND notified_at IS NULL ORDER BY id",
  );
  const notified = db.prepare('UPDATE posts SET notified_at = ? WHERE id = ?');
  const setStatusStmt = db.prepare('UPDATE posts SET status = ? WHERE id = ?');
  const getMetaStmt = db.prepare('SELECT value FROM meta WHERE key = ?');
  const setMetaStmt = db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  );
  const reportSeen = db.prepare('SELECT 1 FROM reports_seen WHERE name = ?');
  const reportMark = db.prepare('INSERT OR IGNORE INTO reports_seen (name, seen_at) VALUES (?, ?)');
  const bump = db.prepare(
    `INSERT INTO candidates (key, username, channel_id, source, mentions, status, first_seen, last_seen)
     VALUES (?, ?, ?, ?, 1, 'new', ?, ?)
     ON CONFLICT(key) DO UPDATE SET mentions = mentions + 1, last_seen = excluded.last_seen`,
  );
  const listCands = db.prepare(
    `SELECT key, username, channel_id, source, mentions FROM candidates
     WHERE status = 'new' AND mentions >= ?
     ORDER BY mentions DESC, last_seen DESC LIMIT ?`,
  );
  const setCandStatus = db.prepare(
    'UPDATE candidates SET status = ?, status_changed_at = ? WHERE key = ?',
  );

  return {
    getLastMessageId(channelId) {
      const row = getLast.get(channelId) as { last_message_id: number } | undefined;
      return row ? row.last_message_id : null;
    },
    setLastMessageId(channelId, messageId) {
      setLast.run(channelId, messageId);
    },
    hasFingerprint(fp) {
      return hasFp.get(fp) !== undefined;
    },
    insertPost(post, fp) {
      const info = insert.run(
        post.channelId,
        post.channelUsername,
        post.channelTitle,
        post.messageId,
        post.date.toISOString(),
        post.text,
        post.forwardedFromChannelId,
        fp,
        post.links.length > 0 ? JSON.stringify(post.links) : null,
      );
      return Number(info.lastInsertRowid);
    },
    getPost(id) {
      const row = getById.get(id) as PostRow | undefined;
      return row ? toStoredPost(row) : null;
    },
    listPending(limit) {
      return (pending.all(limit) as PostRow[]).map(toStoredPost);
    },
    setVerdict(id, v, status) {
      setVerdictStmt.run(JSON.stringify(v), status, id);
    },
    listUnnotifiedRelevant() {
      return (unnotified.all() as PostRow[]).map(toStoredPost);
    },
    markNotified(id) {
      notified.run(new Date().toISOString(), id);
    },
    setStatus(id, status) {
      setStatusStmt.run(status, id);
    },
    getMeta(key) {
      const row = getMetaStmt.get(key) as { value: string } | undefined;
      return row ? row.value : null;
    },
    setMeta(key, value) {
      setMetaStmt.run(key, value);
    },
    isReportSeen(name) {
      return reportSeen.get(name) !== undefined;
    },
    markReportSeen(name) {
      reportMark.run(name, new Date().toISOString());
    },
    bumpCandidate(ref, now) {
      const iso = now.toISOString();
      bump.run(ref.key, ref.username, ref.channelId, ref.source, iso, iso);
    },
    listCandidates(minMentions, limit) {
      const rows = listCands.all(minMentions, limit) as {
        key: string;
        username: string | null;
        channel_id: string | null;
        source: CandidateRef['source'];
        mentions: number;
      }[];
      return rows.map((r) => ({
        key: r.key,
        username: r.username,
        channelId: r.channel_id,
        source: r.source,
        mentions: r.mentions,
      }));
    },
    setCandidateStatus(key, status, now) {
      setCandStatus.run(status, now.toISOString(), key);
    },
    close() {
      db.close();
    },
  };
}
