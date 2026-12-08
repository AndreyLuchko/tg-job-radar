/**
 * Rate limiter for error reports: returns true (and records `now`) when the key
 * has not been reported within `windowMs`, otherwise false.
 */
export function shouldReportError(
  key: string,
  now: Date,
  lastSent: Map<string, number>,
  windowMs: number,
): boolean {
  const prev = lastSent.get(key);
  if (prev !== undefined && now.getTime() - prev < windowMs) return false;
  lastSent.set(key, now.getTime());
  return true;
}

/**
 * Stable throttle key for an error message: drops "(request_id: req_...)",
 * replaces digit runs with "#" and collapses whitespace, so repeats of the same
 * failure map to the same key.
 */
export function errorKey(msg: string): string {
  return msg
    .replace(/\(?\s*request_id:\s*req_\w+\s*\)?/gi, ' ')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}
