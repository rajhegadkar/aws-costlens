/**
 * v3.2.6: one CSV cell encoder for the server exports and the browser exports.
 *
 * - Every text cell is quoted and embedded quotes are doubled, so names with commas or quotes
 *   (department names, AWS resource names) cannot shift columns.
 * - Text that a spreadsheet would run as a formula (=, +, -, @, tab, CR at the start) gets a leading
 *   apostrophe (CSV/formula injection; resource names and tags come from AWS and can be set by anyone
 *   with write access to the account).
 * - Plain numbers stay numbers. Before, a negative amount such as a credit ("-12.50") or a decrease
 *   ("-5.2%") was exported as the text "'-12.50", so spreadsheet totals ignored it.
 */
const PLAIN_NUMBER = /^[-+]?\d+(?:,\d{3})*(?:\.\d+)?%?$/;
const FORMULA_START = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '0';
  }
  let str = String(value ?? '');
  if (!PLAIN_NUMBER.test(str) && FORMULA_START.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}
