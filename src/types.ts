export interface ChannelRef {
  id: string;
  username: string | null;
  title: string;
}

export interface PostLink {
  kind: 'button' | 'link';
  label: string;
  url: string;
  /** UTF-16 start of a text link in the post text; null for buttons. */
  offset: number | null;
}

export interface RawPost {
  channelId: string;
  channelUsername: string | null;
  channelTitle: string;
  messageId: number;
  date: Date;
  text: string;
  forwardedFromChannelId: string | null;
  links: PostLink[];
}

export interface Verdict {
  relevant: boolean;
  score: number;
  title: string;
  company: string;
  reason: string;
}

export type PostStatus = 'pending' | 'relevant' | 'irrelevant' | 'queued' | 'skipped';

export interface StoredPost extends RawPost {
  id: number;
  fingerprint: string;
  status: PostStatus;
  verdict: Verdict | null;
  notifiedAt: string | null;
}
