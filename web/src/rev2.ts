// The second revision of the reflex shield, for a wheeled robot with a controller. Two edge sensors block forward drive
// through nothing but gates, a selector lets the reflexes take over from the controller, and a manual stop brakes the
// motors before their drivers go to sleep. Nothing has been built from this drawing. The parts are proposals.
import { drawing, type At } from './neurons';
import { type Project, emptyProject } from './project';
import { DRIVER, type Part, type PartOf, TLV3201 } from './schematic';
import { MOTOR } from './shield';

/** Supply of the logic in volts, and how far it can be off: the regulator, and the load on it. */
export const LOGIC_VOLTS = 3.3, LOGIC_TOLERANCE = 0.03;
/** Two lithium cells in series. */
export const PACK_VOLTS = 7.4;
/** Limit of each motor's current in amperes. */
const MOTOR_AMPS = 2;

/**
 * Largest delays in seconds at 3.3 V ± 0.3 V, 50 pF and −40 °C to 125 °C, from Texas Instruments data sheets: SN74LVC10A
 * (SCAS284Q), SN74LVC08A (SCAS283W), SN74LVC157A (SCAS292S), SN74LVC14A (SCAS285AC) and SN74LVC1G74 (SCES794G).
 */
export const DELAYS = {
  nand: 6e-9, and: 5.5e-9, schmitt: 8e-9,
  /** From a data input, the select input and the enable input of the selector to its output. */
  selector: { data: 6.4e-9, select: 8.4e-9, enable: 7.9e-9 },
  /** From the clear input of the latch to its inverted output. */
  latch: 7.9e-9,
};
/** An edge sensor: a photodiode into a resistor and a capacitor, and a comparator. */
export const SENSOR = {
  ohms: 470e3, farads: 100e-12,
  /** The photodiode, the comparator's input and the board. An estimate, taken at its largest. */
  stray: 20e-12,
  feedback: 10e6, feedbackTolerance: 0.05,
  /** The threshold: from the supply, and to ground. */
  up: 63.4e3, down: 10e3,
  /** Photocurrents in amperes, all estimates: over a light floor, the strongest light, and leakage when there is no light. */
  amps: 5e-6, most: 20e-6, dark: 25e-9,
};
/** Sets the length of the brake window, which is 0.69 RC. */
export const WINDOW = { ohms: 820e3, farads: 1e-6 };
/**
 * An SN74LVC14A switches somewhere between 0.6 V and 2.0 V on 3 V. This has the middle of its limits: up at 1.45 V, down
 * at 1.05 V, and either of them 0.5 V off.
 */
export const SCHMITT = { middle: 1.25, hysteresis: 0.4, offset: 0.5 };
/** The capacitor that keeps the drivers awake after a stop. It fills from the latch and empties through the resistor. */
export const AWAKE = { fill: 220, farads: 47e-6, empty: 82e3 };

function parts2(): Part[] {
  const { parts, wire, label, resistor: plain, capacitor: usual, diode, ground, title, id } = drawing();
  const note = (text: string, at: At) => title(text, at, 12);
  const resistor = (ohms: number, from: At, to: At, tolerance?: number) => (tolerance === undefined ? plain(ohms, from, to) : parts.push({ id: id('R'), type: 'resistor', ohms, tolerance, from, to }));
  const capacitor = (farads: number, from: At, to: At, tolerance?: number) => (tolerance === undefined ? usual(farads, from, to) : parts.push({ id: id('C'), type: 'capacitor', farads, tolerance, from, to }));
  const rail = (volts: number, [x, y]: At, tolerance?: number) => parts.push({ id: id('V'), type: 'rail', shape: 'constant', volts, amplitude: 0, hertz: 1, duty: 0.5, ...(tolerance && { tolerance }), from: [x, y], to: [x, y - 32] });
  const input = (name: string, on: boolean, [x, y]: At) => { parts.push({ id: id('IN'), type: 'input', on, high: LOGIC_VOLTS, low: 0, from: [x, y], to: [x - 32, y] }); label(name, [x, y], 1); };
  /** A gate between labels. Its first input is the lowest. */
  const gate = (kind: 'and' | 'or', invert: boolean, inputs: string[], out: string, [x, y]: At, delay: number) => {
    const n = inputs.length, rows = n === 1 ? [0] : n === 2 ? [16, -16] : [16, 0, -16];
    inputs.forEach((name, i) => label(name, [x, y + rows[i]], -1));
    parts.push({ id: id('G'), type: 'gate', kind, invert, inputs: n, pitch: 16, high: LOGIC_VOLTS, delay, from: [x, y], to: [x + 96, y] });
    label(out, [x + 96, y], 1);
  };
  const nand = (inputs: string[], out: string, at: At, delay = DELAYS.nand) => gate('and', true, inputs, out, at, delay);
  const and = (inputs: string[], out: string, at: At, delay = DELAYS.and) => gate('and', false, inputs, out, at, delay);
  const or = (inputs: string[], out: string, at: At, delay = DELAYS.nand) => gate('or', false, inputs, out, at, delay);
  /** An inverter of the SN74LVC14A, as a comparator with the signal on its inverting input. Returns its output. */
  const schmitt = ([x, y]: At): At => {
    label('VT', [x, y + 16], -1);
    parts.push({ id: id('U'), type: 'comparator', high: LOGIC_VOLTS, mirror: false, delay: DELAYS.schmitt, hysteresis: SCHMITT.hysteresis, offset: SCHMITT.offset, overdrive: 0, from: [x, y], to: [x + 96, y] });
    return [x + 96, y];
  };

  // ---- the two edge sensors
  ['FL', 'FR'].forEach((side, k) => {
    const y = 360 * k, sense: At = [96, y + 112];
    title(`Edge sensor, front ${k ? 'right' : 'left'}`, [-32, y - 16]);
    parts.push({ id: id('PD'), type: 'photodiode', name: `LIGHT_${side}`, lit: true, amps: SENSOR.amps, most: SENSOR.most, dark: SENSOR.dark, from: sense, to: [96, y + 48] });
    label('3V3', [96, y + 48], 0);
    label(`SENSE_${side}`, [0, y + 112], -1);
    wire([0, y + 112], sense, [176, y + 112], [256, y + 112], [336, y + 112], [416, y + 112]);
    resistor(SENSOR.ohms, sense, [96, y + 176]);
    capacitor(SENSOR.farads, [176, y + 112], [176, y + 176]);
    capacitor(SENSOR.stray, [256, y + 112], [256, y + 176], 0);
    for (const x of [96, 176, 256]) ground([x, y + 176]);
    // The feedback raises the sense node a little while there is a floor, so the comparator does not chatter.
    wire([336, y + 112], [336, y + 48]);
    resistor(SENSOR.feedback, [336, y + 48], [512, y + 48], SENSOR.feedbackTolerance);
    wire([512, y + 48], [544, y + 48], [544, y + 128]);
    parts.push({ id: id('U'), type: 'comparator', high: LOGIC_VOLTS, mirror: true, ...TLV3201, from: [416, y + 128], to: [512, y + 128] });
    wire([416, y + 144], [416, y + 208], [352, y + 208]);
    label('3V3', [288, y + 208], -1);
    resistor(SENSOR.up, [288, y + 208], [352, y + 208]);
    resistor(SENSOR.down, [416, y + 208], [416, y + 272]);
    label(`EDGE_${side}`, [416, y + 208], 1);
    ground([416, y + 272]);
    wire([512, y + 128], [544, y + 128], [592, y + 128]);
    resistor(4.7e3, [592, y + 128], [592, y + 192]);
    ground([592, y + 192]);
    label(`FLOOR_${side}`, [592, y + 128], 1);
  });

  // ---- from the sensors to the enables of the drivers: three gates and no timer
  const a = 848;
  title('Forward interlock', [a - 96, -16]);
  nand(['nBRAKE_WIN', 'FLOOR_FR', 'FLOOR_FL'], 'FWD_INHIBIT', [a, 64]);
  for (const [k, side] of ['L', 'R'].entries()) {
    const y = 160 + 96 * k;
    nand([`PH_${side}`, 'SHIELD_EN', 'FWD_INHIBIT'], `nBLOCK_${side}`, [a, y]);
    and([`nBLOCK_${side}`, `EN_PRE_${side}`], `EN_${side}`, [a + 304, y]);
  }
  and(['FLOOR_FR', 'FLOOR_FL'], 'FLOOR', [a + 304, 64]);

  // ---- a one-shot of two gates, in the place of a SN74LV123A
  title('Brake window', [a - 96, 352]);
  {
    const y = 432;
    label('FLOOR', [a, y + 16], -1);
    label('nBRAKE_WIN', [a, y - 16], -1);
    parts.push({ id: id('G'), type: 'gate', kind: 'and', invert: true, inputs: 2, pitch: 16, high: LOGIC_VOLTS, delay: DELAYS.nand, from: [a, y], to: [a + 96, y] });
    capacitor(WINDOW.farads, [a + 96, y], [a + 160, y], 0.1);
    wire([a + 160, y], [a + 192, y], [a + 256, y], [a + 304, y]);
    resistor(WINDOW.ohms, [a + 192, y], [a + 192, y + 64]);
    ground([a + 192, y + 64]);
    diode([a + 256, y + 64], [a + 256, y]);
    ground([a + 256, y + 64]);
    parts.push({ id: id('G'), type: 'gate', kind: 'and', invert: true, inputs: 1, pitch: 16, high: LOGIC_VOLTS, delay: DELAYS.nand, from: [a + 304, y], to: [a + 400, y] });
    label('nBRAKE_WIN', [a + 400, y], 1);
    note('Starts when an edge is seen, and lasts the same whether the edge stays or not.', [a - 96, y + 112]);
    note('The two gates stand for a one-shot chip.', [a - 96, y + 128]);
  }

  // ---- what the reflexes ask for
  const b = 1552;
  title('Reflex commands', [b - 96, -16]);
  note('No chip is chosen for these gates yet. They have the delay of the NAND gates of the interlock.', [b - 96, 8]);
  nand(['nBRAKE_WIN', 'nFREEZE'], 'FREEZE_REQ', [b, 64]);
  nand(['FREEZE_NERVE'], 'nFREEZE', [b, 128]);
  or(['AVOID_R_REQ', 'AVOID_L_REQ'], 'AVOID_ANY', [b, 192]);
  or(['APP_R_REQ', 'APP_L_REQ'], 'APP_ASKED', [b, 256]);
  and(['APP_ASKED', 'APP_EN'], 'APP_ANY', [b, 320], DELAYS.nand);
  or(['APP_ANY', 'AVOID_ANY'], 'MOVE_ANY', [b, 384]);
  or(['MOVE_ANY', 'FREEZE_REQ'], 'REFLEX_ANY', [b, 448]);
  and(['REFLEX_ANY', 'SHIELD_EN'], 'REFLEX_ACT', [b, 512], DELAYS.nand);
  const c = b + 320;
  nand(['FREEZE_REQ'], 'nFREEZE_REQ', [c, 64]);
  and(['MOVE_ANY', 'nFREEZE_REQ', 'PWM_HW'], 'RFX_EN', [c, 128], DELAYS.nand);
  nand(['AVOID_ANY'], 'nAVOID', [c, 192]);
  [['L', 'R'], ['R', 'L']].forEach(([side, other], k) => {
    const y = 256 + 192 * k;
    nand([`AVOID_${other}_REQ`], `nAVOID_${other}`, [c, y]);
    nand([`nAVOID_${other}`, `AVOID_${side}_REQ`], `nTURN_${side}`, [c, y + 64]);
    nand([`APP_${other}_REQ`, 'APP_ANY', 'nAVOID'], `nGO_${side}`, [c, y + 128]);
    nand([`nGO_${side}`, `nTURN_${side}`], `RFX_PH_${side}`, [c + 288, y + 96]);
  });

  // ---- the selector: a SN74LVC157A, whose delays are split over its gates so that each way through has the right sum
  const d = 2512, { data, select, enable } = DELAYS.selector;
  title('Selector: controller or reflex', [d - 96, -16]);
  gate('and', false, ['REFLEX_ACT'], 'SEL_B', [d, 48], select - data);
  gate('and', true, ['REFLEX_ACT'], 'SEL_A', [d, 96], select - data);
  gate('and', true, ['nRUN'], 'SEL_ON', [d, 144], enable - data);
  (['EN', 'PH'] as const).flatMap((what) => ['L', 'R'].map((side) => [`MCU_${what}_${side}`, what === 'EN' ? 'RFX_EN' : `RFX_PH_${side}`, what === 'EN' ? `EN_PRE_${side}` : `PH_${side}`] as const)).forEach(([mcu, reflex, out], k) => {
    const y = 224 + 144 * k, x = d + 160;
    [[mcu, 'SEL_A'], [reflex, 'SEL_B']].forEach(([signal, chosen], i) => {
      const at: At = [d, y + 64 * i];
      [chosen, signal, 'SEL_ON'].forEach((name, row) => label(name, [at[0], at[1] + 16 - 16 * row], -1));
      parts.push({ id: id('G'), type: 'gate', kind: 'and', invert: false, inputs: 3, pitch: 16, high: LOGIC_VOLTS, delay: data / 2, from: at, to: [at[0] + 96, at[1]] });
      wire([d + 96, y + 64 * i], [d + 128, y + 64 * i], [d + 128, y + 16 + 32 * i], [x, y + 16 + 32 * i]);
    });
    parts.push({ id: id('G'), type: 'gate', kind: 'or', invert: false, inputs: 2, pitch: 16, high: LOGIC_VOLTS, delay: data / 2, from: [x, y + 32], to: [x + 96, y + 32] });
    label(out, [x + 96, y + 32], 1);
  });

  // ---- the manual stop
  const row = 800;
  title('Manual stop', [-32, row]);
  {
    const y = row + 80;
    label('PACK', [0, y], -1);
    resistor(1e3, [0, y], [64, y]);
    parts.push({ id: id('S'), type: 'switch', name: 'STOP_RELEASED', closed: true, momentary: false, offBoard: true, from: [64, y], to: [144, y] });
    wire([144, y], [176, y]);
    resistor(1.5e3, [176, y], [176, y + 64]);
    ground([176, y + 64]);
    resistor(10e3, [176, y], [256, y]);
    wire([256, y], [288, y], [400, y]);
    capacitor(10e-9, [288, y], [288, y + 64], 0.1);
    ground([288, y + 64]);
    const first = schmitt([400, y + 16]), second = schmitt([first[0] + 64, first[1] + 16]);
    wire(first, [first[0] + 64, first[1]]);
    label('STOP_OK', second, 1);
    note('The switch opens when it is pressed, or if its wire breaks.', [-32, y + 112]);
  }
  title('Start', [-32, row + 256]);
  {
    const y = row + 336;
    label('3V3', [32, y - 32], 0);
    resistor(2.2e3, [32, y - 32], [32, y + 32]);
    parts.push({ id: id('S'), type: 'switch', name: 'START', closed: false, momentary: true, from: [32, y + 32], to: [32, y + 96] });
    ground([32, y + 96]);
    resistor(10e3, [32, y + 32], [128, y + 32]);
    wire([128, y + 32], [176, y + 32], [336, y + 32]);
    capacitor(1e-6, [176, y + 32], [176, y + 96], 0.1);
    ground([176, y + 96]);
    label('START_CLK', schmitt([336, y + 48]), 1);
    note('The motors stay off until START is pressed, at power-up and after a stop. Hold it for 15 ms.', [-32, y + 144]);
  }

  title('Run latch', [a - 96, row]);
  note('A SN74LVC1G74: a rising START_CLK sets RUN, and a low CLEAR empties it.', [a - 96, row + 24]);
  note('Its inner gates have 1 ns, so that no two race.', [a - 96, row + 40]);
  and(['POWER_GOOD', 'STOP_OK'], 'CLEAR', [a, row + 80]);
  const inner = 1e-9, e = a + 320;
  nand(['LATCH_2', 'LATCH_4'], 'LATCH_1', [a, row + 144], inner);
  nand(['START_CLK', 'CLEAR', 'LATCH_1'], 'LATCH_2', [a, row + 208], inner);
  nand(['LATCH_4', 'START_CLK', 'LATCH_2'], 'LATCH_3', [a, row + 288], inner);
  nand(['CLEAR', 'LATCH_3'], 'LATCH_4', [a, row + 368], inner);
  nand(['nRUN', 'LATCH_2'], 'RUN', [e, row + 144], inner);
  nand(['LATCH_3', 'CLEAR', 'RUN'], 'nRUN', [e, row + 224], DELAYS.latch);

  title('Sleep, some seconds after a stop', [b - 96, row]);
  {
    const y = row + 80;
    label('RUN', [b, y], -1);
    resistor(AWAKE.fill, [b, y], [b + 64, y]);
    diode([b + 64, y], [b + 128, y]);
    wire([b + 128, y], [b + 176, y], [b + 256, y], [b + 368, y]);
    label('AWAKE', [b + 176, y], 0);
    capacitor(AWAKE.farads, [b + 176, y], [b + 176, y + 64], 0.2);
    resistor(AWAKE.empty, [b + 256, y], [b + 256, y + 64]);
    ground([b + 176, y + 64]);
    ground([b + 256, y + 64]);
    const first = schmitt([b + 368, y + 16]), second = schmitt([first[0] + 64, first[1] + 16]);
    wire(first, [first[0] + 64, first[1]]);
    label('STAY_AWAKE', second, 1);
    and(['POWER_GOOD', 'STAY_AWAKE'], 'nSLEEP', [b + 368, y + 128]);
    note('The motors brake at once. nSLEEP goes low long after they have stopped. The drivers here have no such input.', [b - 96, y + 192]);
  }

  // ---- motors, supplies and controls
  const m = d - 32;
  title('Motors', [m - 64, row]);
  ['L', 'R'].forEach((side, k) => {
    const y = row + 112 + 176 * k, out = m + DRIVER.width;
    note(`One of the two on the ${k ? 'right' : 'left'}`, [m + 224, y + 72]);
    label(`EN_${side}`, [m, y], -1);
    label(`PH_${side}`, [m, y + DRIVER.height], -1);
    label('PACK', [m + DRIVER.width / 2, y - DRIVER.above], 0);
    parts.push({ id: id('U'), type: 'driver', limit: MOTOR_AMPS, high: LOGIC_VOLTS, from: [m, y], to: [out, y + DRIVER.height] });
    wire([out, y], [out + 96, y]);
    wire([out, y + DRIVER.height], [out + 96, y + DRIVER.height]);
    parts.push({ id: id('M'), type: 'motor', ...MOTOR, from: [out + 96, y], to: [out + 96, y + DRIVER.height] } satisfies PartOf<'motor'>);
  });

  const f = 96, base = row + 560;
  title('Controls', [-32, base]);
  ([['MCU_EN_L', true], ['MCU_PH_L', true], ['MCU_EN_R', true], ['MCU_PH_R', true], ['SHIELD_EN', true], ['POWER_GOOD', true], ['APP_EN', false], ['FREEZE_NERVE', false], ['AVOID_L_REQ', false], ['AVOID_R_REQ', false], ['APP_L_REQ', false], ['APP_R_REQ', false]] as const)
    .forEach(([name, on], i) => input(name, on, [f + 176 * (i % 6), base + 56 + 56 * Math.floor(i / 6)]));
  const g = a + 400;
  title('Supplies', [g - 64, base]);
  rail(LOGIC_VOLTS, [g, base + 88], LOGIC_TOLERANCE);
  label('3V3', [g, base + 88], 1);
  rail(PACK_VOLTS, [g + 128, base + 88]);
  label('PACK', [g + 128, base + 88], 1);
  rail(SCHMITT.middle, [g + 256, base + 88]);
  label('VT', [g + 256, base + 88], 1);
  note('VT stands for the thresholds inside the SN74LVC14A.', [g - 64, base + 120]);
  parts.push({ id: id('V'), type: 'rail', shape: 'square', volts: LOGIC_VOLTS / 2, amplitude: LOGIC_VOLTS / 2, hertz: 1000, duty: 0.6, from: [g + 400, base + 88], to: [g + 368, base + 88] });
  label('PWM_HW', [g + 400, base + 88], 1);
  return parts;
}

export const REV2_NAME = 'Reflex shield, revision 2';
export const REV2: Record<string, Project> = {
  [REV2_NAME]: { ...emptyProject(), name: REV2_NAME, probes: ['nSLEEP', 'SENSE_FL', 'FLOOR_FL', 'EN_L'], schematic: { parts: parts2() } },
};
