// Where blocks, ports and wires are on the canvas.
import { BLOCKS, type Block, type Project, type Wire } from './project';

export type Point = { x: number; y: number };
export type Camera = Point & { zoom: number };
/** `side` is 1 for a port that faces right and -1 for left. A wire turns `reach` away from it. */
type Port = Point & { side: number; reach?: number };
export type Box = [left: number, top: number, right: number, bottom: number];

const HALF = 44; // from a block's centre to its ports

export const outPort = (b: Block): Port => { const side = b.flip ? -1 : 1; return { x: b.x + side * HALF, y: b.y, side }; };
export function inPort(b: Block, port: number): Port {
  const side = b.flip ? 1 : -1;
  return { x: b.x + side * HALF, y: b.y + (BLOCKS[b.type].inputs === 2 ? (port ? 18 : -18) : 0), side, reach: port ? 32 : 20 }; // so that two wires do not run on top of each other
}

/** Right-angled path between two ports. */
export function route(from: Port, to: Port): Point[] {
  const a = from.x + from.side * (from.reach ?? 20), b = to.x + to.side * (to.reach ?? 20);
  let points: [number, number][];
  if (from.side === to.side) {
    const x = from.side > 0 ? Math.max(a, b) : Math.min(a, b);
    points = [[from.x, from.y], [x, from.y], [x, to.y], [to.x, to.y]];
  } else if ((b - a) * from.side >= 0) {
    points = [[from.x, from.y], [b, from.y], [b, to.y], [to.x, to.y]];
  } else {
    const over = Math.min(from.y, to.y) - 100;
    points = [[from.x, from.y], [a, from.y], [a, over], [b, over], [b, to.y], [to.x, to.y]];
  }
  // Keep the two ends and the real corners.
  const moved = points.filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  return moved.filter((p, i) => !i || i === moved.length - 1 || (moved[i - 1][0] === p[0]) !== (p[0] === moved[i + 1][0])).map(([x, y]) => ({ x, y }));
}
/** Where two wires from the same output part. */
export function branchPoint(a: Point[], b: Point[]): Point {
  const same = (p: Point, q: Point) => p.x === q.x && p.y === q.y;
  let i = 1;
  while (i < a.length - 1 && i < b.length - 1 && same(a[i], b[i])) ++i;
  const from = a[i - 1], along = (p: Point) => [Math.sign(p.x - from.x), Math.sign(p.y - from.y)].join();
  if (along(a[i]) !== along(b[i])) return from;
  return distance(a[i], from) < distance(b[i], from) ? a[i] : b[i];
}
export function wirePath(p: Project, w: Wire): Point[] {
  const from = p.blocks.find((b) => b.id === w.from), to = p.blocks.find((b) => b.id === w.to);
  return from && to ? route(outPort(from), inPort(to, w.port)) : [];
}

/** What the open view of a block takes up. An integrator has its reset circuit on top. */
export const partsBox = (type: Block['type']): Box => [-335, type === 'integrator' ? -300 : -165, 345, 125];
export function diagramBox(p: Project): Box {
  if (!p.blocks.length) return [-200, -100, 200, 100];
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const include = (x: number, y: number) => { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); };
  for (const b of p.blocks) { include(b.x - 60, b.y - 40); include(b.x + 60, b.y + 82); }
  for (const w of p.wires) for (const q of wirePath(p, w)) { include(q.x - 6, q.y - 6); include(q.x + 6, q.y + 6); }
  return box;
}
/** Camera that shows a box inside a view, leaving the given margins. */
export function frame(box: Box, width: number, height: number, [top, right, bottom, left] = [24, 24, 24, 24], closest = 1.9): Camera {
  const zoom = Math.max(0.1, Math.min((width - left - right) / (box[2] - box[0]), (height - top - bottom) / (box[3] - box[1]), closest));
  return { x: (box[0] + box[2]) / 2 - (left - right) / 2 / zoom, y: (box[1] + box[3]) / 2 - (top - bottom) / 2 / zoom, zoom };
}

// ---- what is under the pointer
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const blockAt = (p: Project, at: Point) => p.blocks.findLast((b) => Math.abs(b.x - at.x) < 36 && Math.abs(b.y - at.y) < 38);
export const outPortAt = (p: Project, at: Point, reach = 14) => p.blocks.findLast((b) => distance(outPort(b), at) < reach);
export function inPortAt(p: Project, at: Point): { block: Block; port: number } | undefined {
  for (const block of p.blocks)
    for (let port = 0; port < BLOCKS[block.type].inputs; ++port) if (distance(inPort(block, port), at) < 20) return { block, port };
  return undefined;
}
export function wireAt(p: Project, at: Point): Wire | undefined {
  return p.wires.find((w) => {
    const path = wirePath(p, w);
    return path.some((b, i) => {
      if (!i) return false;
      const a = path[i - 1], length = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / length));
      return distance(at, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }) < 8;
    });
  });
}
