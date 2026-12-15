import type { PostLink } from '../types.js';

/**
 * Digest posts list several vacancies in one message, each as a title line
 * followed by a "Компанія: …" line. The prefilter only looks at the first lines
 * of a post, so without splitting every vacancy after the first is never seen.
 */
const COMPANY_LINE = /^\s*(компанія|компания|company|companie)\s*:/iu;

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === '';
}

/** A vacancy's text plus its UTF-16 range in the original post (end exclusive). */
export interface DigestItem {
  text: string;
  start: number;
  end: number;
}

/**
 * Split a digest into one text per vacancy. A post with fewer than two
 * "company" lines is not a digest and comes back unchanged, as a single item.
 *
 * Two layouts are supported, decided by the first vacancy:
 * - title first: a title line sits directly above each company line, and the
 *   item starts at that title;
 * - company first: the company line opens the item.
 *
 * An item ends before the next item starts or at the first blank line after
 * its company line, so the digest header and footer are dropped.
 */
export function splitDigestItems(text: string): DigestItem[] {
  const rawLines = text.split('\n');
  const lineStart: number[] = [];
  let pos = 0;
  for (const raw of rawLines) {
    lineStart.push(pos);
    pos += raw.length + 1;
  }
  const lines = rawLines.map((l) => l.replace(/\r$/, ''));
  const lineEnd = (i: number): number => lineStart[i]! + rawLines[i]!.length;

  const markers = lines.flatMap((line, i) => (COMPANY_LINE.test(line) ? [i] : []));
  if (markers.length < 2) return [{ text, start: 0, end: text.length }];

  const titleFirst = !isBlank(lines[markers[0]! - 1]);
  const starts = markers.map((m, k) => {
    const prevMarker = k > 0 ? markers[k - 1]! : -1;
    return titleFirst && m - 1 > prevMarker && !isBlank(lines[m - 1]) ? m - 1 : m;
  });

  return markers.map((m, k) => {
    const nextStart = k + 1 < starts.length ? starts[k + 1]! : lines.length;
    let end = m + 1;
    while (end < nextStart && !isBlank(lines[end])) end++;
    return {
      text: lines.slice(starts[k], end).join('\n').trim(),
      start: lineStart[starts[k]!]!,
      end: lineEnd(end - 1),
    };
  });
}

export function splitDigest(text: string): string[] {
  return splitDigestItems(text).map((i) => i.text);
}

/**
 * Links that belong to one item. Buttons sit under the whole post, so every
 * item gets them; text links belong to the item whose range contains them.
 */
export function linksForItem(links: PostLink[], item: DigestItem, isDigest: boolean): PostLink[] {
  if (!isDigest) return links;
  return links.filter((l) => l.offset === null || (l.offset >= item.start && l.offset < item.end));
}
