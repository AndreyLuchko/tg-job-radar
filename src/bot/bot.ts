import { Bot } from 'grammy';
import type { StoredPost } from '../types.js';
import { formatVacancy, isOwner, truncate, MAX_MESSAGE_LENGTH } from './messages.js';

export interface Notifier {
  sendText(text: string): Promise<void>;
  sendVacancy(post: StoredPost): Promise<void>;
}

/** Builds the bot and its notifier. Does NOT start polling; the caller does that. */
export function createBot(token: string, ownerId: number): { bot: Bot; notifier: Notifier } {
  const bot = new Bot(token);

  bot.command('start', async (ctx) => {
    if (!isOwner(ctx.from?.id, ownerId)) return;
    await ctx.reply('Радар працює');
  });

  const notifier: Notifier = {
    async sendText(text) {
      await bot.api.sendMessage(ownerId, truncate(text, MAX_MESSAGE_LENGTH));
    },
    async sendVacancy(post) {
      await bot.api.sendMessage(ownerId, formatVacancy(post), {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      });
    },
  };

  return { bot, notifier };
}
