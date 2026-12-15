import { describe, expect, it } from 'vitest';
import { captureToCareerOps, withLinks, defaultExec, type ExecFn } from '../../src/careerops/capture.js';

type Call = { file: string; args: string[]; opts: { cwd: string; input?: string } };
function fakeExec(res: { code: number; stdout?: string; stderr?: string }): ExecFn & { calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (file: string, args: string[], opts: { cwd: string; input?: string }) => {
    calls.push({ file, args, opts });
    return { code: res.code, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
  }) as ExecFn & { calls: Call[] };
  fn.calls = calls;
  return fn;
}
const base = { careerOpsDir: '/co', url: 'https://t.me/a/1', text: 'JD', company: 'X', role: '' };

describe('captureToCareerOps', () => {
  it('runs the default program with the current Node (process.execPath), not PATH node', async () => {
    const exec = fakeExec({ code: 0, stdout: '{"ok":true,"duplicate":false,"capture":"p"}' });
    await captureToCareerOps({ ...base, exec });
    expect(exec.calls[0].file).toBe(process.execPath);
    expect(exec.calls[0].file).not.toBe('node');
  });

  it('runs capture-jd.mjs with args array and stdin text', async () => {
    const exec = fakeExec({ code: 0, stdout: JSON.stringify({ ok: true, duplicate: false, capture: '/co/jds/x.md' }) });
    const r = await captureToCareerOps({ ...base, exec });
    expect(r).toMatchObject({ ok: true, capture: '/co/jds/x.md' });
    expect(exec.calls[0].file).toBe(process.execPath);
    expect(exec.calls[0].args).toEqual(['capture-jd.mjs', '--url', 'https://t.me/a/1', '--text-file', '-', '--json', '--company', 'X']);
    expect(exec.calls[0].args).not.toContain('--commit');
    expect(exec.calls[0].args).not.toContain('--push');
    expect(exec.calls[0].opts).toMatchObject({ cwd: '/co', input: 'JD' });
  });

  it('includes --role when set', async () => {
    const exec = fakeExec({ code: 0, stdout: '{"ok":true,"duplicate":false,"capture":"p"}' });
    await captureToCareerOps({ ...base, company: '', role: 'Dev', exec });
    expect(exec.calls[0].args.slice(-2)).toEqual(['--role', 'Dev']);
    expect(exec.calls[0].args).not.toContain('--company');
  });

  it('treats duplicate as success', async () => {
    const exec = fakeExec({ code: 0, stdout: '{"ok":true,"duplicate":true,"capture":null}' });
    expect(await captureToCareerOps({ ...base, exec })).toMatchObject({ ok: true, duplicate: true, capture: null });
  });

  it('non-zero exit gives ok:false with stderr', async () => {
    const exec = fakeExec({ code: 2, stderr: 'capture-jd: boom\n' });
    expect(await captureToCareerOps({ ...base, exec })).toEqual({ ok: false, duplicate: false, capture: null, error: 'capture-jd: boom' });
  });

  it('non-zero exit with empty stderr reports exit code', async () => {
    const r = await captureToCareerOps({ ...base, exec: fakeExec({ code: 1 }) });
    expect(r).toMatchObject({ ok: false, error: 'exit 1' });
  });

  it('invalid JSON on exit 0 is a failure', async () => {
    const r = await captureToCareerOps({ ...base, exec: fakeExec({ code: 0, stdout: 'nope' }) });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });

  it('JSON with ok !== true is a failure', async () => {
    const r = await captureToCareerOps({ ...base, exec: fakeExec({ code: 0, stdout: '{"ok":false}' }) });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });
});

describe('defaultExec', () => {
  it('passes stdin and does not use a shell', async () => {
    const r = await defaultExec(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { cwd: process.cwd(), input: 'a;$(b)' });
    expect(r).toEqual({ code: 0, stdout: 'a;$(b)', stderr: '' });
  });
  it('resolves non-zero code on failure exit', async () => {
    const r = await defaultExec(process.execPath, ['-e', 'console.error("x");process.exit(3)'], { cwd: process.cwd() });
    expect(r.code).toBe(3);
    expect(r.stderr).toContain('x');
  });
  it('resolves (does not reject) on spawn error', async () => {
    const r = await defaultExec('/nonexistent-bin-xyz', [], { cwd: process.cwd() });
    expect(r.code).not.toBe(0);
    expect(r.stderr).toBeTruthy();
  });
});

describe('withLinks', () => {
  it('appends a deduplicated links block', () => {
    expect(withLinks('Job', [
      { kind: 'button', label: 'Відгукнутися', url: 'https://b.com/apply', offset: null },
      { kind: 'link', label: 'here', url: 'https://b.com/apply', offset: 3 },
      { kind: 'link', label: '', url: 'https://a.com', offset: 5 },
    ])).toBe('Job\n\nLinks from the Telegram post:\n- button "Відгукнутися": https://b.com/apply\n- link: https://a.com');
  });
  it('leaves text alone without links', () => {
    expect(withLinks('Job', [])).toBe('Job');
  });
  it('flattens a label that spans several lines', () => {
    expect(withLinks('Job', [
      { kind: 'link', label: '✨ React Dev\r\nКомпанія:  Acme', url: 'https://a.com', offset: 0 },
      { kind: 'link', label: ' \n ', url: 'https://b.com', offset: 20 },
    ])).toBe('Job\n\nLinks from the Telegram post:\n- link "✨ React Dev Компанія: Acme": https://a.com\n- link: https://b.com');
  });
});
