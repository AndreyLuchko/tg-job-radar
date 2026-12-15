import { describe, expect, it, vi } from 'vitest';
import { handleCallback } from '../../src/bot/callbacks.js';
import { openDb, type Db } from '../../src/db.js';
import type { CaptureResult } from '../../src/careerops/capture.js';
import type { RawPost } from '../../src/types.js';
import { makePost, verdict } from '../helpers/fakes.js';

const OWNER = 42;
const okResult: CaptureResult = { ok: true, duplicate: false, capture: '/co/jds/x.md' };

function setup(capture?: (...a: any[]) => Promise<CaptureResult>, post: Partial<RawPost> = {}) {
  const db: Db = openDb(':memory:');
  const id = db.insertPost(makePost(post), 'fp');
  db.setVerdict(id, verdict({ company: 'Acme', title: 'Dev' }), 'relevant');
  const cap = vi.fn(capture ?? (async () => okResult));
  const deps = { db, ownerId: OWNER, careerOpsDir: '/co', capture: cap as any };
  return { db, id, cap, deps };
}

describe('handleCallback', () => {
  it('eval sends post links to career-ops', async () => {
    const { id, cap, deps } = setup(undefined, {
      links: [{ kind: 'button', label: 'Apply', url: 'https://x.com', offset: null }],
    });
    await handleCallback(`eval:${id}`, OWNER, deps);
    expect(cap).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://t.me/jobs_channel/1',
      text: 'Frontend developer wanted\n\nLinks from the Telegram post:\n- button "Apply": https://x.com',
    }));
  });

  it('non-owner press does nothing', async () => {
    const { db, id, cap, deps } = setup();
    const r = await handleCallback(`eval:${id}`, 7, deps);
    expect(r).toEqual({ answer: 'Not allowed' });
    expect(cap).not.toHaveBeenCalled();
    expect(db.getPost(id)!.status).toBe('relevant');
    expect(await handleCallback('garbage', undefined, deps)).toEqual({ answer: 'Not allowed' });
  });

  it('unparseable data', async () => {
    const { deps, cap } = setup();
    expect(await handleCallback('rm:1', OWNER, deps)).toEqual({ answer: 'Unknown action' });
    expect(cap).not.toHaveBeenCalled();
  });

  it('unknown post', async () => {
    const { deps } = setup();
    expect(await handleCallback('eval:999', OWNER, deps)).toEqual({ answer: 'Post not found' });
  });

  it('eval captures and queues', async () => {
    const { db, id, cap, deps } = setup();
    const r = await handleCallback(`eval:${id}`, OWNER, deps);
    expect(r).toEqual({ answer: 'Queued', appendLine: '📥 Queued in career-ops: run /career-ops pipeline in Remote Control' });
    expect(db.getPost(id)!.status).toBe('queued');
    expect(cap).toHaveBeenCalledWith({
      careerOpsDir: '/co',
      url: 'https://t.me/jobs_channel/1',
      text: 'Frontend developer wanted',
      company: 'Acme',
      role: 'Dev',
    });
  });

  it('double eval captures once', async () => {
    const { id, cap, deps } = setup();
    await handleCallback(`eval:${id}`, OWNER, deps);
    const r = await handleCallback(`eval:${id}`, OWNER, deps);
    expect(r).toEqual({ answer: 'Already queued' });
    expect(cap).toHaveBeenCalledTimes(1);
  });

  it('concurrent eval presses capture once', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { id, cap, deps, db } = setup(async () => {
      await gate;
      return okResult;
    });
    const p1 = handleCallback(`eval:${id}`, OWNER, deps);
    const p2 = handleCallback(`eval:${id}`, OWNER, deps);
    release();
    const [a, b] = await Promise.all([p1, p2]);
    expect(cap).toHaveBeenCalledTimes(1);
    expect([a.answer, b.answer].sort()).toEqual(['Already queued', 'Queued']);
    expect(db.getPost(id)!.status).toBe('queued');
  });

  it('capture failure keeps status and allows retry', async () => {
    let fail = true;
    const { db, id, deps, cap } = setup(async () => (fail ? { ok: false, duplicate: false, capture: null, error: 'boom' } : okResult));
    const r = await handleCallback(`eval:${id}`, OWNER, deps);
    expect(r.answer).toBe('Could not add to career-ops: boom');
    expect(r.appendLine).toBeUndefined();
    expect(db.getPost(id)!.status).toBe('relevant');
    fail = false;
    expect((await handleCallback(`eval:${id}`, OWNER, deps)).answer).toBe('Queued');
    expect(cap).toHaveBeenCalledTimes(2);
  });

  it('long error keeps answer within 200 chars', async () => {
    const { id, deps } = setup(async () => ({ ok: false, duplicate: false, capture: null, error: 'x'.repeat(500) }));
    const r = await handleCallback(`eval:${id}`, OWNER, deps);
    expect(Array.from(r.answer).length).toBeLessThanOrEqual(200);
    expect(r.answer.startsWith('Could not add to career-ops')).toBe(true);
  });

  it('thrown capture error is a failure', async () => {
    const { db, id, deps } = setup(async () => {
      throw new Error('kaboom');
    });
    const r = await handleCallback(`eval:${id}`, OWNER, deps);
    expect(r.answer).toContain('Could not add to career-ops');
    expect(db.getPost(id)!.status).toBe('relevant');
    // in-flight guard released
    const again = await handleCallback(`eval:${id}`, OWNER, deps);
    expect(again.answer).toContain('Could not add to career-ops');
  });

  it('skip sets skipped', async () => {
    const { db, id, deps } = setup();
    const r = await handleCallback(`skip:${id}`, OWNER, deps);
    expect(r).toEqual({ answer: 'Skipped', appendLine: '⏭ Skipped' });
    expect(db.getPost(id)!.status).toBe('skipped');
    expect(await handleCallback(`skip:${id}`, OWNER, deps)).toEqual({ answer: 'Already skipped' });
  });

  it('skip on queued changes nothing', async () => {
    const { db, id, deps } = setup();
    await handleCallback(`eval:${id}`, OWNER, deps);
    expect(await handleCallback(`skip:${id}`, OWNER, deps)).toEqual({ answer: 'Already queued' });
    expect(db.getPost(id)!.status).toBe('queued');
  });

  it('eval after skip is allowed', async () => {
    const { db, id, deps } = setup();
    await handleCallback(`skip:${id}`, OWNER, deps);
    expect((await handleCallback(`eval:${id}`, OWNER, deps)).answer).toBe('Queued');
    expect(db.getPost(id)!.status).toBe('queued');
  });
});
