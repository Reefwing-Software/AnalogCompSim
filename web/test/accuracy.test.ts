// Holds the figures on the Help page (HelpDialog.tsx). If one of these limits changes, change the page too.
import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { toNgspice } from '../../engine/js/ngspice.mjs';
import { nodeOf, toCircuit } from '../src/circuit';
import { measure } from '../src/measure';
import { EXAMPLES, type Project } from '../src/project';
import { Runner } from '../src/runner';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const oscillator = EXAMPLES['Damped oscillator'];

/** How far the frequency of the component oscillator is from that of the equation over 40 ms, as a fraction. */
function offFrequency(project: Project) {
  const run = new Runner(engine, project), column = run.column('x');
  for (let i = 0; i < 8; ++i) run.advance(5e-3);
  const times = run.rows.map((r) => r.t), hertz = (level: 'ideal' | 'component') => measure(times, run.rows.map((r) => r[level][column]))!.hertz!;
  const off = Math.abs(hertz('component') / hertz('ideal') - 1);
  run.dispose();
  return off;
}

describe('the frequency of the damped oscillator', () => {
  test('is 0.3% off with exact parts', () => { expect(offFrequency(oscillator)).toBeCloseTo(0.003, 3); });

  test('is a few per cent off with parts in their tolerances', () => {
    const off = Array.from({ length: 200 }, (_, i) => offFrequency({ ...oscillator, partSet: i + 1 })).sort((a, b) => a - b);
    expect(off[100]).toBeLessThan(0.017);
    expect(off[190]).toBeLessThan(0.042);
    expect(off[199]).toBeCloseTo(0.055, 3);
  }, 120_000);
});

test.each([['Damped oscillator', 0.02], ['FitzHugh-Nagumo neuron', 0.06], ['Lorenz attractor', 0.02]] as const)('%s: the component circuit is within 0.5 mV of ngspice at the step the app uses', async (name, seconds) => {
  const project = EXAMPLES[name], probes = project.probes.map(nodeOf), sim = engine.simulate(toCircuit(project, 'component'));
  const { netlist, names } = toNgspice(sim, { stop: seconds * 1.01, step: 2e-6 }), spice = new Ngspice();
  await spice.start();
  spice.setNetList(netlist);
  const result = await spice.runSim();
  const column = (n: string) => result.data[result.variableNames.findIndex((v) => v.toLowerCase() === n)].values as number[];
  const time = column('time'), wanted = probes.map((p) => column(`v(${names.get(p)})`));
  const rows = sim.run({ samples: seconds / 50e-6, stride: 10, probes }), width = probes.length + 1;
  let k = 0, worst = 0;
  for (let i = 0; i < rows.length; i += width) {
    while (time[k + 1] < rows[i]) ++k;
    const part = (rows[i] - time[k]) / (time[k + 1] - time[k]);
    wanted.forEach((w, p) => { worst = Math.max(worst, Math.abs(rows[i + 1 + p] - (w[k] + part * (w[k + 1] - w[k])))); });
  }
  sim.dispose();
  expect(rows.length).toBeGreaterThan(width);
  expect(worst).toBeLessThan(0.5e-3);
}, 60_000);
