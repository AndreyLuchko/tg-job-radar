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

Build and deploy via launchd for automatic startup. See Task 10 in the implementation plan for the full setup instructions.
