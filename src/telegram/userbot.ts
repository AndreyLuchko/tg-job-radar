import bigInt from 'big-integer';
import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import type { AppConfig } from '../config.js';
import type { ChannelRef, PostLink, RawPost } from '../types.js';

// READ-ONLY: this module must never join, leave, post, react or mark as read.

export interface TelegramSource {
  listFolderChannels(folderTitle: string): Promise<ChannelRef[]>;
  /** Returns posts with id > afterId, ascending by id. */
  fetchMessagesAfter(ch: ChannelRef, afterId: number, limit: number): Promise<RawPost[]>;
  latestMessageId(ch: ChannelRef): Promise<number | null>;
  /** Last `limit` posts of a channel by key (`@username` or `id:<id>`); null if private or unresolvable. */
  readRecent(key: string, limit: number): Promise<{ channel: ChannelRef; posts: RawPost[] } | null>;
  recommendations(ch: ChannelRef): Promise<ChannelRef[]>;
  /** Public broadcast channels matching the query. */
  searchChannels(q: string): Promise<ChannelRef[]>;
}

export class FolderNotFoundError extends Error {
  constructor(folderTitle: string, existing: string[]) {
    super(
      `Folder "${folderTitle}" not found. Existing folders: ${
        existing.length ? existing.map((t) => `"${t}"`).join(', ') : '(none)'
      }`,
    );
    this.name = 'FolderNotFoundError';
  }
}

export function folderTitleText(title: unknown): string {
  if (typeof title === 'string') return title;
  if (title && typeof title === 'object' && typeof (title as { text?: unknown }).text === 'string') {
    return (title as { text: string }).text;
  }
  return '';
}

function extractLinks(msg: Api.Message, text: string): PostLink[] {
  const links: PostLink[] = [];
  for (const e of msg.entities ?? []) {
    if (e instanceof Api.MessageEntityTextUrl) {
      links.push({ kind: 'link', label: text.slice(e.offset, e.offset + e.length).trim(), url: e.url, offset: e.offset });
    }
  }
  links.sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  if (msg.replyMarkup instanceof Api.ReplyInlineMarkup) {
    for (const row of msg.replyMarkup.rows) {
      for (const b of row.buttons) {
        if (b instanceof Api.KeyboardButtonUrl) links.push({ kind: 'button', label: b.text.trim(), url: b.url, offset: null });
      }
    }
  }
  return links;
}

export function toRawPost(msg: Api.Message, ch: ChannelRef): RawPost | null {
  const text = msg.message;
  if (!text) return null;
  const fromId = msg.fwdFrom?.fromId;
  return {
    channelId: ch.id,
    channelUsername: ch.username,
    channelTitle: ch.title,
    messageId: msg.id,
    date: new Date(msg.date * 1000),
    text,
    forwardedFromChannelId: fromId instanceof Api.PeerChannel ? fromId.channelId.toString() : null,
    links: extractLinks(msg, text),
  };
}

export async function createTelegramClient(cfg: AppConfig): Promise<TelegramClient> {
  const client = new TelegramClient(new StringSession(cfg.telegram.session), cfg.telegram.apiId, cfg.telegram.apiHash, {
    connectionRetries: 5,
  });
  client.floodSleepThreshold = 120;
  await client.connect();
  return client;
}

type FolderFilter = Api.DialogFilter | Api.DialogFilterChatlist;

function isFolder(f: unknown): f is FolderFilter {
  return f instanceof Api.DialogFilter || f instanceof Api.DialogFilterChatlist;
}

const UNREACHABLE_RE = /Could not find the input entity|USERNAME_INVALID|USERNAME_NOT_OCCUPIED|CHANNEL_PRIVATE|CHANNEL_INVALID/;

/** True for permanent "cannot read this channel" errors; anything else (flood wait, network) is transient. */
function isUnreachable(err: unknown): boolean {
  return UNREACHABLE_RE.test(err instanceof Error ? err.message : String(err));
}

function isBroadcast(c: Api.TypeChat): c is Api.Channel {
  return c instanceof Api.Channel && !!c.broadcast;
}

function channelRef(c: Api.Channel): ChannelRef {
  return { id: c.id.toString(), username: c.username ?? null, title: c.title };
}

/** Pinned peers first, then the rest, without duplicates (Telegram keeps the two lists apart). */
export function collectFolderPeers(f: {
  pinnedPeers?: Api.TypeInputPeer[];
  includePeers?: Api.TypeInputPeer[];
}): Api.TypeInputPeer[] {
  const seen = new Set<string>();
  const out: Api.TypeInputPeer[] = [];
  for (const peer of [...(f.pinnedPeers ?? []), ...(f.includePeers ?? [])]) {
    const p = peer as unknown as Record<string, unknown>;
    const id = p.channelId ?? p.chatId ?? p.userId;
    const key = id !== undefined ? `${peer.className}:${String(id)}` : null;
    if (key !== null) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(peer);
  }
  return out;
}

export function createGramSource(client: TelegramClient): TelegramSource {
  const entities = new Map<string, Api.Channel | Api.Chat>();

  async function resolveEntity(ch: ChannelRef): Promise<Api.TypeEntityLike> {
    return entities.get(ch.id) ?? (await client.getEntity(ch.id));
  }

  return {
    async listFolderChannels(folderTitle) {
      const res = await client.invoke(new Api.messages.GetDialogFilters());
      const filters: unknown[] = Array.isArray(res) ? res : ((res as { filters?: unknown[] }).filters ?? []);
      const folders = filters.filter(isFolder).filter((f) => folderTitleText(f.title) !== '');
      const folder = folders.find((f) => folderTitleText(f.title) === folderTitle);
      if (!folder) {
        throw new FolderNotFoundError(
          folderTitle,
          folders.map((f) => folderTitleText(f.title)),
        );
      }
      const out: ChannelRef[] = [];
      for (const peer of collectFolderPeers(folder)) {
        let entity: Api.TypeEntityLike;
        try {
          entity = await client.getEntity(peer);
        } catch {
          // One inaccessible peer must not abort the whole listing; skip it silently
          // (this module has no logger). It is retried on the next cycle.
          continue;
        }
        if (entity instanceof Api.Channel || entity instanceof Api.Chat) {
          const id = entity.id.toString();
          entities.set(id, entity);
          out.push({
            id,
            username: entity instanceof Api.Channel ? (entity.username ?? null) : null,
            title: entity.title,
          });
        }
      }
      return out;
    },

    async fetchMessagesAfter(ch, afterId, limit) {
      const entity = await resolveEntity(ch);
      const msgs = await client.getMessages(entity, { minId: afterId, limit, reverse: true });
      return [...msgs]
        .filter((m): m is Api.Message => m instanceof Api.Message)
        .sort((a, b) => a.id - b.id)
        .map((m) => toRawPost(m, ch))
        .filter((p): p is RawPost => p !== null);
    },

    async latestMessageId(ch) {
      const entity = await resolveEntity(ch);
      const msgs = await client.getMessages(entity, { limit: 1 });
      return msgs[0]?.id ?? null;
    },

    async readRecent(key, limit) {
      let entity: Api.TypeEntityLike;
      try {
        // Username-less channels resolve only when GramJS has the access hash cached
        // (e.g. seen in a forward this run); otherwise they come back null and are ignored.
        entity = await client.getEntity(
          key.startsWith('@') ? key.slice(1) : new Api.PeerChannel({ channelId: bigInt(key.slice('id:'.length)) }),
        );
      } catch (err) {
        if (isUnreachable(err)) return null;
        throw err;
      }
      if (!(entity instanceof Api.Channel) || !entity.broadcast) return null;
      const ch = channelRef(entity);
      try {
        const msgs = await client.getMessages(entity, { limit });
        const posts = [...msgs]
          .filter((m): m is Api.Message => m instanceof Api.Message)
          .map((m) => toRawPost(m, ch))
          .filter((p): p is RawPost => p !== null);
        return { channel: ch, posts };
      } catch (err) {
        if (isUnreachable(err)) return null;
        throw err;
      }
    },

    async recommendations(ch) {
      const res = await client.invoke(new Api.channels.GetChannelRecommendations({ channel: await resolveEntity(ch) }));
      return res.chats.filter(isBroadcast).map(channelRef);
    },

    async searchChannels(q) {
      const res = await client.invoke(new Api.contacts.Search({ q, limit: 20 }));
      return res.chats.filter(isBroadcast).map(channelRef);
    },
  };
}
