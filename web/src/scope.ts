// Draws the scope: traces against time, or one block against another.
import type { Level } from '../../engine/js/engine.mjs';
import { FULL_SCALE, type Pen, label, line, volts } from './draw';
import type { Project } from './project';
import type { Row, Run } from './runner';
import { netTitle, voltageRange } from './schematic';
import type { Theme } from './theme';

export type Compare = Level | 'both';
export type ScopeOptions = { compare: Compare; xy: boolean; window: number; hover?: number | null; print?: boolean };

const minus = (v: number) => (v < 0 ? `−${-v}` : `${v}`);
const DASHES = [[], [8, 4], [2, 3], [10, 3, 2, 3]];

export function drawScope(g: Pen, left: number, top: number, width: number, height: number, p: Project, run: Run, t: Theme, { compare, xy, window, hover = null, print = false }: ScopeOptions) {
  if (p.schematic) return drawLanes(g, left, top, width, height, p, run, t, window, hover);
  const probes = p.probes.flatMap((id) => { const b = p.blocks.find((q) => q.id === id); return b ? [{ name: b.name, column: run.column(id) }] : []; });
  const levels: Level[] = compare === 'both' ? ['ideal', 'component'] : [compare];
  const end = Math.max(run.time, window), start = end - window;
  const rows = run.rows.filter((r) => r.t >= start - 1e-9), last = rows.at(-1);
  const clamp = (v: number) => Math.max(-10.8, Math.min(10.8, v));
  g.save();
  g.lineJoin = 'round';
  if (!probes.length) {
    label(g, 'Select a block and choose Show in scope.', left + width / 2, top + height / 2, { colour: t.dim, size: 15 });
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
    g.stroke();
    g.setLineDash([]);
  };

  if (xy && probes.length > 1) {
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

  const x0 = left + 42, x1 = left + width - 16, y0 = top + 26, y1 = top + height - 26;
  const x = (time: number) => x0 + ((x1 - x0) * (time - start)) / window, y = (v: number) => y0 + ((y1 - y0) * (10.8 - v)) / 21.6;
  g.lineWidth = 1;
  for (let v = -FULL_SCALE; v <= FULL_SCALE; v += 5) {
    g.strokeStyle = v ? t.grid : t.dim;
    line(g, [[x0, y(v)], [x1, y(v)]]);
    label(g, minus(v) + (v === 10 ? ' V' : ''), x0 - 6, y(v), { align: 'right', colour: t.dim });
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
      trace(rows, (r) => x(r.t), (r) => y(clamp(r[level][column])));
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
  let at = x0;
  probes.forEach(({ name, column }, i) => {
    const v = read?.[levels.at(-1)!][column] || 0, text = `${name}  ${volts(v)}`;
    if (read) { g.fillStyle = t.traces[i]; g.beginPath(); g.arc(x(read.t), y(clamp(v)), 4.5, 0, 7); g.fill(); }
    label(g, text, at, top + 11, { align: 'left', weight: 600, size: 14, colour: t.traces[i] });
    at += g.measureText(text).width + 22;
  });
  if (levels.length > 1 && at + 230 < x1) label(g, 'Dashed: ideal. Solid: components.', x1, top + 11, { align: 'right', colour: t.dim });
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
