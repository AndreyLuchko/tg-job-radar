import { execFile } from 'node:child_process';
import type { PostLink } from '../types.js';

export type ExecFn = (
  file: string,
  args: string[],
  opts: { cwd: string; input?: string },
) => Promise<{ code: number; stdout: string; stderr: string }>;

const EXEC_TIMEOUT_MS = 60_000;
const EXEC_MAX_BUFFER = 10 * 1024 * 1024;

/** Runs a program via execFile (no shell). Never rejects: failures resolve with a non-zero code. */
export const defaultExec: ExecFn = (file, args, opts) =>
  new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { cwd: opts.cwd, timeout: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr });
        const e = error as NodeJS.ErrnoException & { code?: number | string };
        const code = typeof e.code === 'number' ? e.code : 1;
        resolve({ code, stdout: stdout ?? '', stderr: stderr || e.message });
      },
    );
    // A child that exits early may close stdin; ignore EPIPE.
    child.stdin?.on('error', () => {});
    child.stdin?.end(opts.input ?? '');
  });

export interface CaptureResult {
  ok: boolean;
  duplicate: boolean;
  capture: string | null;
  error?: string;
}

const fail = (error: string): CaptureResult => ({ ok: false, duplicate: false, capture: null, error });

/** Hands a post to career-ops' capture-jd.mjs (stdin text, no commit/push). */
export async function captureToCareerOps(o: {
  careerOpsDir: string;
  url: string;
  text: string;
  company: string;
  role: string;
  exec?: ExecFn;
}): Promise<CaptureResult> {
  // process.execPath (not 'node' from PATH): under launchd PATH may resolve an older Node.
  const args = ['capture-jd.mjs', '--url', o.url, '--text-file', '-', '--json'];
  if (o.company) args.push('--company', o.company);
  if (o.role) args.push('--role', o.role);

  const res = await (o.exec ?? defaultExec)(process.execPath, args, { cwd: o.careerOpsDir, input: o.text });
  if (res.code !== 0) return fail(res.stderr.trim() || `exit ${res.code}`);

  let parsed: unknown;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    return fail('capture-jd returned invalid JSON');
  }
  const p = parsed as { ok?: unknown; duplicate?: unknown; capture?: unknown; error?: unknown } | null;
  if (!p || typeof p !== 'object' || p.ok !== true) {
    return fail(typeof p?.error === 'string' && p.error ? p.error : 'capture-jd reported failure');
  }
  return {
    ok: true,
    duplicate: p.duplicate === true,
    capture: typeof p.capture === 'string' ? p.capture : null,
  };
}

/** Appends the post's hidden links (deduplicated by URL, first wins) so career-ops sees the real apply URL. */
export function withLinks(text: string, links: PostLink[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const l of links) {
    if (seen.has(l.url)) continue;
    seen.add(l.url);
    // A text link can cover several lines; keep each entry on one line.
    const label = l.label.replace(/\s+/g, ' ').trim();
    lines.push(label ? `- ${l.kind} "${label}": ${l.url}` : `- ${l.kind}: ${l.url}`);
  }
  if (lines.length === 0) return text;
  return `${text}\n\nLinks from the Telegram post:\n${lines.join('\n')}`;
}
