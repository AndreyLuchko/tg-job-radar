import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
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

describe('candidates', () => {
  const ref = { key: '@remote_dev', username: 'remote_dev', channelId: null, source: 'mention' as const };
  const t1 = new Date('2026-01-01T00:00:00.000Z');
  const t2 = new Date('2026-01-02T00:00:00.000Z');

  test('bump twice gives mentions 2, listed; ignored is not listed', () => {
    db.bumpCandidate(ref, t1);
    expect(db.listCandidates(2, 10)).toEqual([]);
    db.bumpCandidate({ ...ref, source: 'link' }, t2);
    expect(db.listCandidates(2, 10)).toEqual([{ ...ref, mentions: 2 }]);
    db.setCandidateStatus(ref.key, 'ignored', t2);
    expect(db.listCandidates(2, 10)).toEqual([]);
  });

  test('bump keeps status; ordering by mentions then last_seen; limit', () => {
    const b = { key: 'id:9', username: null, channelId: '9', source: 'forward' as const };
    const c = { key: '@third_ch', username: 'third_ch', channelId: null, source: 'link' as const };
    db.bumpCandidate(ref, t1);
    db.bumpCandidate(b, t1);
    db.bumpCandidate(b, t1);
    db.bumpCandidate(c, t2);
    db.bumpCandidate(c, t2);
    expect(db.listCandidates(1, 10).map((x) => x.key)).toEqual(['@third_ch', 'id:9', '@remote_dev']);
    expect(db.listCandidates(1, 1).map((x) => x.key)).toEqual(['@third_ch']);
    db.setCandidateStatus('id:9', 'reported', t2);
    db.bumpCandidate(b, t2);
    expect(db.listCandidates(1, 10).map((x) => x.key)).toEqual(['@third_ch', '@remote_dev']);
  });
});

describe('post links', () => {
  test('links round-trip through insertPost/getPost', () => {
    const links = [{ kind: 'button' as const, label: 'Apply', url: 'https://x.com', offset: null }];
    const id = db.insertPost(makePost({ links }), 'fp-links');
    expect(db.getPost(id)!.links).toEqual(links);
  });

  test('post without links reads back as []', () => {
    const id = db.insertPost(makePost(), 'fp-nolinks');
    expect(db.getPost(id)!.links).toEqual([]);
  });

  test('corrupt or non-array links JSON reads back as []', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-job-radar-'));
    const file = path.join(dir, 'test.db');
    try {
      const first = openDb(file);
      const id = first.insertPost(makePost(), 'fp-corrupt');
      const id2 = first.insertPost(makePost(), 'fp-object');
      first.close();

      const raw = new Database(file);
      raw.prepare('UPDATE posts SET links = ? WHERE id = ?').run('not json', id);
      raw.prepare('UPDATE posts SET links = ? WHERE id = ?').run('{"a":1}', id2);
      raw.close();

      const second = openDb(file);
      expect(second.getPost(id)!.links).toEqual([]);
      expect(second.getPost(id2)!.links).toEqual([]);
      second.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
