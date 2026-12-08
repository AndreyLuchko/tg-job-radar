import { describe, expect, test } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { createHaikuClassifier } from '../../src/radar/classify.js';

function fakeClient(response: unknown) {
  const calls: any[] = [];
  const client = {
    messages: {
      parse: async (req: unknown) => {
        calls.push(req);
        if (response instanceof Error) throw response;
        return response;
      },
    },
  } as unknown as Pick<Anthropic, 'messages'>;
  return { client, calls };
}

const verdict = { relevant: true, score: 4, title: 'FE', company: 'X', reason: 'React' };
const make = (client: Pick<Anthropic, 'messages'>) =>
  createHaikuClassifier({ client, model: 'claude-haiku-5-5', profile: 'PROFILE-TEXT' });

describe('haiku classifier', () => {
  test('returns parsed verdict and wraps post in tags', async () => {
    const { client, calls } = fakeClient({ stop_reason: 'end_turn', parsed_output: verdict });
    const v = await make(client).classify('hello');
    expect(v.score).toBe(4);
    const req = calls[0];
    expect(req.model).toBe('claude-haiku-5-5');
    expect(req.max_tokens).toBe(2048);
    expect(req.messages[0].content).toContain('<post>\nhello\n</post>');
    expect(JSON.stringify(req.system)).toContain('PROFILE-TEXT');
    expect(req.output_config.effort).toBe('low');
  });

  test('score is clamped to 1..5', async () => {
    const hi = fakeClient({ stop_reason: 'end_turn', parsed_output: { ...verdict, score: 9 } });
    expect((await make(hi.client).classify('x')).score).toBe(5);
    const lo = fakeClient({ stop_reason: 'end_turn', parsed_output: { ...verdict, score: 0 } });
    expect((await make(lo.client).classify('x')).score).toBe(1);
  });

  test('refusal -> ClassifyError kind refusal', async () => {
    const { client } = fakeClient({ stop_reason: 'refusal', parsed_output: null });
    await expect(make(client).classify('x')).rejects.toMatchObject({ name: 'ClassifyError', kind: 'refusal' });
  });

  test('null parsed_output -> ClassifyError kind invalid', async () => {
    const { client } = fakeClient({ stop_reason: 'end_turn', parsed_output: null });
    await expect(make(client).classify('x')).rejects.toMatchObject({ name: 'ClassifyError', kind: 'invalid' });
  });

  test('API error propagates unchanged', async () => {
    const err = new Anthropic.APIError(500, { type: 'error' }, 'boom', new Headers());
    const { client } = fakeClient(err);
    await expect(make(client).classify('x')).rejects.toBe(err);
  });
});
