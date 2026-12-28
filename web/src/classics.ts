// Classic problems for an analog computer, after the circuits and machines in "Analog Computers" by David Maddison,
// Silicon Chip, May and June 2026.
import { asCircuit } from './convert';
import { type At, SUPPLY, circuit, drawing } from './neurons';
import { type Block, type Project, type Wire, emptyProject } from './project';
import { MOSFETS, type Part, ends, netsOf } from './schematic';
import { drawWire } from './wiring';

const at = (id: string, name: string, x: number, y: number, flip = false) => ({ id, name, x, y, flip });
const link = (from: string, to: string, port = 0): Wire => ({ from, to, port });
const diagram = (name: string, probes: string[], blocks: Block[], wires: Wire[]): Project => ({ ...emptyProject(), name, probes, blocks, wires });
/** Ids of the wires and labels that `drawing` made, kept apart from those of `asCircuit`. */
const apart = (parts: Part[]) => parts.map((p) => (p.type === 'wire' ? { ...p, id: `L${p.id}` } : p));

// ---- falling and bouncing

/** The circuit runs 50 times faster than the fall. One volt is 1 m of height and 2 m/s of speed. */
export const FALL = { faster: 50, height: 8, gravity: 9.8 } as const;

/** y'' = -9.8 m/s². One volt at the first integrator is 1 m/s². */
const falling = diagram('Falling object', ['v', 'y'], [
  { ...at('g', 'Gravity', -240, 0), type: 'source', shape: 'constant', volts: -FALL.gravity, hertz: 1 },
  { ...at('v', 'Speed down', 0, 0), type: 'integrator', gain: FALL.faster / 2, farads: 100e-9, initial: 0 },
  { ...at('y', 'Height', 240, 0), type: 'integrator', gain: 2 * FALL.faster, farads: 100e-9, initial: FALL.height },
], [link('g', 'v'), link('v', 'y')]);

/**
 * The same fall onto a springy floor. One volt of acceleration is 20 m/s² here, because a bounce is far stronger than
 * gravity. A diode is the floor: it conducts once the height, with a little of the speed added, is below zero by its
 * forward voltage. The force of the floor is then in proportion to the depth, and the part from the speed loses energy.
 */
export const FLOOR = { perVolt: 20, stiffness: 10, loss: 0.15 } as const;
function bouncing(): Project {
  const base = asCircuit(diagram('Bouncing ball', ['y', 'v'], [
    { ...at('g', 'Gravity', -240, -16), type: 'source', shape: 'constant', volts: FALL.gravity / FLOOR.perVolt, hertz: 1 },
    { ...at('a', 'Net force', 0, 0), type: 'summer', gains: [1, FLOOR.stiffness] },
    { ...at('v', 'Speed down', 240, 0), type: 'integrator', gain: 10 * FALL.faster, farads: 10e-9, initial: 0 },
    { ...at('y', 'Height', 480, 0), type: 'integrator', gain: 2 * FALL.faster, farads: 100e-9, initial: FALL.height },
    { ...at('n', 'Minus height', 480, 176, true), type: 'inverter' },
    { ...at('d', 'Bounce loss', 240, 304, true), type: 'coefficient', value: FLOOR.loss },
    { ...at('s', 'Contact', 96, 176, true), type: 'summer', gains: [1, 0.1] },
  ], [link('g', 'a', 0), link('a', 'v'), link('v', 'y'), link('y', 'n'), link('n', 's', 0), link('v', 'd'), link('d', 's', 1)]));
  const { parts, wire, resistor, diode, ground, title } = drawing(), all = base.schematic!.parts;
  const force = ends(all.find((p) => p.id === 'B2')!)[1], contact = ends(all.find((p) => p.id === 'B7')!)[2];
  const x = force[0] - 48, y = contact[1];
  diode([x + 64, y], [x + 128, y]);
  wire([x + 128, y], contact);
  wire([x + 64, y], [x, y], [x, force[1]], force);
  resistor(2.2e3, [x, y], [x, y + 64]);
  ground([x, y + 64]);
  title('The diode is the floor', [x + 16, y - 48], 14);
  return { ...base, schematic: { parts: [...all, ...apart(parts)] } };
}

// ---- a car on its suspension, by equation and by analogy

/**
 * A quarter of a car on its spring and damper, pushed by a force that changes direction. In the analogy that turns
 * velocity into voltage and force into current, the mass is a capacitor, the spring an inductor and the damper a
 * resistor. The inductor is a gyrator: R1 R2 C1 henries. The resistor that turns the force into a current damps as well,
 * and so does R2, so `damper` is what is left for the resistor across the capacitor.
 */
export const CAR = { mass: 1e-6, r1: 1.3e6, r2: 47, c1: 100e-9, damper: 19.1e3, force: 10e3, volts: 5, hertz: 8, readout: 4 } as const;
/** The same car as an equation: u' = w (a F - damping u - x) and x' = w u, with F in volts. Its voltages are `readout` times those of the analogy, to fill the scope. */
export const EQUATION = { rate: 405, force: 1, damping: 0.4 } as const;
function suspension(): Project {
  const { rate, force, damping } = EQUATION;
  // The circuit with the gyrator counts from half of the supply, so its force
  // differs by a constant. That only moves the rest position of the spring, which the start value allows for.
  const base = asCircuit(diagram('Car suspension', ['v', 'm', 'f'], [
    { ...at('f', 'Force', -256, -16), type: 'source', shape: 'square', volts: CAR.volts, hertz: CAR.hertz },
    { ...at('p', 'Push and damping', 0, 0), type: 'summer', gains: [force, 1] },
    { ...at('a', 'Net force', 240, 16), type: 'summer', gains: [1, 1] },
    { ...at('v', 'By equation', 480, 16), type: 'integrator', gain: rate, farads: 100e-9, initial: 0 },
    { ...at('x', 'Spring', 720, 16), type: 'integrator', gain: rate, farads: 100e-9, initial: (force * CAR.volts) / 2 },
    { ...at('d', 'Damper', 240, 144, true), type: 'coefficient', value: damping },
    { ...at('n', 'Minus half', 480, 544), type: 'inverter' },
    { ...at('m', 'By analogy', 720, 400), type: 'summer', gains: [CAR.readout, CAR.readout] },
  ], [link('f', 'p', 0), link('d', 'p', 1), link('p', 'a', 0), link('x', 'a', 1), link('a', 'v'), link('v', 'x'), link('v', 'd'), link('n', 'm', 1)]));
  const { parts, wire, label, resistor, capacitor, ground, supply, title, opamp } = drawing();
  const y = 368, low = y + 192;
  title('By equation: two integrators', [-176, -104], 20);
  title('By analogy: a capacitor is the mass, a gyrator is the spring', [-176, 272], 20);
  // The force as a current, then the mass and the damper.
  resistor(CAR.force, [-208, y], [-144, y]);
  wire([-144, y], [-96, y], [-16, y], [64, y], [256, y], [304, y]);
  capacitor(CAR.mass, [-96, y + 64], [-96, y + 128]);
  wire([-96, y], [-96, y + 64]); wire([-96, y + 128], [-96, low]);
  title('Mass', [-88, y + 144], 12);
  resistor(CAR.damper, [-16, y + 64], [-16, y + 128]);
  wire([-16, y], [-16, y + 64]); wire([-16, y + 128], [-16, low]);
  title('Damper', [-8, y + 144], 12);
  // The gyrator.
  capacitor(CAR.c1, [64, y], [64, y + 64]);
  wire([64, y + 64], [64, y + 96], [112, y + 96]);
  resistor(CAR.r1, [64, y + 96], [64, y + 160]);
  wire([64, y + 160], [64, low]);
  opamp([112, y + 80]);
  wire([112, y + 64], [112, y + 40], [224, y + 40], [224, y + 80]);
  wire([208, y + 80], [224, y + 80], [256, y + 80]);
  resistor(CAR.r2, [256, y + 80], [256, y + 16]);
  wire([256, y + 16], [256, y]);
  title('Spring', [144, y + 144], 12);
  // A follower, so that nothing loads the mass.
  opamp([304, y - 16]);
  wire([304, y - 32], [304, y - 56], [416, y - 56], [416, y - 16]);
  wire([400, y - 16], [416, y - 16]);
  // Half of the supply, held by the other half of a chip.
  supply([-288, y + 112]);
  resistor(10e3, [-288, y + 112], [-288, y + 176]);
  resistor(10e3, [-288, y + 176], [-288, y + 240]);
  ground([-288, y + 240]);
  wire([-288, y + 176], [-256, y + 176], [-256, y + 240], [-240, y + 240]);
  opamp([-240, y + 224]);
  wire([-240, y + 208], [-240, low], [-128, low], [-128, y + 224]);
  wire([-144, y + 224], [-128, y + 224]);
  wire([-128, low], [-96, low], [-16, low], [64, low], [368, low]);
  label('HALF', [368, low], 0);
  let all: Part[] = [...base.schematic!.parts, ...apart(parts)];
  const block = (id: string) => ends(all.find((p) => p.id === id)!);
  all = drawWire(all, block('B1')[0], [-208, y]);
  all = drawWire(all, [416, y - 16], block('B8')[0]);
  all = drawWire(all, [368, low], block('B7')[0]);
  const nets = netsOf({ parts: all });
  return { ...base, schematic: { parts: all, step: 10e-6 }, probes: ['B4', 'B8', 'B1'].map((id) => nets.at(block(id).at(-1)!)!) };
}

// ---- groundwater

/**
 * Ground as a grid of squares. A capacitor is the water that a square stores, and a resistor what the soil between two
 * squares does to its flow. Voltage is the level of the water. There is a river along the left and the right edge.
 */
export const GROUND = {
  columns: 7, rows: 5, river: SUPPLY, well: 10e3,
  coarse: { ohms: 22e3, farads: 220e-9 }, fine: { ohms: 220e3, farads: 47e-9 },
  /** The columns from the first to this one are coarse soil. The well with the pump is in it. */
  last: 3, pump: [3, 2], second: [5, 1], probes: { COARSE: [1, 2], FINE: [5, 3] },
} as const;
function groundwater(): Part[] {
  const { parts, wire, label, resistor, capacitor, ground, supply, title, id } = drawing(), { columns, rows, last } = GROUND, PITCH = 112;
  const node = (c: number, r: number): At => [c * PITCH, r * PITCH], soil = (c: number) => (c <= last ? GROUND.coarse : GROUND.fine);
  title('Groundwater: coarse soil on the left, fine soil on the right', [-144, -128]);
  for (const c of [-1, columns]) {
    const x = c * PITCH;
    supply([x, 0]);
    for (let r = 1; r < rows; ++r) wire(node(c, r - 1), node(c, r));
    title('River', [x - 16, (rows - 1) * PITCH + 24], 16);
  }
  for (let r = 0; r < rows; ++r) for (let c = -1; c < columns; ++c) {
    const [x, y] = node(c, r), { ohms, farads } = soil(c);
    // To the square on the right. Between the two soils it is the fine one that holds the water back.
    wire([x, y], [x + 32, y]);
    resistor(c < last ? GROUND.coarse.ohms : ohms === GROUND.coarse.ohms ? GROUND.fine.ohms : ohms, [x + 32, y], [x + 96, y]);
    wire([x + 96, y], [x + PITCH, y]);
    if (c < 0) continue;
    capacitor(farads, [x + 32, y], [x + 32, y + 48]);
    ground([x + 32, y + 48]);
    if (r === rows - 1) continue;
    wire([x, y], [x, y + 24]);
    resistor(ohms, [x, y + 24], [x, y + 88]);
    wire([x, y + 88], [x, y + PITCH]);
  }
  const name = (text: string, [c, r]: readonly [number, number]) => label(text, [c * PITCH + 32, r * PITCH], 0);
  name('WELL', GROUND.pump);
  name('WELL_2', GROUND.second);
  Object.entries(GROUND.probes).forEach(([text, place]) => name(text, place));
  // A pump that turns itself on and off, and one with a switch.
  const y = rows * PITCH + 48;
  label('WELL', [208, y], -1);
  resistor(GROUND.well, [208, y], [272, y]);
  wire([272, y], [320, y], [320, y + 32]);
  parts.push({ id: id('V'), type: 'rail', shape: 'square', volts: SUPPLY / 2, amplitude: SUPPLY / 2, hertz: 5, duty: 0.5, from: [240, y + 48], to: [208, y + 48] });
  wire([240, y + 48], [256, y + 48], [272, y + 48]);
  label('PUMP', [256, y + 48], 0);
  parts.push({ id: id('Q'), type: 'mosfet', pChannel: false, ...MOSFETS.n, mirror: false, from: [272, y + 48], to: [320, y + 48] });
  ground([320, y + 64]);
  label('WELL_2', [512, y], -1);
  resistor(GROUND.well, [512, y], [576, y]);
  parts.push({ id: id('S'), type: 'switch', name: 'Second pump', closed: false, momentary: false, from: [576, y], to: [640, y] });
  wire([640, y], [688, y]);
  ground([688, y]);
  return parts;
}

// ---- three dials

/** The three potentiometers of the Edmund Scientific kit of the 1960s, with two lamps in place of its meter. */
export const DIALS = { a: 500, b: 10e3, answer: 500 } as const;
function dials(): Part[] {
  const { parts, wire, label, resistor, ground, supply, title, opamp, id } = drawing();
  const dial = (name: string, ohms: number, position: number, [x, y]: At): At => {
    parts.push({ id: id('RV'), type: 'pot', name, ohms, position, from: [x, y + 64], to: [x + 32, y - 64] });
    ground([x, y + 64]);
    return [x + 32, y];
  };
  title('Three-dial computer: A × B = Answer', [-32, -168]);
  title('Multiply: set A and B, then turn Answer until the lamps change over.', [-32, 328], 14);
  title('Divide: set Answer and A, then turn B until the lamps change over.', [-32, 352], 14);
  supply([0, -64]);
  const a = dial('A', DIALS.a, 0.8, [0, 0]);
  wire(a, [64, 0], [64, -64], [112, -64]);
  const product = dial('B', DIALS.b, 0.5, [112, 0]);
  supply([0, 160]);
  const answer = dial('Answer', DIALS.answer, 0.6, [0, 224]);
  // Each op amp compares the same two voltages, the other way round.
  const [p, q] = [product, answer];
  wire(p, [176, 0], [272, 0]);
  wire([176, 0], [176, 256], [272, 256]);
  wire(q, [128, 224], [224, 224], [272, 224]);
  wire([224, 224], [224, 32], [272, 32]);
  label('PRODUCT', [176, 0], 0);
  label('ANSWER', [128, 224], 0);
  opamp([272, 16]);
  opamp([272, 240]);
  ([['red', 16, 'Answer is too high'], ['yellow', 240, 'Answer is too low']] as const).forEach(([colour, y, text]) => {
    resistor(1e3, [368, y], [432, y]);
    parts.push({ id: id('D'), type: 'led', colour, from: [432, y], to: [496, y] });
    ground([496, y]);
    title(text, [400, y - 40], 14);
  });
  return parts;
}

export const FALLING = 'Falling object', BOUNCING = 'Bouncing ball', SUSPENSION = 'Car suspension', GROUNDWATER = 'Groundwater', THREE_DIALS = 'Three-dial computer';
export const CLASSICS: Record<string, Project> = {
  [FALLING]: falling,
  [BOUNCING]: bouncing(),
  [SUSPENSION]: suspension(),
  [GROUNDWATER]: circuit(GROUNDWATER, groundwater(), ['PUMP', 'WELL', 'COARSE', 'FINE'], 25e-6),
  [THREE_DIALS]: circuit(THREE_DIALS, dials(), ['PRODUCT', 'ANSWER']),
};
