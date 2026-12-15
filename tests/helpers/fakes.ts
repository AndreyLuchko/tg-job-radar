import type { RawPost, StoredPost, Verdict } from '../../src/types.js';

export function makePost(overrides: Partial<RawPost> = {}): RawPost {
  return {
    channelId: 'c1',
    channelUsername: 'jobs_channel',
    channelTitle: 'Jobs Channel',
    messageId: 1,
    date: new Date('2026-01-15T10:00:00.000Z'),
    text: 'Frontend developer wanted',
    forwardedFromChannelId: null,
    links: [],
    ...overrides,
  };
}

export function verdict(overrides: Partial<Verdict> = {}): Verdict {
  return {
    relevant: true,
    score: 3,
    title: 'Frontend Developer',
    company: 'Acme',
    reason: 'Matches the stack',
    ...overrides,
  };
}

export function storedPost(overrides: Partial<StoredPost> = {}): StoredPost {
  return {
    ...makePost(),
    id: 1,
    fingerprint: 'fp1',
    status: 'relevant',
    verdict: verdict(),
    notifiedAt: null,
    ...overrides,
  };
}

import type { ChannelRef } from '../../src/types.js';
import type { TelegramSource } from '../../src/telegram/userbot.js';
import type { Notifier } from '../../src/bot/bot.js';
import type { Classifier } from '../../src/radar/classify.js';

export class FakeSource implements TelegramSource {
  channels: ChannelRef[];
  latest: Record<string, number>;
  posts: RawPost[];
  failFetchFor = new Set<string>();
  calls: string[] = [];
  /** Keyed by candidate key; null means private/unresolvable. */
  recent: Record<string, { channel: ChannelRef; posts: RawPost[] } | null> = {};
  failReadFor = new Set<string>();
  recs: Record<string, ChannelRef[]> = {};
  searches: Record<string, ChannelRef[]> = {};

  constructor(opts: { channels: ChannelRef[]; latest?: Record<string, number>; posts: RawPost[] }) {
    this.channels = opts.channels;
    this.latest = opts.latest ?? {};
    this.posts = opts.posts;
  }

  async listFolderChannels(): Promise<ChannelRef[]> {
    this.calls.push('listFolderChannels');
    return this.channels;
  }

  async fetchMessagesAfter(ch: ChannelRef, afterId: number, limit: number): Promise<RawPost[]> {
    if (this.failFetchFor.has(ch.id)) throw new Error(`fetch failed for ${ch.id}`);
    return this.posts
      .filter((p) => p.channelId === ch.id && p.messageId > afterId)
      .sort((a, b) => a.messageId - b.messageId)
      .slice(0, limit);
  }

  async latestMessageId(ch: ChannelRef): Promise<number | null> {
    return this.latest[ch.id] ?? null;
  }

  async readRecent(key: string): Promise<{ channel: ChannelRef; posts: RawPost[] } | null> {
    this.calls.push('readRecent');
    if (this.failReadFor.has(key)) throw new Error(`read failed for ${key}`);
    return this.recent[key] ?? null;
  }

  async recommendations(ch: ChannelRef): Promise<ChannelRef[]> {
    this.calls.push('recommendations');
    return this.recs[ch.id] ?? [];
  }

  async searchChannels(q: string): Promise<ChannelRef[]> {
    this.calls.push('searchChannels');
    return this.searches[q] ?? [];
  }
}

export class FakeNotifier implements Notifier {
  sent: StoredPost[] = [];
  texts: string[] = [];
  failNext = 0;

  async sendText(text: string): Promise<void> {
    this.texts.push(text);
  }

  async sendVacancy(post: StoredPost): Promise<void> {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('send failed');
    }
    this.sent.push(post);
  }
}

export class FakeClassifier implements Classifier {
  calls: string[] = [];
  errors: Error[] = [];
  constructor(public result: Verdict = verdict()) {}

  /** The next classify() calls throw these errors, in order, before succeeding. */
  throwOnce(...errs: Error[]): void {
    this.errors.push(...errs);
  }

  async classify(text: string): Promise<Verdict> {
    this.calls.push(text);
    const err = this.errors.shift();
    if (err) throw err;
    return this.result;
  }
}
