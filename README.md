# tg-job-radar

A personal Telegram job radar. It reads the channels in the «Робота» folder, sends matching vacancies to the owner with buttons, queues chosen ones into career-ops, reports new career-ops evaluation reports, and suggests new channels once a week.

## Requirements

- Node 24 (`nvm use 24`)
- An account on Telegram with channels organized in a «Робота» folder
- A Telegram bot created via @BotFather
- An Anthropic API key (for Claude Haiku classification)
- A [career-ops](https://github.com/AndriiLuchko/career-ops) checkout

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy and fill in the config files:

   ```bash
   cp .env.example .env        # fill in your secrets
   cp config.example.yml config.yml  # fill in your profile and paths
   ```

3. Log in to Telegram (one-time):

   ```bash
   npm run login
   ```

   Paste the printed session string into `.env` as `TG_SESSION`.

4. Verify the folder is detected:

   ```bash
   npm run check:folder
   ```

## Usage

Run one cycle (useful for testing):

```bash
npm run once
```

Start the long-running process:

```bash
npm start
```

Send a text message to the owner bot:

```bash
npm run notify -- "Your message here"
```

## Development

```bash
npm test          # run all tests
npm run typecheck # check TypeScript
npm run build     # compile src/ → dist/
```

## Running on a Mac

The radar does not start at login. You start and stop it by hand (launchd, the macOS service manager, keeps it running in between):

```bash
npm run radar:start    # build with Node 24, render the plist, load it into launchd
npm run radar:status   # running or not, pid, last 20 log lines
npm run radar:stop     # unload it
```

The career-ops `/radar start|stop|status` command calls these same scripts.

- `radar:start` finds Node 24 itself (`node` on PATH if it is v24, otherwise the newest `~/.nvm/versions/node/v24.*`) and rebuilds `dist/` every time.
- It keeps running after you close the terminal, and restarts after a crash until you stop it.
- It sleeps with the Mac and catches up on wake.
- The plist stays in `dist/` and is never copied to `~/Library/LaunchAgents`, so after a reboot or logout the radar is gone until you start it again.
- If a radar is already running outside launchd (for example `npm run once` or `tsx src/main.ts`), `radar:start` refuses: two copies would fight over the bot's updates. Stop that one first.
- Logs: `tail -f logs/radar.log`. The plist contains no secrets; they stay in `.env`.

### Scan summary at 09:00

To get a Telegram message after the daily career-ops scan, append this to career-ops `run-scan.sh`:

```bash
PENDING=$(grep -c '^- \[ \]' data/pipeline.md)                                   # how many postings wait in the queue
NODE24=$(ls -d "$HOME"/.nvm/versions/node/v24.*/bin/node | sort -t. -k2,2n -k3,3n | tail -1)              # newest installed Node 24
"$NODE24" "$HOME/Desktop/HOME/tg-job-radar/dist/cli/notify.js" "🔎 Скан 09:00 завершено. У черзі pipeline: $PENDING" || true   # a failure never breaks the scan
```
