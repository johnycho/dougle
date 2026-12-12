// A word-level comparison of an original text and its proposed replacement, for showing both side by side with the
// removed words marked in the original and the added ones in the proposal. Words, runs of spaces and single
// punctuation marks are the units, so a Korean word with its particle changes as one piece.
export interface Piece { text: string; kind: 'same' | 'del' | 'ins' }

const UNIT = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
// Past this many units on either side the table would be too large; the whole text is then marked as changed.
const MAX_UNITS = 1500;

const split = (text: string) => text.match(UNIT) || [];

function push(list: Piece[], text: string, kind: Piece['kind']) {
  const last = list[list.length - 1];
  if (last && last.kind === kind) last.text += text;
  else list.push({ text, kind });
}

export function diffWords(before: string, after: string): { before: Piece[]; after: Piece[] } {
  const a = split(before);
  const b = split(after);
  if (a.length > MAX_UNITS || b.length > MAX_UNITS) {
    return { before: before ? [{ text: before, kind: 'del' }] : [], after: after ? [{ text: after, kind: 'ins' }] : [] };
  }
  // Longest common subsequence lengths from the end, then one walk from the start.
  const cols = b.length + 1;
  const lcs = new Uint16Array((a.length + 1) * cols);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * cols + j] = a[i] === b[j] ? lcs[(i + 1) * cols + j + 1] + 1 : Math.max(lcs[(i + 1) * cols + j], lcs[i * cols + j + 1]);
    }
  }
  const out = { before: [] as Piece[], after: [] as Piece[] };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push(out.before, a[i], 'same'); push(out.after, b[j], 'same'); i++; j++; }
    else if (lcs[(i + 1) * cols + j] >= lcs[i * cols + j + 1]) push(out.before, a[i++], 'del');
    else push(out.after, b[j++], 'ins');
  }
  while (i < a.length) push(out.before, a[i++], 'del');
  while (j < b.length) push(out.after, b[j++], 'ins');
  return out;
}
