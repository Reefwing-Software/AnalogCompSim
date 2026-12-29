// Blocks and components in one circuit.
import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { describe, expect, test } from 'vitest';
import { type Circuit, type PrimitiveElement, loadEngine } from '../../engine/js/engine.mjs';
import { toNgspice } from '../../engine/js/ngspice.mjs';
import { type Placed, makeBoard } from '../src/board';
import { boardProblem, makeCircuitBoard } from '../src/circuitBoard';
import { CELLS, MOTION_NAME } from '../src/cells';
import { asCircuit } from '../src/convert';
import { circuitToEasyEda } from '../src/easyedaCircuit';
import { parseFalstad } from '../src/falstad';
import { LAMPS, MIXED } from '../src/lamps';
import { BLOCKS, EXAMPLES, type Project, parseProject, serialise } from '../src/project';
import { Runner, SchematicRunner } from '../src/runner';
import { LEDS, type LedColour, type Part, blockNets, ends, ledModel, netsOf, schematicCircuit } from '../src/schematic';
import { noTable } from '../src/truth';
import { addPart, drawWire, movePart, reshape, turned } from '../src/wiring';
import { readNetlist } from './netlist';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));

describe('a block diagram made into a circuit', () => {
  test.each(Object.entries(EXAMPLES))('%s joins the same blocks', (_, p) => {
    const made = asCircuit(p), { schematic } = made, nets = netsOf(schematic!), joins = blockNets(schematic!, nets), id = new Map(p.blocks.map((b, i) => [b.id, `B${i + 1}`]));
    const outputs = p.blocks.map((b) => joins.out(id.get(b.id)!));
    expect(new Set(outputs).size).toBe(p.blocks.length);
    for (const b of p.blocks) for (let port = 0; port < BLOCKS[b.type].inputs; ++port) {
      const w = p.wires.find((q) => q.to === b.id && q.port === port), net = joins.input(id.get(b.id)!, port);
      if (w) expect(net, `${b.name} ${port}`).toBe(joins.out(id.get(w.from)!)); else expect(outputs).not.toContain(net);
    }
    // Every point is on the grid, and the file opens again as it was.
    for (const q of schematic!.parts) for (const e of ends(q)) expect(e.every((v) => v % 8 === 0)).toBe(true);
    expect(parseProject(serialise(made))).toEqual(made);
  });
  test.each(['Damped oscillator', 'Leaky integrator', 'FitzHugh-Nagumo neuron'])('%s runs as before', (name) => {
    const p = EXAMPLES[name], made = asCircuit(p), a = new Runner(engine, p), b = new SchematicRunner(engine, made);
    a.advance(0.02); b.advance(0.02);
    expect(b.error).toBeNull();
    for (const level of ['ideal', 'component'] as const) p.blocks.forEach((q, i) => {
      const column = b.column(blockNets(made.schematic!, b.nets).out(`B${i + 1}`)), worst = Math.max(...a.rows.map((r, k) => Math.abs(r[level][a.column(q.id)] - b.rows[k][level][column])));
      expect(worst, `${q.name} ${level}`).toBeLessThan(1e-6);
    });
    a.dispose(); b.dispose();
  });
});

const lamps = MIXED[LAMPS], parts = (p: Project) => p.schematic!.parts, part = (p: Project, id: string) => parts(p).find((q) => q.id === id)!;
const withParts = (p: Project, list: Part[]): Project => ({ ...p, schematic: { ...p.schematic!, parts: list } });

describe('a circuit with blocks', () => {
  test('its blocks drive the parts, and the parts load the blocks', () => {
    // A source of 8 V into 1 kΩ from a coefficient of 0.5: ideal 4 V, and the op amp gives the same.
    let list: Part[] = [];
    const add = (choice: Parameters<typeof addPart>[1], x: number, y: number) => { const made = addPart(list, choice, [x, y]); list = made.parts; return made.id; };
    const source = add('source', 0, 0), half = add('coefficient', 200, 0), r = add('resistor', 400, 0), led = add('led', 520, 0), gnd = add('ground', 640, 40);
    list = list.map((q) => (q.id === source && q.type === 'block' && q.block.type === 'source' ? { ...q, block: { ...q.block, shape: 'constant', volts: 8 } } : q));
    const at = (id: string, end: number) => ends(list.find((q) => q.id === id)!).at(end)!;
    for (const [a, b] of [[[source, -1], [half, 0]], [[half, -1], [r, 0]], [[r, 1], [led, 0]], [[led, 1], [gnd, 0]]] as const) list = drawWire(list, at(a[0], a[1]), at(b[0], b[1]));
    const project = withParts({ ...lamps, probes: [] }, list), run = new SchematicRunner(engine, project);
    run.advance(0.002);
    for (const level of ['ideal', 'component'] as const) {
      run.shown = level;
      expect(run.output(half, level)).toBeCloseTo(4, 2);
      const amps = run.current(led), across = run.voltage(at(led, 0));
      expect(amps).toBeCloseTo((4 - across) / 1000, 5);
      expect(across).toBeGreaterThan(1.7); expect(across).toBeLessThan(2.1);
      // The wire from the block carries what the resistor takes.
      const wire = list.find((q) => q.type === 'wire' && [q.from, q.to].some((e) => `${e}` === `${at(half, -1)}`))!;
      expect(Math.abs(run.wires().get(wire.id)!)).toBeCloseTo(amps, 6);
    }
    run.dispose();
  });

  test('the lamps show the sign and the size of the drive', () => {
    const run = new SchematicRunner(engine, lamps), nets = blockNets(lamps.schematic!, run.nets), seen: { drive: number; lit: boolean[] }[] = [];
    expect(run.error).toBeNull();
    for (let i = 0; i < 400; ++i) { run.advance(1e-3); seen.push({ drive: run.level(nets.out('B3')), lit: ['D1', 'D2', 'D3'].map((id) => run.current(id) > 0.2e-3) }); }
    const later = seen.slice(200);
    expect(Math.max(...later.map((x) => x.drive))).toBeGreaterThan(6);
    for (const { drive, lit: [green, red, yellow] } of later) {
      if (drive > 5) expect([green, red]).toEqual([false, true]);
      if (drive < -5) expect([green, red, yellow]).toEqual([true, false, false]);
      if (drive > 5) expect(yellow).toBe(true);
      if (drive < 2) expect(yellow).toBe(false);
    }
    run.dispose();
  });

  test('an edit carries on from the voltage of every integrator, and Reset holds them', () => {
    const run = new SchematicRunner(engine, lamps), out = () => (['ideal', 'component'] as const).map((level) => run.output('B3', level));
    run.advance(0.06);
    const before = out();
    expect(Math.abs(before[0])).toBeGreaterThan(1);
    run.update(withParts(lamps, movePart(parts(lamps), 'B3', 0, 16)));
    out().forEach((v, i) => expect(v).toBeCloseTo(before[i], 2));
    run.hold(true);
    run.advance(0.1);
    out().forEach((v) => expect(v).toBeCloseTo(0, 1));
    run.hold(false);
    run.advance(0.03);
    expect(Math.abs(out()[0])).toBeGreaterThan(0.5);
    run.dispose();
  });

  test('a block turns to face the other way and keeps its wires', () => {
    const next = withParts(lamps, reshape(parts(lamps), 'B2', turned(part(lamps, 'B2')))), a = blockNets(next.schematic!, netsOf(next.schematic!));
    expect(part(next, 'B2').to[0]).toBeLessThan(part(next, 'B2').from[0]);
    expect(a.input('B2', 0)).toBe(a.out('B1'));
    expect(a.input('B2', 1)).toBe(a.out('B4'));
    expect(a.input('B3', 0)).toBe(a.out('B2'));
  });

  test('a file with a block that is out of place or has bad values is refused', () => {
    const broken = (values: object) => () => parseProject(serialise(withParts(lamps, parts(lamps).map((q) => (q.id === 'B3' ? { ...q, ...values } as Part : q)))));
    const { block } = part(lamps, 'B3') as Extract<Part, { type: 'block' }>;
    expect(broken({})).not.toThrow();
    expect(broken({ to: [0, 0] })).toThrow(/position/);
    expect(broken({ block: { ...block, gain: 1e9 } })).toThrow(/gain/);
    expect(broken({ block: { type: 'magic', name: 'x' } })).toThrow(/unknown/);
    expect(noTable(withParts(lamps, addPart(parts(lamps), 'gate', [0, 600]).parts).schematic!)).toMatch(/depend on time, because of Stimulus/);
  });
});

describe('LEDs', () => {
  test('have the forward voltage of the parts, and agree with ngspice', async () => {
    const elements: PrimitiveElement[] = (Object.keys(LEDS) as LedColour[]).flatMap((colour, i) => [
      { id: `r${i}`, type: 'resistor', nodes: ['in', `n${i}`], ohms: 470 }, { id: `d${i}`, type: 'diode', nodes: [`n${i}`, 'gnd'], model: ledModel(colour) }]);
    const circuit: Circuit<PrimitiveElement> = { step: 5e-6, elements: [{ id: 'v', type: 'voltage', nodes: ['in', 'gnd'], wave: { kind: 'sine', offset: 0, amplitude: 6, hertz: 200 } }, ...elements] };
    const sim = engine.simulate(circuit), probes = Object.keys(LEDS).map((_, i) => `n${i}`), stride = 20, samples = 60, width = probes.length + 1;
    const ours = sim.run({ samples, stride, probes });
    const { netlist, names } = toNgspice(engine.simulate(circuit), { stop: samples * stride * 5e-6, step: 5e-6 }), spice = new Ngspice();
    await spice.start();
    spice.setNetList(netlist);
    const result = await spice.runSim(), column = (name: string) => result.data[result.variableNames.findIndex((v: string) => v.toLowerCase() === name)].values as number[];
    const time = column('time');
    probes.forEach((name, k) => {
      const values = column(`v(${names.get(name)})`.toLowerCase());
      for (let i = 0; i < samples; ++i) {
        const t = ours[i * width], j = Math.max(1, time.findIndex((v) => v >= t)), near = values[j - 1] + ((values[j] - values[j - 1]) * (t - time[j - 1])) / (time[j] - time[j - 1]);
        expect(Math.abs(ours[i * width + k + 1] - near), `${name} at ${t}`).toBeLessThan(0.02);
      }
    });
    for (const colour of Object.keys(LEDS) as LedColour[]) {
      const m = ledModel(colour), volts = m.emission * 0.02585 * Math.log(5e-3 / m.saturation + 1) + 5e-3 * m.ohms;
      expect(volts).toBeCloseTo(LEDS[colour].volts, 3);
    }
  });
  test('open from Falstad files', () => {
    const { schematic } = parseFalstad('$ 1 0.000005 10 50 5 43\n162 0 0 80 0 2 default-led 0 1 0 0.01\n');
    expect(schematic.parts[0]).toMatchObject({ type: 'led', colour: 'green', from: [0, 0], to: [80, 0] });
  });
});

describe('EasyEDA schematic of a circuit with blocks', () => {
  const pinSets = (pins: Iterable<[string, Record<string, string>]>) => {
    const nets = new Map<string, string[]>();
    for (const [ref, map] of pins) for (const [pin, net] of Object.entries(map)) nets.set(net, [...(nets.get(net) ?? []), `${ref}.${pin}`]);
    return [...nets.values()].map((n) => n.sort().join(' ')).sort();
  };
  const pinsOf = (list: Placed[]) => list.map((q): [string, Record<string, string>] => [q.ref, q.pins]);
  /** Logic, an op amp and an integrator, with a supply of 5 V beside the ±12 V. */
  const both = (() => {
    let list = parts(lamps);
    for (const [k, choice] of (['gate', 'opamp', 'supply', 'multiplier'] as const).entries()) list = addPart(list, choice, [0, 600 + 200 * k]).parts;
    const end = (type: Part['type'], i: number) => ends(list.findLast((q) => q.type === type && (type !== 'block' || q.id === 'B5'))!)[i];
    list = drawWire(list, end('rail', 0), end('opamp', 0));
    list = drawWire(list, end('opamp', 2), end('gate', 0));
    list = drawWire(list, ends(list.find((q) => q.id === 'B3')!)[1], end('gate', 1));
    return withParts(lamps, list);
  })();
  const all: [string, Project][] = [...Object.entries(MIXED), [MOTION_NAME, CELLS[MOTION_NAME]], ['with logic', both], ...Object.entries(EXAMPLES).map(([name, p]): [string, Project] => [name, asCircuit(p)])];

  test.each(all)('%s: the drawing connects exactly the pins it should', (_, project) => {
    expect(boardProblem(project)).toBeNull();
    const board = makeCircuitBoard(project), read = readNetlist(circuitToEasyEda(board));
    expect(pinSets([...read.parts].map(([ref, q]) => [ref, q.pins]))).toEqual(pinSets(pinsOf(board.parts)));
    const alone = [...read.nets].filter(([, pins]) => pins.length === 1).map(([, pins]) => pins[0]);
    expect(alone.sort()).toEqual([...read.open].sort());
    for (const net of ['GND', '+12V', '-12V']) expect(read.nets.has(net)).toBe(true);
  });
  test.each(Object.entries(EXAMPLES))('%s has the same board as its block diagram', (_, p) => {
    const a = makeBoard(p), b = makeCircuitBoard(asCircuit(p)), inputs = new Set(b.headers.filter((h) => h.title === 'Inputs').flatMap((h) => h.signals.map((x) => x.net)));
    // A drawn circuit holds an open input at ground through a resistor, which a block diagram does not have.
    const list = b.parts.filter((q) => q.kind !== 'J' && !(q.kind === 'R' && q.pins[2] === 'GND' && inputs.has(q.pins[1]))), first = a.parts.filter((q) => q.kind !== 'J');
    expect(b.parts.filter((q) => q.kind !== 'J').length - list.length).toBe(inputs.size);
    let r = 0;
    const named = list.map((q) => (q.kind === 'R' && /^R\d/.test(q.ref) ? { ...q, ref: `R${++r}` } : q));
    expect(pinSets(pinsOf(named))).toEqual(pinSets(pinsOf(first)));
    expect(named.map((q) => [q.ref, q.part.lcsc])).toEqual(first.map((q) => [q.ref, q.part.lcsc]));
  });
  test('each LED has its anode on the pin that the EasyEDA library gives for its colour', () => {
    // Read from the library: the pin named A of C2286, C2287, C12624, C2288 and C2290.
    const anodes = { red: '1', yellow: '1', green: '2', blue: '2', white: '1' } as const;
    for (const colour of Object.keys(LEDS) as LedColour[]) {
      const project = withParts(lamps, parts(lamps).map((q) => (q.id === 'D3' ? { ...q, colour } as Part : q))), board = makeCircuitBoard(project), d3 = part(project, 'D3'), led = board.drawn.get('D3') as Placed;
      expect(led.pins[anodes[colour]]).toBe(board.net(d3.from));
      expect(Object.values(led.pins)).toContain(board.net(d3.to));
      expect(led.part.value.toLowerCase()).toContain(colour);
    }
  });
  test('supplies, connectors and warnings', () => {
    const plain = makeCircuitBoard(lamps), more = makeCircuitBoard(both), text = more.notes.join('\n');
    // The drawn 12 V is the supply of the blocks, so the board has one power connector.
    expect(plain.net(part(lamps, 'V1').from)).toBe('+12V');
    expect(plain.supply).toBeNull();
    expect(plain.headers.map((h) => [h.title, h.signals.map((x) => x.name)])).toEqual([['Inputs', ['Stimulus']], ['Outputs', ['Drive level']]]);
    expect(plain.notes.join('\n')).toMatch(/takes Stimulus, which is a signal of up to ±10 V/);
    expect(plain.notes.join('\n')).not.toMatch(/logic|damaged|may clip/);
    // The 5 V from outside and that of the reset switches are different nets.
    expect(more.supply!.header.pins[1]).toBe('+5V');
    expect(more.blocks!.control!.regulator.pins[1]).toBe('+5V_RESET');
    expect(text).toMatch(/Drive level can reach ±10 V or more, and G1 takes 0 V to 5 V/);
    expect(text).toMatch(/two supplies: ±12 V for the blocks, and 5 V/);
    expect(new Set(schematicCircuit(both.schematic!).circuit.elements.map((e) => e.id)).size).toBe(schematicCircuit(both.schematic!).circuit.elements.length);
  });
});
