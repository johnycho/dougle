# Magazine issue format

An outside tool turns each issue into a Confluence page and the Dougle GUI shows it in a sandboxed frame. Keep to this contract exactly; anything outside it may be dropped or break the conversion.

## Reader and tone

An issue is a magazine a first-time reader skims without effort, not a report. Pictures, tables and cards carry the content; text only frames them.

- **Each section:** one or two key sentences, then one visual: a card table, an icon summary, a short table or a figure. A `<p>` holds at most two sentences. No long paragraphs, no prose that lists one thing after another (put a list in a table or `<ul>`).
- **One screen:** each section fits about one screen (one figure or one table, plus an `aside` at most). Split a section that grows beyond that, or cut it.
- **Cards:** a card is a table row or list item that starts with one emoji as its icon (📄 📣 🔢 ⚖️ ⚠️ ✅ …), a short bold or first-cell name and one plain sentence. An `aside` with an icon works as a single highlighted card.
- **Tables on a phone:** write every table so that on a 360px screen no cell wraps word by word. The first column holds a short label (an emoji and about two to six characters, such as `🏭 입고지`), a table has three columns or fewer, and the long explanation goes in the last column. A wider table (four columns or more, or code values side by side) is split into smaller tables or written as a list. A column of short values only (`#`, `①`, a number, a code of up to five characters) gets `class="num"` on every cell so it stays narrow. The [style template](#style-template)'s phone rule then keeps each column at least 6 to 7em wide and lets a table that is still too wide scroll sideways inside itself, never the page.
- **Concepts:** explain an idea as a card or a short line next to a figure, never as a paragraph.
- **Same example throughout:** every example in the issue (figure captions, tables, flows, example rows) uses the same invented values (the same item, the same quantities, the same IDs), so the reader can follow one case from section to section. Give such values in one place (usually the example rows) and link to them.
- **Length:** the markup outside `<style>`, SVG figures and screenshots stays at about 15 KB and never above 20 KB (around 6,000 visible characters). The whole file without data: images stays around 30 KB and never above 36 KB. Check with `wc -c` after writing; when over, cut text first, then simplify figures.

### Say why, without citing

Every explanation says in the text why it is so: which system, which rule, which screen behaviour makes it happen (`반영 버튼이 막히는 것은 결과 화면이 미반영 상태가 아닌 품목을 걸러 내기 때문입니다.`). The reason is written as part of the sentence or the next one, never as a source number, a source link or a sources section; where it was found goes only into the [sources file](#sources-file).

### Facts only, no evidence labels

The page states confirmed facts plainly. It never carries the evidence labels of a dougle-ask answer (`해석입니다:`, `추정:`, `사실:`, `확인 필요`, `근거:` and the like) or source markers. An inference is either confirmed through Dougle and written as a fact, or left out; an open point is left out of the page and named in the final answer (with the source that would settle it). The verification pass removes whatever is left unconfirmed.

## Content outline

Use the sections that the topic and its evidence support, in this order, numbered from 1. Leave out a section without evidence rather than filling it.

1. `<h1>` title — names the topic in everyday words. `<p class="lead">` right after it: one sentence on what it is and why it matters.
2. 왜 하나요 — why the work or concept exists and what goes wrong without it: one or two sentences and a concept figure or an `aside`.
3. 한눈에 보는 흐름 — the whole flow from start to end as one figure, plus a 누가 · 하는 일 table (one row per actor).
4. 용어 카드 — the core concepts as cards: a table of icon + term, one-sentence meaning and, when useful, the identifier in code (`<code>`). Only terms the rest of the issue uses.
5. 상태 변화 — when the data has states: the state figure, then a 상태값 읽는 법 table (state name with its code value, one-sentence meaning).
6. The topic's own key points — one section per rule or case that matters (a condition, an exception, a calculation), each as one or two sentences with an `aside`, a short table or a figure.
7. 시스템 연계 — when other systems take part: the relationship figure and one line per link (see [Integration specs](#integration-specs)).
8. 화면 → API → 테이블 — when the topic has screens: one flow figure (see [Screens and server](#screens-and-server)).
9. 핵심 테이블과 관계 — when tables are evidenced: the ERD and the example rows (see [Development view](#development-view)).
10. 자주 헷갈리는 점 — look-alike concepts and common mistakes as a `<ul>` of short cards (icon, bold lead, one or two sentences).

### Section ids and links

- Every explaining section's `<h2>` carries `id="sN"`, N being its number from 1 in order (`<h2 id="s3">3. 용어 카드</h2>`). The title is numbered the same way.
- When the text points to another section or to a row of an example table, give the target an id (`<tr id="item-102">`, `<h3 id="issue-codes">`) and link to it inside the sentence that points there: `차이가 어떻게 계산되는지는 <a href="#item-102">8절 예시 표의 품목 102 행</a>에서 볼 수 있습니다.`, `<a href="#s4">상태 변화</a>`. How such a sentence is worded follows the style sources.
- An id starts with a letter and uses only `[A-Za-z][A-Za-z0-9_-]*`; ids are unique in the file, and every `href="#…"` names an id that exists.

## Figures

Draw each of these when the evidence supports it, one figure each, and no other large figures:

- **Whole flow** — the steps from start to end with the actors (always, when the topic has steps).
- **System links** — when other systems take part: one box per system, numbered arrows matching the 시스템 연계 table.
- **States** — when the data has states: the states and the actions that change them.
- **Screen → API → table** — when screens and backend code were read.
- **ERD** — when two or more table relationships are evidenced.

A small concept figure for 왜 하나요 may be added. Every figure follows the SVG rules of the [HTML contract](#html-contract), with short labels and a one-sentence `<figcaption>`.

## Plain sentences

When no style source is configured: one idea per sentence; short sentences; the subject and the verb close together; 존댓말 `~습니다/~합니다`; everyday words first, a term only after it is explained; numbers with units; no unexplained abbreviation; no hedging or filler. Style sources, when configured, take precedence over these defaults.

## Screens and server

Even when the topic stays inside one system, show how its screens (web or PDA front ends) reach the backend, as one big picture: add the 화면 → API → 테이블 section when front-end and backend code for the topic was read.

- **Figure:** one figure: screen (and the action: button, scan, page load) → API (service, method and path) → tables written (with the status value written, when the code shows it) → other systems reached. Up to about six actions; merge the rest.
- **No API details:** no request or response field lists, no error responses, no JSON. A caption or one line may name where the front-end calls live.
- **Evidence:** front-end API call sites and routes, backend controllers, services, repositories or mappers actually read. A screen, call or table link you could not confirm is not drawn and not mentioned.

## Integration specs

When the topic communicates with another system — HTTP API, message queue or Kafka, batch file, DB link (shared table, view, DB link or replication) — the 시스템 연계 section shows the relationship figure and a table with one row per link, numbered like the figure's arrows (same direction, same number):

| # | 누가 → 누구 | 언제 | 무엇으로 |
|---|---|---|---|
| ① | caller → callee (or publisher → subscribers) | the trigger (a button, an event, a schedule) | method and path, topic, file or table; sync or async in a few words |

- The host only as the service name (`wms-api`), never an environment-specific host or IP; no authentication values.
- No field-by-field request, response or payload tables, no error-response lists, no long JSON. When one detail is essential to understand the link (a key that ties two systems, one surprising behaviour), put it in an `aside` as one or two sentences; at most one or two short examples in the whole issue, marked as invented.
- Write a row only from code (controllers, HTTP clients, Kafka listeners and producers, schedulers, mappers) or connected documents actually read. A link known only from a summary is confirmed in the original or left out of the page (and named in the final answer).

## Development view

Show the data side as a big picture in the 핵심 테이블과 관계 section, only when code (entities, DDL, migrations, mappers) or connected DB metadata actually read shows the tables behind the topic.

- **Core tables:** the two or three tables the topic turns on, no more; name what each holds in a sentence.
- **ERD:** with two or more relationships, one figure: one box per table with its keys and a few columns (say 컬럼은 일부만 표시했습니다), a line per relationship labeled with the joining column and cardinality (1:N, N:1).
- **State flow:** belongs in the 상태 변화 section and figure, not here.
- **Example rows:** one short table (three or so rows) of invented values whose keys really join and that follow the same example as the rest of the issue; mark it right above (`<aside class="note">다음 표의 값은 설명을 위해 만든 가상 데이터입니다.</aside>`) and give rows that the text points to an id.
- **Not here:** no full column lists, no per-table column tables, no DDL. Never copy production rows or personal data (names, phone numbers, addresses, emails, account numbers and the like).

Without that evidence, leave the section out. Never guess table or column names from a topic summary.

## Verification

The draft is checked in a separate pass after it is complete, never sentence by sentence while writing.

- **Items:** each factual sentence (a sentence with two facts is two items), each table row, each card, each figure connection (arrow, state change, ERD line) and each screen → API → table link.
- **Match:** the item must be supported by a source location read through the Dougle path (the store's topic memory pointing to an original, a registered source, a connected DB): file path and symbol or line, document URL and section, or DB table with the read time. A topic memory note alone is indirect evidence; confirm it in the original or remove the item.
- **Examples:** invented values are not facts; check only that their field names, types and keys follow the confirmed definitions and that every example uses the same values.
- **Reasons:** every explanation says why (the system, rule or screen behaviour behind it) in the text; an explanation without its reason gets one from the evidence, or is removed.
- **Writing rules, item by item:** after the facts, fetch every `style_sources` document anew (a failure stops the run with `style_source_unavailable`) and go through all of their rules against the whole issue, one rule at a time: every item of a numbered phrasing checklist from the first number to the last, the word-choice list, and the sentence rules of the authoring guides (such as phrasing-style, word-choice, common-authoring and blog-authoring; rules that only concern a blog format are skipped). Fix every place a rule is broken. Each rule checked is one item in `checked`; something dropped because it could not be fixed counts in `removed`. A mechanical scan (such as scan-polishing) may help find candidates but never replaces this judgment pass. With no style source, go through the [plain-sentence defaults](#plain-sentences) the same way.
- **Labels:** an item carrying an evidence label (`해석입니다`, `추정`, `사실:` and the like) is either confirmed and rewritten as a plain fact, or removed.
- **Outcome:** correct an item from its evidence, or remove it (from the text, the table, the SVG and its caption). `checked` counts every item examined; `removed` counts the removed ones. Both go into the final JSON line and the index entry as `"verified":{"checked":N,"removed":M}`.
- **Record:** write what was kept into the sources file below. The page itself shows no sources.

## Sources file

The page carries no sources section and no source markers (`[1]`); the evidence goes into `magazine/<name>.sources.json` (`<name>` is the issue's file name without `.html`, see [File name](#file-name)), written after the verification pass and before the index entry:

```json
{"version":1,"date":"YYYY-MM-DD","items":[{"fact":"차이 수량이 0인 품목은 결과 화면에서 대상아님으로 표시됩니다.","section":"s5","sources":["rms-server src/main/resources/mapper/CountingMapper.xml#selectResult (main@1a2b3c4)","rms-front-web src/view/counting/viewmodel/ResultViewModel.ts#confirm"]}]}
```

- One item per kept fact, card, table row or figure connection, or per group of them sharing the same evidence: `fact` is a one-sentence summary, `section` the id of the section it appears in, `sources` the list of original locations actually read (document title and URL with section, code path with symbol or line and the commit or branch when known, or DB label, schema/table and read time). Follow dougle-ask's source rules; never cite only a Dougle memory file.
- No credentials, tokens or personal data, and no copied rows. Removed items are not listed.

## File name

The issue is written as `magazine/<date>_<주제>.html`, its evidence as `magazine/<date>_<주제>.sources.json`, and the index entry's `file` holds that HTML name.

- `<주제>` is the title's core noun phrase: the part before `:` when the title has one, otherwise the whole title.
- Remove every character a file name cannot hold (`/ \ : * ? " < > |` and control characters), replace each run of spaces with `-`, trim `-` and `.` at both ends, and keep at most 40 characters (cut at a word boundary when possible). Korean stays as it is.
- Example: title `재고실사: 장부 수량과 실제 수량을 맞추는 하루 작업` → `2026-12-11_재고실사.html`, `2026-12-11_재고실사.sources.json`.
- When nothing is left (a title of only such characters), use `<date>.html` and `<date>.sources.json`.

## HTML contract

- One file starting with `<!doctype html>`, with `<html lang="ko">`, `<meta charset="utf-8">`, `<meta name="viewport" content="width=device-width, initial-scale=1">`, a `<title>` and one inline `<style>` in `<head>`.
- No `<script>`, no event attributes (`onclick` and the like), no `javascript:` links, no `<iframe>`, `<object>`, `<embed>`, `<form>`, no `<link>` or `@import`, no external fonts, images or other references. A link (`<a href>`) is either an `https://` address or `#id` of an element in the same file.
- The body holds one `<article>`. Inside it use only: `<h1>` (once), `<p class="lead">` (once, right after the h1), `<h2 id="sN">`, `<h3>`, `<p>`, `<ul>`, `<ol>`, `<li>`, `<table>` with `<thead>`/`<tbody>`/`<tr>`/`<th>`/`<td>`, `<blockquote>`, `<pre><code>`, `<code>`, `<strong>`, `<em>`, `<a href>`, `<aside class="note">`, `<aside class="tip">`, `<aside class="warn">` and diagram figures. `id` may appear on `<h2>`, `<h3>`, `<tr>`, `<li>` and `<figure>` (see [Section ids and links](#section-ids-and-links)); `class="num"` may appear on the `<th>` and `<td>` of a short-value column (see [Reader and tone](#reader-and-tone)). Escape `<`, `>` and `&` in text.
- No `<section class="sources">`, no 출처 heading, no source markers and no evidence labels (`해석입니다`, `추정`, `사실:`); the evidence is in the [sources file](#sources-file).
- Diagrams: `<figure class="diagram"><svg viewBox="0 0 W H" width="W" height="H" xmlns="http://www.w3.org/2000/svg">…</svg><figcaption>…</figcaption></figure>`. Inside the SVG use shapes (`rect`, `line`, `path`, `polygon`, `circle`, `g`, `defs`/`marker` for arrowheads) and text only as `<text>`/`<tspan>`; no `foreignObject`, `<image>`, `<use href>` to outside, CSS classes or CSS variables. Set every color as an attribute in the SVG itself, starting with a background `<rect width="100%" height="100%" fill="#ffffff"/>`, so it reads the same in a light or dark page and after conversion to PNG. Give text an explicit `font-size` and `font-family="sans-serif"`, keep every label inside the viewBox and leave room for Korean text width (about 1em per character).
- Images: the skill itself draws no raster images. The format admits `<img>` only with a `data:image/png;base64,…` or `data:image/jpeg;base64,…` source, inside `<figure class="screenshot">`; outside images stay forbidden.

### Walkthrough added later

After an issue is made, a tool outside this repository may add screenshots and a hands-on section to the same file: `<figure class="screenshot">` after a section's content, and at the end of the `<article>`:

```html
<section class="walkthrough"><h2>…</h2><aside class="note">…</aside>
  <ol><li><h3>…</h3><p>…</p>
    <figure class="screenshot"><img src="data:image/png;base64,…" alt="…"><figcaption>…</figcaption></figure></li></ol>
</section>
```

Do not write these yourself and do not assume they exist; the walkthrough's headings carry no `sN` id. When reading an earlier issue (for topic overlap), skip them; they can make the file several megabytes.

### Style template

Use this `<style>` (adjust spacing if needed, keep the theme rules and the phone rule). The dark colors apply under the reader's dark setting, and also when the viewer sets `data-theme="dark"` on `<html>` (the GUI does this to match its own theme). The last line is the phone rule: on a screen 640px wide or narrower the text is smaller and the browser does not enlarge it, every table column keeps a minimum width (the first, label column 6em, the others 7em, a `num` column only its text) so a label or phrase does not wrap word by word, a table wider than the screen scrolls sideways inside itself, and figures take the full width. The Dougle GUI adds the same view to every issue it shows, older ones included.

```html
<style>
:root{--bg:#ffffff;--fg:#1d1d1f;--muted:#5b5b66;--line:#d9d9e0;--soft:#f4f4f7;--accent:#3557c5;--note:#eef3ff;--tip:#eaf7ef;--warn:#fff4e5;color-scheme:light}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#17171a;--fg:#ececf1;--muted:#a9a9b6;--line:#3a3a44;--soft:#222228;--accent:#8fa7ff;--note:#1e2840;--tip:#1c3326;--warn:#3a2c17;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#17171a;--fg:#ececf1;--muted:#a9a9b6;--line:#3a3a44;--soft:#222228;--accent:#8fa7ff;--note:#1e2840;--tip:#1c3326;--warn:#3a2c17;color-scheme:dark}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.75 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}
article{max-width:760px;margin:0 auto;padding:32px 20px 48px;word-break:keep-all;overflow-wrap:anywhere}
h1{font-size:1.9em;line-height:1.3;margin:0 0 .4em}h2{font-size:1.35em;margin:2em 0 .6em;padding-top:.4em;border-top:1px solid var(--line)}h3{font-size:1.1em;margin:1.4em 0 .4em}
.lead{font-size:1.15em;color:var(--muted);margin:0 0 1.5em}
a{color:var(--accent)}code{background:var(--soft);padding:.1em .35em;border-radius:4px;font-size:.92em}
pre{background:var(--soft);padding:12px 14px;border-radius:8px;overflow-x:auto}pre code{background:none;padding:0}
table{border-collapse:collapse;width:100%;margin:1em 0;font-size:.95em;display:block;overflow-x:auto}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}th{background:var(--soft)}
blockquote{margin:1em 0;padding:.2em 1em;border-left:4px solid var(--line);color:var(--muted)}
aside{margin:1.2em 0;padding:12px 16px;border-radius:8px;border:1px solid var(--line)}aside.note{background:var(--note)}aside.tip{background:var(--tip)}aside.warn{background:var(--warn)}
figure{margin:1.5em 0}figure svg,figure img{max-width:100%;height:auto;display:block;border-radius:8px;border:1px solid var(--line)}figcaption{color:var(--muted);font-size:.9em;margin-top:.5em}
a[href^="#"]{color:inherit;text-decoration:underline dotted;text-underline-offset:3px}
@media (max-width:640px){:root{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{font-size:15px;line-height:1.6}article{padding:16px 12px 28px}h1{font-size:1.45em}h2{font-size:1.2em;margin:1.6em 0 .5em}table{font-size:.85em}th,td{min-width:7em;padding:4px 7px;overflow-wrap:break-word}tr>:first-child{min-width:6em}th.num,td.num{min-width:0;white-space:nowrap}figure svg,figure img{width:100%}}
</style>
```

### Checklist before registering

- The file is named as in [File name](#file-name), starts with `<!doctype html>` and has exactly one `<article>`, one `<h1>` and one `p.lead`; no `section.sources`, no 출처 heading, no `[1]`-style markers.
- No evidence label anywhere in the page (`해석입니다`, `추정`, `사실:`, `확인 필요` and the like); every unconfirmed point is gone from the page and named in the final answer.
- No `<script`, ` on…=` attribute, `javascript:`, `<iframe`, `<link`, `@import`, `url(`, `foreignObject` or `<img` (the skill writes none).
- Every explaining `<h2>` has `id="s1"`, `id="s2"`, … in order; every id matches `[A-Za-z][A-Za-z0-9_-]*` and is unique; every `href="#…"` names an existing id; every other link is `https://`.
- Every section is one or two sentences plus a visual and fits about one screen; no paragraph over two sentences.
- Every table reads on a 360px screen: a short first-column label (emoji and about two to six characters), three columns or fewer (a wider one split or written as a list), the long explanation in the last column, `class="num"` on every cell of a short-value column, and the `<style>` keeps the phone rule of the template.
- Every explanation says why in the text; no source number, source link or sources section.
- The writing-rules pass ran over every rule of every style source (or the plain-sentence defaults), and the places it found were fixed.
- The figures present are the ones the evidence supports (whole flow, system links, states, screen → API → table, ERD); every SVG has `viewBox`, `width`, `height`, the SVG namespace, a background rect and colors set in attributes.
- No field-by-field API tables, error-response lists, full column lists or long JSON; examples are marked 가상 값, use the same values throughout and hold no token, key, internal host or personal data; each link row's direction and number match its arrow.
- Size: `wc -c` gives at most 36 KB for the file (no screenshots are in it yet); the markup outside `<style>` and SVG stays under 20 KB.
- The verification pass ran after the draft was complete, its counts are ready for the index entry, and `<name>.sources.json` lists the evidence of what was kept.
- No credentials, tokens, internal secrets, real operational rows or personal data.

## Issue index

`magazine/index.json`:

```json
{"version":1,"issues":[{"no":1,"date":"YYYY-MM-DD","title":"...","summary":"한두 문장","topics":["<topic key>"],"systems":["RMS","WMS"],"file":"YYYY-MM-DD_재고실사.html","created_at":"2026-12-11T09:00:00+09:00","verified":{"checked":42,"removed":3},"state":"draft"}]}
```

- `no` starts at 1 and increases by 1 (highest existing + 1). `date` is unique. `file` is the issue's file name, `<date>_<주제>.html` (see [File name](#file-name)); entries written before that rule hold `<date>.html`, and both stay valid. Its evidence is in `<name>.sources.json` next to it.
- `topics` holds the knowledge topic keys the issue covers (the note's file stem, or `<collection>~<stem>` for a legacy collection). `systems` lists the other systems the issue explains links with (empty when none).
- `summary` is one or two plain sentences; `created_at` is ISO 8601 with the local offset.
- `verified` holds the counts of the verification pass: `checked` items matched against evidence and `removed` items taken out. Entries written before this field may lack it.
- `state` is `"draft"` or `"published"`. An entry without it, or with `"published"`, is a published issue. The skill writes `"state":"draft"` only when `magazine/config.json` sets `"publish":"external"`; with `"immediate"` (the default) it writes no `state`. An outside tool that finishes a draft (a walkthrough, polishing, posting) changes that entry's `state` to `"published"` and nothing else in it, replacing the whole index atomically the same way (`index.json.tmp`, then `mv`). The Dougle GUI lists only published issues and shows drafts apart as previews.
- Drafts count like any issue: `no` is the highest existing `no` + 1 over every entry, a date with a draft is taken, and a draft's topics and title are not chosen again.
- Keep the existing entries and their order byte-for-byte in meaning; append the new one. Write `index.json.tmp` in the same folder, then replace `index.json` with `mv`, and read it back.
