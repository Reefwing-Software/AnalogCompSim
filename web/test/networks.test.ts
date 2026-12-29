import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { describe, expect, test } from 'vitest';
import { type Circuit, type PrimitiveElement, loadEngine } from '../../engine/js/engine.mjs';
import { toNgspice } from '../../engine/js/ngspice.mjs';
import { makeCircuitBoard } from '../src/circuitBoard';
import { nodeOf, toCircuit } from '../src/circuit';
import { VIEWS } from '../src/examples';
import { LEARNER, LEARNER_NAME, MEMORY, MEMORY_NAME, NETWORKS, XOR_NAME } from '../src/networks';
import { type Project, parseProject, serialise } from '../src/project';
import { type Part, ends, netsOf, schematicCircuit } from '../src/schematic';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const xor = NETWORKS[XOR_NAME], memory = NETWORKS[MEMORY_NAME], learner = NETWORKS[LEARNER_NAME];
const circuitOf = (p: Project, change: (q: Part) => Part = (q) => q) => schematicCircuit({ ...p.schematic!, parts: p.schematic!.parts.map(change) }).circuit;
/** Voltages of nets at some times, one row for each time. */
function at(circuit: Circuit<PrimitiveElement>, nets: string[], times: number[]): number[][] {
  const sim = engine.simulate(circuit), step = circuit.step!;
  let done = 0;
  const rows = times.map((t) => { const steps = Math.round(t / step) - done; done += steps; return [...sim.run({ samples: 1, stride: steps, probes: nets })].slice(1); });
  sim.dispose();
  return rows;
}
/** The circuit with parts anywhere in their tolerances. */
function varied(circuit: Circuit<PrimitiveElement>, seed: number): Circuit<PrimitiveElement> {
  const off = (by: number) => { seed = (seed * 48271) % 2147483647; return by * ((2 * seed) / 2147483647 - 1); };
  return { ...circuit, elements: circuit.elements.map((e): PrimitiveElement => (e.type === 'resistor' ? { ...e, ohms: e.ohms * (1 + off(0.01)) } : e.type === 'capacitor' ? { ...e, farads: e.farads * (1 + off(0.1)) }
    : e.type === 'opamp' ? { ...e, model: { ...e.model, offset: off(4.5e-3) } } : e)) };
}

test.each(Object.entries(NETWORKS))('%s: every end is joined, and it survives saving', (_, project) => {
  expect(parseProject(serialise(project))).toEqual(project);
  expect(VIEWS.has(project)).toBe(true);
  if (!project.schematic) return;
  const { parts } = project.schematic, nets = netsOf({ parts }), all = parts.flatMap(ends).map(String);
  for (const p of parts) for (const e of ends(p)) expect(all.filter((q) => q === String(e)).length, `${p.id} at ${e}`).toBeGreaterThan(1);
  for (const n of project.probes) expect(nets.names).toContain(n);
});

describe('the XOR network', () => {
  const inputs = [[0, 0], [0, 1], [1, 0], [1, 1]];
  const set = ([a, b]: number[], threshold = 0.25) => circuitOf(xor, (q) => (q.type === 'input' ? { ...q, on: !!(q.id === 'IN1' ? a : b) } : q.type === 'pot' ? { ...q, position: threshold } : q));
  const bits = (circuit: Circuit<PrimitiveElement>, nets: string[]) => at(circuit, nets, [1e-3])[0].map((v) => { expect(v < 0.5 || v > 4).toBe(true); return Number(v > 2.5); });
  test('fires for one input but not for both, with parts anywhere in their tolerances', () => {
    for (const input of inputs) for (let seed = 1; seed <= 20; ++seed) {
      const [a, b] = input;
      expect(bits(varied(set(input), seed), ['A', 'B', 'AND', 'OR', 'XOR'])).toEqual([a, b, a & b, a | b, a ^ b]);
    }
  });
  test('the neuron on its own gives something else at every threshold', () => {
    const found = new Set<string>();
    // Half and the two ends are where a sum is equal to the threshold.
    for (let k = 1; k < 40; ++k) if (k !== 20) found.add(inputs.map((x) => bits(set(x, k / 40), ['ALONE'])[0]).join(''));
    expect([...found]).toEqual(['0111', '0001']); // OR, then AND
  });
});

describe('the Hopfield memory', () => {
  const nets = [1, 2, 3, 4].map((n) => `ON_${n}`), period = 1 / MEMORY.hertz, loaded = period * MEMORY.duty;
  const wanted = MEMORY.pattern.map((v) => Number(v > 0)).join(''), other = MEMORY.pattern.map((v) => Number(v < 0)).join('');
  const set = (picture: string) => circuitOf(memory, (q) => (q.type === 'switch' ? { ...q, closed: picture[Number(q.name.slice(-1)) - 1] === '1' } : q));
  const apart = (a: string, b: string) => [...a].filter((x, i) => x !== b[i]).length;
  const pictures = [...Array(16).keys()].map((k) => k.toString(2).padStart(4, '0'));
  const read = (v: number[]) => v.map((x) => Number(x > 2.5)).join('');
  test('loads any picture, and repairs one with a wrong pixel, with parts anywhere in their tolerances', () => {
    let repaired = 0;
    for (const picture of pictures) for (let seed = 0; seed <= 3; ++seed) {
      const circuit = set(picture), [first, second] = at(seed ? varied(circuit, seed) : circuit, nets, [loaded * 0.98, period * 0.98]).map(read);
      expect(first).toBe(picture);
      const near = [wanted, other].find((m) => apart(picture, m) <= 1);
      if (near) ++repaired;
      // Half wrong, it is as near to one memory as to the other. The bias decides with exact parts, and otherwise the parts may.
      expect(near ? [near] : seed ? [wanted, other] : [wanted], `${picture}, parts ${seed}`).toContain(second);
    }
    expect(repaired).toBe(10 * 4);
  });
  test('the damaged pixel follows the equation of its capacitor', () => {
    // Once the load ends, the three others pull it down through a third of a weight.
    const [a, b] = at(set('1101'), ['STATE_2'], [0.15, 0.17]).flat(), tau = (MEMORY.weight / 3) * MEMORY.farads;
    expect(Math.log(a / b) * tau).toBeCloseTo(0.02, 3);
  });
});

describe('the learning neuron', () => {
  const names = learner.blocks.map((b) => b.id);
  /** Every block's voltage, sampled every 50 µs. */
  function record(p: Project, level: 'ideal' | 'component', seconds: number) {
    const sim = engine.simulate(toCircuit(p, level)), width = names.length + 1, rows = sim.run({ samples: Math.round(seconds / 50e-6), stride: 10, probes: names.map(nodeOf) });
    sim.dispose();
    return (id: string) => rows.filter((_, i) => i % width === names.indexOf(id) + 1);
  }
  const taught = (gains: [number, number]): Project => ({ ...learner, blocks: learner.blocks.map((b) => (b.id === 't' && b.type === 'summer' ? { ...b, gains } : b)) });
  const most = (v: Float64Array) => v.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
  test('the ideal blocks solve the equations of the rule', () => {
    const { teacher, volts, hertz, rate } = LEARNER, volt = record(learner, 'ideal', 0.1), h = 5e-6;
    const slope = (t: number, w: number[]) => { const x = hertz.map((f) => volts * Math.sin(2 * Math.PI * f * t)), error = x[0] * (teacher[0] - w[0] / 10) + x[1] * (teacher[1] - w[1] / 10); return x.map((v) => (rate * error * v) / 10); };
    const along = (w: number[], k: number[], d: number) => w.map((v, i) => v + d * k[i]);
    let w = [0, 0], worst = 0;
    for (let n = 0; n < 0.1 / h; ++n) {
      const t = n * h, a = slope(t, w), b = slope(t + h / 2, along(w, a, h / 2)), c = slope(t + h / 2, along(w, b, h / 2)), d = slope(t + h, along(w, c, h));
      w = w.map((v, i) => v + (h / 6) * (a[i] + 2 * b[i] + 2 * c[i] + d[i]));
      if ((n + 1) % 10 === 0) w.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - volt(`w${i + 1}`)[(n + 1) / 10 - 1])); });
    }
    expect(worst).toBeLessThan(5e-3);
  });
  test.each([[0.6, 0.3], [0.2, 0.7], [0.5, 0.5]] as [number, number][])('learns a teacher of %d and %d, and the error goes', (a, b) => {
    for (const [level, close] of [['ideal', 0.01], ['component', 0.1]] as const) {
      const v = record(taught([a, b]), level, 0.4);
      expect(Math.abs(v('w1').at(-1)! - 10 * a), level).toBeLessThan(close);
      expect(Math.abs(v('w2').at(-1)! - 10 * b), level).toBeLessThan(close);
      expect(most(v('e').slice(0, 1000))).toBeGreaterThan(2);
      expect(most(v('e').slice(-1000)), level).toBeLessThan(0.01);
      for (const id of names) expect(most(v(id)), id).toBeLessThan(8.5);
    }
  });
  test('learns with parts anywhere in their tolerances, because its weights make up for them', () => {
    for (let partSet = 1; partSet <= 8; ++partSet) {
      const v = record({ ...learner, partSet }, 'component', 0.25);
      expect(most(v('e').slice(-1000)), `set ${partSet}`).toBeLessThan(0.1);
    }
  });
});

test.each(Object.entries(NETWORKS))('%s agrees with ngspice', async (name, project) => {
  const drawn = project.schematic, circuit = { ...(drawn ? circuitOf(project) : toCircuit(project, 'component')), step: 5e-6 }, probes = drawn ? project.probes : project.probes.map(nodeOf), seconds = name === XOR_NAME ? 0.002 : 0.12;
  const sim = engine.simulate(circuit), { netlist, names } = toNgspice(sim, { stop: seconds * 1.01, step: 20e-6 }), spice = new Ngspice();
  await spice.start();
  spice.setNetList(netlist);
  const result = await spice.runSim(), column = (n: string) => result.data[result.variableNames.findIndex((v) => v.toLowerCase() === n)].values as number[];
  const time = column('time'), wanted = probes.map((p) => column(`v(${names.get(p)})`)), rows = sim.run({ samples: Math.round(seconds / 100e-6), stride: 20, probes }), width = probes.length + 1;
  let k = 0, worst = 0;
  for (let i = 0; i < rows.length; i += width) {
    while (time[k + 1] < rows[i]) ++k;
    const part = (rows[i] - time[k]) / (time[k + 1] - time[k]);
    wanted.forEach((w, p) => { worst = Math.max(worst, Math.abs(rows[i + 1 + p] - (w[k] + part * (w[k + 1] - w[k])))); });
  }
  sim.dispose();
  expect(worst).toBeLessThan(5e-3);
}, 60_000);

test('the boards take the chips that the README names', () => {
  const chips = (p: Project) => makeCircuitBoard(p).parts.filter((q) => q.part.mpn === 'MCP6002T-I/SN').length;
  expect([chips(xor), chips(memory)]).toEqual([2, 5]);
});
