// Turns a project into the circuit the engine solves, and lists the parts it needs.
import { expand } from '../../engine/js/blocks.mjs';
import type { BlockElement, Circuit, Level, PrimitiveElement } from '../../engine/js/engine.mjs';
import { ROOM, USUAL, withNoise } from './conditions';
import { AD633, DRIFT, FEEDBACK, MULTIPLIER_ERROR, MULTIPLIER_OFFSET, NOISE_DENSITY, RESET_OHMS, SUPPLY, SWITCH_OHMS, TL072, TYPICAL_OFFSET, nearestOhms } from './parts';
import type { Block, Integrator } from './block';
import type { Project } from './project';

export const STEP = 5e-6;
export const RESISTOR_TOLERANCE = 0.01, CAPACITOR_TOLERANCE = 0.05;

export const nodeOf = (id: string) => `out:${id}`;

const PLUS = 'supply+', MINUS = 'supply-';
/** Resistor from a supply that sets an integrator's start value, or null for a start at 0 V. */
export const startOhms = (b: Integrator) => (Math.abs(b.initial) < 0.01 ? null : nearestOhms((SUPPLY * RESET_OHMS) / Math.abs(b.initial)));
/** The start value that the resistors on the board give. */
export const startVolts = (b: Integrator) => { const ohms = startOhms(b); return ohms ? (Math.sign(b.initial) * SUPPLY * RESET_OHMS) / ohms : 0; };

function integrator(b: Integrator, out: string, input: string, level: Level, held: boolean): BlockElement {
  const ohms = startOhms(b);
  // The reset circuit inverts, so a positive start value comes from the negative supply.
  const start = ohms ? { node: b.initial > 0 ? MINUS : PLUS, ohms } : undefined;
  return {
    id: b.id, type: 'integrator', out, inputs: [{ node: input, gain: b.gain }], farads: b.farads,
    initial: level === 'ideal' ? b.initial : startVolts(b), reset: { held, onOhms: SWITCH_OHMS, ohms: RESET_OHMS, start },
  };
}

function toElement(b: Block, out: string, input: (port: number) => string, level: Level, held: boolean): BlockElement | PrimitiveElement {
  const id = b.id;
  switch (b.type) {
    case 'integrator': return integrator(b, out, input(0), level, held);
    case 'summer': return { id, type: 'summer', out, inputs: b.gains.map((gain, port) => ({ node: input(port), gain })) };
    case 'inverter': return { id, type: 'summer', out, inputs: [{ node: input(0), gain: 1 }] };
    case 'multiplier': return { id, type: 'multiplier', out, inputs: [input(0), input(1)] };
    case 'coefficient': return { id, type: 'coefficient', out, input: input(0), gain: b.value };
    case 'source': return {
      id, type: 'voltage', nodes: [out, 'gnd'],
      wave: b.shape === 'constant' ? { kind: 'dc', offset: b.volts }
        : b.shape === 'sine' ? { kind: 'sine', amplitude: b.volts, hertz: b.hertz }
          : { kind: 'square', offset: 0, amplitude: b.volts, hertz: b.hertz, duty: 0.5 },
    };
  }
}

/** A repeatable number from -1 to 1 for one part in one set. */
export function spread(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 13), 1540483477);
  return (((h ^ (h >>> 15)) >>> 0) / 4294967295) * 2 - 1;
}

/** The node at each output and input of a block. */
export type Joins = { out: (id: string) => string; input: (id: string, port: number) => string };
/** An input with no wire is grounded. `held` keeps every integrator in reset. */
export function toCircuit(p: Project, level: Level, held = false): Circuit<PrimitiveElement> {
  const wires = new Map(p.wires.map((w) => [`${w.to}:${w.port}`, w.from]));
  const input = (id: string, port: number) => { const from = wires.get(`${id}:${port}`); return from === undefined ? 'gnd' : nodeOf(from); };
  const elements = blockElements(p.blocks, { out: nodeOf, input }, p, level, held);
  if (level === 'ideal') return { elements, step: STEP };
  return { elements: withNoise(elements, p.conditions ?? USUAL, blockNoise(p.blocks)), step: STEP, seed: p.partSet + 1 };
}

/** Noise of the op amps inside blocks, and `other` for the rest. */
export function blockNoise(blocks: Block[], other: number = NOISE_DENSITY.TL072) {
  const inside = new Map(blocks.map((b) => [`${b.id}.U1`, b.type === 'multiplier' ? NOISE_DENSITY.AD633 : NOISE_DENSITY.TL072]));
  return (e: PrimitiveElement) => inside.get(e.id) ?? other;
}

/** What the engine solves in the place of blocks, with the tolerance and drift of the project's parts. */
export function blockElements(blocks: Block[], joins: Joins, p: Pick<Project, 'partSet' | 'conditions'>, level: Level, held = false): PrimitiveElement[] {
  const elements: (BlockElement | PrimitiveElement)[] = blocks.map((b) => toElement(b, joins.out(b.id), (port) => joins.input(b.id, port), level, held));
  if (level === 'component') {
    const starts = blocks.filter((b) => b.type === 'integrator' && startOhms(b)) as Integrator[];
    if (starts.some((b) => b.initial < 0)) elements.push({ id: PLUS, type: 'voltage', nodes: [PLUS, 'gnd'], wave: { kind: 'dc', offset: SUPPLY } });
    if (starts.some((b) => b.initial > 0)) elements.push({ id: MINUS, type: 'voltage', nodes: [MINUS, 'gnd'], wave: { kind: 'dc', offset: -SUPPLY } });
  }
  const expanded = expand({ elements, opamp: TL072, multiplier: AD633, nearestOhms }, level).elements;
  if (level === 'ideal' || !(p.partSet || p.conditions)) return expanded;
  const conditions = p.conditions ?? USUAL, warmer = conditions.celsius - ROOM;
  const multipliers = new Set(blocks.filter((b) => b.type === 'multiplier').map((b) => `${b.id}.U1`));
  const vary = (e: PrimitiveElement): PrimitiveElement => {
    if (/\.S\d$/.test(e.id)) return e; // a switch
    // How far this part is from its nominal value, and which way it drifts. Both halves of a potentiometer drift together.
    const s = p.partSet ? spread(`${e.id}/${p.partSet}`) : 0, d = warmer * spread(`${e.id.replace(/R(top|bottom)$/, 'P1')}/${p.partSet}/drift`);
    if (e.type === 'resistor') return { ...e, ohms: e.ohms * (1 + RESISTOR_TOLERANCE * s) * (1 + DRIFT.resistor * d) };
    // Every polyester capacitor rises with temperature.
    if (e.type === 'capacitor') return { ...e, farads: e.farads * (1 + CAPACITOR_TOLERANCE * s) * (1 + (e.farads === 1e-6 ? DRIFT.polyester * warmer : DRIFT.c0g * d)) };
    if (e.type === 'product') return { ...e, gain: e.gain * (1 + MULTIPLIER_ERROR * s) * (1 + DRIFT.multiplier * d) };
    if (e.type === 'opamp') return { ...e, model: { ...e.model, offset: multipliers.has(e.id) ? MULTIPLIER_OFFSET * s : TYPICAL_OFFSET * s + DRIFT.offset * d } };
    return e;
  };
  const varied = new Map(expanded.map((e) => [e.id, vary(e)])), ohms = (id: string) => { const e = varied.get(id); return e?.type === 'resistor' ? e.ohms : 0; };
  // The start value follows the resistors that set it.
  for (const b of blocks) {
    const c = varied.get(`${b.id}.C1`);
    if (b.type === 'integrator' && c?.type === 'capacitor' && startOhms(b)) c.initial = (Math.sign(b.initial) * SUPPLY * ohms(`${b.id}.R3`)) / ohms(`${b.id}.R2`);
  }
  return [...varied.values()];
}

// ---- parts

export const integratorOhms = (b: Integrator) => nearestOhms(1 / (b.gain * b.farads) - SWITCH_OHMS);
/** The gain those parts give. */
export const integratorGain = (b: Integrator) => 1 / ((integratorOhms(b) + SWITCH_OHMS) * b.farads);
export const summerOhms = (gain: number) => nearestOhms(FEEDBACK / gain);

/** A value with an SI prefix, such as 4.75 kΩ. */
export function engineering(value: number, unit: string): string {
  for (const [size, prefix] of [[1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']] as const)
    if (Math.abs(value) >= size * 0.9999) return `${Number((value / size).toPrecision(3))} ${prefix}${unit}`;
  return `0 ${unit}`;
}

const OP_AMP = ['U1', 'TL072, one of two op amps'] as const;
export function partsOf(b: Block): (readonly [string, string])[] {
  const resistor = (ohms: number) => `${engineering(ohms, 'Ω')}, 1%`;
  switch (b.type) {
    case 'integrator': {
      const start = startOhms(b);
      return [
        ['R1', resistor(integratorOhms(b))], ['C1', `${engineering(b.farads, 'F')}, 5%, film or C0G`], OP_AMP,
        ...(start ? [['R2', resistor(start)] as const] : []), ['R3', resistor(RESET_OHMS)], ['S1, S2', 'DG403, one of two pairs'],
      ];
    }
    case 'summer': return [['R1', resistor(summerOhms(b.gains[0]))], ['R2', resistor(summerOhms(b.gains[1]))], ['Rf', resistor(10e3)], OP_AMP];
    case 'inverter': return [['R1, Rf', resistor(10e3)], OP_AMP];
    case 'coefficient': return [['P1', '10 kΩ potentiometer'], OP_AMP];
    case 'multiplier': return [['U1', 'AD633 multiplier']];
    case 'source': return [];
  }
}

export function partTotals(blocks: Block[]): [string, number][] {
  const count = (type: Block['type']) => blocks.filter((b) => b.type === type).length;
  const integrators = count('integrator'), summers = count('summer'), inverters = count('inverter'), pots = count('coefficient');
  const started = blocks.filter((b) => b.type === 'integrator' && startOhms(b)).length;
  return [
    ['Op amp sections', integrators + summers + inverters + pots],
    ['Resistors', 2 * integrators + started + 3 * summers + 2 * inverters],
    ['Capacitors', integrators],
    ['Potentiometers', pots],
    ['Switch pairs', integrators],
    ['Multiplier chips', count('multiplier')],
  ];
}
