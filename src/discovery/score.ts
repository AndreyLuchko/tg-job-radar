import type { AppConfig } from '../config.js';
import type { ChannelRef } from '../types.js';
import type { CycleDeps } from '../radar/cycle.js';
import { fingerprint } from '../radar/fingerprint.js';
import { passesPrefilter } from '../radar/prefilter.js';
import { formatDigest } from './digest.js';
import type { CandidateRef } from './candidates.js';

export interface HealthItem {
  date: Date;
  relevant: boolean;
  duplicate: boolean;
  spam: boolean;
}

export interface ChannelHealth {
  postsLast7d: number;
  relevantShare: number;
  duplicateShare: number;
  spamShare: number;
}

export interface DigestEntry {
  channel: ChannelRef;
  health: ChannelHealth;
  mentions: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SAMPLE_SIZE = 20;
const MIN_MENTIONS = 2;

export function computeHealth(items: HealthItem[], now: Date): ChannelHealth {
  const since = now.getTime() - 7 * DAY_MS;
  const recent = items.filter((i) => i.date.getTime() >= since && i.date.getTime() <= now.getTime());
  const n = recent.length;
  const share = (pred: (i: HealthItem) => boolean): number => (n === 0 ? 0 : recent.filter(pred).length / n);
  return {
    postsLast7d: n,
    relevantShare: share((i) => i.relevant),
    duplicateShare: share((i) => i.duplicate),
    spamShare: share((i) => i.spam),
  };
}

export function isWorthReporting(h: ChannelHealth): boolean {
  return h.postsLast7d >= 3 && h.relevantShare >= 0.2 && h.duplicateShare <= 0.7 && h.spamShare < 0.2;
}

/** Local time: due on the configured weekday once the configured hour has arrived, at most weekly. */
export function isDiscoveryDue(now: Date, lastRunIso: string | null, cfg: AppConfig['discovery']): boolean {
  if (!cfg.enabled) return false;
  if (now.getDay() !== cfg.dayOfWeek || now.getHours() < cfg.hour) return false;
  if (lastRunIso === null) return true;
  const last = new Date(lastRunIso).getTime();
  if (Number.isNaN(last)) return true;
  return now.getTime() - last >= 6 * DAY_MS;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function keyOf(ch: ChannelRef): string {
  return ch.username ? `@${ch.username.toLowerCase()}` : `id:${ch.id}`;
}

function toRef(ch: ChannelRef, source: CandidateRef['source']): CandidateRef {
  return {
    key: keyOf(ch),
    username: ch.username ? ch.username.toLowerCase() : null,
    channelId: ch.id,
    source,
  };
}

async function collectCandidates(deps: CycleDeps, folder: ChannelRef[], now: Date): Promise<void> {
  const { source, db, config, log } = deps;
  const known = new Set<string>();
  for (const ch of folder) {
    known.add(`id:${ch.id}`);
    if (ch.username) known.add(`@${ch.username.toLowerCase()}`);
  }
  const bump = (found: ChannelRef[], src: CandidateRef['source']): void => {
    for (const ch of found) {
      const ref = toRef(ch, src);
      if (!known.has(ref.key)) db.bumpCandidate(ref, now);
    }
  };
  for (const ch of folder) {
    try {
      bump(await source.recommendations(ch), 'recommendation');
    } catch (err) {
      log(`recommendations error for "${ch.title}": ${errMsg(err)}`);
    }
  }
  for (const q of config.discovery.searchQueries) {
    try {
      bump(await source.searchChannels(q), 'search');
    } catch (err) {
      log(`search error for "${q}": ${errMsg(err)}`);
    }
  }
}

async function toItem(deps: CycleDeps, text: string, date: Date): Promise<HealthItem> {
  const { db, classifier, titleMatches, config, log } = deps;
  let relevant = false;
  if (passesPrefilter(text, titleMatches)) {
    try {
      relevant = (await classifier.classify(text)).relevant;
    } catch (err) {
      log(`discovery classify error: ${errMsg(err)}`);
    }
  }
  const lower = text.toLowerCase();
  return {
    date,
    relevant,
    duplicate: text !== '' && db.hasFingerprint(fingerprint(text)),
    spam: config.discovery.spamWords.some((w) => w !== '' && lower.includes(w.toLowerCase())),
  };
}

export interface DiscoveryOptions {
  now?: Date;
  sleep?: (ms: number) => Promise<void>;
}

export async function runDiscovery(deps: CycleDeps, opts: DiscoveryOptions = {}): Promise<DigestEntry[]> {
  const { source, db, notifier, config, log } = deps;
  const now = opts.now ?? new Date();
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const { delayMs, maxChannelsPerRun } = config.discovery;

  const folder = await source.listFolderChannels(config.telegram.folderTitle);
  await collectCandidates(deps, folder, now);

  const entries: DigestEntry[] = [];
  const candidates = db.listCandidates(MIN_MENTIONS, maxChannelsPerRun);
  for (const [i, cand] of candidates.entries()) {
    if (i > 0 && delayMs > 0) await sleep(delayMs);
    let res;
    try {
      res = await source.readRecent(cand.key, SAMPLE_SIZE);
    } catch (err) {
      log(`discovery read error for ${cand.key} (will retry next week): ${errMsg(err)}`);
      continue;
    }
    if (res === null) {
      db.setCandidateStatus(cand.key, 'ignored', now);
      continue;
    }
    const items: HealthItem[] = [];
    for (const p of res.posts) items.push(await toItem(deps, p.text, p.date));
    const health = computeHealth(items, now);
    if (isWorthReporting(health)) entries.push({ channel: res.channel, health, mentions: cand.mentions });
    else db.setCandidateStatus(cand.key, 'ignored', now);
  }

  if (entries.length > 0) {
    try {
      await notifier.sendText(formatDigest(entries));
    } catch (err) {
      // Do not re-run the whole discovery every cycle today: mark the run done,
      // leave the candidates 'new' (rechecked next week) and surface the error.
      db.setMeta('discovery:lastRun', now.toISOString());
      log(`discovery digest send failed (will retry next week): ${errMsg(err)}`);
      throw err;
    }
    // Keyed by the candidate key, which is derived from the channel the same way as when collected.
    for (const c of candidates) {
      if (entries.some((e) => matches(c, e.channel))) db.setCandidateStatus(c.key, 'reported', now);
    }
  }
  db.setMeta('discovery:lastRun', now.toISOString());
  return entries;
}

function matches(c: CandidateRef, ch: ChannelRef): boolean {
  return c.key === keyOf(ch) || (c.channelId !== null && c.channelId === ch.id);
}
