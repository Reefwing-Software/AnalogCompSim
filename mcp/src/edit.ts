// Makes and changes circuits. Whatever comes out has passed the same checks as a file that the app opens.
import { BLOCKS, type Block, type BlockType, type Project, type Wire, MAX_PROBES, emptyProject, newBlock, parseProject, serialise } from '../../web/src/project';

export type Value = number | string | boolean | number[];
export type Settings = Record<string, Value>;
export type NewBlock = { id: string; type: BlockType; name?: string; settings?: Settings; x?: number; y?: number; flip?: boolean };
export type Connection = { from: string; to: string; input?: 'A' | 'B' };
export type Input = Omit<Connection, 'from'>;
export type Change = { id: string; settings: Settings };
export type Extras = { signals?: string[]; part_set?: number; conditions?: { celsius: number; noise: number } };
export type Edit = Extras & { name?: string; remove?: string[]; add?: NewBlock[]; change?: Change[]; disconnect?: Input[]; connect?: Connection[] };

const FIXED = ['id', 'type', 'from', 'to', 'block'];
const COLUMN = 240, ROW = 170;

/** Gives a block or a part new settings. A setting that it does not have is an error, because reading a file would drop it in silence. */
function withSettings<T extends object>(item: T, settings: Settings, title: string): T {
  const known = Object.keys(item).filter((k) => !FIXED.includes(k));
  for (const [key, value] of Object.entries(settings)) {
    if (!known.includes(key)) throw new Error(`${title} has no setting "${key}". It has ${known.join(', ') || 'none'}.`);
    const now = (item as Record<string, unknown>)[key];
    if (typeof value !== typeof now || Array.isArray(value) !== Array.isArray(now) || (Array.isArray(now) && now.length !== (value as number[]).length))
      throw new Error(`The setting "${key}" of ${title} must be like ${JSON.stringify(now)}.`);
  }
  return { ...item, ...settings };
}

/** Changes values of blocks, or of the parts of a drawn circuit. */
export function changed(p: Project, changes: Change[]): Project {
  let next = p;
  for (const { id, settings } of changes) {
    const { schematic } = next;
    if (schematic) {
      if (!schematic.parts.some((q) => q.id === id)) throw new Error(`There is no part ${id}.`);
      const parts = schematic.parts.map((q) => (q.id !== id ? q : q.type === 'block' ? { ...q, block: withSettings(q.block, settings, id) } : withSettings(q, settings, id)));
      next = { ...next, schematic: { ...schematic, parts } };
    } else {
      if (!next.blocks.some((b) => b.id === id)) throw new Error(`There is no block ${id}.`);
      next = { ...next, blocks: next.blocks.map((b) => (b.id === id ? withSettings(b, settings, id) : b)) };
    }
  }
  return next;
}

function wireOf(blocks: Block[], { from, to, input = 'A' }: Connection): Wire {
  const target = blocks.find((b) => b.id === to);
  for (const id of [from, to]) if (!blocks.some((b) => b.id === id)) throw new Error(`There is no block ${id}.`);
  const port = input === 'B' ? 1 : 0, { inputs, label } = BLOCKS[target!.type];
  if (port >= inputs) throw new Error(`${to} is ${label === 'Integrator' || label === 'Inverter' ? 'an' : 'a'} ${label.toLowerCase()}, which has ${inputs ? 'only input A' : 'no input'}.`);
  return { from, to, port };
}

/** Places blocks in columns, by how many wires they are from a source, or from the first integrator if there is no source. */
function arranged(blocks: Block[], wires: Wire[]): Block[] {
  const column = new Map<string, number>(), rows = new Map<number, string[]>();
  const starts = [...blocks.filter((b) => b.type === 'source'), ...blocks.filter((b) => b.type === 'integrator'), ...blocks];
  const visit = (first: string[]) => {
    for (let edge = first, k = 0; edge.length; ++k) {
      for (const id of edge) column.set(id, k);
      edge = [...new Set(wires.filter((w) => edge.includes(w.from)).map((w) => w.to))].filter((id) => !column.has(id));
    }
  };
  visit(blocks.filter((b) => b.type === 'source').map((b) => b.id));
  for (const { id } of starts) if (!column.has(id)) visit([id]);
  for (const { id } of blocks) { const k = column.get(id)!; rows.set(k, [...(rows.get(k) ?? []), id]); }
  return blocks.map((b) => {
    const k = column.get(b.id)!, list = rows.get(k)!;
    return { ...b, x: k * COLUMN, y: Math.round((list.indexOf(b.id) - (list.length - 1) / 2) * ROW) };
  });
}

/** New blocks. Those without a place are arranged together, below what is there already. */
function made(list: NewBlock[], wires: Wire[], there: Block[]): Block[] {
  const blocks = list.map((n) => withSettings({ ...newBlock(n.type, n.id, n.name ?? n.id, n.x ?? 0, n.y ?? 0), flip: n.flip ?? false }, n.settings ?? {}, n.id));
  const loose = blocks.filter((_, i) => list[i].x === undefined || list[i].y === undefined), ids = new Set(loose.map((b) => b.id));
  const placed = arranged(loose, wires.filter((w) => ids.has(w.from) && ids.has(w.to))), others = [...there, ...blocks.filter((b) => !ids.has(b.id))];
  const down = others.length && placed.length ? Math.max(...others.map((b) => b.y)) + ROW - Math.min(...placed.map((b) => b.y)) : 0;
  const left = others.length ? Math.min(...others.map((b) => b.x)) : 0;
  return blocks.map((b) => { const q = placed.find((r) => r.id === b.id); return q ? { ...q, x: q.x + left, y: q.y + down } : b; });
}

export function withExtras(p: Project, { signals, part_set, conditions }: Extras, nets?: string[]): Project {
  if (signals) {
    const known = nets ?? p.blocks.map((b) => b.id), missing = signals.find((id) => !known.includes(id));
    if (missing !== undefined) throw new Error(`There is no signal ${missing}. The signals are ${known.join(', ')}.`);
    if (!nets && signals.length > MAX_PROBES) throw new Error(`The scope shows at most ${MAX_PROBES} signals.`);
  }
  return { ...p, ...(signals && { probes: signals }), ...(part_set !== undefined && { partSet: part_set }), ...(conditions && { conditions }) };
}

/** Reads a project as the app would, so that nothing is saved that the app refuses. */
export const checked = (p: Project): Project => parseProject(serialise(p));

export function edited(p: Project, e: Edit): Project {
  const { name = p.name, remove = [], add = [], change = [], disconnect = [], connect = [] } = e;
  if (p.schematic) {
    if (remove.length || add.length || disconnect.length || connect.length || e.signals) throw new Error('This circuit is drawn part by part. Only its name, values, part set and conditions can be changed here. Draw the rest in AnalogCompSim.');
    return checked(withExtras(changed({ ...p, name }, change), e));
  }
  const missing = remove.find((id) => !p.blocks.some((b) => b.id === id));
  if (missing !== undefined) throw new Error(`There is no block ${missing}.`);
  const kept = p.blocks.filter((b) => !remove.includes(b.id)), after = [...kept, ...add.map((n) => newBlock(n.type, n.id, n.id, 0, 0))];
  let wires = p.wires.filter((w) => !remove.includes(w.from) && !remove.includes(w.to));
  const same = (a: Wire, b: Wire) => a.to === b.to && a.port === b.port;
  for (const d of disconnect) {
    const gone = wireOf(after, { ...d, from: d.to });
    if (!wires.some((w) => same(w, gone))) throw new Error(`Nothing is connected to input ${d.input ?? 'A'} of ${d.to}.`);
    wires = wires.filter((w) => !same(w, gone));
  }
  const fresh = connect.map((c) => wireOf(after, c)), twice = fresh.find((w, i) => fresh.findIndex((v) => same(v, w)) < i);
  if (twice) throw new Error(`Two wires go to input ${'AB'[twice.port]} of ${twice.to}. Use a summer to add signals.`);
  wires = [...wires.filter((w) => !fresh.some((f) => same(f, w))), ...fresh];
  const blocks = [...kept, ...made(add, wires, kept)];
  const next = { ...p, name, blocks, wires, probes: p.probes.filter((id) => blocks.some((b) => b.id === id)) };
  return checked(withExtras(changed(next, change), e));
}

export const created = (name: string, blocks: NewBlock[], connections: Connection[], extras: Extras) =>
  edited(emptyProject(), { name, add: blocks, connect: connections, ...extras });
