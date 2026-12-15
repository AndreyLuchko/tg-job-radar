# Apply Links for career-ops Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hidden links of a Telegram post (URL buttons and text links) reach career-ops together with the vacancy text when the owner presses Evaluate.

**Architecture:** `toRawPost` collects links into `RawPost.links`; digests give each item only the text links inside it (buttons go to every item); a new `posts.links` JSON column stores them; the Evaluate handler appends a "Links from the Telegram post" block to the text passed to `capture-jd.mjs`. Stored text, prefilter, classifier and fingerprint are untouched.

**Tech Stack:** TypeScript (ESM), GramJS (`telegram`), better-sqlite3, grammY, vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-apply-links-design.md`

## Global Constraints

- Agents never run `git add/commit/push/reset/checkout/switch/stash/merge/rebase/tag/config`; only `git status/diff/log`. The owner commits.
- Commit messages carry no `Co-Authored-By` and no mention of Claude.
- `capture-jd.mjs` is not changed; `--url` stays the `t.me` post link.
- The stored `posts.text` must not change.
- Code, comments and docs in English.

## Review Focus

1. Posts already in the DB (`links` is `NULL`) → `links: []`, Evaluate sends the text unchanged. (Task 2)
2. Corrupt JSON in `posts.links` → `links: []`, no crash on Evaluate. (Task 2)
3. Same URL as both a button and a text link → listed once in the block. (Task 4)
4. Non-URL buttons (callback, switch-inline) and URL entities written in plain text (`MessageEntityUrl`) → not collected. (Task 1)
5. Digest text with `\r\n` line endings → link offsets still match the right item. (Task 3)

---

### Task 1: Collect links when reading a post

**Files:**
- Modify: `src/types.ts`, `src/telegram/userbot.ts:40-53`, `tests/helpers/fakes.ts` (`makePost` default `links: []`)
- Test: `tests/telegram/userbot.test.ts`

**Interfaces:**
- Produces (in `src/types.ts`):
  ```ts
  export interface PostLink { kind: 'button' | 'link'; label: string; url: string; offset: number | null }
  // RawPost gains: links: PostLink[];
  ```
  `offset` is the UTF-16 start of a text link in the post text; `null` for buttons.
- `toRawPost(msg, ch)` returns `links` in this order: text links by offset, then buttons row by row.

- [ ] **Step 1: Write failing tests** in `describe('toRawPost')`. Extend `fakeMsg` with optional `entities` and `replyMarkup`.
  ```ts
  it('collects text links with label and offset', () => {
    const m = fakeMsg({ id: 7, message: 'Apply here now', entities: [
      new Api.MessageEntityTextUrl({ offset: 6, length: 4, url: 'https://a.com/job' }),
      new Api.MessageEntityUrl({ offset: 0, length: 5 }),
    ] });
    expect(toRawPost(m, ch)?.links).toEqual([{ kind: 'link', label: 'here', url: 'https://a.com/job', offset: 6 }]);
  });
  it('collects URL buttons and ignores other buttons', () => {
    const m = fakeMsg({ id: 8, message: 'Job', replyMarkup: new Api.ReplyInlineMarkup({ rows: [
      new Api.KeyboardButtonRow({ buttons: [
        new Api.KeyboardButtonUrl({ text: 'Відгукнутися', url: 'https://b.com/apply' }),
        new Api.KeyboardButtonCallback({ text: 'Like', data: Buffer.from('x') }),
      ] }),
    ] }) });
    expect(toRawPost(m, ch)?.links).toEqual([{ kind: 'button', label: 'Відгукнутися', url: 'https://b.com/apply', offset: null }]);
  });
  it('has no links for a plain post', () => {
    expect(toRawPost(fakeMsg({ id: 9, message: 'x' }), ch)?.links).toEqual([]);
  });
  ```
- [ ] **Step 2: Run** `npx vitest run tests/telegram/userbot.test.ts` → the new tests FAIL.
- [ ] **Step 3: Implement.** Add `PostLink` and `RawPost.links`; in `toRawPost` read `msg.entities` (`instanceof Api.MessageEntityTextUrl`, label = `text.slice(offset, offset + length).trim()`) and `msg.replyMarkup` (`instanceof Api.ReplyInlineMarkup`, buttons `instanceof Api.KeyboardButtonUrl`, label trimmed). Add `links: []` to `makePost`; fix any other `RawPost` literal `npm run typecheck` reports.
- [ ] **Step 4: Run** `npm test && npm run typecheck` → all PASS.
- [ ] **Step 5: Owner commits** — `feat: collect hidden links from Telegram posts`

### Task 2: Store links in the database

**Files:**
- Modify: `src/db.ts` (append to `MIGRATIONS`, `insert` statement, `insertPost`, `PostRow`, `toStoredPost`)
- Test: `tests/db.test.ts`

**Interfaces:**
- Consumes: `PostLink`, `RawPost.links` (Task 1).
- Produces: `StoredPost.links: PostLink[]` (inherited from `RawPost`), always an array.

- [ ] **Step 1: Write failing tests:**
  ```ts
  test('links round-trip through insertPost/getPost', () => {
    const links = [{ kind: 'button' as const, label: 'Apply', url: 'https://x.com', offset: null }];
    const id = db.insertPost(makePost({ links }), 'fp-links');
    expect(db.getPost(id)!.links).toEqual(links);
  });
  test('post without links reads back as []', () => {
    const id = db.insertPost(makePost(), 'fp-nolinks');
    expect(db.getPost(id)!.links).toEqual([]);
  });
  test('corrupt links JSON reads back as []', () => {
    // insert, then UPDATE posts SET links = 'not json' through a raw better-sqlite3 handle on a file DB
    expect(db.getPost(id)!.links).toEqual([]);
  });
  ```
  For the corrupt case use a temp-file DB as the existing "persisted" test does, write the bad value with `new Database(file)`, then reopen with `openDb`.
- [ ] **Step 2: Run** `npx vitest run tests/db.test.ts` → new tests FAIL.
- [ ] **Step 3: Implement.** Append migration `ALTER TABLE posts ADD COLUMN links TEXT;`. Store `JSON.stringify(links)` when non-empty, else `NULL`. Parse in `toStoredPost` with try/catch; anything not an array → `[]`. Update any existing test that asserts the exact migration count or the exact `StoredPost` shape.
- [ ] **Step 4: Run** `npm test && npm run typecheck` → all PASS.
- [ ] **Step 5: Owner commits** — `feat: store post links in the database`

### Task 3: Give each digest item its own links

**Files:**
- Modify: `src/radar/split.ts`, `src/radar/cycle.ts:69-75`
- Test: `tests/radar/split.test.ts`, `tests/radar/cycle.test.ts`

**Interfaces:**
- Consumes: `RawPost.links`, `PostLink` (Task 1).
- Produces in `src/radar/split.ts`:
  ```ts
  export interface DigestItem { text: string; start: number; end: number } // UTF-16 range in the original text, end exclusive
  export function splitDigestItems(text: string): DigestItem[];
  export function linksForItem(links: PostLink[], item: DigestItem, isDigest: boolean): PostLink[];
  ```
  `splitDigest(text)` stays and returns `splitDigestItems(text).map((i) => i.text)`. A non-digest post is one item `{ text, start: 0, end: text.length }`. `linksForItem`: when `!isDigest` returns all links; otherwise buttons always, text links only when `start <= offset < end`.

- [ ] **Step 1: Write failing tests** in `split.test.ts`:
  ```ts
  test('items carry their range in the original text', () => {
    const items = splitDigestItems(DIGEST);
    expect(items.map((i) => DIGEST.slice(i.start, i.end).trim())).toEqual(items.map((i) => i.text));
  });
  test('ranges stay correct with CRLF line endings', () => {
    const crlf = DIGEST.replace(/\n/g, '\r\n');
    const items = splitDigestItems(crlf);
    expect(items.map((i) => crlf.slice(i.start, i.end).replace(/\r/g, '').trim())).toEqual(items.map((i) => i.text));
  });
  test('text links go to their item, buttons to every item', () => {
    const items = splitDigestItems(DIGEST);
    const second = DIGEST.lastIndexOf('🔗 Відгукнутися');
    const link = { kind: 'link' as const, label: '🔗 Відгукнутися', url: 'https://j/2', offset: second };
    const btn = { kind: 'button' as const, label: 'Channel', url: 'https://c', offset: null };
    expect(linksForItem([link, btn], items[0]!, true)).toEqual([btn]);
    expect(linksForItem([link, btn], items[1]!, true)).toEqual([link, btn]);
  });
  ```
  In `cycle.test.ts`, extend the digest test: give the post two text links (one inside each vacancy) and assert each stored post (`db.getPost`) has only its own link.
- [ ] **Step 2: Run** `npx vitest run tests/radar` → new tests FAIL.
- [ ] **Step 3: Implement.** Compute line start offsets on the original text (split on `\n`, keep `\r` inside the line length) so `start` = offset of the item's first line and `end` = offset just past its last line. In `cycle.ts` loop over `splitDigestItems(post.text)` and insert `{ ...post, text: item.text, links: linksForItem(post.links, item, items.length > 1) }`.
- [ ] **Step 4: Run** `npm test && npm run typecheck` → all PASS (existing `splitDigest` tests unchanged).
- [ ] **Step 5: Owner commits** — `feat: attach post links to digest items`

### Task 4: Send links to career-ops on Evaluate

**Files:**
- Modify: `src/bot/callbacks.ts:56-62`, `src/careerops/capture.ts` (add helper)
- Test: `tests/bot/callbacks.test.ts`, `tests/careerops/capture.test.ts`

**Interfaces:**
- Consumes: `StoredPost.links` (Task 2).
- Produces in `src/careerops/capture.ts`: `export function withLinks(text: string, links: PostLink[]): string`.
  Exact output for non-empty links (URLs deduplicated, first occurrence wins):
  ```
  <text>

  Links from the Telegram post:
  - button "Відгукнутися": https://b.com/apply
  - link "here": https://a.com/job
  ```
  Empty `links` → `text` unchanged. Empty label → `- button: <url>` / `- link: <url>`.

- [ ] **Step 1: Write failing tests:**
  ```ts
  // capture.test.ts
  it('withLinks appends a deduplicated links block', () => {
    expect(withLinks('Job', [
      { kind: 'button', label: 'Відгукнутися', url: 'https://b.com/apply', offset: null },
      { kind: 'link', label: 'here', url: 'https://b.com/apply', offset: 3 },
      { kind: 'link', label: '', url: 'https://a.com', offset: 5 },
    ])).toBe('Job\n\nLinks from the Telegram post:\n- button "Відгукнутися": https://b.com/apply\n- link: https://a.com');
  });
  it('withLinks leaves text alone without links', () => {
    expect(withLinks('Job', [])).toBe('Job');
  });
  // callbacks.test.ts
  it('eval sends post links to career-ops', async () => {
    // setup with makePost({ links: [{ kind: 'button', label: 'Apply', url: 'https://x.com', offset: null }] })
    expect(cap).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://t.me/jobs_channel/1',
      text: 'Frontend developer wanted\n\nLinks from the Telegram post:\n- button "Apply": https://x.com',
    }));
  });
  ```
  Let `setup` accept an optional `Partial<RawPost>` for the post.
- [ ] **Step 2: Run** `npx vitest run tests/bot tests/careerops` → new tests FAIL.
- [ ] **Step 3: Implement** `withLinks` and pass `text: withLinks(post.text, post.links)` in `handleCallback`.
- [ ] **Step 4: Run** `npm test && npm run typecheck` → all PASS; the existing "eval captures and queues" test still expects the plain text.
- [ ] **Step 5: Owner commits** — `feat: pass post links to career-ops on Evaluate`

### Manual check (owner, after Task 4)

1. Restart the radar (`npm run radar:start`).
2. Wait for a new vacancy whose post has a «Відгукнутися» button or a hidden link.
3. Press **Evaluate**, then open the new file in `career-ops/jds/` and confirm the "Links from the Telegram post" block is at the end.
4. Hover over the «Відгукнутися» link/button in Telegram: the URL in the block must match the hover URL (the real apply site), not the post link that "Copy link" gives (`https://t.me/<channel>/<id>`).
