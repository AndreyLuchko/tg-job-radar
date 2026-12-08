import { createHash } from 'node:crypto';

export function normalizeForFingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+|www\.\S+/g, ' ')
    .replace(/@\w+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function fingerprint(text: string): string {
  return createHash('sha256').update(normalizeForFingerprint(text)).digest('hex');
}
