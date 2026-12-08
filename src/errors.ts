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
