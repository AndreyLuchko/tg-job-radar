import { test, expect, afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadConfig, loadBotEnv, ConfigError } from '../src/config.js';

function fixture(name: string): string {
  return join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures', name);
}

const tmpRoot = mkdtempSync(join(tmpdir(), 'tg-job-radar-config-'));
afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }));

// Writes YAML to a temp file and returns its path (synthetic content only).
function yamlFile(name: string, content: string): string {
  const p = join(tmpRoot, name);
  writeFileSync(p, content, 'utf-8');
  return p;
}

const fullEnv: NodeJS.ProcessEnv = {
  TG_API_ID: '12345',
  TG_API_HASH: 'hash',
  TG_SESSION: 'sess',
  TG_BOT_TOKEN: 'bot',
  TG_OWNER_ID: '7',
  ANTHROPIC_API_KEY: 'key',
};

test('loadConfig reads env + yaml and applies defaults', () => {
  const cfg = loadConfig(fullEnv, fixture('config.min.yml'));
  expect(cfg.telegram.apiId).toBe(12345);
  expect(cfg.telegram.folderTitle).toBe('Робота');
  expect(cfg.anthropicModel).toBe('claude-haiku-5-5');
  expect(cfg.radar.maxMessagesPerChannel).toBe(200);
  expect(cfg.radar.extraKeywords.positive).toContain('фронтенд');
});

test('loadConfig lists every missing env key', () => {
  expect(() => loadConfig({}, fixture('config.min.yml'))).toThrow(/TG_API_ID[\s\S]*TG_BOT_TOKEN/);
});

test('loadConfig rejects non-numeric TG_OWNER_ID', () => {
  expect(() => loadConfig({ ...fullEnv, TG_OWNER_ID: 'abc' }, fixture('config.min.yml'))).toThrow(ConfigError);
});

test('loadBotEnv needs only bot token and owner id', () => {
  expect(loadBotEnv({ TG_BOT_TOKEN: 't', TG_OWNER_ID: '7' })).toEqual({ botToken: 't', ownerId: 7 });
});

test('loadBotEnv rejects partial-string TG_OWNER_ID like "7abc"', () => {
  expect(() => loadBotEnv({ TG_BOT_TOKEN: 't', TG_OWNER_ID: '7abc' })).toThrow(ConfigError);
});

test('null telegram block (only commented children) falls back to defaults', () => {
  const path = yamlFile(
    'null-telegram.yml',
    'careerOpsDir: /tmp\ntelegram:\n  # folderTitle: Робота\nclassifier:\n  profile: p\n',
  );
  const cfg = loadConfig(fullEnv, path);
  expect(cfg.telegram.folderTitle).toBe('Робота');
});

test('null radar and discovery blocks fall back to defaults', () => {
  const path = yamlFile(
    'null-radar-discovery.yml',
    'careerOpsDir: /tmp\nradar:\ndiscovery:\nclassifier:\n  profile: p\n',
  );
  const cfg = loadConfig(fullEnv, path);
  expect(cfg.radar.intervalMinutes).toBe(30);
  expect(cfg.discovery.enabled).toBe(true);
});

test('null extraKeywords.positive is treated as an empty list', () => {
  const path = yamlFile(
    'null-positive.yml',
    'careerOpsDir: /tmp\nradar:\n  extraKeywords:\n    positive:\nclassifier:\n  profile: p\n',
  );
  const cfg = loadConfig(fullEnv, path);
  expect(cfg.radar.extraKeywords.positive).toEqual([]);
});
