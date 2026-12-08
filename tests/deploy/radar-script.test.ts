import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseNodeArg } from '../../scripts/render-plist.js';

const script = fileURLToPath(new URL('../../scripts/radar.sh', import.meta.url));

test('radar.sh has valid bash syntax', () => {
  expect(() => execFileSync('bash', ['-n', script])).not.toThrow();
});

test('radar.sh never installs into LaunchAgents', () => {
  expect(readFileSync(script, 'utf8')).not.toContain('LaunchAgents');
});

test('parseNodeArg reads --node value', () => {
  expect(parseNodeArg(['--node', '/n/node'])).toBe('/n/node');
  expect(parseNodeArg(['x', '--node', '/a'])).toBe('/a');
});

test('parseNodeArg returns undefined when absent', () => {
  expect(parseNodeArg([])).toBeUndefined();
});

test('parseNodeArg throws when the value is missing', () => {
  expect(() => parseNodeArg(['--node'])).toThrow();
});
