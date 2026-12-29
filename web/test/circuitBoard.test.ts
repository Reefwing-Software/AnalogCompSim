import { readFile, writeFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { type PrimitiveElement, loadEngine } from '../../engine/js/engine.mjs';
import { partsCsv, partsList } from '../src/board';
import { type CircuitBoard, OPEN, boardProblem, makeCircuitBoard } from '../src/circuitBoard';
import { circuitToEasyEda } from '../src/easyedaCircuit';
import { openFalstad } from '../src/falstad';
import { CELLS, EDGES_NAME } from '../src/cells';
import { CROSSBARS } from '../src/crossbar';
import { MEMORY, MEMORY_NAME, NETWORKS, XOR_NAME } from '../src/networks';
import { NEURAL } from '../src/neurons';
import { type Project, emptyProject } from '../src/project';
import { REFLEXES } from '../src/reflexes';
import { LEDS, type LedColour, MOSFETS, type Part, ends, ledModel, netsOf, opAmpModel, railWave, schematicCircuit, titleOf } from '../src/schematic';
import { LED_PARTS, MULTIPLIER } from '../src/parts';
import stocked from '../src/stock.json';
import { addPart, drawWire, movePart, removePart, reshape, swapped, turned } from '../src/wiring';
import { readNetlist } from './netlist';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const dollar = '$ 1 0.000005 10 50 5 43\n';

/** Gates that need several chips, a buffer, a crossing, a slanted wire, an input with nothing on it and a label to name one. */
const awkward = openFalstad(`${dollar}L 0 0 -32 0 0 1 false 5 0
L 0 32 -32 32 0 0 false 5 0
L 0 64 -32 64 0 1 false 5 0
w 0 0 64 0 0
w 0 32 64 16 0
w 0 64 64 64 0
w 64 64 64 32 0
151 64 16 160 16 0 3 0 5
207 160 16 200 16 4 NAND3
154 64 112 160 112 0 3 0 5
w 64 96 32 96 0
w 32 96 32 0 0
w 64 112 0 112 0
w 0 112 0 64 0
207 64 128 40 128 4 spare~\`in
207 160 112 200 112 4 XOR3
150 64 200 160 200 0 1 0 5
w 64 200 -64 200 0
w -64 200 -64 32 0
w -64 32 0 32 0
207 160 200 200 200 4 same
153 224 200 320 200 0 2 0 5
w 160 200 224 192 0
207 320 200 360 200 4 NOR
`, 'Awkward ~^^`#@$');
const analog = openFalstad(`${dollar}R 0 0 0 -32 0 0 40 5 0 0 0.5
r 0 0 0 80 0 12345
t 64 80 128 80 0 -1 0 0 150 default
w 0 80 64 80 0
c 0 80 0 160 0 4.7e-8 0 0
g 0 160 0 176 0 0
w 0 0 128 0 0
w 128 0 128 64 0
r 128 96 128 160 0 220
g 128 160 128 176 0 0
O 128 96 200 96 0 0
s 200 0 200 80 0 1 false Mode~1
w 128 0 200 0 0
r 200 80 200 160 0 1000
g 200 160 200 176 0 0
165 320 0 368 0 0 0
w 320 32 260 32 0
w 260 32 260 0 0
w 260 0 200 0 0
w 384 -32 384 0 0
w 384 -32 260 -32 0
w 260 -32 260 0 0
`, 'Analog');
/** A decoder with an output that nothing uses, a net on two outputs of its own, and gates with three and four inputs that share chips. */
const decoder: Project = (() => {
  const parts: Part[] = [{ id: 'U1', type: 'decoder', high: 5, from: [0, 0], to: [96, 112] }];
  const chip = ends(parts[0]), join = (from: [number, number], to: [number, number]) => parts.push({ id: `W${parts.length}`, type: 'wire', from, to });
  const name = (text: string, [x, y]: [number, number], dx: number) => parts.push({ id: `N${parts.length}`, type: 'label', name: text, from: [x, y], to: [x + dx, y] });
  ['A0', 'A1', 'A2', 'E'].forEach((text, i) => parts.push({ id: text, type: 'input', name: text, on: false, high: 5, low: 0, from: chip[i], to: [chip[i][0] - 32, chip[i][1]] } as Part));
  for (const k of [0, 1, 2, 3, 5, 6, 7]) name(`Y${k}`, chip[4 + k], 32);
  [3, 4, 4, 3, 3].forEach((inputs, k) => {
    const gate: Part = { id: `G${k}`, type: 'gate', kind: 'and', invert: true, inputs, pitch: 16, high: 5, from: [240, 100 * k], to: [336, 100 * k] };
    parts.push(gate);
    ends(gate).slice(0, inputs).forEach((at, i) => name(`Y${[0, 1, 2, 3, 5, 6, 7][(i * 2 + k) % 7]}`, at, -32));
    name(`Z${k}`, gate.to, 32);
  });
  join([336, 0], [336, 24]);
  return { ...emptyProject(), name: 'Decoder', schematic: { parts } };
})();
const PWM = REFLEXES['PWM generator'];
/** The PWM generator with a MOSFET of either channel in place of its transistor, as the editor makes it. */
const withMosfet = (pChannel: boolean): Project => {
  const { parts } = PWM.schematic!, q = parts.find((p) => p.type === 'transistor')!;
  return { ...PWM, schematic: { parts: reshape(parts, q.id, swapped({ ...q, pnp: pChannel, mirror: pChannel })) } };
};
/** One op amp as a follower, turned each way and with its inputs exchanged. Three of them leave one in a chip that nothing uses. */
const followers: Project = (() => {
  const parts: Part[] = [];
  const add = (p: object) => parts.push({ id: `P${parts.length}`, ...p } as Part);
  add({ type: 'rail', shape: 'constant', volts: 5, amplitude: 0, hertz: 1, duty: 0.5, from: [-200, 0], to: [-200, -32] });
  add({ type: 'resistor', ohms: 1000, from: [-200, 0], to: [-200, 64] });
  add({ type: 'label', name: 'IN', from: [-200, 64], to: [-168, 64] });
  add({ type: 'resistor', ohms: 1000, from: [-200, 64], to: [-200, 128] });
  add({ type: 'ground', from: [-200, 128], to: [-200, 152] });
  ([[[0, 0], [96, 0], false], [[400, 0], [400, 96], true], [[800, 0], [704, 0], false]] as const).forEach(([from, to, mirror], k) => {
    const p = { id: `U${k}`, type: 'opamp', high: 5, mirror, from: [...from], to: [...to] } as Part, at = ends(p);
    parts.push(p);
    at.forEach((e, i) => add({ type: 'label', name: i ? `OUT${k}` : 'IN', from: e, to: [e[0] - 32, e[1]] }));
  });
  return { ...emptyProject(), name: 'Followers', schematic: { parts } };
})();
const all: [string, Project][] = [...Object.entries(REFLEXES), ...Object.entries(NEURAL), ...Object.entries(CROSSBARS), ...Object.entries(NETWORKS).filter(([, p]) => p.schematic), [EDGES_NAME, CELLS[EDGES_NAME]], ['followers', followers], ['PWM with a MOSFET', withMosfet(false)], ['PWM with a P-channel MOSFET', withMosfet(true)], ['gates in several chips', awkward], ['a decoder', decoder], ['analog parts', analog]];
const s = (p: Project) => p.schematic!;

/** The nets of a board as sets of pins, whatever they are called. */
const pinSets = (pins: Iterable<[string, Record<string, string>]>) => {
  const nets = new Map<string, string[]>();
  for (const [ref, map] of pins) for (const [pin, net] of Object.entries(map)) nets.set(net, [...(nets.get(net) ?? []), `${ref}.${pin}`]);
  return [...nets.values()].map((n) => n.sort().join(' ')).sort();
};

// What each part does, from its data sheet. This does not use the tables that the board is made with.
const quad = { and: [1, 2, 3, 4, 5, 6, 9, 10, 8, 12, 13, 11], nor: [2, 3, 1, 5, 6, 4, 8, 9, 10, 11, 12, 13] };
const CHIPS: Record<string, { kind: 'and' | 'or' | 'xor'; invert: boolean; pins: number[]; each: number }> = {
  '74HC04': { kind: 'and', invert: true, pins: [1, 2, 3, 4, 5, 6, 9, 8, 11, 10, 13, 12], each: 2 },
  '74HC08': { kind: 'and', invert: false, pins: quad.and, each: 3 }, '74HC32': { kind: 'or', invert: false, pins: quad.and, each: 3 },
  '74HC86': { kind: 'xor', invert: false, pins: quad.and, each: 3 }, '74HC00': { kind: 'and', invert: true, pins: quad.and, each: 3 },
  '74HC10': { kind: 'and', invert: true, pins: [1, 2, 13, 12, 3, 4, 5, 6, 9, 10, 11, 8], each: 4 },
  '74HC20': { kind: 'and', invert: true, pins: [1, 2, 4, 5, 6, 9, 10, 12, 13, 8], each: 5 },
  '74HC02': { kind: 'or', invert: true, pins: quad.nor, each: 3 },
};
const SIZES: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, k: 1e3, M: 1e6 };
const valueOf = (text: string) => { const [, n, size] = /^([\d.]+)([pnukM]?)[FΩ]$/.exec(text)!; return Number(n) * (SIZES[size] ?? 1); };

/** Builds the circuit that a file describes, with the inputs, switches and potentiometer as they are in the project. */
function rebuild(project: Project, board: CircuitBoard) {
  const { parts } = readNetlist(circuitToEasyEda(board)), elements: PrimitiveElement[] = [], node = (net: string) => (net === 'GND' ? 'gnd' : net);
  if (board.supplyNet) elements.push({ id: 'supply', type: 'voltage', nodes: [node(board.supplyNet), 'gnd'], wave: { kind: 'dc', offset: 5 } });
  const drive = new Map<string, string>(), seen = new Set<string>(), nets = netsOf(s(project));
  for (const q of s(project).parts) if ((q.type === 'input' || (q.type === 'rail' && q.shape !== 'constant')) && !seen.has(titleOf(q, nets))) {
    seen.add(titleOf(q, nets));
    drive.set(q.id, board.net(q.from));
    elements.push({ id: q.id, type: 'voltage', nodes: [node(board.net(q.from)), 'gnd'], wave: q.type === 'rail' ? railWave(q) : { kind: 'dc', offset: q.on ? q.high : q.low } });
  }
  const switches = new Map(s(project).parts.flatMap((q) => { const u = board.drawn.get(q.id); return q.type === 'switch' && u ? [['chip' in u ? `${u.chip.ref}.${u.pins[0]}` : u.ref, q] as const] : []; }));
  const settings = new Map(s(project).parts.flatMap((q) => { const u = board.drawn.get(q.id); return q.type === 'pot' && u && !('chip' in u) ? [[u.ref, q.position] as const] : []; }));
  const motor = s(project).parts.find((q) => q.type === 'motor'), driven = [...parts.values()].some((q) => q.fields.Value === 'DRV8876');
  for (const [ref, { fields, pins }] of parts) {
    const value = fields.Value, n = (pin: number) => node(pins[pin]), chip = CHIPS[value];
    if (driven && (value === 'Screw terminal' || (ref.startsWith('C') && [pins[1], pins[2]].some((p) => /^\+6V$|CPH|CPL/.test(p))))) continue; // the motors have a test of their own
    if (chip) {
      expect([pins[14], pins[7]]).toEqual(['+5V', 'GND']);
      for (let k = 0; k < chip.pins.length; k += chip.each) {
        const mine = chip.pins.slice(k, k + chip.each).map(n);
        elements.push({ id: `${ref}.${k}`, type: 'gate', kind: chip.kind, invert: chip.invert, inputs: mine.slice(0, -1), out: mine.at(-1)!, high: 5 });
      }
    } else if (value === 'DRV8876') {
      // Awake, with enable and direction as inputs, and chopping at the limit. The last pin is the pad under the chip.
      expect([3, 7, 9, 11, 15, 16, 17].map((k) => pins[k])).toEqual(['+5V', 'GND', 'GND', '+6V', 'GND', 'GND', 'GND']);
      elements.push({ id: `${ref}.n`, type: 'gate', kind: 'and', invert: true, inputs: [n(2)], out: `${ref} n`, high: 5 });
      elements.push({ id: `${ref}.1`, type: 'gate', kind: 'and', invert: false, inputs: [n(1), n(2)], out: n(8), high: 5 }, { id: `${ref}.2`, type: 'gate', kind: 'and', invert: false, inputs: [n(1), `${ref} n`], out: n(10), high: 5 });
    } else if (value === '74HC138') {
      expect([16, 8, 4, 5].map((k) => pins[k])).toEqual(['+5V', 'GND', 'GND', 'GND']);
      // An output is low when the three select pins spell its number and pin 6 is high.
      for (const [k, bit] of [[1, 1], [2, 2], [3, 4]]) elements.push({ id: `${ref}.n${bit}`, type: 'gate', kind: 'and', invert: true, inputs: [n(k)], out: `${ref} n${bit}`, high: 5 });
      [15, 14, 13, 12, 11, 10, 9, 7].forEach((pin, y) => elements.push({ id: `${ref}.${pin}`, type: 'gate', kind: 'and', invert: true, inputs: [n(6), ...[[1, 1], [2, 2], [3, 4]].map(([k, bit]) => (y & bit ? n(k) : `${ref} n${bit}`))], out: n(pin), high: 5 }));
    } else if (value === 'MCP6002') {
      expect([pins[8], pins[4]]).toEqual(['+5V', 'GND']);
      for (const [minus, plus, out] of [[2, 3, 1], [6, 5, 7]]) elements.push({ id: `${ref}.${out}`, type: 'opamp', plus: n(plus), minus: n(minus), out: n(out), model: opAmpModel(5) });
    } else if (value === 'TLC555') elements.push({ id: ref, type: 'timer', pins: [1, 2, 3, 4, 5, 6, 7, 8].map(n) });
    else if (ref.startsWith('RV')) {
      const a = settings.get(ref)!, ohms = valueOf(value);
      elements.push({ id: `${ref}a`, type: 'resistor', nodes: [n(1), n(2)], ohms: Math.max(1, ohms * a) }, { id: `${ref}b`, type: 'resistor', nodes: [n(2), n(3)], ohms: Math.max(1, ohms * (1 - a)) });
    } else if (ref.startsWith('R')) elements.push({ id: ref, type: 'resistor', nodes: [n(1), n(2)], ohms: valueOf(value) });
    else if (ref.startsWith('C')) { if (pins[1] !== '+5V' && pins[2] !== '+5V') elements.push({ id: ref, type: 'capacitor', nodes: [n(1), n(2)], farads: valueOf(value) }); }
    else if (value === '1N4148W') elements.push({ id: ref, type: 'diode', nodes: [n(2), n(1)] });
    else if (value.endsWith(' LED')) {
      const colour = (Object.keys(LEDS) as LedColour[]).find((c) => LED_PARTS[c].part.value === value)!, { anode } = LED_PARTS[colour];
      elements.push({ id: ref, type: 'diode', nodes: [n(anode === '1' ? 1 : 2), n(anode === '1' ? 2 : 1)], model: ledModel(colour) });
    } else if (value === 'SS34') elements.push({ id: ref, type: 'diode', nodes: [n(1), n(2)] });
    else if (value.startsWith('AO34')) elements.push({ id: ref, type: 'mosfet', gate: n(1), source: n(2), drain: n(3), model: { pChannel: value === 'AO3401A', ...MOSFETS[value === 'AO3401A' ? 'p' : 'n'] } });
    else if (ref.startsWith('Q')) elements.push({ id: ref, type: 'transistor', collector: n(2), base: n(1), emitter: n(3), model: { pnp: value.startsWith('BCX53'), beta: s(project).parts.find((q) => q.type === 'transistor')!.beta } });
    else if (value === 'Push button') { expect([pins[2], pins[4]]).toEqual([pins[1], pins[3]]); elements.push({ id: ref, type: 'switch', nodes: [n(1), n(3)], closed: switches.get(ref)!.closed }); }
    else if (value === 'DIP switch x4') for (const k of [1, 2, 3, 4]) { if (pins[k] !== 'GND' || pins[9 - k] !== 'GND') elements.push({ id: `${ref}.${k}`, type: 'switch', nodes: [n(k), n(9 - k)], closed: switches.get(`${ref}.${k}`)!.closed }); }
    else if (value === 'Screw terminal') { const { from: _f, to: _t, id: _i, ...rest } = motor!; elements.push({ ...rest, id: 'motor', nodes: [n(1), n(2)] }); }
    else if (switches.has(ref)) elements.push({ id: ref, type: 'switch', nodes: [n(1), n(2)], closed: switches.get(ref)!.closed });
    else if (!value.startsWith('Header')) throw new Error(`${ref} is ${value}`);
  }
  return { elements, drive, switches, parts };
}

describe('EasyEDA schematic of a drawn circuit', () => {
  test.each(all)('%s: the drawing connects exactly the pins it should', async (name, project) => {
    const board = makeCircuitBoard(project), file = circuitToEasyEda(board), read = readNetlist(file);
    if (process.env.KEEP) await writeFile(`${process.env.KEEP}/${name.replaceAll(' ', '-').toLowerCase()}.json`, file);
    expect(pinSets([...read.parts].map(([ref, q]) => [ref, q.pins]))).toEqual(pinSets(board.parts.map((q) => [q.ref, q.pins])));
    for (const q of board.parts) {
      expect(read.parts.get(q.ref)!.footprintId).toBe(q.part.footprintId);
      expect(read.parts.get(q.ref)!.fields).toMatchObject({ 'Supplier Part': q.part.lcsc, package: q.part.footprint });
    }
    // A pin that is alone on its net is marked as left open, so that the design rule check accepts it.
    const alone = [...read.nets].filter(([, pins]) => pins.length === 1).map(([, pins]) => pins[0]);
    expect(alone.sort()).toEqual([...read.open].sort());
    if (name in REFLEXES) expect(alone.sort()).toEqual(board.parts.flatMap((q) => Object.entries(q.pins).filter(([, n]) => n.startsWith(OPEN)).map(([pin]) => `${q.ref}.${pin}`)).sort());
  });

  test.each(all.filter(([, p]) => s(p).parts.some((q) => q.type === 'gate' || q.type === 'decoder') && !s(p).parts.some((q) => q.type === 'timer')))('%s: the file has the same truth table as the drawing', (_, project) => {
    const board = makeCircuitBoard(project), { elements, switches } = rebuild(project, board), nets = netsOf(s(project));
    const drivers = s(project).parts.filter((q) => q.type === 'input' || q.type === 'switch' || (q.type === 'rail' && q.shape !== 'constant'));
    const drawn = schematicCircuit(s(project)).circuit;
    for (const e of [...elements, ...drawn.elements]) if (e.type === 'voltage' && e.wave.kind === 'square') e.wave = { kind: 'dc', offset: 0 };
    const file = engine.simulate({ elements, step: 5e-6 }), original = engine.simulate(drawn);
    const outputs = s(project).parts.filter((q) => q.type === 'label' && nets.at(q.from) !== 'gnd');
    const pinOf = new Map([...switches].map(([pin, q]) => [q.id, pin]));
    let high = 0;
    for (let row = 0; row < 2 ** drivers.length; ++row) {
      drivers.forEach((q, i) => {
        const on = (row >> i) & 1;
        if (q.type === 'switch') { file.set(pinOf.get(q.id)!, 'closed', on); original.set(q.id, 'closed', on); } else { file.set(q.id, 'value', 5 * on); original.set(q.id, 'value', 5 * on); }
      });
      file.reset(); original.reset();
      for (const q of outputs) {
        const net = board.net(q.from), v = file.voltage(net === 'GND' ? 'gnd' : net);
        if (!board.headers.some((h) => h.signals.some((x) => x.net === net))) continue;
        high += v > 4 ? 1 : 0;
        expect(v > 2.5, `${q.type === 'label' && q.name}, row ${row}`).toBe(original.voltage(nets.at(q.from)!) > 2.5);
      }
    }
    expect(high).toBeGreaterThan(0);
  });

  test('the one-shot and the PWM generator in the files keep the timing of the drawings', () => {
    for (const [name, probe, press] of [['Reflex monostable', [512, 176], 'button'], ['PWM generator', [384, 208], null], ['PWM with a MOSFET', [528, 192], null]] as const) {
      const project = all.find(([n]) => n === name)![1], board = makeCircuitBoard(project), { elements, switches, parts } = rebuild(project, board);
      const timer = [...parts.values()].find((q) => q.fields.Value === 'TLC555')!;
      const drawn = schematicCircuit(s(project)).circuit, nets = netsOf(s(project)), button = [...switches][0];
      const run = (e: typeof drawn, id: string | null, node: string) => {
        const sim = engine.simulate(e), samples = { samples: 1000, stride: 4, probes: [node] };
        const parts = [sim.run(samples)];
        if (id && press) { sim.set(id, 'closed', 1); parts.push(sim.run({ ...samples, samples: 50 })); sim.set(id, 'closed', 0); parts.push(sim.run(samples)); }
        const v = parts.flatMap((x) => [...x].filter((_, i) => i % 2)), edges = v.flatMap((x, i) => (i && x > 2.5 !== v[i - 1] > 2.5 ? [i] : []));
        return edges;
      };
      const a = run({ elements, step: drawn.step }, button?.[0] ?? null, name === 'PWM with a MOSFET' ? [...parts.values()].find((q) => q.fields.Value === 'Screw terminal')!.pins[2] : timer.pins[3]), b = run(drawn, button?.[1].id ?? null, nets.at([...probe])!);
      expect(a.length, name).toBeGreaterThanOrEqual(2);
      expect(a.length).toBe(b.length);
      // Edges agree to 40 µs. The motor diode differs, but it does not affect the timer.
      a.forEach((at, i) => expect(Math.abs(at - b[i])).toBeLessThanOrEqual(2));
    }
  });
});

describe.each([
  ['Reflex shield', { '74HC04': 3, '74HC08': 13, '74HC32': 5 }],
  ['Compact reflex shield', { '74HC138': 4, '74HC20': 2, '74HC10': 1, '74HC02': 1 }],
  ['Reflex shield with motor drivers', { '74HC138': 4, '74HC20': 2, '74HC10': 1, '74HC02': 1, DRV8876: 4, 'Screw terminal': 5 }],
])('%s as one board', (title, chips) => {
  const project = REFLEXES[title], board = makeCircuitBoard(project);
  test('the file behaves as the drawing does while sensors come and go', () => {
    const { elements, switches } = rebuild(project, board), drawn = schematicCircuit(s(project)).circuit, nets = netsOf(s(project));
    const names = ['ENABLE_1', 'ENABLE_4', title === 'Reflex shield' ? 'FREEZE_REQ' : 'nFREEZE', 'AVOID_L_REQ', 'AVOID_R_REQ', 'APP_L_REQ', 'APP_R_REQ', 'PWM', 'EN_L', 'DIR_L', 'EN_R', 'DIR_R'];
    const label = (name: string) => s(project).parts.find((q) => q.type === 'label' && q.name === name)!.from;
    const file = engine.simulate({ elements, step: drawn.step }), original = engine.simulate(drawn), seen = new Set<string>();
    const all = [...switches].map(([pin, q]) => ({ pin, id: q.id, name: q.name, closed: q.closed }));
    expect(all).toHaveLength(20);
    let seed = 3;
    const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let k = 0; k < 120; ++k) {
      const sensor = `SENSOR_${1 + random(4)}`, one = random(3) ? all.find((q) => q.name === sensor)! : all[random(all.length)];
      one.closed = !one.closed;
      file.set(one.pin, 'closed', Number(one.closed)); original.set(one.id, 'closed', Number(one.closed));
      const samples = 200 + random(400);
      file.run({ samples: 1, stride: samples, probes: [] }); original.run({ samples: 1, stride: samples, probes: [] });
      // An edge of a timer can fall a few steps apart in the two, because capacitors stand beside other nets.
      const levels = names.map((name) => [file.voltage(board.net(label(name))) > 2.5, original.voltage(nets.at(label(name))!) > 2.5] as const);
      expect(levels.map(([a]) => a), `step ${k}`).toEqual(levels.map(([, b]) => b));
      levels.forEach(([a], i) => seen.add(`${names[i]} ${a}`));
    }
    expect([...seen].sort()).toEqual(names.flatMap((n) => [`${n} false`, `${n} true`]).sort());
  }, 30_000);
  test('sensors, motors and power have connectors, and what joins the sheets has none', () => {
    expect(board.headers.map((h) => [h.title, h.signals.map((x) => x.name)])).toEqual([title.endsWith('drivers') ? ['Status', ['nFAULT']] : ['Outputs', ['EN_L', 'DIR_L', 'EN_R', 'DIR_R']]]);
    expect(board.notes.join('\n')).toMatch(/SENSOR_1, SENSOR_2, SENSOR_3 and SENSOR_4 connect to the headers J1, J2, J3 and J4\./);
    // The timing capacitors are small enough for pin 7 of the timers.
    expect(board.notes.filter((n) => /pin 7/.test(n))).toEqual([]);
    const values = new Map(partsList(board).map((l) => [l.part.value, l.refs.length]));
    expect(Object.fromEntries([...values].filter(([v]) => /^74HC|TLC|DRV|switch|button|terminal/.test(v)))).toEqual({ TLC555: 5, 'DIP switch x4': 4, ...chips });
  });
  test('each nerve has a DIP switch of its own', () => {
    for (let n = 1; n <= 4; ++n) {
      const units = s(project).parts.flatMap((q) => { const u = board.drawn.get(q.id); return q.type === 'switch' && !q.offBoard && q.name.endsWith(`_${n}`) && u && 'chip' in u ? [u.chip.ref] : []; });
      expect(units).toEqual(Array(4).fill(`SW${n}`));
    }
  });
});

describe('motor drivers on a board', () => {
  const project = REFLEXES['Reflex shield with motor drivers'], board = makeCircuitBoard(project), { parts } = readNetlist(circuitToEasyEda(board));
  const list = [...parts.values()], on = (net: string, value: RegExp) => list.filter((q) => value.test(q.fields.Value) && Object.values(q.pins).includes(net));
  test('each driver has one motor, its own sides and the parts that the data sheet asks for', () => {
    const drivers = list.filter((q) => q.fields.Value === 'DRV8876');
    expect(drivers.map((q) => [q.pins[1], q.pins[2]])).toEqual([['EN_L', 'DIR_L'], ['EN_L', 'DIR_L'], ['EN_L', 'DIR_R'], ['EN_L', 'DIR_R']]); // EN_R is the same net as EN_L
    for (const { pins } of drivers) {
      const [terminal, ...others] = on(pins[8], /Screw/);
      expect(others).toEqual([]);
      expect([terminal.pins[1], terminal.pins[2]]).toEqual([pins[8], pins[10]]);
      expect(on(pins[12], /^100nF$/).map((q) => Object.values(q.pins).sort())).toEqual([[pins[11], pins[12]].sort()]);
      expect(on(pins[13], /^22nF$/).map((q) => Object.values(q.pins).sort())).toEqual([[pins[13], pins[14]].sort()]);
      // 2.5 V at VREF and 1 mA for each ampere.
      const [set] = on(pins[6], /Ω$/);
      expect(Object.values(set.pins)).toContain('GND');
      expect(2.5 / valueOf(set.fields.Value) / 1e-3).toBeCloseTo(1.5, 1);
    }
    expect(on('VREF', /Ω$/).map((q) => q.fields.Value)).toEqual(['10kΩ', '10kΩ']);
    expect(on('+6V', /^100nF$/)).toHaveLength(8);
  });
  test('the motor supply has its own terminal and reservoir, with the right polarity', () => {
    expect(on('+6V', /Screw/).map((q) => q.pins)).toEqual([{ 1: '+6V', 2: 'GND' }]);
    expect(on('+6V', /^100uF$/).map((q) => q.pins)).toEqual([{ 1: '+6V', 2: 'GND' }]);
    expect(board.notes.join('\n')).toMatch(/hold their motors to 1\.5 A\. A stalled motor would draw 2\.1 A/);
  });
  test('refuses a motor supply that the driver cannot take, and one that also feeds logic', () => {
    const volts = (v: number): Project => ({ ...project, schematic: { parts: s(project).parts.map((p): Part => (p.type === 'rail' && p.volts === 6 ? { ...p, volts: v } : p)) } });
    expect(boardProblem(volts(12))).toBeNull();
    expect(boardProblem(volts(3))).toMatch(/4\.5 V to 28 V/);
    const rail = s(project).parts.find((p) => p.type === 'rail' && p.volts === 6)!;
    const loaded: Project = { ...project, schematic: { parts: [...s(project).parts, { id: 'R99', type: 'resistor', ohms: 1e3, from: rail.from, to: [rail.from[0], rail.from[1] + 64] }] } };
    expect(boardProblem(loaded)).toMatch(/one supply/);
    // At the voltage of the logic it is still a supply of its own.
    const same = makeCircuitBoard(volts(5));
    expect(same.motorSupplies.map(({ header }) => header.pins[1])).toEqual(['VMOTOR']);
  });
});

describe('circuits with op amps', () => {
  test.each(Object.entries(NEURAL))('%s: the board fires when the drawing does', (_, project) => {
    const board = makeCircuitBoard(project), { elements } = rebuild(project, board), { circuit } = schematicCircuit(s(project)), names = project.probes.filter((n) => n.startsWith('SPIKE'));
    const times = (list: PrimitiveElement[], nets: string[]) => {
      // The slow capacitors of the rhythm start nearly full, so that it begins at once.
      for (const e of list) if (e.type === 'capacitor' && e.farads === 4.7e-6) e.initial = e.nodes.includes('DRIVE_A') ? 3 : 2.6;
      const sim = engine.simulate({ elements: list, step: circuit.step }), v = sim.run({ samples: 5000, stride: Math.round(50e-6 / circuit.step!), probes: nets }), w = nets.length + 1;
      sim.dispose();
      return nets.map((_, k) => Array.from({ length: 4999 }, (_, i) => i + 1).filter((i) => v[(i - 1) * w + k + 1] < 2.5 && v[i * w + k + 1] >= 2.5).map((i) => v[i * w]));
    };
    const file = times(elements, names), drawn = times(circuit.elements, names);
    expect(drawn.flat().length).toBeGreaterThan(3);
    expect(file.map((x) => x.length)).toEqual(drawn.map((x) => x.length));
    file.forEach((x, k) => x.forEach((t, i) => expect(Math.abs(t - drawn[k][i])).toBeLessThan(1e-3)));
  });
  test.each(Object.entries(CROSSBARS))('%s: the board gives the outputs of the drawing', (_, project) => {
    const { elements } = rebuild(project, makeCircuitBoard(project)), sims = [elements, schematicCircuit(s(project)).circuit.elements].map((list) => engine.simulate({ elements: list, step: 5e-6 }));
    for (const sim of sims) sim.run({ samples: 1, stride: 400, probes: [] });
    for (const n of project.probes) expect(Math.abs(sims[0].voltage(n) - sims[1].voltage(n)), n).toBeLessThan(0.01);
    expect(new Set(project.probes.map((n) => sims[0].voltage(n).toFixed(1))).size).toBeGreaterThan(1);
  });
  test.each([[XOR_NAME, 1e-3], [MEMORY_NAME, 0.05], [MEMORY_NAME, 0.9 / MEMORY.hertz], [EDGES_NAME, 1e-3]])('%s: the board gives the outputs of the drawing after %d s', (name, seconds) => {
    const project = { ...NETWORKS, ...CELLS }[name], { elements } = rebuild(project, makeCircuitBoard(project)), sims = [elements, schematicCircuit(s(project)).circuit.elements].map((list) => engine.simulate({ elements: list, step: 5e-6 }));
    for (const sim of sims) sim.run({ samples: 1, stride: Math.round(seconds / 5e-6), probes: [] });
    for (const n of project.probes) expect(Math.abs(sims[0].voltage(n) - sims[1].voltage(n)), n).toBeLessThan(0.01);
    expect(new Set(project.probes.map((n) => sims[0].voltage(n).toFixed(0))).size).toBeGreaterThan(1);
  });
  test('an op amp follows its input each way round, and one that nothing uses stays low', () => {
    const board = makeCircuitBoard(followers), { elements } = rebuild(followers, board), file = engine.simulate({ elements, step: 5e-6 }), drawn = engine.simulate(schematicCircuit(s(followers)).circuit);
    for (const sim of [file, drawn]) { sim.run({ samples: 200, stride: 1, probes: [] }); for (const k of [0, 1, 2]) expect(Math.abs(sim.voltage(`OUT${k}`) - sim.voltage('IN'))).toBeLessThan(0.01); }
    const last = [...readNetlist(circuitToEasyEda(board)).parts.values()].filter((q) => q.fields.Value === 'MCP6002').at(-1)!;
    expect([last.pins[5], last.pins[6]]).toEqual(['GND', '+5V']);
  });
});

describe('circuits that were edited', () => {
  test('any of them exports, and connects the pins it should', () => {
    let seed = 7, count = 0;
    const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const step = () => (random(9) - 4) * 8;
    for (const [name, { schematic }] of Object.entries({ ...REFLEXES, ...NEURAL, [XOR_NAME]: NETWORKS[XOR_NAME], [MEMORY_NAME]: NETWORKS[MEMORY_NAME] })) for (let round = 0; round < (name.includes('shield') ? 2 : 12); ++round) {
      let { parts } = schematic!;
      for (let k = 0; k < 8; ++k) {
        const p = parts[random(parts.length)], q = parts[random(parts.length)], what = random(6);
        parts = what === 0 ? removePart(parts, p.id) : what === 1 ? addPart(parts, (['resistor', 'capacitor', 'gate', 'nmos', 'switch', 'label', 'opamp'] as const)[random(7)], p.from).parts
          : what === 2 ? drawWire(parts, p.from, q.from) : what === 3 ? reshape(parts, p.id, turned(p)) : movePart(parts, p.id, step(), step());
      }
      const project: Project = { ...emptyProject(), name, schematic: { parts } };
      if (boardProblem(project)) continue;
      ++count;
      const board = makeCircuitBoard(project), read = readNetlist(circuitToEasyEda(board));
      expect(pinSets([...read.parts].map(([ref, x]) => [ref, x.pins])), `${name}, round ${round}`).toEqual(pinSets(board.parts.map((x) => [x.ref, x.pins])));
    }
    expect(count).toBeGreaterThan(50);
  }, 30_000);
});

describe('board of a drawn circuit', () => {
  const board = (name: string) => makeCircuitBoard(REFLEXES[name]), values = (b: CircuitBoard) => partsList(b).map((l) => [l.part.value, l.refs.length]);
  test('uses only parts that were in stock', () => {
    for (const [, project] of all) for (const { part } of partsList(makeCircuitBoard(project))) expect(part.stock, part.mpn).toBeGreaterThanOrEqual(1000);
    // The AD633 belongs to block diagrams, and LCSC never holds many.
    expect(Object.entries(stocked.stock).filter(([lcsc, n]) => n < 1000 && lcsc !== MULTIPLIER.lcsc)).toEqual([]);
  });
  test('packs gates and switches into as few chips as they fit', () => {
    expect(values(board('Reflex classification'))).toEqual(expect.arrayContaining([['DIP switch x4', 1], ['74HC04', 1], ['74HC08', 1]]));
    expect(values(board('Reflex bus'))).toEqual(expect.arrayContaining([['74HC08', 2]]));
    expect(values(board('Motor arbitration'))).toEqual(expect.arrayContaining([['74HC04', 1], ['74HC08', 1], ['74HC32', 1]]));
  });
  test('gives every input and output a pin on a connector', () => {
    const { headers } = board('H-bridge driver');
    expect(headers.map((h) => [h.title, h.signals.map((x) => x.name)])).toEqual([
      ['Inputs', ['PWM', 'FREEZE_REQ', 'MOVE_ANY', 'DIR_L_avoid', 'AVOID_ANY', 'APP_ANY', 'DIR_L_app']], ['Outputs', ['ENABLE', 'DIR_L']]]);
    // A label on the same net as an input is still an output of the drawing.
    expect(board('Motor arbitration').headers[1].signals.map((x) => x.name)).toContain('DIR_L_app');
  });
  test('warns about what the simulation cannot show', () => {
    expect(board('PWM generator').notes.join('\n')).toMatch(/passes at most 0\.4 A.*5\.0 A when stalled.*up to 2\.0 W/);
    expect(makeCircuitBoard(withMosfet(false)).notes.join('\n')).toMatch(/5\.0 A when stalled, and Q1 \(AO3400A\) carries 4\.7 A/);
    expect(board('PWM generator').notes.join('\n')).toMatch(/Set RV1 \(Resistance\) to 52%/);
    expect(board('Reflex monostable').notes.join('\n')).toMatch(/C\d+ \(10 µF\) empties straight through pin 7/);
    expect(makeCircuitBoard(analog).notes.join('\n')).not.toMatch(/not in the parts list/);
  });
  test('says why a circuit cannot be exported', () => {
    const one = (line: string) => boardProblem(openFalstad(`${dollar}${line}`, 'x'));
    expect(one('R 0 0 0 -32 0 0 40 12 0 0 0.5\nr 0 0 0 80 0 1000\n')).toMatch(/one supply from 3 V to 6 V.*12 V/);
    expect(one('R 0 0 0 -32 0 0 40 5 0 0 0.5\nr 0 0 40 80 0 1000\n')).toMatch(/R1 is drawn at an angle/);
    expect(one('R 0 0 0 -32 0 0 40 5 0 0 0.5\nw 0 0 0 80 0\n')).toMatch(/no parts/);
    expect(boardProblem(emptyProject())).toMatch(/Add a block/);
    for (const p of Object.values(REFLEXES)) expect(boardProblem(p)).toBeNull();
  });
  test('the parts list names each part once', () => {
    const rows = partsCsv(board('Reflex bus')).trim().split('\r\n');
    expect(rows.find((r) => r.includes('74HC08'))).toBe('"74HC08","U1,U2","SOIC-14_L8.7-W3.9-P1.27-LS6.0-BL","C337768","2","Texas Instruments SN74HC08DR"');
  });
});
