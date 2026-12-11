import { Bot } from 'grammy';
import type { StoredPost } from '../types.js';
import { formatVacancy, isOwner, truncate, vacancyKeyboard, MAX_MESSAGE_LENGTH } from './messages.js';

export interface Notifier {
  sendText(text: string): Promise<void>;
  sendVacancy(post: StoredPost): Promise<void>;
}

/** Builds the bot and its notifier. Does NOT start polling; the caller does that. */
export type CallbackHandler = (
  data: string,
  fromId: number | undefined,
) => Promise<{ answer: string; appendLine?: string }>;

export function createBot(
  token: string,
  ownerId: number,
  onCallback?: CallbackHandler,
): { bot: Bot; notifier: Notifier } {
  const bot = new Bot(token);

  bot.command('start', async (ctx) => {
    if (!isOwner(ctx.from?.id, ownerId)) return;
    await ctx.reply('Radar is running');
  });

  bot.on('callback_query:data', async (ctx) => {
    if (!onCallback) {
      await ctx.answerCallbackQuery().catch((e) => console.error('answerCallbackQuery failed', e));
      return;
    }
    let result: { answer: string; appendLine?: string };
    try {
      result = await onCallback(ctx.callbackQuery.data, ctx.from?.id);
    } catch (e) {
      console.error('callback handler failed', e);
      result = { answer: 'Error' };
    }
    const message = ctx.callbackQuery.message;
    if (result.appendLine && message && 'text' in message && message.text !== undefined) {
      try {
        // Plain text (message.text is already decoded); no reply_markup removes the buttons.
        await ctx.editMessageText(`${message.text}\n\n${result.appendLine}`, {
          link_preview_options: { is_disabled: true },
        });
      } catch (e) {
        console.error('editMessageText failed', e);
      }
    }
    await ctx.answerCallbackQuery({ text: result.answer }).catch((e) => console.error('answerCallbackQuery failed', e));
  });

  // One bad update must not stop polling.
  bot.catch((err) => console.error('bot error', err.error));

  const notifier: Notifier = {
    async sendText(text) {
      await bot.api.sendMessage(ownerId, truncate(text, MAX_MESSAGE_LENGTH));
    },
    async sendVacancy(post) {
      await bot.api.sendMessage(ownerId, formatVacancy(post), {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: vacancyKeyboard(post.id),
      });
    },
  };

  return { bot, notifier };
}
