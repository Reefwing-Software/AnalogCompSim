// The delay of small circuits against formulas, with parts as marked and at the ends of their tolerances.
import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { toNgspice } from '../../engine/js/ngspice.mjs';
import { boardProblem } from '../src/circuitBoard';
import { type Question, answers, causesOf, delayAt, delayCsv, noDelay, typicalDelay, worstCaseNow } from '../src/delay';
import { drawing } from '../src/neurons';
import { emptyProject, parseProject, serialise } from '../src/project';
import { REFLEXES } from '../src/reflexes';
import { makeRun, SchematicRunner } from '../src/runner';
import { type Part, type Schematic, TLV3201, netsOf, schematicCircuit } from '../src/schematic';
import { noTable } from '../src/truth';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const gate = (id: string, inputs: number, invert: boolean, from: [number, number], delay?: number): Part => ({ id, type: 'gate', kind: 'and', invert, inputs, pitch: 16, high: 5, from, to: [from[0] + 96, from[1]], ...(delay && { delay }) });
const input = (id: string, on: boolean, at: [number, number], high = 5): Part => ({ id, type: 'input', on, high, low: 0, from: at, to: [at[0] - 32, at[1]] });
const rail = (id: string, volts: number, at: [number, number], tolerance?: number): Part => ({ id, type: 'rail', shape: 'constant', volts, amplitude: 0, hertz: 1, duty: 0.5, from: at, to: [at[0], at[1] - 32], ...(tolerance && { tolerance }) });

/** A photodiode into a resistor and a capacitor, with a comparator and one gate after it. The light keeps clear of the supply. */
const VALUES = { ohms: 220e3, farads: 220e-12, up: 56e3, down: 12e3, volts: 3.3, amps: 6e-6, most: 10e-6, dark: 20e-9 };
const TOLERANCES = { ohms: 0.01, farads: 0.05, up: 0.02, down: 0.02, volts: 0.03, offset: TLV3201.offset };
const GATE = 6e-9;
function sensor(): Schematic {
  const { parts, wire, label, resistor, capacitor, ground } = drawing();
  parts.push(rail('V1', VALUES.volts, [0, -64], TOLERANCES.volts));
  parts.push({ id: 'PD1', type: 'photodiode', name: 'LIGHT', lit: true, amps: VALUES.amps, most: VALUES.most, dark: VALUES.dark, from: [0, 0], to: [0, -64] });
  wire([0, 0], [80, 0], [160, 0]);
  label('SENSE', [80, 0], 0);
  resistor(VALUES.ohms, [0, 0], [0, 64]);
  capacitor(VALUES.farads, [80, 0], [80, 64]);
  ground([0, 64]); ground([80, 64]);
  parts.push({ id: 'U1', type: 'comparator', high: VALUES.volts, mirror: true, ...TLV3201, from: [160, 16], to: [256, 16] });
  resistor(VALUES.up, [160, 32], [96, 32]);
  parts.push(rail('V2', VALUES.volts, [96, 32], TOLERANCES.volts));
  resistor(VALUES.down, [160, 32], [160, 96]);
  ground([160, 96]);
  parts.push({ ...gate('G1', 1, true, [256, 16], GATE), high: VALUES.volts } as Part);
  label('EDGE', [352, 16], 1);
  return { parts: parts.map((p) => (p.id === 'R2' || p.id === 'R3' ? { ...p, tolerance: TOLERANCES.up } as Part : p)) };
}
/** The same delay from the equation of a capacitor that empties through a resistor. */
function formula(at: Record<keyof typeof TOLERANCES, number>) {
  const value = (k: Exclude<keyof typeof TOLERANCES, 'offset'>) => VALUES[k] * (1 + at[k] * TOLERANCES[k]);
  const ohms = value('ohms'), amps = at.volts > 1 ? 0 : VALUES.most, leak = 1e-9; // of the photodiode, in reverse
  const start = (amps + leak) * ohms, end = (VALUES.dark + leak) * ohms, threshold = (value('volts') * value('down')) / (value('up') + value('down'));
  const trip = threshold - at.offset * TOLERANCES.offset - TLV3201.hysteresis / 2 - TLV3201.overdrive;
  return ohms * value('farads') * Math.log((start - end) / (trip - end)) + TLV3201.delay + GATE;
}
const question = (s = sensor()): Question => ({ schematic: s, stimulus: 'PD1', net: 'EDGE', limit: 1e-3, probes: ['SENSE'] });
const keys = Object.keys(TOLERANCES) as (keyof typeof TOLERANCES)[];

describe('the delay of a sensor', () => {
  test('follows the equation at every corner of the tolerances, and the search finds the longest and the shortest', () => {
    const corners = Array.from({ length: 2 ** keys.length }, (_, n) => Object.fromEntries(keys.map((k, i) => [k, (n >> i) & 1 ? 1 : -1])) as Record<keyof typeof TOLERANCES, number>);
    const ids = { ohms: 'R1', farads: 'C1', up: 'R2', down: 'R3', volts: 'supply 3.3', offset: 'U1' };
    for (const at of corners) {
      const places = new Map<string, number>(keys.map((k) => [ids[k], at[k]]));
      expect(Math.abs(delayAt(engine, question(), places.set('PD1', 1)) - formula(at)), JSON.stringify(at)).toBeLessThan(5e-9);
    }
    const found = worstCaseNow(engine, question());
    expect(found.worst.delay).toBeCloseTo(Math.max(...corners.map(formula)), 8);
    expect(Object.fromEntries(found.ends.map((e) => [e.id, e.at]))).toEqual({ R1: 1, C1: 1, R2: 1, R3: -1, 'supply 3.3': -1, U1: 1, PD1: 1 });
    expect(found.soonest.delay).toBeLessThan(found.typical.delay);
    expect(found.random.longest).toBeLessThan(found.worst.delay);
    expect(found.random.shortest).toBeGreaterThan(found.soonest.delay);
    expect(found.bent).toEqual([]);
    expect(found.ends.every((e) => e.adds > 0)).toBe(true);
  }, 60_000);

  test('does not depend on the step, and keeps a gate of 6 ns exact beside a filter of 48 µs', () => {
    const exact = typicalDelay(engine, question()).delay;
    for (const step of [1e-6, 200e-9, 50e-9]) expect(Math.abs(delayAt(engine, question(), new Map(), step) - exact), `${step}`).toBeLessThan(step > 5e-7 ? 20e-9 : 0.5e-9);
    const { path, delay } = typicalDelay(engine, question());
    expect(path.map((p) => p.id)).toEqual(['U1', 'G1']);
    expect(path[1].at - path[0].at).toBeCloseTo(GATE, 13);
    expect(path[1].at).toBe(delay);
  });

  test('ngspice agrees with the way down, from a light so strong that the photodiode conducts', async () => {
    const s = sensor(), p = s.parts.find((q) => q.id === 'PD1')!, bright = { parts: s.parts.map((q) => (q === p ? { ...q, amps: 50e-6 } as Part : q)) };
    const { circuit } = schematicCircuit(bright), elements = causesOf(circuit.elements, 'SENSE'), sim = engine.simulate({ elements, step: 100e-9 });
    sim.run({ samples: 1, stride: 10_000 });
    const top = sim.voltage('SENSE');
    expect(top).toBeGreaterThan(VALUES.volts + 0.4);
    expect(top).toBeLessThan(VALUES.volts + 0.6);
    const dark = elements.map((e) => (e.type === 'current' ? { ...e, wave: { ...e.wave, offset: VALUES.dark } } : e.type === 'capacitor' ? { ...e, initial: top } : e));
    const after = engine.simulate({ elements: dark, step: 10e-9 }), { netlist, names } = toNgspice(after, { stop: 210e-6, step: 10e-9 }), spice = new Ngspice();
    await spice.start();
    spice.setNetList(netlist);
    const { data, variableNames } = await spice.runSim(), column = (n: string) => data[variableNames.findIndex((v) => v.toLowerCase() === n)].values as number[];
    const time = column('time'), volts = column(`v(${names.get('SENSE')})`), rows = after.run({ samples: 200, stride: 100, probes: ['SENSE'] });
    let k = 0, worst = 0;
    for (let i = 0; i < rows.length; i += 2) {
      while (time[k + 1] < rows[i]) ++k;
      worst = Math.max(worst, Math.abs(rows[i + 1] - volts[k] - ((rows[i] - time[k]) / (time[k + 1] - time[k])) * (volts[k + 1] - volts[k])));
    }
    expect(worst).toBeLessThan(0.1e-3);
  }, 30_000);

  test('saves the traces with their names', () => {
    const q = question(), found = worstCaseNow(engine, q), lines = delayCsv(q, found).split('\n');
    expect(lines[0]).toBe('time (s) typical,EDGE (V) simulated typical,SENSE (V) simulated typical,time (s) worst case,EDGE (V) simulated worst case,SENSE (V) simulated worst case');
    expect(lines[1].split(',').map(Number).every(Number.isFinite)).toBe(true);
    expect(new Set(lines.slice(0, -1).map((l) => l.split(',').length))).toEqual(new Set([6]));
  });
});

test('a tolerance that delays the answer at both of its ends is named, and nothing at random beats the result', () => {
  // The input charges one capacitor and empties another, and the answer waits for both. More volts help the first and hinder the second.
  const { parts, wire, label, resistor, capacitor, ground } = drawing();
  parts.push(rail('V1', 5, [-200, 0], 0.1), rail('V2', 2.5, [-200, 200]));
  label('HALF', [-200, 200], 1);
  parts.push({ id: 'R9', type: 'resistor', ohms: 1e3, from: [-200, 0], to: [-200, 64] }); ground([-200, 64]);
  parts.push(input('IN1', false, [0, 0]));
  parts.push(gate('G1', 1, true, [0, 128], 5e-9));
  wire([0, 0], [0, 128]);
  [[0, 0], [96, 128]].forEach(([x, y], k) => {
    resistor(10e3, [x, y], [x + 160, y]);
    capacitor(1e-9, [x + 160, y], [x + 160, y + 64]);
    ground([x + 160, y + 64]);
    wire([x + 160, y], [x + 256, y]);
    label('HALF', [x + 256, y + 32], -1);
    parts.push({ id: `U${k + 1}`, type: 'comparator', high: 5, mirror: k === 0, ...TLV3201, offset: 0, from: [x + 256, y + 16], to: [x + 352, y + 16] });
  });
  // The inputs of the comparators are the other way up in the second one.
  const second = parts.findIndex((p) => p.id === 'U2');
  parts[second] = { ...parts[second], mirror: false } as Part;
  parts.push(gate('G2', 2, false, [560, 64], 5e-9));
  wire([352, 16], [560, 16], [560, 48]);
  wire([448, 144], [560, 144], [560, 80]);
  label('BOTH', [656, 64], 1);
  const exact = { parts: parts.map((p) => (p.type === 'resistor' || p.type === 'capacitor' ? { ...p, tolerance: 0 } as Part : p)) };
  const found = worstCaseNow(engine, { schematic: exact, stimulus: 'IN1', net: 'BOTH', limit: 200e-6 });
  expect(found.bent).toEqual(['5 V supply']);
  expect(found.worst.delay).toBeGreaterThan(found.typical.delay);
  expect(found.random.longest).toBeLessThanOrEqual(found.worst.delay);
});

describe('what cannot be timed is explained', () => {
  const chain = (): Schematic => {
    const { parts, label, wire } = drawing();
    parts.push(input('IN1', false, [0, 0]), gate('G1', 1, true, [0, 0], 10e-9), input('IN2', false, [0, 200]), gate('G2', 1, true, [0, 200]));
    parts.push({ ...rail('V9', 2.5, [0, 400]), shape: 'square', amplitude: 2.5, hertz: 1e5 } as Part, gate('G3', 1, true, [0, 400]));
    parts.push(gate('G4', 2, false, [200, 16], 5e-9)); wire([96, 0], [200, 0]); wire([96, 400], [200, 400], [200, 32]);
    label('OUT', [96, 0], 0); label('OTHER', [96, 200], 1); label('BUSY', [296, 16], 1);
    return { parts };
  };
  const ask = (stimulus: string, net: string): Question => ({ schematic: chain(), stimulus, net, limit: 100e-6 });
  test('a net that does not listen, one that never settles, and one that does not change', () => {
    expect(typicalDelay(engine, ask('IN1', 'OUT')).delay).toBeCloseTo(10e-9, 13);
    expect(() => typicalDelay(engine, ask('IN2', 'OUT'))).toThrow('OUT does not depend on IN2.');
    expect(() => typicalDelay(engine, ask('IN1', 'BUSY'))).toThrow(/BUSY changes by itself/);
    const { parts } = chain(), stuck = { parts: parts.map((p) => (p.id === 'IN1' ? { ...p, high: 1 } as Part : p)) };
    expect(() => typicalDelay(engine, { schematic: stuck, stimulus: 'IN1', net: 'OUT', limit: 100e-6 })).toThrow('OUT does not change for good within 100 µs.');
  });
  test('circuits with nothing to time', () => {
    expect(noDelay(chain())).toBeNull();
    expect(answers(chain())).toEqual(['OUT', 'OTHER', 'BUSY']);
    expect(noDelay({ parts: chain().parts.filter((p) => p.type !== 'input') })).toMatch(/no input/);
    expect(noDelay({ parts: chain().parts.filter((p) => p.type !== 'label') })).toMatch(/no label/);
  });
  test('only what a net depends on is simulated, and that changes nothing', () => {
    const { elements } = schematicCircuit(sensor()).circuit, sense = causesOf(elements, 'SENSE').map((e) => e.id).sort();
    expect(sense).toEqual(['C1', 'PD1', 'PD1.light', 'R1', 'V1']);
    const [whole, part] = [elements, causesOf(elements, 'EDGE')].map((list) => engine.simulate({ elements: list, step: 1e-6 }).run({ samples: 300, probes: ['EDGE', 'SENSE'] }));
    part.forEach((v, i) => expect(Math.abs(v - whole[i])).toBeLessThan(1e-6));
  });
});

describe('a file', () => {
  const project = { ...emptyProject(), schematic: sensor() };
  test('keeps delays, tolerances, comparators and photodiodes, and older files stay as they are', () => {
    expect(parseProject(serialise(project))).toEqual(project);
    const old = { ...emptyProject(), schematic: { parts: [gate('G1', 2, false, [0, 0]), { id: 'R1', type: 'resistor', ohms: 1e3, from: [0, 0], to: [64, 0] } as Part] } };
    expect(parseProject(serialise(old))).toEqual(old);
    expect(serialise(parseProject(serialise(old)))).not.toMatch(/delay|tolerance/);
  });
  test.each([['U1', 'delay', -1], ['G1', 'delay', 1], ['R1', 'tolerance', 2], ['PD1', 'lit', 3], ['PD1', 'amps', 5]])('with a bad %s %s is refused', (id, key, value) => {
    const data = JSON.parse(serialise(project));
    data.schematic.parts.find((p: Part) => p.id === id)[key] = value;
    expect(() => parseProject(JSON.stringify(data))).toThrow(new RegExp(`${id} has no valid ${key}`));
  });
  test('has no board or truth table yet, and says so', () => {
    expect(boardProblem(project)).toBe('EasyEDA export has no photodiode yet, and the circuit uses one.');
    expect(noTable(project.schematic)).toMatch(/depend on time, because of PD1/);
  });
});

test('the light goes on and off while the circuit runs, and an edit does not disturb a latch or a comparator', () => {
  const project = { ...emptyProject(), schematic: sensor() }, run = makeRun(engine, project) as SchematicRunner, sim = run.simulation;
  const withLight = (lit: boolean, more: object = {}) => ({ ...project, schematic: { parts: project.schematic.parts.map((p) => (p.id === 'PD1' ? { ...p, lit } as Part : p.id === 'R1' ? { ...p, ...more } as Part : p)) } });
  run.advance(1e-3);
  expect(run.level('EDGE')).toBeLessThan(0.1);
  run.update(withLight(false));
  expect(run.simulation).toBe(sim); // still the same run
  run.advance(1e-3);
  expect(run.level('EDGE')).toBeGreaterThan(3.2);
  run.update(withLight(false, { ohms: 400e3 }));
  expect(run.simulation).not.toBe(sim);
  expect(run.level('EDGE')).toBeGreaterThan(3.2);
  expect(netsOf(project.schematic).names).toContain('SENSE');
  run.dispose();
});

test('motors change direction at any moment behind gates with delays, and their drivers keep to the limit', () => {
  // The gates of a driver answer within nanoseconds, while its motor still carries amperes the other way.
  const { parts } = REFLEXES['Reflex shield with motor drivers'].schematic!, limit = parts.find((p) => p.type === 'driver')!.limit;
  const switches = parts.filter((p) => p.type === 'switch').map((p) => p.id), motors = parts.filter((p) => p.type === 'motor').map((p) => p.id);
  const sim = engine.simulate(schematicCircuit({ parts: parts.map((p, i): Part => (p.type === 'gate' ? { ...p, delay: 8e-9 * (1 + (i % 5) / 10) } : p)) }).circuit);
  let seed = 55433, most = 0;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let n = 0; n < 80; ++n) {
    for (const id of switches) if (random() < 0.3) sim.set(id, 'closed', random() < 0.5 ? 1 : 0);
    sim.run({ samples: 1, stride: Math.round((0.2e-3 + 2e-3 * random()) / sim.step) });
    for (const m of motors) most = Math.max(most, Math.abs(sim.state(m)));
  }
  expect(most).toBeGreaterThan(0.5 * limit);
  expect(most).toBeLessThan(1.05 * limit);
}, 30_000);
