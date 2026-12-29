// Three small neural networks, one each to compute, to remember and to learn.
//
// The first two are drawn from stocked parts on one 5 V supply. A neuron there is an op amp that compares the weighted
// sum of its inputs with a threshold, so its output is at one end of the supply or the other. The third is a block
// diagram on ±12 V, because its weights are voltages that change, which takes multipliers.
import { type At, SUPPLY, circuit, drawing } from './neurons';
import { type Block, type Project, type Wire, emptyProject } from './project';
import type { Part } from './schematic';

// ---- XOR

/** Resistors of the XOR network: every weight of one, and the larger one of each divider. */
export const XOR = { weight: 100e3, bias: 300e3 } as const;

/**
 * AND and OR are the hidden neurons, and the output neuron fires for OR without AND. The neuron at the bottom has the same
 * two inputs and a threshold that can be set anywhere, and still cannot do it alone.
 */
function xor(): Part[] {
  const { parts, title, wire, label, resistor, ground, supply, opamp, stimulus, id } = drawing(), PITCH = 256;
  title('XOR: two hidden neurons do what one cannot', [-160, -144]);
  title('Click A and B', [-160, -112], 14);
  const rows = [0, 1, 2].map((k) => k * PITCH);
  // Each input runs down past the three neurons.
  (['A', 'B'] as const).forEach((name, i) => {
    const x = -64 + 32 * i, taps = rows.map((y) => y - 48 + 32 * i), at: At = [-112, i ? 64 : -48];
    parts.push({ id: id('IN'), type: 'input', on: !i, high: SUPPLY, low: 0, from: at, to: [at[0] - 32, at[1]] });
    label(name, at, 0);
    wire(at, [x, at[1]]);
    wire(...[...new Set([...taps, at[1]])].sort((a, b) => a - b).map((y): At => [x, y]));
    for (const y of taps) wire([x, y], [64, y]);
  });
  /** A neuron that fires once the mean of A and B passes a threshold. Returns its output. */
  const neuron = (y: number): At => {
    for (const row of [y - 48, y - 16]) resistor(XOR.weight, [64, row], [128, row]);
    wire([128, y - 48], [128, y - 16], [192, y - 16]);
    parts.push({ id: id('U'), type: 'opamp', high: SUPPLY, mirror: true, from: [192, y], to: [288, y] });
    wire([192, y + 16], [160, y + 16], [160, y + 48]);
    return [288, y];
  };
  const divider = (y: number, up: number, down: number) => {
    supply([96, y + 48], [-32, 0]);
    resistor(up, [96, y + 48], [160, y + 48]);
    resistor(down, [160, y + 48], [160, y + 112]);
    ground([160, y + 112]);
  };
  const lamp = ([x, y]: At, colour: 'green' | 'red') => {
    resistor(1e3, [x, y], [x + 64, y]);
    parts.push({ id: id('D'), type: 'led', colour, from: [x + 64, y], to: [x + 128, y] });
    ground([x + 128, y]);
  };
  const [and, or, alone] = rows.map(neuron);
  divider(rows[0], XOR.weight, XOR.bias);
  divider(rows[1], XOR.bias, XOR.weight);
  title('Hidden neuron: both', [216, rows[0] + 72], 14);
  title('Hidden neuron: at least one', [216, rows[1] + 72], 14);
  // The output neuron: AND counts against it, and OR for it.
  const y = PITCH / 2;
  wire(and, [320, and[1]], [352, and[1]], [352, y - 16], [384, y - 16]);
  label('AND', [320, and[1]], 0);
  resistor(XOR.weight, [384, y - 16], [448, y - 16]);
  resistor(XOR.bias, [448, y - 16], [448, y - 80]);
  supply([448, y - 80]);
  wire([448, y - 16], [512, y - 16]);
  wire(or, [320, or[1]], [352, or[1]], [352, y + 16], [384, y + 16]);
  label('OR', [320, or[1]], 0);
  resistor(XOR.weight, [384, y + 16], [448, y + 16]);
  resistor(XOR.weight, [448, y + 16], [448, y + 80]);
  ground([448, y + 80]);
  wire([448, y + 16], [512, y + 16]);
  opamp([512, y]);
  title('Output neuron', [512, y + 72], 14);
  wire([608, y], [640, y], [672, y]);
  label('XOR', [640, y], 0);
  lamp([672, y], 'green');
  // One neuron on its own.
  const z = rows[2];
  const [a, b] = stimulus('Threshold', 0.25, [96, z + 112]);
  wire([a, b], [160, b], [160, z + 48]);
  title('One neuron alone: try any threshold', [216, z + 72], 14);
  wire(alone, [320, z], [672, z]);
  label('ALONE', [320, z], 0);
  lamp([672, z], 'red');
  return parts;
}

// ---- a memory

/**
 * The picture that the memory holds, on a grid of two by two: a diagonal. The weight between two neurons is +1 where their
 * pixels agree and -1 where they differ, so the opposite picture, the other diagonal, is a memory as well. A picture with
 * two wrong pixels is as far from one as from the other, so a small bias on the first neuron
 * decides, unless the parts differ by more.
 */
export const MEMORY = { pattern: [1, -1, -1, 1], weight: 220e3, farads: 470e-9, bias: 1e6, on: 1e3, off: 10e3, hertz: 4, duty: 0.25 } as const;

function hopfield(): Part[] {
  const { parts, title, wire, label, resistor, capacitor, diode, ground, supply, opamp, half, id } = drawing();
  const { pattern, weight, farads, bias, on, off, hertz, duty } = MEMORY;
  title('Hopfield memory: it repairs a damaged picture', [-96, -400]);
  title('Click the switches to draw the picture to load', [-96, -360], 14);
  title('The picture that it recalls', [432, -360], 14);
  pattern.forEach((_, k) => {
    // The picture to load, and the one that comes back.
    const n = k + 1, [c, r] = [k % 2, Math.floor(k / 2)], [x, y]: At = [-32 + 224 * c, -304 + 64 * r];
    label('LOAD', [x, y], -1);
    parts.push({ id: id('S'), type: 'switch', name: `Pixel ${n}`, closed: k !== 2, momentary: false, from: [x, y], to: [x + 64, y] });
    label(`PIXEL_${n}`, [x + 64, y], 1);
    const [u, v]: At = [496 + 224 * c, -304 + 64 * r];
    label(`ON_${n}`, [u, v], -1);
    resistor(2.2e3, [u, v], [u + 64, v]);
    parts.push({ id: id('D'), type: 'led', colour: 'green', from: [u + 64, v], to: [u + 128, v] });
    ground([u + 128, v]);
  });
  pattern.forEach((own, k) => {
    const n = k + 1, X = 736 * (k % 2), Y = 304 * Math.floor(k / 2), at = (a: number, b: number): At => [X + a, Y + b];
    title(`Neuron ${n}`, at(-64, -96), 18);
    // The weights, and the capacitor that adds up what comes through them.
    pattern.flatMap((other, j) => (j === k ? [] : [`${own === other ? 'ON' : 'OFF'}_${j + 1}`])).forEach((name, i) => {
      label(name, at(0, 32 * i), -1);
      resistor(weight, at(0, 32 * i), at(64, 32 * i));
    });
    wire(at(64, 0), at(64, 32), at(64, 64));
    if (!k) {
      resistor(bias, at(64, 64), at(64, 128));
      supply(at(64, 128), [0, 32]);
      title('Breaks ties', at(-32, 96), 12);
    }
    wire(at(64, 32), at(128, 32), at(192, 32), at(256, 32));
    capacitor(farads, at(128, 32), at(128, 96));
    ground(at(128, 96));
    // While LOAD is high, a closed switch pulls the neuron up, and otherwise it goes down.
    wire(at(192, 32), at(192, 0), at(192, -48));
    label(`STATE_${n}`, at(192, 0), 1);
    label(`PIXEL_${n}`, at(64, -48), -1);
    resistor(on, at(64, -48), at(128, -48));
    diode(at(128, -48), at(192, -48));
    resistor(off, at(192, -48), at(256, -48));
    diode(at(256, -48), at(320, -48));
    label('NOT_LOAD', at(320, -48), 1);
    // The neuron, and its opposite for the negative weights.
    parts.push({ id: id('U'), type: 'opamp', high: SUPPLY, mirror: true, from: at(256, 48), to: at(352, 48) });
    label('HALF', at(256, 64), -1);
    wire(at(352, 48), at(384, 48), at(464, 48));
    label(`ON_${n}`, at(384, 48), 0);
    opamp(at(464, 64));
    label('HALF', at(464, 80), -1);
    label(`OFF_${n}`, at(560, 64), 1);
  });
  // The signal that loads the picture over and over, and its opposite.
  const [x, y] = [992, -304];
  parts.push({ id: id('V'), type: 'rail', shape: 'square', volts: SUPPLY / 2, amplitude: SUPPLY / 2, hertz, duty, from: [x, y], to: [x - 32, y] });
  wire([x, y], [x + 32, y], [x + 96, y]);
  label('LOAD', [x + 32, y], 0);
  opamp([x + 96, y + 16]);
  label('HALF', [x + 96, y + 32], -1);
  label('NOT_LOAD', [x + 192, y + 16], 1);
  half([x + 336, y - 48]);
  return parts;
}

// ---- learning

/** What the teacher does with the two inputs, and how the neuron learns it. A weight of 1 is 10 V. */
export const LEARNER = { teacher: [0.6, 0.3], volts: 8, hertz: [40, 70], rate: 100 } as const;

const at = (id: string, name: string, x: number, y: number, flip = false) => ({ id, name, x, y, flip });
const link = (from: string, to: string, port = 0): Wire => ({ from, to, port });
/**
 * The least mean squares rule of Widrow and Hoff: w' = rate × error × x. The output is w1 x1 + w2 x2, and a multiplier
 * divides by 10 V. The summers of the teacher and of the output both invert, so the two can be compared as they are.
 */
function learner(): Project {
  const { teacher, volts, hertz, rate } = LEARNER;
  const blocks: Block[] = [
    { ...at('x1', 'Input 1', -560, -180), type: 'source', shape: 'sine', volts, hertz: hertz[0] },
    { ...at('x2', 'Input 2', -560, 210), type: 'source', shape: 'sine', volts, hertz: hertz[1] },
    { ...at('t', 'Teacher', -300, -280), type: 'summer', gains: [...teacher] },
    { ...at('n', 'Minus target', 0, -280), type: 'inverter' },
    { ...at('e', 'Minus error', 320, -8), type: 'summer', gains: [1, 1] },
    { ...at('d1', 'Error × input 1', 320, 290, true), type: 'multiplier' },
    { ...at('d2', 'Error × input 2', 400, 420, true), type: 'multiplier' },
    { ...at('w1', 'Weight 1', 60, 290, true), type: 'integrator', gain: rate, farads: 100e-9, initial: 0 },
    { ...at('w2', 'Weight 2', 140, 420, true), type: 'integrator', gain: rate, farads: 100e-9, initial: 0 },
    { ...at('p1', 'W1 × input 1', -200, -90), type: 'multiplier' },
    { ...at('p2', 'W2 × input 2', -140, 110), type: 'multiplier' },
    { ...at('y', 'Output', 100, 10), type: 'summer', gains: [1, 1] },
  ];
  const wires = [
    link('x1', 't', 0), link('x2', 't', 1), link('t', 'n'), link('n', 'e', 0), link('y', 'e', 1),
    link('e', 'd1', 0), link('x1', 'd1', 1), link('e', 'd2', 0), link('x2', 'd2', 1), link('d1', 'w1'), link('d2', 'w2'),
    link('w1', 'p1', 0), link('x1', 'p1', 1), link('w2', 'p2', 0), link('x2', 'p2', 1), link('p1', 'y', 0), link('p2', 'y', 1),
  ];
  return { ...emptyProject(), name: 'Learning neuron', probes: ['e', 'w1', 'w2'], blocks, wires };
}

export const XOR_NAME = 'XOR network', MEMORY_NAME = 'Hopfield memory', LEARNER_NAME = 'Learning neuron';
export const NETWORKS: Record<string, Project> = {
  [XOR_NAME]: circuit(XOR_NAME, xor(), ['AND', 'OR', 'XOR', 'ALONE']),
  [MEMORY_NAME]: circuit(MEMORY_NAME, hopfield(), ['STATE_1', 'STATE_2', 'STATE_3', 'STATE_4'], 25e-6),
  [LEARNER_NAME]: learner(),
};
