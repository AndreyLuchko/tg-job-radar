import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

export interface PlistVars {
  projectDir: string;
  nodeBin: string;
}

// Substitutes the placeholders and fails loudly if any __NAME__ is left over.
// The template is XML, so "&&" is written as "&amp;&amp;" there; tests check the
// substituted paths, and launchd decodes the entities.
export function renderPlist(template: string, vars: PlistVars): string {
  const out = template
    .replaceAll('__PROJECT_DIR__', vars.projectDir)
    .replaceAll('__NODE_BIN__', vars.nodeBin);
  const left = [...new Set(out.match(/__[A-Z][A-Z_]*__/g) ?? [])];
  if (left.length > 0) {
    throw new Error(`Unreplaced placeholder(s) in plist: ${left.join(', ')}`);
  }
  return out;
}

// Returns the value of "--node <path>" from argv, or undefined if the flag is absent.
export function parseNodeArg(argv: string[]): string | undefined {
  const i = argv.indexOf('--node');
  if (i === -1) return undefined;
  const value = argv[i + 1];
  if (!value || value.startsWith('--')) throw new Error('--node requires a path');
  return value;
}

const thisFile = fileURLToPath(import.meta.url);

if (process.argv[1] && resolve(process.argv[1]) === thisFile) {
  const projectDir = dirname(dirname(thisFile));
  const template = readFileSync(join(projectDir, 'deploy', 'radar.plist.template'), 'utf8');
  const rendered = renderPlist(template, { projectDir, nodeBin: parseNodeArg(process.argv.slice(2)) ?? process.execPath });
  mkdirSync(join(projectDir, 'dist'), { recursive: true });
  const target = join(projectDir, 'dist', 'com.tg-job-radar.plist');
  writeFileSync(target, rendered);
  console.log(target);
}
