// Tables on a phone: a column keeps a minimum width (app.css and the magazine's phone view) so a label or a short
// phrase does not wrap word by word; when the columns together are wider than the screen the table scrolls sideways
// inside its own box, with a line above it saying so. This file marks what CSS cannot see by itself.

// A column whose every cell is a short value ("#", "①", "1", "14:36", "SKU") stays as narrow as its text, on one line.
export const NARROW_ATTR = 'data-dougle-narrow';
// A table wider than its box (it scrolls sideways).
export const WIDE_ATTR = 'data-dougle-wide';
export const HINT_CLASS = 'dougle-table-hint';
export const HINT_TEXT = '↔ 표를 옆으로 밀어 나머지 칸을 볼 수 있습니다';
const SHORT = 5;

const chars = (cell: Element) => Array.from((cell.textContent || '').trim()).length;

export function markColumns(table: HTMLTableElement) {
  const rows = Array.from(table.rows);
  const columns = Math.max(0, ...rows.map(r => r.cells.length));
  for (let i = 0; i < columns; i++) {
    const cells = rows.map(r => r.cells[i]).filter((c): c is HTMLTableCellElement => !!c && c.colSpan === 1);
    const narrow = cells.length > 0 && cells.every(c => chars(c) <= SHORT);
    cells.forEach(c => c.toggleAttribute(NARROW_ATTR, narrow));
  }
}

// The line above a table that scrolls sideways, put in or taken out as the width changes.
export function markWide(table: HTMLTableElement) {
  const wide = table.scrollWidth > table.clientWidth + 1;
  table.toggleAttribute(WIDE_ATTR, wide);
  const before = table.previousElementSibling;
  const hint = before && before.classList.contains(HINT_CLASS) ? before : null;
  if (wide && !hint) {
    const line = (table.ownerDocument || document).createElement('div');
    line.className = HINT_CLASS;
    line.setAttribute('aria-hidden', 'true');
    line.textContent = HINT_TEXT;
    table.before(line);
  } else if (!wide && hint) hint.remove();
}

// Every table under `root`: columns once, the sideways scroll again on each call (after a resize).
export function fitTables(root: ParentNode) {
  root.querySelectorAll('table').forEach(table => {
    if (!table.hasAttribute('data-dougle-columns')) {
      markColumns(table);
      table.setAttribute('data-dougle-columns', '');
    }
    markWide(table);
  });
}
