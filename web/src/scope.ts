// Draws the scope: traces against time, or one block against another.
import type { Level } from '../../engine/js/engine.mjs';
import { engineering } from './circuit';
import { FONT, FULL_SCALE, GLOW, type Pen, label, line, volts } from './draw';
import type { Project } from './project';
import type { Row, Run } from './runner';
import { hasBlocks, netTitle, voltageRange } from './schematic';
import type { Theme } from './theme';

/** `error` shows the component circuit minus the ideal one. */
export type Compare = Level | 'both' | 'error';
export type ScopeOptions = { compare: Compare; xy: boolean; window: number; hover?: number | null; print?: boolean };

const minus = (v: number) => (v < 0 ? `−${-v}` : `${v}`);
const small = (v: number) => `${v < 0 ? '−' : '+'}${engineering(Math.abs(v), 'V')}`;
/** The next 1, 2 or 5 times a power of ten. */
function niceAbove(v: number) {
  const power = 10 ** Math.floor(Math.log10(Math.max(v, 1e-6)) + 1e-9);
  return [1, 2, 5, 10].map((k) => k * power).find((k) => k >= v * 0.999)!;
}
/** Keeps the lowest and highest row of each of `columns` groups, which looks the same as drawing every row and is far quicker. */
function thinned(rows: Row[], columns: number, value: (r: Row) => number): Row[] {
  const size = rows.length / columns;
  if (size <= 2) return rows;
  const kept: Row[] = [];
  for (let k = 0; k < columns; ++k) {
    const from = Math.floor(k * size), to = Math.floor((k + 1) * size);
    let low = from, high = from, gap = -1;
    for (let i = from; i < to; ++i) {
      const v = value(rows[i]);
      if (Number.isNaN(v)) gap = i; else { if (!(v >= value(rows[low]))) low = i; if (!(v <= value(rows[high]))) high = i; }
    }
    kept.push(...[...new Set([low, high, gap])].filter((i) => i >= 0).sort((a, b) => a - b).map((i) => rows[i]));
  }
  if (kept.at(-1) !== rows.at(-1)) kept.push(rows.at(-1)!);
  return kept;
}
const DASHES = [[], [8, 4], [2, 3], [10, 3, 2, 3]];

export function drawScope(g: Pen, left: number, top: number, width: number, height: number, p: Project, run: Run, t: Theme, { compare, xy, window, hover = null, print = false }: ScopeOptions) {
  const s = p.schematic;
  // Signals of blocks share the range of ±10 V, and so an axis.
  if (s && !hasBlocks(s)) return drawLanes(g, left, top, width, height, p, run, t, window, hover);
  const probes = s ? p.probes.map((net) => ({ name: netTitle(s, net), column: run.column(net) })).filter((q) => q.column >= 0) : p.probes.flatMap((id) => { const b = p.blocks.find((q) => q.id === id); return b ? [{ name: b.name, column: run.column(id) }] : []; });
  const error = compare === 'error', levels: Level[] = compare === 'both' ? ['ideal', 'component'] : [error ? 'component' : compare];
  const value = (r: Row, level: Level, column: number) => (error ? r.component[column] - r.ideal[column] : r[level][column]);
  const end = Math.max(run.time, window), start = end - window;
  const rows = run.rows.filter((r) => r.t >= start - 1e-9), last = rows.at(-1);
  // The error has a scale of its own, as it is usually far smaller than the signals.
  const largest = error ? rows.reduce((most, r) => probes.reduce((m, q) => Math.max(m, Math.abs(value(r, 'component', q.column)) || 0), most), 0) : 0;
  const scale = error ? niceAbove(largest) : FULL_SCALE, edge = 1.08 * scale;
  const clamp = (v: number) => Math.max(-edge, Math.min(edge, v));
  g.save();
  g.lineJoin = 'round';
  if (!probes.length) {
    label(g, `Select a ${s ? 'part' : 'block'} and choose Show in scope.`, left + width / 2, top + height / 2, { colour: t.dim, size: 15 });
    g.restore();
    return;
  }

  const trace = (list: Row[], x: (r: Row) => number, y: (r: Row) => number) => {
    let drawing = false;
    g.beginPath();
    for (const r of list) {
      const a = x(r), b = y(r);
      if (Number.isNaN(a) || Number.isNaN(b)) { drawing = false; continue; }
      if (drawing) g.lineTo(a, b); else g.moveTo(a, b);
      drawing = true;
    }
    // A wide faint line under each trace, like the glow of a tube.
    if (t.glow) { const { lineWidth, globalAlpha } = g; for (const [wide, part] of GLOW) { g.lineWidth = wide; g.globalAlpha = t.glow * part * globalAlpha; g.stroke(); } g.lineWidth = lineWidth; g.globalAlpha = globalAlpha; }
    g.stroke();
    g.setLineDash([]);
  };

  if (xy && !error && probes.length > 1) {
    const [a, b] = probes, size = Math.min(width - 90, height - 34), x0 = left + (width - size) / 2, y0 = top + 6;
    const x = (v: number) => x0 + (size * (v + 10.8)) / 21.6, y = (v: number) => y0 + (size * (10.8 - v)) / 21.6;
    g.strokeStyle = t.grid; g.lineWidth = 1;
    for (let v = -10; v <= 10; v += 5) { line(g, [[x(v), y0], [x(v), y0 + size]]); line(g, [[x0, y(v)], [x0 + size, y(v)]]); }
    levels.forEach((level, i) => {
      g.strokeStyle = g.fillStyle = t.traces[levels.length > 1 ? 1 - i : 0];
      g.lineWidth = 2.2;
      g.setLineDash(levels.length > 1 && level === 'ideal' ? [7, 5] : []);
      trace(rows, (r) => x(clamp(r[level][a.column])), (r) => y(clamp(r[level][b.column])));
      if (last) { g.beginPath(); g.arc(x(clamp(last[level][a.column])), y(clamp(last[level][b.column])), 5, 0, 7); g.fill(); }
    });
    label(g, `${a.name} (V)`, x0 + size / 2, y0 + size + 15, { colour: t.dim, size: 14 });
    g.translate(x0 - 16, y0 + size / 2);
    g.rotate(-Math.PI / 2);
    label(g, `${b.name} (V)`, 0, 0, { colour: t.dim, size: 14 });
    g.restore();
    return;
  }

  const x0 = left + (error ? 62 : 42), x1 = left + width - 16, y0 = top + 26, y1 = top + height - 26;
  const x = (time: number) => x0 + ((x1 - x0) * (time - start)) / window, y = (v: number) => y0 + ((y1 - y0) * (edge - v)) / (2 * edge);
  g.lineWidth = 1;
  for (let v = -scale; v <= scale * 1.01; v += scale / 2) {
    g.strokeStyle = v ? t.grid : t.dim;
    line(g, [[x0, y(v)], [x1, y(v)]]);
    label(g, error ? (v ? small(v).replace('+', '') : '0') : minus(v) + (v === 10 ? ' V' : ''), x0 - 6, y(v), { align: 'right', colour: t.dim });
  }
  const tick = window / 4;
  for (let k = Math.ceil(start / tick - 1e-6); k * tick <= end + 1e-9; ++k) {
    const at = x(k * tick), text = `${Number((k * tick * 1e3).toFixed(1))} ms`;
    g.strokeStyle = t.grid;
    line(g, [[at, y0], [at, y1]]);
    label(g, text, Math.min(at, x1 - 4), y1 + 14, { colour: t.dim, align: at > x1 - 30 ? 'right' : 'center' });
  }
  probes.forEach(({ column }, i) => {
    for (const level of levels) {
      g.strokeStyle = t.traces[i];
      g.lineWidth = 2.2;
      g.globalAlpha = levels.length > 1 && level === 'ideal' ? 0.75 : 1;
      g.setLineDash(levels.length > 1 ? (level === 'ideal' ? [7, 5] : []) : print ? DASHES[i] : []);
      trace(thinned(rows, Math.floor((x1 - x0) * 2), (r) => value(r, level, column)), (r) => x(r.t), (r) => y(clamp(value(r, level, column))));
      g.globalAlpha = 1;
    }
  });

  let read = last;
  if (hover !== null && hover >= x0 && hover <= x1) {
    const time = start + ((hover - x0) / (x1 - x0)) * window;
    const nearest = rows.findLast((r) => r.t <= time + 1e-9);
    if (nearest) {
      read = nearest;
      g.strokeStyle = t.dim; g.lineWidth = 1;
      line(g, [[x(read.t), y0], [x(read.t), y1]]);
      label(g, `${(read.t * 1e3).toFixed(2)} ms`, Math.max(x0 + 34, Math.min(x1 - 34, x(read.t))), y1 - 10, { colour: t.ink });
    }
  }
  const titles = probes.map(({ name, column }, i) => {
    const v = (read && value(read, levels.at(-1)!, column)) || 0;
    if (read) { g.fillStyle = t.traces[i]; g.beginPath(); g.arc(x(read.t), y(clamp(v)), 4.5, 0, 7); g.fill(); }
    if (!error) return `${name}  ${volts(v)}`;
    const rms = Math.sqrt(rows.reduce((sum, r) => sum + (value(r, 'component', column) || 0) ** 2, 0) / (rows.length || 1));
    return `${name}  ${small(v)}, rms ${engineering(rms, 'V')}`;
  });
  // Titles that are too wide for the scope get smaller together, so that none is cut off.
  const gap = 22;
  g.font = `600 14px ${FONT}`;
  const wide = titles.reduce((sum, text) => sum + g.measureText(text).width + gap, -gap);
  const size = 14 * Math.min(1, (x1 - x0) / wide);
  let at = x0;
  titles.forEach((text, i) => {
    label(g, text, at, top + 11, { align: 'left', weight: 600, size, colour: t.traces[i] });
    at += g.measureText(text).width + (gap * size) / 14;
  });
  if ((error || levels.length > 1) && at + 230 < x1) label(g, error ? 'Components minus ideal.' : 'Dashed: ideal. Solid: components.', x1, top + 11, { align: 'right', colour: t.dim });
  g.restore();
}

/** Traces of a schematic, one above the other, because logic levels would hide each other on a shared axis. */
function drawLanes(g: Pen, left: number, top: number, width: number, height: number, p: Project, run: Run, t: Theme, window: number, hover: number | null) {
  const probes = p.probes.map((net) => ({ name: netTitle(p.schematic!, net), column: run.column(net) })).filter((q) => q.column >= 0);
  if (!probes.length) return label(g, 'Select a part and choose Show in scope.', left + width / 2, top + height / 2, { colour: t.dim, size: 15 });
  const [lowest, highest] = voltageRange(p.schematic!), room = (highest - lowest) * 0.12, low = lowest - room, high = highest + room;
  const end = Math.max(run.time, window), start = end - window, rows = run.rows.filter((r) => r.t >= start - 1e-9), last = rows.at(-1);
  const x0 = left + 42, x1 = left + width - 16, y0 = top + 2, y1 = top + height - 22, lane = (y1 - y0) / probes.length, title = Math.min(17, lane * 0.4);
  const x = (time: number) => x0 + ((x1 - x0) * (time - start)) / window;
  g.save();
  g.lineJoin = 'round';
  g.lineWidth = 1;
  const tick = window / 4;
  for (let k = Math.ceil(start / tick - 1e-6); k * tick <= end + 1e-9; ++k) {
    const at = x(k * tick);
    g.strokeStyle = t.grid;
    line(g, [[at, y0], [at, y1]]);
    label(g, `${Number((k * tick * 1e3).toFixed(1))} ms`, Math.min(at, x1 - 4), y1 + 12, { colour: t.dim, align: at > x1 - 30 ? 'right' : 'center' });
  }
  const read = hover !== null && hover >= x0 && hover <= x1 ? rows.findLast((r) => r.t <= start + ((hover - x0) / (x1 - x0)) * window + 1e-9) ?? last : last;
  probes.forEach(({ name, column }, i) => {
    const a = y0 + i * lane + title, b = y0 + (i + 1) * lane - 5, y = (v: number) => a + ((b - a) * (high - Math.max(low, Math.min(high, v)))) / (high - low);
    g.lineWidth = 1;
    for (const v of new Set([lowest, 0, highest])) {
      g.strokeStyle = v ? t.grid : t.dim;
      line(g, [[x0, y(v)], [x1, y(v)]]);
      if (v === 0 || b - a > 26) label(g, minus(v), x0 - 6, y(v), { align: 'right', colour: t.dim, size: 12 });
    }
    g.strokeStyle = t.traces[i];
    g.lineWidth = 2;
    g.beginPath();
    // A level stretch is one line, however many points it has.
    let drawn: number | null = null, skipped: [number, number] | null = null;
    for (const r of rows) {
      const v = r.component[column], at = x(r.t), to = y(v);
      if (Number.isNaN(v)) { if (skipped) g.lineTo(...skipped); drawn = skipped = null; continue; }
      if (drawn === null) g.moveTo(at, to);
      else if (Math.abs(to - drawn) < 0.1) { skipped = [at, to]; continue; }
      else { if (skipped) g.lineTo(...skipped); g.lineTo(at, to); }
      drawn = to;
      skipped = null;
    }
    if (skipped) g.lineTo(...skipped);
    g.stroke();
    const v = read?.component[column] || 0;
    if (read) { g.fillStyle = t.traces[i]; g.beginPath(); g.arc(x(read.t), y(v), 3.5, 0, 7); g.fill(); }
    label(g, `${name}  ${volts(v)}`, x0, y0 + i * lane + title / 2, { align: 'left', weight: 600, size: Math.min(13, title), colour: t.traces[i] });
  });
  if (read && read !== last) {
    g.strokeStyle = t.dim; g.lineWidth = 1;
    line(g, [[x(read.t), y0], [x(read.t), y1]]);
    label(g, `${(read.t * 1e3).toFixed(2)} ms`, Math.max(x0 + 34, Math.min(x1 - 34, x(read.t))), y1 - 8, { colour: t.ink });
  }
  g.restore();
}
