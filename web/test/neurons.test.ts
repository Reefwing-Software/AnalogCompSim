import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { describe, expect, test } from 'vitest';
import { type Circuit, type PrimitiveElement, loadEngine } from '../../engine/js/engine.mjs';
import { toNgspice } from '../../engine/js/ngspice.mjs';
import { makeCircuitBoard } from '../src/circuitBoard';
import { VIEWS } from '../src/examples';
import { FATIGUE, HOLD, NEURAL, NEURON, RHYTHM, THRESHOLD } from '../src/neurons';
import { type Project, parseProject, serialise } from '../src/project';
import { SchematicRunner } from '../src/runner';
import { type Part, ends, netsOf, opAmpModel, schematicCircuit } from '../src/schematic';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const circuitOf = (p: Project) => schematicCircuit(p.schematic!).circuit;
const withPot = (p: Project, name: string, position: number): Project => ({ ...p, schematic: { ...p.schematic!, parts: p.schematic!.parts.map((q): Part => (q.type === 'pot' && q.name === name ? { ...q, position } : q)) } });

/** Times at which each net rises through the middle of the supply, and falls through it. */
function spikes(circuit: Circuit<PrimitiveElement>, nets: string[], seconds: number, every = 50e-6) {
  const sim = engine.simulate(circuit), width = nets.length + 1;
  const v = sim.run({ samples: Math.round(seconds / every), stride: Math.round(every / circuit.step!), probes: nets });
  sim.dispose();
  return nets.map((_, k) => {
    const up: number[] = [], down: number[] = [];
    for (let i = width; i < v.length; i += width) {
      const a = v[i - width + k + 1], b = v[i + k + 1], t = v[i - width] + (v[i] - v[i - width]) * ((2.5 - a) / (b - a));
      if (a < 2.5 && b >= 2.5) up.push(t); else if (a >= 2.5 && b < 2.5) down.push(t);
    }
    return { up, down };
  });
}

describe.each(Object.entries(NEURAL))('%s', (_, project) => {
  test('every end is joined, and it survives saving', () => {
    const { parts } = project.schematic!, nets = netsOf({ parts }), all = parts.flatMap(ends).map(String);
    for (const p of parts) for (const e of ends(p)) expect(all.filter((q) => q === String(e)).length, `${p.id} at ${e}`).toBeGreaterThan(1);
    for (const n of project.probes) expect(nets.names).toContain(n);
    expect(parseProject(serialise(project))).toEqual(project);
    expect(VIEWS.has(project)).toBe(true);
    const run = new SchematicRunner(engine, project);
    run.advance(5e-3);
    expect(run.error).toBeNull();
    run.dispose();
  });
  test('agrees with ngspice', async () => {
    const stop = project.name === RHYTHM ? 0.3 : 0.05, circuit = { ...circuitOf(project), step: 5e-6 }, probes = project.probes;
    // The rhythm needs a second to begin, so its capacitors start full enough to fire at once.
    for (const e of circuit.elements) if (project.name === RHYTHM && e.type === 'capacitor' && e.farads === FATIGUE.farads) e.initial = e.id === 'C1' ? 3 : 2.6;
    const sim = engine.simulate(circuit), { netlist, names } = toNgspice(sim, { stop, step: 20e-6, options: 'reltol=1e-5 abstol=1e-12 vntol=1e-7' });
    sim.dispose();
    const spice = new Ngspice();
    await spice.start();
    spice.setNetList(netlist);
    const result = await spice.runSim(), column = (name: string) => result.data[result.variableNames.findIndex((v: string) => v.toLowerCase() === name)].values as number[];
    const time = column('time'), want = probes.map((n) => { const v = column(`v(${names.get(n)})`); return time.flatMap((t, i) => (i && v[i - 1] < 2.5 && v[i] >= 2.5 ? [t] : [])); });
    const got = spikes(circuit, probes, stop, 5e-6).map(({ up }) => up);
    expect(got.flat().length).toBeGreaterThan(1);
    expect(got.map((x) => x.length)).toEqual(want.map((x) => x.length));
    got.forEach((list, k) => list.forEach((t, i) => expect(Math.abs(t - want[k][i]), `spike ${i} of ${probes[k]} at ${t}`).toBeLessThan(stop * 2e-3)));
  });
});

describe('the spiking neuron', () => {
  const { up, down, feedback } = THRESHOLD, model = opAmpModel(5), g = 1 / up + 1 / down + 1 / feedback;
  const threshold = (output: number) => (5 / up + output / feedback) / g, upper = threshold(model.maxOut), lower = threshold(model.minOut);
  const run = (position: number, seconds: number) => {
    const project = withPot(NEURAL['Spiking neuron'], 'Stimulus', position);
    return spikes(circuitOf(project), ['SPIKE'], seconds, 5e-6)[0];
  };
  /** The drive after the potentiometer, whose own resistance is in series with the input. */
  const drive = (position: number) => { const source = NEURON.input + 10e3 * position * (1 - position), leak = NEURON.leak!; return { final: (5 * position * leak) / (source + leak), tau: ((source * leak) / (source + leak)) * NEURON.farads }; };

  test('the time between spikes follows the equation of a leaky integrator', () => {
    for (const position of [0.72, 0.8, 0.9, 1]) {
      const { final, tau } = drive(position), { up: starts, down: stops } = run(position, 0.25);
      expect(starts.length).toBeGreaterThan(2);
      const gap = starts.at(-1)! - stops.filter((t) => t < starts.at(-1)!).at(-1)!, want = tau * Math.log((final - lower) / (final - upper));
      expect(Math.abs(gap / want - 1), `at ${position}: ${gap} and ${want}`).toBeLessThan(0.01);
    }
  });
  test('stays silent below the stimulus that reaches the threshold', () => {
    const least = [...Array(1001).keys()].map((k) => k / 1000).find((p) => drive(p).final > upper)!;
    expect(least).toBeCloseTo(0.68, 1);
    expect(run(least - 0.02, 0.3).up).toEqual([]);
    expect(run(least + 0.02, 0.3).up.length).toBeGreaterThan(1);
  });
});

test('winner-take-all: only the strongest stimulus fires, whichever it is', () => {
  const names = ['A', 'B', 'C'], project = NEURAL['Winner-take-all'];
  for (const levels of [[0.8, 0.9, 0.85], [0.95, 0.9, 0.93], [0.75, 0.81, 0.82], [0.9, 0.5, 0.88]]) {
    const set = names.reduce((p, n, i) => withPot(p, `Stimulus ${n}`, levels[i]), project), counts = spikes(circuitOf(set), names.map((n) => `SPIKE_${n}`), 0.6).map(({ up }) => up.length);
    counts.forEach((n, i) => (levels[i] === Math.max(...levels) ? expect(n, `${levels}`).toBeGreaterThan(4) : expect(n, `${levels}: ${counts}`).toBe(0)));
  }
});

describe('the rhythm generator', () => {
  /** Bursts as [neuron, spikes, start], in order. */
  const bursts = (circuit: Circuit<PrimitiveElement>, seconds: number) => {
    const [a, b] = spikes(circuit, ['SPIKE_A', 'SPIKE_B'], seconds, 100e-6), list: [string, number, number][] = [];
    for (const [t, n] of [...a.up.map((t) => [t, 'A'] as const), ...b.up.map((t) => [t, 'B'] as const)].sort((x, y) => x[0] - y[0])) if (list.at(-1)?.[0] === n) ++list.at(-1)![1]; else list.push([n, 1, t]);
    return list;
  };
  const project = NEURAL[RHYTHM];
  test('the neurons take turns, about three bursts every second', () => {
    const list = bursts(circuitOf(project), 5).filter(([, , t]) => t > 1.2 && t < 4.5), long = list.filter(([, n]) => n > 2), starts = long.filter(([n]) => n === 'A').map(([, , t]) => t);
    expect(long.length).toBeGreaterThan(4);
    long.slice(1).forEach(([n], i) => expect(n).not.toBe(long[i][0]));
    expect((starts.at(-1)! - starts[0]) / (starts.length - 1)).toBeGreaterThan(0.5);
    expect((starts.at(-1)! - starts[0]) / (starts.length - 1)).toBeLessThan(0.9);
  });
  test('a step of 25 µs gives the spikes that a step of 5 µs gives', () => {
    const at = (step: number) => { const circuit = { ...circuitOf(project), step }; for (const e of circuit.elements) if (e.type === 'capacitor' && e.farads === FATIGUE.farads) e.initial = 2.6; return spikes(circuit, ['SPIKE_A', 'SPIKE_B'], 1).map(({ up }) => up); };
    const [coarse, fine] = [at(25e-6), at(5e-6)];
    expect(coarse.map((x) => x.length)).toEqual(fine.map((x) => x.length));
    coarse.forEach((x, k) => x.forEach((t, i) => expect(Math.abs(t - fine[k][i])).toBeLessThan(2e-3)));
  });
  test('parts within their tolerances still take turns', () => {
    let seed = 11;
    const off = (by: number) => { seed = (seed * 48271) % 2147483647; return 1 + by * ((2 * seed) / 2147483647 - 1); };
    for (let round = 0; round < 6; ++round) {
      const circuit = circuitOf(project), threshold = [0.65, 1.45, 1.05];
      let q = round;
      circuit.elements = circuit.elements.map((e): PrimitiveElement => (e.type === 'resistor' ? { ...e, ohms: e.ohms * off(0.01) }
        : e.type === 'capacitor' ? { ...e, farads: e.farads * off(e.farads === HOLD.farads ? 0.05 : 0.2) }
          : e.type === 'mosfet' ? { ...e, model: { ...e.model, threshold: threshold[q++ % 3] } }
            : e.type === 'opamp' ? { ...e, model: { ...e.model, offset: 4.5e-3 * (off(1) - 1) } } : e));
      const list = bursts(circuit, 5).filter(([, n, t]) => n > 1 && t > 1);
      expect(new Set(list.map(([n]) => n)).size, `round ${round}: ${list}`).toBe(2);
      expect(list.length, `round ${round}: ${list}`).toBeGreaterThan(3);
    }
  });
});

test('the board has one chip for each neuron and the capacitors that keep time', () => {
  const values = (name: string) => makeCircuitBoard(NEURAL[name]).parts.map((p) => p.part.mpn);
  expect(Object.keys(NEURAL).map((n) => values(n).filter((v) => v === 'MCP6002T-I/SN').length)).toEqual([1, 3, 2]);
  expect(values('Spiking neuron')).toContain('GRM31C5C1H104JA01L');
});
