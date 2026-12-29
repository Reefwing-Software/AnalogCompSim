import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { toNgspice } from '../../engine/js/ngspice.mjs';
import { boardProblem, makeCircuitBoard } from '../src/circuitBoard';
import { BOUNCING, CAR, CLASSICS, DIALS, EQUATION, FALL, FALLING, GROUND, GROUNDWATER, SUSPENSION, THREE_DIALS } from '../src/classics';
import { SPEEDS, WINDOWS } from '../src/editor';
import { circuitToEasyEda } from '../src/easyedaCircuit';
import { SUPPLIED, VIEWS } from '../src/examples';
import { type Project, parseProject, serialise } from '../src/project';
import { type Row, SchematicRunner, makeRun } from '../src/runner';
import { type Part, blocksOf, ends, netsOf, schematicCircuit } from '../src/schematic';
import { readNetlist } from './netlist';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const LEVELS = ['ideal', 'component'] as const;
const changed = (p: Project, change: (q: Part) => Part): Project => ({ ...p, schematic: { ...p.schematic!, parts: p.schematic!.parts.map(change) } });
/** Runs a project and returns its rows with a way to read one of its signals. */
function record(p: Project, seconds: number) {
  const run = makeRun(engine, p);
  run.advance(seconds);
  expect(run.error).toBeNull();
  const { rows } = run, read = (probe: number) => { const k = run.column(p.probes[probe]); return (r: Row, level: typeof LEVELS[number] = 'component') => r[level][k]; };
  run.dispose();
  return { rows, read };
}

describe.each(Object.entries(CLASSICS))('%s', (name, project) => {
  test('it survives saving, and opens with a speed and a window that the lists have', () => {
    expect(project.name).toBe(name);
    expect(parseProject(serialise(project))).toEqual(project);
    const view = VIEWS.get(project)!;
    expect(SPEEDS).toContain(view.speed);
    expect(WINDOWS).toContain(view.window);
  });
  if (project.schematic) test('every end is joined, and the exported board connects what it should', () => {
    const { parts } = project.schematic!, nets = netsOf({ parts }), all = parts.flatMap(ends).map(String), last = parts.find((p) => p.type === 'block' && p.block.name === 'By analogy');
    // The only output that goes nowhere is the one that is there to be looked at.
    for (const p of parts) for (const e of ends(p)) if (!(p === last && e === p.to)) expect(all.filter((q) => q === String(e)).length, `${p.id} at ${e}`).toBeGreaterThan(1);
    for (const n of project.probes) expect(nets.names).toContain(n);
    expect(boardProblem(project)).toBeNull();
    const board = makeCircuitBoard(project), read = readNetlist(circuitToEasyEda(board)), sets = (list: Iterable<[string, Record<string, string>]>) => {
      const by = new Map<string, string[]>();
      for (const [ref, pins] of list) for (const [pin, net] of Object.entries(pins)) by.set(net, [...(by.get(net) ?? []), `${ref}.${pin}`]);
      return [...by.values()].map((n) => n.sort().join(' ')).sort();
    };
    expect(sets([...read.parts].map(([ref, q]) => [ref, q.pins]))).toEqual(sets(board.parts.map((q) => [q.ref, q.pins])));
    expect(board.notes.join(' ')).not.toMatch(/not in the parts list/);
  });
});

test('the falling object follows the equation', () => {
  const { rows, read } = record(CLASSICS[FALLING], 0.025), speed = read(0), height = read(1);
  for (const r of rows) {
    const t = r.t * FALL.faster; // seconds of the fall
    expect(speed(r, 'ideal')).toBeCloseTo((FALL.gravity * t) / 2, 4);
    expect(height(r, 'ideal')).toBeCloseTo(FALL.height - (FALL.gravity * t * t) / 2, 4);
    expect(Math.abs(height(r) - height(r, 'ideal'))).toBeLessThan(0.05);
  }
});

test('the ball falls as the object does, bounces lower every time and comes to rest', () => {
  const { rows, read } = record(CLASSICS[BOUNCING], 0.5), height = read(0);
  for (const level of LEVELS) {
    const y = rows.map((r) => height(r, level));
    for (const [i, r] of rows.entries()) if (y[i] > 0.5 && r.t < 0.025) expect(Math.abs(y[i] - (FALL.height - (FALL.gravity * (r.t * FALL.faster) ** 2) / 2))).toBeLessThan(0.05);
    const tops = y.filter((v, i) => i > 0 && i < y.length - 1 && v > 1 && v > y[i - 1] && v >= y[i + 1]);
    expect(tops.length).toBeGreaterThanOrEqual(4);
    tops.reduce((before, top) => { expect(top).toBeLessThan(0.85 * before); expect(top).toBeGreaterThan(0.5 * before); return top; }, FALL.height);
    // It rests where the diode carries what holds it up.
    const rest = y.slice(-200);
    expect(Math.max(...rest) - Math.min(...rest)).toBeLessThan(0.15);
    expect(rest.at(-1)).toBeGreaterThan(-0.7);
    expect(rest.at(-1)).toBeLessThan(-0.35);
  }
});

test('one quick press of Reset drops the ball again', () => {
  const run = makeRun(engine, CLASSICS[BOUNCING]);
  run.advance(0.1);
  run.hold(true);
  run.hold(false);
  const from = run.time;
  run.advance(0.02);
  for (const level of LEVELS) {
    const y = run.output('B4', level), fallen = (FALL.gravity * ((run.time - from) * FALL.faster) ** 2) / 2;
    expect(Math.abs(y - (FALL.height - fallen)), level).toBeLessThan(0.05);
  }
  run.dispose();
});

const integrators = (p: Project) => [...p.blocks, ...blocksOf(p.schematic)].filter((b) => b.type === 'integrator').map((b) => b.id);
test.each(Object.entries(SUPPLIED).filter(([, p]) => integrators(p).length))('%s: one quick press of Reset returns every integrator to its start', (_, project) => {
  const run = makeRun(engine, project), read = () => LEVELS.flatMap((level) => integrators(project).map((id) => run.output(id, level))), start = read();
  run.advance(0.05);
  run.hold(true);
  run.hold(false);
  read().forEach((v, i) => expect(Math.abs(v - start[i])).toBeLessThan(0.1));
  run.dispose();
});

describe('the car', () => {
  const project = CLASSICS[SUSPENSION];
  test('the parts of the analogy stand for the numbers of the equation', () => {
    const henries = CAR.r1 * CAR.r2 * CAR.c1, rate = 1 / Math.sqrt(henries * CAR.mass), siemens = 1 / CAR.damper + 1 / CAR.force + (CAR.r2 * CAR.mass) / henries + 1 / CAR.r1;
    expect(rate / EQUATION.rate).toBeCloseTo(1, 2);
    expect(siemens / (CAR.mass * rate) / EQUATION.damping).toBeCloseTo(1, 1);
    expect((CAR.readout / (CAR.force * CAR.mass * rate)) / EQUATION.force).toBeCloseTo(1, 1);
  });
  test('the equation and the analogy move alike', () => {
    const { rows, read } = record(project, 0.25), equation = read(0), analogy = read(1), later = rows.filter((r) => r.t > 1e-3);
    const most = Math.max(...later.map((r) => Math.abs(equation(r))));
    expect(most).toBeGreaterThan(3);
    for (const r of later) expect(Math.abs(equation(r) - analogy(r)), `at ${r.t}`).toBeLessThan(0.05 * most);
  });
  test('the gyrator agrees with ngspice', async () => {
    const drawn = project.schematic!.parts, from = drawn.find((q) => q.type === 'resistor' && q.ohms === CAR.force)!.from, mass = drawn.find((q) => q.type === 'capacitor' && q.farads === CAR.mass)!.from;
    // The force comes from a supply here, in place of the block.
    const parts: Part[] = [...drawn.filter((q) => q.type !== 'block'), { id: 'F', type: 'rail', shape: 'sine', volts: 2.5, amplitude: 2.5, hertz: 60, duty: 0.5, from, to: [from[0] - 32, from[1]] }];
    const net = netsOf({ parts }).at(mass)!, { circuit } = schematicCircuit({ parts, step: 5e-6 }), sim = engine.simulate(circuit), seconds = 0.06;
    const { netlist, names } = toNgspice(sim, { stop: seconds * 1.01, step: 2e-6 }), spice = new Ngspice();
    await spice.start();
    spice.setNetList(netlist);
    const result = await spice.runSim(), column = (name: string) => result.data[result.variableNames.findIndex((v) => v.toLowerCase() === name.toLowerCase())].values as number[];
    const time = column('time'), wanted = column(`v(${names.get(net)})`), rows = sim.run({ samples: 600, stride: 20, probes: [net] });
    sim.dispose();
    let k = 0, most = 0;
    for (let i = 0; i < rows.length; i += 2) {
      while (time[k + 1] < rows[i]) ++k;
      const near = wanted[k] + ((rows[i] - time[k]) / (time[k + 1] - time[k])) * (wanted[k + 1] - wanted[k]);
      // Both start their op amps in their own way, which is over in a few microseconds.
      if (rows[i] > 1e-3) expect(Math.abs(rows[i + 1] - near), `at ${rows[i]}`).toBeLessThan(2e-3);
      most = Math.max(most, Math.abs(rows[i + 1] - 2.5));
    }
    expect(most).toBeGreaterThan(0.5);
  });
  test('the integrators solve the equation', () => {
    const { rows, read } = record(project, 0.12), volts = read(0), h = 1e-6, w = EQUATION.rate;
    let u = 0, x = CAR.volts / 2, t = 0;
    for (const r of rows) {
      // Midpoint steps, much shorter than those of the engine.
      for (; t < r.t - h / 2; t += h) {
        const f = (t * CAR.hertz) % 1 < 0.5 ? CAR.volts : 0, rate = (a: number, b: number) => w * (EQUATION.force * f - EQUATION.damping * a - b);
        const a = u + (h / 2) * rate(u, x), b = x + (h / 2) * w * u;
        u += h * rate(a, b); x += h * w * a;
      }
      expect(Math.abs(-volts(r, 'ideal') - u), `at ${r.t}`).toBeLessThan(0.02);
    }
  });
});

describe('the groundwater', () => {
  const { columns, rows, river, well, coarse, fine, last, pump, second, probes } = GROUND;
  /** Levels once they have settled, from the balance of flows at each square. */
  function balance(wells: (readonly [number, number])[]) {
    const v = Array.from({ length: rows }, () => Array<number>(columns).fill(river));
    const across = (c: number) => 1 / (c < last ? coarse.ohms : fine.ohms), down = (c: number) => 1 / (c <= last ? coarse.ohms : fine.ohms);
    for (let pass = 0; pass < 3000; ++pass) for (let r = 0; r < rows; ++r) for (let c = 0; c < columns; ++c) {
      let flow = across(c - 1) * (c ? v[r][c - 1] : river) + across(c) * (c < columns - 1 ? v[r][c + 1] : river), all = across(c - 1) + across(c);
      for (const next of [r - 1, r + 1]) if (v[next]) { flow += down(c) * v[next][c]; all += down(c); }
      if (wells.some(([a, b]) => a === c && b === r)) all += 1 / well;
      v[r][c] = flow / all;
    }
    return ([c, r]: readonly [number, number]) => v[r][c];
  }
  const settled = (both: boolean) => {
    const project = changed(CLASSICS[GROUNDWATER], (q) => (q.type === 'rail' && q.shape === 'square' ? { ...q, shape: 'constant', volts: river } : q.type === 'switch' ? { ...q, closed: both } : q));
    const run = new SchematicRunner(engine, project);
    run.advance(0.6);
    const levels = Object.fromEntries(['WELL', 'WELL_2', 'COARSE', 'FINE'].map((n) => [n, run.level(n)]));
    run.dispose();
    return levels;
  };
  test.each([false, true])('the levels balance the flows, with the second pump %s', (both) => {
    const levels = settled(both), wanted = balance(both ? [pump, second] : [pump]);
    for (const [name, place] of Object.entries({ WELL: pump, WELL_2: second, ...probes })) expect(Math.abs(levels[name] - wanted(place)), name).toBeLessThan(0.01);
  });
  test('the level falls most at the well, and the second pump is felt more in the fine soil', () => {
    const one = settled(false), two = settled(true);
    expect(one.WELL).toBeLessThan(one.COARSE);
    expect(one.WELL).toBeLessThan(one.FINE);
    expect(one.FINE - two.FINE).toBeGreaterThan(3 * (one.COARSE - two.COARSE));
  });
});

describe('the three dials', () => {
  const set = (a: number, b: number, answer: number) => {
    const run = new SchematicRunner(engine, changed(CLASSICS[THREE_DIALS], (q) => (q.type === 'pot' ? { ...q, position: { A: a, B: b }[q.name] ?? answer } : q)));
    run.advance(2e-3);
    const lamp = (colour: string) => run.current(run.project.schematic!.parts.find((q) => q.type === 'led' && q.colour === colour)!.id) > 1e-3;
    const now = { product: run.level('PRODUCT') / 5, high: lamp('red'), low: lamp('yellow') };
    run.dispose();
    return now;
  };
  test('the second dial loads the first, which makes the product up to 1.2% too small', () => {
    for (const [a, b] of [[0.8, 0.5], [0.5, 0.9], [0.2, 0.3]]) {
      const wanted = (a * b) / (1 + (a * (1 - a) * DIALS.a) / DIALS.b), { product } = set(a, b, 0.5);
      expect(product).toBeCloseTo(wanted, 3);
      expect(product / (a * b)).toBeGreaterThan(0.987);
    }
  });
  test('the lamps change over where the answer is the product', () => {
    for (const [a, b] of [[0.8, 0.5], [0.5, 0.9]]) {
      const { product } = set(a, b, 0.5);
      expect(set(a, b, product + 0.005)).toMatchObject({ high: true, low: false });
      expect(set(a, b, product - 0.005)).toMatchObject({ high: false, low: true });
    }
  });
});
