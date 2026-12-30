// A circuit drawn part by part, as opposed to a diagram of blocks. Parts join where their ends are at the same point.
import type { Circuit, PrimitiveElement, Wave } from '../../engine/js/engine.mjs';
import { BLOCKS, type Block, type BlockValues } from './block';
import type { Box, Point } from './geometry';

type At = [x: number, y: number];
type Common = { id: string; from: At; to: At };
export type RailShape = 'constant' | 'square' | 'sine';
export type Part = Common & (
  | { type: 'wire' | 'ground' | 'output' | 'diode' }
  | { type: 'label'; name: string }
  /** Words on the drawing, with no ends. `from` is the left of the text, half way up. */
  | { type: 'text'; text: string; size: number }
  /** A supply or signal with one end. A square wave is `volts` ± `amplitude`. */
  | { type: 'rail'; shape: RailShape; volts: number; amplitude: number; hertz: number; duty: number; tolerance?: number }
  /** A logic level that is changed by clicking on it. */
  | { type: 'input'; on: boolean; high: number; low: number }
  /** A `tolerance` is a fraction, such as 0.01. Only the worst case uses it. */
  | { type: 'resistor'; ohms: number; tolerance?: number }
  | { type: 'led'; colour: LedColour }
  /** An integrator, summer or other block. `from` is midway between its inputs and `to` is its output. */
  | { type: 'block'; block: BlockValues }
  | { type: 'capacitor'; farads: number; tolerance?: number }
  /** `offBoard` is for a switch that joins the board by a cable, such as a sensor. */
  | { type: 'switch'; name: string; closed: boolean; momentary: boolean; offBoard?: boolean }
  | { type: 'transistor'; pnp: boolean; beta: number; mirror: boolean }
  /** The threshold is positive for either channel. `ohms` is in series with the drain. */
  | { type: 'mosfet'; pChannel: boolean; threshold: number; k: number; ohms: number; mirror: boolean }
  | { type: 'pot'; name: string; ohms: number; position: number }
  /** An inverter is an AND with one input and an inverted output. `pitch` is the distance from the centre to the first input. A `delay` is in seconds from an input to the output. */
  | { type: 'gate'; kind: 'and' | 'or' | 'xor'; invert: boolean; inputs: number; pitch: number; high: number; delay?: number }
  | { type: 'timer'; pitch: number; resetPin: boolean; groundPin: boolean }
  /** A 74HC138: `from` is input A0, and the rest is at fixed distances. The output that A2, A1 and A0 choose is low while E is high. */
  | { type: 'decoder'; high: number }
  /** A DRV8876: `from` is the enable, and the rest is at fixed distances. `limit` is the motor current that it holds, and `high` the level of its inputs. */
  | { type: 'driver'; limit: number; high: number }
  /** Half of an MCP6002: `from` is midway between the inputs and `to` is the output. It runs from ground and `high`. The inverting input is on the left of the line from start to end, or on the right with `mirror`. */
  | { type: 'opamp'; high: number; mirror: boolean }
  /**
   * Drawn like an op amp, with a logic level at its output. The output changes `delay` seconds after the inputs have passed
   * each other by half of `hysteresis` and then by `overdrive`, the volts that a data sheet gives its delay for. `offset`
   * is the largest input offset, either way. A run has none, and the worst case takes the end that is worse.
   */
  | { type: 'comparator'; high: number; mirror: boolean; delay: number; hysteresis: number; offset: number; overdrive: number }
  /** From anode to cathode. The light drives `amps` out of the anode, or up to `most` in the worst case, and `dark` amperes are left when it is off. */
  | { type: 'photodiode'; name: string; lit: boolean; amps: number; most: number; dark: number }
  | { type: 'motor'; henries: number; ohms: number; torque: number; emf: number; inertia: number; friction: number }
);
export type PartType = Part['type'];
export type PartOf<T extends PartType> = Extract<Part, { type: T }>;
/** Seconds between the points that the engine solves. Circuits that work in milliseconds can take a longer step than the usual one. */
export const STEPS = [5e-6, 10e-6, 25e-6];
export type Schematic = { parts: Part[]; step?: number };

export const PART_NAMES: Record<PartType, string> = {
  wire: 'Wire', ground: 'Ground', output: 'Output', diode: 'Diode', led: 'LED', block: 'Block', label: 'Label', rail: 'Supply', input: 'Logic input', resistor: 'Resistor',
  capacitor: 'Capacitor', switch: 'Switch', transistor: 'Transistor', mosfet: 'MOSFET', pot: 'Potentiometer', gate: 'Logic gate', timer: '555 timer', motor: 'DC motor', decoder: 'Decoder', driver: 'Motor driver', opamp: 'Op amp', comparator: 'Comparator', photodiode: 'Photodiode', text: 'Text',
};

/** What the id of a part starts with. */
export const PREFIX: Record<PartType, string> = {
  wire: 'W', ground: 'GND', output: 'OUT', diode: 'D', led: 'D', block: 'B', label: 'N', rail: 'V', input: 'IN', resistor: 'R', capacitor: 'C',
  switch: 'S', transistor: 'Q', mosfet: 'Q', pot: 'RV', gate: 'G', timer: 'U', motor: 'M', decoder: 'U', driver: 'U', opamp: 'U', comparator: 'U', photodiode: 'PD', text: 'T',
};
/** Models of the MOSFETs that the board uses, from the typical values in the data sheets of the AO3400A and AO3401A. */
export const MOSFETS = { n: { threshold: 1.05, k: 95, ohms: 0.016 }, p: { threshold: 0.9, k: 36, ohms: 0.039 } } as const;

/**
 * MCP6002 from the Microchip data sheet (DS21733): typical gain, bandwidth and slew rate. The output reaches 25 mV from each
 * supply, and its resistance is what the short-circuit current of 23 mA at 5.5 V gives.
 */
export const opAmpModel = (high: number) => ({ gain: 4e5, bandwidth: 1e6, slew: 0.6e6, maxOut: high - 0.05, minOut: 0.05, offset: 0, outputOhms: 240 });

/**
 * TLV3201 from the Texas Instruments data sheet (SBOS561C): the largest delay over temperature, given for 20 mV of
 * overdrive, and the largest offset over temperature. The hysteresis is typical, because there is no limit for it.
 */
export const TLV3201 = { delay: 55e-9, hysteresis: 1.2e-3, offset: 4e-3, overdrive: 20e-3 } as const;
/**
 * The photodiode of a TCND5000 sensor as a diode (Vishay document 83795): 1 V at 50 mA and 1 nA in the dark, both typical.
 * The emission coefficient of 2 is an estimate, the most that a junction usually has. It decides how far a strong light
 * lifts the anode above the cathode.
 */
export const PHOTODIODE = { saturation: 1e-9, emission: 2, ohms: 1.7 } as const;

/**
 * LEDs of the KENTO KT-0603 family that the board uses. `volts` is the forward voltage at 5 mA, the middle of the range that
 * the maker gives, `amps` the most that the part takes all the time, and `rgb` the colour of its light on the screen.
 */
export const LEDS = {
  red: { name: 'Red', volts: 2, amps: 25e-3, rgb: [255, 48, 32] },
  yellow: { name: 'Yellow', volts: 2, amps: 20e-3, rgb: [255, 190, 0] },
  green: { name: 'Green', volts: 2.9, amps: 25e-3, rgb: [20, 210, 90] },
  blue: { name: 'Blue', volts: 2.9, amps: 25e-3, rgb: [40, 110, 255] },
  white: { name: 'White', volts: 2.9, amps: 25e-3, rgb: [175, 205, 255] },
} as const;
export type LedColour = keyof typeof LEDS;
/** A diode with that forward voltage. The emission coefficient of 2 and the 15 Ω in series are estimates, which set how it changes with current. */
export const ledModel = (colour: LedColour) => ({ saturation: 5e-3 * Math.exp(-(LEDS[colour].volts - 5e-3 * 15) / (2 * 0.02585)), emission: 2, ohms: 15 });

// ---- blocks as parts

/** Distance of a block's ports from its middle, and of its two inputs from its centre line. */
export const BLOCK_PORTS = { half: 48, spread: 16 } as const;
type BlockPart = Extract<Part, { type: 'block' }>;
/** A block part as it would be in a block diagram. */
export const blockOf = (p: BlockPart): Block => ({ ...p.block, id: p.id, x: (p.from[0] + p.to[0]) / 2, y: p.from[1], flip: p.to[0] < p.from[0] } as Block);
export const valuesOf = ({ id: _id, x: _x, y: _y, flip: _flip, ...values }: Block) => values as BlockValues;
export const blocksOf = (s: Schematic | undefined): Block[] => (s?.parts ?? []).flatMap((p) => (p.type === 'block' ? [blockOf(p)] : []));
export const hasBlocks = (s: Schematic | undefined) => !!s?.parts.some((p) => p.type === 'block');
/** The parts inside a block that its inputs lead to. Those of a multiplier take no current. */
const inputParts = (b: BlockValues): string[] => (b.type === 'summer' ? ['R1', 'R2'] : b.type === 'coefficient' ? ['Rtop'] : b.type === 'integrator' || b.type === 'inverter' ? ['R1'] : []);
/** Whether an end of a block is an input. */
export const blockInput = (p: BlockPart, end: number) => end < BLOCKS[p.block.type].inputs;

// ---- where the ends of a part are

/** The point `along` from the start of a part and `across` to its left, looking from start to end. */
export function offset({ from: [x, y], to: [a, b] }: Pick<Common, 'from' | 'to'>, along: number, across: number): At {
  const length = Math.hypot(a - x, b - y) || 1, dx = (a - x) / length, dy = (b - y) / length;
  return [x + dx * along + dy * across, y + dy * along - dx * across];
}
export const lengthOf = ({ from, to }: Pick<Common, 'from' | 'to'>) => Math.hypot(to[0] - from[0], to[1] - from[1]);

/** Distances of a gate's inputs from its centre line. An even number leaves a gap in the middle. */
export function inputOffsets({ inputs, pitch }: Pick<PartOf<'gate'>, 'inputs' | 'pitch'>): number[] {
  const half = Math.floor(inputs / 2), places = Array.from({ length: 2 * half + 1 }, (_, i) => i - half);
  return (inputs % 2 ? places : places.filter((k) => k)).map((k) => k * pitch);
}

/** Width of a decoder, and the height from its first pin to its last. */
export const DECODER = { width: 96, height: 112 } as const;
/** Width of a motor driver, the height from its first pin to its last, and how far its supply pin is above them. */
export const DRIVER = { width: 112, height: 64, above: 32 } as const;
/** Resistance of each transistor of the DRV8876: typical value from the data sheet. */
export const DRIVER_OHMS = 0.35;
/** The ends of a part. A block lists its inputs then its output. An op amp or a comparator lists its non-inverting input, its inverting input and its output. A motor driver lists enable, direction, motor supply and outputs 1 and 2. A decoder lists A0, A1, A2, E and then outputs 0 to 7. A gate lists its inputs then its output, a transistor its collector, base and emitter, a MOSFET its drain, gate and source, and a timer pins 1 to 8. */
export function ends(p: Part): At[] {
  switch (p.type) {
    case 'ground': case 'label': case 'rail': case 'input': case 'output': return [p.from];
    case 'text': return [];
    case 'block': { const { inputs } = BLOCKS[p.block.type], [x, y] = p.from; return [...(inputs === 2 ? [-1, 1].map((k): At => [x, y + k * BLOCK_PORTS.spread]) : inputs ? [p.from] : []), p.to]; }
    case 'gate': return [...(p.inputs === 1 ? [p.from] : inputOffsets(p).map((across) => offset(p, 0, across))), p.to];
    case 'opamp': case 'comparator': { const side = p.mirror ? -16 : 16; return [offset(p, 0, -side), offset(p, 0, side), p.to]; }
    case 'transistor': case 'mosfet': {
      const reversed = p.type === 'mosfet' ? p.pChannel : p.pnp;
      const length = lengthOf(p), [dx, dy] = [p.to[0] - p.from[0], p.to[1] - p.from[1]];
      const side = 16 * (dy === 0 ? Math.sign(dx) : Math.sign(dy)) * (reversed ? -1 : 1) * (p.mirror ? -1 : 1);
      return [offset(p, length, side), p.from, offset(p, length, -side)];
    }
    case 'pot': {
      const [x, y] = p.from, [a, b] = p.to;
      return Math.abs(a - x) > Math.abs(b - y) ? [[x, y], [a, y], [(x + a) / 2, b]] : [[x, y], [x, b], [a, (y + b) / 2]];
    }
    case 'driver': {
      const [x, y] = p.from, { width, height, above } = DRIVER;
      return [[x, y], [x, y + height], [x + width / 2, y - above], [x + width, y], [x + width, y + height]];
    }
    case 'decoder': {
      const [x, y] = p.from;
      return [...[0, 32, 64, DECODER.height].map((dy): At => [x, y + dy]), ...Array.from({ length: 8 }, (_, i): At => [x + DECODER.width, y + 16 * i])];
    }
    case 'timer': {
      const [x, y] = p.from, at = (i: number, j: number): At => [x + i * p.pitch, y + j * p.pitch];
      return [at(3, 5), at(0, 3), at(4, 2), at(4, 1), at(2, 5), at(0, 4), at(0, 1), at(2, -1)];
    }
    default: return [p.from, p.to];
  }
}
/** Ends of a timer that this drawing leaves out are not joined to anything drawn. */
export const endUsed = (p: Part, i: number) => p.type !== 'timer' || !((i === 3 && !p.resetPin) || (i === 0 && !p.groundPin));

// ---- which ends are joined

const key = ([x, y]: At) => `${x},${y}`;
class Groups {
  #parent = new Map<string, string>();
  find(a: string): string {
    const up = this.#parent.get(a);
    if (up === undefined) { this.#parent.set(a, a); return a; }
    if (up === a) return a;
    const root = this.find(up);
    this.#parent.set(a, root);
    return root;
  }
  join(a: string, b: string) { this.#parent.set(this.find(a), this.find(b)); }
}

export type Nets = {
  /** Net at a point of the drawing, or undefined where there is none. */
  at: (point: At) => string | undefined;
  /** Every net except ground: its label, or the first point on it. */
  names: string[];
};
export function netsOf({ parts }: Schematic): Nets {
  const groups = new Groups(), points = new Set<string>();
  for (const p of parts) {
    ends(p).forEach((e, i) => { if (endUsed(p, i)) { points.add(key(e)); groups.find(key(e)); } });
    if (p.type === 'wire') groups.join(key(p.from), key(p.to));
    if (p.type === 'label') groups.join(key(p.from), `label ${p.name}`);
    if (p.type === 'ground') groups.join(key(p.from), 'gnd');
  }
  const names = new Map([[groups.find('gnd'), 'gnd']]);
  const give = (root: string, name: string) => { if (!names.has(root)) names.set(root, name); };
  for (const p of parts) if (p.type === 'label') give(groups.find(key(p.from)), p.name === 'gnd' || p.name === '0' ? `net ${p.name}` : p.name);
  for (const point of points) give(groups.find(point), point);
  const at = (point: At) => (points.has(key(point)) ? names.get(groups.find(key(point))) : undefined);
  return { at, names: [...new Set([...points].map((q) => names.get(groups.find(q))!))].filter((n) => n !== 'gnd') };
}

/** Which net after an edit is which net before it, both ways, found through the parts that are in both circuits. */
export function carryNets(before: Part[], after: Part[]): { forward: Map<string, string>; back: Map<string, string> } {
  const a = netsOf({ parts: before }), b = netsOf({ parts: after }), old = new Map(before.map((p) => [p.id, p]));
  const forward = new Map<string, string>(), back = new Map<string, string>(), wire = (p: Part) => Number(p.type === 'wire');
  for (const p of [...after].sort((q, r) => wire(q) - wire(r))) {
    const was = old.get(p.id);
    if (!was) continue;
    const from = ends(was), to = ends(p), n = from.length;
    // A gate that gained or lost an input still has its output last.
    for (let i = n === to.length ? 0 : n - 1; i < n; ++i) {
      const x = a.at(from[i]), y = b.at(to[to.length - n + i]);
      if (!x || !y) continue;
      if (!forward.has(x)) forward.set(x, y);
      if (!back.has(y)) back.set(y, x);
    }
  }
  return { forward, back };
}

// ---- the circuit the engine solves

/** Current that enters a part at a point: terminal `k` of an element. */
export type Terminal = { point: At; element: string; k: number };
export const railWave = (p: PartOf<'rail'>): Wave => (p.shape === 'constant' ? { kind: 'dc', offset: p.volts }
  : p.shape === 'sine' ? { kind: 'sine', offset: p.volts, amplitude: p.amplitude, hertz: p.hertz }
    : { kind: 'square', offset: p.volts - p.amplitude, amplitude: 2 * p.amplitude, hertz: p.hertz, duty: p.duty });
export const potOhms = (p: PartOf<'pot'>) => [Math.max(1, p.ohms * p.position), Math.max(1, p.ohms * (1 - p.position))] as const;

/** The element that stands for the light on a photodiode. */
export const lightOf = (id: string) => `${id}.light`;
export const photocurrent = (p: PartOf<'photodiode'>) => (p.lit ? p.amps : p.dark);

/** Seconds. A large circuit takes a longer step, so that it can run as fast as a small one. */
const STEP = 5e-6;
export const LONG_STEP = 10e-6, LARGE = 100;
export function schematicCircuit(s: Schematic, nets = netsOf(s)): { circuit: Circuit<PrimitiveElement>; terminals: Terminal[] } {
  const elements: PrimitiveElement[] = [], terminals: Terminal[] = [];
  for (const p of s.parts) {
    const id = p.id, points = ends(p), n = points.map((e, i) => (endUsed(p, i) ? nets.at(e)! : 'gnd'));
    const two = [n[0], n[1]] as [string, string];
    const add = (e: PrimitiveElement, where = points) => { elements.push(e); where.forEach((point, k) => terminals.push({ point, element: e.id, k })); };
    switch (p.type) {
      case 'rail': elements.push({ id, type: 'voltage', nodes: [n[0], 'gnd'], wave: railWave(p) }); break;
      case 'input': elements.push({ id, type: 'voltage', nodes: [n[0], 'gnd'], wave: { kind: 'dc', offset: p.on ? p.high : p.low } }); break;
      case 'resistor': add({ id, type: 'resistor', nodes: two, ohms: p.ohms }); break;
      case 'capacitor': add({ id, type: 'capacitor', nodes: two, farads: p.farads }); break;
      case 'diode': add({ id, type: 'diode', nodes: two }); break;
      case 'led': add({ id, type: 'diode', nodes: two, model: ledModel(p.colour) }); break;
      case 'switch': add({ id, type: 'switch', nodes: two, closed: p.closed }); break;
      case 'transistor': add({ id, type: 'transistor', collector: n[0], base: n[1], emitter: n[2], model: { pnp: p.pnp, beta: p.beta } }); break;
      case 'mosfet': add({ id, type: 'mosfet', drain: n[0], gate: n[1], source: n[2], model: { pChannel: p.pChannel, threshold: p.threshold, k: p.k, ohms: p.ohms } }); break;
      case 'pot': {
        const [a, b] = potOhms(p);
        add({ id: `${id}.a`, type: 'resistor', nodes: [n[0], n[2]], ohms: a }, [points[0], points[2]]);
        add({ id: `${id}.b`, type: 'resistor', nodes: [n[2], n[1]], ohms: b }, [points[2], points[1]]);
        break;
      }
      case 'gate':
        elements.push({ id, type: 'gate', kind: p.kind, invert: p.invert, out: n.at(-1)!, inputs: n.slice(0, -1), high: p.high, ...(p.delay && { delay: p.delay }) });
        terminals.push({ point: p.to, element: id, k: 0 });
        break;
      case 'opamp':
        elements.push({ id, type: 'opamp', plus: n[0], minus: n[1], out: n[2], model: opAmpModel(p.high) });
        terminals.push({ point: p.to, element: id, k: 2 });
        break;
      case 'comparator':
        elements.push({ id, type: 'comparator', plus: n[0], minus: n[1], out: n[2], high: p.high, delay: p.delay, hysteresis: p.hysteresis + 2 * p.overdrive });
        terminals.push({ point: p.to, element: id, k: 0 });
        break;
      case 'photodiode':
        add({ id, type: 'diode', nodes: two, model: PHOTODIODE });
        add({ id: lightOf(id), type: 'current', nodes: [n[1], n[0]], wave: { kind: 'dc', offset: photocurrent(p) } }, [points[1], points[0]]);
        break;
      case 'decoder': {
        // Three inverters, and a NAND for each output.
        const inside = (k: number) => `${id} not A${k}`;
        for (const k of [0, 1, 2]) elements.push({ id: `${id}.a${k}`, type: 'gate', kind: 'and', invert: true, out: inside(k), inputs: [n[k]], high: p.high });
        for (let k = 0; k < 8; ++k) {
          elements.push({ id: `${id}.y${k}`, type: 'gate', kind: 'and', invert: true, out: n[4 + k], inputs: [n[3], ...[0, 1, 2].map((bit) => ((k >> bit) & 1 ? n[bit] : inside(bit)))], high: p.high });
          terminals.push({ point: points[4 + k], element: `${id}.y${k}`, k: 0 });
        }
        break;
      }
      case 'driver': {
        // Each output has a transistor to the motor supply and one to ground, and the one to ground is on unless this output
        // drives. The upper one stops at the current limit, which stands for the chopping of the real part.
        const [enable, direction, supply, ...outs] = n, not = `${id} not DIR`, overdrive = 2 * p.limit * DRIVER_OHMS;
        elements.push({ id: `${id}.not`, type: 'gate', kind: 'and', invert: true, out: not, inputs: [direction], high: p.high });
        outs.forEach((out, k) => {
          const [low, drive, gate] = ['low', 'drive', 'gate'].map((what) => `${id} ${what} ${k + 1}`), upper = `${id}.upper${k + 1}`, lower = `${id}.lower${k + 1}`;
          for (const [name, invert] of [[low, true], [drive, false]] as const) elements.push({ id: `${id}.${invert ? 'l' : 'd'}${k}`, type: 'gate', kind: 'and', invert, out: name, inputs: [enable, k ? not : direction], high: p.high });
          elements.push({ id: `${id}.g${k}`, type: 'sum', out: gate, inputs: [{ node: supply, gain: 1 }, { node: drive, gain: -1 }] });
          elements.push({ id: upper, type: 'mosfet', drain: out, gate, source: supply, model: { pChannel: true, threshold: p.high - overdrive, k: (2 * p.limit) / overdrive ** 2, ohms: 1e-3 } });
          elements.push({ id: lower, type: 'mosfet', drain: out, gate: low, source: 'gnd', model: { threshold: 1, k: 1 / (DRIVER_OHMS * (p.high - 1)), ohms: 1e-3 } });
          terminals.push({ point: points[3 + k], element: upper, k: 0 }, { point: points[3 + k], element: lower, k: 0 }, { point: points[2], element: upper, k: 2 });
        });
        break;
      }
      case 'timer': {
        if (!p.resetPin) n[3] = n[7]; // never reset
        elements.push({ id, type: 'timer', pins: n });
        points.forEach((point, k) => { if (endUsed(p, k)) terminals.push({ point, element: id, k }); });
        break;
      }
      case 'motor': add({ id, type: 'motor', nodes: two, henries: p.henries, ohms: p.ohms, torque: p.torque, emf: p.emf, inertia: p.inertia, friction: p.friction }); break;
      default: break; // wires, labels, grounds and outputs only join nets, and `blockElements` makes blocks
    }
  }
  // The input of an op amp, a comparator or a block that nothing drives has no voltage of its own. It reads 0 V.
  const reads = (p: Part, i: number) => ((p.type === 'opamp' || p.type === 'comparator') && i < 2) || (p.type === 'block' && blockInput(p, i)), used = s.parts.filter((p) => !['wire', 'label', 'output'].includes(p.type));
  const netsWhere = (keep: (p: Part, i: number) => boolean) => new Set(used.flatMap((p) => ends(p).filter((_, i) => keep(p, i)).map((e) => nets.at(e)!)));
  const driven = netsWhere((p, i) => !reads(p, i));
  for (const n of netsWhere(reads)) if (n !== 'gnd' && !driven.has(n)) elements.push({ id: `open ${n}`, type: 'resistor', nodes: [n, 'gnd'], ohms: 1 });
  return { circuit: { elements, step: s.step ?? (elements.length > LARGE ? LONG_STEP : STEP) }, terminals };
}

/** The part of the circuit that decides whether it can run at all. */
export const hasSource = (s: Schematic) => s.parts.some((p) => p.type === 'rail' || p.type === 'input' || p.type === 'block');
/** Where the blocks of a circuit join it: the net at each input and output. */
export function blockNets(s: Schematic, nets: Nets) {
  const byId = new Map(s.parts.map((p) => [p.id, p])), at = (id: string) => byId.get(id)!;
  return { out: (id: string) => nets.at(at(id).to)!, input: (id: string, port: number) => nets.at(ends(at(id))[port])! };
}
/** The current into the inputs of the blocks. That of their outputs is what is left over in the wires. */
export const blockTerminals = (s: Schematic): Terminal[] => s.parts.flatMap((p) => (p.type === 'block'
  ? inputParts(p.block).map((name, port) => ({ point: ends(p)[port], element: `${p.id}.${name}`, k: 0 })) : []));

// ---- currents in wires

/**
 * Works out the current in every wire from the currents of the parts it joins. The engine treats joined wires as one
 * point, so the split between parallel wires is a convention: every wire counts as the same small resistance.
 * @returns a function from the current into each terminal to the current from start to end of each wire, by part id
 */
export function wireCurrents(s: Schematic, terminals: Terminal[]): (amps: ArrayLike<number>) => Map<string, number> {
  const wires = s.parts.filter((p) => p.type === 'wire'), groups = new Groups();
  for (const w of wires) groups.join(key(w.from), key(w.to));
  const islands = new Map<string, { points: Map<string, number>; matrix: number[][]; wires: typeof wires; inverse: number[][] }>();
  for (const w of wires) {
    const root = groups.find(key(w.from));
    if (!islands.has(root)) islands.set(root, { points: new Map(), matrix: [], wires: [], inverse: [] });
    const island = islands.get(root)!;
    island.wires.push(w);
    const [a, b] = [w.from, w.to].map((e) => {
      const k = key(e);
      if (!island.points.has(k)) { island.points.set(k, island.points.size); island.matrix.forEach((row) => row.push(0)); island.matrix.push(Array<number>(island.points.size).fill(0)); }
      return island.points.get(k)!;
    });
    const m = island.matrix;
    m[a][a] += 1; m[b][b] += 1; m[a][b] -= 1; m[b][a] -= 1;
  }
  // Grounds, supplies, inputs, outputs of blocks and shared labels take whatever current is left over.
  const shared = (name: string) => s.parts.filter((p) => p.type === 'label' && p.name === name).length > 1;
  const open = new Set<string>();
  for (const p of s.parts) {
    if (p.type !== 'ground' && p.type !== 'rail' && p.type !== 'input' && p.type !== 'block' && !(p.type === 'label' && shared(p.name))) continue;
    const at = key(p.type === 'block' ? p.to : p.from), root = groups.find(at), island = islands.get(root), i = island?.points.get(at);
    if (island && i !== undefined) { island.matrix[i][i] += 1; open.add(root); }
  }
  for (const [root, island] of islands) {
    if (!open.has(root)) island.matrix[0][0] += 1;
    island.inverse = invert(island.matrix);
  }
  const places = terminals.map(({ point }) => { const island = islands.get(groups.find(key(point))); return island && { island, i: island.points.get(key(point))! }; });
  return (amps) => {
    const flow = new Map<string, number>();
    for (const island of islands.values()) {
      const drawn = new Float64Array(island.points.size);
      places.forEach((place, k) => { if (place?.island === island) drawn[place.i] -= amps[k]; });
      const level = island.inverse.map((row) => row.reduce((sum, v, i) => sum + v * drawn[i], 0));
      for (const w of island.wires) flow.set(w.id, level[island.points.get(key(w.from))!] - level[island.points.get(key(w.to))!]);
    }
    return flow;
  };
}
/** Inverse of a small symmetric positive definite matrix. */
function invert(matrix: number[][]): number[][] {
  const n = matrix.length, a = matrix.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let k = 0; k < n; ++k) {
    const pivot = a[k][k];
    for (let j = 0; j < 2 * n; ++j) a[k][j] /= pivot;
    for (let i = 0; i < n; ++i) {
      const f = a[i][k];
      if (i !== k && f) for (let j = 0; j < 2 * n; ++j) a[i][j] -= f * a[k][j];
    }
  }
  return a.map((row) => row.slice(n));
}

// ---- finding things

/** The space that words take up. The width is an estimate, because it depends on the font. */
export const textBox = ({ from: [x, y], text, size }: PartOf<'text'>): Box => [x, y - 0.6 * size, x + 0.58 * size * text.length, y + 0.6 * size];

export function schematicBox({ parts }: Schematic): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const include = ([x, y]: At, by: number, wide = by) => { box[0] = Math.min(box[0], x - wide); box[1] = Math.min(box[1], y - by); box[2] = Math.max(box[2], x + wide); box[3] = Math.max(box[3], y + by); };
  for (const p of parts) {
    ends(p).forEach((e) => include(e, 10));
    if (p.type === 'text') { const [l, t, r, b] = textBox(p); include([l, t], 0); include([r, b], 0); }
    if (p.type === 'label') { const w = 12 + 6.6 * p.name.length, right = p.to[0] >= p.from[0]; include([p.from[0] + (right ? w / 2 + 6 : -w / 2 - 6), p.from[1]], 8, w / 2); }
    if (p.type === 'rail' || p.type === 'input' || p.type === 'output') include(p.to, 14, 26);
    if (p.type === 'transistor' || p.type === 'mosfet') include([p.to[0] + 34, p.to[1]], 8, 34);
    if (p.type === 'timer') { include(p.from, 10); include([p.from[0] + 4 * p.pitch, p.from[1] + 4 * p.pitch], 16); }
    if (p.type === 'block') { const { x, y } = blockOf(p); include([x, y + 20], 60, 60); }
    if (p.type === 'motor') include([(p.from[0] + p.to[0]) / 2, (p.from[1] + p.to[1]) / 2], 20, 64);
  }
  return parts.length ? box : [-300, -170, 300, 170];
}
const toSegment = (p: Point, [x, y]: At, [a, b]: At) => {
  const length = (a - x) ** 2 + (b - y) ** 2 || 1, t = Math.max(0, Math.min(1, ((p.x - x) * (a - x) + (p.y - y) * (b - y)) / length));
  return Math.hypot(p.x - x - t * (a - x), p.y - y - t * (b - y));
};
/** The part under the pointer. Wires come last, because everything else sits on top of them. */
export function partAt({ parts }: Schematic, p: Point): Part | undefined {
  const reach = (q: Part) => {
    if (q.type === 'text') { const [l, t, r, b] = textBox(q); return p.x > l && p.x < r && p.y > t && p.y < b ? 0 : Infinity; }
    if (q.type === 'block') { const { x, y } = blockOf(q); return Math.abs(p.x - x) < 36 && Math.abs(p.y - y) < 38 ? 0 : Infinity; }
    if (q.type === 'decoder') { const [x, y] = q.from; return p.x > x + 8 && p.x < x + DECODER.width - 8 && p.y > y - 12 && p.y < y + DECODER.height + 12 ? 0 : Infinity; }
    if (q.type === 'driver') { const [x, y] = q.from; return p.x > x + 8 && p.x < x + DRIVER.width - 8 && p.y > y - 16 && p.y < y + DRIVER.height + 16 ? 0 : Infinity; }
    if (q.type === 'timer') { const [x, y] = q.from, w = 4 * q.pitch; return p.x > x + 8 && p.x < x + w - 8 && p.y > y - 8 && p.y < y + w + 8 ? 0 : Infinity; }
    if (q.type === 'pot') { const [a, b] = ends(q); return toSegment(p, a, b) - 6; }
    const slack = q.type === 'wire' ? 0 : q.type === 'input' ? 8 : q.type === 'gate' || q.type === 'opamp' || q.type === 'comparator' || q.type === 'photodiode' || q.type === 'motor' || q.type === 'transistor' || q.type === 'mosfet' ? 10 : 6;
    return toSegment(p, q.from, q.to) - slack;
  };
  const nearest = (list: Part[]) => list.map((q) => [q, reach(q)] as const).filter(([, d]) => d < 5).sort((a, b) => a[1] - b[1])[0]?.[0];
  return nearest(parts.filter((q) => q.type !== 'wire')) ?? nearest(parts.filter((q) => q.type === 'wire'));
}

/** Where a part is probed: its output if it has one, or else its first end that is not grounded. */
export function probeNet(p: Part, nets: Nets): string | undefined {
  const points = ends(p), first = p.type === 'gate' || p.type === 'opamp' || p.type === 'comparator' || p.type === 'block' ? points.at(-1)! : p.type === 'timer' ? points[2] : p.type === 'decoder' ? points[4] : p.type === 'driver' ? points[3] : undefined;
  return (first ? [first] : points).map((e) => nets.at(e)).find((n) => n && n !== 'gnd');
}

/** What a person would call a part: its own name, the label on its net, or its id. */
export function titleOf(p: Part, nets: Nets): string {
  if ((p.type === 'switch' || p.type === 'pot' || p.type === 'label' || p.type === 'photodiode') && p.name) return p.name;
  if (p.type === 'text') return p.text;
  if (p.type === 'block') return p.block.name;
  if (p.type === 'switch' && p.momentary) return 'Push button';
  if (p.type === 'input' || p.type === 'rail') { const net = nets.at(p.from); if (net && !/^-?\d+,-?\d+$/.test(net)) return net; }
  return p.id;
}
/** What a person would call one end of a part. */
export const pinName = (p: Part, i: number): string => (p.type === 'timer' ? ['ground', 'trigger', 'output', 'reset', 'control', 'threshold', 'discharge', 'supply'][i]
  : p.type === 'decoder' ? ['input A0', 'input A1', 'input A2', 'enable'][i] ?? `output ${i - 4}`
  : p.type === 'driver' ? ['enable', 'direction', 'motor supply', 'output 1', 'output 2'][i]
  : p.type === 'block' ? (!blockInput(p, i) ? 'output' : BLOCKS[p.block.type].inputs === 2 ? `input ${'AB'[i]}` : 'input')
  : p.type === 'led' || p.type === 'diode' || p.type === 'photodiode' ? ['anode', 'cathode'][i]
  : p.type === 'opamp' || p.type === 'comparator' ? ['input +', 'input −', 'output'][i]
  : p.type === 'transistor' ? ['collector', 'base', 'emitter'][i] : p.type === 'mosfet' ? ['drain', 'gate', 'source'][i]
    : p.type === 'gate' ? (i === p.inputs ? 'output' : `input ${i + 1}`) : p.type === 'pot' && i === 2 ? 'wiper' : `end ${i + 1}`);
/** Name of a net for the scope. */
export function netTitle(s: Schematic, net: string): string {
  if (!/^-?\d+,-?\d+$/.test(net)) return net;
  const nets = netsOf(s), at = (type: PartType) => s.parts.find((p) => p.type === type && nets.at(p.from) === net);
  const block = s.parts.find((p) => p.type === 'block' && nets.at(p.to) === net);
  if (block) return titleOf(block, nets);
  if (at('output')) return 'Output';
  if (at('rail')) return 'Supply';
  const order: PartType[] = ['timer', 'opamp', 'comparator', 'transistor', 'mosfet', 'gate', 'decoder', 'driver', 'motor'], rank = (p: Part) => { const i = order.indexOf(p.type); return i < 0 ? order.length : i; };
  const touching = [...s.parts].sort((a, b) => rank(a) - rank(b)).flatMap((p) => (p.type === 'wire' ? [] : ends(p).map((e, i) => [p, e, i] as const))).find(([, e]) => nets.at(e) === net);
  if (!touching) return net;
  const [p, , i] = touching;
  // The drawing does not show ids, so a part that is the only one of its kind goes by its kind.
  const alone = s.parts.filter((q) => q.type === p.type).length === 1;
  if (p.type === 'block') return `${p.block.name} ${pinName(p, i)}`;
  return `${alone ? (p.type === 'timer' ? '555' : PART_NAMES[p.type]) : p.id} ${p.type === 'gate' && i < p.inputs ? 'input' : pinName(p, i)}`;
}
/** Lowest and highest voltage the supplies and inputs give. */
export function voltageRange({ parts }: Schematic): [number, number] {
  const levels = parts.flatMap((p) => (p.type === 'input' ? [p.low, p.high] : p.type === 'rail' ? (p.shape === 'constant' ? [p.volts] : [p.volts - p.amplitude, p.volts + p.amplitude]) : []));
  const low = Math.min(0, ...levels), high = Math.max(0, ...levels);
  return high > low ? [low, high] : [0, 5];
}
