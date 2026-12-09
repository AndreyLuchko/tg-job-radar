import { describe, expect, it } from 'vitest';
import { escapeHtml, formatVacancy, isOwner, postLink } from '../../src/bot/messages.js';
import { storedPost, verdict } from '../helpers/fakes.js';

describe('escapeHtml', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml('<b>&')).toBe('&lt;b&gt;&amp;');
  });
});

describe('postLink', () => {
  it('uses username when present', () => {
    expect(postLink({ channelId: '1', channelUsername: 'it_jobs', messageId: 9 })).toBe('https://t.me/it_jobs/9');
  });
  it('uses /c/ form without username', () => {
    expect(postLink({ channelId: '123', channelUsername: null, messageId: 9 })).toBe('https://t.me/c/123/9');
  });
});

describe('formatVacancy', () => {
  it('uses green for score >= 4 and escapes values', () => {
    const txt = formatVacancy(storedPost({ verdict: verdict({ score: 4, title: '<script>', company: 'X' }) }));
    expect(txt.startsWith('🟢')).toBe(true);
    expect(txt).toContain('&lt;script&gt;');
  });
  it('uses yellow for lower scores and has four lines', () => {
    const lines = formatVacancy(storedPost()).split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe('🟡 Frontend Developer — Acme');
    expect(lines[1]).toBe('Канал: Jobs Channel · оцінка 3/5');
    expect(lines[2]).toBe('Чому: Matches the stack');
    expect(lines[3]).toBe('https://t.me/jobs_channel/1');
  });
  it('drops the dash when the company is unknown', () => {
    const first = (c: string) => formatVacancy(storedPost({ verdict: verdict({ company: c }) })).split('\n')[0];
    expect(first('')).toBe('🟡 Frontend Developer');
    expect(first('   ')).toBe('🟡 Frontend Developer');
  });
  it('shows only the company when the title is unknown, and a placeholder when both are', () => {
    const first = (t: string, c: string) =>
      formatVacancy(storedPost({ verdict: verdict({ title: t, company: c }) })).split('\n')[0];
    expect(first('', 'Acme')).toBe('🟡 Acme');
    expect(first('', '')).toBe('🟡 Вакансія');
  });
  it('does not throw on null verdict', () => {
    const txt = formatVacancy(storedPost({ verdict: null }));
    expect(txt.startsWith('🟡')).toBe(true);
    expect(txt).toContain('оцінка 0/5');
  });
  it('truncates long reason, keeps link', () => {
    const txt = formatVacancy(storedPost({ verdict: verdict({ reason: 'a'.repeat(10000) }) }));
    expect(txt.length).toBeLessThanOrEqual(4000);
    expect(txt.endsWith('https://t.me/jobs_channel/1')).toBe(true);
  });
  it('never cuts an entity in half', () => {
    const txt = formatVacancy(storedPost({ verdict: verdict({ reason: '<'.repeat(10000) }) }));
    expect(txt.length).toBeLessThanOrEqual(4000);
    expect(txt.replace(/&lt;/g, '')).not.toMatch(/&(?!amp;)/);
  });
});

describe('formatVacancy escaping and limits', () => {
  it('escapes company, channelTitle, reason and link', () => {
    const txt = formatVacancy(
      storedPost({
        channelTitle: 'C<h>',
        channelUsername: 'a&b',
        verdict: verdict({ company: 'X<i>', reason: 'r&<b>' }),
      }),
    );
    expect(txt).toContain('X&lt;i&gt;');
    expect(txt).toContain('C&lt;h&gt;');
    expect(txt).toContain('r&amp;&lt;b&gt;');
    expect(txt.endsWith('https://t.me/a&amp;b/1')).toBe(true);
  });
  it('stays within 4000 with huge title, company and channel', () => {
    for (const ch of ['a', '<', '&']) {
      const big = ch.repeat(10000);
      const txt = formatVacancy(
        storedPost({ channelTitle: big, verdict: verdict({ title: big, company: big, reason: big }) }),
      );
      expect(txt.length).toBeLessThanOrEqual(4000);
      expect(txt.endsWith('https://t.me/jobs_channel/1')).toBe(true);
      expect(txt.replace(/&(lt|gt|amp);/g, '')).not.toContain('&');
    }
  });
});

describe('isOwner', () => {
  it('matches only the owner id', () => {
    expect(isOwner(7, 7)).toBe(true);
    expect(isOwner(8, 7)).toBe(false);
    expect(isOwner(undefined, 7)).toBe(false);
  });
});

import { parseCallback, vacancyKeyboard } from '../../src/bot/messages.js';

describe('parseCallback', () => {
  it('parses eval and skip', () => {
    expect(parseCallback('eval:12')).toEqual({ action: 'eval', postId: 12 });
    expect(parseCallback('skip:3')).toEqual({ action: 'skip', postId: 3 });
  });
  it('rejects bad data', () => {
    expect(parseCallback('eval:abc')).toBeNull();
    expect(parseCallback('rm:1')).toBeNull();
    expect(parseCallback('eval:0')).toBeNull();
    expect(parseCallback('eval:-1')).toBeNull();
    expect(parseCallback('eval:1 ')).toBeNull();
    expect(parseCallback('eval:99999999999999999999')).toBeNull();
  });
});

describe('vacancyKeyboard', () => {
  it('has one row with eval and skip buttons', () => {
    const rows = vacancyKeyboard(5).inline_keyboard;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual([
      { text: 'Оцінити', callback_data: 'eval:5' },
      { text: 'Пропустити', callback_data: 'skip:5' },
    ]);
  });
});
