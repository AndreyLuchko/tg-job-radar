import type { Db } from '../db.js';
import { withLinks, type captureToCareerOps } from '../careerops/capture.js';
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
const FAIL_PREFIX = 'Could not add to career-ops';
const ALREADY_QUEUED = 'Already queued';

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
  if (!isOwner(fromId, deps.ownerId)) return { answer: 'Not allowed' };

  const parsed = parseCallback(data);
  if (!parsed) return { answer: 'Unknown action' };

  const post = deps.db.getPost(parsed.postId);
  if (!post) return { answer: 'Post not found' };

  if (parsed.action === 'skip') {
    if (post.status === 'queued' || inFlight.has(post.id)) return { answer: ALREADY_QUEUED };
    if (post.status === 'skipped') return { answer: 'Already skipped' };
    deps.db.setStatus(post.id, 'skipped');
    return { answer: 'Skipped', appendLine: '⏭ Skipped' };
  }

  if (post.status === 'queued' || inFlight.has(post.id)) return { answer: ALREADY_QUEUED };

  inFlight.add(post.id);
  try {
    let result;
    try {
      result = await deps.capture({
        careerOpsDir: deps.careerOpsDir,
        url: postLink(post),
        text: withLinks(post.text, post.links),
        company: post.verdict?.company ?? '',
        role: post.verdict?.title ?? '',
      });
    } catch (err) {
      result = { ok: false, duplicate: false, capture: null, error: err instanceof Error ? err.message : String(err) };
    }
    if (!result.ok) return { answer: failureAnswer(result.error) };
    deps.db.setStatus(post.id, 'queued');
    return {
      answer: 'Queued',
      appendLine: '📥 Queued in career-ops: run /career-ops pipeline in Remote Control',
    };
  } finally {
    inFlight.delete(post.id);
  }
}
