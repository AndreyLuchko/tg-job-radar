import { describe, expect, test } from 'vitest';
import { splitDigest } from '../../src/radar/split.js';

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
