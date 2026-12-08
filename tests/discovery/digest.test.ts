import { describe, expect, test } from 'vitest';
import { formatDigest } from '../../src/discovery/digest.js';
import type { DigestEntry } from '../../src/discovery/score.js';

const health = { postsLast7d: 12, relevantShare: 0.456, duplicateShare: 1 / 3, spamShare: 0 };

describe('formatDigest', () => {
  test('header plus one line per channel, rounded percentages', () => {
    const entries: DigestEntry[] = [{ channel: { id: '1', username: 'good_jobs', title: 'Good' }, health, mentions: 3 }];
    expect(formatDigest(entries)).toBe(
      '🔎 Нові канали на перевірку:\n@good_jobs — 12 постів/тиждень, 46% твоїх, 33% дублів',
    );
  });

  test('falls back to the title when there is no username', () => {
    const entries: DigestEntry[] = [{ channel: { id: '2', username: null, title: 'Private <Jobs>' }, health, mentions: 2 }];
    expect(formatDigest(entries)).toContain('\nPrivate <Jobs> — 12 постів/тиждень');
  });
});
