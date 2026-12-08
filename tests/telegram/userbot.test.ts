import { describe, it, expect } from 'vitest';
import { Api } from 'telegram';
import bigInt from 'big-integer';
import { folderTitleText, toRawPost } from '../../src/telegram/userbot.js';
import type { ChannelRef } from '../../src/types.js';

const ch: ChannelRef = { id: '100', username: 'jobs', title: 'Jobs' };

function fakeMsg(o: { id: number; message: string; date?: number; fwdFrom?: unknown }): Api.Message {
  return { id: o.id, message: o.message, date: o.date ?? 1733500000, fwdFrom: o.fwdFrom } as unknown as Api.Message;
}

describe('folderTitleText', () => {
  it('accepts a string', () => {
    expect(folderTitleText('Робота')).toBe('Робота');
  });
  it('accepts a { text } object', () => {
    expect(folderTitleText({ text: 'Робота', entities: [] })).toBe('Робота');
  });
});

describe('toRawPost', () => {
  it('returns null for empty text', () => {
    expect(toRawPost(fakeMsg({ id: 5, message: '' }), ch)).toBeNull();
  });
  it('maps a text message', () => {
    expect(toRawPost(fakeMsg({ id: 5, message: 'React job', date: 1733500000 }), ch)).toMatchObject({
      messageId: 5,
      text: 'React job',
      channelId: ch.id,
    });
  });
  it('extracts forwarded channel id', () => {
    const m = fakeMsg({ id: 6, message: 'x', fwdFrom: { fromId: new Api.PeerChannel({ channelId: bigInt(777) }) } });
    expect(toRawPost(m, ch)?.forwardedFromChannelId).toBe('777');
  });
});
