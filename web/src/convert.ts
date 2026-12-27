// Turns a block diagram into a circuit that holds the same blocks as parts, so that components can be added to it.
import type { Box } from './geometry';
import type { Project } from './project';
import { BLOCK_PORTS, PREFIX, type Part, type PartOf, ends, netsOf, valuesOf } from './schematic';
import { type At, GRID, type Segment, bodyBox, enters, isWire, on, overlap, same, snap, split, tidy, usedEnds, withPath } from './wiring';

type Way = { at: At; side: number };
/** Right-angled paths from an output to an input. Each leaves and arrives in the direction of its block. */
function paths(from: Way, to: Way): At[][] {
  const reach = [2, 3, 4, 5, 6].map((k) => k * GRID), [x, y] = from.at, [u, v] = to.at, found: At[][] = [];
  for (const a of reach.map((r) => x + from.side * r)) for (const b of reach.map((r) => u + to.side * r)) {
    if (from.side === to.side) found.push([[x, y], [from.side > 0 ? Math.max(a, b) : Math.min(a, b), y], [from.side > 0 ? Math.max(a, b) : Math.min(a, b), v], [u, v]]);
    else if ((b - a) * from.side >= 0) { found.push([[x, y], [a, y], [a, v], [u, v]], [[x, y], [b, y], [b, v], [u, v]]); }
    for (const over of [6, 8, 10, 12, 14, 18]) for (const w of [Math.min(y, v) - over * GRID, Math.max(y, v) + over * GRID]) found.push([[x, y], [a, y], [a, w], [b, w], [b, v], [u, v]]);
  }
  return found.map((path) => path.filter((p, i) => !i || !same(p, path[i - 1])));
}

/** The path that keeps clear of what is drawn already. Corners on another net would join it, so they cost the most. */
function choose(from: Way, to: Way, others: { points: At[]; wires: Segment[]; boxes: Box[] }): At[] {
  let best: At[] = [from.at, to.at], least = Infinity;
  for (const path of paths(from, to)) {
    const lines = path.slice(1).map((p, i): Segment => [path[i], p]), corners = path.slice(1, -1);
    const cost = 1000 * corners.filter((p) => others.points.some((q) => same(p, q))).length
      + 60 * others.points.filter((q) => lines.some((s) => on(q, s))).length + 40 * corners.filter((p) => others.wires.some((w) => on(p, w))).length
      + 40 * lines.filter((s) => others.wires.some((w) => overlap(s, w))).length + 15 * lines.filter((s) => others.boxes.some((b) => enters(s, b))).length
      + 6 * path.length + lines.reduce((sum, [a, b]) => sum + Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]), 0) / 16;
    if (cost < least) { least = cost; best = path; }
  }
  return best;
}

/** The same project as a circuit. One that is a circuit already stays as it is. */
export function asCircuit(p: Project): Project {
  if (p.schematic) return p;
  const { half } = BLOCK_PORTS, ids = new Map<string, string>();
  const blocks = p.blocks.map((b, i): PartOf<'block'> => {
    const x = snap(b.x), y = snap(b.y), side = b.flip ? -1 : 1, id = `${PREFIX.block}${i + 1}`;
    ids.set(b.id, id);
    return { id, type: 'block', from: [x - side * half, y], to: [x + side * half, y], block: valuesOf(b) };
  });
  const at = (id: string) => blocks.find((b) => b.id === ids.get(id))!, side = (b: Part) => Math.sign(b.to[0] - b.from[0]);
  const far = (w: Project['wires'][number]) => Math.hypot(at(w.to).from[0] - at(w.from).to[0], at(w.to).from[1] - at(w.from).to[1]);
  const boxes = blocks.map(bodyBox), nets = new Map<string, Part[]>(p.blocks.map((b) => [b.id, []]));
  let parts: Part[] = [...blocks];
  for (const w of [...p.wires].sort((a, b) => far(a) - far(b))) {
    const own = nets.get(w.from)!, start = at(w.from), end = at(w.to), into = ends(end)[w.port];
    // The ends that this wire is meant to reach, and those of the other wires from the same block.
    const mine = [start.to, ...p.wires.filter((q) => q.from === w.from).map((q) => ends(at(q.to))[q.port])], others = parts.filter((q) => !own.includes(q));
    const path = choose({ at: start.to, side: side(start) }, { at: into, side: -side(end) }, {
      points: others.flatMap(usedEnds).filter((e) => !mine.some((m) => same(m, e))), wires: others.filter(isWire).map((q) => [q.from, q.to]), boxes,
    });
    const next = withPath(parts, path);
    own.push(...next.slice(parts.length));
    parts = next;
  }
  // Wires of one net that run along each other become one wire with a junction where they part.
  const wires = [...nets.values()].flatMap((own) => {
    const points = own.flatMap(usedEnds);
    return own.length ? [{ own: points.reduce((list, e) => split(list, e), own), points }] : [];
  });
  parts = [...blocks];
  for (const { own, points } of wires) for (const w of tidy([...own, ...blocks], points)) if (isWire(w)) parts = withPath(parts, [w.from, w.to]);
  const schematic = { parts }, joined = netsOf(schematic);
  return { ...p, blocks: [], wires: [], schematic, probes: p.probes.map((id) => joined.at(at(id).to)!) };
}
