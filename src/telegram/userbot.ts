import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import type { AppConfig } from '../config.js';
import type { ChannelRef, RawPost } from '../types.js';

// READ-ONLY: this module must never join, leave, post, react or mark as read.

export interface TelegramSource {
  listFolderChannels(folderTitle: string): Promise<ChannelRef[]>;
  /** Returns posts with id > afterId, ascending by id. */
  fetchMessagesAfter(ch: ChannelRef, afterId: number, limit: number): Promise<RawPost[]>;
  latestMessageId(ch: ChannelRef): Promise<number | null>;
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
      for (const peer of folder.includePeers) {
        const entity = await client.getEntity(peer);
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
  };
}
