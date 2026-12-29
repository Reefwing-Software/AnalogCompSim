// Draws the diagram and the inside of a block. Used for the screen and for exported figures.
import type { Level } from '../../engine/js/engine.mjs';
import { engineering, integratorOhms, startOhms, summerOhms } from './circuit';
import { type Point, branchPoint, inPort, outPort, wirePath } from './geometry';
import { BLOCKS, type Block, type Project, type Wire } from './project';
import type { BlockReadings, Runner } from './runner';
import type { Theme } from './theme';

export type Pen = CanvasRenderingContext2D;
export const FONT = '"IBM Plex Sans Variable", "IBM Plex Sans", system-ui, sans-serif';
/** Widths and strengths of the layers of a glow. */
export const GLOW = [[14, 0.3], [9, 0.45], [5, 0.7]] as const;
/** Outputs beyond this are marked as overloaded. The TL072 on ±12 V stops at 10.5 V. */
export const FULL_SCALE = 10;

type XY = readonly [number, number];
export function line(g: Pen, points: readonly XY[]) {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}
type TextStyle = { colour: string; size?: number; weight?: number; align?: CanvasTextAlign };
export function label(g: Pen, text: string, x: number, y: number, { colour, size = 13, weight = 400, align = 'center' }: TextStyle) {
  g.font = `${weight} ${size}px ${FONT}`;
  g.fillStyle = colour;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(text, x, y);
}
export const volts = (v: number) => `${v < -0.005 ? '−' : '+'}${Math.abs(v).toFixed(2)} V`;

export function voltageColour(t: Theme, v: number): string {
  const strength = Math.min(1, Math.abs(v) / 8) ** 0.6, end = v >= 0 ? t.positive : t.negative;
  return `rgb(${t.zero.map((z, i) => Math.round(z + (end[i] - z) * strength)).join()})`;
}

/** How far the moving dots have travelled along each wire or part, in canvas units. */
export class Flow {
  #travel = new Map<string, number>();
  static readonly PER_VOLT = 9; // canvas units per second
  add(key: string, value: number, seconds: number) {
    const limited = Math.max(-12, Math.min(12, value));
    this.#travel.set(key, (this.#travel.get(key) ?? 0) + limited * Flow.PER_VOLT * seconds);
  }
  get(key: string) { return this.#travel.get(key) ?? 0; }

  /** Moves every dot on for `seconds` of viewing time. Currents are scaled so 0.1 mA moves like 1 V. */
  advance(run: Runner, level: Level, open: string | null, seconds: number) {
    for (const b of run.project.blocks) this.add(b.id, run.output(b.id, level), seconds);
    const block = run.project.blocks.find((b) => b.id === open);
    if (block) this.inside(run, block, seconds);
  }
  /** Moves the dots of the parts inside a block. */
  inside(run: BlockReadings, block: Block, seconds: number) {
    for (const part of PART_NAMES[block.type]) this.add(`${block.id}.${part}`, run.current(block.id, part) * 1e4, seconds);
  }
}
const PART_NAMES: Record<Block['type'], string[]> = {
  integrator: ['R1', 'C1', 'R2', 'R3'], summer: ['R1', 'R2', 'Rf'], inverter: ['R1', 'Rf'], coefficient: ['Rtop', 'Rbottom'], multiplier: [], source: [],
};

export function dots(g: Pen, points: readonly XY[], travel: number, colour: string, gap = 24, radius = 3.2) {
  let next = ((travel % gap) + gap) % gap;
  g.fillStyle = colour;
  for (let i = 1; i < points.length; ++i) {
    const [a, b] = points[i - 1], [x, y] = points[i], length = Math.hypot(x - a, y - b);
    for (; next < length; next += gap) {
      g.beginPath();
      g.arc(a + ((x - a) * next) / length, b + ((y - b) * next) / length, radius, 0, 7);
      g.fill();
    }
    next -= length;
  }
}
export const disc = (g: Pen, x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
const xy = (path: Point[]): XY[] => path.map((p) => [p.x, p.y]);

/** One block or part, several of them, or a wire of a block diagram. */
export type Selection = { block: string } | { group: string[] } | { wire: Wire } | null;
export type DiagramOptions = { level: Level; flow: Flow; selection?: Selection; ports?: boolean; print?: boolean };

export function drawDiagram(g: Pen, p: Project, run: Runner, t: Theme, { level, flow, selection = null, ports = false, print = false }: DiagramOptions) {
  const chosenWire = selection && 'wire' in selection ? selection.wire : null;
  const chosen = new Set(!selection || 'wire' in selection ? [] : 'block' in selection ? [selection.block] : selection.group);
  const same = (a: Wire, b: Wire) => a.to === b.to && a.port === b.port;
  g.lineJoin = g.lineCap = 'round';

  const paths = p.wires.map((w) => ({ w, path: xy(wirePath(p, w)), colour: voltageColour(t, run.output(w.from, level)) }));
  for (const { w, path, colour } of paths) {
    if (chosenWire ? same(w, chosenWire) : chosen.has(w.from) && chosen.has(w.to) && chosen.size > 1) {
      g.strokeStyle = t.select; g.lineWidth = 9; g.globalAlpha = 0.3;
      line(g, path);
      g.globalAlpha = 1;
    }
    g.strokeStyle = colour;
    if (t.glow && !print) { for (const [wide, part] of GLOW) { g.globalAlpha = t.glow * part; g.lineWidth = wide; line(g, path); } g.globalAlpha = 1; }
    g.lineWidth = 2.4;
    line(g, path);
  }
  for (const { w, path, colour } of paths) dots(g, path, flow.get(w.from), colour);
  // A junction where two wires from one output part.
  paths.forEach((a, i) => paths.slice(i + 1).forEach((b) => {
    if (a.w.from !== b.w.from || a.path.length < 2 || b.path.length < 2) return;
    const { x, y } = branchPoint(wirePath(p, a.w), wirePath(p, b.w));
    g.fillStyle = a.colour;
    disc(g, x, y, 5);
  }));

  for (const b of p.blocks) {
    const inputs = Array.from({ length: BLOCKS[b.type].inputs }, (_, port) => ({ y: inPort(b, port).y - b.y, volts: run.input(b.id, port, level) }));
    drawBlock(g, b, inputs, run.output(b.id, level), t, { chosen: chosen.has(b.id), half: 44, print });
    if (ports) {
      g.lineWidth = 2; g.fillStyle = t.bg;
      for (const q of [outPort(b), ...inputs.map((_, i) => inPort(b, i))]) {
        g.strokeStyle = t.ink;
        g.beginPath(); g.arc(q.x, q.y, 5, 0, 7); g.fill(); g.stroke();
      }
    }
  }
}

export type BlockStyle = { chosen: boolean; /** From the middle to the ports. */ half: number; stroke?: number; print: boolean; /** Sizes of the name and the voltage. */ text?: readonly [number, number] };
/** One block with its name and the voltage of its output. */
export function drawBlock(g: Pen, b: Block, inputs: { y: number; volts: number }[], v: number, t: Theme, { chosen, half, stroke = 2.6, print, text: [large, small] = [print ? 23 : 15, 14] }: BlockStyle) {
  const side = b.flip ? -1 : 1, over = Math.abs(v) > FULL_SCALE;
  g.save();
  g.translate(b.x, b.y);
  g.scale(side, 1);
  g.lineWidth = stroke;
  for (const { y, volts: u } of inputs) { g.strokeStyle = voltageColour(t, u); line(g, [[-half, y], [-22, y]]); }
  g.strokeStyle = voltageColour(t, v);
  line(g, [[22, 0], [half, 0]]);
  g.fillStyle = t.fill;
  g.strokeStyle = over ? t.over : chosen ? t.select : t.ink;
  g.lineWidth = chosen || over ? 3 : 2;
  g.beginPath();
  if (b.type === 'integrator') { g.rect(-32, -30, 11, 60); g.moveTo(-21, -30); g.lineTo(34, 0); g.lineTo(-21, 30); g.closePath(); }
  else if (b.type === 'summer') { g.moveTo(-28, -34); g.lineTo(34, 0); g.lineTo(-28, 34); g.closePath(); }
  else if (b.type === 'inverter') { g.moveTo(-22, -22); g.lineTo(20, 0); g.lineTo(-22, 22); g.closePath(); g.moveTo(29, 0); g.arc(24.5, 0, 4.5, 0, 7); }
  else if (b.type === 'multiplier') g.roundRect(-28, -30, 56, 60, 6);
  else g.arc(0, 0, 25, 0, 7);
  g.fill();
  g.stroke();
  g.restore();

  if (b.type === 'integrator') label(g, '∫', b.x - side * 6, b.y + 1, { size: 22, colour: t.ink });
  if (b.type === 'summer') label(g, 'Σ', b.x - side * 11, b.y + 1, { size: 19, colour: t.ink });
  if (b.type === 'multiplier') label(g, '×', b.x, b.y + 1, { size: 26, colour: t.ink });
  if (b.type === 'coefficient') label(g, b.value.toFixed(2), b.x, b.y + 1, { size: 15, weight: 600, colour: t.ink });
  if (b.type === 'source') {
    g.strokeStyle = t.ink; g.lineWidth = 2;
    const shape: XY[] = b.shape === 'sine' ? Array.from({ length: 21 }, (_, i) => [b.x - 13 + i * 1.3, b.y - 8 * Math.sin((i / 20) * 2 * Math.PI)])
      : b.shape === 'square' ? [[-14, 7], [-14, -7], [0, -7], [0, 7], [14, 7], [14, -7]].map(([x, y]) => [b.x + x, b.y + y])
        : [[b.x - 13, b.y], [b.x + 13, b.y]];
    line(g, shape);
  }
  label(g, b.name, b.x, b.y + 41 + 0.62 * large, { size: large, weight: 600, colour: t.ink });
  if (!print) label(g, (over ? 'Overload ' : '') + volts(v), b.x, b.y + 45 + 1.7 * small, { size: small, colour: over ? t.over : t.dim });
}

/** The op amp circuit inside a block, coloured by its simulated voltages and currents. */
export function drawParts(g: Pen, b: Block, run: BlockReadings, t: Theme, flow: Flow, print = false) {
  const v = run.output(b.id, 'component'), u = [run.input(b.id, 0, 'component'), run.input(b.id, 1, 'component')];
  const wire = (points: XY[], voltage: number) => { g.strokeStyle = voltageColour(t, voltage); line(g, points); };
  const note = (text: string, x: number, y: number, style: Partial<TextStyle> & { shift?: number } = {}) =>
    label(g, text, x, y + (print ? style.shift ?? 0 : 0), { colour: t.ink, ...style, size: Math.max(style.size ?? 15, print ? 23 : 0) });
  const resistor = (x: number, y: number, length: number) =>
    line(g, [[x, y], ...Array.from({ length: 6 }, (_, i): XY => [x + (length * (i + 0.5)) / 6, y + (i % 2 ? 8 : -8)]), [x + length, y]]);
  /** A switch 40 wide. */
  const contact = (x: number, y: number, closed: boolean, left: number, right: number) => {
    wire([[x, y], [x + 36, closed ? y : y - 18]], left);
    g.fillStyle = voltageColour(t, left); disc(g, x, y, 4);
    g.fillStyle = voltageColour(t, right); disc(g, x + 40, y, 4);
  };
  const ground = (x: number, y: number) => {
    g.strokeStyle = voltageColour(t, 0);
    for (const [half, down] of [[14, 0], [9, 6], [4, 12]]) line(g, [[x - half, y + down], [x + half, y + down]]);
  };
  const amp = (top: '+' | '−') => {
    g.fillStyle = t.fill; g.strokeStyle = t.ink; g.lineWidth = 2;
    g.beginPath(); g.moveTo(40, -48); g.lineTo(130, 0); g.lineTo(40, 48); g.closePath(); g.fill(); g.stroke();
    note(top, 53, -22, { size: 18 });
    note(top === '+' ? '−' : '+', 53, 22, { size: 18 });
    note('U1', 80, 0, { weight: 600 });
    g.lineWidth = 2.6;
  };
  const moving = (points: XY[], part: string) => dots(g, points, flow.get(`${b.id}.${part}`), t.ink);
  g.lineJoin = g.lineCap = 'round';
  g.lineWidth = 2.6;

  if (b.type === 'coefficient') {
    wire([[-230, -60], [-130, -60], [-130, -40]], u[0]);
    g.save(); g.translate(-130, -40); g.rotate(Math.PI / 2); g.strokeStyle = voltageColour(t, u[0] * 0.6); resistor(0, 0, 90); g.restore();
    wire([[-130, 50], [-130, 70]], 0);
    ground(-130, 70);
    moving([[-230, -60], [-130, -60], [-130, -40]], 'Rtop');
    const y = 50 - 90 * b.value;
    wire([[-118, y], [-60, y], [-60, -22], [40, -22]], v);
    g.fillStyle = voltageColour(t, v);
    g.beginPath(); g.moveTo(-121, y); g.lineTo(-109, y - 6); g.lineTo(-109, y + 6); g.fill();
    amp('+');
    wire([[40, 22], [15, 22], [15, 90], [175, 90], [175, 0]], v);
    wire([[130, 0], [250, 0]], v);
    note('P1  10 kΩ', -200, 10);
    note(`Set to ${b.value.toFixed(2)}`, -200, 31, { colour: t.dim, size: 14, shift: 6 });
  } else if (b.type === 'multiplier') {
    // Each input pair is a difference, and Z is added to the output. The second inputs and Z are grounded.
    const pins = [['X1', -100], ['X2', -60], ['Y1', -10], ['Y2', 30], ['Z', 70]] as const;
    wire([[-230, -100], [-60, -100]], u[0]);
    wire([[-230, -10], [-60, -10]], u[1]);
    for (const y of [-60, 30, 70]) wire([[-60, y], [-110, y]], 0);
    ground(-110, -60);
    wire([[-110, 30], [-110, 85]], 0);
    ground(-110, 85);
    g.fillStyle = voltageColour(t, 0);
    disc(g, -110, 70, 5);
    wire([[130, 0], [250, 0]], v);
    g.fillStyle = t.fill; g.strokeStyle = t.ink; g.lineWidth = 2;
    g.beginPath(); g.roundRect(-60, -125, 190, 220, 6); g.fill(); g.stroke();
    for (const [name, y] of pins) note(name, -50, y, { align: 'left', size: 14 });
    note('W', 120, 0, { align: 'right', size: 14 });
    note('U1  AD633', 45, -104, { weight: 600 });
    note('X × Y', 45, -14);
    line(g, [[15, 0], [75, 0]]);
    note('10 V', 45, 15);
  } else if (b.type !== 'source') {
    const integrator = b.type === 'integrator', held = integrator && run.held, two = b.type === 'summer';
    const ohms = b.type === 'integrator' ? [integratorOhms(b)] : b.type === 'summer' ? b.gains.map(summerOhms) : [10e3];
    ohms.forEach((r, i) => {
      const y = i ? 60 : -22, after: XY[] = i ? [[-90, y], [-60, y], [-60, -22]] : [[-90, y], [-10, y]];
      wire([[-230, y], [-170, y]], u[i]);
      g.strokeStyle = voltageColour(t, u[i] / 2);
      resistor(-170, y, 80);
      if (integrator) {
        wire([[-90, y], [-72, y]], held ? u[0] : 0);
        contact(-72, y, !held, held ? u[0] : 0, 0);
        wire([[-32, y], [-10, y]], 0);
        note('S1', -52, y + 27, { shift: 5 });
      } else wire(after, 0);
      moving([[-230, y], [-170, y]], `R${i + 1}`);
      if (!integrator) moving(after, `R${i + 1}`);
      note(`R${i + 1}  ${engineering(r, 'Ω')}`, -130, y + 27, { shift: 5 });
    });
    const feedback = integrator ? 'C1' : 'Rf', [left, right] = integrator ? [68, 82] : [40, 110];
    wire([[-10, -22], [40, -22]], 0);
    wire([[-10, -22], [-10, -120], [left, -120]], 0);
    wire([[right, -120], [175, -120], [175, 0]], v);
    if (b.type === 'integrator') {
      g.lineWidth = 4;
      wire([[68, -136], [68, -104]], 0);
      wire([[82, -136], [82, -104]], v);
      g.lineWidth = 2.6;
      note(`C1  ${engineering(b.farads, 'F')}`, 75, -84);
      // The reset circuit: S2 joins R3 to the summing node, and R2 from a supply sets the start value.
      const start = startOhms(b), supply = b.initial > 0 ? -12 : 12, middle = held ? 0 : start ? v + ((supply - v) * 10e3) / (10e3 + start) : v;
      wire([[-10, -120], [-10, -200], [8, -200]], 0);
      contact(8, -200, held, 0, middle);
      wire([[48, -200], [80, -200]], middle);
      g.strokeStyle = voltageColour(t, (v + middle) / 2);
      resistor(80, -200, 70);
      wire([[150, -200], [175, -200], [175, -120]], v);
      note('S2', 28, -174, { shift: 5 });
      note('R3  10 kΩ', 115, -174, { shift: 5 });
      moving([[175, -120], [175, -200], [154, -200]], 'R3');
      if (start) {
        wire([[64, -200], [64, -260], [20, -260]], middle);
        g.strokeStyle = voltageColour(t, (supply + middle) / 2);
        resistor(-50, -260, 70);
        wire([[-80, -260], [-50, -260]], supply);
        note(`${supply > 0 ? '+' : '−'}12 V`, -88, -260, { align: 'right', weight: 600 });
        note(`R2  ${engineering(start, 'Ω')}`, -15, -234, { shift: 5 });
        moving([[-80, -260], [-52, -260]], 'R2');
        g.fillStyle = voltageColour(t, middle);
        disc(g, 64, -200, 5);
      }
      g.fillStyle = voltageColour(t, 0);
      disc(g, -10, -120, 5);
      g.fillStyle = voltageColour(t, v);
      disc(g, 175, -120, 5);
    } else {
      g.strokeStyle = voltageColour(t, v / 2);
      resistor(40, -120, 70);
      note('Rf  10 kΩ', 75, -94);
    }
    // The engine's feedback part runs from output to summing node, so its current is drawn that way.
    moving([[175, 4], [175, -120], [right + 4, -120]], feedback);
    moving([[left - 4, -120], [-10, -120], [-10, -22]], feedback);
    g.fillStyle = voltageColour(t, 0);
    for (const x of two ? [-10, -60] : [-10]) disc(g, x, -22, 5);
    wire([[40, 22], [15, 22], [15, 62]], 0);
    ground(15, 62);
    amp('−');
    wire([[130, 0], [250, 0]], v);
  }
  g.fillStyle = voltageColour(t, v);
  disc(g, 175, 0, 5);
  const first = b.type === 'coefficient' ? -60 : -22, two = BLOCKS[b.type].inputs === 2;
  (b.type === 'multiplier' ? [-100, -10] : two ? [first, 60] : [first]).forEach((y, i) => {
    note(volts(u[i]), -238, y, { align: 'right', weight: 600 });
    note(two ? `Input ${'AB'[i]}` : 'Input', -238, y - 20, { align: 'right', colour: t.dim, size: 14, shift: -7 });
  });
  note(volts(v), 258, 0, { align: 'left', weight: 600 });
  note('Output', 258, -20, { align: 'left', colour: t.dim, size: 14, shift: -7 });
}
