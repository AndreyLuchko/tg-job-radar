import Anthropic from '@anthropic-ai/sdk';
import { join, resolve } from 'node:path';
import { loadConfig, loadEnvFile, projectRoot } from './config.js';
import { openDb } from './db.js';
import { createBot } from './bot/bot.js';
import { handleCallback } from './bot/callbacks.js';
import { captureToCareerOps } from './careerops/capture.js';
import { createGramSource, createTelegramClient } from './telegram/userbot.js';
import { createHaikuClassifier } from './radar/classify.js';
import { loadCareerOpsTitleFilter } from './radar/prefilter.js';
import { runRadarCycle } from './radar/cycle.js';
import { isDiscoveryDue, runDiscovery } from './discovery/score.js';
import { announceStart, createShutdown } from './lifecycle.js';
import { errorKey, shouldReportError } from './errors.js';

const ERROR_REPORT_WINDOW_MS = 6 * 60 * 60 * 1000;

const log = (m: string): void => console.log(`[${new Date().toISOString()}] ${m}`);

async function main(): Promise<void> {
  const once = process.argv.includes('--once');
  loadEnvFile();
  const root = projectRoot();
  const config = loadConfig(process.env, join(root, 'config.yml'));
  const db = openDb(resolve(root, config.dbPath));
  const client = await createTelegramClient(config);
  const source = createGramSource(client);
  const classifier = createHaikuClassifier({
    client: new Anthropic(),
    model: config.anthropicModel,
    profile: config.classifier.profile,
  });
  const { bot, notifier } = createBot(config.telegram.botToken, config.telegram.ownerId, (data, fromId) =>
    handleCallback(data, fromId, {
      db,
      ownerId: config.telegram.ownerId,
      careerOpsDir: config.careerOpsDir,
      capture: captureToCareerOps,
    }),
  );

  const lastReported = new Map<string, number>();
  let running = false;
  let stopping = false;
  let inFlight: Promise<unknown> | null = null;

  async function reportError(msg: string): Promise<void> {
    if (shouldReportError(errorKey(msg), new Date(), lastReported, ERROR_REPORT_WINDOW_MS)) {
      await notifier.sendText(`Помилка радара: ${msg}`).catch((e) => log(`could not report error: ${String(e)}`));
    }
  }

  function cycle(): Promise<ReturnType<typeof runRadarCycle> | null> {
    if (stopping) return Promise.resolve(null);
    const p = runCycle();
    inFlight = p;
    void p.finally(() => {
      if (inFlight === p) inFlight = null;
    });
    return p;
  }

  async function runCycle(): Promise<ReturnType<typeof runRadarCycle> | null> {
    if (running) {
      log('previous cycle still running, skipping');
      return null;
    }
    running = true;
    try {
      // Reloaded every cycle so portals.yml edits apply without a restart.
      const titleMatches = await loadCareerOpsTitleFilter(config.careerOpsDir, config.radar.extraKeywords);
      const stats = await runRadarCycle({ source, db, classifier, notifier, titleMatches, config, log });
      log(`cycle done: ${JSON.stringify(stats)}`);
      if (stats.errors > 0 && stats.firstError) await reportError(stats.firstError);
      const deps = { source, db, classifier, notifier, titleMatches, config, log };
      try {
        if (isDiscoveryDue(new Date(), db.getMeta('discovery:lastRun'), config.discovery)) {
          const found = await runDiscovery(deps);
          log(`discovery done: ${found.length} channel(s) reported`);
        }
      } catch (err) {
        log(`discovery failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return stats;
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      log(`cycle failed: ${msg}`);
      await reportError(msg);
      return null;
    } finally {
      running = false;
    }
  }

  if (once) {
    const stats = await cycle();
    console.log(stats ? JSON.stringify(stats, null, 2) : 'Cycle failed, see log above.');
    await client.disconnect();
    db.close();
    process.exit(stats ? 0 : 1);
  }

  bot.start({ onStart: () => log('bot started') }).catch((err) => log(`bot stopped: ${String(err)}`));
  let timer: NodeJS.Timeout | undefined;
  const shutdown = createShutdown({
    notifier,
    log,
    exit: (code) => process.exit(code),
    timeoutMs: 3000,
    onBegin: () => {
      stopping = true;
      if (timer) clearInterval(timer);
    },
    stop: async () => {
      if (timer) clearInterval(timer);
      if (inFlight) {
        let waitTimer: NodeJS.Timeout | undefined;
        const limit = new Promise<void>((r) => {
          waitTimer = setTimeout(() => {
            log('in-flight cycle did not finish in time');
            r();
          }, 8000);
        });
        await Promise.race([inFlight.then(() => undefined, () => undefined), limit]);
        clearTimeout(waitTimer);
      }
      await bot.stop().catch((e) => log(`bot.stop failed: ${String(e)}`));
      await client.disconnect().catch((e) => log(`client.disconnect failed: ${String(e)}`));
      db.close();
    },
  });
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());

  timer = setInterval(() => void cycle(), config.radar.intervalMinutes * 60_000);
  await announceStart(notifier, log, db, new Date());
  await cycle();
}

main().catch((err) => {
  console.error(`Fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
