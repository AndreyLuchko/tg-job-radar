# tg-job-radar

A personal Telegram job radar. It reads every channel in one Telegram folder, lets Claude Haiku pick the vacancies that fit my profile, and sends them to me through a bot with **Evaluate / Skip** buttons. Evaluate queues the post into [career-ops](https://github.com/career-ops-hq/career-ops) for a full evaluation.

![Vacancy notification with Evaluate / Skip buttons](docs/images/notification.png)

## Why

Ukrainian and Moldovan IT vacancies are spread across dozens of Telegram channels. Reading them by hand took time, and good posts got lost between reposts and spam. The radar reads the channels for me every 30 minutes and shows only the posts worth a look.

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.png">
    <img src="docs/images/how-it-works-light.png" width="372" alt="Flow: Telegram folder channels → split digests → keyword pre-filter → fingerprint dedup → Claude Haiku → owner-only bot ⇄ career-ops queue; a weekly channel discovery digest also goes to the bot">
  </picture>
</p>

<sub>Diagram source: [docs/images/how-it-works.mmd](docs/images/how-it-works.mmd)</sub>

1. **Read.** A read-only GramJS userbot lists the channels in the folder and fetches new posts since the last run (up to 200 per channel).
2. **Split digests.** Some channels post 5–10 vacancies in one message. A post with two or more «Компанія: / Company: …» lines is split into one item per vacancy, and every later step runs on each item.
3. **Pre-filter.** A keyword filter drops posts that are clearly not for me. It reuses career-ops' title filter and adds Ukrainian, Russian and Romanian keywords.
4. **Dedup.** A normalized text fingerprint skips the same vacancy reposted in several channels.
5. **Classify.** Claude Haiku reads each remaining post against a short profile and returns structured output, validated by a Zod schema: relevant or not, fit score 1–5, title, company and a one-line reason.
6. **Notify.** The bot sends each relevant post with a link to the original and two buttons. Only the owner's Telegram user id can press them.
7. **Queue.** Evaluate hands the post to career-ops (`capture-jd`). Links hidden in the post (URL buttons such as «Apply» and words with a link behind them) go along with the text, so career-ops can open the real application page. When career-ops writes a new evaluation report, the bot sends its score and decision.
8. **Discover.** Once a week the radar collects channels mentioned or forwarded in my channels, runs a few Telegram searches, scores each candidate by activity and by its share of relevant, duplicate and spam posts, and sends a digest.


## Key decisions

- **Cheap filters before the LLM.** Keywords and fingerprints run first, so Claude only sees posts that could matter. This keeps the API cost low.
- **Structured output, not free text.** The classifier answers through a Zod schema. A refusal or an invalid answer is stored as not relevant instead of breaking the cycle.
- **Read-only userbot, owner-only bot.** The userbot never writes to channels. The bot ignores everyone except the owner.
- **Secrets stay local.** Tokens and the Telegram session live in `.env`; `config.yml` and `*.session` are gitignored.
- **One running copy.** A second radar process is refused, so two copies never fight over the bot's updates.
- **Errors are throttled.** The bot reports a failing cycle once per 6 hours per error, not every 30 minutes.

## Tech stack

TypeScript (strict, ESM) · Node.js 24 · GramJS (Telegram client API) · grammY (Bot API) · Anthropic API (Claude Haiku) · Zod · SQLite (better-sqlite3) · Vitest · launchd (macOS)

**Tests:** 165 tests in 19 files (Vitest), with fakes for Telegram, the classifier and the bot.

Built with Claude Code (agentic workflow) from a written implementation plan: [docs/superpowers/plans/2026-12-07-tg-job-radar.md](docs/superpowers/plans/2026-12-07-tg-job-radar.md).

## Requirements

- Node 24 (`nvm use 24`)
- A Telegram account with the channels to watch in one folder (default name: «Jobs»)
- A Telegram bot created via @BotFather
- An Anthropic API key
- A [career-ops](https://github.com/career-ops-hq/career-ops) checkout (the radar reads its title filter and writes to its capture queue)

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy and fill in the config files:

   ```bash
   cp .env.example .env              # secrets
   cp config.example.yml config.yml  # your profile, folder name, career-ops path
   ```

3. Log in to Telegram (one time):

   ```bash
   npm run login
   ```

   Paste the printed session string into `.env` as `TG_SESSION`.

4. Check that the folder is found:

   ```bash
   npm run check:folder
   ```

## Usage

```bash
npm run once                          # run one cycle (for testing)
npm start                             # run the long-lived process
npm run notify -- "Your message here" # send a text to the owner bot
```

## Running on a Mac

The radar does not start at login. You start and stop it by hand; launchd keeps it running in between.

```bash
npm run radar:start    # build with Node 24, render the plist, load it into launchd
npm run radar:status   # running or not, pid, last 20 log lines
npm run radar:stop     # unload it
```

- `radar:start` finds Node 24 itself (`node` on PATH if it is v24, otherwise the newest `~/.nvm/versions/node/v24.*`) and rebuilds `dist/` every time.
- It keeps running after you close the terminal and restarts after a crash until you stop it.
- It sleeps with the Mac and catches up on wake.
- The plist stays in `dist/` and is never copied to `~/Library/LaunchAgents`, so after a reboot or logout the radar is off until you start it again.
- If a radar already runs outside launchd (`npm run once`, `tsx src/main.ts`), `radar:start` refuses. Stop that one first.
- Logs: `tail -f logs/radar.log`. The plist contains no secrets.

### Optional: a message after a scheduled scan

Any script can message you through the bot. For example, at the end of a daily career-ops scan:

```bash
PENDING=$(grep -c '^- \[ \]' data/pipeline.md)
node /path/to/tg-job-radar/dist/cli/notify.js "Scan finished. Pipeline queue: $PENDING" || true
```

## Development

```bash
npm test          # run all tests
npm run typecheck # check TypeScript
npm run build     # compile src/ → dist/
```

---

© 2026 Andrii Luchko. All rights reserved. Contact me for reuse or licensing.
