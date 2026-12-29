import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { describe, expect, test } from 'vitest';
import { type Circuit, type PrimitiveElement, loadEngine } from '../../engine/js/engine.mjs';
import { toNgspice } from '../../engine/js/ngspice.mjs';
import { BURSTER, BURSTER_NAME, CELLS, EDGES_NAME, MOTION, MOTION_NAME, RETINA, RETINA_GAINS } from '../src/cells';
import { nodeOf, toCircuit } from '../src/circuit';
import { makeCircuitBoard } from '../src/circuitBoard';
import { VIEWS } from '../src/examples';
import { type Project, parseProject, serialise } from '../src/project';
import { SchematicRunner } from '../src/runner';
import { type Part, ends, netsOf, schematicCircuit } from '../src/schematic';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const edges = CELLS[EDGES_NAME], burster = CELLS[BURSTER_NAME], motion = CELLS[MOTION_NAME];
const changed = (p: Project, change: (q: Part) => Part): Project => ({ ...p, schematic: { ...p.schematic!, parts: p.schematic!.parts.map(change) } });

/** The largest difference between the live engine and ngspice, and the highest that the first probe goes. */
async function compare(circuit: Circuit<PrimitiveElement>, probes: string[], seconds: number) {
  const sim = engine.simulate(circuit), step = circuit.step ?? 5e-6, { netlist, names } = toNgspice(sim, { stop: seconds * 1.01, step: 2e-6 }), spice = new Ngspice();
  await spice.start();
  spice.setNetList(netlist);
  const result = await spice.runSim(), column = (n: string) => result.data[result.variableNames.findIndex((v) => v.toLowerCase() === n)].values as number[];
  const time = column('time'), wanted = probes.map((p) => column(`v(${names.get(p)})`.toLowerCase())), width = probes.length + 1;
  const rows = sim.run({ samples: Math.round(seconds / 50e-6), stride: Math.round(50e-6 / step), probes });
  sim.dispose();
  let k = 0, worst = 0, highest = -Infinity;
  for (let i = 0; i < rows.length; i += width) {
    while (time[k + 1] < rows[i]) ++k;
    const part = (rows[i] - time[k]) / (time[k + 1] - time[k]);
    highest = Math.max(highest, rows[i + 1]);
    wanted.forEach((w, p) => { worst = Math.max(worst, Math.abs(rows[i + 1 + p] - (w[k] + part * (w[k + 1] - w[k])))); });
  }
  return { worst, highest };
}

test.each(Object.entries(CELLS))('%s: every end is joined, and it survives saving', (_, project) => {
  expect(parseProject(serialise(project))).toEqual(project);
  expect(VIEWS.has(project)).toBe(true);
  if (!project.schematic) return;
  const { parts } = project.schematic, nets = netsOf({ parts }), all = parts.flatMap(ends).map(String);
  for (const p of parts) for (const e of ends(p)) expect(all.filter((q) => q === String(e)).length, `${p.id} at ${e}`).toBeGreaterThan(1);
  for (const n of project.probes) expect(nets.names).toContain(n);
});

describe('lateral inhibition', () => {
  const names = [...Array(RETINA.cells).keys()].map((k) => `SEEN_${k + 1}`);
  const see = (lights: string, off: () => number = () => 0) => {
    const { circuit } = schematicCircuit(changed(edges, (q) => (q.type === 'input' ? { ...q, on: lights[Number(q.id.slice(2)) - 1] === '1' } : q.type === 'resistor' ? { ...q, ohms: q.ohms * (1 + off()) } : q)).schematic!), sim = engine.simulate(circuit);
    const v = [...sim.run({ samples: 1, stride: 400, probes: names })].slice(1);
    sim.dispose();
    return v;
  };
  test('every pattern of light gives what the weights say', () => {
    for (let k = 0; k < 2 ** RETINA.cells; ++k) {
      const lights = k.toString(2).padStart(RETINA.cells, '0'), x = [...lights].map((b) => (b === '1' ? 2.5 : -2.5)), v = see(lights);
      x.forEach((own, i) => {
        const want = 2.5 + RETINA_GAINS.own * own - RETINA_GAINS.beside * ((x[i - 1] ?? own) + (x[i + 1] ?? own));
        expect(Math.abs(v[i] - want), `${lights}, cell ${i + 1}`).toBeLessThan(0.01);
      });
    }
  });
  test('agrees with ngspice', async () => {
    const { worst } = await compare(schematicCircuit(edges.schematic!).circuit, names, 2e-3);
    expect(worst).toBeLessThan(5e-3);
  }, 60_000);
  test('the cells beside an edge stand out, with resistors that are off by 1%', () => {
    let seed = 5;
    const off = () => { seed = (seed * 48271) % 2147483647; return 0.01 * ((2 * seed) / 2147483647 - 1); };
    for (let round = 0; round < 20; ++round) {
      const v = see('000111', off);
      for (const k of [0, 1]) expect(v[k] - v[2]).toBeGreaterThan(0.5);
      for (const k of [4, 5]) expect(v[3] - v[k]).toBeGreaterThan(0.5);
    }
  });
});

describe('the Hindmarsh-Rose neuron', () => {
  const names = burster.blocks.map((b) => b.id), { volts } = BURSTER;
  const at = (current: number, partSet = 0): Project => ({ ...burster, partSet, blocks: burster.blocks.map((b) => (b.id === 'i' && b.type === 'source' ? { ...b, volts: (current - 5.4) * volts.current } : b)) });
  /** Every block's voltage, sampled every 50 µs. */
  function record(p: Project, level: 'ideal' | 'component', seconds: number) {
    const sim = engine.simulate(toCircuit(p, level)), width = names.length + 1, rows = sim.run({ samples: Math.round(seconds / 50e-6), stride: 10, probes: names.map(nodeOf) });
    sim.dispose();
    return (id: string) => rows.filter((_, i) => i % width === names.indexOf(id) + 1);
  }
  /** Seconds at which the membrane fires, and how many spikes are in each burst that has ended. */
  const spikes = (v: Float64Array) => [...v.keys()].filter((i) => i && v[i - 1] < 4 && v[i] >= 4).map((i) => i * 50e-6);
  const bursts = (times: number[]) => { const sizes = [1]; times.slice(1).forEach((t, i) => { if (t - times[i] > 0.06) sizes.push(1); else ++sizes[sizes.length - 1]; }); return sizes.slice(0, -1); };

  test('the ideal blocks fire when the equations do', () => {
    const { current, slow, start } = BURSTER, rate = ([x, y, z]: number[]) => [y + 1 - x ** 3 + 3 * x ** 2 - z - 6.4 + current, -5 * x ** 2 - y, slow * (4 * x - z)];
    const along = (s: number[], k: number[], d: number) => s.map((v, i) => v + d * k[i]), h = 0.005, wanted: number[] = [];
    let s: number[] = [start.x, start.y, start.z];
    for (let n = 1; n <= 300 / h; ++n) {
      const a = rate(s), b = rate(along(s, a, h / 2)), c = rate(along(s, b, h / 2)), d = rate(along(s, c, h)), next = s.map((v, i) => v + (h / 6) * (a[i] + 2 * b[i] + 2 * c[i] + d[i]));
      if (s[0] < 1 && next[0] >= 1) wanted.push((n * h) / BURSTER.unitsPerSecond);
      s = next;
    }
    const got = spikes(record(burster, 'ideal', 0.3)('x'));
    expect(wanted.length).toBeGreaterThan(5);
    expect(got.length).toBe(wanted.length);
    got.forEach((t, i) => expect(Math.abs(t - wanted[i]), `spike ${i}`).toBeLessThan(0.3e-3));
  });
  test('the component circuit fires in bursts with parts anywhere in their tolerances, inside the range of the chips', () => {
    for (let partSet = 0; partSet <= 5; ++partSet) {
      const v = record(at(BURSTER.current, partSet), 'component', 0.8), sizes = bursts(spikes(v('x')));
      expect(sizes.length, `set ${partSet}`).toBeGreaterThanOrEqual(2);
      for (const n of sizes) expect(n, `set ${partSet}: ${sizes}`).toBeGreaterThanOrEqual(2);
      for (const id of names) expect(v(id).reduce((a, b) => Math.max(a, Math.abs(b)), 0), id).toBeLessThan(9.5);
    }
  });
  test('it is silent without a stimulus', () => { expect(spikes(record(at(1), 'component', 0.6)('x').slice(4000))).toEqual([]); });
  test('agrees with ngspice', async () => {
    const { worst, highest } = await compare(toCircuit(burster, 'component'), ['x', 'y', 'z'].map(nodeOf), 0.06);
    expect(highest).toBeGreaterThan(5); // it fired
    expect(worst).toBeLessThan(10e-3);
  }, 60_000);
});

describe('the motion detector', () => {
  /** MOTION once it has settled: its mean and how far it swings, at both levels. */
  const see = (direction: number, partSet = 0) => {
    const run = new SchematicRunner(engine, { ...changed(motion, (q) => (q.type === 'pot' ? { ...q, position: direction } : q)), partSet });
    run.advance(0.1); run.advance(2 / MOTION.hertz);
    expect(run.error).toBeNull();
    const rows = run.rows.slice(-Math.round(2 / MOTION.hertz / 50e-6)), column = run.column('MOTION');
    run.dispose();
    return (level: 'ideal' | 'component') => { const v = rows.map((r) => r[level][column]); return { mean: v.reduce((a, b) => a + b) / v.length, swing: Math.max(...v) - Math.min(...v) }; };
  };
  /** The same from the phases of the two sensors. */
  const expected = (direction: number) => {
    const { volts, hertz, shift, delay, gain } = MOTION, w = 2 * Math.PI * hertz, turn = w * shift.ohms * shift.farads, part = w * delay.ohms * delay.farads;
    // The two shifting networks have the same impedance, so the potentiometer takes the same current from both.
    const real = 1 / (1 + turn ** 2), imaginary = turn / (1 + turn ** 2), pot = 10e3, u = shift.ohms * real / pot, v = -shift.ohms * imaginary / pot;
    // Across the open potentiometer: lag less lead. Its ends come closer by 1 / (1 + 2 Z / pot).
    const across = [2 * real - 1, -2 * imaginary], below = (1 + 2 * u) ** 2 + (2 * v) ** 2;
    const held = [(across[0] * (1 + 2 * u) + across[1] * 2 * v) / below, (across[1] * (1 + 2 * u) - across[0] * 2 * v) / below];
    const late = (direction - 0.5) * held[1]; // the part of B that is a quarter behind A
    return ((gain * volts ** 2) / 10) * -late * (part / (1 + part ** 2));
  };
  test('gives the size and the sign that the phases give', () => {
    for (const direction of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const { mean, swing } = see(direction)('ideal');
      expect(Math.abs(mean - expected(direction)), `${direction}: ${mean} and ${expected(direction)}`).toBeLessThan(0.03);
      expect(swing).toBeLessThan(0.1);
    }
    expect(expected(0.9)).toBeGreaterThan(2);
  });
  test('the component circuit tells the directions apart with parts anywhere in their tolerances', () => {
    for (let partSet = 0; partSet <= 4; ++partSet) {
      expect(see(0.9, partSet)('component').mean).toBeGreaterThan(1.5);
      expect(see(0.1, partSet)('component').mean).toBeLessThan(-1.5);
      expect(Math.abs(see(0.5, partSet)('component').mean)).toBeLessThan(0.2);
    }
  });
});

test('the boards take the chips that the README names', () => {
  const chips = (p: Project, mpn: string) => makeCircuitBoard(p).parts.filter((q) => q.part.mpn === mpn).length;
  expect(chips(edges, 'MCP6002T-I/SN')).toBe(4);
  expect([chips(motion, 'AD633JRZ-R7'), chips(motion, 'TL072CDR')]).toEqual([2, 2]);
});
