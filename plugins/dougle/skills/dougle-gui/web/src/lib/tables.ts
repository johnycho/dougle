// Tables on a phone: a column keeps a minimum width (app.css and the magazine's phone view) so a label or a short
// phrase does not wrap word by word; when the columns together are wider than the screen the table scrolls sideways
// inside its own box, its cut-off right edge showing there is more (no line of text says so). This file marks what
// CSS cannot see by itself.

// A column whose every cell is a short value ("#", "①", "1", "14:36", "SKU") stays as narrow as its text, on one line.
export const NARROW_ATTR = 'data-dougle-narrow';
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

// Every table under `root`, once.
export function fitTables(root: ParentNode) {
  root.querySelectorAll('table').forEach(table => {
    if (table.hasAttribute('data-dougle-columns')) return;
    markColumns(table);
    table.setAttribute('data-dougle-columns', '');
  });
}
