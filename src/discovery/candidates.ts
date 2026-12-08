import type { RawPost } from '../types.js';

export interface CandidateRef {
  /** `@username` (lowercase) or `id:<channelId>`. */
  key: string;
  username: string | null;
  channelId: string | null;
  source: 'forward' | 'mention' | 'link' | 'recommendation' | 'search';
}

const RESERVED = new Set(['addstickers', 'addemoji', 'share', 'proxy', 'socks', 'iv', 'addlist', 'boost', 'joinchat']);
const NAME = '[a-zA-Z][a-zA-Z0-9_]{3,31}';
// The `@` must not follow a word char, `@` or `.` (keeps emails out).
const MENTION_RE = new RegExp(`(?<![\\w@./])@(${NAME})(?![\\w])`, 'g');
const LINK_RE = new RegExp(
  `(?<![\\w.])(?:https?://)?(?:www\\.)?(?:t|telegram)\\.me/(s/)?([a-zA-Z0-9_+]+)`,
  'gi',
);

/** Finds channels worth checking later: the forward origin, @mentions and t.me links. */
export function extractCandidates(post: RawPost, known: Set<string>): CandidateRef[] {
  const out: CandidateRef[] = [];
  const seen = new Set<string>();
  const add = (ref: CandidateRef): void => {
    if (known.has(ref.key) || seen.has(ref.key)) return;
    seen.add(ref.key);
    out.push(ref);
  };

  if (post.forwardedFromChannelId) {
    add({ key: `id:${post.forwardedFromChannelId}`, username: null, channelId: post.forwardedFromChannelId, source: 'forward' });
  }

  const found: { index: number; name: string; source: 'mention' | 'link' }[] = [];
  for (const m of post.text.matchAll(MENTION_RE)) {
    found.push({ index: m.index, name: m[1]!, source: 'mention' });
  }
  for (const m of post.text.matchAll(LINK_RE)) {
    // `t.me/s/<name>` is captured by the optional `s/` group, so m[2] is already the name.
    const name = m[2]!;
    if (name.startsWith('+') || name.toLowerCase() === 'c' || RESERVED.has(name.toLowerCase())) continue;
    if (!new RegExp(`^${NAME}$`).test(name)) continue;
    found.push({ index: m.index, name, source: 'link' });
  }
  found.sort((a, b) => a.index - b.index);

  for (const f of found) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith('bot')) continue;
    add({ key: `@${lower}`, username: lower, channelId: null, source: f.source });
  }
  return out;
}
