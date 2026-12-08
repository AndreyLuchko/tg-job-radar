import { expect, test } from 'vitest';
import { shouldReportError } from '../src/errors.js';

const H = 3600_000;
const H6 = 6 * H;

test('reports once per window per key', () => {
  const m = new Map<string, number>();
  const t0 = new Date('2026-01-01T00:00:00Z');
  expect(shouldReportError('k', t0, m, H6)).toBe(true);
  expect(shouldReportError('k', new Date(t0.getTime() + H), m, H6)).toBe(false);
  expect(shouldReportError('other', new Date(t0.getTime() + H), m, H6)).toBe(true);
  expect(shouldReportError('k', new Date(t0.getTime() + 7 * H), m, H6)).toBe(true);
});
