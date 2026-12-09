/**
 * Digest posts list several vacancies in one message, each as a title line
 * followed by a "Компанія: …" line. The prefilter only looks at the first lines
 * of a post, so without splitting every vacancy after the first is never seen.
 */
const COMPANY_LINE = /^\s*(компанія|компания|company|companie)\s*:/iu;

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === '';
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
export function splitDigest(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const markers = lines.flatMap((line, i) => (COMPANY_LINE.test(line) ? [i] : []));
  if (markers.length < 2) return [text];

  const titleFirst = !isBlank(lines[markers[0]! - 1]);
  const starts = markers.map((m, k) => {
    const prevMarker = k > 0 ? markers[k - 1]! : -1;
    return titleFirst && m - 1 > prevMarker && !isBlank(lines[m - 1]) ? m - 1 : m;
  });

  return markers.map((m, k) => {
    const nextStart = k + 1 < starts.length ? starts[k + 1]! : lines.length;
    let end = m + 1;
    while (end < nextStart && !isBlank(lines[end])) end++;
    return lines.slice(starts[k], end).join('\n').trim();
  });
}
