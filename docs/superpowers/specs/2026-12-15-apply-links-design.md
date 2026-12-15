# Apply links for career-ops — design

Date: 2026-12-15. Status: approved by owner.

## Intent

When the owner presses **Evaluate**, career-ops receives the post text and the
`t.me` link to the post. Links that are hidden in the post never reach it:

- inline URL buttons under the post (e.g. «Відгукнутися»);
- words with a hidden link in the text (Telegram `text_url` entities, e.g.
  «подати заявку **тут**»).

Without them career-ops often cannot find where the vacancy really lives and
cannot evaluate it. Plain URLs, `@usernames` and emails written in the text
already reach it as part of the text.

## Goals

- Every hidden link of a post (button or text link) reaches career-ops together
  with the vacancy text, with its visible label.
- career-ops decides by itself what the links mean; the bot does no
  interpretation and no LLM call for this.

## Non-goals

- No change to career-ops (`capture-jd.mjs`). `--url` stays the `t.me` link, so
  career-ops deduplicates exactly as today.
- No backfill: posts already in the database get no links.
- No change to what the bot shows in the Telegram notification.

## Anti-goals

- The stored post text must not change: prefilter, classifier and the
  cross-channel fingerprint keep working on the same text as today.

## Approaches

1. **Store links separately, add them only for career-ops (chosen).** A new
   `links` column holds the post's hidden links; the Evaluate handler appends a
   links block to the text it sends to career-ops. Text, filters and dedup are
   untouched.
2. Write links into the text when the post is read. Simpler, but it changes the
   stored text that the classifier and dedup see. Rejected.

## Design

- **Reading** (`src/telegram/userbot.ts`, `toRawPost`): collect
  - every URL button from `msg.replyMarkup` (`ReplyInlineMarkup` →
    `KeyboardButtonUrl`): `{ kind: 'button', label, url, offset: null }`;
  - every `MessageEntityTextUrl` from `msg.entities`:
    `{ kind: 'link', label: text.slice(offset, offset + length), url, offset }`.
  Offsets are UTF-16, the same as JS string indices.
  `RawPost` gets `links: PostLink[]` (empty when none).
- **Digests** (`src/radar/split.ts`, `src/radar/cycle.ts`): each vacancy item
  gets only the text links whose offset falls inside that item's part of the
  original text; buttons belong to the whole post and go to every item. The
  split must expose where each item sits in the original text (e.g. return
  start/end offsets alongside the text) so links can be matched by position.
  A non-digest post keeps all its links.
- **Storage** (`src/db.ts`): new migration appended to `MIGRATIONS`:
  `ALTER TABLE posts ADD COLUMN links TEXT` (JSON array, `NULL` = none).
  `insertPost` writes it, `toStoredPost` reads it (bad/missing JSON → `[]`).
- **Evaluate** (`src/bot/callbacks.ts`): when the post has links, the text
  passed to `capture` becomes:

  ```
  <post text>

  Links from the Telegram post:
  - button "Відгукнутися": https://...
  - link "тут": https://...
  ```

  Duplicate URLs are listed once. With no links the text is unchanged.

## Left to the builder

- Exact type and helper names; where the block-building function lives.
- How `splitDigest` exposes item positions, as long as current behaviour and
  tests stay the same.
