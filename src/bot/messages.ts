import { InlineKeyboard } from 'grammy';
import type { StoredPost } from '../types.js';

export const MAX_MESSAGE_LENGTH = 4000;
const MAX_FIELD_LENGTH = 200;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function postLink(p: { channelId: string; channelUsername: string | null; messageId: number }): string {
  return p.channelUsername
    ? `https://t.me/${p.channelUsername}/${p.messageId}`
    : `https://t.me/c/${p.channelId}/${p.messageId}`;
}

/** Truncate plain text to at most `max` characters (by code point), adding an ellipsis when cut. */
export function truncate(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, Math.max(0, max - 1)).join('') + '…';
}

/** Escape `raw`, truncating before escaping so an HTML entity is never cut in half. */
function escapeWithin(raw: string, maxEscaped: number): string {
  const full = escapeHtml(raw);
  if (full.length <= maxEscaped) return full;
  if (maxEscaped < 1) return '';
  let out = '';
  for (const ch of Array.from(raw)) {
    const piece = escapeHtml(ch);
    if (out.length + piece.length > maxEscaped - 1) break;
    out += piece;
  }
  return out + '…';
}

export function formatVacancy(post: StoredPost): string {
  const v = post.verdict;
  const score = v?.score ?? 0;
  const icon = score >= 4 ? '🟢' : '🟡';
  const title = escapeWithin((v?.title ?? '').trim(), MAX_FIELD_LENGTH);
  const company = escapeWithin((v?.company ?? '').trim(), MAX_FIELD_LENGTH);
  const channel = escapeWithin(post.channelTitle, MAX_FIELD_LENGTH);
  const link = escapeHtml(postLink(post));
  // The classifier returns "" for an unknown title or company: show only what is known.
  const name = [title, company].filter((s) => s !== '').join(' — ') || 'Вакансія';

  const head = `${icon} ${name}\nКанал: ${channel} · оцінка ${score}/5\nЧому: `;
  const tail = `\n${link}`;
  const budget = MAX_MESSAGE_LENGTH - head.length - tail.length;
  return head + escapeWithin(v?.reason ?? '', Math.max(0, budget)) + tail;
}

export function isOwner(fromId: number | undefined, ownerId: number): boolean {
  return fromId !== undefined && fromId === ownerId;
}

export function vacancyKeyboard(postId: number): InlineKeyboard {
  return new InlineKeyboard().text('Оцінити', `eval:${postId}`).text('Пропустити', `skip:${postId}`);
}

export function parseCallback(data: string): { action: 'eval' | 'skip'; postId: number } | null {
  const m = /^(eval|skip):(\d+)$/.exec(data);
  if (!m) return null;
  const postId = Number(m[2]);
  if (!Number.isSafeInteger(postId) || postId <= 0) return null;
  return { action: m[1] as 'eval' | 'skip', postId };
}
