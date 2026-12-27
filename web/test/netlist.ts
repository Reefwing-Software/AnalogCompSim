// Reads the connections back out of an EasyEDA schematic from its drawing alone, the way EasyEDA does.
type Point = { x: number; y: number };
export type Netlist = { parts: Map<string, { fields: Record<string, string>; footprintId: string; pins: Record<string, string> }>; nets: Map<string, string[]>; open: string[] };

export function readNetlist(file: string): Netlist {
  const shapes: string[] = JSON.parse(file).schematics[0].dataStr.shape;
  const parent = new Map<string, string>();
  const find = (k: string): string => { const p = parent.get(k); if (p === undefined) { parent.set(k, k); return k; } return p === k ? k : find(p); };
  const union = (a: string, b: string) => { parent.set(find(a), find(b)); };
  const key = (p: Point) => `${p.x},${p.y}`;

  const wires: Point[][] = [], joins: Point[] = [], names: [Point, string][] = [], pins: [Point, string, string][] = [], open: Point[] = [];
  const parts: Netlist['parts'] = new Map(), ids = new Set<string>();
  const point = (x: string, y: string): Point => {
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y)) || x === '' || y === '') throw new Error(`Bad position ${x}, ${y}`);
    return { x: Number(x), y: Number(y) };
  };
  for (const id of file.match(/(?<=~)gge\d+(?=[~"^#])/g) ?? []) { if (ids.has(id)) throw new Error(`${id} is used twice`); ids.add(id); }
  for (const shape of shapes) {
    const f = shape.split('~');
    if (f[0] === 'W') {
      const n = f[1].split(' ');
      wires.push(Array.from({ length: n.length / 2 }, (_, i) => point(n[2 * i], n[2 * i + 1])));
    } else if (f[0] === 'J') joins.push(point(f[1], f[2]));
    else if (f[0] === 'N') names.push([point(f[1], f[2]), f[5]]);
    else if (f[0] === 'F') names.push([point(f[2], f[3]), shape.split('^^')[2].split('~')[0]]);
    else if (f[0] === 'LIB') {
      const [head, ...inside] = shape.split('#@$'), h = head.split('~'), c = h[3].split('`');
      const ref = inside.find((s) => s.startsWith('T~P~'))!.split('~')[12];
      if (parts.has(ref)) throw new Error(`${ref} is used twice`);
      parts.set(ref, { fields: Object.fromEntries(Array.from({ length: Math.floor(c.length / 2) }, (_, i) => [c[2 * i], c[2 * i + 1]])), footprintId: h[7], pins: {} });
      for (const s of inside.filter((s) => s.startsWith('P~'))) { const p = s.split('^^')[0].split('~'); pins.push([point(p[4], p[5]), ref, p[3]]); }
    } else if (f[0] === 'O') open.push(point(f[1], f[2]));
    else if (f[0] !== 'T' && f[0] !== 'PL') throw new Error(`Unknown shape ${f[0]}`);
  }

  const inside = (p: Point, a: Point, b: Point) => (a.x === b.x ? p.x === a.x && (p.y - a.y) * (p.y - b.y) <= 0 : a.y === b.y ? p.y === a.y && (p.x - a.x) * (p.x - b.x) <= 0 : false);
  const on = (p: Point) => wires.filter((w) => w.some((a, i) => i > 0 && inside(p, w[i - 1], a)));
  const ends = wires.flatMap((w) => [w[0], w.at(-1)!]);
  for (const w of wires) for (let i = 1; i < w.length; ++i) {
    if (w[i].x !== w[i - 1].x && w[i].y !== w[i - 1].y) throw new Error('A wire is not square');
    union(key(w[i - 1]), key(w[i]));
  }
  const attached = [...ends, ...joins, ...names.map(([p]) => p), ...pins.map(([p]) => p)];
  for (const p of attached) for (const w of on(p)) union(key(p), key(w[0]));
  // Three wire ends or a wire end on another wire need a junction dot.
  for (const p of ends) {
    const through = on(p).filter((w) => !ends.some(() => key(w[0]) === key(p) || key(w.at(-1)!) === key(p))).length;
    const here = ends.filter((q) => key(q) === key(p)).length;
    if (here + 2 * through > 2 && !joins.some((j) => key(j) === key(p))) throw new Error(`No junction at ${key(p)}`);
  }

  const named = new Map<string, string>();
  for (const [p, name] of names) {
    const root = find(key(p)), other = named.get(root);
    if (other !== undefined && other !== name) throw new Error(`${name} is joined to ${other}`);
    named.set(root, name);
  }
  const nets: Netlist['nets'] = new Map();
  for (const [p, ref, pin] of pins) {
    const root = find(key(p)), net = named.get(root) ?? `at ${root}`;
    parts.get(ref)!.pins[pin] = net;
    nets.set(net, [...(nets.get(net) ?? []), `${ref}.${pin}`]);
  }
  const left = open.map((q) => {
    const at = pins.filter(([p]) => key(p) === key(q));
    if (at.length !== 1 || on(q).length || nets.get(parts.get(at[0][1])!.pins[at[0][2]])!.length > 1) throw new Error(`A pin marked open at ${key(q)} is connected`);
    return `${at[0][1]}.${at[0][2]}`;
  });
  return { parts, nets, open: left };
}
