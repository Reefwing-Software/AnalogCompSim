import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { parseFalstad } from '../src/falstad';
import { type Project, emptyCircuit, parseProject, serialise } from '../src/project';
import { REFLEXES } from '../src/reflexes';
import { SchematicRunner } from '../src/runner';
import { type Part, type PartOf, type PartType, carryNets, endUsed, ends, netsOf } from '../src/schematic';
import { type At, CHOICES, addPart, bodyBox, canTurn, drawWire, movePart, removePart, reshape, swapped, turned } from '../src/wiring';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const partsOf = (name: string) => REFLEXES[name].schematic!.parts;
const wire = (id: string, from: At, to: At): Part => ({ id, type: 'wire', from, to });
const resistor = (id: string, from: At, to: At): Part => ({ id, type: 'resistor', ohms: 1000, from, to });
const lines = (parts: Part[]) => parts.filter((p) => p.type === 'wire').map((p) => [p.from, p.to].sort((a, b) => a[0] - b[0] || a[1] - b[1]).join(' to ')).sort();
const get = <T extends PartType>(parts: Part[], type: T) => parts.find((p): p is PartOf<T> => p.type === type)!;

/** Which ends of parts are joined, whatever wires do it. */
const joints = (parts: Part[]) => {
  const nets = netsOf({ parts }), groups = new Map<string, string[]>();
  for (const p of parts) if (p.type !== 'wire') ends(p).forEach((e, i) => { if (endUsed(p, i)) { const n = nets.at(e)!; groups.set(n, [...(groups.get(n) ?? []), `${p.id}.${i}`]); } });
  return [...groups.values()].map((g) => g.sort().join(' ')).sort();
};
/** Whether an end of the moved part was put on a net that it was not joined to. */
const lands = (before: Part[], id: string, after: Part[]) => {
  const nets = netsOf({ parts: before }), old = ends(before.find((p) => p.id === id)!).map((e) => nets.at(e)), far = (a: At, b: At) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const moved = after.find((p) => p.id === id);
  return !moved || ends(moved).some((e, i) => before.some((q) => q.id !== id && (ends(q).some((o, k) => endUsed(q, k) && `${o}` === `${e}` && nets.at(o) !== old[i])
    || (q.type === 'wire' && nets.at(q.from) !== old[i] && far(q.from, e) + far(q.to, e) <= far(q.from, q.to) + 1e-9))));
};

describe('moving parts', () => {
  test('any part of the reflex circuits keeps its connections when it is moved or turned', () => {
    let count = 0;
    for (const [name, { schematic }] of Object.entries(REFLEXES)) {
      const { parts } = schematic!, whole = joints(parts);
      const check = (p: Part, next: Part[], what: string) => {
        if (lands(parts, p.id, next)) return; // joining what a part is put on is the point
        ++count;
        expect(joints(next), `${name}: ${p.id} ${what}`).toEqual(whole);
        expect(new Set(next.map((q) => q.id)).size).toBe(next.length);
      };
      // The shields are made of the other circuits, so a sample of their parts is enough.
      for (const p of parts.filter((q, i) => !name.includes('shield') || i % 40 === 0 || q.type === 'decoder' || q.type === 'driver')) {
        for (const [dx, dy] of [[8, 0], [0, -8], [24, 8], [-24, 16], [40, 40], [-64, 0], [0, 64]]) check(p, movePart(parts, p.id, dx, dy), `by ${dx},${dy}`);
        if (canTurn(p)) check(p, reshape(parts, p.id, turned(p)), 'turned');
      }
    }
    expect(count).toBeGreaterThan(1500);
  }, 30_000);
  test('wires follow without extra pieces, and go back when the part does', () => {
    const start = [wire('W1', [0, 0], [64, 0]), resistor('R1', [64, 0], [128, 0]), wire('W2', [128, 0], [192, 0]), wire('W3', [192, 0], [192, 64])];
    const along = movePart(start, 'R1', 16, 0);
    expect(lines(along)).toEqual(['0,0 to 80,0', '144,0 to 192,0', '192,0 to 192,64']);
    const down = movePart(start, 'R1', 0, 32); // the corner slides, and the loose end stays where it is
    expect(lines(down)).toContain('192,32 to 192,64');
    expect(lines(down)).toContain('64,0 to 64,32');
    expect(lines(movePart(down, 'R1', 0, -32))).toEqual(lines(start));
  });
  test('a part moves away from a part it touches on a new wire', () => {
    const next = movePart([resistor('R1', [0, 0], [64, 0]), resistor('R2', [64, 0], [128, 0])], 'R2', 32, 0);
    expect(lines(next)).toEqual(['64,0 to 96,0']);
  });
  test('a new part goes into the wire it is put on, and a wired part does not', () => {
    const start = [wire('W1', [0, 0], [160, 0]), resistor('R1', [48, 40], [112, 40])];
    expect(lines(movePart(start, 'R1', 0, -40))).toEqual(['0,0 to 48,0', '112,0 to 160,0']);
    expect(joints(movePart([...start, resistor('R2', [160, 0], [224, 0]), resistor('R3', [112, 40], [176, 40])], 'R1', 0, -40))).toEqual(['R1.0 R1.1 R2.0 R3.0', 'R2.1', 'R3.1']);
  });
});

describe('drawing and removing', () => {
  test('a wire joins the middle of another, and does not join what it passes', () => {
    const start = [wire('W1', [0, 0], [160, 0]), resistor('R1', [80, 64], [80, 128]), resistor('R2', [48, 32], [112, 32])];
    const next = drawWire(start, [80, 64], [80, 0]), nets = netsOf({ parts: next });
    expect(nets.at([80, 64])).toBe(nets.at([0, 0]));
    expect(nets.at([160, 0])).toBe(nets.at([0, 0]));
    expect(nets.at([48, 32])).not.toBe(nets.at([0, 0]));
    expect(nets.at([112, 32])).not.toBe(nets.at([0, 0]));
  });
  test('a corner is never put on another part', () => {
    const next = drawWire([resistor('R1', [0, 0], [-64, 0]), resistor('R2', [64, 64], [64, 128]), resistor('R3', [64, 0], [128, 0]), resistor('R4', [0, 64], [-64, 64])], [0, 0], [64, 64]);
    expect(joints(next)).toEqual(['R1.0 R2.0', 'R1.1', 'R2.1', 'R3.0', 'R3.1', 'R4.0', 'R4.1']);
  });
  test('two wires left at a junction become one', () => {
    const next = removePart([wire('W1', [0, 0], [64, 0]), wire('W2', [64, 0], [128, 0]), wire('W3', [64, 0], [64, 64])], 'W3');
    expect(lines(next)).toEqual(['0,0 to 128,0']);
  });
  test('every kind of part can be added, saved and opened, and none is put on another', () => {
    let parts: Part[] = [];
    for (const c of CHOICES) parts = addPart(parts, c, [0, 0]).parts;
    const project: Project = { ...emptyCircuit(), schematic: { parts } };
    expect(parseProject(serialise(project))).toEqual(project);
    expect(new Set(parts.map((p) => p.id)).size).toBe(CHOICES.length);
    expect(joints(parts)).toHaveLength(parts.flatMap((p) => ends(p)).length);
    parts.forEach((p, i) => parts.slice(0, i).forEach((q) => { const [a, b] = [bodyBox(p), bodyBox(q)]; expect(a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3], `${p.id} and ${q.id}`).toBe(true); }));
    const run = new SchematicRunner(engine, project);
    expect(run.error).toBeNull();
    run.advance(5e-3);
    expect(run.error).toBeNull();
    for (const p of parts) if (canTurn(p)) expect(ends(turned(turned(turned(turned(p)))))).toEqual(ends(p));
  });
});

describe('edits while a circuit runs', () => {
  test('the capacitor keeps its charge, traces stay with their nets, and new parts start empty', () => {
    const project = REFLEXES['Reflex monostable'], run = new SchematicRunner(engine, project), cap = project.schematic!.parts.find((p) => p.type === 'capacitor' && p.farads > 5e-6)!;
    run.advance(3e-3);
    const before = run.voltage(cap.from), old = run.rows.at(-20)!.component[run.column(run.nets.at(cap.from)!)];
    let parts = movePart(project.schematic!.parts, cap.id, -48, 16);
    parts = addPart(parts, 'capacitor', [0, 0]).parts;
    const { forward } = carryNets(project.schematic!.parts, parts), moved = parts.find((p) => p.id === cap.id)!;
    run.update({ ...project, schematic: { parts } });
    expect(run.error).toBeNull();
    expect(run.voltage(moved.from)).toBeCloseTo(before, 3);
    expect(run.rows.at(-20)!.component[run.column(run.nets.at(moved.from)!)]).toBe(old);
    for (const n of project.probes) expect(run.nets.names).toContain(forward.get(n));
  });
  test('the one-shot gives the same pulse with 100 nF and 100 kΩ', () => {
    const { name, schematic, ...rest } = REFLEXES['Reflex monostable'], button = get(schematic!.parts, 'switch').id;
    const timing = netsOf(schematic!).at([352, 240]);
    const parts = schematic!.parts.map((p): Part => (p.type === 'capacitor' && p.farads > 5e-6 ? { ...p, farads: 1e-7 } : p.type === 'resistor' && [p.from, p.to].some((e) => netsOf(schematic!).at(e) === timing) ? { ...p, ohms: 1e5 } : p));
    const press = (list: Part[], closed: boolean): Project => ({ name, ...rest, schematic: { parts: list.map((p) => (p.id === button ? { ...p, closed } as Part : p)) } });
    const pulse = (list: Part[]) => {
      const run = new SchematicRunner(engine, press(list, false)), out = run.column(run.nets.at([512, 176])!);
      run.advance(5e-3); run.update(press(list, true)); run.advance(1e-3); run.update(press(list, false)); run.advance(20e-3);
      return run.rows.filter((r) => r.component[out] > 2.5).length * 50e-6;
    };
    expect(pulse(schematic!.parts)).toBeCloseTo(11e-3, 3);
    expect(pulse(parts)).toBeCloseTo(11e-3, 3);
  });
});

describe('MOSFET', () => {
  test('takes the place of the transistor of the PWM generator and wastes far less power', () => {
    const before = partsOf('PWM generator'), q = get(before, 'transistor'), after = reshape(before, q.id, swapped(q));
    expect(joints(after)).toEqual(joints(before));
    expect(joints(reshape(after, q.id, swapped(after.find((p) => p.id === q.id)!)))).toEqual(joints(before));
    const measure = (parts: Part[]) => {
      const run = new SchematicRunner(engine, { ...REFLEXES['PWM generator'], schematic: { parts } });
      run.advance(1.5);
      expect(run.error).toBeNull();
      const [drain] = ends(parts.find((p) => p.id === q.id)!);
      let most = 0;
      for (let i = 0; i < 400; ++i) { run.advance(50e-6); if (run.current(q.id) > 0.01) most = Math.max(most, run.voltage(drain) * run.current(q.id)); }
      return { most, motor: run.speed(get(parts, 'motor').id) };
    };
    const bipolar = measure(before), mosfet = measure(after);
    expect(mosfet.most).toBeLessThan(0.1 * bipolar.most);
    expect(mosfet.motor).toBeGreaterThan(bipolar.motor);
  });
  test('opens from a Falstad file if it is an N-channel part', () => {
    const file = (flags: number) => `$ 1 5e-6 10 50 5 43\nf 0 0 48 0 ${flags} 1.5 0.02\nR 48 -16 48 -48 0 0 40 5 0 0 0.5\ng 48 16 48 32 0\nL 0 0 -32 0 0 1 false 5 0\n`;
    expect(parseFalstad(file(0)).schematic.parts[0]).toMatchObject({ type: 'mosfet', threshold: 1.5, k: 0.02 });
    expect(() => parseFalstad(file(1))).toThrow(/P-channel MOSFET/);
  });
});
