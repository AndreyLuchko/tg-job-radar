import { describe, expect, test } from 'vitest';
import { extractCandidates } from '../../src/discovery/candidates.js';
import { makePost } from '../helpers/fakes.js';

const known = new Set(['@it_jobs', 'id:1']);
const keys = (text: string) => extractCandidates(makePost({ text }), known).map((c) => c.key);

describe('extractCandidates', () => {
  test('forward gives id key', () => {
    expect(extractCandidates(makePost({ forwardedFromChannelId: '777', text: '' }), known)).toEqual([
      expect.objectContaining({ key: 'id:777', source: 'forward', username: null, channelId: '777' }),
    ]);
  });

  test('mention and link, lowercased, in order', () => {
    expect(
      extractCandidates(makePost({ text: 'Більше вакансій: @Frontend_Jobs та https://t.me/remote_dev/12' }), known).map(
        (c) => c.key,
      ),
    ).toEqual(['@frontend_jobs', '@remote_dev']);
  });

  test('known, bots, private and invite links are skipped', () => {
    expect(extractCandidates(makePost({ text: '@it_jobs @hr_helper_bot t.me/c/123/4 t.me/+AbC' }), known)).toEqual([]);
  });

  test('emails are not mentions', () => {
    expect(keys('write to john@example.com or a.b@@foo_bar')).toEqual([]);
  });

  test('t.me/s/name maps to name', () => {
    expect(extractCandidates(makePost({ text: 'see t.me/s/Some_Chan' }), known)).toEqual([
      expect.objectContaining({ key: '@some_chan', username: 'some_chan', source: 'link' }),
    ]);
  });

  test('case-insensitive dedupe, first occurrence wins', () => {
    const r = extractCandidates(makePost({ text: '@Foo_bar and t.me/foo_bar' }), known);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ key: '@foo_bar', source: 'mention' });
  });

  test('known forward is skipped', () => {
    expect(extractCandidates(makePost({ forwardedFromChannelId: '1', text: '' }), known)).toEqual([]);
  });

  test('forward comes first, then text order', () => {
    expect(
      extractCandidates(makePost({ forwardedFromChannelId: '5', text: 't.me/aaaa_x then @bbbb_y' }), known).map(
        (c) => c.key,
      ),
    ).toEqual(['id:5', '@aaaa_x', '@bbbb_y']);
  });

  test('reserved link segments and joinchat are skipped; variants accepted', () => {
    expect(keys('t.me/addstickers/x t.me/share/url t.me/joinchat/AAA t.me/proxy t.me/boost/foo')).toEqual([]);
    expect(keys('http://www.telegram.me/abcd_ef https://t.me/Xyz12')).toEqual(['@abcd_ef', '@xyz12']);
  });

  test('too short names are ignored', () => {
    expect(keys('@abc')).toEqual([]);
  });

  test('link followed by punctuation or markup is still found', () => {
    expect(keys('see t.me/jobs_ua.')).toEqual(['@jobs_ua']);
    expect(keys('(t.me/jobs_ua)')).toEqual(['@jobs_ua']);
    expect(keys('[x](https://t.me/jobs_ua)')).toEqual(['@jobs_ua']);
    expect(keys('https://t.me/jobs_ua, ok')).toEqual(['@jobs_ua']);
  });

  test('@name inside a URL path is not a mention', () => {
    expect(keys('https://medium.com/@someuser/post')).toEqual([]);
  });
});
