import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FakeNotifier } from './helpers/fakes.js';
import { announceStart, createShutdown, START_NOTICE_KEY, START_TEXT, STOP_TEXT } from '../src/lifecycle.js';
import type { Notifier } from '../src/bot/bot.js';

const noop = (): void => {};

function memStore(initial?: string) {
  const m = new Map<string, string>();
  if (initial) m.set(START_NOTICE_KEY, initial);
  const setMeta = vi.fn((k: string, v: string) => void m.set(k, v));
  return { m, setMeta, getMeta: (k: string) => m.get(k) ?? null };
}

describe('announceStart', () => {
  const now = new Date('2026-12-09T12:00:00Z');

  test('sends the start message and records the time', async () => {
    const n = new FakeNotifier();
    const s = memStore();
    await announceStart(n, noop, s, now);
    expect(n.texts).toEqual([START_TEXT]);
    expect(START_TEXT).toBe('🟢 Радар запущено');
    expect(s.m.get(START_NOTICE_KEY)).toBe(now.toISOString());
  });

  test('skips within 10 minutes of the last notice', async () => {
    const n = new FakeNotifier();
    const s = memStore(new Date(now.getTime() - 9 * 60_000).toISOString());
    await announceStart(n, noop, s, now);
    expect(n.texts).toEqual([]);
    expect(s.setMeta).not.toHaveBeenCalled();
  });

  test('sends again after the window', async () => {
    const n = new FakeNotifier();
    const s = memStore(new Date(now.getTime() - 11 * 60_000).toISOString());
    await announceStart(n, noop, s, now);
    expect(n.texts).toEqual([START_TEXT]);
    expect(s.m.get(START_NOTICE_KEY)).toBe(now.toISOString());
  });

  test('swallows and logs send errors, and does not update meta', async () => {
    const n = new FakeNotifier();
    n.sendText = async () => {
      throw new Error('offline');
    };
    const s = memStore();
    const logs: string[] = [];
    await expect(announceStart(n, (m) => logs.push(m), s, now)).resolves.toBeUndefined();
    expect(logs.join('\n')).toContain('offline');
    expect(s.setMeta).not.toHaveBeenCalled();
  });
});

describe('createShutdown', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(notifier: Notifier) {
    const calls: string[] = [];
    const stop = vi.fn(async () => {
      calls.push('stop');
    });
    const exit = vi.fn((code: number) => {
      calls.push(`exit:${code}`);
    });
    const shutdown = createShutdown({ notifier, stop, log: noop, exit, timeoutMs: 3000 });
    return { calls, stop, exit, shutdown };
  }

  test('sends stop message, then stops and exits with 0', async () => {
    const n = new FakeNotifier();
    const { calls, shutdown } = setup(n);
    await shutdown();
    expect(n.texts).toEqual([STOP_TEXT]);
    expect(STOP_TEXT).toBe('🔴 Радар зупинено');
    expect(calls).toEqual(['stop', 'exit:0']);
  });

  test('second call does nothing', async () => {
    const n = new FakeNotifier();
    const { stop, exit, shutdown } = setup(n);
    await Promise.all([shutdown(), shutdown()]);
    await shutdown();
    expect(n.texts).toHaveLength(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  test('a notifier that never resolves still leads to stop and exit after the timeout', async () => {
    const n = new FakeNotifier();
    n.sendText = () => new Promise<void>(() => {});
    const { stop, exit, shutdown } = setup(n);
    const p = shutdown();
    await vi.advanceTimersByTimeAsync(2999);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  test('a rejecting notifier still leads to stop and exit', async () => {
    const n = new FakeNotifier();
    n.sendText = async () => {
      throw new Error('offline');
    };
    const { stop, exit, shutdown } = setup(n);
    await shutdown();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  test('a failing stop still exits', async () => {
    const n = new FakeNotifier();
    const exit = vi.fn();
    const shutdown = createShutdown({
      notifier: n,
      stop: async () => {
        throw new Error('disconnect failed');
      },
      log: noop,
      exit,
      timeoutMs: 3000,
    });
    await shutdown();
    expect(exit).toHaveBeenCalledWith(0);
  });

  test('exits even when stop() hangs', async () => {
    const n = new FakeNotifier();
    const exit = vi.fn();
    const shutdown = createShutdown({
      notifier: n,
      stop: () => new Promise<void>(() => {}),
      log: noop,
      exit,
      timeoutMs: 3000,
      stopTimeoutMs: 10_000,
    });
    const p = shutdown();
    await vi.advanceTimersByTimeAsync(9999);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(exit).toHaveBeenCalledWith(0);
  });

  test('onBegin runs first, and the stop notice is sent before stop()', async () => {
    const order: string[] = [];
    const n = new FakeNotifier();
    n.sendText = async () => {
      order.push('notice');
    };
    const shutdown = createShutdown({
      notifier: n,
      onBegin: () => order.push('begin'),
      stop: async () => {
        order.push('stop');
      },
      log: noop,
      exit: () => order.push('exit'),
      timeoutMs: 3000,
    });
    await shutdown();
    expect(order).toEqual(['begin', 'notice', 'stop', 'exit']);
  });
});
