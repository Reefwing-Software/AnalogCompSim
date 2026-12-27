// The bill of materials as text and as PDF. The CSV, which JLCPCB reads, is in board.ts.
import { type Line, type Placed, partsList } from './board';
import { CHECKED } from './parts';

export type Bom = { name: string; lines: Line[]; quantity: number };
export const bomOf = (board: { name: string; parts: Placed[] }): Bom => ({ name: board.name, lines: partsList(board), quantity: board.parts.length });

const TITLES = ['Qty', 'Value', 'Manufacturer part', 'Maker', 'Package', 'LCSC part', 'LCSC stock', 'Reference'] as const;
const RIGHT = new Set([0, 6]);
const cells = ({ refs, part }: Line) => [`${refs.length}`, part.value, part.mpn, part.maker, part.footprint, part.lcsc, `${part.stock}`, refs.join(', ')];
const summary = ({ lines, quantity }: Bom) => [`${quantity} parts, ${lines.length} different.`, `Stock was checked on ${CHECKED}. Check it again when you order.`];
/** Breaks a list at spaces, so that each line fits. A word that is too long gets a line of its own. */
function wrap(text: string, fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && fits(longer)) lines[lines.length - 1] = longer; else lines.push(word);
  }
  return lines;
}

/** Columns that line up in a font with letters of one width. */
export function bomText(bom: Bom): string {
  const rows = bom.lines.map(cells), last = TITLES.length - 1, length = (t: string) => [...t].length;
  const widths = TITLES.map((title, i) => Math.max(length(title), ...rows.map((r) => length(r[i]))));
  const line = (row: readonly string[]) => row.map((t, i) => { const gap = ' '.repeat(i === last ? 0 : widths[i] - length(t)); return RIGHT.has(i) ? gap + t : t + gap; }).join('  ').trimEnd();
  const indent = ' '.repeat(widths.slice(0, last).reduce((a, b) => a + b + 2, 0));
  const body = rows.flatMap((r) => { const [first, ...more] = wrap(r[last], (t) => length(t) <= 40); return [line([...r.slice(0, last), first]), ...more.map((t) => indent + t)]; });
  const head = `${bom.name}: bill of materials`;
  return [head, '='.repeat(length(head)), '', line(TITLES), line(TITLES.map((title, i) => '-'.repeat(i === last ? title.length : widths[i]))), ...body, '', ...summary(bom), ''].join('\r\n');
}

// ---- PDF. It uses the fonts that every reader has, so the file is small and its text can be selected and copied.

// Widths of the characters from space to ~, in thousandths of the size.
const REGULAR = '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584'.split(' ').map(Number);
const BOLD = '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584'.split(' ').map(Number);
const OMEGA = 768, OTHER = 556;
/** Characters that the text fonts hold, which are those of Latin-1. A letter with another accent loses it, and the rest become a question mark. */
const latin = (text: string) => [...text.replace(/[−–—]/g, '-').replace(/μ/g, 'µ').replace(/\u2126/g, 'Ω')].map((c) => {
  if (c === 'Ω' || /[ -~\u00a1-\u00ff]/.test(c)) return c;
  const plain = c.normalize('NFKD').replace(/\p{M}/gu, '');
  return /^[ -~]+$/.test(plain) ? plain : '?';
}).join('');
const widthOf = (text: string, size: number, bold = false) => ([...latin(text)].reduce((sum, c) => sum + (c === 'Ω' ? OMEGA : (bold ? BOLD : REGULAR)[c.charCodeAt(0) - 32] ?? OTHER), 0) * size) / 1000;
const quoted = (text: string) => `(${[...text].map((c) => (/[()\\]/.test(c) ? `\\${c}` : c > '~' ? `\\${c.charCodeAt(0).toString(8)}` : c)).join('')})`;
/** Commands that write a line of text. The text fonts have no Ω, so it comes from the Symbol font, where it is a W. */
function write(text: string, x: number, y: number, size: number, bold = false): string {
  const runs = latin(text).split(/(Ω)/).filter(Boolean).map((run) => (run === 'Ω' ? `/F3 ${size} Tf (W) Tj` : `/F${bold ? 2 : 1} ${size} Tf ${quoted(run)} Tj`));
  return `BT ${x.toFixed(2)} ${y.toFixed(2)} Td ${runs.join(' ')} ET`;
}

const PAGE = { width: 842, height: 595, margin: 36 }, SIZE = 8.5, LEADING = 11, GAP = 10;
/** A4 pages on their side. */
export function bomPdf(bom: Bom): Uint8Array<ArrayBuffer> {
  const rows = bom.lines.map(cells), last = TITLES.length - 1, right = PAGE.width - PAGE.margin;
  const widths = TITLES.map((title, i) => Math.max(widthOf(title, SIZE, true), ...(i === last ? [] : rows.map((r) => widthOf(r[i], SIZE)))));
  const lefts = widths.map((_, i) => PAGE.margin + widths.slice(0, i).reduce((a, b) => a + b + GAP, 0));
  const place = (text: string, i: number, y: number, bold = false) => write(text, RIGHT.has(i) ? lefts[i] + widths[i] - widthOf(text, SIZE, bold) : lefts[i], y, SIZE, bold);
  const rule = (y: number, grey: number) => `${grey} G 0.5 w ${PAGE.margin} ${y.toFixed(2)} m ${right} ${y.toFixed(2)} l S`;

  const pages: string[][] = [];
  let y = 0;
  const start = () => {
    pages.push([]);
    y = PAGE.height - PAGE.margin - 12;
    if (pages.length === 1) {
      pages[0].push(...wrap(`${bom.name}: bill of materials`, (t) => widthOf(t, 16, true) <= right - PAGE.margin).map((t, i) => { if (i) y -= 20; return write(t, PAGE.margin, y, 16, true); }));
      y -= 18;
      pages[0].push(write(summary(bom).join(' '), PAGE.margin, y, SIZE));
      y -= 24;
    }
    pages.at(-1)!.push(...TITLES.map((t, i) => place(t, i, y, true)), rule(y - 4, 0));
    y -= LEADING + 5;
  };
  start();
  for (const row of rows) {
    const refs = wrap(row[last], (t) => widthOf(t, SIZE) <= right - lefts[last]);
    let first = true;
    while (refs.length) {
      const room = Math.floor((y - PAGE.margin - 14) / LEADING) + 1;
      // A line of the list stays whole, unless it is longer than a page.
      if (room < Math.min(refs.length, 20)) { start(); continue; }
      const now = refs.splice(0, room), page = pages.at(-1)!;
      if (first) page.push(...row.slice(0, last).map((t, i) => place(t, i, y)));
      now.forEach((t, k) => page.push(place(t, last, y - k * LEADING)));
      y -= now.length * LEADING;
      first = false;
    }
    pages.at(-1)!.push(rule(y + 7, 0.85));
    y -= 5;
  }
  pages.forEach((page, i) => { const text = `Page ${i + 1} of ${pages.length}`; page.push(write('Made with AnalogCompSim', PAGE.margin, PAGE.margin - 10, 7.5), write(text, right - widthOf(text, 7.5), PAGE.margin - 10, 7.5)); });

  // Objects 1 to 6 are the catalogue, the page list, the three fonts and the title. Then each page has two.
  const font = (name: string, encoding = '/Encoding /WinAnsiEncoding ') => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} ${encoding}>>`;
  const title = [...`${bom.name}: bill of materials`].flatMap((c) => Array.from({ length: c.length }, (_, k) => c.charCodeAt(k).toString(16).padStart(4, '0'))).join('');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${7 + 2 * i} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    font('Helvetica'), font('Helvetica-Bold'), font('Symbol', ''), `<< /Title <feff${title}> /Producer (AnalogCompSim) >>`,
    ...pages.flatMap((page, i) => {
      const content = page.join('\n');
      return [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${8 + 2 * i} 0 R >>`, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
    }),
  ];
  // Everything is ASCII, so a position in the text is a position in the file.
  let file = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const from = file.length; file += `${i + 1} 0 obj\n${o}\nendobj\n`; return from; }), table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${`${n}`.padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return new TextEncoder().encode(file) as Uint8Array<ArrayBuffer>;
}
