import { describe, expect, test } from 'vitest';
import { hasBoard, makeBoard, partsList } from '../src/board';
import { bomOf, bomPdf, bomText } from '../src/bom';
import { type Block, newBlock } from '../src/block';
import { partTotals, partsOf } from '../src/circuit';
import { boardProblem, makeCircuitBoard } from '../src/circuitBoard';
import { CELLS } from '../src/cells';
import { CROSSBARS } from '../src/crossbar';
import { aboutPart, detailsOf, ownerName, partCounts, usesOf } from '../src/details';
import { parseFalstad } from '../src/falstad';
import { LAMPS, MIXED } from '../src/lamps';
import { NETWORKS } from '../src/networks';
import { NEURAL } from '../src/neurons';
import { EXAMPLES, type Project } from '../src/project';
import { REFLEXES } from '../src/reflexes';
import { blocksOf } from '../src/schematic';

const all: [string, Project][] = Object.entries({ ...EXAMPLES, ...MIXED, ...REFLEXES, ...NEURAL, ...NETWORKS, ...CELLS, ...CROSSBARS });
const boardOf = (p: Project) => (p.schematic ? makeCircuitBoard(p) : makeBoard(p));

describe('part details', () => {
  test.each(all)('%s: every line of the parts lists has its components, which are on the board', (_, project) => {
    const uses = usesOf(project), blocks: Block[] = project.schematic ? blocksOf(project.schematic) : project.blocks, onBoard = new Map(boardOf(project).parts.map((q) => [q.ref, q.part.lcsc]));
    expect(uses.problem).toBeNull();
    for (const [group, count] of partTotals(blocks)) expect(detailsOf(uses, { title: group, group, inBlock: true }).flatMap((l) => l.uses), group).toHaveLength(count);
    for (const [group, count] of project.schematic ? partCounts(project.schematic) : []) {
      const found = detailsOf(uses, { title: group, group, inBlock: false }).flatMap((l) => l.uses);
      expect(new Set(found.map((u) => u.owner)).size, group).toBe(count);
    }
    for (const b of blocks) for (const [name] of partsOf(b)) {
      const lines = detailsOf(uses, { title: name, owner: b.id, slots: name.split(', ') });
      expect(lines.length, `${b.name} ${name}`).toBeGreaterThan(0);
      for (const { uses: mine } of lines) for (const u of mine) expect(u.role).toContain(b.name);
    }
    for (const u of uses.uses) { expect(onBoard.get(u.ref!)).toBe(u.part.lcsc); expect(ownerName(project, u.owner)).not.toBe(''); }
  });
  test('every component of every example has a description', () => {
    for (const [, p] of all) for (const { part } of partsList(boardOf(p))) expect(aboutPart(part), `${part.lcsc} ${part.mpn}`).not.toBe('');
  });
  test('a design that cannot become a board says why, and still has the components of its blocks', () => {
    const lamps = MIXED[LAMPS], broken: Project = { ...lamps, schematic: { ...lamps.schematic!, parts: lamps.schematic!.parts.map((p) => (p.type === 'resistor' ? { ...p, to: [p.to[0] + 8, p.to[1] + 8] } : p)) } };
    const uses = usesOf(broken), amps = detailsOf(uses, { title: '', group: 'Op amp sections', inBlock: true });
    expect(uses.problem).toBe(boardProblem(broken));
    expect(uses.problem).toMatch(/at an angle/);
    expect(amps.map((l) => [l.part.mpn, l.uses.map((u) => u.ref)])).toEqual([['TL072CDR', [null, null, null]]]);
    const alone: Project = { name: 'x', partSet: 0, probes: [], blocks: [], wires: [], schematic: parseFalstad('$ 1 0.000005 10 50 5 43\nr 0 0 40 80 0 1000\n').schematic };
    expect(usesOf(alone).uses).toEqual([]);
  });
});

/** The text of a PDF that `bomPdf` made, page by page, after a check of its table of positions. */
function readPdf(bytes: Uint8Array): string[] {
  const file = new TextDecoder('latin1').decode(bytes), from = Number(/startxref\n(\d+)/.exec(file)![1]);
  expect(file.slice(from, from + 4)).toBe('xref');
  [...file.slice(from).matchAll(/^(\d{10}) 00000 n $/gm)].forEach((m, i) => expect(file.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)).toBe(true));
  return [...file.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)].map(([, length, content]) => {
    expect(content).toHaveLength(Number(length));
    for (const [, x, y] of content.matchAll(/BT ([-\d.]+) ([-\d.]+) Td/g)) { expect(Number(x)).toBeGreaterThanOrEqual(36); expect(Number(x)).toBeLessThan(806); expect(Number(y)).toBeGreaterThan(20); expect(Number(y)).toBeLessThan(560); }
    return content.split('\n').filter((l) => l.startsWith('BT')).map((l) => [...l.matchAll(/\/F(\d) [\d.]+ Tf \(((?:\\.|[^\\)])*)\)/g)].map(([, font, t]) => (font === '3' ? 'Ω' : t.replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1'))).join('')).join('\n');
  });
}

describe('bill of materials', () => {
  test.each(all)('%s: text and PDF name every part', (_, project) => {
    const bom = bomOf(boardOf(project)), text = bomText(bom), pdf = readPdf(bomPdf(bom)).join('\n');
    expect(bom.lines.reduce((n, l) => n + l.refs.length, 0)).toBe(bom.quantity);
    for (const { refs, part } of bom.lines) {
      for (const out of [text, pdf]) for (const t of [part.value, part.mpn, part.maker, part.footprint, part.lcsc]) expect(out).toContain(t);
      for (const ref of refs) { expect(text).toMatch(new RegExp(`\\b${ref}\\b`)); expect(pdf).toMatch(new RegExp(`\\b${ref}\\b`)); }
    }
  });
  test('the columns of the text line up', () => {
    const lines = bomText(bomOf(boardOf(EXAMPLES['Lorenz attractor']))).split('\r\n'), head = lines.find((l) => l.startsWith('Qty'))!, at = head.indexOf('LCSC part');
    const rows = lines.filter((l) => /^ *\d+  /.test(l));
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) expect(row.slice(at)).toMatch(/^C\d+ /);
  });
  test('a long list goes on to more pages, with headings on each', () => {
    const blocks = Array.from({ length: 400 }, (_, i) => newBlock('inverter', `b${i}`, `Inverter ${i}`, 0, 0)), project: Project = { name: 'Größe ≈ 5 (test) \\ 模', partSet: 0, probes: [], blocks, wires: [] };
    expect(hasBoard(project)).toBe(true);
    const pages = readPdf(bomPdf(bomOf(makeBoard(project))));
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((p, i) => { expect(p).toContain('Manufacturer part'); expect(p).toContain(`Page ${i + 1} of ${pages.length}`); });
    expect(pages[0]).toContain('Größe ? 5 (test) \\ ?: bill of materials');
    expect(pages.join('\n')).toMatch(/\bR800\b/);
  });
});
