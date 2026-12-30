// Edits to a circuit drawn part by part. Parts join where their ends meet, so an edit that moves an end also moves,
// adds or removes wires to keep what was joined. Every function returns a new list of parts.
import { BLOCKS, type BlockType, newBlock } from './block';
import type { Box } from './geometry';
import { BLOCK_PORTS, DECODER, DRIVER, MOSFETS, PREFIX, type Part, type PartType, TLV3201, blockOf, endUsed, ends, textBox, valuesOf } from './schematic';

export type At = [x: number, y: number];
export type Segment = readonly [from: At, to: At];
type WirePart = Extract<Part, { type: 'wire' | 'ground' | 'output' | 'diode' }>;

export const GRID = 8;
export const snap = (v: number) => Math.round(v / GRID) * GRID + 0; // + 0 turns -0 into 0
export const same = (a: At, b: At) => a[0] === b[0] && a[1] === b[1];
const key = (p: At) => `${p[0]},${p[1]}`;
export const usedEnds = (p: Part) => ends(p).filter((_, i) => endUsed(p, i));
export const isWire = (p: Part): p is WirePart => p.type === 'wire';

// ---- new parts

export const PALETTE = {
  resistor: 'Resistor', capacitor: 'Capacitor', diode: 'Diode', led: 'LED', photodiode: 'Photodiode', npn: 'NPN', pnp: 'PNP', nmos: 'MOSFET', pot: 'Pot', switch: 'Switch', button: 'Button',
  input: 'Input', opamp: 'Op amp', comparator: 'Comparator', gate: 'Gate', decoder: 'Decoder', timer: '555', driver: 'Driver', motor: 'Motor', supply: 'Supply', ground: 'Ground', label: 'Label', text: 'Text',
} as const;
export type Choice = keyof typeof PALETTE;
export const CHOICES = Object.keys(PALETTE) as Choice[];

export function freshId(parts: Part[], type: PartType): string {
  const used = new Set(parts.map((p) => p.id));
  let n = 1;
  while (used.has(`${PREFIX[type]}${n}`)) ++n;
  return `${PREFIX[type]}${n}`;
}
/** A new part with its first end at the origin. */
function newPart(choice: Choice | BlockType, parts: Part[]): Part {
  const make = (type: PartType, x: number, y = 0) => ({ id: freshId(parts, type), from: [0, 0] as At, to: [x, y] as At });
  const high = parts.find((p) => p.type === 'gate' || p.type === 'decoder' || p.type === 'opamp' || p.type === 'comparator' || p.type === 'input')?.high ?? 5;
  if (choice in BLOCKS) {
    const type = choice as BlockType, names = new Set(parts.map((p) => (p.type === 'block' ? p.block.name : '')));
    let n = 1;
    while (names.has(`${BLOCKS[type].label} ${n}`)) ++n;
    return { ...make('block', 2 * BLOCK_PORTS.half), type: 'block', block: valuesOf(newBlock(type, '', `${BLOCKS[type].label} ${n}`, 0, 0)) };
  }
  switch (choice as Choice) {
    case 'resistor': return { ...make('resistor', 64), type: 'resistor', ohms: 1000 };
    case 'capacitor': return { ...make('capacitor', 0, 48), type: 'capacitor', farads: 100e-9 };
    case 'diode': return { ...make('diode', 48), type: 'diode' };
    case 'led': return { ...make('led', 48), type: 'led', colour: 'red' };
    case 'npn': case 'pnp': return { ...make('transistor', 48), type: 'transistor', pnp: choice === 'pnp', beta: 100, mirror: false };
    case 'nmos': return { ...make('mosfet', 48), type: 'mosfet', pChannel: false, ...MOSFETS.n, mirror: false };
    case 'pot': return { ...make('pot', 64, 32), type: 'pot', name: '', ohms: 10e3, position: 0.5 };
    case 'switch': return { ...make('switch', 64), type: 'switch', name: '', closed: false, momentary: false };
    case 'button': return { ...make('switch', 64), type: 'switch', name: '', closed: false, momentary: true };
    case 'input': return { ...make('input', -32), type: 'input', on: false, high, low: 0 };
    case 'gate': return { ...make('gate', 96), type: 'gate', kind: 'and', invert: false, inputs: 2, pitch: 16, high };
    case 'opamp': return { ...make('opamp', 96), type: 'opamp', high, mirror: false };
    case 'comparator': return { ...make('comparator', 96), type: 'comparator', high, mirror: false, ...TLV3201 };
    case 'photodiode': return { ...make('photodiode', 48), type: 'photodiode', name: '', lit: true, amps: 5e-6, most: 5e-6, dark: 10e-9 };
    case 'decoder': return { ...make('decoder', DECODER.width, DECODER.height), type: 'decoder', high };
    case 'driver': return { ...make('driver', DRIVER.width, DRIVER.height), type: 'driver', limit: 1.5, high };
    case 'timer': return { ...make('timer', 64), type: 'timer', pitch: 32, resetPin: true, groundPin: true };
    case 'motor': return { ...make('motor', 0, 64), type: 'motor', henries: 0.5, ohms: 1, torque: 0.15, emf: 0.15, inertia: 0.02, friction: 0.05 };
    case 'supply': return { ...make('rail', 0, -32), type: 'rail', shape: 'constant', volts: 5, amplitude: 0, hertz: 100, duty: 0.5 };
    case 'ground': return { ...make('ground', 0, 24), type: 'ground' };
    case 'text': return { ...make('text', 32), type: 'text', text: 'Text', size: 16 };
    case 'label': {
      const names = new Set(parts.map((p) => (p.type === 'label' ? p.name : '')));
      let n = 1;
      while (names.has(`NET${n}`)) ++n;
      return { ...make('label', 32), type: 'label', name: `NET${n}` };
    }
  }
}

/** The space a part takes up, without its leads' last few units. */
export function bodyBox(p: Part): Box {
  if (p.type === 'text') return textBox(p);
  if (p.type === 'block') { const { x, y } = blockOf(p); return [x - 40, y - 34, x + 40, y + 60]; } // with its name
  const points: At[] = p.type === 'timer' ? [p.from, [p.from[0] + 4 * p.pitch, p.from[1] + 4 * p.pitch] as At] : [...ends(p), p.to];
  // Text and symbols past the end of a part.
  const [dx, dy] = [Math.sign(p.to[0] - p.from[0]), Math.sign(p.to[1] - p.from[1])];
  if (p.type === 'rail' || p.type === 'input') points.push([p.to[0] + dx * 24, p.to[1] + dy * 16]);
  if (p.type === 'label') points.push([p.from[0] + dx * (18 + 6 * p.name.length), p.from[1] + dy * 24]);
  const range = (k: 0 | 1): [number, number] => {
    const low = Math.min(...points.map((q) => q[k])) + 3, high = Math.max(...points.map((q) => q[k])) - 3, middle = (low + high) / 2;
    return high - low > 12 ? [low, high] : [middle - 6, middle + 6];
  };
  const [l, r] = range(0), [t, b] = range(1);
  return [l, t, r, b];
}
const apart = (a: Box, b: Box, by: number) => a[0] - by >= b[2] || b[0] - by >= a[2] || a[1] - by >= b[3] || b[1] - by >= a[3];

const shifted = (p: Part, dx: number, dy: number): Part => ({ ...p, from: [p.from[0] + dx, p.from[1] + dy], to: [p.to[0] + dx, p.to[1] + dy] });

/** Adds a part in the free space nearest to a point. */
export function addPart(parts: Part[], choice: Choice | BlockType, near: At): { parts: Part[]; id: string } {
  const roomy = (q: Part): Box => { const [l, t, r, b] = bodyBox(q); return [l, t, q.type === 'transistor' || q.type === 'mosfet' ? r + 24 : r, b]; }; // with the value beside it
  const p = newPart(choice, parts), box = bodyBox(p), boxes = parts.map(roomy), x = snap(near[0] - (box[0] + box[2]) / 2), y = snap(near[1] - (box[1] + box[3]) / 2);
  const places = Array.from({ length: 41 * 41 }, (_, i): At => [((i % 41) - 20) * 2 * GRID, (Math.floor(i / 41) - 20) * 2 * GRID]).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const [dx, dy] = places.find(([a, b]) => { const mine = roomy(shifted(p, x + a, y + b)); return boxes.every((other) => apart(mine, other, 30)); }) ?? places.at(-1)!;
  return { parts: [...parts, shifted(p, x + dx, y + dy)], id: p.id };
}

// ---- finding a way for a wire

/** Whether a point is on a level or upright line, its ends included. */
export const on = ([x, y]: At, [[a, b], [c, d]]: Segment) => (a === c ? x === a && (y - b) * (y - d) <= 0 : b === d && y === b && (x - a) * (x - c) <= 0);
const upright = ([a, b]: Segment) => a[0] === b[0];
const level = ([a, b]: Segment) => a[1] === b[1];
/** Whether two lines run along each other. */
export function overlap(s: Segment, t: Segment): boolean {
  for (const [k, side] of [[0, level], [1, upright]] as const)
    if (side(s) && side(t) && s[0][1 - k] === t[0][1 - k]) return Math.min(Math.max(s[0][k], s[1][k]), Math.max(t[0][k], t[1][k])) > Math.max(Math.min(s[0][k], s[1][k]), Math.min(t[0][k], t[1][k]));
  return false;
}
export const enters = ([a, b]: Segment, box: Box) => Math.max(a[0], b[0]) > box[0] && Math.min(a[0], b[0]) < box[2] && Math.max(a[1], b[1]) > box[1] && Math.min(a[1], b[1]) < box[3];

/**
 * Points of a right-angled path. It bends as little as it can, and avoids the ends of other parts, where it would join
 * them, before it avoids passing over other wires and parts.
 * @param along  0 to leave `from` sideways if nothing else decides, 1 to leave it up or down
 */
export function route(parts: Part[], from: At, to: At, along: 0 | 1 = Math.abs(to[0] - from[0]) >= Math.abs(to[1] - from[1]) ? 0 : 1): At[] {
  const taken = parts.flatMap(usedEnds).filter((e) => !same(e, from) && !same(e, to));
  const wires = parts.filter(isWire).map((w): Segment => [w.from, w.to]), boxes = parts.filter((p) => !isWire(p)).map(bodyBox);
  const tries = (a: number, b: number) => [a, b, snap((a + b) / 2), ...[2, 4, 6, 8, 12].flatMap((k) => [Math.min(a, b) - k * GRID, Math.max(a, b) + k * GRID])];
  let best: At[] = [from, to], least = Infinity;
  for (const k of [0, 1] as const)
    for (const v of tries(from[k], to[k])) {
      const bend = (p: At): At => (k ? [p[0], v] : [v, p[1]]);
      const path = [from, bend(from), bend(to), to].filter((p, i, list) => !i || !same(p, list[i - 1])), lines = path.slice(1).map((p, i): Segment => [path[i], p]);
      const long = lines.reduce((sum, [a, b]) => sum + Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]), 0);
      const cost = 1000 * path.slice(1, -1).filter((p) => taken.some((e) => same(e, p))).length
        + 40 * taken.filter((e) => lines.some((s) => on(e, s))).length
        + 40 * lines.filter((s) => wires.some((w) => overlap(s, w))).length
        + 15 * lines.filter((s) => boxes.some((b) => enters(s, b))).length
        + 6 * path.length + long / 16 + (lines[0] && (along ? level : upright)(lines[0]) ? 1 : 0);
      if (cost < least) { least = cost; best = path; }
    }
  return best;
}

export function withPath(parts: Part[], path: At[]): Part[] {
  const list = [...parts];
  for (let i = 1; i < path.length; ++i) if (!same(path[i - 1], path[i])) list.push({ id: freshId(list, 'wire'), type: 'wire', from: path[i - 1], to: path[i] });
  return list;
}

// ---- tidying up

/** Drops wires of no length and copies, and makes one wire of two that meet in a straight line at one of `points`. */
export function tidy(parts: Part[], points: At[]): Part[] {
  const seen = new Set<string>();
  let list = parts.filter((p) => {
    if (!isWire(p)) return true;
    const name = [key(p.from), key(p.to)].sort().join(' ');
    return !same(p.from, p.to) && !seen.has(name) && !!seen.add(name);
  });
  for (const at of points) {
    const here = list.filter((p) => usedEnds(p).some((e) => same(e, at)));
    if (here.length !== 2 || !here.every(isWire)) continue;
    const [a, b] = here, far = (w: Part) => (same(w.from, at) ? w.to : w.from), s: Segment = [far(a), at], t: Segment = [at, far(b)];
    if (!(level(s) && level(t)) && !(upright(s) && upright(t))) continue;
    list = list.flatMap((p): Part[] => (p === b || (p === a && same(far(a), far(b))) ? [] : p === a ? [{ ...a, from: far(a), to: far(b) }] : [p]));
  }
  return list;
}

/** Joins an end that was put on the middle of a wire, by making two wires of it. `only` limits which wires, and gains the new ones. */
export function split(parts: Part[], at: At, only?: Set<Part>): Part[] {
  const list: Part[] = [];
  const ids = [...parts];
  for (const p of parts) {
    if (!isWire(p) || same(p.from, at) || same(p.to, at) || (only && !only.has(p)) || !on(at, [p.from, p.to])) { list.push(p); continue; }
    const second: Part = { ...p, id: freshId(ids, 'wire'), from: at };
    ids.push(second);
    const first: Part = { ...p, to: at };
    list.push(first, second);
    only?.add(first).add(second);
  }
  return list;
}

/**
 * Joins a part to what it was put on. A part with nothing on its ends that is put along a wire goes into the wire.
 * @param fixed  wires that were there before the move, which are the only ones that can be cut or joined
 */
function settle(parts: Part[], id: string, fixed: Set<Part>, loose: boolean): Part[] {
  const p = parts.find((q) => q.id === id)!, points = usedEnds(p);
  let list = parts;
  if (loose && !isWire(p)) {
    const ids = [...parts];
    list = parts.flatMap((w): Part[] => {
      if (!isWire(w) || !fixed.has(w)) return [w];
      const line: Segment = [w.from, w.to], k = level(line) ? 0 : 1, inside = points.filter((e) => on(e, line)).sort((a, b) => (a[k] - b[k]) * Math.sign(w.to[k] - w.from[k]));
      if (inside.length < 2) return [w];
      const rest: Part = { ...w, id: freshId(ids, 'wire'), from: inside.at(-1)! };
      ids.push(rest);
      const pieces: Part[] = [{ ...w, to: inside[0] }, rest].filter((q) => !same(q.from, q.to));
      pieces.forEach((q) => fixed.add(q));
      return pieces;
    });
  }
  // Wires that were just drawn to this part may pass over its other ends without joining them.
  for (const e of points) list = split(list, e, fixed);
  return list;
}

// ---- edits

/** Whether anything else is joined to an end of a part. */
const joined = (parts: Part[], p: Part) => { const others = parts.filter((q) => q !== p).flatMap(usedEnds); return usedEnds(p).some((e) => others.some((o) => same(o, e))); };

const looseEnds = (parts: Part[]): Set<string> => {
  const seen = new Set<string>(), loose = new Set<string>();
  for (const e of parts.flatMap(usedEnds).map(key)) if (seen.has(e)) loose.delete(e); else { seen.add(e); loose.add(e); }
  return loose;
};
/** Drops pieces of wire that an edit left going nowhere, but not those that did so before. */
function trim(parts: Part[], keep: ReadonlyMap<string, Part>, before: Set<string>): Part[] {
  const now = looseEnds(parts), list = parts.filter((p) => !isWire(p) || keep.has(p.id) || ![p.from, p.to].some((e) => now.has(key(e)) && !before.has(key(e))));
  return list.length < parts.length ? trim(list, keep, before) : list;
}

/** Changes where one part is or how it lies, and brings the wires at its ends along. */
export const reshape = (parts: Part[], id: string, next: Part): Part[] => reshapeAll(parts, new Map([[id, next]]));
/** The same for several parts at once, by id. What joins them to each other stays as it is in `next`. */
function reshapeAll(parts: Part[], next: ReadonlyMap<string, Part>): Part[] {
  const old = parts.filter((p) => next.has(p.id));
  if (!old.length) return parts;
  const loose = old.length === 1 && !joined(parts, old[0]), fixed = new Set(parts.filter((p) => !next.has(p.id)));
  let list = parts.map((p) => next.get(p.id) ?? p);
  const nextEnds = old.flatMap((p) => usedEnds(next.get(p.id)!)), done = new Set<string>();
  const at = (point: At) => list.filter((p) => !next.has(p.id) && usedEnds(p).some((e) => same(e, point)));
  const far = (w: Part, point: At) => (same(w.from, point) ? w.to : w.from), touched: At[] = [];
  for (const was of old) ends(was).forEach((from, i) => {
    const now = next.get(was.id)!, to = ends(now)[i];
    if (!to || same(from, to) || !endUsed(was, i) || !endUsed(now, i)) return;
    // Parts that are joined to each other share this end.
    const step = `${key(from)} ${key(to)}`;
    if (done.has(step)) return;
    done.add(step);
    const others = at(from);
    if (!others.length) return;
    const [w] = others;
    touched.push(from, to);
    // More than one thing here, or a part: they stay, and a new wire goes from them to the end.
    if (others.length > 1 || !isWire(w)) { list = withPath(list, route(list, from, to)); return; }
    // One wire: it is drawn again from its far end.
    const start = far(w, from), line: Segment = [start, from], along = level(line) ? 0 : 1;
    list = list.filter((p) => p !== w);
    touched.push(start);
    // If it ends in a corner, the corner slides along the wire that follows.
    const next2 = at(start), corner = next2.length === 1 && isWire(next2[0]) && !nextEnds.some((e) => same(e, start)) ? next2[0] : null;
    const moved: At = along ? [to[0], start[1]] : [start[0], to[1]];
    if (corner && !same(moved, start) && (along ? level : upright)([corner.from, corner.to])) {
      const end = far(corner, start), others2 = list.filter((p) => p !== corner);
      const hit = others2.flatMap(usedEnds).some((e) => !same(e, end) && !same(e, to) && (on(e, [end, moved]) || on(e, [moved, to])));
      if (!hit) { list = withPath(others2, [end, moved, to]); touched.push(end, moved); return; }
    }
    list = withPath(list, route(list, start, to, along));
  });
  for (const id of next.keys()) list = settle(list, id, fixed, loose);
  return trim(tidy(list, touched), next, looseEnds(parts));
}

export function movePart(parts: Part[], id: string, dx: number, dy: number): Part[] {
  return moveParts(parts, [id], dx, dy);
}
/** Moves several parts together. Wires that lead to other parts are drawn again. */
export function moveParts(parts: Part[], ids: string[], dx: number, dy: number): Part[] {
  const mine = new Set(ids);
  return dx || dy ? reshapeAll(parts, new Map(parts.filter((p) => mine.has(p.id)).map((p) => [p.id, shifted(p, dx, dy)]))) : parts;
}

export const canTurn = (p: Part) => p.type !== 'timer' && p.type !== 'decoder' && p.type !== 'driver' && p.type !== 'wire' && p.type !== 'text';
/** A half turn for a block, which faces left or right. For the rest, a quarter turn clockwise: about its end for a part that has one, or else about its middle. */
export function turned(p: Part): Part {
  if (!canTurn(p)) return p;
  if (p.type === 'block') return { ...p, from: p.to, to: p.from }; // which keeps its inputs in order
  const [cx, cy] = ends(p).length === 1 ? p.from : [snap((p.from[0] + p.to[0]) / 2), snap((p.from[1] + p.to[1]) / 2)];
  const turn = ([x, y]: At): At => [cx - (y - cy), cy + (x - cx)];
  return { ...p, from: turn(p.from), to: turn(p.to) };
}

export function removePart(parts: Part[], id: string): Part[] {
  const p = parts.find((q) => q.id === id);
  return p ? tidy(parts.filter((q) => q !== p), isWire(p) ? ends(p) : []) : parts;
}

/** Draws a wire between two points, and joins it to whatever is there. */
export function drawWire(parts: Part[], from: At, to: At): Part[] {
  if (same(from, to)) return parts;
  return tidy(split(split(withPath(parts, route(parts, from, to)), from), to), [from, to]);
}

/** The end of a part within reach of a point. */
export function endAt(parts: Part[], x: number, y: number, reach: number): At | undefined {
  return parts.flatMap(usedEnds).map((e) => [e, Math.hypot(e[0] - x, e[1] - y)] as const).filter(([, d]) => d <= reach).sort((a, b) => a[1] - b[1])[0]?.[0];
}

/** The same place for a bipolar transistor as for a MOSFET: collector to drain, base to gate, emitter to source. */
export function swapped(p: Part): Part {
  const { id, from, to } = p;
  if (p.type === 'transistor') return { id, from, to, type: 'mosfet', pChannel: p.pnp, ...MOSFETS[p.pnp ? 'p' : 'n'], mirror: p.mirror };
  if (p.type === 'mosfet') return { id, from, to, type: 'transistor', pnp: p.pChannel, beta: 100, mirror: p.mirror };
  return p;
}
