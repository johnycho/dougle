export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

// ---- markdown (safe subset) ---------------------------------------------
export function linkTarget(href: string): { href: string; external?: boolean } | null {
  if (/^https?:\/\//i.test(href)) return { href, external: true };
  const clean = href.split('#')[0];
  let m = clean.match(/(?:^|\/)sources\/([A-Za-z0-9._-]+)\.md$/);
  if (m) return { href: `#/source/${encodeURIComponent(m[1])}` };
  m = clean.match(/(?:^|\/)(?:knowledge|topics)\/([A-Za-z0-9._-]+)\.md$/) || clean.match(/^([A-Za-z0-9._-]+)\.md$/);
  if (m) return { href: `#/topic/${encodeURIComponent(m[1])}` };
  return null;
}
export function inline(text: string): string {
  const codes: string[] = [];
  let out = esc(text).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_all, label, href) => {
    const target = linkTarget(href.replace(/&amp;/g, '&'));
    if (!target) return label;
    return target.external
      ? `<a href="${esc(target.href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
      : `<a href="${target.href}">${label}</a>`;
  });
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_all, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}
// The answer as HTML for the inside of one `.md` box. Everything from the text is escaped; only this subset becomes markup.
export function markdownBody(src: string | null | undefined): string {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const signedReply = /^안녕하세요[.,] /.test(lines[0]) && lines[lines.length - 1] === '**✦ dougle**';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { const n = Math.min(heading[1].length + 1, 4); out.push(`<h${n}>${inline(heading[2])}</h${n}>`); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r: string) => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      const [head, ...rest] = body;
      out.push('<table><thead><tr>' + cells(head).map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rest.map(r => '<tr>' + cells(r).map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      // A change between numbered and bulleted items starts a new list, as Slack shows it.
      while (i < lines.length && (ordered ? /^\s*\d+\.\s+/ : /^\s*[-*]\s+/).test(lines[i])) {
        const item = [lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, '')];
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) item.push(lines[i++].trim());
        items.push(`<li>${signedReply ? item.map(inline).join('<br>') : inline(item.join(' '))}</li>`);
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${inline(quote.join(' '))}</blockquote>`);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*\||\s*([-*]|\d+\.)\s|>)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    out.push(`<p>${para.map(inline).join('<br>')}</p>`);
  }
  return out.join('');
}
export const markdown = (src: string | null | undefined) => `<div class="md">${markdownBody(src)}</div>`;

// Table cells wrap only between words. A short word joined by - / . : · or opening a bracket (package name, commit,
// date, "검수·검품", "철회(withdrawn)") would otherwise break after its hyphen or slash or before its bracket, so it is kept
// whole; a longer one (repo path) may break there, and one longer than 30 characters (URL) anywhere, instead of
// widening the table.
const JOINED = /\S[-/.:·(]\S/;
export const TOKEN_TEXT = /\S{31,}|\S[-/.:·(]\S/;
export type TokenPart = { text: string; cls: '' | 'long' | 'nowrap' };
export function tokenParts(text: string): TokenPart[] {
  if (!TOKEN_TEXT.test(text)) return [{ text, cls: '' }];
  return text.split(/(\s+)/).map(word => ({
    text: word,
    cls: word.length > 30 ? 'long' : word.length <= 20 && JOINED.test(word) ? 'nowrap' : '',
  }));
}
// The same rule for the cells of tables drawn from HTML (an answer's Markdown table), done once per cell.
export function keepTokens(root: Element) {
  root.querySelectorAll('table td:not([data-tokens]), table th:not([data-tokens])').forEach(cell => {
    (cell as HTMLElement).dataset.tokens = '';
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let n: Node | null; (n = walker.nextNode());) {
      const t = n as Text;
      if (TOKEN_TEXT.test(t.data) && !t.parentElement?.closest('.nowrap, .long')) nodes.push(t);
    }
    nodes.forEach(n => {
      n.replaceWith(...tokenParts(n.data).map(({ text, cls }) => {
        if (!cls) return document.createTextNode(text);
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text;
        return span;
      }));
    });
  });
}
