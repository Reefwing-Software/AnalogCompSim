// Joins the six reflex circuits into one reflex shield with four nerves, as described in "Hardwired Instincts: Designing
// PrimalBot's Reflex Shield". Each circuit is a sheet of the drawing, and labels join the sheets. A second shield does the
// same with fewer chips.
import { parseFalstad } from './falstad';
import { DECODER, DRIVER, type Part, type PartOf } from './schematic';

type At = [x: number, y: number];
export type Sheets = Record<'monostable' | 'classification' | 'bus' | 'arbitration' | 'bridge' | 'pwm', string>;

const COLUMNS = { classification: 688, bus: 1352, requests: 2120, arbitration: 2624, bridge: 3288 }, ROW = 480;
export const NERVES = [1, 2, 3, 4];
/** Settings of D3 to D1 for each nerve, open is 1: avoid on the left, avoid on the right, approach on the left, and freeze. */
const SETTINGS: Record<number, string> = { 1: '100', 2: '101', 3: '010', 4: '110' };
/** The reflex lasts 1.1 RC, about half a second. The capacitor is small enough for pin 7 of the timer to empty it safely. */
export const TIMING = { ohms: 1e6, farads: 470e-9 };
/**
 * A geared motor whose stall current is the 2.8 A of the article, at the shaft of the gearbox: DFRobot FIT0450, 6 V,
 * 160 rpm, 0.17 A without load and 0.8 kgf cm when stalled. The inductance is a guess, and the inertia is that of a
 * quarter of a robot of 0.8 kg on wheels of 65 mm.
 */
export const MOTOR = { ohms: 2.14, henries: 1e-3, emf: 0.336, torque: 0.028, friction: 2.8e-4, inertia: 2.1e-4 };
export const MOTOR_VOLTS = 6;
/** The current that each driver allows, in amperes. The chip can carry this all the time, with its pad on a ground plane. */
const MOTOR_AMPS = 1.5;
export const WHEELS = ['Front left', 'Rear left', 'Front right', 'Rear right'];
const REQUESTS = ['FREEZE_REQ', 'AVOID_L_REQ', 'AVOID_R_REQ', 'APP_L_REQ', 'APP_R_REQ'];

/** What both shields are drawn with. */
function drawing(text: Sheets) {
  const parts: Part[] = [], counts = new Map<string, number>();
  const add = (p: Part, [dx, dy]: At = [0, 0]) => {
    const prefix = p.id.replace(/\d+$/, ''), n = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, n);
    parts.push({ ...p, id: `${prefix}${n}`, from: [p.from[0] + dx, p.from[1] + dy], to: [p.to[0] + dx, p.to[1] + dy] });
  };
  const wire = (...points: At[]) => points.slice(1).forEach((to, i) => add({ id: 'W', type: 'wire', from: points[i], to }));
  const label = (name: string, from: At, side: 1 | -1) => add({ id: 'N', type: 'label', name, from, to: [from[0] + 32 * side, from[1]] });
  /** Adds one of the circuits. Its logic inputs and test signals stand for other circuits, so labels take their place. */
  const sheet = (file: string, at: At, rename: (name: string) => string, change: (p: Part) => Part | null = (p) => p) => {
    const list = parseFalstad(file).schematic.parts, joined = (p: Part) => {
      // The label that names a stand-in is at the other end of a level line from it.
      const named = list.find((q) => q.type === 'label' && q.from[1] === p.from[1]);
      return named?.type === 'label' ? named.name : '';
    };
    for (const p of list) {
      if (p.type === 'input' || (p.type === 'rail' && p.shape !== 'constant')) add({ id: 'N', type: 'label', name: rename(joined(p)), from: p.from, to: p.to }, at);
      else { const q = change(p); if (q) add(q.type === 'label' ? { ...q, name: rename(q.name) } : q, at); }
    }
  };

  const title = (text: string, from: At) => add({ id: 'T', type: 'text', text, size: 32, from, to: [from[0] + 32, from[1]] });

  const own = (n: number) => (name: string) => `${name}_${n}`;
  /** The one-shot of a nerve, with other timing parts. Its own give 11 ms, which is one or two PWM pulses. */
  const trigger = (n: number, y: number) => {
    title(`Nerve ${n}: trigger`, [80, y + 16]);
    sheet(text.monostable, [0, y], own(n), (p) => {
      if (p.type === 'output') return { id: 'N', type: 'label', name: 'ENABLE', from: p.from, to: p.to };
      if (p.type === 'switch') return { ...p, name: own(n)('SENSOR'), offBoard: true };
      const timing = p.from[0] === 352 && p.to[0] === 352; // the resistor and capacitor at pins 6 and 7
      return timing && p.type === 'resistor' ? { ...p, ohms: TIMING.ohms } : timing && p.type === 'capacitor' ? { ...p, farads: TIMING.farads } : p;
    });
  };
  /** The timer of the PWM generator. The transistor and motor that it drives in its own circuit give way to the H-bridges. */
  const pwm = ([x, y]: At) => {
    title('PWM generator', [x + 32, y + 16]);
    sheet(text.pwm, [x, y], (name) => name, (p) => (p.type !== 'label' && Math.max(p.from[0], p.to[0]) >= 464 ? null : p));
    wire([x + 416, y + 208], [x + 480, y + 208]);
  };
  return { parts, add, wire, label, sheet, title, own, trigger, pwm };
}

/** The six circuits as they are, once for each nerve and each side. */
export function reflexShield(text: Sheets): Part[] {
  const { parts, add, wire, label, sheet, title, own, trigger, pwm } = drawing(text);
  for (const n of NERVES) {
    const y = (n - 1) * ROW;
    trigger(n, y);
    title(`Nerve ${n}: class and side`, [COLUMNS.classification + 32, y - 8]);
    title(`Nerve ${n}: requests`, [COLUMNS.bus + 48, y - 8]);
    sheet(text.classification, [COLUMNS.classification, y], own(n), (p) => {
      if (p.type !== 'switch') return p;
      const setting = SETTINGS[n]['D3 D2 D1'.split(' ').indexOf(p.name)];
      return { ...p, name: own(n)(p.name), closed: setting === undefined ? p.closed : setting === '0' };
    });
    sheet(text.bus, [COLUMNS.bus, y], own(n));
  }

  title('Requests of all nerves', [COLUMNS.requests - 96, -8]);
  // Each request is the OR of what the four nerves ask for. This is the only stage that the six circuits do not hold.
  REQUESTS.forEach((name, k) => {
    const x = COLUMNS.requests, y = 32 + k * 144, at = (a: number, b: number): At => [x + a, y + b];
    const or = (from: At, to: At) => add({ id: 'G', type: 'gate', kind: 'or', invert: false, inputs: 2, pitch: 16, high: 5, from, to });
    NERVES.forEach((n, i) => label(`${name}_${n}`, at(0, 32 * i), -1));
    or(at(0, 16), at(96, 16));
    or(at(0, 80), at(96, 80));
    wire(at(96, 16), at(120, 16), at(120, 32), at(144, 32));
    wire(at(96, 80), at(120, 80), at(120, 64), at(144, 64));
    or(at(144, 48), at(240, 48));
    label(name, at(240, 48), 1);
  });

  title('Motor arbitration', [COLUMNS.arbitration + 8, -8]);
  title('Left motors', [COLUMNS.bridge + 32, -8]);
  title('Right motors', [COLUMNS.bridge + 32, ROW - 8]);
  const same = (name: string) => name;
  sheet(text.arbitration, [COLUMNS.arbitration, 88], same);
  pwm([COLUMNS.arbitration, 576]);
  sheet(text.bridge, [COLUMNS.bridge, 40], (name) => (name === 'ENABLE' ? 'EN_L' : name));
  sheet(text.bridge, [COLUMNS.bridge, 40 + ROW], (name) => (name === 'ENABLE' ? 'EN_R' : name.replace('DIR_L', 'DIR_R')));
  return parts;
}

/**
 * The same behaviour from eight logic chips. A decoder turns the DIP switch of a nerve into its request, and the
 * decoders' outputs are active low, so a NAND gathers each request. The steering follows from two terms:
 *
 *   nTURN_R = NOT(AVOID_L OR APP_R)    DIR_L = NOT(AVOID_R OR nTURN_R)
 *   nTURN_L = NOT(AVOID_R OR APP_L)    DIR_R = NOT(AVOID_L OR nTURN_L)
 *   EN = PWM AND nFREEZE AND NOT(nTURN_R AND nTURN_L)
 *
 * With `powered`, a driver for each motor is on the board too.
 */
export function compactShield(text: Sheets, powered = false): Part[] {
  const { parts, add, wire, label, title, own, trigger, pwm } = drawing(text), row = 416, high = 5;
  const gate = (kind: 'and' | 'or', inputs: number, [x, y]: At) => add({ id: 'G', type: 'gate', kind, invert: true, inputs, pitch: 16, high, from: [x, y], to: [x + 96, y] });
  const resistor = (ohms: number, from: At, to: At) => add({ id: 'R', type: 'resistor', ohms, from, to });
  const supply = (at: At, to: At) => add({ id: 'V', type: 'rail', shape: 'constant', volts: high, amplitude: 0, hertz: 1, duty: 0.5, from: at, to });

  for (const n of NERVES) {
    const y = (n - 1) * row, x = 688, name = own(n), chip: At = [x + 336, y + 112];
    trigger(n, y);
    title(`Nerve ${n}: class and side`, [x + 32, y - 8]);
    supply([x, y + 32], [x - 32, y + 32]);
    wire([x, y + 32], [x + 32, y + 32]);
    // D3, D2 and D1 are the address of the decoder. D0 is on the DIP switch and has no use yet.
    ['D3', 'D2', 'D1', 'D0'].forEach((key, i) => {
      const at = x + 32 + 56 * i, tap = y + 176 - 32 * i, setting = SETTINGS[n][i] ?? '0';
      resistor(10e3, [at, y + 32], [at, y + 96]);
      if (i < 3) {
        wire([at, y + 96], [at, tap], [at, y + 192]);
        wire([at, tap], [chip[0], tap]);
        wire([at, y + 32], [at + 56, y + 32]);
        wire([at, y + 256], [at + 56, y + 256]);
      } else wire([at, y + 96], [at, y + 192]);
      add({ id: 'S', type: 'switch', name: name(key), closed: setting === '0', momentary: false, from: [at, y + 192], to: [at, y + 256] });
    });
    add({ id: 'GND', type: 'ground', from: [x + 32, y + 256], to: [x + 32, y + 280] });
    add({ id: 'U', type: 'decoder', high, from: chip, to: [chip[0] + DECODER.width, chip[1] + DECODER.height] });
    label(name('ENABLE'), [chip[0], chip[1] + DECODER.height], -1);
    const out = (k: number, dx = 0): At => [chip[0] + DECODER.width + dx, chip[1] + 16 * k];
    ['nAPP_L', 'nAPP_R', 'nAVOID_L', 'nAVOID_R'].forEach((request, i) => label(name(request), out(2 + i), 1));
    // Freeze ignores the side, so it has two outputs. Diodes let any of the eight pull nFREEZE low.
    const [a, b] = [out(6), out(7)], down = b[1] + 24;
    wire(a, [a[0] + 48, a[1]]);
    wire(b, [b[0] + 24, b[1]], [b[0] + 24, down], [b[0] + 48, down]);
    for (const level of [a[1], down]) add({ id: 'D', type: 'diode', from: [a[0] + 96, level], to: [a[0] + 48, level] });
    wire([a[0] + 96, a[1]], [a[0] + 96, down]);
    label('nFREEZE', [a[0] + 96, a[1]], 1);
  }

  const x = 1488;
  title('Requests of all nerves', [x - 96, -8]);
  ['AVOID_L', 'AVOID_R', 'APP_L', 'APP_R'].forEach((request, k) => {
    const y = 72 + 112 * k;
    [-32, -16, 16, 32].forEach((dy, i) => label(`n${request}_${i + 1}`, [x, y + dy], -1));
    gate('and', 4, [x, y]);
    label(`${request}_REQ`, [x + 96, y], 1);
  });
  supply([x, 528], [x, 496]);
  resistor(10e3, [x, 528], [x, 592]);
  label('nFREEZE', [x, 592], 1);

  const z = 1904;
  title('Steering', [z - 96, -8]);
  for (const [y, away, towards, turn, veto, side] of [[56, 'AVOID_L_REQ', 'APP_R_REQ', 'nTURN_R', 'AVOID_R_REQ', 'DIR_L'], [216, 'AVOID_R_REQ', 'APP_L_REQ', 'nTURN_L', 'AVOID_L_REQ', 'DIR_R']] as const) {
    label(away, [z, y - 16], -1);
    label(towards, [z, y + 16], -1);
    gate('or', 2, [z, y]);
    wire([z + 96, y], [z + 128, y], [z + 208, y]);
    add({ id: 'N', type: 'label', name: turn, from: [z + 128, y], to: [z + 128, y - 32] });
    label(veto, [z + 208, y + 32], -1);
    gate('or', 2, [z + 208, y + 16]);
    label(side, [z + 304, y + 16], 1);
  }
  title('Enable', [z - 96, 336]);
  label('nTURN_R', [z, 384], -1);
  label('nTURN_L', [z, 416], -1);
  wire([z, 400], [z, 416]);
  gate('and', 3, [z, 400]);
  wire([z + 96, 400], [z + 208, 400]);
  label('PWM', [z + 208, 384], -1);
  label('nFREEZE', [z + 208, 416], -1);
  gate('and', 3, [z + 208, 400]);
  // The third gate of the chip is an inverter, and both sides share the enable.
  wire([z + 304, 400], [z + 336, 400]);
  wire([z + 336, 384], [z + 336, 400], [z + 336, 416]);
  gate('and', 3, [z + 336, 400]);
  wire([z + 432, 400], [z + 432, 424]);
  label('EN_L', [z + 432, 400], 1);
  label('EN_R', [z + 432, 424], 1);
  pwm([z - 64, 488]);
  if (powered) {
    const at = z + 640;
    title('Motor supply', [at - 96, 872]);
    add({ id: 'V', type: 'rail', shape: 'constant', volts: MOTOR_VOLTS, amplitude: 0, hertz: 1, duty: 0.5, from: [at, 936], to: [at, 904] });
    label('VM', [at, 936], 1);
    WHEELS.forEach((wheel, k) => {
      const y = 72 + 208 * k, out = at + DRIVER.width, side = k < 2 ? 'L' : 'R';
      title(wheel, [at - 96, y - 80]);
      label(`EN_${side}`, [at, y], -1);
      label(`DIR_${side}`, [at, y + DRIVER.height], -1);
      add({ id: 'N', type: 'label', name: 'VM', from: [at + DRIVER.width / 2, y - DRIVER.above], to: [at + DRIVER.width / 2, y - DRIVER.above - 16] });
      add({ id: 'U', type: 'driver', limit: MOTOR_AMPS, high, from: [at, y], to: [out, y + DRIVER.height] });
      wire([out, y], [out + 96, y]);
      wire([out, y + DRIVER.height], [out + 96, y + DRIVER.height]);
      add({ id: 'M', type: 'motor', ...MOTOR, from: [out + 96, y], to: [out + 96, y + DRIVER.height] } satisfies PartOf<'motor'>);
    });
  }
  // The connector takes its signals in the order of the parts, and this is the order of the first shield.
  const order = ['EN_L', 'DIR_L', 'EN_R', 'DIR_R'], place = (p: Part) => (p.type === 'label' ? order.indexOf(p.name) : -1);
  return parts.toSorted((a, b) => place(a) - place(b));
}
