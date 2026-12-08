import type { Db } from '../db.js';
import type { captureToCareerOps } from '../careerops/capture.js';
import { isOwner, parseCallback, postLink, truncate } from './messages.js';

export interface CallbackDeps {
  db: Db;
  ownerId: number;
  careerOpsDir: string;
  capture: typeof captureToCareerOps;
}

export interface CallbackResult {
  answer: string;
  appendLine?: string;
}

const MAX_ANSWER_LENGTH = 200;
const FAIL_PREFIX = 'Не вдалося додати в career-ops';
const ALREADY_QUEUED = 'Вже в черзі';

/** Post ids whose capture is running right now; guards against double presses. */
const inFlight = new Set<number>();

function failureAnswer(error: string | undefined): string {
  const detail = (error ?? '').replace(/\s+/g, ' ').trim();
  if (!detail) return FAIL_PREFIX;
  const room = MAX_ANSWER_LENGTH - Array.from(FAIL_PREFIX).length - 2;
  return `${FAIL_PREFIX}: ${truncate(detail, room)}`;
}

export async function handleCallback(
  data: string,
  fromId: number | undefined,
  deps: CallbackDeps,
): Promise<CallbackResult> {
  if (!isOwner(fromId, deps.ownerId)) return { answer: 'Немає доступу' };

  const parsed = parseCallback(data);
  if (!parsed) return { answer: 'Невідома дія' };

  const post = deps.db.getPost(parsed.postId);
  if (!post) return { answer: 'Пост не знайдено' };

  if (parsed.action === 'skip') {
    if (post.status === 'queued' || inFlight.has(post.id)) return { answer: ALREADY_QUEUED };
    if (post.status === 'skipped') return { answer: 'Вже пропущено' };
    deps.db.setStatus(post.id, 'skipped');
    return { answer: 'Пропущено', appendLine: '⏭ Пропущено' };
  }

  if (post.status === 'queued' || inFlight.has(post.id)) return { answer: ALREADY_QUEUED };

  inFlight.add(post.id);
  try {
    let result;
    try {
      result = await deps.capture({
        careerOpsDir: deps.careerOpsDir,
        url: postLink(post),
        text: post.text,
        company: post.verdict?.company ?? '',
        role: post.verdict?.title ?? '',
      });
    } catch (err) {
      result = { ok: false, duplicate: false, capture: null, error: err instanceof Error ? err.message : String(err) };
    }
    if (!result.ok) return { answer: failureAnswer(result.error) };
    deps.db.setStatus(post.id, 'queued');
    return {
      answer: 'Додано в чергу',
      appendLine: '📥 У черзі career-ops — запусти /career-ops pipeline у Remote Control',
    };
  } finally {
    inFlight.delete(post.id);
  }
}
