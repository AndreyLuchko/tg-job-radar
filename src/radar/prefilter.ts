import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { ConfigError } from '../config.js';

export type TitleMatcher = (text: string) => boolean;

interface TitleFilterConfig {
  positive: string[];
  negative: string[];
}

export async function loadCareerOpsTitleFilter(
  careerOpsDir: string,
  extra: { positive: string[]; negative: string[] },
): Promise<TitleMatcher> {
  const portalsPath = join(careerOpsDir, 'portals.yml');
  const keywordsPath = join(careerOpsDir, 'title-keywords.mjs');
  if (!existsSync(portalsPath)) throw new ConfigError(`career-ops file not found: ${portalsPath}`);
  if (!existsSync(keywordsPath)) throw new ConfigError(`career-ops file not found: ${keywordsPath}`);

  const portals = parseYaml(readFileSync(portalsPath, 'utf8')) as
    | { title_filter?: Partial<TitleFilterConfig> }
    | null;
  const tf = portals?.title_filter;
  if (!tf || typeof tf !== 'object') {
    throw new ConfigError(`title_filter section missing in ${portalsPath}`);
  }

  const positive = [...(tf.positive ?? []), ...extra.positive];
  const negative = [...(tf.negative ?? []), ...extra.negative];

  const mod = (await import(pathToFileURL(keywordsPath).href)) as {
    buildTitleFilter: (f: TitleFilterConfig) => TitleMatcher;
  };
  return mod.buildTitleFilter({ positive, negative });
}

export function titleZone(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 3)
    .join('\n')
    .slice(0, 300);
}

export function passesPrefilter(text: string, matches: TitleMatcher): boolean {
  return text.trim().length >= 50 && matches(titleZone(text));
}
