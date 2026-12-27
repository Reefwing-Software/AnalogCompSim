import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { openFalstad, parseFalstad } from '../src/falstad';
import { type Project, parseProject, serialise } from '../src/project';
import { REFLEXES } from '../src/reflexes';
import { SchematicRunner } from '../src/runner';
import { type Part, ends, netsOf, schematicCircuit } from '../src/schematic';
import { noTable, truthCsv, truthTable } from '../src/truth';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const change = (p: Project, id: string, values: object): Project => ({ ...p, schematic: { parts: p.schematic!.parts.map((q) => (q.id === id ? { ...q, ...values } as Part : q)) } });

/** Every row of a circuit's truth table as two objects of names and levels. */
const table = (name: string) => {
  const t = truthTable(engine, REFLEXES[name].schematic!);
  return t.rows.map((r) => ({ in: Object.fromEntries(t.inputs.map((n, i) => [n, r.inputs[i]])), out: Object.fromEntries(t.outputs.map((n, i) => [n, r.outputs[i]])) }));
};
const bit = (v: unknown) => (v ? 1 : 0);

describe('Falstad files', () => {
  test.each(Object.entries(REFLEXES))('%s opens, runs, and survives saving', (_, project) => {
    const nets = netsOf(project.schematic!);
    for (const n of project.probes) expect(nets.names).toContain(n);
    expect(parseProject(serialise(project))).toEqual(project);
    const run = new SchematicRunner(engine, project);
    expect(run.error).toBeNull();
    run.advance(5e-3);
    expect(run.error).toBeNull();
    expect(run.time).toBeCloseTo(5e-3, 4);
  });
  test('every end of a part in the six circuits meets another part', () => {
    // Only the control pin of the one-shot's timer and unused test points could be loose, and there are none.
    for (const [name, p] of Object.entries(REFLEXES)) {
      const count = new Map<string, number>();
      for (const q of p.schematic!.parts) for (const e of ends(q)) count.set(`${e}`, (count.get(`${e}`) ?? 0) + 1);
      for (const q of p.schematic!.parts) for (const e of ends(q)) expect(count.get(`${e}`), `${name}: ${q.id} at ${e}`).toBeGreaterThan(1);
    }
  });
  test('says which parts it does not have', () => {
    expect(() => parseFalstad('$ 1 5e-6 10 50 5 43\nl 0 0 0 64 0 1 0\nx 0 0 1 1 4 24 hi\n')).toThrow(/inductor, text/);
    expect(() => parseFalstad('$ 1 5e-6 10 50 5 43\nr 0 0 zz 64 0 100\n')).toThrow(/Line 2/);
    expect(() => parseFalstad('$ 1 5e-6 10 50 5 43\n')).toThrow(/no parts/);
  });
  test('shows what the file’s scopes showed', () => {
    const { probes } = parseFalstad('$ 1 5e-6 10 50 5 43\nR 0 0 0 -32 0 0 40 5 0 0 0.5\nr 0 0 0 64 0 1000\nr 0 64 0 128 0 1000\ng 0 128 0 144 0 0\no 2 64 0 4099 5 0.1 0 1\n');
    expect(probes).toEqual(['0,64']);
  });
  test('a damaged part in a saved project is refused', () => {
    const data = JSON.parse(serialise(REFLEXES['PWM generator']));
    data.schematic.parts.find((q: Part) => q.type === 'resistor').ohms = -1;
    expect(() => parseProject(JSON.stringify(data))).toThrow(/R1 has no valid ohms/);
  });
});

describe('logic of the reflex circuits, every row against the behaviour the article describes', () => {
  test('classification: D3 and D2 choose the reflex, D1 the side', () => {
    const rows = table('Reflex classification');
    expect(rows).toHaveLength(16);
    for (const { in: i, out } of rows)
      expect(out, JSON.stringify(i)).toEqual({ ID_RIGHT: i.D1, ID_LEFT: bit(!i.D1), APPROACH: bit(!i.D3 && i.D2), AVOID: bit(i.D3 && !i.D2), FREEZE: bit(i.D3 && i.D2) });
  });
  test('bus: a request needs the enable pulse, a class and a side', () => {
    const rows = table('Reflex bus');
    expect(rows).toHaveLength(64);
    for (const { in: i, out } of rows)
      expect(out, JSON.stringify(i)).toEqual({
        FREEZE_REQ: bit(i.ENABLE && i.FREEZE), AVOID_L_REQ: bit(i.ENABLE && i.AVOID && i.ID_LEFT), AVOID_R_REQ: bit(i.ENABLE && i.AVOID && i.ID_RIGHT),
        APP_L_REQ: bit(i.ENABLE && i.APPROACH && i.ID_LEFT), APP_R_REQ: bit(i.ENABLE && i.APPROACH && i.ID_RIGHT),
      });
  });

  // From here on 1 drives a side forwards and 0 backwards. Turning away from the left means left forwards, right backwards.
  const avoid = (l: unknown, r: unknown) => (l && r ? [0, 0] : l ? [1, 0] : r ? [0, 1] : null);
  test('arbitration: turns away from what it avoids and towards what it approaches', () => {
    const rows = table('Motor arbitration');
    expect(rows).toHaveLength(32);
    for (const { in: i, out } of rows) {
      const [left, right] = avoid(i.AVOID_L_REQ, i.AVOID_R_REQ) ?? [0, 0];
      expect(out, JSON.stringify(i)).toEqual({
        DIR_L_avoid: left, DIR_R_avoid: right, DIR_L_app: i.APP_R_REQ, DIR_R_app: i.APP_L_REQ,
        AVOID_ANY: bit(i.AVOID_L_REQ || i.AVOID_R_REQ), APP_ANY: bit(i.APP_L_REQ || i.APP_R_REQ),
        MOVE_ANY: bit(i.AVOID_L_REQ || i.AVOID_R_REQ || i.APP_L_REQ || i.APP_R_REQ),
      });
    }
  });
  test('driver: freeze stops the motor, and avoiding outranks approaching', () => {
    const rows = table('H-bridge driver');
    expect(rows).toHaveLength(128);
    for (const { in: i, out } of rows) {
      expect(out.ENABLE, JSON.stringify(i)).toBe(bit(i.PWM && i.MOVE_ANY && !i.FREEZE_REQ));
      expect(out.DIR_L, JSON.stringify(i)).toBe(bit(i.DIR_L_avoid || (!i.AVOID_ANY && i.APP_ANY && i.DIR_L_app)));
    }
  });
  test('arbitration and driver together steer the left side correctly for every request', () => {
    const first = table('Motor arbitration'), second = table('H-bridge driver');
    for (const a of first) {
      const { AVOID_L_REQ: al, AVOID_R_REQ: ar, APP_L_REQ: pl, APP_R_REQ: pr, FREEZE_REQ: freeze } = a.in;
      const row = second.find(({ in: i }) => i.PWM === 1 && i.FREEZE_REQ === freeze && i.MOVE_ANY === a.out.MOVE_ANY && i.AVOID_ANY === a.out.AVOID_ANY
        && i.APP_ANY === a.out.APP_ANY && i.DIR_L_avoid === a.out.DIR_L_avoid && i.DIR_L_app === a.out.DIR_L_app)!;
      expect(row.out.ENABLE).toBe(bit(!freeze && (al || ar || pl || pr)));
      const wanted = avoid(al, ar)?.[0] ?? (pr ? 1 : 0); // approaching the left drives the left side backwards
      if (row.out.ENABLE) expect(row.out.DIR_L, JSON.stringify(a.in)).toBe(wanted);
    }
  });
  test('circuits that depend on time have no table', () => {
    expect(noTable(REFLEXES['Reflex monostable'].schematic!)).toMatch(/no logic gates/);
    expect(noTable(openFalstad('$ 1 5e-6 10 50 5 43\nL 0 0 -32 0 0 0 false 5 0\nI 0 0 96 0 0 0.5 5\nc 96 0 96 64 0 1e-7 0 0\ng 96 64 96 80 0 0\n', 'x').schematic!)).toMatch(/depend on time, because of C1/);
    expect(truthCsv(truthTable(engine, REFLEXES['Reflex bus'].schematic!)).split('\n')[0]).toBe('ENABLE,ID_RIGHT,ID_LEFT,APPROACH,AVOID,FREEZE,FREEZE_REQ,AVOID_L_REQ,AVOID_R_REQ,APP_L_REQ,APP_R_REQ');
  });
});

describe('timing of the reflex circuits', () => {
  const project = REFLEXES['Reflex monostable'], nets = netsOf(project.schematic!);
  const output = nets.at([512, 176])!, timing = nets.at([352, 240])!, button = 'S1';
  /** Lengths of the output pulses in a run. */
  const pulses = (run: SchematicRunner) => {
    const column = run.column(output), lengths: number[] = [];
    let start: number | null = null;
    for (const r of run.rows) {
      const high = r.component[column] > 2.5;
      if (high && start === null) start = r.t;
      if (!high && start !== null) { lengths.push(r.t - start); start = null; }
    }
    return lengths;
  };
  const press = (run: SchematicRunner, seconds: number) => { run.update(change(run.project, button, { closed: true })); run.advance(seconds); run.update(change(run.project, button, { closed: false })); };

  test('the one-shot gives an 11 ms pulse, whatever the press', () => {
    const run = new SchematicRunner(engine, project);
    run.advance(30e-3);
    const settled = run.rows.length;
    press(run, 2e-3);
    run.advance(25e-3);
    run.rows.splice(0, settled);
    const [length, ...more] = pulses(run);
    expect(more).toEqual([]);
    expect(Math.abs(length - 1e-2 * Math.log(3))).toBeLessThan(0.15e-3); // 1 kΩ and 10 µF
  });
  test('a second press during the pulse does not extend it, and a held button does', () => {
    const run = new SchematicRunner(engine, project);
    run.advance(30e-3);
    let settled = run.rows.length;
    press(run, 1e-3);
    run.advance(5e-3);
    press(run, 1e-3);
    run.advance(20e-3);
    run.rows.splice(0, settled);
    expect(pulses(run)).toHaveLength(1);
    expect(pulses(run)[0]).toBeLessThan(11.2e-3);
    settled = run.rows.length;
    press(run, 25e-3);
    run.advance(20e-3);
    run.rows.splice(0, settled);
    expect(pulses(run)[0]).toBeGreaterThan(24.9e-3);
  });
  test('the generator’s duty cycle follows the potentiometer and its frequency hardly changes', () => {
    const measured = [0.1, 0.5, 0.9].map((position) => {
      const p = REFLEXES['PWM generator'], run = new SchematicRunner(engine, change(p, 'RV1', { position }));
      run.advance(120e-3);
      const column = run.column('PWM'), rows = run.rows.filter((r) => r.t > 30e-3), on = rows.map((r) => r.component[column] > 0.4 ? 1 : 0);
      const rises = on.flatMap((v, i) => (i && v && !on[i - 1] ? [i] : []));
      const span = rises.at(-1)! - rises[0];
      return { duty: on.slice(rises[0], rises.at(-1)).reduce<number>((a, b) => a + b, 0) / span, hertz: (rises.length - 1) / (span * 50e-6) };
    });
    const duty = measured.map((m) => m.duty);
    expect(Math.sign(duty[1] - duty[0])).toBe(Math.sign(duty[2] - duty[1]));
    expect(Math.abs(duty[1] - 0.5)).toBeLessThan(0.1);
    for (const m of measured) expect(Math.abs(m.hertz / measured[1].hertz - 1)).toBeLessThan(0.1);
  });
  test('a changed value carries on from where the circuit was', () => {
    const run = new SchematicRunner(engine, project);
    run.advance(30e-3);
    press(run, 1e-3);
    run.advance(3e-3);
    const before = run.rows.at(-1)!.component[run.column(timing)];
    run.update(change(project, 'R2', { ohms: 2000 }));
    expect(run.error).toBeNull();
    expect(run.rows.at(-1)!.component[run.column(timing)]).toBeCloseTo(before, 3);
    expect(run.rows.at(-1)!.component[run.column(output)]).toBeGreaterThan(4.9);
  });
});

test('currents in wires obey Kirchhoff’s law and match the parts they feed', () => {
  // 5 V across 1 kΩ and 2 kΩ side by side: 7.5 mA leaves the supply and splits into 5 and 2.5.
  const p = openFalstad('$ 1 5e-6 10 50 5 43\nR 0 0 -32 0 0 0 40 5 0 0 0.5\nw 0 0 64 0 0\nw 64 0 128 0 0\nr 64 0 64 64 0 1000\nr 128 0 128 64 0 2000\ng 64 64 64 80 0 0\nw 128 64 64 64 0\n', 'x');
  const run = new SchematicRunner(engine, p), flow = run.wires();
  expect(flow.get('W1')).toBeCloseTo(7.5e-3, 6);
  expect(flow.get('W2')).toBeCloseTo(2.5e-3, 6);
  expect(flow.get('W3')).toBeCloseTo(2.5e-3, 6);
  expect(schematicCircuit(p.schematic!).circuit.elements).toHaveLength(3);
});
