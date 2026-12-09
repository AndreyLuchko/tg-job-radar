import type { Notifier } from './bot/bot.js';

export const START_TEXT = '🟢 Радар запущено';
export const STOP_TEXT = '🔴 Радар зупинено';

export const START_NOTICE_KEY = 'lifecycle:lastStartNotice';
export const START_NOTICE_WINDOW_MS = 10 * 60 * 1000;

export interface MetaStore {
  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;
}

/**
 * Sends the start notice at most once per window (guards against launchd crash loops).
 * The timestamp is stored only after a successful send. Never throws; failures are logged.
 */
export async function announceStart(
  notifier: Notifier,
  log: (m: string) => void,
  store: MetaStore,
  now: Date,
  windowMs: number = START_NOTICE_WINDOW_MS,
): Promise<void> {
  try {
    const last = store.getMeta(START_NOTICE_KEY);
    const lastMs = last ? Date.parse(last) : NaN;
    if (Number.isFinite(lastMs) && now.getTime() - lastMs < windowMs) {
      log('start notice skipped (sent recently)');
      return;
    }
    await notifier.sendText(START_TEXT);
    store.setMeta(START_NOTICE_KEY, now.toISOString());
  } catch (err) {
    log(`could not send start notice: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Returns an idempotent shutdown handler: sends the stop notice (bounded by timeoutMs),
 * runs `stop`, then exits with code 0. Later calls are ignored.
 */
export function createShutdown(deps: {
  notifier: Notifier;
  stop: () => Promise<void>;
  log: (m: string) => void;
  exit: (code: number) => void;
  timeoutMs: number;
  /** Called synchronously first, before the stop notice (e.g. to stop starting new cycles). */
  onBegin?: () => void;
  /** Upper bound for `stop`; exit(0) is reached even if it hangs. Default 10s. */
  stopTimeoutMs?: number;
}): () => Promise<void> {
  const { notifier, stop, log, exit, timeoutMs, onBegin, stopTimeoutMs = 10_000 } = deps;
  let started = false;
  return async () => {
    if (started) return;
    started = true;
    log('shutting down');
    try {
      onBegin?.();
    } catch (err) {
      log(`onBegin failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        log('stop notice timed out');
        resolve();
      }, timeoutMs);
    });
    const send = notifier.sendText(STOP_TEXT).catch((err) => {
      log(`could not send stop notice: ${err instanceof Error ? err.message : String(err)}`);
    });
    await Promise.race([send, timeout]);
    clearTimeout(timer);
    let stopTimer: NodeJS.Timeout | undefined;
    const stopTimeout = new Promise<void>((resolve) => {
      stopTimer = setTimeout(() => {
        log('stop timed out, exiting anyway');
        resolve();
      }, stopTimeoutMs);
    });
    const stopped = (async () => {
      try {
        await stop();
      } catch (err) {
        log(`error during shutdown: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
    await Promise.race([stopped, stopTimeout]);
    clearTimeout(stopTimer);
    exit(0);
  };
}
