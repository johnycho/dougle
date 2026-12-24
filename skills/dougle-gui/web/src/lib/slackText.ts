import { esc, inline } from './markdown';

// ---- the text of an ask result sent to Slack ----------------------------------
// The preview is the exact text sent through the person's Slack connector, which takes standard Markdown; the
// sources list (with its [1] markers) can be left out.
const SOURCES_HEAD = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*(출처|근거|참고 자료|Sources?|References?)\s*(?:\*\*|__)?\s*:?\s*$/i;
export function withoutSources(text: string): string {
  const lines = text.split('\n');
  const at = lines.findIndex(line => SOURCES_HEAD.test(line));
  const body = at === -1 ? lines : lines.slice(0, at);
  return body.join('\n').replace(/[ \t]?\[\d+(?:\s*[,–-]\s*\d+)*\](?!\()/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

// Every message sent from the panel ends with the Dougle signature line, the answer as it is included.
export const SIGNATURE = '**✦ dougle**';
const signatureLine = (line: string) => [SIGNATURE, '*✦ dougle*', '✦ dougle'].includes(line.trim());

export function signed(text: string): boolean {
  const lines = text.trim().split('\n');
  return lines.pop() === SIGNATURE && lines.some(line => line.trim()) && !lines.some(signatureLine);
}

export function withSignature(text: string): string {
  if (signed(text)) return text.trim();
  const body = text.split('\n').filter(line => !signatureLine(line)).join('\n').trim();
  return body ? `${body}\n\n${SIGNATURE}` : '';
}

// A thread reply sits under the question already, so the original link on the first line is left out.
const SLACK_LINK_LINE = /^<?https:\/\/[a-z0-9-]+\.slack\.com\/archives\/\S+>?$/;
export function threadText(text: string): string {
  const lines = text.trim().split('\n');
  if (lines.length > 1 && SLACK_LINK_LINE.test(lines[0].trim())) lines.shift();
  return lines.join('\n').trim();
}

// A written-for-the-asker message can come back in Slack's own mrkdwn (`*bold*`, `•` bullets), for example one
// written earlier and reused. The preview, the rich-text copy and the connector all read standard Markdown, where
// `*x*` is italic, so such text is turned into standard Markdown first. Text that already uses `**` is standard and
// stays as it is; code blocks and code spans are never touched.
const SLACK_BOLD = /(^|[\s(])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?=$|[\s).,!?:;])/g;
export function toStandardMarkdown(text: string): string {
  if (text.includes('**')) return text;
  let fence = '';
  return text.split('\n').map(line => {
    if (fence) { if (closesFence(line, fence)) fence = ''; return line; }
    fence = line.match(fenceStart)?.[1] ?? '';
    if (fence) return line;
    const codes: string[] = [];
    let out = line.replace(/`[^`]*`/g, code => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
    out = out.replace(/^(\s*)•\s*/, '$1- ');
    out = out.replace(SLACK_BOLD, (_all, pre, body) => `${pre}**${body}**`);
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
  }).join('\n');
}

const spaces = (indent: string) => indent.replace(/\t/g, '  ');

// Markdown permits up to nine digits. Leave dates and year-like sentences as prose.
function listItem(line: string) {
  const match = line.match(/^([ \t]*)(?:[-*+•◦▪▫‣⁃●○■◆◇∙·–—▶▸‧]\uFE0F?|(\d{1,9})[.)])[ \t]+(.+)$/);
  if (match) {
    if (/^(?:(?:19|20)\d{2}(?:(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))?\.\s|\d{1,2}\.\s+\d{1,2}\.(?:\s|$))/.test(line.trimStart())) return null;
    return { depth: spaces(match[1]).length, number: match[2], body: match[3] };
  }
  const task = line.match(/^([ \t]*)((?:\[[ xX]\]|[□☐☑☒✓✔✅❎🔲]\uFE0F?)[ \t]+.+)$/u);
  return task ? { depth: spaces(task[1]).length, number: undefined, body: task[2] } : null;
}

// Use text glyphs rather than form controls, which paste targets can remove.
function itemHtml(body: string) {
  return inline(body.replace(/^\[([ xX])\](?=\s)/, (_, mark) => mark === ' ' ? '☐' : '☑'));
}

const fenceStart = /^\s*(`{3,}|~{3,})/;
function closesFence(line: string, fence: string) {
  const marker = line.trim();
  return marker.length >= fence.length && marker === fence[0].repeat(marker.length);
}

// Infer missing indentation only between sibling items. A final paragraph has no
// following sibling, so it stays outside the list unless explicitly indented.
function listBoundary(line: string, indented = false) {
  const text = line.trim();
  return !text || fenceStart.test(text) || signatureLine(text)
    || /^(?:>|#{1,6}\s|\d+[.)]\s|\||[-*_]{3,}$)/.test(text)
    || (!indented && /^(\*{1,2}|__|`).+\1$/.test(text));
}

// Only structural pipes split cells. Code and escaped pipes are cell content.
function tableCells(line: string) {
  const cells: string[] = [];
  const source = line.trim();
  let cell = '';
  for (const [token] of source.matchAll(/\\.|`[^`]*`|[^\\`|]+|./g)) {
    if (token === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += token.replace(/\\\|/g, '|');
    }
  }
  if (!cells.length) return null;
  if (source.startsWith('|')) cells.shift();
  if (cell) cells.push(cell.trim());
  return cells;
}

function tableAt(lines: string[], start: number) {
  if (!lines[start].includes('|') || !/^[:|\s-]+$/.test(lines[start + 1] ?? '')) return;
  const head = tableCells(lines[start]);
  const rule = tableCells(lines[start + 1]);
  if (!head?.length || rule?.length !== head.length || !rule.every(c => /^:?-+:?$/.test(c))) return;
  const rows: string[][] = [];
  let next = start + 2;
  while (next < lines.length && !fenceStart.test(lines[next]) && !listItem(lines[next])) {
    const row = tableCells(lines[next]);
    if (!row || row.length > head.length) break;
    rows.push(row);
    next++;
  }
  return { head, rule, rows, next };
}

function tableHtml({ head, rule, rows }: NonNullable<ReturnType<typeof tableAt>>) {
  const row = (cells: string[], tag: 'th' | 'td') => '<tr>' + rule.map((marker, i) => {
    const align = marker.endsWith(':') ? marker.startsWith(':') ? 'center' : 'right' : marker.startsWith(':') ? 'left' : '';
    return '<' + tag + (align ? ' align="' + align + '"' : '') + '>' + inline(cells[i] ?? '') + '</' + tag + '>';
  }).join('') + '</tr>';
  return '<table><thead>' + row(head, 'th') + '</thead><tbody>' + rows.map(r => row(r, 'td')).join('') + '</tbody></table>';
}

// Work on display lines only. Keep the connector's Markdown untouched.
function messageLines(text: string, widths?: Map<number, number>) {
  const lines = text.split(/\r?\n/);
  const tables = new Map<number, NonNullable<ReturnType<typeof tableAt>>>();
  const verbatim = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const fence = lines[i].match(fenceStart)?.[1];
    if (fence) {
      verbatim.add(i);
      while (++i < lines.length) {
        verbatim.add(i);
        if (closesFence(lines[i], fence)) break;
      }
      continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      tables.set(i, table);
      for (; i < table.next; i++) verbatim.add(i);
      i--;
      continue;
    }
    const item = listItem(lines[i]);
    if (!item) continue;
    const { depth, number } = item;
    if (widths && number) widths.set(depth, Math.max(widths.get(depth) ?? 0, number.length));
    let end = i + 1;
    while (end < lines.length && !listItem(lines[end]) && !listBoundary(lines[end]) && !tableAt(lines, end)) end++;
    const next = end < lines.length ? listItem(lines[end]) : null;
    if (next?.depth === depth && Boolean(next.number) === Boolean(number)) {
      for (let j = i + 1; j < end; j++) {
        if (spaces(lines[j].match(/^[ \t]*/)![0]).length < depth + 2) {
          lines[j] = ' '.repeat(depth + 2) + lines[j].trimStart();
        }
      }
    }
  }
  return { lines, tables, verbatim };
}

// Markdown readers need real list markers and unescaped line breaks at list boundaries.
// Keep hard breaks between ordinary lines so paragraphs retain their spacing.
export function slackPasteText(text: string): string {
  const { lines: source, verbatim } = messageLines(text);
  const items = new Set<number>();
  const levels: { depth: number; content: number }[] = [];
  const lines = source.map((line, i) => {
    if (verbatim.has(i)) return line;
    let m = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (m) return m[1] ? `**${m[1].replace(/^\*\*|\*\*$/g, '')}**` : line;
    if (!items.has(i - 1)) levels.length = 0;
    const item = listItem(line);
    if (item) {
      items.add(i);
      const { depth, number, body } = item;
      while (levels.length && levels[levels.length - 1].depth >= depth) levels.pop();
      const offset = Math.max(depth, levels[levels.length - 1]?.content ?? 0);
      const marker = number ? number + '.' : '-';
      levels.push({ depth, content: offset + marker.length + 1 });
      return ' '.repeat(offset) + marker + ' ' + body;
    }
    const depth = spaces(line.match(/^[ \t]*/)![0]).length;
    while (levels.length && depth < levels[levels.length - 1].depth + 2) levels.pop();
    const parent = levels[levels.length - 1];
    if (parent && !listBoundary(line, true)) {
      items.add(i);
      return ' '.repeat(Math.max(depth, parent.content)) + line.trimStart();
    }
    m = line.match(/^(\s*)(\d{1,9})([.)])\s+(.*)$/);
    if (m) return m[1] + m[2] + '\\' + m[3] + ' ' + m[4];
    return line;
  });
  const blank = (i: number) => !verbatim.has(i) && !lines[i].trim();
  const quote = (i: number) => /^\s*>/.test(lines[i]);
  // A blank line between two text lines (neither code nor a quotation) becomes a hard-break line.
  const filled = lines.map((line, i) => {
    if (!blank(i)) return line;
    let a = i - 1; while (a >= 0 && blank(a)) a--;
    let b = i + 1; while (b < lines.length && blank(b)) b++;
    if (a < 0 || b >= lines.length || signatureLine(lines[b]) || items.has(a) || items.has(b) || verbatim.has(a) || verbatim.has(b) || quote(a) || quote(b)) return line;
    return '\\';
  });
  return filled.map((line, i) => {
    const next = filled[i + 1];
    if (items.has(i + 1)) {
      // A list starting above one cannot interrupt a Markdown paragraph.
      if (!items.has(i) && line.trim() && !verbatim.has(i) && !quote(i) && /^\s*(?!1\.)\d+\./.test(next)) return line + '\n';
      return line;
    }
    if (next && signatureLine(next)) return line;
    if (items.has(i) && next?.trim() && !verbatim.has(i + 1) && !quote(i + 1)) return line + '\n';
    if (verbatim.has(i) || next === undefined || !line.trim() || !next.trim() || verbatim.has(i + 1) || /\\$/.test(line)
      || (/^\s*>/.test(next) && !/^\s*>/.test(line))) {
      return line;
    }
    return `${line.replace(/\s+$/, '')}\\`;
  }).join('\n');
}

// Preview and rich-text copy share the same nested lists and explicit numbering.
function clipboardList(lines: string[], start: number, verbatim: Set<number>, widths?: Map<number, number>) {
  const levels: { depth: number; tag: string; next: number }[] = [];
  let html = '';
  const close = () => { html += '</li></' + levels.pop()!.tag + '>'; };
  let i = start;
  for (; i < lines.length && !verbatim.has(i); i++) {
    const match = listItem(lines[i]);
    const depth = match?.depth ?? spaces(lines[i].match(/^[ \t]*/)![0]).length;
    if (!match) {
      if (depth < levels[0].depth + 2 || listBoundary(lines[i], true)) break;
      const afterChild = depth < levels[levels.length - 1].depth + 2;
      while (depth < levels[levels.length - 1].depth + 2) close();
      // A parent explanation following a nested list stays after that list.
      html += (afterChild ? '' : '<br>') + inline(lines[i].trim());
      continue;
    }
    const tag = match.number ? 'ol' : 'ul';
    const number = Number(match.number ?? 1);
    while (levels.length && depth < levels[levels.length - 1].depth) close();
    const current = levels[levels.length - 1];
    if (current?.depth === depth && current.tag === tag) {
      const value = tag === 'ol' && current.next !== number ? ' value="' + number + '"' : '';
      html += '</li><li' + value + '>';
      current.next = number + 1;
    } else {
      if (current?.depth === depth) close();
      const first = number === 1 ? '' : ' start="' + number + '"';
      const digits = widths?.get(depth) ?? 0;
      const padding = digits > 2 ? ` style="padding-inline-start:calc(${digits}ch + 0.85em)"` : '';
      html += '<' + tag + first + padding + '><li>';
      levels.push({ depth, tag, next: number + 1 });
    }
    html += itemHtml(match.body.trimEnd());
  }
  while (levels.length) close();
  return { html, next: i };
}

// Nonbreaking spaces preserve blank lines on mobile.
export const slackPasteHtml = (text: string) => messageHtml(text);
export const slackPreviewHtml = (text: string) => messageHtml(text, new Map());

function messageHtml(text: string, widths?: Map<number, number>): string {
  const { lines, tables, verbatim } = messageLines(text, widths);
  const parts: { html: string; block?: boolean }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const table = tables.get(i);
    if (table) {
      parts.push({ html: tableHtml(table), block: true });
      i = table.next - 1;
      continue;
    }
    const line = lines[i];
    const fence = line.match(fenceStart)?.[1];
    if (fence) {
      const body: string[] = [];
      while (++i < lines.length && !closesFence(lines[i], fence)) body.push(lines[i]);
      parts.push({ html: `<pre><code>${esc(body.join('\n'))}</code></pre>`, block: true });
      continue;
    }
    let m = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (m && m[1]) { parts.push({ html: `<strong>${inline(m[1].replace(/^\*\*|\*\*$/g, ''))}</strong>` }); continue; }
    if (listItem(line)) {
      const list = clipboardList(lines, i, verbatim, widths);
      parts.push({ html: list.html, block: true });
      i = list.next - 1;
      continue;
    }
    m = line.match(/^\s*>\s?(.*)$/);
    if (m) { parts.push({ html: `<blockquote>${inline(m[1])}</blockquote>`, block: true }); continue; }
    parts.push({ html: line.trim() ? inline(line) : '&nbsp;' });
  }
  return '<div>' + parts.map((p, i) => p.block || i === parts.length - 1 ? p.html : `${p.html}<br>`).join('') + '</div>';
}

// The message written for the person who asked answers the question itself, so it never starts with a link to the
// question (thread). A first line that is only such a link, bare, in <…>, as <url|text> or [text](url), maybe after a
// short label such as "원문:", is left out with the blank lines after it.
const QUESTION_LINK = String.raw`https:\/\/[a-z0-9-]+\.slack\.com\/archives\/[^\s<>|()\]]+`;
const QUESTION_LINK_LINE = new RegExp(String.raw`^(?:[^:：<\[\n]{1,12}[:：]\s*)?(?:<${QUESTION_LINK}(?:\|[^>]*)?>|\[[^\]]*\]\(${QUESTION_LINK}\)|${QUESTION_LINK})$`, 'i');
export function withoutQuestionLink(text: string): string {
  const lines = text.trim().split('\n');
  if (lines.length > 1 && QUESTION_LINK_LINE.test(lines[0].trim())) return lines.slice(1).join('\n').trim();
  return text.trim();
}

// The ID a typed destination is saved under: a channel link becomes its channel ID, as the server does.
export function destId(type: string, value: string): string {
  const v = value.trim();
  if (type !== 'channel') return v;
  const link = v.match(/\/archives\/([CG][A-Z0-9]+)/);
  return link ? link[1] : v.replace(/^#/, '');
}
