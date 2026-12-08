import { afterEach, beforeEach, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, MIGRATIONS, type Db } from '../src/db.js';
import { makePost, verdict } from './helpers/fakes.js';

let db: Db;
beforeEach(() => {
  db = openDb(':memory:');
});
afterEach(() => {
  db.close();
});

test('last message id roundtrip', () => {
  db.setLastMessageId('c1', 42);
  expect(db.getLastMessageId('c1')).toBe(42);
  expect(db.getLastMessageId('c2')).toBeNull();
  db.setLastMessageId('c1', 50);
  expect(db.getLastMessageId('c1')).toBe(50);
});

test('insertPost stores pending and fingerprint', () => {
  const id = db.insertPost(makePost({ text: 'React dev' }), 'fp1');
  expect(db.hasFingerprint('fp1')).toBe(true);
  expect(db.hasFingerprint('nope')).toBe(false);
  expect(db.getPost(id)?.status).toBe('pending');
  expect(db.listPending(10).map((p) => p.id)).toEqual([id]);
});

test('post roundtrips with Date and fields intact', () => {
  const post = makePost({ forwardedFromChannelId: 'c9', channelUsername: null });
  const id = db.insertPost(post, 'fp-rt');
  expect(db.getPost(id)).toEqual({
    ...post,
    id,
    fingerprint: 'fp-rt',
    status: 'pending',
    verdict: null,
    notifiedAt: null,
  });
  expect(db.getPost(9999)).toBeNull();
});

test('verdict → unnotified relevant → notified', () => {
  const id = db.insertPost(makePost(), 'fp2');
  db.setVerdict(id, verdict({ score: 4 }), 'relevant');
  expect(db.listUnnotifiedRelevant()).toHaveLength(1);
  db.markNotified(id);
  expect(db.listUnnotifiedRelevant()).toHaveLength(0);
  expect(db.getPost(id)?.verdict?.score).toBe(4);
  expect(db.getPost(id)?.notifiedAt).not.toBeNull();
});

test('irrelevant verdict leaves pending list and is not notified', () => {
  const id = db.insertPost(makePost(), 'fp3');
  db.setVerdict(id, verdict({ relevant: false, score: 1 }), 'irrelevant');
  expect(db.listPending(10)).toHaveLength(0);
  expect(db.listUnnotifiedRelevant()).toHaveLength(0);
});

test('setStatus changes status; listPending respects limit', () => {
  const a = db.insertPost(makePost({ messageId: 1 }), 'a');
  db.insertPost(makePost({ messageId: 2 }), 'b');
  expect(db.listPending(1)).toHaveLength(1);
  db.setStatus(a, 'skipped');
  expect(db.getPost(a)?.status).toBe('skipped');
  expect(db.listPending(10)).toHaveLength(1);
});

test('duplicate fingerprint is rejected', () => {
  db.insertPost(makePost(), 'dup');
  expect(() => db.insertPost(makePost({ messageId: 2 }), 'dup')).toThrow();
});

test('meta roundtrip', () => {
  expect(db.getMeta('k')).toBeNull();
  db.setMeta('k', 'v1');
  db.setMeta('k', 'v2');
  expect(db.getMeta('k')).toBe('v2');
});

test('reopening a file db keeps data and does not rerun migrations', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-job-radar-'));
  const file = path.join(dir, 'test.db');
  try {
    const first = openDb(file);
    const id = first.insertPost(makePost({ text: 'persisted' }), 'fp-file');
    first.close();

    const second = openDb(file); // would throw "table already exists" if migrations reran
    expect(second.getPost(id)?.text).toBe('persisted');
    expect(second.hasFingerprint('fp-file')).toBe(true);
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MIGRATIONS is a non-empty ordered array of SQL strings', () => {
  expect(MIGRATIONS.length).toBeGreaterThan(0);
  expect(MIGRATIONS.every((m) => typeof m === 'string')).toBe(true);
});

test('openDb creates missing parent directories', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-db-'));
  try {
    const file = path.join(root, 'nested', 'deeper', 'radar.db');
    const d = openDb(file);
    d.setMeta('k', 'v');
    expect(d.getMeta('k')).toBe('v');
    d.close();
    expect(fs.existsSync(file)).toBe(true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reports seen tracking is idempotent', () => {
  const d = openDb(':memory:');
  expect(d.isReportSeen('001-a.md')).toBe(false);
  d.markReportSeen('001-a.md');
  d.markReportSeen('001-a.md');
  expect(d.isReportSeen('001-a.md')).toBe(true);
  d.close();
});
