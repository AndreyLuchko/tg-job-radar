import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDb, type Db } from '../../src/db.js';
import { findNewReports, formatReport, parseReport, runReportWatch } from '../../src/careerops/reports.js';
import { FakeNotifier } from '../helpers/fakes.js';

const sample = fs.readFileSync(new URL('../fixtures/report-sample.md', import.meta.url), 'utf8');

let root: string;
let reportsDir: string;
let db: Db;
let notifier: FakeNotifier;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'reports-'));
  reportsDir = path.join(root, 'reports');
  fs.mkdirSync(reportsDir);
  db = openDb(':memory:');
  notifier = new FakeNotifier();
});

afterEach(() => {
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const add = (name: string, body = sample) => fs.writeFileSync(path.join(reportsDir, name), body);
const watch = () => runReportWatch({ db, notifier, careerOpsDir: root });

describe('parseReport', () => {
  test('reads the machine summary and header', () => {
    const r = parseReport('483-acme-2026-12-08.md', sample);
    expect(r).toMatchObject({
      file: '483-acme-2026-12-08.md',
      number: '483',
      company: 'Acme',
      role: 'Frontend Developer',
      score: 3.9,
      decision: 'Consider',
      url: 'https://t.me/it_jobs/77',
    });
  });

  test('falls back to header regexes without a machine summary', () => {
    const r = parseReport('484-x.md', '# Evaluation: Beta — Backend Dev\n**Score:** 2.5/5\n**Decision:** Skip\n');
    expect(r).toMatchObject({ company: 'Beta', role: 'Backend Dev', score: 2.5, decision: 'Skip', url: null });
    expect(parseReport('484-x.md', '# Evaluation\n**Score:** 2.5/5\n').score).toBe(2.5);
  });

  test('survives invalid yaml', () => {
    const r = parseReport('485-y.md', '# Evaluation: C — R\n**Score:** 4/5\n## Machine Summary\n```yaml\n: [bad\n```\n');
    expect(r).toMatchObject({ company: 'C', role: 'R', score: 4 });
  });
});

describe('formatReport', () => {
  test('includes number, score, path and Telegram tag', () => {
    const text = formatReport(parseReport('483-acme.md', sample));
    expect(text).toContain('📊 Report #483 — Acme: Frontend Developer');
    expect(text).toContain('Score: 3.9/5 · Consider');
    expect(text).toContain('reports/483-acme.md');
    expect(text).toContain('from Telegram');
  });

  test('no Telegram tag for other urls', () => {
    const text = formatReport({ ...parseReport('1-a.md', sample), url: 'https://example.com/x' });
    expect(text).not.toContain('from Telegram');
  });
});

describe('findNewReports', () => {
  test('returns sorted matching unseen files; missing dir gives []', () => {
    add('002-b.md');
    add('001-a.md');
    add('pattern-analysis-2026-11-27.md');
    add('12-short.md');
    expect(findNewReports(reportsDir, (n) => n === '002-b.md')).toEqual(['001-a.md']);
    expect(findNewReports(reportsDir, () => false)).toEqual(['001-a.md', '002-b.md']);
    expect(findNewReports(path.join(root, 'nope'), () => false)).toEqual([]);
  });

  test('skips RESERVED placeholder files (case-insensitive)', () => {
    add('489-RESERVED.md', '{"pid":1}');
    add('490-reserved.md', '{"pid":2}');
    add('491-real.md');
    expect(findNewReports(reportsDir, () => false)).toEqual(['491-real.md']);
  });
});

describe('runReportWatch', () => {
  test('first watch marks existing reports seen and sends nothing', async () => {
    add('001-a.md');
    add('002-b.md');
    add('003-c.md');
    expect(await watch()).toBe(0);
    expect(notifier.texts).toHaveLength(0);
    expect(db.isReportSeen('002-b.md')).toBe(true);
    expect(db.getMeta('reports:initialized')).not.toBeNull();
  });

  test('new report after init is sent once', async () => {
    add('001-a.md');
    await watch();
    add('002-b.md');
    expect(await watch()).toBe(1);
    expect(notifier.texts).toHaveLength(1);
    expect(notifier.texts[0]).toContain('#002');
    expect(await watch()).toBe(0);
    expect(notifier.texts).toHaveLength(1);
  });

  test('non-report files ignored', async () => {
    await watch();
    add('pattern-analysis-2026-11-27.md');
    expect(await watch()).toBe(0);
    expect(notifier.texts).toHaveLength(0);
  });

  test('sends only the real report when a RESERVED placeholder exists too', async () => {
    await watch();
    add('489-RESERVED.md', '{"pid":1,"token":"x","created_at":"2026-12-09"}');
    add('489-sky-md-2026-12-09.md');
    expect(await watch()).toBe(1);
    expect(notifier.texts).toHaveLength(1);
    expect(notifier.texts[0]).toContain('489-sky-md-2026-12-09.md');
    expect(notifier.texts[0]).not.toContain('RESERVED');
    expect(db.isReportSeen('489-RESERVED.md')).toBe(false);
  });

  test('missing reports dir does not throw', async () => {
    fs.rmSync(reportsDir, { recursive: true });
    expect(await watch()).toBe(0);
  });

  test('missing reports dir keeps the watcher uninitialized', async () => {
    fs.rmSync(reportsDir, { recursive: true });
    expect(await watch()).toBe(0);
    expect(db.getMeta('reports:initialized')).toBeNull();
    fs.mkdirSync(reportsDir);
    add('001-a.md');
    add('002-b.md');
    expect(await watch()).toBe(0);
    expect(notifier.texts).toHaveLength(0);
    expect(db.getMeta('reports:initialized')).not.toBeNull();
    add('003-c.md');
    expect(await watch()).toBe(1);
  });

  test('failed send leaves report unseen and is retried', async () => {
    await watch();
    add('010-a.md');
    add('011-b.md');
    let fail = true;
    const orig = notifier.sendText.bind(notifier);
    notifier.sendText = async (t) => {
      if (fail) throw new Error('boom');
      return orig(t);
    };
    await expect(watch()).rejects.toThrow('boom');
    expect(db.isReportSeen('010-a.md')).toBe(false);
    fail = false;
    expect(await watch()).toBe(2);
    expect(notifier.texts).toHaveLength(2);
  });
});
