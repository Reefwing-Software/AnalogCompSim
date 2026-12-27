// Turns a project into the circuit the engine solves, and lists the parts it needs.
import { expand } from '../../engine/js/blocks.mjs';
import type { BlockElement, Circuit, Level, PrimitiveElement } from '../../engine/js/engine.mjs';
import { FEEDBACK, TL072, TYPICAL_OFFSET, nearestOhms } from './parts';
import type { Block, Integrator, Project } from './project';

export const STEP = 5e-6;
const RESISTOR_TOLERANCE = 0.01, CAPACITOR_TOLERANCE = 0.05;

export const nodeOf = (id: string) => `out:${id}`;

function toElement(b: Block, input: (port: number) => string): BlockElement | PrimitiveElement {
  const out = nodeOf(b.id), id = b.id;
  switch (b.type) {
    case 'integrator': return { id, type: 'integrator', out, inputs: [{ node: input(0), gain: b.gain }], farads: b.farads, initial: b.initial };
    case 'summer': return { id, type: 'summer', out, inputs: b.gains.map((gain, port) => ({ node: input(port), gain })) };
    case 'inverter': return { id, type: 'summer', out, inputs: [{ node: input(0), gain: 1 }] };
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
function spread(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 13), 1540483477);
  return (((h ^ (h >>> 15)) >>> 0) / 4294967295) * 2 - 1;
}

/** An input with no wire is grounded. */
export function toCircuit(p: Project, level: Level): Circuit<PrimitiveElement> {
  const wires = new Map(p.wires.map((w) => [`${w.to}:${w.port}`, w.from]));
  const elements = p.blocks.map((b) => toElement(b, (port) => {
    const from = wires.get(`${b.id}:${port}`);
    return from === undefined ? 'gnd' : nodeOf(from);
  }));
  const circuit = { ...expand({ elements, opamp: TL072, nearestOhms }, level), step: STEP };
  if (level === 'ideal' || !p.partSet) return circuit;
  const vary = (e: PrimitiveElement): PrimitiveElement => {
    const s = spread(`${e.id}/${p.partSet}`);
    if (e.type === 'resistor') return { ...e, ohms: e.ohms * (1 + RESISTOR_TOLERANCE * s) };
    if (e.type === 'capacitor') return { ...e, farads: e.farads * (1 + CAPACITOR_TOLERANCE * s) };
    if (e.type === 'opamp') return { ...e, model: { ...e.model, offset: TYPICAL_OFFSET * s } };
    return e;
  };
  return { ...circuit, elements: circuit.elements.map(vary) };
}

// ---- parts

export const integratorOhms = (b: Integrator) => nearestOhms(1 / (b.gain * b.farads));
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
    case 'integrator': return [['R1', resistor(integratorOhms(b))], ['C1', `${engineering(b.farads, 'F')}, 5%, film or C0G`], OP_AMP];
    case 'summer': return [['R1', resistor(summerOhms(b.gains[0]))], ['R2', resistor(summerOhms(b.gains[1]))], ['Rf', resistor(10e3)], OP_AMP];
    case 'inverter': return [['R1, Rf', resistor(10e3)], OP_AMP];
    case 'coefficient': return [['P1', '10 kΩ potentiometer'], OP_AMP];
    case 'source': return [];
  }
}

export function partTotals(p: Project): [string, number][] {
  const count = (type: Block['type']) => p.blocks.filter((b) => b.type === type).length;
  const integrators = count('integrator'), summers = count('summer'), inverters = count('inverter'), pots = count('coefficient');
  return [
    ['Op amp sections', integrators + summers + inverters + pots],
    ['Resistors', integrators + 3 * summers + 2 * inverters],
    ['Capacitors', integrators],
    ['Potentiometers', pots],
  ];
}
