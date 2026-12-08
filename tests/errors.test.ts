import { describe, expect, it, test } from 'vitest';
import { errorKey, shouldReportError } from '../src/errors.js';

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

describe('errorKey', () => {
  const a = '529 {"type":"error","error":{"message":"Overloaded"}} (request_id: req_011CAAA)';
  const b = '529 {"type":"error","error":{"message":"Overloaded"}} (request_id: req_011CBBB)';
  it('ignores request_id', () => expect(errorKey(a)).toBe(errorKey(b)));
  it('ignores numbers', () =>
    expect(errorKey('429 rate limited, retry after 30 s')).toBe(errorKey('429 rate limited, retry after 12 s')));
  it('keeps different errors apart', () =>
    expect(errorKey('401 invalid x-api-key')).not.toBe(errorKey('400 credit balance is too low')));
  it('suppresses the second Anthropic-style error in the window', () => {
    const m = new Map<string, number>();
    const now = new Date();
    expect(shouldReportError(errorKey(a), now, m, 1000)).toBe(true);
    expect(shouldReportError(errorKey(b), now, m, 1000)).toBe(false);
  });
});
