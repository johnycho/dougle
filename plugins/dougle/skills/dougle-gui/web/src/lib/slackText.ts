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
export function withSignature(text: string): string {
  const body = text.trim();
  if (/(^|\n)[*_\s]*✦ dougle[*_\s]*$/.test(body)) return body;
  return body ? `${body}\n\n${SIGNATURE}` : body;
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
// Some Slack message boxes (seen with the desktop app) read the paste as strict Markdown, where a line break inside a
// paragraph is only a space and "•" is no list marker: "**제목**" and the "• …" lines under it became one line. So
// every line that another text line follows ends with a Markdown hard break ("\"), which Slack's web box also reads
// as a line break and does not show. The line before a code fence or before a quotation starts, where Markdown
// would show the backslash, a closing fence, and lines that already end with one are left as they are.
export function slackPasteText(text: string): string {
  let fenced = false;
  const indent = (s: string) => '\u2003'.repeat(Math.floor(s.replace(/\t/g, '  ').length / 2));
  const lines = text.split('\n').map(line => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return line; }
    if (fenced) return line;
    let m = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (m) return m[1] ? `**${m[1].replace(/^\*\*|\*\*$/g, '')}**` : line;
    m = line.match(/^(\s*)[-*+•]\s+(.*)$/);
    if (m) return `${indent(m[1])}• ${m[2]}`;
    m = line.match(/^(\s*)(\d+)([.)])\s+(.*)$/);
    if (m) return `${indent(m[1])}${m[2]}\\${m[3]} ${m[4]}`;
    return line;
  });
  fenced = false;
  return lines.map((line, i) => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return line; }
    const next = lines[i + 1];
    if (fenced || next === undefined || !line.trim() || !next.trim() || /^\s*```/.test(next) || /\\$/.test(line)
      || (/^\s*>/.test(next) && !/^\s*>/.test(line))) {
      return line;
    }
    return `${line.replace(/\s+$/, '')}\\`;
  }).join('\n');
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
