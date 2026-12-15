import { describe, expect, test } from 'vitest';
import { linksForItem, splitDigest, splitDigestItems } from '../../src/radar/split.js';

// Shape of a real digest post from a junior-jobs channel (2026-12-09).
const DIGEST = [
  '⚡️ Актуальні вакансії',
  '',
  '✨ Junior SEO Specialist',
  'Компанія: VRS Entertainment | Повністю віддалено | без досвіду | Fulltime',
  '🔗 Відгукнутися',
  '',
  '✨ Junior AI Developer',
  'Компанія: NEXT VISION TECH | Повністю віддалено | Українська — Native | $600 – $1000 | без досвіду | Fulltime',
  '🔗 Відгукнутися',
  '',
  '🦆 IT Бро - IT вакансії | Підписатися',
].join('\n');

describe('splitDigest', () => {
  test('a single vacancy post is returned unchanged', () => {
    const text = 'Frontend Developer (React)\nКомпанія: Acme\nRemote, $2000';
    expect(splitDigest(text)).toEqual([text]);
  });

  test('a post with no company lines is returned unchanged', () => {
    const text = 'Шукаємо React розробника\n\nУмови: remote\n\nПишіть @hr';
    expect(splitDigest(text)).toEqual([text]);
  });

  test('a digest is split into one item per vacancy, without header and footer', () => {
    expect(splitDigest(DIGEST)).toEqual([
      '✨ Junior SEO Specialist\nКомпанія: VRS Entertainment | Повністю віддалено | без досвіду | Fulltime\n🔗 Відгукнутися',
      '✨ Junior AI Developer\nКомпанія: NEXT VISION TECH | Повністю віддалено | Українська — Native | $600 – $1000 | без досвіду | Fulltime\n🔗 Відгукнутися',
    ]);
  });

  test('items without blank lines between them are still split', () => {
    const text = [
      'Вакансії дня:',
      '🔹 React Developer',
      'Компания: Foo | Remote',
      '🔹 Python Developer',
      'Компания: Bar | Office',
    ].join('\n');
    expect(splitDigest(text)).toEqual(['🔹 React Developer\nКомпания: Foo | Remote', '🔹 Python Developer\nКомпания: Bar | Office']);
  });

  test('company marker works in English and Romanian, any case', () => {
    const text = ['Jobs', '', 'Frontend Dev', 'company: A', '', 'Dezvoltator web', 'Companie: B'].join('\n');
    expect(splitDigest(text)).toEqual(['Frontend Dev\ncompany: A', 'Dezvoltator web\nCompanie: B']);
  });

  test('a company line with no title above it keeps the company line as the item start', () => {
    const text = ['Компанія: A | remote', 'React', '', 'Компанія: B | remote', 'Vue'].join('\n');
    expect(splitDigest(text)).toEqual(['Компанія: A | remote\nReact', 'Компанія: B | remote\nVue']);
  });
});

describe('splitDigestItems', () => {
  test('items carry their range in the original text', () => {
    const items = splitDigestItems(DIGEST);
    expect(items.map((i) => DIGEST.slice(i.start, i.end).trim())).toEqual(items.map((i) => i.text));
  });

  test('ranges stay correct with CRLF line endings', () => {
    const crlf = DIGEST.replace(/\n/g, '\r\n');
    const items = splitDigestItems(crlf);
    expect(items.map((i) => crlf.slice(i.start, i.end).replace(/\r/g, '').trim())).toEqual(items.map((i) => i.text));
  });

  test('a non-digest post is one item covering the whole text', () => {
    const text = 'Frontend Developer\nКомпанія: Acme';
    expect(splitDigestItems(text)).toEqual([{ text, start: 0, end: text.length }]);
  });

  test('text links go to their item, buttons to every item', () => {
    const items = splitDigestItems(DIGEST);
    const second = DIGEST.lastIndexOf('🔗 Відгукнутися');
    const link = { kind: 'link' as const, label: '🔗 Відгукнутися', url: 'https://j/2', offset: second };
    const btn = { kind: 'button' as const, label: 'Channel', url: 'https://c', offset: null };
    expect(linksForItem([link, btn], items[0]!, true)).toEqual([btn]);
    expect(linksForItem([link, btn], items[1]!, true)).toEqual([link, btn]);
  });

  test('a non-digest post keeps all its links', () => {
    const link = { kind: 'link' as const, label: 'x', url: 'https://j', offset: 999 };
    expect(linksForItem([link], { text: 't', start: 0, end: 1 }, false)).toEqual([link]);
  });
});
