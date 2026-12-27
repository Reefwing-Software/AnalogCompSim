// The project: what the user draws, and what is saved in a file.

import { type Conditions, NOISE, TEMPERATURES } from './conditions';
import { type Part, STEPS, type Schematic, netsOf } from './schematic';

export type BlockType = 'integrator' | 'summer' | 'inverter' | 'coefficient' | 'multiplier' | 'source';
type Placed = { id: string; name: string; x: number; y: number; flip: boolean };
export type Integrator = Placed & { type: 'integrator'; gain: number; farads: number; initial: number };
export type Summer = Placed & { type: 'summer'; gains: [number, number] };
export type Inverter = Placed & { type: 'inverter' };
export type Coefficient = Placed & { type: 'coefficient'; value: number };
export type Multiplier = Placed & { type: 'multiplier' };
export type SourceShape = 'square' | 'sine' | 'constant';
export type Source = Placed & { type: 'source'; shape: SourceShape; volts: number; hertz: number };
export type Block = Integrator | Summer | Inverter | Coefficient | Multiplier | Source;
export type Wire = { from: string; to: string; port: number };

export type Project = {
  name: string;
  blocks: Block[];
  wires: Wire[];
  /** Blocks shown in the scope, at most MAX_PROBES. */
  probes: string[];
  /** 0 uses exact part values. Any other number picks a repeatable set of parts within tolerance. */
  partSet: number;
  /** Left out at 25 °C without noise. */
  conditions?: Conditions;
  /** A circuit drawn part by part. A project has either this or blocks. Its probes are names of nets. */
  schematic?: Schematic;
};
/** Whether there is nothing in the project. */
export const isEmpty = (p: Project) => !p.blocks.length && !p.schematic?.parts.length;

export const MAX_PROBES = 4;
export const CAPACITORS = [10e-9, 100e-9, 1e-6];
/** Allowed range of each number, used by the inspector and when opening a file. */
export const LIMITS = {
  gain: [10, 20000],
  initial: [-10, 10],
  sumGain: [0.1, 10],
  value: [0, 1],
  volts: [-10, 10],
  hertz: [1, 1000],
  ohms: [1, 1e8],
  farads: [1e-12, 1],
} as const satisfies Record<string, readonly [number, number]>;

export const BLOCKS: Record<BlockType, { label: string; inputs: number; does: string }> = {
  integrator: { label: 'Integrator', inputs: 1, does: 'Accumulates its input over time and inverts the sign.' },
  summer: { label: 'Summer', inputs: 2, does: 'Adds its two inputs and inverts the sign.' },
  coefficient: { label: 'Coefficient', inputs: 1, does: 'Scales its input by a value from 0 to 1.' },
  multiplier: { label: 'Multiplier', inputs: 2, does: 'Multiplies its two inputs and divides by 10 V. It does not invert the sign.' },
  inverter: { label: 'Inverter', inputs: 1, does: 'Changes the sign of its input.' },
  source: { label: 'Source', inputs: 0, does: 'Supplies a test signal.' },
};
export const BLOCK_TYPES = Object.keys(BLOCKS) as BlockType[];

export function newBlock(type: BlockType, id: string, name: string, x: number, y: number): Block {
  const placed = { id, name, x, y, flip: false };
  switch (type) {
    case 'integrator': return { ...placed, type, gain: 1000, farads: 100e-9, initial: 0 };
    case 'summer': return { ...placed, type, gains: [1, 1] };
    case 'inverter': case 'multiplier': return { ...placed, type };
    case 'coefficient': return { ...placed, type, value: 0.5 };
    case 'source': return { ...placed, type, shape: 'square', volts: 5, hertz: 50 };
  }
}

export const emptyProject = (): Project => ({ name: 'Untitled', blocks: [], wires: [], probes: [], partSet: 0 });
export const emptyCircuit = (): Project => ({ ...emptyProject(), schematic: { parts: [] } });

// ---- files

export const fileName = (p: Project) => p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';

const FORMAT = 'analogcompsim';
const VERSION = 1;

export const serialise = (p: Project) => `${JSON.stringify({ format: FORMAT, version: VERSION, ...p }, null, 2)}\n`;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads a project file. Everything is checked, because files can come from anywhere. */
export function parseProject(text: string): Project {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('This is not a project file.'); }
  if (!isObject(data) || data.format !== FORMAT) throw new Error('This is not an AnalogCompSim project file.');
  if (data.version !== VERSION) throw new Error('This project was saved by a different version of AnalogCompSim.');

  const bad = (what: string): never => { throw new Error(`The project file has a problem: ${what}.`); };
  const list = (v: unknown, what: string) => (Array.isArray(v) ? v as unknown[] : bad(`${what} is missing`));
  const text1 = (v: unknown, what: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : bad(`${what} is missing`));
  const number = (v: unknown, what: string, [low, high]: readonly [number, number]) =>
    (typeof v === 'number' && v >= low && v <= high ? v : bad(`${what} must be from ${low} to ${high}`));
  const place = [-1e5, 1e5] as const;

  const ids = new Set<string>();
  const blocks = list(data.blocks, 'the block list').map((b): Block => {
    if (!isObject(b)) return bad('a block cannot be read');
    const id = typeof b.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(b.id) ? b.id : bad('a block has no valid id');
    if (ids.has(id)) bad(`two blocks share the id ${id}`);
    ids.add(id);
    const name = text1(b.name, `the name of ${id}`);
    const placed = { id, name, x: number(b.x, `${name} position`, place), y: number(b.y, `${name} position`, place), flip: b.flip === true };
    switch (b.type) {
      case 'integrator': return {
        ...placed, type: b.type,
        gain: number(b.gain, `${name} gain`, LIMITS.gain),
        farads: CAPACITORS.includes(b.farads as number) ? b.farads as number : bad(`${name} has an unknown capacitor`),
        initial: number(b.initial, `${name} start value`, LIMITS.initial),
      };
      case 'summer': {
        const gains = list(b.gains, `${name} gains`);
        return { ...placed, type: b.type, gains: [number(gains[0], `${name} gain A`, LIMITS.sumGain), number(gains[1], `${name} gain B`, LIMITS.sumGain)] };
      }
      case 'inverter': case 'multiplier': return { ...placed, type: b.type };
      case 'coefficient': return { ...placed, type: b.type, value: number(b.value, `${name} value`, LIMITS.value) };
      case 'source': return {
        ...placed, type: b.type,
        shape: b.shape === 'square' || b.shape === 'sine' || b.shape === 'constant' ? b.shape : bad(`${name} has an unknown shape`),
        volts: number(b.volts, `${name} level`, LIMITS.volts),
        hertz: number(b.hertz, `${name} frequency`, LIMITS.hertz),
      };
      default: return bad(`${name} is an unknown type of block`);
    }
  });

  const byId = new Map(blocks.map((b) => [b.id, b]));
  const used = new Set<string>();
  const wires = list(data.wires, 'the wire list').map((w): Wire => {
    if (!isObject(w)) return bad('a wire cannot be read');
    const to = byId.get(w.to as string), port = w.port as number;
    if (!byId.has(w.from as string) || !to) return bad('a wire goes to a block that does not exist');
    if (!Number.isInteger(port) || port < 0 || port >= BLOCKS[to.type].inputs) return bad(`a wire goes to an input that ${to.name} does not have`);
    const key = `${to.id}:${port}`;
    if (used.has(key)) bad(`${to.name} has two wires on one input`);
    used.add(key);
    return { from: w.from as string, to: to.id, port };
  });
  let schematic: Schematic | undefined;
  if (data.schematic !== undefined) {
    if (!isObject(data.schematic) || blocks.length) return bad('it mixes blocks with a schematic');
    schematic = { parts: list(data.schematic.parts, 'the parts list').map((q) => readPart(q, bad)) };
    const { step } = data.schematic;
    if (step !== undefined) schematic.step = STEPS.includes(step as number) ? step as number : bad('its time step is not one of the choices');
    if (new Set(schematic.parts.map((q) => q.id)).size < schematic.parts.length) bad('two parts share an id');
  }
  const probeNames = schematic ? new Set(netsOf(schematic).names) : byId;
  const probes = [...new Set(list(data.probes, 'the scope list').filter((p): p is string => probeNames.has(p as string)))].slice(0, MAX_PROBES);
  const partSet = Number.isInteger(data.partSet) && (data.partSet as number) >= 0 ? data.partSet as number : 0;
  let conditions: Conditions | undefined;
  if (data.conditions !== undefined) {
    const c = isObject(data.conditions) ? data.conditions : bad('its conditions cannot be read');
    const noise = NOISE.some(([factor]) => factor === c.noise) ? c.noise as number : bad('its noise is not one of the choices');
    conditions = { celsius: number(c.celsius, 'the temperature', TEMPERATURES), noise };
  }
  return { name: text1(data.name, 'the project name'), blocks, wires, probes, partSet, ...(conditions && { conditions }), ...(schematic && { schematic }) };
}

/** Checks one part of a schematic. */
function readPart(q: unknown, bad: (what: string) => never): Part {
  if (!isObject(q)) return bad('a part cannot be read');
  const id = typeof q.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(q.id) ? q.id : bad('a part has no valid id');
  const number = (name: string, low = -1e9, high = 1e9) => { const v = q[name]; return typeof v === 'number' && v >= low && v <= high ? v : bad(`${id} has no valid ${name}`); };
  const above = (name: string) => number(name, 1e-15);
  const text = (name: string) => { const v = q[name]; return typeof v === 'string' ? v.slice(0, 40) : bad(`${id} has no valid ${name}`); };
  const flag = (name: string) => { const v = q[name]; return typeof v === 'boolean' ? v : bad(`${id} has no valid ${name}`); };
  const one = <T extends string | number>(name: string, ...options: T[]) => options.find((o) => o === q[name]) ?? bad(`${id} has no valid ${name}`);
  const point = (v: unknown): [number, number] => (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Math.abs(n) <= 1e5) ? [v[0], v[1]] : bad(`${id} has no valid position`));
  const placed = { id, from: point(q.from), to: point(q.to) };
  switch (q.type) {
    case 'wire': case 'ground': case 'output': case 'diode': return { ...placed, type: q.type };
    case 'label': return { ...placed, type: q.type, name: text('name') || bad(`${id} has no name`) };
    case 'text': return { ...placed, type: q.type, text: text('text') || bad(`${id} has no words`), size: number('size', 4, 200) };
    case 'rail': return { ...placed, type: q.type, shape: one('shape', 'constant', 'square', 'sine'), volts: number('volts'), amplitude: number('amplitude'), hertz: above('hertz'), duty: number('duty', 0, 1) };
    case 'input': return { ...placed, type: q.type, on: flag('on'), high: number('high'), low: number('low') };
    case 'resistor': return { ...placed, type: q.type, ohms: above('ohms') };
    case 'capacitor': return { ...placed, type: q.type, farads: above('farads') };
    case 'switch': return { ...placed, type: q.type, name: text('name'), closed: flag('closed'), momentary: flag('momentary'), ...(q.offBoard === true && { offBoard: true }) };
    case 'transistor': return { ...placed, type: q.type, pnp: flag('pnp'), beta: above('beta'), mirror: flag('mirror') };
    case 'mosfet': return { ...placed, type: q.type, pChannel: flag('pChannel'), threshold: number('threshold'), k: above('k'), ohms: number('ohms', 0), mirror: flag('mirror') };
    case 'pot': return { ...placed, type: q.type, name: text('name'), ohms: above('ohms'), position: number('position', 0, 1) };
    case 'gate': {
      const inputs = number('inputs', 1, 8);
      return { ...placed, type: q.type, kind: one('kind', 'and', 'or', 'xor'), invert: flag('invert'), inputs: Number.isInteger(inputs) ? inputs : bad(`${id} has no valid inputs`), pitch: one('pitch', 8, 16), high: above('high') };
    }
    case 'timer': return { ...placed, type: q.type, pitch: one('pitch', 16, 32), resetPin: flag('resetPin'), groundPin: flag('groundPin') };
    case 'decoder': return { ...placed, type: q.type, high: above('high') };
    case 'opamp': { const high = above('high'); return high <= 15 ? { ...placed, type: q.type, high, mirror: flag('mirror') } : bad(`${id} has no valid high`); }
    case 'driver': {
      const high = above('high'), limit = above('limit');
      if (high < 3 || limit > 3.5) throw new Error(`${q.id}: a motor driver needs logic of 3 V or more and a limit of 3.5 A or less.`);
      return { ...placed, type: q.type, limit, high };
    }
    case 'motor': return { ...placed, type: q.type, henries: above('henries'), ohms: above('ohms'), torque: number('torque'), emf: number('emf'), inertia: above('inertia'), friction: number('friction', 0) };
    default: return bad(`${id} is an unknown type of part`);
  }
}

// ---- examples

const wire = (from: string, to: string, port = 0): Wire => ({ from, to, port });
const at = (id: string, name: string, x: number, y: number, flip = false) => ({ id, name, x, y, flip });

export const EXAMPLES: Record<string, Project> = {
  'Damped oscillator': {
    name: 'Damped oscillator', partSet: 0, probes: ['x', 'v'],
    blocks: [
      { ...at('s', 'Summer', 0, 0), type: 'summer', gains: [1, 1] },
      { ...at('v', 'Velocity', 240, 0), type: 'integrator', gain: 1000, farads: 100e-9, initial: 0 },
      { ...at('x', 'Position', 480, 0), type: 'integrator', gain: 1000, farads: 100e-9, initial: 8 },
      { ...at('n', 'Inverter', 360, 170, true), type: 'inverter' },
      { ...at('d', 'Damping', 120, 170, true), type: 'coefficient', value: 0.12 },
    ],
    wires: [wire('s', 'v'), wire('v', 'x'), wire('x', 's', 0), wire('v', 'n'), wire('n', 'd'), wire('d', 's', 1)],
  },
  'Leaky integrator': {
    name: 'Leaky integrator', partSet: 0, probes: ['u', 'x'],
    blocks: [
      { ...at('u', 'Stimulus', -230, -20), type: 'source', shape: 'square', volts: 6, hertz: 50 },
      { ...at('s', 'Summer', 0, 0), type: 'summer', gains: [1, 1] },
      { ...at('x', 'Drive level', 240, 0), type: 'integrator', gain: 400, farads: 100e-9, initial: 0 },
      { ...at('n', 'Leak', 120, 170, true), type: 'inverter' },
    ],
    wires: [wire('u', 's', 0), wire('s', 'x'), wire('x', 'n'), wire('n', 's', 1)],
  },
  // Nothing is connected to the inputs, so each output shows only what the parts add.
  'Integrator drift': {
    name: 'Integrator drift', partSet: 0, probes: ['w', 'y', 'z'], conditions: { celsius: 45, noise: 1000 },
    blocks: (['w', 'y', 'z'] as const).map((id, i) => ({ ...at(id, `Integrator ${'ABC'[i]}`, 180 * i, 0), type: 'integrator', gain: 1000, farads: 100e-9, initial: 0 })),
    wires: [],
  },
  // v' = v - v^3/3 - w + I and w' = 0.08 (v + 0.7 - 0.8 w), with 4 V for each unit and 1000 units of time in a second.
  // Taking 0.7 / 0.8 from w moves the constant into the first equation, where it is the resting level of -3.5 V.
  'FitzHugh-Nagumo neuron': {
    name: 'FitzHugh-Nagumo neuron', partSet: 0, probes: ['v', 'w', 'i'],
    blocks: [
      { ...at('i', 'Stimulus', -480, -18), type: 'source', shape: 'square', volts: 2, hertz: 5 },
      { ...at('n', 'Inverted sum', -240, 0), type: 'summer', gains: [0.5, 0.5] },
      { ...at('c', 'Cubic', 0, 18), type: 'summer', gains: [2, 2.083] },
      { ...at('s', 'Rate', 240, 36), type: 'summer', gains: [1, 1] },
      { ...at('v', 'Membrane', 480, 36), type: 'integrator', gain: 1000, farads: 100e-9, initial: -4.8 },
      { ...at('q', 'Square', 240, -190, true), type: 'multiplier' },
      { ...at('p', 'Cube', 0, -190, true), type: 'multiplier' },
      { ...at('z', 'Recovery rate', 240, 260, true), type: 'summer', gains: [0.5, 0.4] },
      { ...at('w', 'Recovery', 0, 260, true), type: 'integrator', gain: 160, farads: 100e-9, initial: -6 },
      { ...at('m', 'Inverter', -240, 260, true), type: 'inverter' },
      { ...at('r', 'Rest', -480, 420), type: 'source', shape: 'constant', volts: 3.5, hertz: 50 },
      { ...at('b', 'Inhibition', -60, 420), type: 'summer', gains: [1, 1] },
    ],
    wires: [
      wire('i', 'n', 0), wire('v', 'n', 1), wire('n', 'c', 0), wire('p', 'c', 1), wire('c', 's', 0), wire('b', 's', 1), wire('s', 'v'),
      wire('v', 'q', 0), wire('v', 'q', 1), wire('q', 'p', 0), wire('v', 'p', 1),
      wire('v', 'z', 0), wire('m', 'z', 1), wire('z', 'w'), wire('w', 'm'), wire('w', 'b', 0), wire('r', 'b', 1),
    ],
  },
  // x' = 10 (y - x), y' = x (28 - z) - y and z' = x y - 8/3 z, with x / 2.5, y / 3.5 and z / 6 in volts and 100 units of time in a second.
  'Lorenz attractor': {
    name: 'Lorenz attractor', partSet: 0, probes: ['x', 'z'],
    blocks: [
      { ...at('sx', 'Rate of X', -360, 0), type: 'summer', gains: [1, 1.4] },
      { ...at('x', 'X', -120, 0), type: 'integrator', gain: 1000, farads: 100e-9, initial: 2 },
      { ...at('nx', 'Minus X', 120, 0), type: 'inverter' },
      { ...at('a', 'Drive', 580, 0), type: 'summer', gains: [0.9333, 2] },
      { ...at('sy', 'Rate of Y', -420, 220), type: 'summer', gains: [2.143, 0.1] },
      { ...at('y', 'Y', -120, 220), type: 'integrator', gain: 1000, farads: 100e-9, initial: 2 },
      { ...at('ny', 'Minus Y', 120, 220), type: 'inverter' },
      { ...at('xz', 'X times Z', 420, 220), type: 'multiplier' },
      { ...at('sz', 'Rate of Z', -480, 440), type: 'summer', gains: [1.458, 0.2667] },
      { ...at('z', 'Z', -120, 440), type: 'integrator', gain: 1000, farads: 100e-9, initial: 3.3333 },
      { ...at('nz', 'Minus Z', 120, 440), type: 'inverter' },
      { ...at('xy', 'X times Y', 360, 600), type: 'multiplier' },
    ],
    wires: [
      wire('sx', 'x'), wire('x', 'nx'), wire('nx', 'sx', 0), wire('y', 'sx', 1),
      wire('nx', 'a', 0), wire('xz', 'a', 1), wire('nx', 'xz', 0), wire('nz', 'xz', 1),
      wire('sy', 'y'), wire('y', 'ny'), wire('a', 'sy', 0), wire('ny', 'sy', 1),
      wire('sz', 'z'), wire('z', 'nz'), wire('nx', 'xy', 0), wire('ny', 'xy', 1), wire('xy', 'sz', 0), wire('nz', 'sz', 1),
    ],
  },
};
