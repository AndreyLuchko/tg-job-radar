import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDb, type Db } from '../../src/db.js';
import { runRadarCycle, type CycleDeps } from '../../src/radar/cycle.js';
import { ClassifyError } from '../../src/radar/classify.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { FakeClassifier, FakeNotifier, FakeSource, makePost, verdict } from '../helpers/fakes.js';

const ch = { id: 'c1', username: 'jobs', title: 'Jobs' };
const ch2 = { id: 'c2', username: 'jobs2', title: 'Jobs 2' };

let db: Db;
let notifier: FakeNotifier;
let classifier: FakeClassifier;
let config: AppConfig;

// The prefilter requires at least 50 characters of text.
const PAD = ' - remote position, great team, apply by email today';

function post(channelId: string, messageId: number, text: string) {
  return makePost({ channelId, messageId, text: text + PAD });
}

function deps(source: FakeSource, over: Partial<CycleDeps> = {}): CycleDeps {
  return {
    source,
    db,
    classifier,
    notifier,
    titleMatches: (t) => /react|frontend/i.test(t),
    config,
    log: () => {},
    ...over,
  };
}

beforeEach(() => {
  db = openDb(':memory:');
  notifier = new FakeNotifier();
  classifier = new FakeClassifier();
  config = loadConfig(
    {
      TG_API_ID: '1',
      TG_API_HASH: 'h',
      TG_SESSION: 's',
      TG_BOT_TOKEN: 't',
      TG_OWNER_ID: '1',
      ANTHROPIC_API_KEY: 'k',
    },
    new URL('../fixtures/config.min.yml', import.meta.url).pathname,
  );
  config.radar.maxMessagesPerChannel = 200;
  config.classifier.minScore = 3;
});

describe('runRadarCycle', () => {
  test('first run on a channel stores latest id and sends nothing', async () => {
    const src = new FakeSource({ channels: [ch], latest: { c1: 100 }, posts: [] });
    await runRadarCycle(deps(src));
    expect(db.getLastMessageId('c1')).toBe(100);
    expect(notifier.sent).toHaveLength(0);
  });

  test('first run with no messages stores 0', async () => {
    const src = new FakeSource({ channels: [ch], posts: [] });
    await runRadarCycle(deps(src));
    expect(db.getLastMessageId('c1')).toBe(0);
  });

  test('relevant post is notified, prefilter reject is not stored', async () => {
    db.setLastMessageId('c1', 10);
    const src = new FakeSource({
      channels: [ch],
      posts: [post('c1', 11, 'React developer wanted'), post('c1', 12, 'Selling a bike')],
    });
    const stats = await runRadarCycle(deps(src));
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]!.messageId).toBe(11);
    expect(classifier.calls).toHaveLength(1);
    expect(db.getLastMessageId('c1')).toBe(12);
    expect(stats.firstError).toBeUndefined();
    expect(stats).toMatchObject({ channels: 1, fetched: 2, passedPrefilter: 1, classified: 1, relevant: 1, errors: 0 });
  });

  test('a digest post is split and each matching vacancy is stored and notified on its own', async () => {
    db.setLastMessageId('c1', 10);
    const digest = [
      '⚡️ Актуальні вакансії',
      '',
      '✨ Junior SEO Specialist',
      'Компанія: SeoCo | Повністю віддалено | без досвіду | Fulltime',
      '',
      '✨ React Developer',
      'Компанія: ReactCo | Повністю віддалено | без досвіду | Fulltime',
      '',
      '✨ Frontend Engineer',
      'Компанія: FrontCo | Повністю віддалено | без досвіду | Fulltime',
    ].join('\n');
    const linkAt = (needle: string, url: string) => ({
      kind: 'link' as const,
      label: needle,
      url,
      offset: digest.indexOf(needle),
    });
    const links = [linkAt('✨ React Developer', 'https://j/react'), linkAt('✨ Frontend Engineer', 'https://j/front')];
    const src = new FakeSource({
      channels: [ch],
      posts: [makePost({ channelId: 'c1', messageId: 11, text: digest, links })],
    });
    const stats = await runRadarCycle(deps(src));
    const stored = [1, 2, 3].map((id) => db.getPost(id)).filter((p) => p !== undefined && p !== null);
    expect(stored.map((p) => p!.links.map((l) => l.url))).toEqual([['https://j/react'], ['https://j/front']]);
    expect(stats).toMatchObject({ fetched: 1, passedPrefilter: 2, classified: 2, relevant: 2 });
    expect(classifier.calls.map((t) => t.split('\n')[0])).toEqual(['✨ React Developer', '✨ Frontend Engineer']);
    expect(notifier.sent.map((p) => p.messageId)).toEqual([11, 11]);
    expect(notifier.sent.map((p) => p.text)).toEqual([
      '✨ React Developer\nКомпанія: ReactCo | Повністю віддалено | без досвіду | Fulltime',
      '✨ Frontend Engineer\nКомпанія: FrontCo | Повністю віддалено | без досвіду | Fulltime',
    ]);
  });

  test('post failing the prefilter still bumps its candidates', async () => {
    db.setLastMessageId('c1', 0);
    const src = new FakeSource({
      channels: [ch],
      posts: [makePost({ channelId: 'c1', messageId: 1, text: 'hi @Cool_Channel', forwardedFromChannelId: '55' })],
    });
    const stats = await runRadarCycle(deps(src));
    expect(stats.passedPrefilter).toBe(0);
    expect(db.listCandidates(1, 10).map((c) => c.key).sort()).toEqual(['@cool_channel', 'id:55']);
  });

  test('folder channels are known and not collected', async () => {
    db.setLastMessageId('c1', 0);
    const src = new FakeSource({
      channels: [ch],
      posts: [makePost({ channelId: 'c1', messageId: 1, text: '@Jobs t.me/jobs', forwardedFromChannelId: 'c1' })],
    });
    await runRadarCycle(deps(src));
    expect(db.listCandidates(1, 10)).toEqual([]);
  });

  test('candidate collection failure does not stall channel reading', async () => {
    db.setLastMessageId('c1', 0);
    db.bumpCandidate = () => {
      throw new Error('boom');
    };
    const logs: string[] = [];
    const src = new FakeSource({
      channels: [ch],
      posts: [post('c1', 1, 'React developer @Some_Chan'), post('c1', 2, 'Frontend dev @Other_Chan')],
    });
    await runRadarCycle(deps(src, { log: (m) => logs.push(m) }));
    expect(db.getLastMessageId('c1')).toBe(2);
    expect(db.listPending(10).length + notifier.sent.length).toBe(2);
    expect(logs.filter((l) => l.startsWith('candidate error: boom'))).toHaveLength(2);
  });

  test('low score is not notified', async () => {
    db.setLastMessageId('c1', 0);
    classifier.result = verdict({ score: 2 });
    const src = new FakeSource({ channels: [ch], posts: [post('c1', 1, 'React developer')] });
    const stats = await runRadarCycle(deps(src));
    expect(notifier.sent).toHaveLength(0);
    expect(stats.relevant).toBe(0);
    expect(stats.classified).toBe(1);
  });

  test('same text in two channels gives one notification, duplicates = 1', async () => {
    db.setLastMessageId('c1', 0);
    db.setLastMessageId('c2', 0);
    const src = new FakeSource({
      channels: [ch, ch2],
      posts: [post('c1', 1, 'React developer wanted'), post('c2', 5, 'React developer wanted')],
    });
    const stats = await runRadarCycle(deps(src));
    expect(notifier.sent).toHaveLength(1);
    expect(stats.duplicates).toBe(1);
    expect(db.getLastMessageId('c2')).toBe(5);
  });

  test('more new posts than limit are processed over two cycles, none lost', async () => {
    config.radar.maxMessagesPerChannel = 2;
    db.setLastMessageId('c1', 0);
    const src = new FakeSource({
      channels: [ch],
      posts: [1, 2, 3, 4, 5].map((i) => post('c1', i, `React job number ${i}`)),
    });
    await runRadarCycle(deps(src));
    expect(db.getLastMessageId('c1')).toBe(2);
    expect(notifier.sent.map((p) => p.messageId)).toEqual([1, 2]);
    await runRadarCycle(deps(src));
    expect(db.getLastMessageId('c1')).toBe(4);
    expect(notifier.sent.map((p) => p.messageId)).toEqual([1, 2, 3, 4]);
  });

  test('classifier API error keeps post pending, next cycle notifies', async () => {
    db.setLastMessageId('c1', 0);
    classifier.throwOnce(new Error('api down'));
    const src = new FakeSource({ channels: [ch], posts: [post('c1', 1, 'React developer')] });
    const s1 = await runRadarCycle(deps(src));
    expect(s1.errors).toBe(1);
    expect(s1.firstError).toContain('api down');
    expect(notifier.sent).toHaveLength(0);
    expect(db.listPending(10)).toHaveLength(1);
    await runRadarCycle(deps(src));
    expect(notifier.sent).toHaveLength(1);
  });

  test('ClassifyError marks irrelevant, no retry', async () => {
    db.setLastMessageId('c1', 0);
    classifier.throwOnce(new ClassifyError('invalid', 'bad output'));
    const src = new FakeSource({ channels: [ch], posts: [post('c1', 1, 'React developer')] });
    const s = await runRadarCycle(deps(src));
    expect(s.errors).toBe(0);
    expect(db.listPending(10)).toHaveLength(0);
    const stored = db.getPost(1)!;
    expect(stored.status).toBe('irrelevant');
    expect(stored.verdict?.reason).toContain('bad output');
    await runRadarCycle(deps(src));
    expect(classifier.calls).toHaveLength(1);
    expect(notifier.sent).toHaveLength(0);
  });

  test('notifier failure leaves post unnotified, next cycle resends', async () => {
    db.setLastMessageId('c1', 0);
    notifier.failNext = 1;
    const src = new FakeSource({ channels: [ch], posts: [post('c1', 1, 'React developer')] });
    await runRadarCycle(deps(src));
    expect(notifier.sent).toHaveLength(0);
    expect(db.listUnnotifiedRelevant()).toHaveLength(1);
    await runRadarCycle(deps(src));
    expect(notifier.sent).toHaveLength(1);
    expect(db.listUnnotifiedRelevant()).toHaveLength(0);
  });

  test('error in one channel does not stop others and keeps its lastId', async () => {
    db.setLastMessageId('c1', 7);
    db.setLastMessageId('c2', 0);
    const src = new FakeSource({
      channels: [ch, ch2],
      posts: [post('c1', 8, 'React developer A'), post('c2', 1, 'React developer B')],
    });
    src.failFetchFor.add('c1');
    const stats = await runRadarCycle(deps(src));
    expect(stats.errors).toBe(1);
    expect(stats.firstError).toContain('fetch failed for c1');
    expect(db.getLastMessageId('c1')).toBe(7);
    expect(db.getLastMessageId('c2')).toBe(1);
    expect(notifier.sent).toHaveLength(1);
  });
});

describe('report watch hook', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'cycle-reports-'));
    fs.mkdirSync(path.join(root, 'reports'));
    config.careerOpsDir = root;
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('notifies about a new report after initialization', async () => {
    const src = new FakeSource({ channels: [], posts: [] });
    await runRadarCycle(deps(src)); // initializes with an empty reports dir
    fs.writeFileSync(path.join(root, 'reports', '001-acme.md'), '# Evaluation: Acme — Dev\n**Score:** 4/5\n');
    const stats = await runRadarCycle(deps(src));
    expect(stats.errors).toBe(0);
    expect(notifier.texts).toHaveLength(1);
    expect(notifier.texts[0]).toContain('#001');
  });

  test('a failing watch counts an error without throwing', async () => {
    const src = new FakeSource({ channels: [], posts: [] });
    await runRadarCycle(deps(src));
    fs.writeFileSync(path.join(root, 'reports', '001-acme.md'), '# Evaluation: Acme — Dev\n');
    notifier.sendText = async () => {
      throw new Error('boom');
    };
    const logs: string[] = [];
    const stats = await runRadarCycle(deps(src, { log: (m) => logs.push(m) }));
    expect(stats.errors).toBe(1);
    expect(stats.firstError).toContain('boom');
    expect(logs.some((m) => m.includes('boom'))).toBe(true);
  });
});
