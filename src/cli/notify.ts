import { Api } from 'grammy';
import { loadBotEnv, loadEnvFile } from '../config.js';
import { MAX_MESSAGE_LENGTH, truncate } from '../bot/messages.js';

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  loadEnvFile();
  const { botToken, ownerId } = loadBotEnv(process.env);
  let text = process.argv.slice(2).join(' ').trim();
  if (!text) text = (await readStdin()).trim();
  if (!text) {
    console.error('Nothing to send: pass text as arguments or via stdin.');
    process.exit(1);
  }
  await new Api(botToken).sendMessage(ownerId, truncate(text, MAX_MESSAGE_LENGTH));
  console.log('Sent.');
}

main().catch((err) => {
  // Never print the token: report only the message, scrubbed defensively.
  const token = process.env['TG_BOT_TOKEN'];
  let msg = err instanceof Error ? err.message : String(err);
  if (token) msg = msg.split(token).join('***');
  console.error(`Failed to send: ${msg}`);
  process.exit(1);
});
