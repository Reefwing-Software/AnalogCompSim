import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { type PrimitiveElement, loadEngine } from '../../engine/js/engine.mjs';
import { type Board, makeBoard, netNames, partsCsv, partsList } from '../src/board';
import { nodeOf, startVolts, toCircuit } from '../src/circuit';
import { toEasyEda } from '../src/easyeda';
import { BURSTER_NAME, CELLS } from '../src/cells';
import { LEARNER_NAME, NETWORKS } from '../src/networks';
import { AD633, MINIMUM_LOAD, MULTIPLIER, OP_AMP, SWITCHES, TL072, nearestOhms, resistor } from '../src/parts';
import { BLOCK_TYPES, EXAMPLES, LIMITS, type Project, newBlock } from '../src/project';
import stocked from '../src/stock.json';
import { readNetlist } from './netlist';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const oscillator = EXAMPLES['Damped oscillator'], leaky = EXAMPLES['Leaky integrator'];
const change = (p: Project, id: string, values: object): Project => ({ ...p, blocks: p.blocks.map((b) => (b.id === id ? { ...b, ...values } : b)) });

/** One of everything, with an odd number of op amps, open inputs and awkward names. */
const mixed: Project = {
  name: 'Mixed ~^^`#@$ "test"', partSet: 0, probes: ['summer', 'coefficient', 'multiplier'],
  blocks: [...BLOCK_TYPES.map((t, i) => newBlock(t, t, t === 'inverter' ? 'GND' : t === 'summer' ? 'U1 A' : t === 'coefficient' ? 'µ~`' : 'Same name', 100 * i, 0)),
    { ...newBlock('integrator', 'slow', 'Same name', 0, 0), farads: 1e-6, gain: 10, initial: -7 } as Project['blocks'][number],
    { ...newBlock('integrator', 'fast', 'Fast', 0, 0), farads: 10e-9, gain: 9000 } as Project['blocks'][number]],
  wires: [
    { from: 'source', to: 'summer', port: 0 }, { from: 'summer', to: 'coefficient', port: 0 }, { from: 'coefficient', to: 'integrator', port: 0 },
    { from: 'integrator', to: 'inverter', port: 0 }, { from: 'integrator', to: 'slow', port: 0 }, { from: 'summer', to: 'fast', port: 0 }, { from: 'summer', to: 'multiplier', port: 0 }, { from: 'source', to: 'multiplier', port: 1 },
  ],
};
const all: [string, Project][] = [['oscillator', oscillator], ['leaky integrator', leaky], ['one of everything', mixed], ['neuron', EXAMPLES['FitzHugh-Nagumo neuron']], ['Lorenz attractor', EXAMPLES['Lorenz attractor']], ['learning neuron', NETWORKS[LEARNER_NAME]], ['bursting neuron', CELLS[BURSTER_NAME]]];

/** The nets of a board as sets of pins, whatever they are called. */
const pinSets = (pins: Iterable<[string, Record<string, string>]>) => {
  const nets = new Map<string, string[]>();
  for (const [ref, map] of pins) for (const [pin, net] of Object.entries(map)) nets.set(net, [...(nets.get(net) ?? []), `${ref}.${pin}`]);
  return [...nets.values()].map((n) => n.sort().join(' ')).sort();
};
const boardPins = (b: Board) => b.parts.map((p): [string, Record<string, string>] => [p.ref, p.pins]);

describe('EasyEDA schematic', () => {
  test.each(all)('%s: the drawing connects exactly the pins it should', (_, project) => {
    const board = makeBoard(project), read = readNetlist(toEasyEda(board));
    expect(pinSets([...read.parts].map(([ref, p]) => [ref, p.pins]))).toEqual(pinSets(boardPins(board)));
    for (const p of board.parts) {
      const drawn = read.parts.get(p.ref)!;
      expect(drawn.footprintId).toBe(p.part.footprintId);
      expect(drawn.fields).toMatchObject({ 'Supplier Part': p.part.lcsc, package: p.part.footprint });
    }
    // A net with one pin is what EasyEDA's design rule check reported in the trial import.
    for (const [net, pins] of read.nets) expect(pins.length, `${net}: ${pins}`).toBeGreaterThan(1);
    for (const net of ['GND', '+12V', '-12V']) expect(read.nets.has(net)).toBe(true);
  });

  test.each(all.flatMap(([name, project]) => [[name, 'running', project] as const, [name, 'in reset', project] as const]))('%s, %s: the circuit read back from the file behaves as simulated', (_, mode, project) => {
    const held = mode === 'in reset';
    const board = makeBoard(project), { parts } = readNetlist(toEasyEda(board)), names = netNames(project);
    const node = (net: string) => (net === 'GND' ? 'gnd' : net);
    const ohmsOf = (lcsc: string) => stocked.resistors.find((r) => r[1] === lcsc)![0] as number;
    const farads: Record<string, number> = { '10nF': 10e-9, '100nF': 100e-9, '1uF': 1e-6, '10uF': 10e-6 };
    // A run begins from the start values; a reset begins from 0 V and has to reach them.
    const starts = new Map(board.packages.flatMap((p) => p.sections).flatMap((s) => (s.block?.type === 'integrator' ? [[s.feedback!.ref, held ? 0 : startVolts(s.block)] as const] : [])));
    const settings = new Map(board.packages.flatMap((p) => p.sections).flatMap((s) => (s.block?.type === 'coefficient' ? [[s.inputs[0].ref, s.block.value] as const] : [])));
    const elements: PrimitiveElement[] = [
      { id: 'plus', type: 'voltage', nodes: ['+12V', 'gnd'], wave: { kind: 'dc', offset: 12 } },
      { id: 'minus', type: 'voltage', nodes: ['-12V', 'gnd'], wave: { kind: 'dc', offset: -12 } },
      ...toCircuit(project, 'component').elements.filter((e) => e.type === 'voltage' && names.has(e.id)).map((e) => ({ ...e, nodes: [names.get(e.id)!, 'gnd'] as [string, string] })),
    ];
    for (const [ref, { fields, pins }] of parts) {
      const pair = [node(pins[1]), node(pins[2])] as [string, string];
      if (ref.startsWith('RV')) {
        const a = settings.get(ref)!;
        elements.push({ id: `${ref}a`, type: 'resistor', nodes: [node(pins[3]), node(pins[2])], ohms: Math.max(10e3 * (1 - a), 1e-3) }, { id: `${ref}b`, type: 'resistor', nodes: pair, ohms: Math.max(10e3 * a, 1e-3) });
      } else if (ref.startsWith('R')) elements.push({ id: ref, type: 'resistor', nodes: pair, ohms: ohmsOf(fields['Supplier Part']) });
      else if (ref.startsWith('C') && !/^[+-]\d+V$/.test(pins[1])) elements.push({ id: ref, type: 'capacitor', nodes: [pair[1], pair[0]], farads: farads[fields.Value], initial: starts.get(ref) });
      else if (fields['Supplier Part'] === SWITCHES.lcsc) {
        expect(pins).toMatchObject({ 11: '+12V', 12: '+5V', 14: '-12V', 13: 'GND', 15: 'RUN', 10: 'RUN' });
        // Data sheet: with a high input SW1 and SW2 are on, with a low input SW3 and SW4.
        for (const [k, a, b, onWhenHigh] of [[1, 16, 1, true], [2, 9, 8, true], [3, 4, 3, false], [4, 5, 6, false]] as const)
          if (node(pins[a]) !== node(pins[b])) elements.push({ id: `${ref}${k}`, type: 'resistor', nodes: [node(pins[a]), node(pins[b])], ohms: onWhenHigh !== held ? 30 : 1e9 });
      } else if (fields['Supplier Part'] === MULTIPLIER.lcsc) {
        // Data sheet, SOIC package: 1 Y1, 2 Y2, 3 -VS, 4 Z, 5 W, 6 +VS, 7 X1, 8 X2.
        expect(pins).toMatchObject({ 2: 'GND', 3: '-12V', 4: 'GND', 6: '+12V', 8: 'GND' });
        elements.push({ id: `${ref}x`, type: 'product', inputs: [node(pins[7]), node(pins[1])], out: `${ref}.x`, gain: 0.1 }, { id: ref, type: 'opamp', plus: `${ref}.x`, minus: node(pins[5]), out: node(pins[5]), model: AD633 });
      } else if (ref.startsWith('U') && pins[8]) {
        expect(fields['Supplier Part']).toBe(OP_AMP.lcsc);
        expect([pins[8], pins[4]]).toEqual(['+12V', '-12V']);
        elements.push({ id: `${ref}A`, type: 'opamp', minus: node(pins[2]), plus: node(pins[3]), out: node(pins[1]), model: TL072 }, { id: `${ref}B`, type: 'opamp', minus: node(pins[6]), plus: node(pins[5]), out: node(pins[7]), model: TL072 });
      }
    }
    const working = project.blocks.filter((b) => b.type !== 'source'), run = { samples: held ? 2000 : 400, stride: 10 };
    const drawn = engine.simulate({ elements, step: 5e-6 }).run({ ...run, probes: working.map((b) => names.get(b.id)!) });
    const simulated = engine.simulate(toCircuit(project, 'component', held)).run({ ...run, probes: working.map((b) => nodeOf(b.id)) });
    const difference = (rows: number) => Math.max(...drawn.slice(-rows * (working.length + 1)).map((v, i, last) => Math.abs(v - simulated[simulated.length - last.length + i])));
    if (!held) expect(Math.max(...simulated.map(Math.abs))).toBeGreaterThan(1);
    // The slowest reset, 10 kΩ and 1 µF, has 10 time constants in which to settle.
    expect(difference(held ? 1 : 400)).toBeLessThan(held ? 2e-3 : 1e-4);
    if (held) working.forEach((b, i) => { if (b.type === 'integrator') expect(Math.abs(drawn[drawn.length - working.length + i] - b.initial), b.name).toBeLessThan(0.05 * Math.abs(b.initial) + 2e-3); });
  });
});

test('a multiplier whose output goes nowhere has that pin marked as open', () => {
  const read = readNetlist(toEasyEda(makeBoard({ ...mixed, probes: [] })));
  expect(read.open).toEqual(['U6.5']);
});

describe('parts', () => {
  test('a design uses only parts that were in stock', () => {
    for (const [, project] of all) for (const { part } of partsList(makeBoard(project))) expect(part.stock, part.mpn).toBeGreaterThanOrEqual(part === MULTIPLIER ? 100 : 1000);
  });
  test('resistors in stock are within 5% of every value from 1 kΩ to 1 MΩ', () => {
    for (let ohms = 1e3; ohms < 1e6; ohms *= 1.003) expect(Math.abs(Math.log(nearestOhms(ohms) / ohms)), `${ohms}`).toBeLessThan(0.05);
    expect(resistor(4990)).toMatchObject({ value: '4.99kΩ', mpn: '0603WAF4991T5E', lcsc: 'C23046' });
    for (const [ohms, , mpn] of stocked.resistors as [number, string, string, number][]) {
      const [, digits, power] = /^0603WAF(\d{3})(.)T5E$/.exec(mpn)!;
      expect(Number(digits) * 10 ** (power === 'J' ? -1 : Number(power))).toBeCloseTo(ohms, 6);
    }
  });
  test('the parts list has one row for each part', () => {
    const rows = partsCsv(makeBoard(oscillator)).trim().split('\r\n');
    expect(rows[0]).toContain('"Comment","Designator","Footprint","JLCPCB Part #"');
    expect(rows).toContain('"TL072CDR","U1,U3,U4","SOIC-8_L4.9-W3.9-P1.27-LS6.1-BL","C67473","3","Texas Instruments TL072CDR"');
  });
});

describe('notes', () => {
  const notes = (p: Project) => makeBoard(p).notes.join('\n');
  test('say what the person should know', () => {
    expect(notes(oscillator)).toMatch(/Hold the reset button.*\n.*as accurate as those supplies/);
    expect(notes(leaky)).not.toMatch(/supplies/);
    expect(notes(mixed)).toMatch(/needs 1 AD633 multiplier,.*check the stock/);
    expect(notes(mixed)).toMatch(/Nothing is connected to U1 A input B/);
    expect(notes({ ...leaky, probes: [] })).toMatch(/No output has a connector/);
  });
  test('warn about a load that is too heavy', () => {
    const heavy = change(leaky, 'x', { farads: 1e-6, gain: LIMITS.gain[1] });
    expect(notes(heavy)).toMatch(/Summer drives (19|20)[.\d]* Ω\. The TL072 is specified down to 2 kΩ/);
    expect(MINIMUM_LOAD).toBe(2000);
  });
});
