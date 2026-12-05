export function when(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
}
// A run's time in the run list and sent lines: month, day and time.
export const shortWhen = (seconds: number) => new Date(seconds * 1000).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export const clock = (at?: number | null) => at ? new Date(at * 1000).toLocaleTimeString('ko-KR', { hour12: false }) : '';
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
}
export function sameRepo(a: string, b: string): boolean {
  const norm = (v: string) => String(v || '').trim().replace(/^https?:\/\//, '').replace(/\.git$/, '').replace(/\/+$/, '').toLowerCase();
  return !!norm(a) && norm(a) === norm(b);
}
// A source's title without its "S001 — " prefix.
export const sourceTitle = (title: string) => title.replace(/^S\d+\s*[—-]\s*/, '');
// A source's observed note, one line per date, each line starting with its date: "2026-11-04 (reload 2026-11-05 a1;
// reload 2026-11-06 b2)" gives "2026-11-04", "2026-11-05 reload a1" and "2026-11-06 reload b2". The note splits at
// each comma, semicolon or full stop whose next few words hold a full date; a part without a date joins the line
// before it. Text after the closing bracket ("…). 2026-11-15 refresh") continues the note.
const DATED_PART = /[,;.]\s+(?=(?:[^\s,;.]+\s+){0,2}\d{4}-\d{2}-\d{2})/;
const DATE = /\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?/;
// Words ending in a separate Korean subject or object particle ("1115b1c 는").
const SUBJECT = /^(.*\S)\s+(?:은|는|이|가|을|를|도)$/;

function dateFirst(lines: string[], part: string) {
  const m = DATE.exec(part);
  if (!m) {
    lines[lines.length - 1] += ` ${part}`;
    return;
  }
  const before = part.slice(0, m.index).trim(), after = part.slice(m.index + m[0].length).trim();
  // "1115b1c 는 2026-11-04 관측" reads "2026-11-04 관측: 1115b1c" once the date leads: the subject goes after the verb.
  const subject = SUBJECT.exec(before);
  const joined = subject && after && !/^[:,;]/.test(after) ? `${after}: ${subject[1]}` : `${before} ${after}`;
  const rest = joined.replace(/\s+([:,;])/g, '$1').replace(/\s{2,}/g, ' ').replace(/^[\s:,;.]+/, '').trim();
  lines.push(rest ? `${m[0]} ${rest}` : m[0]);
}

export function observedLines(observed: string): string[] {
  const text = String(observed ?? '').trim();
  const head = /^(\d{4}-\d{2}-\d{2}\S*)\s*\(/.exec(text);
  if (!head) return text ? [text] : [];
  let depth = 0, end = -1;
  for (let i = head[0].length - 1; i < text.length && end < 0; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) end = i;
  }
  const note = end < 0 ? text.slice(head[0].length) : text.slice(head[0].length, end);
  const after = end < 0 ? '' : text.slice(end + 1).replace(/^[\s.,;]+/, '');
  const parts = [note, after].flatMap(part => part.split(DATED_PART)).map(s => s.trim()).filter(Boolean);
  const lines = [head[1]];
  parts.forEach(part => dateFirst(lines, part));
  return lines;
}
