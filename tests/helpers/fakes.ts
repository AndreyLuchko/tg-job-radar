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
