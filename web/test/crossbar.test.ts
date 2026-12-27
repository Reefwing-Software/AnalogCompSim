import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { makeCircuitBoard } from '../src/circuitBoard';
import { CROSSBARS, LETTERS, READER, STEERING, ZERO, multiply } from '../src/crossbar';
import { VIEWS } from '../src/examples';
import { type Project, parseProject, serialise } from '../src/project';
import { type Part, ends, netsOf, schematicCircuit } from '../src/schematic';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const changed = (p: Project, change: (q: Part) => Part): Part[] => p.schematic!.parts.map(change);
/** Voltages of nets after the op amps have settled. */
function settled(parts: Part[], nets: string[]) {
  const { circuit } = schematicCircuit({ parts }), sim = engine.simulate(circuit);
  const v = sim.run({ samples: 1, stride: 400, probes: nets });
  sim.dispose();
  return [...v].slice(1);
}

describe.each(Object.entries(CROSSBARS))('%s', (_, project) => {
  test('every end is joined, and it survives saving', () => {
    const { parts } = project.schematic!, nets = netsOf({ parts }), all = parts.flatMap(ends).map(String);
    for (const p of parts) for (const e of ends(p)) expect(all.filter((q) => q === String(e)).length, `${p.id} at ${e}`).toBeGreaterThan(1);
    for (const n of project.probes) expect(nets.names).toContain(n);
    expect(parseProject(serialise(project))).toEqual(project);
    expect(VIEWS.has(project)).toBe(true);
  });
});

describe('the steering crossbar', () => {
  const project = CROSSBARS['Steering crossbar'], columns = STEERING.columns.map((c) => c.name);
  const drive = (light: [number, number], wall: [number, number]) => {
    const levels: Record<string, number> = { 'Light left': light[0], 'Light right': light[1], 'Wall left': wall[0], 'Wall right': wall[1] };
    const v = settled(changed(project, (q) => (q.type === 'pot' ? { ...q, position: levels[q.name] } : q)), [...columns, ...STEERING.outputs]);
    return { inputs: v.slice(0, columns.length), wheels: v.slice(columns.length) };
  };
  test('gives the product of the matrix and the inputs', () => {
    for (const light of [[0, 0], [1, 0], [0.3, 0.9]] as [number, number][]) for (const wall of [[0, 0], [0, 1], [0.7, 0.2]] as [number, number][]) {
      const { inputs, wheels } = drive(light, wall), want = multiply(STEERING, inputs);
      wheels.forEach((v, k) => expect(Math.abs(v - want[k]), `${light} ${wall}: ${wheels} and ${want}`).toBeLessThan(5e-3));
    }
  });
  test('drives ahead, turns towards light and away from walls, and walls win', () => {
    const wheels = (light: [number, number], wall: [number, number]) => drive(light, wall).wheels;
    const [left, right] = wheels([0, 0], [0, 0]);
    expect(left).toBeCloseTo(3, 1);
    expect(right).toBeCloseTo(left, 2);
    const turn = (v: number[]) => v[0] - v[1]; // positive is to the right
    expect(turn(wheels([0, 1], [0, 0]))).toBeGreaterThan(1);
    expect(turn(wheels([1, 0], [0, 0]))).toBeLessThan(-1);
    expect(turn(wheels([0, 0], [1, 0]))).toBeGreaterThan(1);
    expect(turn(wheels([1, 0], [1, 0]))).toBeGreaterThan(0.3); // light and a wall on the left
  });
});

describe('the letter reader', () => {
  const project = CROSSBARS['Letter reader'], names = Object.keys(LETTERS);
  const read = (bits: string, off: (ohms: number) => number = (r) => r) => settled(changed(project, (q) => (
    q.type === 'input' ? { ...q, on: bits[Number(q.id.slice(2)) - 1] === '1' } : q.type === 'resistor' ? { ...q, ohms: off(q.ohms) } : q)), READER.outputs);
  const flip = (bits: string, j: number) => bits.slice(0, j) + (bits[j] === '1' ? '0' : '1') + bits.slice(j + 1);

  test('each output counts the pixels that agree, less those that do not', () => {
    for (const bits of [...Object.values(LETTERS), '000000000', '111111111', '010110001']) {
      const v = read(bits);
      Object.values(LETTERS).forEach((letter, k) => {
        const agree = [...bits].filter((b, j) => b === letter[j]).length;
        expect(Math.abs(v[k] - (ZERO + 0.25 * (2 * agree - 9))), `${bits} as ${names[k]}`).toBeLessThan(5e-3);
      });
    }
  });
  test('reads every letter with any one pixel wrong, with resistors that are off by 1%', () => {
    let seed = 7;
    const off = (r: number) => { seed = (seed * 48271) % 2147483647; return r * (1 + 0.01 * ((2 * seed) / 2147483647 - 1)); };
    Object.values(LETTERS).forEach((letter, k) => {
      for (const bits of [letter, ...[...Array(9).keys()].map((j) => flip(letter, j))]) {
        const v = read(bits, off);
        v.forEach((other, i) => { if (i !== k) expect(v[k] - other, `${bits} as ${names[k]}`).toBeGreaterThan(0.4); });
      }
    });
  });
});

test('each output takes one MCP6002, and each weight that is not zero takes one resistor', () => {
  for (const [name, { outputs, columns }] of [['Steering crossbar', STEERING], ['Letter reader', READER]] as const) {
    const { parts } = makeCircuitBoard(CROSSBARS[name]);
    expect(parts.filter((p) => p.part.mpn === 'MCP6002T-I/SN').length).toBe(outputs.length);
    // Three around the op amps of each output, and two that halve the supply.
    expect(parts.filter((p) => p.kind === 'R').length).toBe(columns.flatMap((c) => c.weights).filter(Boolean).length + 3 * outputs.length + 2);
  }
});
