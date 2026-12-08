import { createInterface } from 'node:readline/promises';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { loadEnvFile } from '../config.js';

async function main(): Promise<void> {
  loadEnvFile();
  const apiId = Number(process.env.TG_API_ID);
  const apiHash = process.env.TG_API_HASH;
  if (!process.env.TG_API_ID || !Number.isInteger(apiId) || !apiHash) {
    throw new Error('TG_API_ID and TG_API_HASH must be set in .env (get them at my.telegram.org).');
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const client = new TelegramClient(new StringSession(''), apiId, apiHash, { connectionRetries: 5 });
  try {
    await client.start({
      phoneNumber: () => rl.question('Phone number (+380...): '),
      phoneCode: () => rl.question('Code from Telegram: '),
      password: () => rl.question('2FA password (if enabled): '),
      onError: (err) => console.error(err),
    });
    const session = client.session.save() as unknown as string;
    console.log('\nГотово. Скопіюй цей рядок у .env як TG_SESSION=<рядок> (нікому його не показуй):\n');
    console.log(session);
  } finally {
    rl.close();
    await client.disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
