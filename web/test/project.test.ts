import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { partTotals, toCircuit } from '../src/circuit';
import { branchPoint, wirePath } from '../src/geometry';
import { BLOCK_TYPES, EXAMPLES, type Integrator, type Project, emptyProject, newBlock, parseProject, serialise } from '../src/project';
import { Runner } from '../src/runner';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const oscillator = EXAMPLES['Damped oscillator'];
const change = (p: Project, id: string, values: object): Project => ({ ...p, blocks: p.blocks.map((b) => (b.id === id ? { ...b, ...values } : b)) });

describe('project files', () => {
  test('every example and block type survives saving and opening', () => {
    const all = { ...emptyProject(), blocks: BLOCK_TYPES.map((t, i) => newBlock(t, `b${i}`, t, 0, 0)) };
    for (const p of [...Object.values(EXAMPLES), all]) expect(parseProject(serialise(p))).toEqual(p);
  });

  const edited = (edit: (data: any) => void) => () => {
    const data = JSON.parse(serialise(oscillator));
    edit(data);
    return parseProject(JSON.stringify(data));
  };
  test.each([
    ['not JSON', () => parseProject('hello'), /not a project file/],
    ['another format', () => parseProject('{}'), /not an AnalogCompSim/],
    ['a later version', edited((d) => { d.version = 2; }), /different version/],
    ['a value out of range', edited((d) => { d.blocks[1].gain = 1e9; }), /Velocity gain must be from 10 to 20000/],
    ['a missing value', edited((d) => { delete d.blocks[4].value; }), /Damping value/],
    ['a repeated id', edited((d) => { d.blocks[1].id = 's'; }), /share the id/],
    ['a wire to nowhere', edited((d) => { d.wires[0].to = 'zz'; }), /does not exist/],
    ['two wires on one input', edited((d) => { d.wires[5].port = 0; }), /two wires/],
    ['an input that is not there', edited((d) => { d.wires[0].port = 1; }), /does not have/],
  ])('refuses %s', (_, open, message) => { expect(open).toThrow(message); });
});

describe('runner', () => {
  test('both levels follow the exact damped oscillator', () => {
    const run = new Runner(engine, oscillator);
    run.advance(20e-3 + 1e-9);
    const w = 1000, z = 0.06, wd = w * Math.sqrt(1 - z * z), column = run.column('x');
    expect(run.rows.length).toBe(401);
    for (const r of run.rows) {
      const exact = 8 * Math.exp(-z * w * r.t) * (Math.cos(wd * r.t) + ((z * w) / wd) * Math.sin(wd * r.t));
      expect(Math.abs(r.ideal[column] - exact)).toBeLessThan(1e-3);
      expect(Math.abs(r.component[column] - exact)).toBeLessThan(0.05);
    }
  });

  test('an edit during a run keeps the time, the voltages and the traces', () => {
    const run = new Runner(engine, oscillator);
    run.advance(5e-3 + 1e-9);
    const time = run.time, before = run.output('x', 'component'), rows = run.rows.length;
    run.update(change(oscillator, 'd', { value: 0.5 }));
    expect(run.time).toBe(time);
    expect(run.rows.length).toBe(rows);
    expect(Math.abs(run.output('x', 'component') - before)).toBeLessThan(2e-3); // the op amps settle again
    run.update({ ...run.project, blocks: run.project.blocks.filter((b) => b.id !== 'd'), wires: run.project.wires.filter((w) => w.from !== 'd' && w.to !== 'd') });
    expect(run.rows[10].ideal[run.column('x')]).toBeCloseTo(8 * Math.cos(0.5), 0);
    run.advance(1e-3);
    expect(run.time).toBeGreaterThan(time);
  });

  test('moving a block does not disturb the run', () => {
    const run = new Runner(engine, oscillator);
    const moved = change(oscillator, 'x', { x: 700 });
    run.advance(1e-3);
    const value = run.output('x', 'ideal');
    run.update(moved);
    expect(run.output('x', 'ideal')).toBeCloseTo(value, 9);
  });

  test('a new start value applies at the next restart', () => {
    const run = new Runner(engine, oscillator);
    run.update(change(oscillator, 'x', { initial: -3 }));
    expect(run.output('x', 'ideal')).toBeCloseTo(8, 3);
    run.restart();
    expect(run.output('x', 'ideal')).toBeCloseTo(-3, 3);
  });

  test('a loop with no unique answer is reported, and the run recovers', () => {
    const loop: Project = {
      ...emptyProject(),
      blocks: [newBlock('inverter', 'a', 'A', 0, 0), newBlock('inverter', 'b', 'B', 0, 0)],
      wires: [{ from: 'a', to: 'b', port: 0 }, { from: 'b', to: 'a', port: 0 }],
    };
    const run = new Runner(engine, loop);
    expect(run.error).toMatch(/no unique solution/);
    run.advance(1e-3);
    run.update(oscillator);
    expect(run.error).toBeNull();
    run.advance(1e-3 + 1e-9);
    expect(run.output('x', 'ideal')).toBeGreaterThan(0);
  });

  test('an empty project runs', () => {
    const run = new Runner(engine, emptyProject());
    run.advance(1);
    expect(run.error).toBeNull();
  });
});

describe('parts', () => {
  test('a part set is repeatable and stays within tolerance', () => {
    const parts = (partSet: number) => toCircuit({ ...oscillator, partSet }, 'component').elements;
    expect(parts(3)).toEqual(parts(3));
    expect(parts(3)).not.toEqual(parts(4));
    parts(0).forEach((e, i) => {
      const f = parts(3)[i];
      if (e.type === 'resistor' && f.type === 'resistor') expect(Math.abs(f.ohms / e.ohms - 1)).toBeLessThanOrEqual(0.01);
      if (e.type === 'capacitor' && f.type === 'capacitor') expect(Math.abs(f.farads / e.farads - 1)).toBeLessThanOrEqual(0.05);
    });
  });
  test('totals match the circuit that is simulated', () => {
    const elements = toCircuit(oscillator, 'component').elements, count = (t: string) => elements.filter((e) => e.type === t).length;
    const totals = Object.fromEntries(partTotals(oscillator));
    expect(totals['Op amp sections']).toBe(count('opamp'));
    expect(totals.Capacitors).toBe(count('capacitor'));
    expect(totals.Resistors + 2 * totals.Potentiometers).toBe(count('resistor')); // a potentiometer is two resistors
  });
  test('integrator parts give the requested gain', () => {
    const x = oscillator.blocks.find((b) => b.id === 'x') as Integrator;
    expect(x.gain * x.farads * 10e3).toBeCloseTo(1);
  });
});

describe('wires', () => {
  test('two wires from one output part at the corner of the one that turns first', () => {
    const path = (to: string) => wirePath(oscillator, oscillator.wires.find((w) => w.from === 'v' && w.to === to)!);
    expect(branchPoint(path('x'), path('n'))).toEqual(path('n')[1]);
    expect(path('x')).toHaveLength(2);
    // Two that share their first corner part further on.
    const p = (...xy: number[][]) => xy.map(([x, y]) => ({ x, y }));
    expect(branchPoint(p([0, 0], [50, 0], [50, 90], [80, 90]), p([0, 0], [50, 0], [50, 40], [80, 40]))).toEqual({ x: 50, y: 40 });
    expect(branchPoint(p([0, 0], [50, 0], [50, 90]), p([0, 0], [50, 0], [50, -90]))).toEqual({ x: 50, y: 0 });
  });
});
