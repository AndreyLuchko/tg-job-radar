import { describe, expect, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadCareerOpsTitleFilter, passesPrefilter } from '../../src/radar/prefilter.js';

const fixtureDir = fileURLToPath(new URL('../fixtures/careerops', import.meta.url));

describe('prefilter', () => {
  test('stub-based filter', async () => {
    const m = await loadCareerOpsTitleFilter(fixtureDir, { positive: ['фронтенд'], negative: ['стажування'] });
    const body = '\nДеталі вакансії, умови, зарплата.'.repeat(3);
    expect(passesPrefilter('Шукаємо React розробника' + body, m)).toBe(true);
    expect(passesPrefilter('Фронтенд-розробник' + body, m)).toBe(true);
    expect(passesPrefilter('Senior PHP developer' + body, m)).toBe(false);
    expect(passesPrefilter('React: стажування' + body, m)).toBe(false);
    expect(passesPrefilter('React', m)).toBe(false);
    expect(passesPrefilter('Бухгалтер\nрядок2\nрядок3\nМи також використовуємо React' + body, m)).toBe(false);
  });

  test('missing files throw', async () => {
    await expect(loadCareerOpsTitleFilter('/nope', { positive: [], negative: [] })).rejects.toThrow(/portals\.yml/);
  });

  test.skipIf(!process.env.CAREER_OPS_DIR)('real career-ops filter', async () => {
    const real = await loadCareerOpsTitleFilter(process.env.CAREER_OPS_DIR!, {
      positive: ['фронтенд', 'веб-разработчик', 'dezvoltator web'],
      negative: ['stagiar'],
    });
    expect(real('Frontend Developer (React)')).toBe(true);
    expect(real('Junior React Developer')).toBe(false);
    expect(real('Фронтенд-розробник')).toBe(true);
    expect(real('Веб-разработчик (Кишинёв)')).toBe(true);
    expect(real('Dezvoltator Web — Chișinău')).toBe(true);
    expect(real('Stagiar dezvoltator web')).toBe(false);
  });
});
