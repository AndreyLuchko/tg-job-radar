import { describe, it, expect } from 'vitest';
import { Api } from 'telegram';
import bigInt from 'big-integer';
import { collectFolderPeers, folderTitleText, toRawPost } from '../../src/telegram/userbot.js';
import type { ChannelRef } from '../../src/types.js';

const ch: ChannelRef = { id: '100', username: 'jobs', title: 'Jobs' };

function fakeMsg(o: {
  id: number;
  message: string;
  date?: number;
  fwdFrom?: unknown;
  entities?: unknown[];
  replyMarkup?: unknown;
}): Api.Message {
  return {
    id: o.id,
    message: o.message,
    date: o.date ?? 1733500000,
    fwdFrom: o.fwdFrom,
    entities: o.entities,
    replyMarkup: o.replyMarkup,
  } as unknown as Api.Message;
}

describe('folderTitleText', () => {
  it('accepts a string', () => {
    expect(folderTitleText('Jobs')).toBe('Jobs');
  });
  it('accepts a { text } object', () => {
    expect(folderTitleText({ text: 'Jobs', entities: [] })).toBe('Jobs');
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
  it('collects text links with label and offset', () => {
    const m = fakeMsg({ id: 7, message: 'Apply here now', entities: [
      new Api.MessageEntityTextUrl({ offset: 6, length: 4, url: 'https://a.com/job' }),
      new Api.MessageEntityUrl({ offset: 0, length: 5 }),
    ] });
    expect(toRawPost(m, ch)?.links).toEqual([{ kind: 'link', label: 'here', url: 'https://a.com/job', offset: 6 }]);
  });
  it('collects URL buttons and ignores other buttons', () => {
    const m = fakeMsg({ id: 8, message: 'Job', replyMarkup: new Api.ReplyInlineMarkup({ rows: [
      new Api.KeyboardButtonRow({ buttons: [
        new Api.KeyboardButtonUrl({ text: 'Відгукнутися', url: 'https://b.com/apply' }),
        new Api.KeyboardButtonCallback({ text: 'Like', data: Buffer.from('x') }),
      ] }),
    ] }) });
    expect(toRawPost(m, ch)?.links).toEqual([{ kind: 'button', label: 'Відгукнутися', url: 'https://b.com/apply', offset: null }]);
  });
  it('has no links for a plain post', () => {
    expect(toRawPost(fakeMsg({ id: 9, message: 'x' }), ch)?.links).toEqual([]);
  });
});

describe('collectFolderPeers', () => {
  const chan = (id: number) => new Api.InputPeerChannel({ channelId: bigInt(id), accessHash: bigInt(0) });
  it('lists pinned peers first and removes duplicates', () => {
    const peers = collectFolderPeers({
      pinnedPeers: [chan(2)],
      includePeers: [chan(1), chan(2), new Api.InputPeerChat({ chatId: bigInt(1) })],
    });
    expect(peers).toHaveLength(3);
    expect((peers[0] as Api.InputPeerChannel).channelId.toString()).toBe('2');
    expect((peers[1] as Api.InputPeerChannel).channelId.toString()).toBe('1');
    expect(peers[2]).toBeInstanceOf(Api.InputPeerChat);
  });
  it('tolerates missing lists', () => {
    expect(collectFolderPeers({ pinnedPeers: undefined, includePeers: [chan(1)] })).toHaveLength(1);
    expect(collectFolderPeers({})).toEqual([]);
  });
});
