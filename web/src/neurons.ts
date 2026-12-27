// Spiking neurons from stocked parts, and two small networks of them.
//
// A capacitor is the membrane. An op amp compares its voltage with a threshold that has two values: the output goes low
// at the upper one, which starts a spike, and high again at the lower one, which ends it. While the output is low, a
// resistor and a diode empty the capacitor. A second op amp turns the low output into a spike that is high.
import { type Project, emptyProject } from './project';
import { MOSFETS, type Part, netsOf } from './schematic';

export type At = [x: number, y: number];
export const SUPPLY = 5;

/** Values of a neuron. `input` is the resistor that its stimulus drives, and `leak` the one from its membrane to ground, if it has one. */
export type Neuron = { farads: number; input: number; leak: number | null; reset: number };
export const NEURON: Neuron = { farads: 100e-9, input: 330e3, leak: 470e3, reset: 10e3 };
/** A neuron of the rhythm. It fires faster, and leaks into its tired supply. */
export const PACER: Neuron = { farads: 47e-9, input: 1e6, leak: null, reset: 22e3 };
/** Resistors that set the thresholds: from the supply, to ground and from the output. */
export const THRESHOLD = { up: 100e3, down: 33e3, feedback: 100e3 };
/** What makes a neuron of the rhythm tire: its supply is a capacitor that fills through one resistor and that each spike empties a little through the other. */
export const FATIGUE = { fill: 330e3, farads: 4.7e-6, drain: 1.5e3 };
/** How long a spike holds the other neuron down: a capacitor that a spike fills, and the resistor that empties it into a MOSFET's gate. */
export const HOLD = { fill: 1e3, farads: 100e-9, empty: 220e3, pull: 1e3 };

/** The parts of a new circuit, and ways to add to them. */
export function drawing() {
  const parts: Part[] = [], counts = new Map<string, number>();
  const id = (prefix: string) => { const n = (counts.get(prefix) ?? 0) + 1; counts.set(prefix, n); return `${prefix}${n}`; };
  const wire = (...points: At[]) => points.slice(1).forEach((to, i) => parts.push({ id: id('W'), type: 'wire', from: points[i], to }));
  /** A label to the right (1), to the left (-1) or above (0). */
  const label = (name: string, from: At, side: 1 | 0 | -1) => parts.push({ id: id('N'), type: 'label', name, from, to: [from[0] + 32 * side, from[1] - (side ? 0 : 32)] });
  const resistor = (ohms: number, from: At, to: At) => parts.push({ id: id('R'), type: 'resistor', ohms, from, to });
  const capacitor = (farads: number, from: At, to: At) => parts.push({ id: id('C'), type: 'capacitor', farads, from, to });
  const diode = (from: At, to: At) => parts.push({ id: id('D'), type: 'diode', from, to });
  const ground = (from: At) => parts.push({ id: id('GND'), type: 'ground', from, to: [from[0], from[1] + 24] });
  const supply = (from: At, [dx, dy]: At = [0, -32]) => parts.push({ id: id('V'), type: 'rail', shape: 'constant', volts: SUPPLY, amplitude: 0, hertz: 1, duty: 0.5, from, to: [from[0] + dx, from[1] + dy] });
  const opamp = ([x, y]: At) => parts.push({ id: id('U'), type: 'opamp', high: SUPPLY, mirror: false, from: [x, y], to: [x + 96, y] });
  const title = (text: string, from: At, size = 24) => parts.push({ id: id('T'), type: 'text', text, size, from, to: [from[0] + 32, from[1]] });

  /** A potentiometer that sets a stimulus. Returns its wiper. */
  const stimulus = (name: string, position: number, [x, y]: At): At => {
    parts.push({ id: id('RV'), type: 'pot', name, ohms: 10e3, position, from: [x, y + 64], to: [x + 32, y - 64] });
    supply([x, y - 64]);
    ground([x, y + 64]);
    return [x + 32, y];
  };
  /** Half of the supply, for the op amps that invert. */
  const half = ([x, y]: At) => {
    supply([x, y]);
    resistor(100e3, [x, y], [x, y + 64]);
    resistor(100e3, [x, y + 64], [x, y + 128]);
    label('HALF', [x, y + 64], 1);
    ground([x, y + 128]);
  };
  /**
   * A neuron whose input resistor starts at a point. `inhibitors` are nets that empty the membrane while they are low.
   * Returns the outputs of its two op amps and a point of its membrane.
   */
  const neuron = ({ farads, input, leak, reset }: Neuron, [x, y]: At, inhibitors: string[] = []): { low: At; spike: At; membrane: At } => {
    const at = (a: number, b: number): At => [x + a, y + b], top = -72;
    resistor(input, at(0, 0), at(64, 0));
    wire(at(64, 0), at(96, 0), ...(leak ? [at(160, 0)] : []), at(208, 0), at(256, 0));
    capacitor(farads, at(96, 0), at(96, 64));
    ground(at(96, 64));
    if (leak) { resistor(leak, at(160, 0), at(160, 64)); ground(at(160, 64)); }
    // The way out of the membrane during a spike.
    wire(at(208, 0), at(208, top));
    resistor(reset, at(208, top), at(272, top));
    diode(at(272, top), at(320, top));
    wire(at(320, top), at(368, top), at(368, 16));
    inhibitors.forEach((name, i) => {
      const row = top - 40 * (i + 1);
      wire(at(272, row + 40), at(272, row));
      diode(at(272, row), at(320, row));
      label(name, at(320, row), 1);
    });
    // The comparator and its two thresholds.
    opamp(at(256, 16));
    wire(at(256, 32), at(240, 32), at(240, 112));
    supply(at(144, 112), [-32, 0]);
    resistor(THRESHOLD.up, at(144, 112), at(208, 112));
    wire(at(208, 112), at(240, 112), at(272, 112));
    resistor(THRESHOLD.down, at(240, 112), at(240, 176));
    ground(at(240, 176));
    resistor(THRESHOLD.feedback, at(272, 112), at(336, 112));
    wire(at(336, 112), at(368, 112), at(368, 16));
    wire(at(352, 16), at(368, 16), at(432, 16));
    // The inverter.
    opamp(at(432, 32));
    label('HALF', at(432, 48), -1);
    return { low: at(368, 16), spike: at(528, 32), membrane: at(208, top) };
  };
  return { parts, wire, label, resistor, capacitor, diode, ground, supply, title, opamp, stimulus, half, neuron, id };
}

function single(): Part[] {
  const { parts, title, stimulus, half, neuron, label, wire } = drawing();
  title('Leaky integrate-and-fire neuron', [-96, -136]);
  const wiper = stimulus('Stimulus', 0.9, [-64, 0]);
  wire(wiper, [0, 0]);
  const { spike, membrane } = neuron(NEURON, [0, 0]);
  label('SPIKE', spike, 1);
  label('MEMBRANE', membrane, -1);
  half([608, 16]);
  return parts;
}

/** Each spike empties every membrane, so the neuron with the strongest stimulus always gets there first. */
function winner(): Part[] {
  const { parts, title, stimulus, half, neuron, label, wire } = drawing(), names = ['A', 'B', 'C'];
  title('Winner-take-all: the strongest one fires', [-96, -232]);
  names.forEach((name, i) => {
    const x = i > 1 ? 800 : 0, y = i % 2 * 432;
    title(`Neuron ${name}`, [x - 96, y - 136], 18);
    wire(stimulus(`Stimulus ${name}`, [0.8, 0.9, 0.85][i], [x - 64, y]), [x, y]);
    const { low, spike } = neuron(NEURON, [x, y], names.filter((other) => other !== name).map((other) => `LOW_${other}`));
    wire(low, [low[0] + 32, low[1]], [low[0] + 32, low[1] - 48]);
    label(`LOW_${name}`, [low[0] + 32, low[1] - 48], 1);
    label(`SPIKE_${name}`, spike, 1);
  });
  half([800, 384]);
  return parts;
}

/** Two neurons that hold each other down and tire as they fire, so they take turns. */
function rhythm(): Part[] {
  const { parts, title, half, neuron, label, wire, resistor, capacitor, diode, ground, supply, id } = drawing();
  title('Half-centre oscillator', [-400, -168]);
  const row = 416, balance: At = [-368, row / 2];
  parts.push({ id: id('RV'), type: 'pot', name: 'Balance', ohms: 100e3, position: 0.45, from: [balance[0], balance[1] - 32], to: [balance[0] - 32, balance[1] + 32] });
  supply([balance[0] - 32, balance[1]], [-32, 0]);
  ['A', 'B'].forEach((name, i) => {
    const y = i * row, other = i ? 'A' : 'B', at = (a: number, b: number): At => [a, y + b];
    title(`Neuron ${name}`, at(-48, -56), 18);
    // The supply of the neuron, which each spike drains.
    wire([balance[0], balance[1] + (i ? 32 : -32)], [balance[0], y], at(-336, 0));
    resistor(FATIGUE.fill, at(-336, 0), at(-272, 0));
    wire(at(-272, 0), at(-240, 0), at(-176, 0), at(0, 0));
    capacitor(FATIGUE.farads, at(-240, 0), at(-240, 64));
    ground(at(-240, 64));
    resistor(FATIGUE.drain, at(-176, 0), at(-176, 64));
    diode(at(-176, 64), at(-128, 64));
    label(`LOW_${name}`, at(-128, 64), 1);
    wire(at(-240, 0), at(-240, -32));
    label(`DRIVE_${name}`, at(-240, -32), 1);
    const { low, spike, membrane } = neuron(PACER, at(0, 0));
    wire(low, [low[0] + 32, low[1]], [low[0] + 32, low[1] - 48]);
    label(`LOW_${name}`, [low[0] + 32, low[1] - 48], 1);
    label(`MEMBRANE_${name}`, membrane, -1);
    // A spike fills a capacitor, which keeps the MOSFET on for a while, and that holds the other membrane near ground.
    const [x, z] = spike, by = (a: number, b: number): At => [x + a, z + b];
    wire(spike, by(24, 0), by(24, -48));
    label(`SPIKE_${name}`, by(24, -48), 1);
    diode(by(24, 0), by(72, 0));
    resistor(HOLD.fill, by(72, 0), by(136, 0));
    wire(by(136, 0), by(160, 0), by(224, 0), by(288, 0));
    capacitor(HOLD.farads, by(160, 0), by(160, 64));
    ground(by(160, 64));
    resistor(HOLD.empty, by(224, 0), by(224, 64));
    ground(by(224, 64));
    parts.push({ id: id('Q'), type: 'mosfet', pChannel: false, ...MOSFETS.n, mirror: false, from: by(288, 0), to: by(336, 0) });
    ground(by(336, 16));
    resistor(HOLD.pull, by(336, -80), by(336, -16));
    label(`MEMBRANE_${other}`, by(336, -80), 1);
  });
  half([1040, row / 2 - 48]);
  return parts;
}

export const circuit = (name: string, parts: Part[], probes: (string | At)[], step?: number): Project => {
  const nets = netsOf({ parts });
  return { ...emptyProject(), name, probes: probes.map((p) => (typeof p === 'string' ? p : nets.at(p)!)), schematic: { parts, ...(step && { step }) } };
};

export const RHYTHM = 'Rhythm generator';
export const NEURAL: Record<string, Project> = {
  'Spiking neuron': circuit('Spiking neuron', single(), ['MEMBRANE', 'SPIKE']),
  'Winner-take-all': circuit('Winner-take-all', winner(), ['SPIKE_A', 'SPIKE_B', 'SPIKE_C']),
  [RHYTHM]: circuit(RHYTHM, rhythm(), ['SPIKE_A', 'SPIKE_B', 'DRIVE_A', 'DRIVE_B'], 25e-6),
};
