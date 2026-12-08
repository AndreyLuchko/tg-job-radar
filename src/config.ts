import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import dotenv from 'dotenv';

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

// ---------------------------------------------------------------------------
// Project root (resolved from import.meta.url, NOT from cwd)
// ---------------------------------------------------------------------------

export function projectRoot(): string {
  // src/config.ts is one level inside the project root, so its parent is root.
  return fileURLToPath(new URL('..', import.meta.url));
}

// ---------------------------------------------------------------------------
// AppConfig type
// ---------------------------------------------------------------------------

export interface AppConfig {
  telegram: {
    apiId: number;
    apiHash: string;
    session: string;
    botToken: string;
    ownerId: number;
    folderTitle: string;
  };
  anthropicModel: string;
  careerOpsDir: string;
  dbPath: string;
  radar: {
    intervalMinutes: number;
    maxMessagesPerChannel: number;
    extraKeywords: {
      positive: string[];
      negative: string[];
    };
  };
  classifier: {
    profile: string;
    minScore: number;
  };
  discovery: {
    enabled: boolean;
    dayOfWeek: number;
    hour: number;
    searchQueries: string[];
    spamWords: string[];
    maxChannelsPerRun: number;
    delayMs: number;
  };
}

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const EnvSchema = z.object({
  TG_API_ID: z.string(),
  TG_API_HASH: z.string(),
  TG_SESSION: z.string(),
  TG_BOT_TOKEN: z.string(),
  TG_OWNER_ID: z.string(),
  ANTHROPIC_API_KEY: z.string(),
});

// Optional field that also accepts null: a YAML key whose children are all
// commented out parses to null, which should behave like an absent key.
const nullable = <T extends z.ZodTypeAny>(s: T) => z.preprocess(v => v ?? undefined, s.optional());

const YamlSchema = z.object({
  careerOpsDir: z.string(),
  dbPath: z.string().optional(),
  anthropicModel: z.string().optional(),
  telegram: nullable(
    z.object({
      folderTitle: z.string().optional(),
    }),
  ),
  radar: nullable(
    z.object({
      intervalMinutes: z.number().optional(),
      maxMessagesPerChannel: z.number().optional(),
      extraKeywords: nullable(
        z.object({
          positive: nullable(z.array(z.string())),
          negative: nullable(z.array(z.string())),
        }),
      ),
    }),
  ),
  classifier: z
    .object({
      profile: z.string(),
      minScore: z.number().optional(),
    }),
  discovery: nullable(
    z.object({
      enabled: z.boolean().optional(),
      dayOfWeek: z.number().optional(),
      hour: z.number().optional(),
      searchQueries: nullable(z.array(z.string())),
      spamWords: nullable(z.array(z.string())),
      maxChannelsPerRun: z.number().optional(),
      delayMs: z.number().optional(),
    }),
  ),
});

// ---------------------------------------------------------------------------
// loadEnvFile
// ---------------------------------------------------------------------------

export function loadEnvFile(): void {
  dotenv.config({ path: join(projectRoot(), '.env') });
}

// ---------------------------------------------------------------------------
// loadConfig
// ---------------------------------------------------------------------------

export function loadConfig(env: NodeJS.ProcessEnv, configPath: string): AppConfig {
  // 1. Validate env — collect ALL missing keys before throwing
  const requiredEnvKeys: Array<keyof z.infer<typeof EnvSchema>> = [
    'TG_API_ID',
    'TG_API_HASH',
    'TG_SESSION',
    'TG_BOT_TOKEN',
    'TG_OWNER_ID',
    'ANTHROPIC_API_KEY',
  ];

  const missing = requiredEnvKeys.filter(k => !env[k]);
  if (missing.length > 0) {
    throw new ConfigError(`Missing required environment variables: ${missing.join(', ')}`);
  }

  // Validate TG_OWNER_ID is a valid integer
  const ownerIdRaw = env['TG_OWNER_ID'] as string;
  const ownerId = parseInt(ownerIdRaw, 10);
  if (isNaN(ownerId) || String(ownerId) !== ownerIdRaw.trim()) {
    throw new ConfigError(`TG_OWNER_ID must be a valid integer, got: "${ownerIdRaw}"`);
  }

  const apiId = parseInt(env['TG_API_ID'] as string, 10);

  // 2. Parse and validate YAML
  let raw: unknown;
  try {
    const content = readFileSync(configPath, 'utf-8');
    raw = parseYaml(content);
  } catch (err) {
    throw new ConfigError(`Failed to read config file at ${configPath}: ${String(err)}`);
  }

  const yamlResult = YamlSchema.safeParse(raw);
  if (!yamlResult.success) {
    throw new ConfigError(`Invalid config file: ${yamlResult.error.message}`);
  }

  const yaml = yamlResult.data;

  // 3. Build AppConfig with defaults
  return {
    telegram: {
      apiId,
      apiHash: env['TG_API_HASH'] as string,
      session: env['TG_SESSION'] as string,
      botToken: env['TG_BOT_TOKEN'] as string,
      ownerId,
      folderTitle: yaml.telegram?.folderTitle ?? 'Робота',
    },
    anthropicModel: yaml.anthropicModel ?? 'claude-haiku-5-5',
    careerOpsDir: yaml.careerOpsDir,
    dbPath: yaml.dbPath ?? 'data/radar.db',
    radar: {
      intervalMinutes: yaml.radar?.intervalMinutes ?? 30,
      maxMessagesPerChannel: yaml.radar?.maxMessagesPerChannel ?? 200,
      extraKeywords: {
        positive: yaml.radar?.extraKeywords?.positive ?? [],
        negative: yaml.radar?.extraKeywords?.negative ?? [],
      },
    },
    classifier: {
      profile: yaml.classifier.profile,
      minScore: yaml.classifier?.minScore ?? 3,
    },
    discovery: {
      enabled: yaml.discovery?.enabled ?? true,
      dayOfWeek: yaml.discovery?.dayOfWeek ?? 0,
      hour: yaml.discovery?.hour ?? 10,
      searchQueries: yaml.discovery?.searchQueries ?? [],
      spamWords: yaml.discovery?.spamWords ?? [],
      maxChannelsPerRun: yaml.discovery?.maxChannelsPerRun ?? 10,
      delayMs: yaml.discovery?.delayMs ?? 3000,
    },
  };
}

// ---------------------------------------------------------------------------
// loadBotEnv — only TG_BOT_TOKEN and TG_OWNER_ID required
// ---------------------------------------------------------------------------

export function loadBotEnv(env: NodeJS.ProcessEnv): { botToken: string; ownerId: number } {
  const missing: string[] = [];
  if (!env['TG_BOT_TOKEN']) missing.push('TG_BOT_TOKEN');
  if (!env['TG_OWNER_ID']) missing.push('TG_OWNER_ID');
  if (missing.length > 0) {
    throw new ConfigError(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const ownerIdRaw = env['TG_OWNER_ID'] as string;
  const ownerId = parseInt(ownerIdRaw, 10);
  if (isNaN(ownerId) || String(ownerId) !== ownerIdRaw.trim()) {
    throw new ConfigError(`TG_OWNER_ID must be a valid integer, got: "${ownerIdRaw}"`);
  }

  return {
    botToken: env['TG_BOT_TOKEN'] as string,
    ownerId,
  };
}
