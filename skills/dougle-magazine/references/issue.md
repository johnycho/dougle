# Magazine issue format

An outside tool turns each issue into a Confluence page and the Dougle GUI shows it in a sandboxed frame. Keep to this contract exactly; anything outside it may be dropped or break the conversion.

## Content outline

Write for a reader meeting the topic for the first time. Explain the topic itself and, for each system listed in `systems` that it touches, what data goes which way and when. A typical issue:

1. `<h1>` title — names the topic in everyday words.
2. `<p class="lead">` — one sentence that says what it is and why it matters.
3. 왜 알아야 하나요 — who meets this and what goes wrong without it.
4. 용어 풀이 — a `<table>` or `<ul>` of the terms the rest uses, each in one plain sentence.
5. 흐름과 관계 — the steps from start to end; when other systems take part, a relationship diagram (SVG) and a table of the links: from → to, what data, when (trigger, API/queue/batch, timing).
6. 단계별 설명 — each step with its conditions and exceptions.
7. 화면과 서버 — when the topic has screens: screen → API → tables in one flow, with internal API specs; see below.
8. 시스템 연계 스펙 — one spec per link with another system, only for what is evidenced; see below.
9. 개발 구현 관점 — only when evidenced; see below.
10. 자주 헷갈리는 점 — mistakes and look-alike concepts, each with the evidence that settles it.
11. 출처 — the sources section.

Adapt the outline to the topic; keep the lead and the sources. Every material fact or relationship carries a source marker such as `[1]` that maps to the sources list. Separate facts from interpretation (say 해석입니다 or similar) and keep unresolved points visible instead of filling them in.

## Plain sentences

When no style source is configured: one idea per sentence; short sentences; the subject and the verb close together; 존댓말 `~습니다/~합니다`; everyday words first, a term only after it is explained; numbers with units; no unexplained abbreviation; no hedging or filler. Style sources, when configured, take precedence over these defaults.

## Screens and server

Even when the topic stays inside one system, show how its screens (web or PDA front ends) reach the backend. Add `<h2>화면과 서버</h2>` when front-end and backend code for the topic was read.

- **Flow:** for each relevant user action, one line of the flow — screen (menu path and screen name, front-end repository and component or route) → action (button, scan, page load) → backend service and API (method and path) → tables read and written (with the status value written, when the code shows it) → other systems reached, if any. A `<table>` with columns 화면 · 동작 · API · 테이블(읽기/쓰기) · 다른 시스템 works well.
- **Diagram:** a diagram figure of screen → API (service) → table, arrows labeled with the action or method and path; other systems in the same figure or a separate one, drawn the same way as the integration diagram.
- **Internal API specs:** for each API in the flow, the same items as an integration spec below (method and path, authentication, main request and response fields, typical error responses, an invented JSON example marked as such).
- **Evidence:** front-end API call sites and routes, backend controllers, services, DTOs, repositories or mappers actually read, each cited with file and symbol or line. A screen, call or table link you could not confirm is not drawn and not listed; name it as unconfirmed in the text when it matters.

## Integration specs

When the topic communicates with another system — HTTP API, message queue or Kafka, batch file, DB link (shared table, view, DB link or replication) — add `<h2>시스템 연계 스펙</h2>` with one `<h3>` per link, named like `RMS → WMS: 입하 확정 전달`. Number or name the links so each matches one arrow of the relationship diagram (same direction, same label).

For each link, as far as the evidence shows:

- **Who, when, how:** caller and callee (or publisher and subscribers), the trigger and timing (on an event, schedule, user action), sync or async, retries when the code shows them.
- **HTTP:** method and path, the host only as the service name (`wms-api`), never an environment-specific host or IP; authentication method (for example 서비스 토큰 헤더, OAuth client credentials) without any value; a `<table>` of the main request fields and one of the main response fields (name, type, meaning, required); typical error responses (status, error code, when it happens).
- **Messages:** topic or queue and event name, the message key, a `<table>` of the main payload fields (name, type, meaning), the publisher and the subscribers, ordering or duplicate handling when the code shows it.
- **Batch file / DB link:** file or table name, direction, schedule, the main columns or fields, how the receiver marks what it took.
- **Examples:** a request and response (or a payload) as JSON in `<pre><code>…</code></pre>`, with invented values that follow the confirmed fields and types, preceded by a note such as `<aside class="note">아래 예시는 설명을 위해 만든 가상 값입니다.</aside>`. Never put tokens, keys, passwords, internal hosts or personal data (names, phone numbers, addresses, emails) in an example.

Write a spec only from code (controllers, HTTP clients, DTOs and their serialization names, Kafka listeners and producers, schedulers, mappers) or connected documents (API documents, event catalogs) actually read, and cite each in the sources with the file and symbol or the document section. A field, error or header you could not confirm is left out, not guessed; when a whole link is only known from a summary, describe it in the flow as unconfirmed and give no spec for it.

## Verification

The draft is checked in a separate pass after it is complete, never sentence by sentence while writing.

- **Items:** each factual sentence (a sentence with two facts is two items), each table row, each spec field (request, response, payload, header, error), each diagram connection (arrow or ERD line) and each screen → API → table link.
- **Match:** the item must be supported by a source location read through the Dougle path (the store's topic memory pointing to an original, a registered source, a connected DB): file path and symbol or line, document URL and section, or DB table with the read time. The source marker beside the item must point to that location. A topic memory note alone is indirect evidence; mark it as such or confirm it in the original.
- **Examples:** invented values are not facts; check only that their field names, types and keys follow the confirmed definitions.
- **Outcome:** correct an item from its evidence, or remove it (from the text, the table, the SVG and its caption). `checked` counts every item examined; `removed` counts the removed ones. Both go into the final JSON line and the index entry as `"verified":{"checked":N,"removed":M}`.

## Development view

Add a section `<h2>개발 구현 관점</h2>` only when code (entities, DDL, migrations, mappers) or connected DB metadata actually read shows the tables behind the topic. Cite each definition in the sources (file path and symbol or line, or the DB label and table with the read time).

- **Table shapes:** for each main table a `<table>` of its important columns: name, type, meaning; mark the primary key, foreign keys and unique keys.
- **State flow:** how the data is created and changed — which step writes which table with which status value, in order (for example 생성 `READY` → 확정 `CONFIRMED` → 취소 `CANCELLED`). An `<ol>` or a table of step, table, status, trigger.
- **Relationships:** which key links which tables and how (1:N, N:1, optional). With two or more relationships, draw an ERD as a diagram figure (below): one box per table listing its keys and a few columns, a line per relationship labeled with the joining column and cardinality.
- **Example data:** a few rows per table as `<table>`s whose key values really join across the tables, so a reader can follow one record through. Every value is invented for illustration; say so right above the tables (예: `<aside class="note">아래 값은 설명을 위해 만든 가상 데이터입니다.</aside>`). Never copy production rows or personal data (names, phone numbers, addresses, emails, account numbers and the like).

Without that evidence, leave the whole section out. Never guess table or column names from a topic summary.

## HTML contract

- One file starting with `<!doctype html>`, with `<html lang="ko">`, `<meta charset="utf-8">`, `<meta name="viewport" content="width=device-width, initial-scale=1">`, a `<title>` and one inline `<style>` in `<head>`.
- No `<script>`, no event attributes (`onclick` and the like), no `javascript:` links, no `<iframe>`, `<object>`, `<embed>`, `<form>`, no `<link>` or `@import`, no external fonts, images or other references. Links (`<a href>`) point to `https://` sources only.
- The body holds one `<article>`. Inside it use only: `<h1>` (once), `<p class="lead">` (once, right after the h1), `<h2>`, `<h3>`, `<p>`, `<ul>`, `<ol>`, `<li>`, `<table>` with `<thead>`/`<tbody>`/`<tr>`/`<th>`/`<td>`, `<blockquote>`, `<pre><code>`, `<code>`, `<strong>`, `<em>`, `<a href>`, `<aside class="note">`, `<aside class="tip">`, `<aside class="warn">`, `<section class="sources">` and diagram figures. Escape `<`, `>` and `&` in text.
- Diagrams: `<figure class="diagram"><svg viewBox="0 0 W H" width="W" height="H" xmlns="http://www.w3.org/2000/svg">…</svg><figcaption>…</figcaption></figure>`. Inside the SVG use shapes (`rect`, `line`, `path`, `polygon`, `circle`, `g`, `defs`/`marker` for arrowheads) and text only as `<text>`/`<tspan>`; no `foreignObject`, `<image>`, `<use href>` to outside, CSS classes or CSS variables. Set every color as an attribute in the SVG itself, starting with a background `<rect width="100%" height="100%" fill="#ffffff"/>`, so it reads the same in a light or dark page and after conversion to PNG. Give text an explicit `font-size` and `font-family="sans-serif"`, keep every label inside the viewBox and leave room for Korean text width (about 1em per character).
- Sources: `<section class="sources"><h2>출처</h2><ol><li>…</li></ol></section>` as the last part of the article. Each item names the original: document title and URL with section, code path with symbol or line (and the commit or branch when known), or DB label, schema/table and read time. Follow dougle-ask's source rules; never cite only a Dougle memory file.
- Images: the skill itself draws no raster images. The format admits `<img>` only with a `data:image/png;base64,…` or `data:image/jpeg;base64,…` source, inside `<figure class="screenshot">`; outside images stay forbidden.

### Walkthrough added later

After an issue is made, a tool outside this repository may insert a hands-on section into the same file, inside the `<article>` right before `<section class="sources">`:

```html
<section class="walkthrough"><h2>…</h2><aside class="note">…</aside>
  <ol><li><h3>…</h3><p>…</p>
    <figure class="screenshot"><img src="data:image/png;base64,…" alt="…"><figcaption>…</figcaption></figure></li></ol>
</section>
```

Do not write this section yourself and do not assume it exists. When reading an earlier issue (for topic overlap), skip it; it can make the file several megabytes.

### Style template

Use this `<style>` (adjust spacing if needed, keep the theme rules). The dark colors apply under the reader's dark setting, and also when the viewer sets `data-theme="dark"` on `<html>` (the GUI does this to match its own theme).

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
.sources ol{font-size:.92em;color:var(--muted)}
</style>
```

### Checklist before registering

- The file starts with `<!doctype html>` and has exactly one `<article>`, one `<h1>`, one `p.lead` and one `section.sources`.
- No `<script`, ` on…=` attribute, `javascript:`, `<iframe`, `<link`, `@import`, `url(`, `foreignObject` or `<img` (the skill writes none).
- Every SVG has `viewBox`, `width`, `height`, the SVG namespace, a background rect and colors set in attributes.
- Every source marker in the text has its item in the sources list, and every item supports a claim in the text.
- The verification pass ran after the draft was complete, and its counts are ready for the index entry.
- Every screen-to-API-to-table link, integration spec and table definition comes from a cited code or document read; each example (JSON or rows) is marked 가상 값 and holds no token, key, internal host or personal data; each spec's direction matches its arrow in the diagram.
- No credentials, tokens, internal secrets, real operational rows or personal data.

## Issue index

`magazine/index.json`:

```json
{"version":1,"issues":[{"no":1,"date":"YYYY-MM-DD","title":"...","summary":"한두 문장","topics":["<topic key>"],"systems":["RMS","WMS"],"file":"YYYY-MM-DD.html","created_at":"2026-12-11T09:00:00+09:00","verified":{"checked":42,"removed":3}}]}
```

- `no` starts at 1 and increases by 1 (highest existing + 1). `date` is unique. `file` is always `<date>.html`.
- `topics` holds the knowledge topic keys the issue covers (the note's file stem, or `<collection>~<stem>` for a legacy collection). `systems` lists the other systems the issue explains links with (empty when none).
- `summary` is one or two plain sentences; `created_at` is ISO 8601 with the local offset.
- `verified` holds the counts of the verification pass: `checked` items matched against evidence and `removed` items taken out. Entries written before this field may lack it.
- Keep the existing entries and their order byte-for-byte in meaning; append the new one. Write `index.json.tmp` in the same folder, then replace `index.json` with `mv`, and read it back.
