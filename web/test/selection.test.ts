import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { SUPPLIED } from '../src/examples';
import { EXAMPLES, type Project, emptyCircuit, emptyProject } from '../src/project';
import { makeRun } from '../src/runner';
import { type Part, endUsed, ends, netsOf } from '../src/schematic';
import { clipOf, everyId, freeMove, idsIn, moved, pasted, readClip, toggled, without } from '../src/selection';
import { type At, bodyBox, isWire } from '../src/wiring';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const wire = (id: string, from: At, to: At): Part => ({ id, type: 'wire', from, to });
const resistor = (id: string, from: At, to: At): Part => ({ id, type: 'resistor', ohms: 1000, from, to });
const label = (id: string, name: string, from: At): Part => ({ id, type: 'label', name, from, to: [from[0] + 32, from[1]] });
const circuit = (...parts: Part[]): Project => ({ ...emptyCircuit(), schematic: { parts } });
const partsOf = (p: Project) => p.schematic!.parts;
/** Which ends of parts are joined, whatever wires do it. `name` gives a part the name it had. */
const joints = (parts: Part[], name = (id: string) => id) => {
  const nets = netsOf({ parts }), groups = new Map<string, string[]>();
  for (const p of parts) if (p.type !== 'wire') ends(p).forEach((e, i) => { if (endUsed(p, i)) groups.set(nets.at(e)!, [...(groups.get(nets.at(e)!) ?? []), `${name(p.id)}.${i}`]); });
  return [...groups.values()].map((g) => g.sort().join(' ')).sort();
};
const copy = (from: Project, ids: string[], into = from, near: At = [0, 0]) => pasted(into, readClip(clipOf(from, ids)), near);
const drawn = Object.entries(SUPPLIED).filter(([, p]) => p.schematic);

describe('choosing with a box', () => {
  const loop = circuit(resistor('R1', [0, 0], [64, 0]), resistor('R2', [160, 0], [224, 0]), resistor('R3', [320, 0], [384, 0]),
    wire('W1', [64, 0], [64, -80]), wire('W2', [64, -80], [160, -80]), wire('W3', [160, -80], [160, 0]), wire('W4', [224, 0], [320, 0]));
  test('takes the wires between the parts, also those that go around outside it, and leaves those that lead away', () => {
    expect(idsIn(loop, [10, -20, 230, 20])).toEqual(['R1', 'R2', 'W1', 'W2', 'W3']);
    expect(idsIn(loop, [10, -20, 60, 20])).toEqual(['R1']);
    expect(idsIn(loop, [500, 500, 600, 600])).toEqual([]);
  });
  test('shift adds a part with the wires to it, and takes them away again', () => {
    const both = toggled(loop, ['R1'], 'R2');
    expect(both).toEqual(['R1', 'R2', 'W1', 'W2', 'W3']);
    expect(toggled(loop, both, 'R3')).toHaveLength(7);
    expect(toggled(loop, toggled(loop, both, 'R3'), 'R3')).toEqual(both);
  });
  test('takes the blocks of a diagram by their middle', () => {
    expect(idsIn(EXAMPLES['Damped oscillator'], [200, -10, 500, 10])).toEqual(['v', 'x']);
  });
});

describe('moving several', () => {
  test('keeps every connection of a pair of parts in the supplied circuits', () => {
    let count = 0;
    for (const [name, p] of drawn) {
      const parts = partsOf(p), solid = parts.filter((q) => !isWire(q) && q.type !== 'text'), whole = joints(parts);
      for (let i = 0; i + 1 < solid.length; i += 5) {
        const ids = toggled(p, [solid[i].id], solid[i + 1].id), next = partsOf(moved(p, ids, 8, 8)), nets = netsOf({ parts });
        // Putting an end on something else joins it, which is the point.
        const old = new Map<string, string | undefined>(solid.slice(i, i + 2).flatMap((q) => ends(q).map((e) => [`${e[0] + 8},${e[1] + 8}`, nets.at(e)] as const)));
        const lands = parts.some((q) => (isWire(q) ? [...old].some(([at, n]) => { const [x, y] = at.split(',').map(Number), [a, b, c, d] = [...q.from, ...q.to]; return nets.at(q.from) !== n && Math.hypot(x - a, y - b) + Math.hypot(x - c, y - d) <= Math.hypot(a - c, b - d) + 1e-9; }) : ends(q).some((e) => old.has(`${e}`) && old.get(`${e}`) !== nets.at(e))));
        if (lands) continue;
        ++count;
        expect(joints(next), `${name}: ${ids}`).toEqual(whole);
      }
    }
    expect(count).toBeGreaterThan(50);
  });
  test('moves everything without adding a wire', () => {
    for (const [name, p] of drawn) {
      const next = partsOf(moved(p, everyId(p), 80, 40));
      expect(next.length, name).toBeLessThanOrEqual(partsOf(p).length);
      expect(joints(next), name).toEqual(joints(partsOf(p)));
    }
  });
});

describe('copy and paste', () => {
  test('a copy of a whole circuit has the same connections and leaves the first as it was', () => {
    for (const [name, p] of drawn) {
      const { project, ids } = copy(p, everyId(p)), parts = partsOf(project), old = partsOf(p), now = parts.slice(old.length);
      expect(parts.slice(0, old.length), name).toEqual(old);
      expect(new Set(parts.map((q) => q.id)).size, name).toBe(parts.length);
      expect(ids, name).toHaveLength(old.length);
      const first = new Map(ids.map((id, i) => [id, old[i].id]));
      expect(joints(now, (id) => first.get(id)!), name).toEqual(joints(old));
      // Nothing is put on top of anything.
      const boxes = old.map(bodyBox);
      for (const [l, t, r, b] of now.map(bodyBox)) expect(boxes.some((o) => l < o[2] && r > o[0] && t < o[3] && b > o[1]), name).toBe(false);
    }
  });
  test('both copies of a circuit run', () => {
    for (const name of ['Spiking neuron', 'Rhythm generator'].filter((n) => SUPPLIED[n])) {
      const p = SUPPLIED[name], run = makeRun(engine, copy(p, everyId(p)).project);
      run.advance(0.002);
      expect(run.error, name).toBeNull();
      run.dispose();
    }
    const twice = copy(EXAMPLES['Damped oscillator'], ['s', 'v', 'x', 'n', 'd']).project, run = makeRun(engine, twice);
    run.advance(0.002);
    expect(run.error).toBeNull();
    run.dispose();
  });
  test('blocks get new ids and names, and keep the wires between them', () => {
    const p = EXAMPLES['Damped oscillator'], { project, ids } = copy(p, ['v', 'x']);
    expect(ids).toEqual(['integrator1', 'integrator2']);
    expect(project.blocks.slice(5).map((b) => b.name)).toEqual(['Velocity 2', 'Position 2']);
    expect(project.wires.slice(p.wires.length)).toEqual([{ from: 'integrator1', to: 'integrator2', port: 0 }]);
    expect(copy(p, ['v'], project).project.blocks.at(-1)!.name).toBe('Velocity 3');
  });
  test('a copy of a neuron leaves the first one as it was', () => {
    const p = SUPPLIED['Spiking neuron'], ids = everyId(p), copied = copy(p, ids).project;
    const names = (q: Project) => [...new Set(partsOf(q).flatMap((x) => (x.type === 'label' ? [x.name] : [])))];
    expect(names(copied)).toEqual([...names(p), ...names(p).map((n) => `${n}_2`)]);
    // Only the comparator: it still reads the level that the divider makes.
    const comparator = partsOf(p).filter((q) => q.type === 'label' && q.name === 'HALF').map((q) => q.id).filter((id) => {
      const at = partsOf(p).find((q) => q.id === id)!.from, nets = netsOf({ parts: partsOf(p).filter((q) => q.type !== 'label') });
      return partsOf(p).some((q) => q.type === 'opamp' && ends(q).some((e) => nets.at(e) !== undefined && nets.at(e) === nets.at(at)));
    });
    expect(comparator).toHaveLength(1);
    const opamp = partsOf(p).filter((q) => q.type === 'opamp').at(-1)!;
    expect(names(copy(p, [opamp.id, ...comparator]).project)).not.toContain('HALF_2');
  });
  test('a label gets a new name only if the copy drives its net', () => {
    const supply: Part = { id: 'V1', type: 'rail', shape: 'constant', volts: 5, amplitude: 0, hertz: 100, duty: 0.5, from: [0, 0], to: [0, -32] };
    const p = circuit(supply, label('N1', 'VCC', [0, 0]), label('N2', 'VCC', [200, 0]), resistor('R1', [200, 0], [264, 0]));
    const names = (q: Project) => partsOf(q).flatMap((x) => (x.type === 'label' ? [x.name] : []));
    expect(names(copy(p, ['N2', 'R1']).project)).toEqual(['VCC', 'VCC', 'VCC']);
    const all = copy(p, everyId(p)).project;
    expect(names(all)).toEqual(['VCC', 'VCC', 'VCC_2', 'VCC_2']);
    expect(names(copy(p, everyId(p), all).project).slice(4)).toEqual(['VCC_3', 'VCC_3']);
    expect(names(copy(p, everyId(p), emptyCircuit()).project)).toEqual(['VCC', 'VCC']);
  });
  test('blocks and parts mix, which makes a circuit', () => {
    const p = EXAMPLES['Leaky integrator'], r = circuit(resistor('R1', [0, 0], [64, 0]));
    const one = copy(r, ['R1'], p).project, two = copy(p, ['u', 's'], r).project;
    expect(one.blocks).toEqual([]);
    expect(partsOf(one).filter((q) => q.type === 'block')).toHaveLength(4);
    expect(partsOf(two).filter((q) => q.type === 'block')).toHaveLength(2);
    expect(joints(partsOf(two))).toContain('B1.0 B2.0');
    expect(copy(p, ['u'], emptyProject()).project.schematic).toBeUndefined();
  });
  test('goes to the pointer if there is room, or else to the nearest free place', () => {
    expect(freeMove([0, 0, 40, 40], [], [120, 20], 10, 20)).toEqual([100, 0]);
    expect(freeMove([0, 0, 40, 40], [[0, 0, 40, 40]], [26, 20], 10, 20)).toEqual([60, 0]);
  });
});

test('deleting several takes their wires in a diagram', () => {
  const p = without(EXAMPLES['Damped oscillator'], ['v', 'n']);
  expect(p.blocks).toHaveLength(3);
  expect(p.wires).toEqual([{ from: 'x', to: 's', port: 0 }, { from: 'd', to: 's', port: 1 }]);
  expect(p.probes).toEqual(['x']);
});
