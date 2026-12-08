import { join } from 'node:path';
import { loadConfig, loadEnvFile, projectRoot } from '../config.js';
import { createGramSource, createTelegramClient, FolderNotFoundError } from '../telegram/userbot.js';

async function main(): Promise<void> {
  loadEnvFile();
  const cfg = loadConfig(process.env, join(projectRoot(), 'config.yml'));
  const client = await createTelegramClient(cfg);
  try {
    const channels = await createGramSource(client).listFolderChannels(cfg.telegram.folderTitle);
    console.log(`Folder "${cfg.telegram.folderTitle}": ${channels.length} channel(s)`);
    for (const c of channels) {
      console.log(`${c.title}  ${c.username ? '@' + c.username : '(no username)'}  id=${c.id}`);
    }
  } catch (err) {
    if (err instanceof FolderNotFoundError) {
      console.error(err.message);
      process.exitCode = 1;
      return;
    }
    throw err;
  } finally {
    await client.disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
