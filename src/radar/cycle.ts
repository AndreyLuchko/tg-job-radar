import type { AppConfig } from '../config.js';
import type { Db } from '../db.js';
import type { Notifier } from '../bot/bot.js';
import type { TelegramSource } from '../telegram/userbot.js';
import type { ChannelRef } from '../types.js';
import { extractCandidates } from '../discovery/candidates.js';
import { runReportWatch } from '../careerops/reports.js';
import { ClassifyError, type Classifier } from './classify.js';
import { fingerprint } from './fingerprint.js';
import { passesPrefilter, type TitleMatcher } from './prefilter.js';
import { linksForItem, splitDigestItems } from './split.js';

export interface CycleDeps {
  source: TelegramSource;
  db: Db;
  classifier: Classifier;
  notifier: Notifier;
  titleMatches: TitleMatcher;
  config: AppConfig;
  log: (m: string) => void;
}

export interface CycleStats {
  channels: number;
  fetched: number;
  passedPrefilter: number;
  duplicates: number;
  classified: number;
  relevant: number;
  errors: number;
  /** Message of the first error of the cycle, if any (for owner alerts). */
  firstError?: string;
}

const PENDING_BATCH = 50;

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function recordError(stats: CycleStats, err: unknown): void {
  stats.errors++;
  stats.firstError ??= errMsg(err);
}

async function readChannel(
  deps: CycleDeps,
  ch: ChannelRef,
  stats: CycleStats,
  known: Set<string>,
): Promise<void> {
  const { source, db, titleMatches, config } = deps;
  const lastId = db.getLastMessageId(ch.id);
  if (lastId === null) {
    db.setLastMessageId(ch.id, (await source.latestMessageId(ch)) ?? 0);
    return;
  }
  const posts = await source.fetchMessagesAfter(ch, lastId, config.radar.maxMessagesPerChannel);
  let maxId = lastId;
  for (const post of posts) {
    stats.fetched++;
    try {
      for (const ref of extractCandidates(post, known)) db.bumpCandidate(ref, new Date());
    } catch (err) {
      deps.log(`candidate error: ${errMsg(err)}`);
    }
    // A digest post carries several vacancies; each one is filtered, deduplicated
    // and stored on its own, with the digest's message id for the link.
    const items = splitDigestItems(post.text);
    for (const item of items) {
      const text = item.text;
      if (!passesPrefilter(text, titleMatches)) continue;
      stats.passedPrefilter++;
      const fp = fingerprint(text);
      if (db.hasFingerprint(fp)) stats.duplicates++;
      else db.insertPost({ ...post, text, links: linksForItem(post.links, item, items.length > 1) }, fp);
    }
    maxId = Math.max(maxId, post.messageId);
  }
  if (maxId > lastId) db.setLastMessageId(ch.id, maxId);
}

async function classifyPending(deps: CycleDeps, stats: CycleStats): Promise<void> {
  const { db, classifier, config, log } = deps;
  for (const post of db.listPending(PENDING_BATCH)) {
    try {
      const v = await classifier.classify(post.text);
      stats.classified++;
      const relevant = v.relevant && v.score >= config.classifier.minScore;
      if (relevant) stats.relevant++;
      db.setVerdict(post.id, v, relevant ? 'relevant' : 'irrelevant');
    } catch (err) {
      if (err instanceof ClassifyError) {
        db.setVerdict(
          post.id,
          { relevant: false, score: 1, title: '', company: '', reason: `classify error: ${err.message}` },
          'irrelevant',
        );
      } else {
        recordError(stats, err);
        log(`classifier error (will retry next cycle): ${errMsg(err)}`);
        return;
      }
    }
  }
}

async function notifyRelevant(deps: CycleDeps, stats: CycleStats): Promise<void> {
  const { db, notifier, log } = deps;
  for (const post of db.listUnnotifiedRelevant()) {
    try {
      await notifier.sendVacancy(post);
    } catch (err) {
      recordError(stats, err);
      log(`notify error (will retry next cycle): ${errMsg(err)}`);
      return;
    }
    db.markNotified(post.id);
  }
}

export async function runRadarCycle(deps: CycleDeps): Promise<CycleStats> {
  const stats: CycleStats = {
    channels: 0,
    fetched: 0,
    passedPrefilter: 0,
    duplicates: 0,
    classified: 0,
    relevant: 0,
    errors: 0,
  };

  const channels = await deps.source.listFolderChannels(deps.config.telegram.folderTitle);
  stats.channels = channels.length;
  const known = new Set<string>();
  for (const ch of channels) {
    known.add(`id:${ch.id}`);
    if (ch.username) known.add(`@${ch.username.toLowerCase()}`);
  }
  for (const ch of channels) {
    try {
      await readChannel(deps, ch, stats, known);
    } catch (err) {
      recordError(stats, err);
      deps.log(`channel "${ch.title}" error: ${errMsg(err)}`);
    }
  }

  await classifyPending(deps, stats);
  await notifyRelevant(deps, stats);
  try {
    await runReportWatch({ db: deps.db, notifier: deps.notifier, careerOpsDir: deps.config.careerOpsDir });
  } catch (err) {
    recordError(stats, err);
    deps.log(`report watch error: ${errMsg(err)}`);
  }
  return stats;
}
