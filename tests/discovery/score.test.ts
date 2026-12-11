import { beforeEach, describe, expect, test } from 'vitest';
import { openDb, type Db } from '../../src/db.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import type { CycleDeps } from '../../src/radar/cycle.js';
import { fingerprint } from '../../src/radar/fingerprint.js';
import {
  computeHealth,
  isDiscoveryDue,
  isWorthReporting,
  runDiscovery,
  type HealthItem,
} from '../../src/discovery/score.js';
import { FakeClassifier, FakeNotifier, FakeSource, makePost } from '../helpers/fakes.js';

const NOW = new Date('2026-12-13T10:00:00Z');
const DAY = 86_400_000;

function item(o: { daysAgo: number; relevant?: boolean; duplicate?: boolean; spam?: boolean }): HealthItem {
  return {
    date: new Date(NOW.getTime() - o.daysAgo * DAY),
    relevant: o.relevant ?? false,
    duplicate: o.duplicate ?? false,
    spam: o.spam ?? false,
  };
}

let db: Db;
let notifier: FakeNotifier;
let classifier: FakeClassifier;
let config: AppConfig;

beforeEach(() => {
  db = openDb(':memory:');
  notifier = new FakeNotifier();
  classifier = new FakeClassifier();
  config = loadConfig(
    { TG_API_ID: '1', TG_API_HASH: 'h', TG_SESSION: 's', TG_BOT_TOKEN: 't', TG_OWNER_ID: '1', ANTHROPIC_API_KEY: 'k' },
    new URL('../fixtures/config.min.yml', import.meta.url).pathname,
  );
  config.discovery.delayMs = 0;
  config.discovery.spamWords = ['casino'];
  config.discovery.searchQueries = [];
});

describe('computeHealth / isWorthReporting', () => {
  test('counts only the last 7 days', () => {
    const h = computeHealth(
      [item({ daysAgo: 1, relevant: true }), item({ daysAgo: 2, duplicate: true }), item({ daysAgo: 3 }), item({ daysAgo: 10, relevant: true })],
      NOW,
    );
    expect(h).toEqual({ postsLast7d: 3, relevantShare: 1 / 3, duplicateShare: 1 / 3, spamShare: 0 });
    expect(isWorthReporting(h)).toBe(true);
    expect(isWorthReporting({ ...h, postsLast7d: 2 })).toBe(false);
    expect(isWorthReporting({ ...h, relevantShare: 0.1 })).toBe(false);
    expect(isWorthReporting({ ...h, duplicateShare: 0.8 })).toBe(false);
    expect(isWorthReporting({ ...h, spamShare: 0.2 })).toBe(false);
  });

  test('no posts gives zero shares', () => {
    expect(computeHealth([], NOW)).toEqual({ postsLast7d: 0, relevantShare: 0, duplicateShare: 0, spamShare: 0 });
  });
});

describe('isDiscoveryDue (local time)', () => {
  const cfg = { enabled: true, dayOfWeek: 0, hour: 10, searchQueries: [], spamWords: [], maxChannelsPerRun: 10, delayMs: 0 };
  const sunday = (h: number) => new Date(2026, 11, 13, h);
  const monday = (h: number) => new Date(2026, 11, 14, h);

  test('due on the configured day and hour', () => {
    expect(isDiscoveryDue(sunday(10), null, cfg)).toBe(true);
    expect(isDiscoveryDue(sunday(9), null, cfg)).toBe(false);
    expect(isDiscoveryDue(monday(10), null, cfg)).toBe(false);
  });
  test('needs at least 6 days since the last run', () => {
    expect(isDiscoveryDue(sunday(10), new Date(2026, 11, 10, 10).toISOString(), cfg)).toBe(false);
    expect(isDiscoveryDue(sunday(10), new Date(2026, 11, 6, 10).toISOString(), cfg)).toBe(true);
  });
  test('disabled is never due', () => {
    expect(isDiscoveryDue(sunday(10), null, { ...cfg, enabled: false })).toBe(false);
  });
});

const PAD = ' - remote position, great team, apply by email today';
const folderCh = { id: 'f1', username: 'folder', title: 'Folder' };
const goodCh = { id: 'g1', username: 'good_jobs', title: 'Good' };
const badCh = { id: 'b1', username: 'bad_jobs', title: 'Bad' };

function recentPosts(texts: string[]) {
  return texts.map((text, i) => makePost({ channelId: 'g1', messageId: i + 1, text, date: new Date(NOW.getTime() - (i + 1) * 3600_000) }));
}

function deps(source: FakeSource): CycleDeps {
  return { source, db, classifier, notifier, titleMatches: (t) => /frontend/i.test(t), config, log: () => {} };
}

function setup() {
  const src = new FakeSource({ channels: [folderCh], posts: [] });
  src.recs['f1'] = [goodCh, badCh, folderCh];
  src.recent['@good_jobs'] = { channel: goodCh, posts: recentPosts([1, 2, 3, 4].map((n) => `Frontend developer ${n}${PAD}`)) };
  src.recent['@bad_jobs'] = null;
  return src;
}

describe('runDiscovery', () => {
  test('unreadable -> ignored, healthy -> reported and in digest', async () => {
    const src = setup();
    // Seed mentions past the threshold of 2 (the recommendation call adds the first).
    for (const ref of [goodCh, badCh]) db.bumpCandidate({ key: `@${ref.username}`, username: ref.username, channelId: null, source: 'mention' }, NOW);
    const entries = await runDiscovery(deps(src), { now: NOW });
    expect(entries.map((e) => e.channel.username)).toEqual(['good_jobs']);
    expect(notifier.texts).toHaveLength(1);
    expect(notifier.texts[0]).toContain('@good_jobs — 4 posts/week, 100% relevant, 0% duplicates');
    expect(db.listCandidates(1, 10).map((c) => c.key)).toEqual([]);
    expect(db.getMeta('discovery:lastRun')).toBe(NOW.toISOString());
    expect(src.calls).not.toContain('searchChannels');
    // folder channel itself is never a candidate
    expect(db.listCandidates(0, 10).some((c) => c.key === '@folder')).toBe(false);
  });

  test('sends nothing when no channel qualifies', async () => {
    const src = setup();
    src.recent['@good_jobs'] = { channel: goodCh, posts: recentPosts([`Casino bonus ${PAD}`, `Casino ${PAD}`, `Casino 3 ${PAD}`]) };
    for (const ref of [goodCh, badCh]) db.bumpCandidate({ key: `@${ref.username}`, username: ref.username, channelId: null, source: 'mention' }, NOW);
    expect(await runDiscovery(deps(src), { now: NOW })).toEqual([]);
    expect(notifier.texts).toEqual([]);
    expect(db.getMeta('discovery:lastRun')).toBe(NOW.toISOString());
    expect(db.listCandidates(1, 10)).toEqual([]);
  });

  test('duplicates are not reported', async () => {
    const src = setup();
    const posts = recentPosts([1, 2, 3, 4].map((n) => `Frontend developer ${n}${PAD}`));
    src.recent['@good_jobs'] = { channel: goodCh, posts };
    for (const p of posts) db.insertPost(p, fingerprint(p.text));
    db.bumpCandidate({ key: '@good_jobs', username: 'good_jobs', channelId: null, source: 'mention' }, NOW);
    expect(await runDiscovery(deps(src), { now: NOW })).toEqual([]);
  });

  test('a classifier failure is logged and the run continues', async () => {
    const src = setup();
    const other = { id: 'o1', username: 'other_jobs', title: 'Other' };
    src.recs['f1'] = [goodCh, other];
    src.recent['@other_jobs'] = { channel: other, posts: recentPosts([1, 2, 3, 4].map((n) => `Frontend engineer ${n}${PAD}`)) };
    for (const ref of [goodCh, other]) db.bumpCandidate({ key: `@${ref.username}`, username: ref.username, channelId: null, source: 'mention' }, NOW);
    classifier.throwOnce(new Error('boom'));
    const logs: string[] = [];
    const entries = await runDiscovery({ ...deps(src), log: (m) => logs.push(m) }, { now: NOW });
    expect(logs.some((m) => m.includes('classify error') && m.includes('boom'))).toBe(true);
    expect(entries.map((e) => e.channel.username).sort()).toEqual(['good_jobs', 'other_jobs']);
    expect(db.getMeta('discovery:lastRun')).toBe(NOW.toISOString());
  });

  test('failing recommendations and search calls are logged and the run continues', async () => {
    const src = setup();
    config.discovery.searchQueries = ['q'];
    src.recommendations = async () => {
      src.calls.push('recommendations');
      throw new Error('recs down');
    };
    src.searchChannels = async () => {
      src.calls.push('searchChannels');
      throw new Error('search down');
    };
    for (let i = 0; i < 2; i++) db.bumpCandidate({ key: '@good_jobs', username: 'good_jobs', channelId: null, source: 'mention' }, NOW);
    const logs: string[] = [];
    const entries = await runDiscovery({ ...deps(src), log: (m) => logs.push(m) }, { now: NOW });
    expect(logs.some((m) => m.includes('recs down'))).toBe(true);
    expect(logs.some((m) => m.includes('search down'))).toBe(true);
    expect(entries.map((e) => e.channel.username)).toEqual(['good_jobs']);
  });

  test('the classifier is not called for posts that fail the prefilter', async () => {
    const src = setup();
    src.recent['@good_jobs'] = { channel: goodCh, posts: recentPosts(['short', 'Gardening tips for spring ' + PAD, 'x'.repeat(10)]) };
    db.bumpCandidate({ key: '@good_jobs', username: 'good_jobs', channelId: null, source: 'mention' }, NOW);
    await runDiscovery(deps(src), { now: NOW });
    expect(classifier.calls).toEqual([]);
  });

  test('a read error keeps the candidate for the next run', async () => {
    const src = setup();
    src.failReadFor.add('@bad_jobs');
    db.bumpCandidate({ key: '@bad_jobs', username: 'bad_jobs', channelId: null, source: 'mention' }, NOW);
    await runDiscovery(deps(src), { now: NOW });
    expect(db.listCandidates(2, 10).map((c) => c.key)).toContain('@bad_jobs');
  });

  test('a failed digest send propagates, but lastRun is set and candidates stay new', async () => {
    const src = setup();
    db.bumpCandidate({ key: '@good_jobs', username: 'good_jobs', channelId: null, source: 'mention' }, NOW);
    notifier.sendText = async () => {
      throw new Error('send failed');
    };
    await expect(runDiscovery(deps(src), { now: NOW })).rejects.toThrow('send failed');
    expect(db.getMeta('discovery:lastRun')).toBe(NOW.toISOString());
    expect(db.listCandidates(2, 10).map((c) => c.key)).toContain('@good_jobs');
  });

  test('search queries feed candidates; only read methods are used', async () => {
    const src = setup();
    config.discovery.searchQueries = ['frontend jobs'];
    src.searches['frontend jobs'] = [goodCh];
    await runDiscovery(deps(src), { now: NOW });
    const allowed = new Set(['readRecent', 'recommendations', 'searchChannels', 'listFolderChannels']);
    expect(src.calls.length).toBeGreaterThan(0);
    for (const c of src.calls) expect(allowed.has(c)).toBe(true);
    expect(src.calls).toContain('searchChannels');
  });
});
