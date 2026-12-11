import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { Notifier } from '../bot/bot.js';
import type { Db } from '../db.js';

export interface ReportSummary {
  file: string;
  number: string;
  company: string;
  role: string;
  score: number | null;
  decision: string | null;
  url: string | null;
}

const REPORT_FILE = /^\d{3,}-.+\.md$/;
/** career-ops writes `NNN-RESERVED.md` (a JSON lock) before the real report; it is not a report. */
const RESERVED_FILE = /-RESERVED\.md$/i;
const INIT_KEY = 'reports:initialized';

function machineSummary(markdown: string): Record<string, unknown> {
  const m = /^##\s+Machine Summary\s*\r?\n+```ya?ml\s*\r?\n([\s\S]*?)\r?\n```/m.exec(markdown);
  if (!m) return {};
  try {
    const data: unknown = parseYaml(m[1]!);
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function str(v: unknown): string | null {
  if (typeof v === 'string' && v.trim() !== '') return v.trim();
  if (typeof v === 'number') return String(v);
  return null;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const m = /(\d+(?:\.\d+)?)/.exec(v);
    if (m) return Number(m[1]);
  }
  return null;
}

export function parseReport(file: string, markdown: string): ReportSummary {
  const ms = machineSummary(markdown);
  const title = /^#\s*Evaluation:\s*(.+?)\s+[—–-]\s+(.+?)\s*$/m.exec(markdown);
  const scoreLine = /\*\*Score:\*\*\s*(\d+(?:\.\d+)?)/.exec(markdown);
  const decisionLine = /\*\*Decision:\*\*\s*(.+)/.exec(markdown);
  const urlLine = /\*\*URL:\*\*\s*(\S+)/.exec(markdown);
  return {
    file,
    number: /^\d+/.exec(file)?.[0] ?? '',
    company: str(ms.company) ?? title?.[1] ?? '',
    role: str(ms.role) ?? title?.[2] ?? '',
    score: num(ms.score) ?? (scoreLine ? Number(scoreLine[1]) : null),
    decision: str(ms.final_decision) ?? decisionLine?.[1]?.trim() ?? null,
    url: urlLine?.[1] ?? null,
  };
}

export function findNewReports(reportsDir: string, isSeen: (name: string) => boolean): string[] {
  if (!existsSync(reportsDir)) return [];
  return readdirSync(reportsDir)
    .filter((f) => REPORT_FILE.test(f) && !RESERVED_FILE.test(f) && !isSeen(f))
    .sort();
}

/** Plain text: the notifier's sendText sends without a parse mode, so no HTML escaping. */
export function formatReport(r: ReportSummary): string {
  const head = `📊 Report #${r.number} — ${r.company}: ${r.role}`;
  const score = r.score === null ? '?' : String(r.score);
  const verdict = `Score: ${score}/5${r.decision ? ` · ${r.decision}` : ''}`;
  const lines = [head, verdict, `reports/${r.file}`];
  if (r.url?.startsWith('https://t.me/')) lines.push('from Telegram');
  return lines.join('\n');
}

/**
 * Sends a message for each report not yet seen. The first run only records existing reports.
 * A report is marked seen only after its message is sent; a send failure throws and leaves
 * the remaining reports unseen so they are retried next cycle.
 */
export async function runReportWatch(deps: {
  db: Db;
  notifier: Notifier;
  careerOpsDir: string;
}): Promise<number> {
  const { db, notifier, careerOpsDir } = deps;
  const dir = join(careerOpsDir, 'reports');
  // A missing reports dir (e.g. mistyped careerOpsDir) must not count as the first init,
  // or every existing report would be sent as new once the path is fixed.
  if (!existsSync(dir)) return 0;
  const fresh = findNewReports(dir, (n) => db.isReportSeen(n));
  if (db.getMeta(INIT_KEY) === null) {
    for (const f of fresh) db.markReportSeen(f);
    db.setMeta(INIT_KEY, new Date().toISOString());
    return 0;
  }
  let sent = 0;
  for (const file of fresh) {
    let text: string;
    try {
      text = formatReport(parseReport(file, readFileSync(join(dir, file), 'utf8')));
    } catch {
      text = `📊 Report #${/^\d+/.exec(file)?.[0] ?? ''} — reports/${file}`;
    }
    await notifier.sendText(text);
    db.markReportSeen(file);
    sent++;
  }
  return sent;
}
