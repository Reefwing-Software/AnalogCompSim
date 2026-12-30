// Several blocks or parts at once: choosing them with a box, moving, copying, pasting and deleting them.
import { asCircuit } from './convert';
import type { Selection } from './draw';
import { type Box, type Point, diagramBox } from './geometry';
import { type Block, type Project, emptyProject, parseProject, serialise } from './project';
import { type Part, blockOf, endUsed, ends, netsOf } from './schematic';
import { type At, GRID, bodyBox, freshId, isWire, moveParts, same, tidy, usedEnds } from './wiring';

const key = (p: At) => `${p[0]},${p[1]}`;
const inside = ([l, t, r, b]: Box, x: number, y: number) => x >= l && x <= r && y >= t && y <= b;
export const boxOf = (a: Point, b: Point): Box => [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
const union = (boxes: Box[]): Box => boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

/** The blocks and parts of a selection. A wire of a block diagram is neither. */
export const idsOf = (s: Selection): string[] => (!s || 'wire' in s ? [] : 'block' in s ? [s.block] : s.group);
export const selectionOf = (ids: string[]): Selection => (ids.length > 1 ? { group: ids } : ids.length ? { block: ids[0] } : null);
export const everyId = (p: Project) => (p.schematic?.parts ?? p.blocks).map((b) => b.id);

/** Adds the wires that lead only from one chosen part to another, even where they pass outside the box. */
function withWires(parts: Part[], ids: Set<string>): string[] {
  const chosen = new Set(parts.filter((p) => ids.has(p.id)).flatMap(usedEnds).map(key));
  const others = new Set(parts.filter((p) => !isWire(p) && !ids.has(p.id)).flatMap(usedEnds).map(key));
  const loose = parts.filter((p) => isWire(p) && !ids.has(p.id)), at = new Map<string, Part[]>(), seen = new Set<Part>(), all = new Set(ids);
  for (const w of loose) for (const e of usedEnds(w).map(key)) at.set(e, [...(at.get(e) ?? []), w]);
  for (const first of loose) {
    if (seen.has(first)) continue;
    // Every wire that is joined to this one without passing an end of a chosen part.
    const run = [first];
    seen.add(first);
    let whole = true;
    for (const w of run) for (const e of usedEnds(w).map(key)) {
      if (chosen.has(e)) continue;
      const here = at.get(e)!;
      if (others.has(e) || here.length < 2) whole = false;
      for (const next of here) if (!seen.has(next)) { seen.add(next); run.push(next); }
    }
    if (whole) for (const w of run) all.add(w.id);
  }
  return parts.filter((p) => all.has(p.id)).map((p) => p.id);
}

/** What a box chooses: the blocks and parts whose middle is in it, and the wires with both ends in it or on those parts. */
export function idsIn({ blocks, schematic }: Project, box: Box): string[] {
  if (!schematic) return blocks.filter((b) => inside(box, b.x, b.y)).map((b) => b.id);
  const { parts } = schematic;
  const found = parts.filter((p) => {
    if (isWire(p)) return false;
    if (p.type === 'block') { const { x, y } = blockOf(p); return inside(box, x, y); }
    const [l, t, r, b] = bodyBox(p);
    return inside(box, (l + r) / 2, (t + b) / 2);
  });
  const on = new Set(found.flatMap(usedEnds).map(key));
  const wires = parts.filter((p) => isWire(p) && [p.from, p.to].every((e) => inside(box, ...e) || on.has(key(e))));
  return withWires(parts, new Set([...found, ...wires].map((p) => p.id)));
}
/** Adds a block or part to those chosen, or takes it out along with its wires. */
export function toggled({ schematic }: Project, ids: string[], id: string): string[] {
  const parts = schematic?.parts ?? [], part = parts.find((p) => p.id === id);
  if (!ids.includes(id)) return part ? withWires(parts, new Set([...ids, id])) : [...ids, id];
  const mine = part && !isWire(part) ? usedEnds(part) : [], wires = new Set(parts.filter((p) => isWire(p) && [p.from, p.to].some((e) => mine.some((m) => same(m, e)))).map((p) => p.id));
  return ids.filter((i) => i !== id && !wires.has(i));
}

export function moved(p: Project, ids: string[], dx: number, dy: number): Project {
  if (p.schematic) return { ...p, schematic: { ...p.schematic, parts: moveParts(p.schematic.parts, ids, dx, dy) } };
  return { ...p, blocks: p.blocks.map((b) => (ids.includes(b.id) ? { ...b, x: b.x + dx, y: b.y + dy } : b)) };
}
export function without(p: Project, ids: string[]): Project {
  const gone = new Set(ids);
  if (p.schematic) {
    const { parts } = p.schematic;
    return { ...p, schematic: { ...p.schematic, parts: tidy(parts.filter((q) => !gone.has(q.id)), parts.filter((q) => gone.has(q.id) && isWire(q)).flatMap(usedEnds)) } };
  }
  return { ...p, blocks: p.blocks.filter((b) => !gone.has(b.id)), wires: p.wires.filter((w) => !gone.has(w.from) && !gone.has(w.to)), probes: p.probes.filter((id) => !gone.has(id)) };
}

// ---- copy and paste

/** The ends that set the voltage of their net. */
function drives(p: Part): number[] {
  switch (p.type) {
    case 'rail': case 'input': case 'ground': return [0];
    case 'gate': case 'opamp': case 'comparator': case 'block': return [ends(p).length - 1];
    case 'timer': return [2];
    case 'decoder': return [4, 5, 6, 7, 8, 9, 10, 11];
    case 'driver': return [3, 4];
    default: return [];
  }
}
/** Whether an end only reads its net. */
const reads = (p: Part, i: number) => p.type === 'output' || (p.type === 'mosfet' && i === 1) || (p.type === 'timer' && i !== 6 && i !== 2) || (['gate', 'opamp', 'comparator', 'block', 'decoder', 'driver'].includes(p.type) && !drives(p).includes(i));
/**
 * The names of labels that bring in a signal from parts that are not chosen, such as a supply elsewhere in the circuit.
 * If nothing drives the net directly, as at a capacitor, the signal is made by whatever is joined to it.
 */
function joinsOf(parts: Part[], mine: Set<string>): string[] {
  const nets = netsOf({ parts }), found = new Set<string>();
  for (const l of parts) {
    if (l.type !== 'label' || !mine.has(l.id) || found.has(l.name)) continue;
    const net = nets.at(l.from), on = parts.flatMap((p) => (isWire(p) || p.type === 'label' ? [] : ends(p).flatMap((e, i) => (endUsed(p, i) && nets.at(e) === net ? [{ p, i }] : []))));
    const driving = on.filter(({ p, i }) => drives(p).includes(i)), from = driving.length ? driving : on.filter(({ p, i }) => !reads(p, i));
    if (net === 'gnd' || (driving.length ? from.every(({ p }) => !mine.has(p.id)) : from.some(({ p }) => !mine.has(p.id)))) found.add(l.name);
  }
  return [...found];
}

/** What goes on the clipboard: a project file that holds only the chosen blocks or parts, and the wires between them. */
export function clipOf(p: Project, ids: string[]): string {
  const mine = new Set(ids), clip: Project & { joins?: string[] } = { ...emptyProject(), name: 'Copied parts' };
  if (p.schematic) { clip.schematic = { parts: p.schematic.parts.filter((q) => mine.has(q.id)).map((q) => (q.type === 'switch' && q.momentary ? { ...q, closed: false } : q)) }; clip.joins = joinsOf(p.schematic.parts, mine); }
  else { clip.blocks = p.blocks.filter((b) => mine.has(b.id)); clip.wires = p.wires.filter((w) => mine.has(w.from) && mine.has(w.to)); }
  return serialise(clip);
}

export type Clip = { clip: Project; joins: string[] };
/** Reads the text of the clipboard. It can also be a whole circuit from a file, which brings in no signal. */
export function readClip(text: string): Clip {
  const clip = parseProject(text), { joins } = JSON.parse(text) as { joins?: unknown };
  return { clip, joins: Array.isArray(joins) ? joins.filter((n): n is string => typeof n === 'string') : [] };
}

/** The shortest move, in steps of the grid, that brings the middle of a box near a point and keeps it clear of the others. */
export function freeMove(box: Box, others: Box[], near: At, grid: number, gap: number): At {
  const want = [0, 1].map((k) => Math.round((near[k] - (box[k] + box[k + 2]) / 2) / grid) * grid);
  // The nearest free place is either there, or touches the margin of another box on each side that it was pushed to.
  const [xs, ys] = [0, 1].map((k) => [want[k], ...others.flatMap((o) => [Math.ceil((o[k + 2] + gap - box[k]) / grid) * grid, Math.floor((o[k] - gap - box[k + 2]) / grid) * grid])].sort((a, b) => Math.abs(a - want[k]) - Math.abs(b - want[k])));
  const free = (dx: number, dy: number) => others.every((o) => box[0] + dx >= o[2] + gap || box[2] + dx <= o[0] - gap || box[1] + dy >= o[3] + gap || box[3] + dy <= o[1] - gap);
  let best: At = [want[0], want[1]], least = Infinity;
  for (const dx of xs) {
    if (Math.abs(dx - want[0]) >= least) break;
    for (const dy of ys) {
      const far = Math.hypot(dx - want[0], dy - want[1]);
      if (far >= least) break;
      if (free(dx, dy)) { least = far; best = [dx, dy]; break; }
    }
  }
  return [best[0] + 0, best[1] + 0]; // + 0 turns -0 into 0
}

/** A name that is not taken: the next number after it. */
function nextName(name: string, taken: Set<string>, gap: string, longest: number): string {
  let free = name;
  const base = name.replace(new RegExp(`${gap}\\d+$`), '');
  for (let n = 2; taken.has(free); ++n) free = `${base.slice(0, longest - `${gap}${n}`.length)}${gap}${n}`;
  taken.add(free);
  return free;
}
const BLOCK_NAME = 18, LABEL_NAME = 40;

/** Puts a copy of `clip` into a project, in the free space nearest to a point. If one of the two is a circuit, the result is a circuit. */
export function pasted(project: Project, { clip, joins }: Clip, near: At): { project: Project; ids: string[]; box: Box } {
  if (!project.schematic && !clip.schematic) {
    const used = new Set(project.blocks.map((b) => b.id)), names = new Set(project.blocks.map((b) => b.name)), ids = new Map<string, string>();
    const boxes = project.blocks.map((b): Box => [b.x - 60, b.y - 40, b.x + 60, b.y + 82]), box = diagramBox(clip), [dx, dy] = freeMove(box, boxes, near, 10, 20);
    const blocks = clip.blocks.map((b): Block => {
      let n = 1;
      while (used.has(`${b.type}${n}`)) ++n;
      const id = `${b.type}${n}`;
      used.add(id);
      ids.set(b.id, id);
      return { ...b, id, name: nextName(b.name, names, ' ', BLOCK_NAME), x: b.x + dx, y: b.y + dy };
    });
    const wires = clip.wires.map((w) => ({ ...w, from: ids.get(w.from)!, to: ids.get(w.to)! }));
    return { project: { ...project, blocks: [...project.blocks, ...blocks], wires: [...project.wires, ...wires] }, ids: [...ids.values()], box: [box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy] };
  }
  const into = asCircuit(project), { parts } = into.schematic!, copies = asCircuit(clip).schematic!.parts;
  const names = new Set(parts.flatMap((p) => (p.type === 'block' ? [p.block.name] : []))), labels = new Set(parts.flatMap((p) => (p.type === 'label' ? [p.name] : [])));
  // A label joins everything that shares its name. One whose signal is made by what was copied gets a new name, because
  // the copy would otherwise work against the first. Any other, such as that of a supply elsewhere, still joins the same net.
  const renamed = new Map<string, string>();
  for (const p of copies) if (p.type === 'label' && !renamed.has(p.name) && !joins.includes(p.name)) renamed.set(p.name, nextName(p.name, labels, '_', LABEL_NAME));
  const box = union(copies.map(bodyBox)), [dx, dy] = freeMove(box, parts.map(bodyBox), near, GRID, 2 * GRID), shift = ([x, y]: At): At => [x + dx, y + dy];
  const list = [...parts], ids: string[] = [];
  for (const p of copies) {
    const id = freshId(list, p.type), placed = { id, from: shift(p.from), to: shift(p.to) };
    list.push(p.type === 'block' ? { ...p, ...placed, block: { ...p.block, name: nextName(p.block.name, names, ' ', BLOCK_NAME) } } : p.type === 'label' ? { ...p, ...placed, name: renamed.get(p.name) ?? p.name } : { ...p, ...placed });
    ids.push(id);
  }
  return { project: { ...into, schematic: { ...into.schematic, parts: list } }, ids, box: [box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy] };
}
