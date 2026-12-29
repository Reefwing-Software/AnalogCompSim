// A neuron that fires in bursts, and two small circuits that sense: one finds edges and one finds motion.
//
// The edge detector is drawn from stocked parts on one 5 V supply. The other two need multipliers and run on ±12 V.
import { SUPPLY, type At, circuit, drawing } from './neurons';
import { type Block, type BlockValues, type Project, type Wire, emptyProject } from './project';
import { BLOCK_PORTS, type Part } from './schematic';

// ---- lateral inhibition

/** Each cell sees its own light through `own` and `zero`, and each neighbour takes a part away through `beside`. */
export const RETINA = { cells: 6, lit: 3, own: 100e3, zero: 47e3, beside: 100e3, feedback: 15e3 } as const;
/** What a cell adds for its own light, and what it takes away for each neighbour. */
export const RETINA_GAINS = {
  own: (RETINA.zero / (RETINA.own + RETINA.zero)) * (1 + (2 * RETINA.feedback) / RETINA.beside), beside: RETINA.feedback / RETINA.beside,
} as const;

function retina(): Part[] {
  const { parts, title, wire, label, resistor, ground, opamp, half, id } = drawing(), { cells, lit, own, zero, beside, feedback } = RETINA;
  title('Lateral inhibition: neighbours sharpen an edge', [-64, -432]);
  title('Click the lights', [-64, -396], 14);
  title('What the cells pass on is strongest beside the edge', [-64, -64], 14);
  for (let k = 0; k < cells; ++k) {
    const n = k + 1, x = 160 * k;
    parts.push({ id: id('IN'), type: 'input', on: k >= lit, high: SUPPLY, low: 0, from: [x, -320], to: [x, -352] });
    label(`LIGHT_${n}`, [x, -320], 1);
    label(`SEEN_${n}`, [x, -256], 1);
    resistor(1e3, [x, -256], [x, -192]);
    parts.push({ id: id('D'), type: 'led', colour: 'yellow', from: [x, -192], to: [x, -128] });
    ground([x, -128]);

    const X = 416 * (k % 3), Y = 32 + 288 * Math.floor(k / 3), at = (a: number, b: number): At => [X + a, Y + b];
    title(`Cell ${n}`, at(-64, -32), 18);
    // The light on each side. A cell at the end counts its own light for the neighbour that it lacks, so that the end is not an edge.
    [Math.max(1, n - 1), Math.min(cells, n + 1)].forEach((other, i) => {
      label(`LIGHT_${other}`, at(0, 32 * i), -1);
      resistor(beside, at(0, 32 * i), at(64, 32 * i));
    });
    wire(at(64, 32), at(64, 0), at(64, -32), at(112, -32));
    resistor(feedback, at(112, -32), at(176, -32));
    wire(at(176, -32), at(240, -32), at(240, 48));
    wire(at(64, 32), at(128, 32));
    opamp(at(128, 48));
    wire(at(224, 48), at(240, 48));
    label(`SEEN_${n}`, at(240, 48), 1);
    label(`LIGHT_${n}`, at(0, 96), -1);
    resistor(own, at(0, 96), at(64, 96));
    wire(at(64, 96), at(96, 96), at(96, 64), at(128, 64));
    resistor(zero, at(64, 96), at(64, 160));
    label('ZERO', at(64, 160), -1);
  }
  // Half of the supply stands for no change, and an op amp holds it because the cells draw current from it.
  half([1008, -336]);
  opamp([1152, -192]);
  label('HALF', [1152, -176], -1);
  wire([1152, -208], [1152, -240], [1264, -240], [1264, -192]);
  wire([1248, -192], [1264, -192]);
  label('ZERO', [1264, -192], 1);
  return parts;
}

// ---- a bursting neuron

/**
 * The equations of Hindmarsh and Rose: x' = y - x³ + 3x² - z + I, y' = 1 - 5x² - y and z' = r (4 (x + 1.6) - z). Counting
 * y from 1 and z from 6.4 leaves two constants, I - 5.4 and the 3 of x² (3 - x). The scales are volts for each unit.
 */
export const BURSTER = { current: 3, slow: 0.005, unitsPerSecond: 1000, volts: { x: 4, y: 0.6, z: 1.5, current: 2 }, start: { x: -1.3, y: -8.4, z: -3.5 } } as const;

const at = (id: string, name: string, x: number, y: number, flip = false) => ({ id, name, x, y, flip });
const link = (from: string, to: string, port = 0): Wire => ({ from, to, port });
function burster(): Project {
  const { current, slow, unitsPerSecond: rate, volts: v, start } = BURSTER, round = (g: number) => Number(g.toPrecision(5));
  // Volts for each unit of what the blocks between the integrators give.
  const square = v.x ** 2 / 10, gap = 1.8, cubic = (square * gap) / 10, slowly = 1.5, sum = 0.6, change = 1.5, recovery = 0.5, adapting = 0.5;
  const summer = (a: number, b: number) => ({ type: 'summer' as const, gains: [round(a), round(b)] as [number, number] });
  const blocks: Block[] = [
    { ...at('i', 'Stimulus', -720, 18), type: 'source', shape: 'constant', volts: round((current - 5.4) * v.current), hertz: 1 },
    { ...at('k', 'Constant', 660, -300, true), type: 'source', shape: 'constant', volts: -6, hertz: 1 },
    { ...at('a', 'Adaptation less stimulus', -480, 0), ...summer(slowly / v.z, slowly / v.current) },
    { ...at('b', 'Slow terms', -240, 0), ...summer(sum / v.y, sum / slowly) },
    { ...at('c', 'Rate of X', 0, 0), ...summer(change / cubic, change / sum) },
    { ...at('x', 'Membrane', 240, 0), type: 'integrator', gain: round((v.x * rate) / change), farads: 100e-9, initial: round(start.x * v.x) },
    { ...at('p', 'Square', 440, 60), type: 'multiplier' },
    { ...at('d', 'Three less X', 400, -300, true), ...summer(gap / v.x, (3 * gap) / 6) },
    { ...at('q', 'Spike drive', 160, -190, true), type: 'multiplier' },
    { ...at('ry', 'Rate of recovery', 400, 200, true), ...summer((5 * recovery) / square, recovery / v.y) },
    { ...at('y', 'Recovery', 160, 200, true), type: 'integrator', gain: round((v.y * rate) / recovery), farads: 100e-9, initial: round(-start.y * v.y) },
    { ...at('ny', 'Minus recovery', 160, 310), type: 'inverter' },
    { ...at('rz', 'Rate of adaptation', 560, 430, true), ...summer((4 * adapting) / v.x, adapting / v.z) },
    { ...at('z', 'Adaptation', 320, 430, true), type: 'integrator', gain: round((v.z * rate * slow) / adapting), farads: 1e-6, initial: round(start.z * v.z) },
    { ...at('nz', 'Minus adaptation', 100, 430, true), type: 'inverter' },
    { ...at('mz', 'Adaptation leak', 320, 540), type: 'inverter' },
  ];
  const wires = [
    link('nz', 'a', 0), link('i', 'a', 1), link('y', 'b', 0), link('a', 'b', 1), link('q', 'c', 0), link('b', 'c', 1), link('c', 'x'),
    link('x', 'p', 0), link('x', 'p', 1), link('x', 'd', 0), link('k', 'd', 1), link('d', 'q', 0), link('p', 'q', 1),
    link('p', 'ry', 0), link('ny', 'ry', 1), link('ry', 'y'), link('y', 'ny'),
    link('x', 'rz', 0), link('mz', 'rz', 1), link('rz', 'z'), link('z', 'nz'), link('z', 'mz'),
  ];
  return { ...emptyProject(), name: 'Hindmarsh-Rose neuron', probes: ['x', 'z'], blocks, wires };
}

// ---- motion

/** The pattern of light passes at `hertz`. `shift` moves it between the sensors, and `delay` holds each of them back, by the same time constant. */
export const MOTION = { volts: 8, hertz: 34, shift: { ohms: 1e3, farads: 4.7e-6 }, delay: { ohms: 10e3, farads: 470e-9 }, gain: 4 } as const;

function motion(): Part[] {
  const { parts, title, wire, label, resistor, capacitor, ground, id } = drawing(), { volts, hertz, shift, delay, gain } = MOTION;
  const block = (values: BlockValues, [x, y]: At) => { parts.push({ id: id('B'), type: 'block', block: values, from: [x, y], to: [x + 2 * BLOCK_PORTS.half, y] }); };
  title('Motion detector: which sensor sees the light first?', [0, -256]);
  title('Turn Direction from one side to the other', [0, -220], 14);
  // The second sensor sees the pattern later through the upper pair of parts, and earlier through the lower one.
  title('A pattern that moves past two sensors', [0, 208], 14);
  block({ name: 'Light', type: 'source', shape: 'sine', volts, hertz }, [0, 0]);
  wire([96, 0], [128, 0], [160, 0]);
  label('SENSOR_A', [128, 0], 0);
  wire([160, -128], [160, 0], [160, 64]);
  resistor(shift.ohms, [160, -128], [224, -128]);
  capacitor(shift.farads, [224, -128], [224, -64]);
  ground([224, -64]);
  capacitor(shift.farads, [160, 64], [224, 64]);
  resistor(shift.ohms, [224, 64], [224, 128]);
  ground([224, 128]);
  wire([224, -128], [320, -128]);
  wire([224, 64], [320, 64]);
  parts.push({ id: id('RV'), type: 'pot', name: 'Direction', ohms: 10e3, position: 0.9, from: [320, 64], to: [352, -128] });
  wire([352, -32], [384, -32]);
  label('SENSOR_B', [384, -32], 1);
  // Each sensor is delayed and multiplied by the other one as it is.
  title('Each one, delayed, times the other one now', [544, 208], 14);
  ([['A', 'SENSOR_B', -128], ['B', 'MINUS_A', 96]] as const).forEach(([name, other, y]) => {
    label(`SENSOR_${name}`, [576, y], -1);
    block({ name: `Minus ${name}`, type: 'inverter' }, [576, y]);
    wire([672, y], [704, y], [736, y]);
    if (name === 'A') label('MINUS_A', [704, y], 0);
    resistor(delay.ohms, [736, y], [800, y]);
    wire([800, y], [832, y], [960, y]);
    capacitor(delay.farads, [832, y], [832, y + 64]);
    ground([832, y + 64]);
    block({ name: name === 'A' ? 'A before B' : 'B before A', type: 'multiplier' }, [960, y + 16]);
    label(other, [960, y + 32], -1);
  });
  wire([1056, -112], [1104, -112], [1104, -16], [1136, -16]);
  wire([1056, 112], [1104, 112], [1104, 16], [1136, 16]);
  block({ name: 'Motion', type: 'summer', gains: [gain, gain] }, [1136, 0]);
  wire([1232, 0], [1264, 0], [1296, 0]);
  label('MOTION', [1264, 0], 0);
  resistor(3.3e3, [1296, 0], [1360, 0]);
  wire([1360, 0], [1392, 0], [1392, 64]);
  parts.push({ id: id('D'), type: 'led', colour: 'green', from: [1392, 0], to: [1456, 0] });
  parts.push({ id: id('D'), type: 'led', colour: 'red', from: [1456, 64], to: [1392, 64] });
  wire([1456, 0], [1456, 64], [1488, 64]);
  ground([1488, 64]);
  title('Green: A to B. Red: B to A.', [1280, 208], 14);
  return parts;
}

export const EDGES_NAME = 'Lateral inhibition', BURSTER_NAME = 'Hindmarsh-Rose neuron', MOTION_NAME = 'Motion detector';
export const CELLS: Record<string, Project> = {
  [BURSTER_NAME]: burster(),
  [EDGES_NAME]: circuit(EDGES_NAME, retina(), ['SEEN_2', 'SEEN_3', 'SEEN_4', 'SEEN_5']),
  [MOTION_NAME]: circuit(MOTION_NAME, motion(), ['SENSOR_A', 'SENSOR_B', 'MOTION']),
};
