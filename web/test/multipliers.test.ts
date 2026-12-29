import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { toNgspice } from '../../engine/js/ngspice.mjs';
import { nodeOf, toCircuit } from '../src/circuit';
import { EXAMPLES, type Project } from '../src/project';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const neuron = EXAMPLES['FitzHugh-Nagumo neuron'], lorenz = EXAMPLES['Lorenz attractor'];
const change = (p: Project, id: string, values: object): Project => ({ ...p, blocks: p.blocks.map((b) => (b.id === id ? { ...b, ...values } : b)) });
const steady = (volts: number) => change(neuron, 'i', { shape: 'constant', volts });

/** Every block's voltage, sampled every 50 µs. */
function record(p: Project, level: 'ideal' | 'component', seconds: number) {
  const names = p.blocks.map((b) => b.id), width = names.length + 1;
  const sim = engine.simulate(toCircuit(p, level), level), rows = sim.run({ samples: Math.round(seconds / 50e-6), stride: 10, probes: names.map(nodeOf) });
  sim.dispose();
  return (id: string) => rows.filter((_, i) => i % width === names.indexOf(id) + 1);
}
const largest = (a: Float64Array, b: (i: number) => number) => a.reduce((worst, v, i) => Math.max(worst, Math.abs(v - b(i))), 0);

/** Solves the equations themselves with short Runge-Kutta steps, sampled every 50 µs of circuit time. */
function solve(rate: (y: number[]) => number[], start: number[], unitsPerSecond: number, samples: number): number[][] {
  const steps = 10, h = (50e-6 * unitsPerSecond) / steps, along = (y: number[], k: number[], d: number) => y.map((v, i) => v + d * k[i]), out: number[][] = [];
  let y = start;
  for (let n = 0; n < samples * steps; ++n) {
    const a = rate(y), b = rate(along(y, a, h / 2)), c = rate(along(y, b, h / 2)), d = rate(along(y, c, h));
    y = y.map((v, i) => v + (h / 6) * (a[i] + 2 * b[i] + 2 * c[i] + d[i]));
    if ((n + 1) % steps === 0) out.push(y);
  }
  return out;
}
const spikes = (v: Float64Array) => v.reduce((n, now, i) => n + Number(i > 0 && v[i - 1] < 2 && now >= 2), 0);

describe('FitzHugh-Nagumo neuron', () => {
  const rate = (stimulus: number) => ([v, w]: number[]) => [v - v ** 3 / 3 - w + stimulus, 0.08 * (v + 0.7 - 0.8 * w)];
  test('the ideal blocks solve the equations', () => {
    const volts = record(steady(2), 'ideal', 0.1), wanted = solve(rate(0.5), [-1.2, -1.5 + 0.875], 1000, 2000);
    expect(largest(volts('v'), (i) => 4 * wanted[i][0])).toBeLessThan(0.05);
    expect(largest(volts('w'), (i) => 4 * (wanted[i][1] - 0.875))).toBeLessThan(0.02);
  });
  test('the component circuit is silent at rest and fires while it is stimulated', () => {
    expect(spikes(record(steady(0), 'component', 0.2)('v'))).toBe(0);
    const v = record(neuron, 'component', 0.4)('v'), at = (from: number, to: number) => spikes(v.slice(from * 20e3, to * 20e3));
    expect(at(0, 0.1)).toBeGreaterThanOrEqual(2);
    expect(at(0.11, 0.2)).toBe(0);
    expect(at(0.2, 0.3)).toBeGreaterThanOrEqual(2);
  });
});

describe('Lorenz attractor', () => {
  test('the ideal blocks solve the equations until chaos magnifies the rounding', () => {
    const { x, z } = { x: record(lorenz, 'ideal', 0.05)('x'), z: record(lorenz, 'ideal', 0.05)('z') };
    const wanted = solve(([a, b, c]) => [10 * (b - a), a * (28 - c) - b, a * b - (8 / 3) * c], [5, 7, 20], 100, 1000);
    expect(largest(x, (i) => wanted[i][0] / 2.5)).toBeLessThan(0.1);
    expect(largest(z, (i) => wanted[i][2] / 6)).toBeLessThan(0.1);
  });
  test('the component circuit visits both lobes and stays on the attractor', () => {
    const volts = record(lorenz, 'component', 0.5), x = volts('x'), z = volts('z');
    expect(Math.min(...x)).toBeLessThan(-5);
    expect(Math.max(...x)).toBeGreaterThan(5);
    expect(Math.min(...z)).toBeGreaterThan(0);
    // Below the change of lobe, the mean of z is close to 23.55 for these constants.
    expect(z.reduce((a, b) => a + b) / z.length).toBeCloseTo(23.55 / 6, 0);
  });
});

test.each([['neuron', neuron], ['Lorenz attractor', lorenz]] as const)('%s: everything stays well inside the range of the chips', (_, p) => {
  const volts = record(p, 'component', 0.5);
  // The sum for Y peaks higher, at a time that chance decides because the system is chaotic. Its op amp clips at 10.5 V.
  for (const b of p.blocks) expect(largest(volts(b.id), () => 0), b.name).toBeLessThan(b.id === 'sy' ? 10 : 8.5);
});

test('the neuron rests and fires with parts anywhere in their tolerances', () => {
  for (let partSet = 1; partSet <= 12; ++partSet) {
    const v = record({ ...neuron, partSet }, 'component', 0.2)('v');
    expect(spikes(v.slice(0, 2000)), `set ${partSet}`).toBeGreaterThanOrEqual(2);
    expect(spikes(v.slice(2200)), `set ${partSet}`).toBe(0);
  }
});

test.each([['neuron', neuron, 'v', 0.06], ['Lorenz attractor', lorenz, 'x', 0.02]] as const)('%s: the component circuit agrees with ngspice', async (_, p, id, seconds) => {
  const sim = engine.simulate({ ...toCircuit(p, 'component'), step: 1e-6 }), { netlist, names } = toNgspice(sim, { stop: seconds * 1.01, step: 2e-6 });
  const spice = new Ngspice();
  await spice.start();
  spice.setNetList(netlist);
  const result = await spice.runSim();
  const column = (name: string) => result.data[result.variableNames.findIndex((v) => v.toLowerCase() === name)].values as number[];
  const time = column('time'), wanted = column(`v(${names.get(nodeOf(id))})`);
  const rows = sim.run({ samples: seconds / 50e-6, stride: 50, probes: [nodeOf(id)] });
  let k = 0, worst = 0;
  for (let i = 0; i < rows.length; i += 2) {
    while (time[k + 1] < rows[i]) ++k;
    const part = (rows[i] - time[k]) / (time[k + 1] - time[k]);
    worst = Math.max(worst, Math.abs(rows[i + 1] - (wanted[k] + part * (wanted[k + 1] - wanted[k]))));
  }
  expect(worst).toBeLessThan(1e-3);
});
