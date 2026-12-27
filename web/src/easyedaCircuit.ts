// Writes a circuit drawn part by part as an EasyEDA schematic that keeps the layout of the drawing. What the drawing does
// not show, such as the supply, connectors and spare gates, goes below it and is joined by net names.
import { GND, type Placed } from './board';
import { type CircuitBoard, DECODER_PINS, type LogicUnit, type Unit } from './circuitBoard';
import { LEFT, type Sheet, type Side, type XY, documentOf, drawBlocks, heading } from './easyeda';
import { BLOCKS } from './block';
import { BLOCK_PORTS, DECODER, DRIVER, type Part, type PartOf, ends, lengthOf, offset } from './schematic';

type At = [number, number];
/** The grid of the drawing is 8 units, and that of EasyEDA is 5. */
const SCALE = 1.25, TOP = 110, GRID = 5, PIN = 10;
const same = ([a, b]: XY, [c, d]: XY) => a === c && b === d;
const key = (p: XY) => `${p[0]},${p[1]}`;
/** Whether a point is on a level or upright line. */
const on = ([x, y]: XY, [a, b]: XY, [c, d]: XY) => (a === c ? x === a && (y - b) * (y - d) <= 0 : b === d && y === b && (x - a) * (x - c) <= 0);

/** The symbols of parts and everything that joins them. */
class Drawing {
  /** Lines that conduct, and the net of each. */
  wires: { from: At; to: At; net: string }[] = [];
  /** Ends of pins, and whether the part is to the right. */
  pins: { at: At; net: string; right: boolean }[] = [];
  /** Places where a net has its name. */
  named: { at: At; net: string }[] = [];
  readonly s: Sheet;
  constructor(s: Sheet) { this.s = s; }

  wire(from: At, to: At, net: string) { if (!same(from, to)) this.wires.push({ from, to, net }); }
  name(at: At, net: string, anchor: 'start' | 'end' = 'start') { this.s.net(...at, net, anchor); this.named.push({ at, net }); }
  /** A pin from `at` to the body `room` away. A length of wire comes first if there is space for it. */
  lead(pin: string, at: At, body: At, net: string, options: { shown?: boolean; name?: string } = {}): string {
    const room = Math.hypot(body[0] - at[0], body[1] - at[1]), wire = Math.max(0, Math.floor((room - PIN) / GRID) * GRID);
    const [dx, dy] = [(body[0] - at[0]) / room, (body[1] - at[1]) / room], start: At = [at[0] + dx * wire, at[1] + dy * wire];
    const side: Side = dx > 0 ? 'left' : dx < 0 ? 'right' : dy > 0 ? 'top' : 'bottom';
    this.wire(at, start, net);
    this.pins.push({ at: start, net, right: dx > 0 });
    return this.s.pin(pin, ...start, side, { ...options, length: room - wire });
  }

  /** Joins what is drawn: wires that would touch another net are replaced by net names, and every net is named wherever it is in pieces. */
  finish(board: CircuitBoard) {
    const { s } = this;
    // A pin that is alone on its net is marked as open, and whatever wire it had goes.
    const uses = new Map<string, number>();
    for (const q of board.parts) for (const n of Object.values(q.pins)) uses.set(n, (uses.get(n) ?? 0) + 1);
    const lonely = this.pins.filter((p) => uses.get(p.net) === 1);
    for (const p of lonely) s.open(...p.at);
    const without = <T extends { net: string }>(list: T[]) => list.filter((x) => !lonely.some((p) => p.net === x.net));
    [this.wires, this.pins] = [without(this.wires), without(this.pins)];

    const touch = (w: Drawing['wires'][number], v: Drawing['wires'][number]) => on(v.from, w.from, w.to) || on(v.to, w.from, w.to);
    const clear = (w: Drawing['wires'][number]) => (w.from[0] === w.to[0] || w.from[1] === w.to[1])
      && !this.wires.some((v) => v.net !== w.net && touch(w, v)) && ![...this.pins, ...this.named, ...lonely].some((q) => q.net !== w.net && on(q.at, w.from, w.to));
    const kept = this.wires.filter(clear), loose = this.wires.filter((w) => !kept.includes(w));
    const points = new Map<string, { at: At; net: string }>();
    for (const p of [...this.pins, ...this.named, ...this.wires.flatMap((w) => [{ at: w.from, net: w.net }, { at: w.to, net: w.net }])]) {
      const other = points.get(key(p.at));
      if (other && other.net !== p.net) throw new Error('Two parts of this drawing touch without being joined, so it cannot be exported.');
      points.set(key(p.at), p);
    }
    for (const w of kept) s.wire(w.from, w.to);

    const parent = new Map([...points.keys()].map((k) => [k, k]));
    const find = (k: string): string => (parent.get(k) === k ? k : find(parent.get(k)!));
    for (const w of kept) for (const [k, p] of points) if (on(p.at, w.from, w.to)) parent.set(find(k), find(key(w.from)));
    const pieces = new Map<string, Set<string>>(), elsewhere = new Set<string>();
    for (const [k, p] of points) pieces.set(p.net, (pieces.get(p.net) ?? new Set()).add(find(k)));
    // Pins that this drawing does not hold are drawn below it and find their net by name.
    for (const n of uses.keys()) if (this.pins.filter((p) => p.net === n).length < uses.get(n)!) elsewhere.add(n);
    const done = new Set(this.named.map((n) => find(key(n.at))));
    // Pins that meet with no wire between them are named too.
    const wired = new Set(kept.flatMap((w) => [key(w.from), key(w.to)])), meeting = new Set(this.pins.map((p) => key(p.at)).filter((k, i, list) => list.indexOf(k) !== i && !wired.has(k)));
    const alive = new Set(this.pins.map((p) => find(key(p.at))));
    /** Names a piece once. The text goes to the left of a wire or part that is on the right. */
    const tag = (at: At, net: string) => {
      const root = find(key(at));
      if (done.has(root) || !alive.has(root)) return;
      done.add(root);
      const right = kept.some((w) => (same(w.from, at) && w.to[0] > at[0]) || (same(w.to, at) && w.from[0] > at[0])) || this.pins.some((q) => same(q.at, at) && q.right);
      s.net(...at, net, right ? 'end' : 'start');
    };
    // The ends of a wire that was left out are the clearest places for a name.
    for (const w of loose) { tag(w.from, w.net); tag(w.to, w.net); }
    for (const [k, p] of points) if (pieces.get(p.net)!.size > 1 || elsewhere.has(p.net) || meeting.has(k) || p.net === GND || p.net === board.supplyNet) tag(p.at, p.net);

    // A dot where three or more ends meet, or an end meets the middle of a wire.
    const drawnPins = this.pins.map((p) => p.at);
    for (const { at } of points.values()) {
      const wireEnds = kept.filter((w) => same(w.from, at) || same(w.to, at)).length, through = kept.filter((w) => on(at, w.from, w.to) && !same(w.from, at) && !same(w.to, at)).length;
      if (wireEnds && wireEnds + 2 * through + drawnPins.filter((q) => same(q, at)).length > 2) s.join(...at);
    }
  }
}

/** Points on a quadratic curve, for symbols that are not made of straight lines. */
const curve = (a: At, b: At, c: At) => Array.from({ length: 9 }, (_, i): At => { const t = i / 8, u = 1 - t; return [0, 1].map((k) => u * u * a[k] + 2 * u * t * b[k] + t * t * c[k]) as At; });
const arc = (x: number, r: number, from: number, to: number) => Array.from({ length: 13 }, (_, i): At => { const a = from + ((to - from) * i) / 12; return [x + r * Math.cos(a), r * Math.sin(a)]; });
const round = ([x, y]: XY): At => [Number(x.toFixed(2)), Number(y.toFixed(2))];

/** The outline of a gate whose inputs are at `inputs` and output at `to`, along the line that starts at `from`. */
function gateSymbol(d: Drawing, unit: LogicUnit, from: At, to: At, inputs: At[], nets: string[]): string[] {
  const { logic, pins } = unit, line = { from, to }, length = lengthOf(line), place = (p: XY) => round(offset(line, p[0], p[1])), s = d.s;
  const single = logic === 'not', nand = logic.startsWith('nand'), and = logic === 'and' || nand, bubble = single || nand || logic === 'nor';
  const acrossOf = (p: At) => ((p[0] - from[0]) * (to[1] - from[1]) - (p[1] - from[1]) * (to[0] - from[0])) / length;
  const h = single ? 12 : Math.max(15, 1.5 * Math.max(...inputs.map((p) => Math.abs(acrossOf(p))))), body = Math.min(length - 30, single ? 20 : 1.9 * h), start = Math.round((length - body - (bubble ? 6 : 0)) / 2 / GRID) * GRID, end = start + body;
  const back = and || single ? 0 : 0.35 * h, draw = (points: XY[]) => s.line(...points.map(place));
  const outline = single ? [[start, -h], [end, 0], [start, h], [start, -h]] as At[]
    : and ? [[start, -h] as At, ...arc(end - h, h, -Math.PI / 2, Math.PI / 2), [start, h] as At, [start, -h] as At]
      : [...curve([start, -h], [end - 0.7 * h, -h], [end, 0]), ...curve([end, 0], [end - 0.7 * h, h], [start, h]), ...curve([start, h], [start + 2 * back, 0], [start, -h])];
  return [
    draw(outline), ...(logic === 'xor' ? [draw(curve([start - 4, -h], [start - 4 + 2 * back, 0], [start - 4, h]))] : []), ...(bubble ? [draw(arc(end + 3, 3, 0, 2 * Math.PI))] : []),
    ...inputs.map((at, i) => { const across = acrossOf(at); return d.lead(pins[i], at, place([start + back * (1 - (across / h) ** 2), across]), nets[i], { shown: true }); }),
    d.lead(pins.at(-1)!, to, place([end + (bubble ? 6 : 0), 0]), nets.at(-1)!, { shown: true }),
  ];
}

/** Draws one part in its place. Returns the shapes of its symbol and where its text goes. */
function drawPart(d: Drawing, p: Exclude<Part, { type: 'wire' }>, chip: Placed | Unit | LogicUnit, at: At[], net: (i: number) => string): { symbol: string[]; text: At } {
  const { s } = d, from = at[0], to = at[1], upright = from[0] === to[0], middle: At = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], length = lengthOf({ from, to });
  const place = (along: number, across: number) => round(offset({ from, to }, along, across)), line = (...points: XY[]) => s.line(...points.map(([a, b]) => place(a, b)));
  const beside = (gap: number): At => (upright ? [middle[0] + gap, middle[1] - 2] : [middle[0] - 12, middle[1] + gap + 8]);
  /** A pin at each end of a body in the middle. */
  const leads = (body: number, pins: [string, string], shown = false) => {
    const a = (length - body) / 2;
    return [d.lead(pins[0], from, place(a, 0), net(0), { shown }), d.lead(pins[1], to, place(a + body, 0), net(1), { shown })];
  };
  const zigzag = (start: number, body: number): At[] => [[start, 0], ...Array.from({ length: 6 }, (_, i): At => [start + (body * (i + 0.5)) / 6, i % 2 ? 4 : -4]), [start + body, 0]];
  switch (p.type) {
    case 'resistor': { const body = Math.min(30, length - 20); return { symbol: [line(...zigzag((length - body) / 2, body)), ...leads(body, ['1', '2'])], text: beside(8) }; }
    case 'capacitor': { const a = length / 2 - 3; return { symbol: [line([a, -9], [a, 9]), line([a + 6, -9], [a + 6, 9]), ...leads(6, ['1', '2'])], text: beside(13) }; }
    case 'diode': {
      const a = length / 2 - 6, motor = (chip as Placed).pins[1] === net(0);
      return { symbol: [line([a, -7], [a + 12, 0], [a, 7], [a, -7]), line([a + 12, -7], [a + 12, 7]), ...leads(12, motor ? ['1', '2'] : ['2', '1'])], text: beside(11) };
    }
    case 'led': {
      const a = length / 2 - 6, anode = (chip as Placed).pins[1] === net(0) ? ['1', '2'] as [string, string] : ['2', '1'] as [string, string];
      const arrows = [0, 6].flatMap((k) => [line([a + 3 + k, -10], [a + 8 + k, -16]), line([a + 4.6 + k, -15.4], [a + 8 + k, -16], [a + 8 + k, -12.6])]);
      return { symbol: [line([a, -7], [a + 12, 0], [a, 7], [a, -7]), line([a + 12, -7], [a + 12, 7]), ...arrows, ...leads(12, anode)], text: beside(18) };
    }
    case 'motor': { const a = length / 2; return { symbol: [line(...arc(a, 18, 0, 2 * Math.PI)), s.line([middle[0] - 6, middle[1] + 6], [middle[0] - 6, middle[1] - 6], [middle[0], middle[1] + 2], [middle[0] + 6, middle[1] - 6], [middle[0] + 6, middle[1] + 6]), ...leads(36, ['1', '2'], true)], text: beside(23) }; }
    case 'switch': {
      if (p.offBoard) {
        const a = (length - 24) / 2;
        return { symbol: [line([a, -9], [a + 24, -9], [a + 24, 9], [a, 9], [a, -9]), ...leads(24, ['1', '2'], true)], text: beside(13) };
      }
      const body = Math.min(p.momentary ? 30 : 40, length - 20), a = (length - body) / 2;
      if (!p.momentary) { const { pins } = chip as Unit; return { symbol: [line([a, 0], [a + body - 4, 9]), line([a + body, 4], [a + body, 0]), ...leads(body, [pins[0], pins[1]], true)], text: beside(12) }; }
      // The second pin of each pair is beside the first, and a wire joins them.
      const stub = Math.max(0, Math.floor((a - PIN) / GRID) * GRID), second = (along: number, inner: number, pin: string, n: string) => { d.wire(place(along, 0), place(along, -10), n); d.pins.push({ at: place(along, -10), net: n, right: false }); const [q, b] = [place(along, -10), place(inner, -10)]; return s.pin(pin, ...q, b[0] > q[0] ? 'left' : b[0] < q[0] ? 'right' : b[1] > q[1] ? 'top' : 'bottom', { length: Math.abs(inner - along), shown: true }); };
      return {
        symbol: [...leads(body, ['1', '3'], true), second(stub, a, '2', net(0)), second(length - stub, a + body, '4', net(1)), line([a, 0], [a, -10]), line([a + body, 0], [a + body, -10]), line([a, 0], [a + 6, 0]), line([a + body - 6, 0], [a + body, 0]), line([a + 4, 5], [a + body - 4, 5]), line([a + body / 2, 5], [a + body / 2, 12])],
        text: upright ? [middle[0] + 20, middle[1] - 2] : [middle[0] - 12, middle[1] + 24],
      };
    }
    case 'transistor': case 'mosfet': {
      const [collector, base, emitter] = at, tip: At = [to0(p)[0] * SCALE, 0], reach = tip[0], own = { from: base, to: base };
      own.to = [(collector[0] + emitter[0]) / 2, (collector[1] + emitter[1]) / 2];
      const local = (along: number, across: number) => round(offset(own, along, across)), bar = reach - 17.5, half = 20;
      const unit = (q: At) => { const plus = local(reach, half); return same(round(q), plus) ? 1 : -1; }, side = unit(collector);
      const draw = (...points: XY[]) => s.line(...points.map(([a, b]) => local(a, b)));
      if (p.type === 'mosfet') {
        // The arrow is on the source, and points out of an N-channel part and into a P-channel one.
        const arrow: XY[] = [[-3.5, -3], [3.5, 0], [-3.5, 3]].map(([a, b]) => [bar + 10 + (p.pChannel ? -a : a), -side * 10 + b]);
        return {
          symbol: [
            draw([bar, -14], [bar, 14]), draw([bar - 4, -11], [bar - 4, 11]), draw([bar, side * 10], [reach, side * 10]), draw([bar, -side * 10], [reach, -side * 10]), draw(...arrow),
            d.lead('1', base, local(bar - 4, 0), net(1)), d.lead('3', collector, local(reach, side * 10), net(0)), d.lead('2', emitter, local(reach, -side * 10), net(2)),
          ],
          text: [Math.max(collector[0], emitter[0], base[0]) + 8, own.to[1] - 2],
        };
      }
      // The arrow is on the emitter, and points out of an NPN and into a PNP.
      const arrow: XY[] = p.pnp ? [[bar + 9, -side * 5], [bar + 2, -side * 5.9], [bar + 7, -side * 10]] : [[bar + 8, -side * 10.5], [reach - 2.5, -side * 11], [bar + 12, -side * 5]];
      return {
        symbol: [
          draw([bar, -11], [bar, 11]), draw([bar, side * 5], [reach, side * 12]), draw([bar, -side * 5], [reach, -side * 12]), draw(...arrow),
          d.lead('1', base, local(bar, 0), net(1)), d.lead('2', collector, local(reach, side * 12), net(0)), d.lead('3', emitter, local(reach, -side * 12), net(2)),
        ],
        text: [Math.max(collector[0], emitter[0], base[0]) + 8, own.to[1] - 2],
      };
    }
    case 'pot': {
      const wiper = at[2], body = Math.min(40, length - 20), a = (length - body) / 2;
      const inward: At = [middle[0] - wiper[0], middle[1] - wiper[1]], far = Math.hypot(...inward), unit: At = [inward[0] / far, inward[1] / far], point = (back: number, out = 0): At => [middle[0] - unit[0] * back - unit[1] * out, middle[1] - unit[1] * back + unit[0] * out];
      return {
        symbol: [line(...zigzag(a, body)), ...leads(body, ['1', '3'], true), s.line(point(16), point(6)), s.line(point(11, 3), point(6), point(11, -3)), d.lead('2', wiper, point(16), net(2), { shown: true })],
        text: upright ? [middle[0] + (unit[0] < 0 ? -50 : 10), middle[1] - 2] : [middle[0] + 10, middle[1] + (unit[1] < 0 ? 18 : -22)],
      };
    }
    case 'timer': return timerSymbol(d, p, at, net);
    case 'driver': return driverSymbol(d, chip as Placed, at);
    case 'opamp': {
      const { pins } = chip as Unit, side = p.mirror ? -20 : 20, own = { from: fromOf(at), to: at[2] }, put = (along: number, across: number) => round(offset(own, along, across));
      const reach = lengthOf(own), start = (reach - 56) / 2, draw = (...points: XY[]) => s.line(...points.map(([q, b]) => put(q, b)));
      return {
        symbol: [
          draw([start, 32], [start + 56, 0], [start, -32], [start, 32]), draw([start + 5, side], [start + 13, side]), draw([start + 5, -side], [start + 13, -side]), draw([start + 9, -side - 4], [start + 9, -side + 4]),
          d.lead(pins[0], at[0], put(start, -side), net(0), { shown: true }), d.lead(pins[1], at[1], put(start, side), net(1), { shown: true }), d.lead(pins[2], at[2], put(start + 56, 0), net(2), { shown: true }),
        ],
        text: own.from[1] === own.to[1] ? [(own.from[0] + own.to[0]) / 2 - 12, own.from[1] + 42] : [own.from[0] + 38, (own.from[1] + own.to[1]) / 2],
      };
    }
    case 'decoder': return decoderSymbol(d, chip as Placed, at);
    default: throw new Error(`${p.id} has no symbol.`);
  }
}
/** Midway between the inputs of an op amp. */
const fromOf = ([plus, minus]: At[]): At => [(plus[0] + minus[0]) / 2, (plus[1] + minus[1]) / 2];
/** Length of a transistor from its base to the line of its other two pins, before scaling. */
const to0 = (p: PartOf<'transistor' | 'mosfet'>): At => [lengthOf(p), 0];

function timerSymbol(d: Drawing, p: PartOf<'timer'>, at: At[], net: (i: number) => string): { symbol: string[]; text: At } {
  const { s } = d, inset = p.pitch * SCALE * 0.5, wide = 4 * p.pitch * SCALE, x = at[1][0], y = at[7][1] + p.pitch * SCALE;
  const [l, t, r, b] = [x + inset, y - inset, x + wide - inset, y + wide + inset], names = ['GND', 'TRIG', 'OUT', 'RST', 'CTRL', 'THR', 'DIS', 'VCC'];
  const symbol = [s.line([l, t], [r, t], [r, b], [l, b], [l, t])];
  at.forEach((end, i) => {
    const body: At = end[0] === x ? [l, end[1]] : end[0] === x + wide ? [r, end[1]] : [end[0], end[1] < y ? t : b];
    // A pin that the drawing leaves out is short, and carries its own name or ground.
    const hidden = (i === 0 && !p.groundPin) || (i === 3 && !p.resetPin), [dx, dy] = [Math.sign(end[0] - body[0]), Math.sign(end[1] - body[1])];
    const start: At = hidden ? [body[0] + dx * PIN, body[1] + dy * PIN] : end;
    symbol.push(d.lead(`${i + 1}`, start, body, net(i), { shown: true, name: names[i] }));
    if (hidden) d.name(start, net(i));
  });
  return { symbol, text: [x + wide / 2 - 18, y + wide / 2 - 6] };
}

function decoderSymbol(d: Drawing, chip: Placed, at: At[]): { symbol: string[]; text: At } {
  const [x, y] = at[0], wide = DECODER.width * SCALE, [l, t, r, b] = [x + 20, y - 15, x + wide - 20, y + DECODER.height * SCALE + 15];
  const symbol = [d.s.line([l, t], [r, t], [r, b], [l, b], [l, t])];
  at.forEach((end, i) => symbol.push(d.lead(DECODER_PINS[i], end, [i < 4 ? l : r, end[1]], chip.pins[DECODER_PINS[i]], { shown: true, name: ['A0', 'A1', 'A2', 'E3'][i] ?? `Y${i - 4}` })));
  // The drawing leaves out the supply and the two enables that are active low.
  for (const [pin, name, px, below] of [['16', 'VCC', x + wide / 2, false], ['4', 'E1', x + wide / 2 - 20, true], ['5', 'E2', x + wide / 2, true], ['8', 'GND', x + wide / 2 + 20, true]] as const) {
    const start: At = [px, below ? b + PIN : t - PIN];
    symbol.push(d.lead(pin, start, [px, below ? b : t], chip.pins[pin], { shown: true, name }));
    d.name(start, chip.pins[pin]);
  }
  return { symbol, text: [x + wide / 2 - 20, y + 30] };
}

function driverSymbol(d: Drawing, chip: Placed, at: At[]): { symbol: string[]; text: At } {
  const [x, y] = at[0], wide = DRIVER.width * SCALE, low = y + DRIVER.height * SCALE, [l, t, r, b] = [x + 20, y - 20, x + wide - 20, low + 40], { pins } = chip;
  const symbol = [d.s.line([l, t], [r, t], [r, b], [l, b], [l, t])];
  [['1', 'EN'], ['2', 'PH'], ['11', 'VM'], ['8', 'OUT1'], ['10', 'OUT2']].forEach(([pin, name], i) => symbol.push(d.lead(pin, at[i], i === 2 ? [at[i][0], t] : [i < 2 ? l : r, at[i][1]], pins[pin], { shown: true, name })));
  // The drawing leaves out the pins that set how the chip works.
  const hidden: [pin: string, name: string, start: At, body: At][] = [
    ...[['3', 'nSLP'], ['5', 'VREF'], ['6', 'IPROPI']].map(([pin, name], i): [string, string, At, At] => [pin, name, [l - PIN, y + 20 * (i + 1)], [l, y + 20 * (i + 1)]]),
    ...[['12', 'VCP'], ['13', 'CPH'], ['14', 'CPL']].map(([pin, name], i): [string, string, At, At] => [pin, name, [r + PIN, y + 20 * (i + 1)], [r, y + 20 * (i + 1)]]),
    ['4', 'nFLT', [l - PIN, low + 20], [l, low + 20]],
    ...[['16', 'PMD'], ['7', 'IMD'], ['9', 'PG'], ['15', 'G'], ['17', 'EP']].map(([pin, name], i): [string, string, At, At] => [pin, name, [l + 10 + 20 * i, b + PIN], [l + 10 + 20 * i, b]]),
  ];
  for (const [pin, name, start, body] of hidden) {
    symbol.push(d.lead(pin, start, body, pins[pin], { shown: true, name }));
    d.name(start, pins[pin], start[0] < l ? 'end' : 'start');
  }
  return { symbol, text: [l, t - 14] };
}

export function circuitToEasyEda(board: CircuitBoard): string {
  const s = heading(board.name), d = new Drawing(s), { parts } = board.schematic;
  const points = parts.flatMap((p) => (p.type === 'text' ? [p.from] : p.type === 'block' ? [p.from, ...ends(p)] : ends(p))), low = [0, 1].map((k) => Math.min(...points.map((e) => e[k])));
  const fit = ([x, y]: readonly [number, number]): At => [(x - low[0]) * SCALE + LEFT + 60, (y - low[1]) * SCALE + TOP];
  const symbols = new Map<Placed, { at: At; text: At | null; shapes: string[] }>();
  const add = (chip: Placed, at: At, text: At | null, shapes: string[]) => {
    const known = symbols.get(chip);
    if (known) { known.shapes.push(...shapes); known.text ??= text; } else symbols.set(chip, { at, text, shapes });
  };
  const letter = (unit: Unit) => 'ABCDEF'[unitsOf(board, unit.chip).indexOf(unit)];

  for (const p of parts) {
    const at = ends(p).map(fit), net = (i: number) => board.net(ends(p)[i]);
    if (p.type === 'wire') { d.wire(at[0], at[1], net(0)); continue; }
    if (p.type === 'text') { const [x, y] = fit(p.from); s.text(x, y + p.size * 0.4, p.text, Math.round(p.size * 0.9)); continue; }
    if (p.type === 'ground') { d.name(at[0], GND); continue; }
    if (p.type === 'label' || p.type === 'output' || p.type === 'rail' || p.type === 'input') {
      const left = p.to[0] < p.from[0], name = net(0);
      if (name === GND) d.name(at[0], GND);
      else if (!d.named.some((n) => same(n.at, at[0]))) d.name(at[0], name, left ? 'end' : 'start');
      const own = p.type === 'label' ? p.name : null;
      if (own && own !== name && !left) s.text(at[0][0] + 14 + 6 * name.length, at[0][1] - 1, `(${own})`, 7);
      continue;
    }
    if (p.type === 'block') { // its op amp and the rest are drawn below, so its ends carry names
      const { spread } = BLOCK_PORTS, [from, to] = [fit(p.from), fit(p.to)], side = Math.sign(to[0] - from[0]), [x, y] = [(from[0] + to[0]) / 2, from[1]], two = BLOCKS[p.block.type].inputs === 2;
      const top = 30, shape: XY[] = p.block.type === 'multiplier' || p.block.type === 'source' ? [[-30, -top], [30, -top], [30, top], [-30, top], [-30, -top]] : [[-30, -top], [30, 0], [-30, top], [-30, -top]];
      s.add(s.line(...shape.map(([a, b]): XY => [x + side * a, y + b])));
      at.forEach((e, i) => { const last = i === at.length - 1, body: XY = [x + side * (last ? 30 : -30), e[1]]; s.add(s.line(e, body)); d.name(e, net(i), (last ? side : -side) > 0 ? 'start' : 'end'); });
      s.text(x - 3 * p.block.name.length, y + (two ? spread * SCALE + 30 : 45), p.block.name, 8);
      s.text(x - 3 * 20, y + (two ? spread * SCALE + 42 : 57), `${BLOCKS[p.block.type].label}, ${p.block.type === 'source' ? 'from a connector' : 'drawn below'}`, 6);
      continue;
    }
    const chip = board.drawn.get(p.id);
    if (!chip) { // several gates stand in for this one, so its ends carry names
      ends(p).forEach((_, i) => d.name(at[i], net(i), i < at.length - 1 ? 'end' : 'start'));
      const [f, t] = [fit(p.from), fit(p.to)];
      s.text((f[0] + t[0]) / 2 - 24, (f[1] + t[1]) / 2, `${p.id}: see below`, 7);
      continue;
    }
    if (p.type === 'gate') {
      const unit = chip as LogicUnit, f = fit(p.from), t = fit(p.to);
      add(unit.chip, at[0], null, gateSymbol(d, unit, f, t, at.slice(0, -1), at.map((_, i) => net(i))));
      const level = f[1] === t[1], reach = Math.max(10, 1.5 * Math.max(...at.map((q) => (level ? q[1] - f[1] : q[0] - f[0]))));
      s.text(...(level ? [(f[0] + t[0]) / 2 - 12, f[1] + reach + 10] as const : [f[0] + reach + 8, (f[1] + t[1]) / 2 + 3] as const), `${unit.chip.ref}${letter(unit)}`, 7);
      continue;
    }
    const { symbol, text } = drawPart(d, p, chip, at, p.type === 'timer' ? (i) => (chip as Placed).pins[i + 1] : net);
    if ('chip' in chip) {
      add(chip.chip, at[0], [at[0][0] - 82, at[0][1] + 30], symbol);
      s.text(text[0], text[1] + 2, `${p.type === 'switch' && p.name ? `${p.name}: ` : ''}${chip.chip.ref}${letter(chip)}`, 7);
    } else {
      add(chip, at[0], text, symbol);
      if (p.type === 'switch' && p.offBoard && p.name) s.text(text[0], text[1] + 22, p.name, 7);
    }
  }

  // Everything below the drawing is joined by names, so it does not take part in the checks above.
  let y = Math.max(...points.map((e) => fit(e)[1])) + 90;
  const row = (title: string) => { s.text(LEFT, y, title, 9); y += 40; };
  /** Places items from left to right, and starts a new line when the sheet is wide enough. */
  const wide = Math.max(1100, ...points.map((e) => fit(e)[0]));
  const flow = <T>(items: T[], width: number, draw: (item: T, x: number) => number) => {
    let x = LEFT, tall = 0;
    for (const item of items) {
      if (x > LEFT && x + width > wide) { x = LEFT; y += tall; tall = 0; }
      tall = Math.max(tall, draw(item, x));
      x += width;
    }
    y += tall;
  };
  if (board.extraGates.length) {
    row('Gates that make up one gate of the drawing');
    flow(board.extraGates, 220, (unit, x) => {
      const below = new Drawing(s), two = unit.pins.length > 2, from: At = [x + 50, y], to: At = [x + 140, y], inputs: At[] = two ? [[x + 50, y - 10], [x + 50, y + 10]] : [from], on = unit.pins.map((pin) => unit.chip.pins[pin]);
      add(unit.chip, from, null, gateSymbol(below, unit, from, to, inputs, on));
      for (const w of below.wires) s.wire(w.from, w.to);
      inputs.forEach((q, i) => s.net(...q, on[i], 'end'));
      s.net(...to, on.at(-1)!);
      s.text(x + 72, y + 30, `${unit.chip.ref}${letter(unit)}, part of ${unit.of}`, 7);
      return 70;
    });
    y += 10;
  }
  if (board.supply || board.motorSupplies.length || board.chips.length || board.added.length) row(board.motorSupplies.length ? 'Supplies, decoupling and the parts that set up the drivers' : board.added.some((q) => q.kind === 'R') ? 'Supply, decoupling and resistors that hold inputs low' : 'Supply and decoupling');
  for (const { header, bulk } of [...(board.supply ? [board.supply] : []), ...board.motorSupplies]) {
    s.net(LEFT, y, header.pins[1]); s.wire([LEFT, y], [LEFT + 80, y]); s.header(header, LEFT + 80, y);
    s.wire([LEFT + 140, y], [LEFT + 160, y], [LEFT + 160, y + 20]); s.net(LEFT + 160, y + 20, GND);
    pair(s, bulk, LEFT + 240, y);
    y += 80;
  }
  flow(board.chips.filter((c) => c.decoupling || c.grounded.length), 300, (c, x) => {
    const left = [...(c.decoupling ? [c.power[0]] : []), ...c.raised, ...c.open], right = [...(c.decoupling ? [c.power[1]] : []), ...c.grounded], tall = 20 * Math.max(left.length, right.length);
    s.text(x, y - 18, c.decoupling ? `${c.chip.ref}: supply${c.open.length ? ` and ${c.raised.length ? 'an op amp' : 'gates'} not used` : ''}` : `${c.chip.ref}: switches not used`, 7);
    const box: XY[] = [[x + 50, y - 10], [x + 110, y - 10], [x + 110, y + tall - 10], [x + 50, y + tall - 10], [x + 50, y - 10]];
    add(c.chip, [x + 40, y], [x + 52, y + tall + 4], [
      s.line(...box),
      ...left.map((n, i) => s.pin(n, x + 40, y + 20 * i, 'left', { shown: true, name: n === c.power[0] ? 'VCC' : c.raised.includes(n) ? 'IN' : 'OUT' })),
      ...right.map((n, i) => s.pin(n, x + 120, y + 20 * i, 'right', { shown: true, name: !c.decoupling ? n : n === c.power[1] ? 'GND' : 'IN' })),
    ]);
    const label = symbols.get(c.chip)!;
    label.text = [x + 52, y + tall + 4];
    left.forEach((n, i) => { if (c.decoupling && (n === c.power[0] || c.raised.includes(n))) { s.net(x, y + 20 * i, c.chip.pins[n]); s.wire([x, y + 20 * i], [x + 40, y + 20 * i]); } else s.open(x + 40, y + 20 * i); });
    right.forEach((_, i) => { s.wire([x + 120, y + 20 * i], [x + 135, y + 20 * i], [x + 135, y + 20 * i + 20]); if (i) s.join(x + 135, y + 20 * i); });
    s.net(x + 135, y + 20 * right.length, GND);
    if (c.decoupling) pair(s, c.decoupling, x + 160, y, 20);
    return tall + 60;
  });
  flow(board.added, 220, (q, x) => { pair(s, q, x, y); return 60; });
  if (board.headers.length) {
    y += 20;
    row('Connectors');
    flow(board.headers, 300, ({ header, title, signals }, x) => {
      const count = signals.length + 1;
      s.text(x, y - 18, title, 7);
      s.part(header, x + 130, y, [x + 142, y + 20 * count + 4], [
        s.line([x + 140, y - 10], [x + 180, y - 10], [x + 180, y + 20 * count - 10], [x + 140, y + 20 * count - 10], [x + 140, y - 10]),
        ...Array.from({ length: count }, (_, i) => s.pin(`${i + 1}`, x + 130, y + 20 * i, 'left', { shown: true })),
      ]);
      signals.forEach(({ net, name }, i) => {
        s.net(x, y + 20 * i, net); s.wire([x, y + 20 * i], [x + 130, y + 20 * i]);
        s.text(x + 188, y + 20 * i + 3, name, 7);
      });
      const last = y + 20 * signals.length;
      s.wire([x + 130, last], [x + 110, last], [x + 110, last + 10]); s.net(x + 110, last + 10, GND);
      return 20 * count + 60;
    });
  }
  if (board.blocks) {
    y += 20;
    row('Parts of the blocks');
    y = drawBlocks(s, board.blocks, board.parts, y);
  }
  for (const [chip, { at, text, shapes }] of symbols) s.part(chip, ...at, text ?? at, shapes);
  d.finish(board);
  return documentOf(s, board.name);
}

/** Every gate or switch of a chip, in the order of the drawing. */
function unitsOf(board: CircuitBoard, chip: Placed): Unit[] {
  return [...board.drawn.values(), ...board.extraGates].filter((u): u is Unit => 'chip' in u && u.chip === chip);
}
/** A part with two pins, each joined by the name of its net. */
function pair(s: Sheet, q: Placed, x: number, y: number, lead = q.kind === 'R' ? 80 : 40) {
  s.net(x, y, q.pins[1]);
  s.wire([x, y], [x + lead, y]);
  if (q.kind === 'R') s.resistor(q, x + lead, y); else s.capacitor(q, x + lead, y);
  s.wire([x + lead + 40, y], [x + lead + 55, y], [x + lead + 55, y + 15]);
  s.net(x + lead + 55, y + 15, q.pins[2]);
}
