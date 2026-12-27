// Writes a board as an EasyEDA Standard schematic, which EasyEDA Pro can also import.
// The symbols are our own. Each part names a footprint in EasyEDA's library, so "Convert to PCB" finds it.
import { type BlockBoard, type Board, type Control, GND, MINUS, MULTIPLIER_PINS, type MultiplierChip, PLUS, type Package, type Placed, SWITCH_PINS, type Section } from './board';

export type XY = readonly [x: number, y: number];
export type Side = 'left' | 'right' | 'top' | 'bottom';
const VERSION = '6.5.34';
const WIRE = '#008800', BODY = '#A00000', PIN = '#880000', TEXT = '#000080';

/** Fields are separated by these characters, so text cannot hold them. */
export const plain = (text: string) => text.replace(/[~^`#@$\\\p{Cc}]/gu, ' ').trim();

export class Sheet {
  shapes: string[] = [];
  #ids = 0;
  #width = 0; #height = 0;
  id = () => `gge${++this.#ids}`;
  add(shape: string) { this.shapes.push(shape); }
  reach(x: number, y: number) { this.#width = Math.max(this.#width, x); this.#height = Math.max(this.#height, y); }
  get size() { return [this.#width, this.#height] as const; }

  wire(...points: XY[]) { this.add(`W~${points.flat().join(' ')}~${WIRE}~1~0~none~${this.id()}~0`); }
  /** Marks where three wires meet. */
  join(x: number, y: number) { this.add(`J~${x}~${y}~2.5~#CC0000~${this.id()}~0`); }
  text(x: number, y: number, text: string, size = 9) {
    this.add(`T~L~${x}~${y}~0~#000000~~${size}pt~~~~comment~${plain(text)}~1~start~${this.id()}~0~pinpart`);
    this.reach(x + text.length * size * 0.75, y + 10);
  }
  /** Names a net, or draws a ground symbol. */
  net(x: number, y: number, name: string, anchor: 'start' | 'end' = 'start') {
    this.reach(x + 100, y + 30);
    if (name !== GND) return this.add(`N~${x}~${y}~0~#0000FF~${name}~${this.id()}~${anchor}~${anchor === 'start' ? x + 2 : x - 2}~${y - 2.5}~Times New Roman~7pt~0`);
    const bars = [[0, 10, 0, 0], [-9, 10, 9, 10], [-6, 12, 6, 12], [-3, 14, 3, 14], [-1, 16, 1, 16]];
    this.add([
      `F~part_netLabel_gnD~${x}~${y}~0~${this.id()}~~0`, `${x}~${y}`,
      `GND~#000000~${x - 13}~${y + 26}~0~start~1~Times New Roman~9pt~flag_${this.id()}`,
      ...bars.map(([a, b, c, d]) => `PL~${x + a} ${y + b} ${x + c} ${y + d}~#000000~1~0~transparent~${this.id()}~0`),
    ].join('^^'));
  }
  /** Marks a pin that is meant to be left open. */
  open(x: number, y: number) { this.add(`O~${x}~${y}~${this.id()}~M ${x - 4} ${y - 4} L ${x + 4} ${y + 4} M ${x + 4} ${y - 4} L ${x - 4} ${y + 4}~#33CC33~0`); }
  /** Places a part. `text` is where its reference goes, with the value under it. */
  part(p: Placed, x: number, y: number, text: XY, symbol: string[]) {
    const { part } = p;
    const fields = {
      name: part.mpn, package: part.footprint, nameAlias: 'Value', Value: part.value,
      Supplier: 'LCSC', 'Supplier Part': part.lcsc, Manufacturer: part.maker, 'Manufacturer Part': part.mpn,
    };
    const label = (mark: string, words: string, dy: number) => `T~${mark}~${text[0]}~${text[1] + dy}~0~${TEXT}~Arial~~~~~comment~${words}~1~start~${this.id()}~0~pinpart`;
    const head = `LIB~${x}~${y}~${Object.entries(fields).map(([k, v]) => `${k}\`${plain(v)}\``).join('')}~0~0~${this.id()}~${part.footprintId}~${symbolId(p)}~0~~yes~yes~~~`;
    this.add([head, label('N', part.value, 9), label('P', p.ref, 0), ...symbol].join('#@$'));
    this.reach(Math.max(x, text[0]) + 60, Math.max(y, text[1]) + 20);
  }
  line(...points: XY[]) { return `PL~${points.flat().join(' ')}~${BODY}~1~0~none~${this.id()}~0`; }
  /** A pin whose free end is at x, y. */
  pin(number: string, x: number, y: number, side: Side, { length = 10, shown = false, name = number } = {}) {
    const [dx, dy, turn] = { left: [1, 0, 180], right: [-1, 0, 0], top: [0, 1, 90], bottom: [0, -1, 270] }[side];
    const at = (d: number, across: number) => [x + dx * d + Math.abs(dy) * across, y + dy * d + Math.abs(dx) * across] as const;
    const flat = dy === 0, inward = side === 'left' || side === 'top' ? 'start' : 'end', outward = inward === 'start' ? 'end' : 'start';
    const named = shown && name !== number ? 1 : 0, [nx, ny] = at(length + 4, flat ? 4 : 0), [mx, my] = at(length - 0.5, -1), [ox, oy] = at(length - 3, 0);
    const [ax, ay] = at(length, 3), [bx, by] = at(length + 3, 0), [cx, cy] = at(length, -3);
    return [
      `P~show~0~${number}~${x}~${y}~${turn}~${this.id()}~0`, `${x}~${y}`,
      `M ${x} ${y} ${flat ? 'h' : 'v'} ${(dx + dy) * length}~${PIN}`,
      `${named}~${nx}~${ny}~0~${name}~${inward}~~~#0000FF`, `${shown ? 1 : 0}~${mx}~${my}~0~${number}~${outward}~~~#0000FF`,
      `0~${ox}~${oy}`, `0~M ${ax} ${ay} L ${bx} ${by} L ${cx} ${cy}`,
    ].join('^^');
  }

  // ---- symbols, placed by their first pin
  resistor(p: Placed, x: number, y: number) {
    const zigzag = Array.from({ length: 6 }, (_, i): XY => [Number((x + 10 + (20 * (i + 0.5)) / 6).toFixed(2)), y + (i % 2 ? 4 : -4)]);
    this.part(p, x, y, [x + 8, y + 15], [this.line([x + 10, y], ...zigzag, [x + 30, y]), this.pin('1', x, y, 'left'), this.pin('2', x + 40, y, 'right')]);
  }
  capacitor(p: Placed, x: number, y: number) {
    this.part(p, x, y, [x + 8, y + 20], [
      this.line([x + 10, y], [x + 17, y]), this.line([x + 17, y - 9], [x + 17, y + 9]), this.line([x + 23, y - 9], [x + 23, y + 9]), this.line([x + 23, y], [x + 30, y]),
      this.pin('1', x, y, 'left'), this.pin('2', x + 40, y, 'right'),
    ]);
  }
  /** Pin 3 is at the top, pin 1 at the bottom and the wiper on the right. */
  trimmer(p: Placed, x: number, y: number) {
    const zigzag = Array.from({ length: 6 }, (_, i): XY => [x + (i % 2 ? 4 : -4), Number((y + 10 + (40 * (i + 0.5)) / 6).toFixed(2))]);
    this.part(p, x, y, [x + 8, y + 50], [
      this.line([x, y + 10], ...zigzag, [x, y + 50]), this.line([x + 20, y + 30], [x + 6, y + 30]), this.line([x + 11, y + 27], [x + 6, y + 30], [x + 11, y + 33]),
      this.pin('3', x, y, 'top'), this.pin('2', x + 30, y + 30, 'right'), this.pin('1', x, y + 60, 'bottom'),
    ]);
  }
  /** Drawn as part of the DG403, open or closed as it is during a run. */
  contact(x: number, y: number, [left, right]: readonly [string, string], closed: boolean) {
    return [
      this.line([x + 10, y], [x + 28, closed ? y : y - 8]), this.line([x + 28, y - 3], [x + 28, y], [x + 30, y]),
      this.pin(left, x, y, 'left', { shown: true }), this.pin(right, x + 40, y, 'right', { shown: true }),
    ];
  }
  button(p: Placed, x: number, y: number) {
    this.part(p, x, y, [x + 8, y - 22], [
      this.line([x + 10, y], [x + 10, y + 20]), this.line([x + 50, y], [x + 50, y + 20]), this.line([x + 10, y + 10], [x + 20, y + 10]), this.line([x + 40, y + 10], [x + 50, y + 10]),
      this.line([x + 18, y + 4], [x + 42, y + 4]), this.line([x + 30, y + 4], [x + 30, y - 4]),
      this.pin('1', x, y, 'left', { shown: true }), this.pin('2', x, y + 20, 'left', { shown: true }), this.pin('3', x + 60, y, 'right', { shown: true }), this.pin('4', x + 60, y + 20, 'right', { shown: true }),
    ]);
  }
  regulator(p: Placed, x: number, y: number) {
    this.part(p, x, y, [x + 12, y - 25], [
      this.line([x + 10, y - 10], [x + 70, y - 10], [x + 70, y + 20], [x + 10, y + 20], [x + 10, y - 10]),
      this.pin('3', x, y, 'left', { shown: true, name: 'IN' }), this.pin('1', x + 80, y, 'right', { shown: true, name: 'OUT' }), this.pin('2', x + 40, y + 30, 'bottom'),
    ]);
  }
  header(p: Placed, x: number, y: number) {
    const three = '3' in p.pins, bottom = y + (three ? 30 : 10);
    this.part(p, x, y, [x + 12, y - 25], [
      this.line([x + 10, y - 10], [x + 50, y - 10], [x + 50, bottom], [x + 10, bottom], [x + 10, y - 10]),
      this.pin('1', x, y, 'left', { shown: true }), this.pin('2', x + 60, y, 'right', { shown: true }),
      ...(three ? [this.pin('3', x, y + 20, 'left', { shown: true })] : []),
    ]);
  }
}

/** A steady id for each kind of symbol. */
function symbolId(p: Placed): string {
  let id = '';
  for (let k = 0; id.length < 32; ++k) {
    let h = 2166136261 + k;
    for (const c of `analogcompsim/${p.kind}/${p.part.lcsc}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    id += ((h ^ (h >>> 15)) >>> 0).toString(16).padStart(8, '0');
  }
  return id;
}

const CELL = 480, ROW = 210;
/** Extra room for the reset circuit above an integrator, and how far its op amp moves right to fit the input switch. */
const LIFT = 100, SHIFT = 60, TALL = 400;

/** Wires and parts around one op amp. The op amp itself is drawn by `packageRow`. */
function drawSection(s: Sheet, x: number, top: number, section: Section, { amp, switches }: Package, k: number) {
  const { inputs, feedback, block, reset } = section, y = top + (switches ? LIFT : 0);
  s.text(x, top + 8, `${section.title} (${amp.ref}, op amp ${'AB'[k]})`);
  if (reset) {
    s.net(x, y + 90, inputs[0].pins[1]);
    s.wire([x, y + 90], [x + 80, y + 90]);
    s.resistor(inputs[0], x + 80, y + 90);
    s.wire([x + 120, y + 90], [x + 130, y + 90]);
    x += SHIFT;
    const w = (...points: XY[]) => s.wire(...points.map(([a, b]): XY => [x + a, y + b]));
    w([110, 90], [180, 90]);
    w([150, 90], [150, 40], [200, 40]);
    w([150, 40], [150, -30], [160, -30]);
    w([200, -30], [220, -30]);
    s.join(x + 150, y + 90); s.join(x + 150, y + 40);
    s.capacitor(feedback!, x + 200, y + 40);
    s.resistor(reset.across, x + 220, y - 30);
    w([260, -30], [270, -30], [270, 40]);
    w([240, 40], [270, 40], [270, 100]);
    s.join(x + 270, y + 40);
    if (reset.start) {
      s.net(x + 80, y - 75, reset.start.pins[1]);
      w([80, -75], [120, -75]);
      s.resistor(reset.start, x + 120, y - 75);
      w([160, -75], [210, -75], [210, -30]);
      s.join(x + 210, y - 30);
    }
    w([180, 110], [170, 110], [170, 130]);
    s.net(x + 170, y + 130, GND);
    w([260, 100], [300, 100]);
    s.join(x + 270, y + 100);
    s.net(x + 300, y + 100, amp.pins[k ? 7 : 1]);
    return;
  }
  const w = (...points: XY[]) => s.wire(...points.map(([a, b]): XY => [x + a, y + b]));
  if (feedback) {
    inputs.forEach((r, i) => {
      const row = 90 + 40 * i;
      s.net(x, y + row, r.pins[1]);
      w([0, row], [80, row]);
      s.resistor(r, x + 80, y + row);
    });
    w([120, 90], [180, 90]);
    if (inputs.length > 1) w([120, 130], [150, 130], [150, 90]);
    w([150, 90], [150, 40], [200, 40]);
    s.join(x + 150, y + 90);
    if (feedback.kind === 'C') s.capacitor(feedback, x + 200, y + 40); else s.resistor(feedback, x + 200, y + 40);
    w([240, 40], [270, 40], [270, 100]);
  } else w([180, 90], [150, 90], [150, 40], [270, 40], [270, 100]);

  if (block?.type === 'coefficient') {
    s.net(x, y + 80, inputs[0].pins[3]);
    w([0, 80], [60, 80]);
    s.trimmer(inputs[0], x + 60, y + 80);
    w([90, 110], [180, 110]);
    s.net(x + 60, y + 140, GND);
  } else {
    w([180, 110], [170, 110], [170, 130]);
    s.net(x + 170, y + 130, GND);
  }
  if (block) {
    w([260, 100], [300, 100]);
    s.join(x + 270, y + 100);
    s.net(x + 300, y + 100, amp.pins[k ? 7 : 1]);
  } else w([260, 100], [270, 100]);
}

/** Two capacitors to ground, each from the net on its first pin. */
export function supplyCapacitors(s: Sheet, x: number, y: number, [plus, minus]: readonly [Placed, Placed]) {
  s.net(x, y, plus.pins[1]); s.wire([x, y], [x + 40, y]); s.capacitor(plus, x + 40, y);
  s.net(x, y + 50, minus.pins[1]); s.wire([x, y + 50], [x + 40, y + 50]); s.capacitor(minus, x + 40, y + 50);
  s.wire([x + 80, y], [x + 110, y], [x + 110, y + 50]);
  s.wire([x + 80, y + 50], [x + 110, y + 50]);
  s.wire([x + 110, y + 50], [x + 110, y + 70]);
  s.join(x + 110, y + 50);
  s.net(x + 110, y + 70, GND);
}

/** One TL072: both op amps, its supply pins and its decoupling. */
function packageRow(s: Sheet, x: number, y: number, p: Package) {
  p.sections.forEach((section, k) => drawSection(s, x + CELL * k, y, section, p, k));
  const lift = p.switches ? LIFT : 0, shift = p.sections.map((section) => (section.reset ? SHIFT : 0));
  const triangle = (ox: number, y: number, [minus, plus, out]: [string, string, string]) => {
    const left = ox + 190, top = y + 75;
    return [
      s.line([left, top], [left, top + 50], [left + 60, top + 25], [left, top]),
      s.line([left + 5, y + 90], [left + 11, y + 90]), s.line([left + 5, y + 110], [left + 11, y + 110]), s.line([left + 8, y + 107], [left + 8, y + 113]),
      s.pin(minus, ox + 180, y + 90, 'left', { shown: true }), s.pin(plus, ox + 180, y + 110, 'left', { shown: true }), s.pin(out, ox + 260, y + 100, 'right', { shown: true }),
    ];
  };
  const px = x + 2 * CELL;
  s.part(p.amp, x + shift[0] + 180, y + lift + 90, [x + shift[0] + 205, y + lift + 130], [
    ...triangle(x + shift[0], y + lift, ['2', '3', '1']), ...triangle(x + CELL + shift[1], y + lift, ['6', '5', '7']),
    s.line([px + 50, y + 50], [px + 90, y + 50], [px + 90, y + 120], [px + 50, y + 120], [px + 50, y + 50]),
    s.pin('8', px + 40, y + 60, 'left', { shown: true, name: 'V+' }), s.pin('4', px + 40, y + 110, 'left', { shown: true, name: 'V-' }),
  ]);
  s.text(px, y + 8, `${p.amp.ref} supply`);
  s.net(px, y + 60, PLUS); s.wire([px, y + 60], [px + 40, y + 60]);
  s.net(px, y + 110, MINUS); s.wire([px, y + 110], [px + 40, y + 110]);
  supplyCapacitors(s, px + 130, y + 60, p.decoupling);
  if (p.switches) drawSwitches(s, x, y, p, p.switches);
}

/** The DG403: a pair of switches beside each integrator, and its supply and control pins under those of the op amp. */
function drawSwitches(s: Sheet, x: number, top: number, p: Package, { chip, decoupling }: NonNullable<Package['switches']>) {
  const y = top + LIFT, px = x + 2 * CELL, py = top + 185, used = p.sections.map((section) => !!section.reset);
  const left = ['11', '12', '14', '15', '10'], right = ['13', '2', '7', ...(used[1] ? [] : [...SWITCH_PINS[1].input, ...SWITCH_PINS[1].reset])];
  const names: Record<string, string> = { 11: 'V+', 12: 'VL', 14: 'V-', 15: 'IN1', 10: 'IN2', 13: 'GND', 2: 'NC', 7: 'NC', 9: 'S2', 8: 'D2', 5: 'S4', 6: 'D4' };
  const bottom = py + 20 * Math.max(left.length, right.length) - 10;
  s.text(px, py - 22, `${chip.ref} supply and control`);
  const contacts = SWITCH_PINS.flatMap((pair, k) => {
    const ox = x + CELL * k + SHIFT;
    return used[k] ? [...s.contact(ox + 70, y + 90, pair.input, true), ...s.contact(ox + 160, y - 30, [pair.reset[1], pair.reset[0]], false)] : [];
  });
  s.part(chip, px + 40, py, [px + 52, bottom + 12], [
    ...contacts, s.line([px + 50, py - 10], [px + 110, py - 10], [px + 110, bottom], [px + 50, bottom], [px + 50, py - 10]),
    ...left.map((n, i) => s.pin(n, px + 40, py + 20 * i, 'left', { shown: true, name: names[n] })),
    ...right.map((n, i) => s.pin(n, px + 120, py + 20 * i, 'right', { shown: true, name: names[n] })),
  ]);
  left.forEach((n, i) => { s.net(px, py + 20 * i, chip.pins[n]); s.wire([px, py + 20 * i], [px + 40, py + 20 * i]); });
  right.forEach((_, i) => {
    const row = py + 20 * i;
    s.wire([px + 120, row], [px + 135, row], [px + 135, row + 20]);
    if (i) s.join(px + 135, row);
  });
  s.net(px + 135, py + 20 * right.length, GND);
  supplyCapacitors(s, px + 180, py, [decoupling[0], decoupling[1]]);
  s.net(px + 180, py + 110, decoupling[2].pins[1]);
  s.wire([px + 180, py + 110], [px + 220, py + 110]);
  s.capacitor(decoupling[2], px + 220, py + 110);
  s.wire([px + 260, py + 110], [px + 290, py + 110], [px + 290, py + 130]);
  s.net(px + 290, py + 130, GND);
}

/** An AD633 with its supplies and decoupling. Its second inputs and its summing input are grounded. */
function multiplier(s: Sheet, x: number, y: number, { chip, title, decoupling }: MultiplierChip, used: boolean) {
  const { inputs, grounded, out, plus, minus } = MULTIPLIER_PINS, px = x + 80, py = y + 50, rail = px - 20;
  const right = [[plus, '+VS'], [minus, '-VS'], [out, 'W']];
  s.text(x, y + 8, `${title} (${chip.ref})`);
  s.part(chip, px, py, [px + 12, py + 125], [
    s.line([px + 10, py - 10], [px + 90, py - 10], [px + 90, py + 110], [px + 10, py + 110], [px + 10, py - 10]),
    ...inputs.map((pin, i) => s.pin(pin, px, py + 20 * i, 'left', { shown: true, name: ['X1', 'Y1'][i] })),
    ...grounded.map((pin, i) => s.pin(pin, px, py + 60 + 20 * i, 'left', { shown: true, name: ['X2', 'Y2', 'Z'][i] })),
    ...right.map(([pin, name], i) => s.pin(pin, px + 100, py + 20 * i, 'right', { shown: true, name })),
  ]);
  inputs.forEach((pin, i) => { s.net(x, py + 20 * i, chip.pins[pin]); s.wire([x, py + 20 * i], [px, py + 20 * i]); });
  grounded.forEach((_, i) => {
    const row = py + 60 + 20 * i;
    s.wire([px, row], [rail, row], [rail, row + 20]);
    if (i) s.join(rail, row);
  });
  s.net(rail, py + 120, GND);
  right.forEach(([pin], i) => {
    if (pin === out && !used) return s.open(px + 100, py + 20 * i);
    s.wire([px + 100, py + 20 * i], [px + 120, py + 20 * i]);
    s.net(px + 120, py + 20 * i, chip.pins[pin]);
  });
  supplyCapacitors(s, px + 220, py, decoupling);
}

/** The 5 V regulator, then the pull-up, button and connector of the reset line. */
function drawControl(s: Sheet, x: number, y: number, c: Control) {
  s.text(x, y + 8, `5 V for the switches`);
  s.net(x, y + 60, c.regulator.pins[3]); s.wire([x, y + 60], [x + 40, y + 60]);
  s.regulator(c.regulator, x + 40, y + 60);
  s.wire([x + 120, y + 60], [x + 150, y + 60]); s.net(x + 150, y + 60, c.regulator.pins[1]);
  s.net(x + 80, y + 90, GND);
  supplyCapacitors(s, x + 200, y + 60, c.decoupling);
  const bx = x + 380;
  s.text(bx, y + 8, 'Reset button: hold, then release to run');
  s.net(bx, y + 40, c.pullUp.pins[1]); s.wire([bx, y + 40], [bx + 40, y + 40]);
  s.resistor(c.pullUp, bx + 40, y + 40);
  s.wire([bx + 80, y + 40], [bx + 120, y + 40]);
  s.wire([bx + 120, y + 40], [bx + 160, y + 40]); s.net(bx + 160, y + 40, c.pullUp.pins[2]);
  s.wire([bx + 120, y + 40], [bx + 120, y + 90]);
  s.join(bx + 120, y + 40);
  s.button(c.button, bx + 120, y + 90);
  s.wire([bx + 120, y + 90], [bx + 120, y + 110]); s.join(bx + 120, y + 90);
  s.wire([bx + 180, y + 90], [bx + 180, y + 110]);
  s.wire([bx + 180, y + 110], [bx + 180, y + 130]); s.join(bx + 180, y + 110);
  s.net(bx + 180, y + 130, GND);
  connectorRow(s, bx + 260, y, c.header, 'Reset input: pull low to reset');
}

function connectorRow(s: Sheet, x: number, y: number, header: Placed, title: string) {
  s.text(x, y + 8, title);
  s.net(x, y + 60, header.pins[1]);
  s.wire([x, y + 60], [x + 80, y + 60]);
  s.header(header, x + 80, y + 60);
  s.wire([x + 140, y + 60], [x + 160, y + 60], [x + 160, y + 80]);
  s.net(x + 160, y + 80, GND);
  if ('3' in header.pins) { s.net(x, y + 80, header.pins[3]); s.wire([x, y + 80], [x + 80, y + 80]); }
}

export const LEFT = 40;
/** A sheet with the project's name and the notices every export carries. */
export function heading(name: string): Sheet {
  const s = new Sheet();
  s.text(LEFT, 30, plain(name) || 'Untitled', 14);
  s.text(LEFT, 48, 'Made with AnalogCompSim. Check the schematic before you order a board.');
  s.text(LEFT, 62, 'Footprints: JLCEDA/EasyEDA Official Library, https://lceda.cn/ and https://easyeda.com');
  return s;
}

/** Draws the parts of blocks from `y` down. Returns where the next thing can go. */
export function drawBlocks(s: Sheet, board: BlockBoard, parts: Placed[], y: number): number {
  for (const p of board.packages) { packageRow(s, LEFT, y, p); y += p.switches ? TALL : ROW; }
  // An output that goes nowhere is marked as open, because EasyEDA's design rule check reports a net with one pin.
  const used = (m: MultiplierChip) => parts.some((p) => p !== m.chip && Object.values(p.pins).includes(m.chip.pins[MULTIPLIER_PINS.out]));
  board.multipliers.forEach((m, i) => multiplier(s, LEFT + 520 * (i % 2), y + ROW * Math.floor(i / 2), m, used(m)));
  y += ROW * Math.ceil(board.multipliers.length / 2);
  connectorRow(s, LEFT, y, board.supply.header, 'Power input, ±12 V');
  supplyCapacitors(s, LEFT + 220, y + 60, board.supply.bulk);
  if (board.control) drawControl(s, LEFT + 400, y, board.control);
  return y + 180;
}

export function toEasyEda(board: Board): string {
  const s = heading(board.name), y = drawBlocks(s, board, board.parts, 90);
  board.connectors.forEach((c, i) => connectorRow(s, LEFT + 260 * (i % 4), y + 130 * Math.floor(i / 4), c.header, c.title));
  return documentOf(s, board.name);
}

/** The file that holds a finished sheet. */
export function documentOf(s: Sheet, title: string): string {
  const [width, height] = s.size, name = plain(title) || 'Untitled';
  const dataStr = {
    head: { docType: '1', editorVersion: VERSION, newgId: true, c_para: { 'Prefix Start': '1' }, c_spiceCmd: 'null', hasIdFlag: true, x: '0', y: '0', portOfADImportHack: '', importFlag: 0, transformList: '' },
    canvas: `CA~1000~1000~#FFFFFF~yes~#CCCCCC~5~1000~1000~line~5~pixel~5~0~0`,
    shape: s.shapes,
    BBox: { x: LEFT, y: 15, width: Math.ceil(width - LEFT), height: Math.ceil(height - 15) },
    colors: {},
  };
  return `${JSON.stringify({ editorVersion: VERSION, docType: '5', title: name, description: '', colors: {}, schematics: [{ docType: '1', title: name, description: '', dataStr }] }, null, 1)}\n`;
}
