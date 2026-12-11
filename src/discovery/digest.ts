import type { DigestEntry } from './score.js';

const pct = (x: number): number => Math.round(x * 100);

/** Plain text (the notifier sends no parse mode), so titles need no escaping. */
export function formatDigest(entries: DigestEntry[]): string {
  const lines = entries.map((e) => {
    const name = e.channel.username ? `@${e.channel.username}` : e.channel.title;
    const h = e.health;
    return `${name} — ${h.postsLast7d} posts/week, ${pct(h.relevantShare)}% relevant, ${pct(h.duplicateShare)}% duplicates`;
  });
  return ['🔎 New channels to review:', ...lines].join('\n');
}
