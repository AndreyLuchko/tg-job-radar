import { expect, test } from 'vitest';
import { fingerprint } from '../../src/radar/fingerprint.js';

test('fingerprint ignores noise, differs on content', () => {
  const a = '🔥 Frontend React — $2000\nhttps://t.me/x/1 @hr_anna';
  const b = 'Frontend   React — $2000 👉 https://example.com';
  expect(fingerprint(a)).toBe(fingerprint(b));
  expect(fingerprint(a)).not.toBe(fingerprint('Frontend React — $2500'));
});
