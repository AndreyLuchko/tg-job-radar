import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderPlist } from '../../scripts/render-plist.js';

function read(rel: string): string {
  return readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), 'utf8');
}

const vars = { projectDir: '/p', nodeBin: '/n/node' };

test('renders the template with paths substituted', () => {
  const out = renderPlist(read('deploy/radar.plist.template'), vars);
  expect(out).toContain('cd /p &amp;&amp; exec /n/node dist/main.js');
  expect(out).toContain('/p/logs/radar.log');
  expect(out).not.toMatch(/__[A-Z_]+__/);
});

test('throws on an unknown placeholder and names it', () => {
  expect(() => renderPlist('<x>__OTHER__</x>', vars)).toThrow(/__OTHER__/);
});

test('replaces every occurrence of a placeholder', () => {
  expect(renderPlist('__PROJECT_DIR__ __PROJECT_DIR__', vars)).toBe('/p /p');
});

test('template has the expected launchd keys and no secrets', () => {
  const tpl = read('deploy/radar.plist.template');
  expect(tpl).toContain('<string>com.tg-job-radar</string>');
  expect(tpl).toContain('<key>RunAtLoad</key>');
  expect(tpl).toContain('<key>KeepAlive</key>');
  expect(tpl).toContain('<key>ThrottleInterval</key><integer>30</integer>');
  expect(tpl).not.toMatch(/TG_|API_KEY|SESSION/);
});
