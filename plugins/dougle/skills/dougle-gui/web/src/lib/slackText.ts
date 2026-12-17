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
  let fenced = false;
  return text.split('\n').map(line => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return line; }
    if (fenced) return line;
    const codes: string[] = [];
    let out = line.replace(/`[^`]*`/g, code => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
    out = out.replace(/^(\s*)•\s*/, '$1- ');
    out = out.replace(SLACK_BOLD, (_all, pre, body) => `${pre}**${body}**`);
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
  }).join('\n');
}

// The plain text the copy button puts on the clipboard. Slack's message box ignores the copied HTML and reads pasted
// plain text as Markdown again. Each line is therefore written in a form Slack keeps as its own line, the way the bot
// shows a message: a heading as a bold line, a "-"/"*"/"+"/"•" item as "• " (an em space for every two spaces of
// indent, since Slack drops leading spaces), and "1." as "1\." so it is not renumbered. Blank lines, tables, links
// and code blocks stay as they are.
// Some Slack message boxes (reported with the desktop app) read the paste as strict Markdown, where a line break inside
// a paragraph is only a space and "•" is no list marker ("**제목**" and the "• …" lines under it became one line, 0.8.81),
// and paragraphs are put on consecutive lines without a gap (the blank lines between paragraphs disappeared, 0.8.82).
// So the whole message is kept as one Markdown paragraph: a blank line between two text lines becomes a line holding
// only a hard break ("\"), and every line that another text line follows ends with one. Slack's web and desktop boxes
// read both as line breaks and show no backslash. Code blocks, quotations and the lines around them are left as they
// are (Markdown would show the backslash there or pull the next line into the quotation): the line before a code
// fence or before a quotation starts, a closing fence, a blank line next to a fence or a quotation, and lines that
// already end with a backslash.
export function slackPasteText(text: string): string {
  let fenced = false;
  const indent = (s: string) => '\u2003'.repeat(Math.floor(s.replace(/\t/g, '  ').length / 2));
  const code: boolean[] = [];
  const lines = text.split('\n').map(line => {
    if (/^\s*```/.test(line)) { fenced = !fenced; code.push(true); return line; }
    code.push(fenced);
    if (fenced) return line;
    let m = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (m) return m[1] ? `**${m[1].replace(/^\*\*|\*\*$/g, '')}**` : line;
    m = line.match(/^(\s*)[-*+•]\s+(.*)$/);
    if (m) return `${indent(m[1])}• ${m[2]}`;
    m = line.match(/^(\s*)(\d+)([.)])\s+(.*)$/);
    if (m) return `${indent(m[1])}${m[2]}\\${m[3]} ${m[4]}`;
    return line;
  });
  const blank = (i: number) => !code[i] && !lines[i].trim();
  const quote = (i: number) => /^\s*>/.test(lines[i]);
  // A blank line between two text lines (neither code nor a quotation) becomes a hard-break line.
  const filled = lines.map((line, i) => {
    if (!blank(i)) return line;
    let a = i - 1; while (a >= 0 && blank(a)) a--;
    let b = i + 1; while (b < lines.length && blank(b)) b++;
    if (a < 0 || b >= lines.length || code[a] || code[b] || quote(a) || quote(b)) return line;
    return '\\';
  });
  return filled.map((line, i) => {
    const next = filled[i + 1];
    if (code[i] || next === undefined || !line.trim() || !next.trim() || /^\s*```/.test(next) || /\\$/.test(line)
      || (/^\s*>/.test(next) && !/^\s*>/.test(line))) {
      return line;
    }
    return `${line.replace(/\s+$/, '')}\\`;
  }).join('\n');
}

// The HTML the copy button puts next to slackPasteText. Slack's web and desktop boxes ignore it, but a phone's Slack app
// (and other rich-text boxes) paste the HTML: there the answer's <p> paragraphs became lines with no gap, so the blank
// lines between paragraphs disappeared (reported from a phone on 0.8.83). So the HTML has the same lines as the bot's
// message, in one <div>: each line ends with <br> and a blank line is an empty line, a heading is a bold line, items are
// "• " (an em space per two spaces of indent) and "1." lines, and bold, links and code spans stay. A code block is
// <pre> and a quotation <blockquote>; both are blocks, so no <br> follows them. One <p> per line was not used: Chromium
// editors then add a blank line between every two lines.
// A blank line holds one no-break space ("&nbsp;"): the iPhone clipboard held "<br><br>" correctly (0.8.84 paste check,
// iOS 18 Safari) and Apple's importer keeps it as an empty line, yet the Slack iOS app dropped every empty line. A line
// with a no-break space is not empty, and still looks blank. <div><br></div> per blank line was not used: it gives the
// same empty line in Apple's importer, and Chromium editors make it two.
export function slackPasteHtml(text: string): string {
  const indent = (s: string) => '\u2003'.repeat(Math.floor(s.replace(/\t/g, '  ').length / 2));
  const lines = text.split('\n');
  const parts: { html: string; block?: boolean }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i]);
      parts.push({ html: `<pre><code>${esc(body.join('\n'))}</code></pre>`, block: true });
      continue;
    }
    let m = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (m && m[1]) { parts.push({ html: `<strong>${inline(m[1].replace(/^\*\*|\*\*$/g, ''))}</strong>` }); continue; }
    m = line.match(/^(\s*)[-*+•]\s+(.*)$/);
    if (m) { parts.push({ html: `${indent(m[1])}• ${inline(m[2])}` }); continue; }
    m = line.match(/^(\s*)(\d+[.)])\s+(.*)$/);
    if (m) { parts.push({ html: `${indent(m[1])}${m[2]} ${inline(m[3])}` }); continue; }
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
