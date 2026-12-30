// Draws a circuit part by part. Coordinates are those of the schematic, whose grid is 8 units.
import { engineering } from './circuit';
import { FONT, Flow, type Pen, disc, dots, drawBlock, label, line, voltageColour, volts } from './draw';
import type { Readings, SchematicRunner } from './runner';
import { DECODER, DRIVER, LEDS, type Part, type PartOf, type Schematic, blockInput, blockOf, blocksOf, endUsed, ends, inputOffsets, lengthOf, photocurrent, textBox } from './schematic';
import type { Theme } from './theme';

type XY = readonly [number, number];
const STROKE = 1.8, DOT_GAP = 16;
/** Below this no dots are drawn, so that logic wires stay clear. In amperes. */
const VISIBLE = 1e-6;

/** Dot speed for a current. Currents here run from microamps to amperes, so the speed follows the logarithm. */
const pace = (amps: number) => Math.sign(amps) * 3 * Math.log10(1 + Math.abs(amps) / 10e-6);
/** Parts whose own current is drawn along their length. */
const CARRIES = new Set<Part['type']>(['resistor', 'capacitor', 'diode', 'led', 'switch', 'motor']);

/** `open` is the block whose inside is shown, if any. */
export function advanceSchematic(flow: Flow, run: SchematicRunner, seconds: number, open: string | null = null) {
  const block = open !== null && blocksOf(run.project.schematic).find((b) => b.id === open);
  if (block) return flow.inside(run, block, seconds);
  for (const [id, amps] of run.wires()) flow.add(id, pace(amps), seconds);
  for (const p of run.project.schematic!.parts) {
    if (CARRIES.has(p.type)) flow.add(p.id, pace(run.current(p.id)), seconds);
    if (p.type === 'motor') flow.add(`${p.id}.turn`, Math.sign(run.speed(p.id)) * Math.min(4, Math.abs(run.speed(p.id))), seconds);
  }
}

export type SchematicOptions = { flow: Flow; selected?: readonly string[]; print?: boolean };

export function drawSchematic(g: Pen, s: Schematic, run: Readings, t: Theme, { flow, selected = [], print = false }: SchematicOptions) {
  g.lineJoin = g.lineCap = 'round';
  const colour = (at: [number, number]) => voltageColour(t, run.voltage(at)), size = print ? 11 : 9.5;
  const chosen = new Set(selected);
  for (const p of s.parts) if (chosen.has(p.id) && p.type !== 'block') highlight(g, p, t);

  g.lineWidth = STROKE;
  for (const p of s.parts) if (p.type === 'wire') { g.strokeStyle = colour(p.from); line(g, [p.from, p.to]); }
  const amps = run.wires();
  for (const p of s.parts) if (!print && p.type === 'wire' && Math.abs(amps.get(p.id) ?? 0) > VISIBLE) dots(g, [p.from, p.to], flow.get(p.id), colour(p.from), DOT_GAP, 2);
  g.lineWidth = STROKE;
  for (const p of s.parts) if (p.type !== 'wire') drawPart(g, p, run, t, flow, size, print, chosen.has(p.id));

  // A dot where three or more ends meet.
  const met = new Map<string, { at: [number, number]; n: number }>();
  for (const p of s.parts) ends(p).forEach((at, i) => { if (!endUsed(p, i)) return; const k = `${at}`, m = met.get(k); if (m) ++m.n; else met.set(k, { at, n: 1 }); });
  for (const { at, n } of met.values()) {
    if (n > 2) { g.fillStyle = colour(at); disc(g, at[0], at[1], 2.8); }
    // An open ring where an end is not joined to anything.
    if (n === 1 && !print) { g.fillStyle = t.bg; g.strokeStyle = t.dim; g.lineWidth = 1.2; g.beginPath(); g.arc(at[0], at[1], 2.6, 0, 7); g.fill(); g.stroke(); }
  }
}

function highlight(g: Pen, p: Part, t: Theme) {
  g.strokeStyle = t.select;
  g.globalAlpha = 0.3;
  g.lineWidth = p.type === 'wire' ? 8 : 26;
  if (p.type === 'decoder') g.strokeRect(p.from[0] + 16, p.from[1] - 12, DECODER.width - 32, DECODER.height + 24);
  else if (p.type === 'driver') g.strokeRect(p.from[0] + 16, p.from[1] - 16, DRIVER.width - 32, DRIVER.height + 32);
  else if (p.type === 'text') { const [l, top, r, b] = textBox(p); g.fillStyle = t.select; g.fillRect(l - 4, top, r - l + 8, b - top); } else if (p.type === 'pot') { const [a, b] = ends(p); line(g, [a, b]); }
  else if (p.type === 'timer') { const w = 4 * p.pitch; g.strokeRect(p.from[0] + w / 4, p.from[1] + 8, w / 2, w - 16); } else line(g, [p.from, p.to]);
  g.globalAlpha = 1;
}

function drawPart(g: Pen, p: Exclude<Part, { type: 'wire' }>, run: Readings, t: Theme, flow: Flow, size: number, print: boolean, chosen: boolean) {
  const points = ends(p), colours = points.map((e) => voltageColour(t, run.voltage(e)));
  const [x, y] = p.from, length = lengthOf(p), angle = Math.atan2(p.to[1] - y, p.to[0] - x), middle: XY = [(x + p.to[0]) / 2, (y + p.to[1]) / 2];
  const upright = Math.abs(p.to[1] - y) > Math.abs(p.to[0] - x);
  /** Draws with the part lying along the x axis from 0 to `length`. */
  const along = (draw: () => void) => { g.save(); g.translate(x, y); g.rotate(angle); draw(); g.restore(); };
  const stroke = (c: string, ...path: XY[]) => { g.strokeStyle = c; line(g, path); };
  /** Text beside the middle of a part, clear of its body. It goes on the left if a wire passes on the right. */
  const beside = (text: string, gap: number) => {
    g.font = `400 ${size}px ${FONT}`;
    const wide = gap + g.measureText(text).width, [mx, my] = middle;
    const taken = run.project.schematic!.parts.some((q) => q.type === 'wire' && q.from[0] === q.to[0] && q.from[0] > mx && q.from[0] < mx + wide + 2 && Math.min(q.from[1], q.to[1]) < my + 6 && Math.max(q.from[1], q.to[1]) > my - 6);
    if (upright) label(g, text, taken ? mx - gap : mx + gap, my, { colour: t.ink, size, align: taken ? 'right' : 'left' });
    else label(g, text, middle[0], middle[1] + gap + 2, { colour: t.ink, size });
  };
  const leads = (body: number) => { const a = (length - body) / 2; stroke(colours[0], [0, 0], [a, 0]); stroke(colours[1], [a + body, 0], [length, 0]); return a; };
  const moving = (body: number) => { if (print || Math.abs(run.current(p.id)) <= VISIBLE) return; const a = (length - body) / 2; along(() => { const f = flow.get(p.id); dots(g, [[0, 0], [a, 0]], f, colours[0], DOT_GAP, 2); dots(g, [[a + body, 0], [length, 0]], f - a - body, colours[1], DOT_GAP, 2); }); };
  const zigzag = (from: number, width: number) => line(g, [[from, 0], ...Array.from({ length: 6 }, (_, i): XY => [from + (width * (i + 0.5)) / 6, i % 2 ? 5 : -5]), [from + width, 0]]);
  const mixed = voltageColour(t, points.reduce((sum, e) => sum + run.voltage(e), 0) / points.length);

  switch (p.type) {
    case 'text': label(g, p.text, x, y, { colour: t.ink, size: p.size, weight: 600, align: 'left' }); break;
    case 'ground':
      along(() => { g.strokeStyle = colours[0]; line(g, [[0, 0], [length - 6, 0]]); for (const [half, at] of [[9, -6], [6, -2], [3, 2]]) line(g, [[length + at, -half], [length + at, half]]); });
      break;
    case 'label': case 'output': {
      const right = p.to[0] >= x, text = p.type === 'label' ? p.name : 'Output';
      const reach = right ? 10 : -10;
      if (upright) {
        const down = Math.sign(p.to[1] - y);
        stroke(colours[0], [x, y], [x, y + down * 10]);
        label(g, text, x, y + down * 17, { colour: t.ink, size, weight: 600 });
        break;
      }
      stroke(colours[0], [x, y], [x + reach, y]);
      label(g, text, x + reach * 1.5, y + 0.5, { colour: t.ink, size, weight: 600, align: right ? 'left' : 'right' });
      break;
    }
    case 'rail': {
      const [a, b] = p.to;
      stroke(colours[0], [x, y], [a, b]);
      if (p.shape === 'constant') label(g, `${p.volts > 0 ? '+' : p.volts < 0 ? '−' : ''}${Math.abs(p.volts)} V`, upright ? a : a + Math.sign(a - x) * 5, upright ? b + Math.sign(b - y) * 9 : b, { colour: t.ink, size, weight: 600, align: upright ? 'center' : a < x ? 'right' : 'left' });
      else {
        const cx = a + Math.cos(angle) * 11, cy = b + Math.sin(angle) * 11;
        g.fillStyle = t.fill; g.strokeStyle = t.ink;
        g.beginPath(); g.arc(cx, cy, 11, 0, 7); g.fill(); g.stroke();
        g.lineWidth = 1.4;
        line(g, p.shape === 'square' ? [[-6, 4], [-6, -4], [0, -4], [0, 4], [6, 4], [6, -4]].map(([u, v]): XY => [cx + u, cy + v]) : Array.from({ length: 13 }, (_, i): XY => [cx - 6 + i, cy - 4 * Math.sin((i / 12) * 2 * Math.PI)]));
        g.lineWidth = STROKE;
        label(g, `${p.hertz} Hz`, cx, cy - 18, { colour: t.dim, size });
      }
      break;
    }
    case 'input': {
      const cx = p.to[0] + Math.cos(angle) * 4, cy = p.to[1] + Math.sin(angle) * 4;
      stroke(colours[0], [x, y], [cx, cy]);
      g.fillStyle = p.on ? colours[0] : t.fill; g.strokeStyle = p.on ? colours[0] : t.ink;
      g.beginPath(); g.roundRect(cx - 9, cy - 9, 18, 18, 4); g.fill(); g.stroke();
      label(g, p.on ? '1' : '0', cx, cy + 0.5, { colour: p.on ? t.bg : t.ink, size: 11, weight: 600 });
      break;
    }
    case 'resistor': {
      const body = Math.min(32, length * 0.7);
      along(() => { const a = leads(body); g.strokeStyle = mixed; zigzag(a, body); });
      moving(body);
      beside(engineering(p.ohms, 'Ω'), 9);
      break;
    }
    case 'capacitor':
      along(() => { const a = leads(6); g.lineWidth = 2.6; stroke(colours[0], [a, -8], [a, 8]); stroke(colours[1], [a + 6, -8], [a + 6, 8]); g.lineWidth = STROKE; });
      moving(6);
      beside(engineering(p.farads, 'F'), 12);
      break;
    case 'diode':
      along(() => {
        const a = leads(12);
        g.fillStyle = colours[0]; g.beginPath(); g.moveTo(a, -7); g.lineTo(a + 11, 0); g.lineTo(a, 7); g.fill();
        stroke(colours[1], [a + 12, -7], [a + 12, 7]);
      });
      moving(12);
      break;
    case 'block':
      drawBlock(g, blockOf(p), points.flatMap(([, b], i) => (blockInput(p, i) ? [{ y: b - y, volts: run.voltage(points[i]) }] : [])), run.voltage(p.to), t, { chosen, half: length / 2, stroke: STROKE, print, text: [size + 2.5, size + 1] });
      break;
    case 'led': {
      const { rgb, amps } = LEDS[p.colour], bright = Math.sqrt(Math.max(0, Math.min(1, run.current(p.id) / amps))), light = (alpha: number) => `rgba(${rgb.join()},${alpha})`;
      if (bright > 0.02) {
        const glow = g.createRadialGradient(...middle, 2, ...middle, 12 + 18 * bright);
        glow.addColorStop(0, light(0.75 * bright)); glow.addColorStop(1, light(0));
        g.fillStyle = glow; g.beginPath(); g.arc(...middle, 12 + 18 * bright, 0, 7); g.fill();
      }
      along(() => {
        const a = leads(12);
        g.fillStyle = light(0.25 + 0.75 * bright); g.strokeStyle = t.ink;
        g.beginPath(); g.moveTo(a, -7); g.lineTo(a + 11, 0); g.lineTo(a, 7); g.closePath(); g.fill(); g.stroke();
        stroke(colours[1], [a + 12, -7], [a + 12, 7]);
        // Two arrows for the light.
        g.lineWidth = 1.2; g.strokeStyle = t.ink;
        for (const k of [0, 6]) { line(g, [[a + 3 + k, -10], [a + 8 + k, -16]]); line(g, [[a + 4.6 + k, -15.4], [a + 8 + k, -16], [a + 8 + k, -12.6]]); }
        g.lineWidth = STROKE;
      });
      moving(12);
      break;
    }
    case 'photodiode': {
      along(() => {
        const a = leads(12);
        g.fillStyle = t.fill; g.strokeStyle = t.ink;
        g.beginPath(); g.moveTo(a, -7); g.lineTo(a + 11, 0); g.lineTo(a, 7); g.closePath(); g.fill(); g.stroke();
        stroke(colours[1], [a + 12, -7], [a + 12, 7]);
        // Two arrows for the light, which are bright while it is on.
        g.lineWidth = p.lit ? 2 : 1.2; g.strokeStyle = p.lit ? t.select : t.dim;
        for (const k of [0, 6]) { line(g, [[a - 2 + k, -18], [a + 3 + k, -11]]); line(g, [[a - 0.6 + k, -11.8], [a + 3 + k, -11], [a + 3 + k, -14.6]]); }
        g.lineWidth = STROKE;
      });
      beside(p.name || p.id, 12);
      break;
    }
    case 'switch':
      along(() => { const a = leads(26); stroke(colours[0], [a, 0], p.closed ? [a + 26, 0] : [a + 23, -12]); g.fillStyle = colours[0]; disc(g, a, 0, 2.8); g.fillStyle = colours[1]; disc(g, a + 26, 0, 2.8); });
      moving(26);
      beside(p.name || (p.momentary ? 'Button' : p.id), p.closed ? 8 : 17);
      break;
    case 'transistor': {
      const [collector] = points, bar = length - 14, side = Math.sign((collector[0] - x) * -Math.sin(angle) + (collector[1] - y) * Math.cos(angle));
      along(() => {
        stroke(colours[1], [0, 0], [bar, 0]);
        stroke(colours[0], [length, side * 16], [bar, side * 5]);
        stroke(colours[2], [bar, -side * 5], [length, -side * 16]);
        // The arrow is on the emitter, and points out of an NPN and into a PNP.
        const tip: XY = p.pnp ? [bar + 3, -side * 7.4] : [length - 3, -side * 13.6], back = Math.atan2(-side * 11, 14) + (p.pnp ? 0 : Math.PI);
        g.fillStyle = colours[2];
        g.beginPath(); g.moveTo(...tip); for (const turn of [-0.45, 0.45]) g.lineTo(tip[0] + 7 * Math.cos(back + turn), tip[1] + 7 * Math.sin(back + turn)); g.fill();
        g.lineWidth = 3.4; stroke(t.ink, [bar, -11], [bar, 11]); g.lineWidth = STROKE;
      });
      label(g, `β = ${p.beta}`, p.to[0] + (upright ? 20 : 7), p.to[1], { colour: t.ink, size, align: 'left' });
      break;
    }
    case 'mosfet': {
      const [drain] = points, bar = length - 14, side = Math.sign((drain[0] - x) * -Math.sin(angle) + (drain[1] - y) * Math.cos(angle));
      along(() => {
        stroke(colours[1], [0, 0], [bar - 4, 0]);
        stroke(colours[1], [bar - 4, -8], [bar - 4, 8]);
        stroke(colours[0], [length, side * 16], [length, side * 8], [bar, side * 8]);
        stroke(colours[2], [bar, -side * 8], [length, -side * 8], [length, -side * 16]);
        // The arrow is on the source, and points out of an N-channel part and into a P-channel one.
        const tip = p.pChannel ? bar + 3 : bar + 11, back = p.pChannel ? 7 : -7;
        g.fillStyle = colours[2];
        g.beginPath(); g.moveTo(tip, -side * 8); g.lineTo(tip + back, -side * 8 - 3); g.lineTo(tip + back, -side * 8 + 3); g.fill();
        g.lineWidth = 3; stroke(t.ink, [bar, -11], [bar, 11]); g.lineWidth = STROKE;
      });
      label(g, `Vt = ${p.threshold} V`, p.to[0] + (upright ? 20 : 7), p.to[1], { colour: t.ink, size, align: 'left' });
      break;
    }
    case 'pot': {
      const [a, b, wiper] = points, flat = a[1] === b[1], body = Math.min(32, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.7);
      const reach = Math.hypot(b[0] - a[0], b[1] - a[1]), start = (reach - body) / 2, tap = start + body * p.position;
      g.save(); g.translate(...a); g.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
      stroke(colours[0], [0, 0], [start, 0]); stroke(colours[1], [start + body, 0], [reach, 0]);
      g.strokeStyle = mixed; zigzag(start, body);
      g.restore();
      // The wiper runs beside the track to the point the slider has reached.
      const across = flat ? wiper[1] - a[1] : wiper[0] - a[0], half = Math.sign(across) * 14, sign = flat ? Math.sign(b[0] - a[0]) : Math.sign(b[1] - a[1]);
      const place = (u: number, v: number): XY => (flat ? [a[0] + sign * u, a[1] + v] : [a[0] + v, a[1] + sign * u]);
      stroke(colours[2], wiper, place(reach / 2, half), place(tap, half), place(tap, half / 2));
      const [tx, ty] = place(tap, half / 2.6), back = Math.atan2(flat ? half : 0, flat ? 0 : half);
      g.fillStyle = colours[2];
      g.beginPath(); g.moveTo(tx, ty); for (const turn of [-0.5, 0.5]) g.lineTo(tx + 6 * Math.cos(back + turn), ty + 6 * Math.sin(back + turn)); g.fill();
      label(g, engineering(p.ohms, 'Ω'), ...(flat ? [middle[0], a[1] - Math.sign(across) * 14] as const : [a[0] - Math.sign(across) * 10, (a[1] + b[1]) / 2] as const), { colour: t.ink, size, align: flat ? 'center' : across > 0 ? 'right' : 'left' });
      break;
    }
    case 'gate': drawGate(g, p, t, colours, along, length); break;
    case 'opamp': case 'comparator': {
      const a = (length - 44) / 2, h = 26, side = p.mirror ? -1 : 1;
      along(() => {
        stroke(colours[0], [0, side * 16], [a, side * 16]); stroke(colours[1], [0, -side * 16], [a, -side * 16]); stroke(colours[2], [a + 44, 0], [length, 0]);
        g.fillStyle = t.fill; g.strokeStyle = t.ink;
        g.beginPath(); g.moveTo(a, -h); g.lineTo(a + 44, 0); g.lineTo(a, h); g.closePath(); g.fill(); g.stroke();
        g.lineWidth = 1.4;
        for (const v of [-side, side]) line(g, [[a + 5, v * 14], [a + 12, v * 14]]);
        line(g, [[a + 8.5, side * 14 - 3.5], [a + 8.5, side * 14 + 3.5]]);
        // A step, for an output that is high or low.
        if (p.type === 'comparator') line(g, [[a + 11, 4], [a + 18, 4], [a + 18, -4], [a + 25, -4]]);
        g.lineWidth = STROKE;
      });
      break;
    }
    case 'decoder': {
      const right = x + DECODER.width, names = ['A0', 'A1', 'A2', 'E'];
      // The outputs are active low, so each has a bubble.
      points.forEach(([a, b], i) => stroke(colours[i], [a, b], i < 4 ? [a + 16, b] : [a - 9, b]));
      g.fillStyle = t.fill; g.strokeStyle = t.ink;
      g.beginPath(); g.roundRect(x + 16, y - 12, DECODER.width - 32, DECODER.height + 24, 4); g.fill(); g.stroke();
      points.forEach(([, b], i) => {
        if (i > 3) { g.fillStyle = t.fill; g.beginPath(); g.arc(right - 12.5, b, 3.5, 0, 7); g.fill(); g.stroke(); }
        label(g, names[i] ?? `${i - 4}`, i < 4 ? x + 20 : right - 20, b, { colour: t.dim, size: size - 1.5, align: i < 4 ? 'left' : 'right' });
      });
      label(g, '138', x + DECODER.width / 2, y + DECODER.height / 2, { colour: t.ink, size: 12, weight: 600 });
      break;
    }
    case 'driver': {
      const { width, height } = DRIVER, names = ['EN', 'DIR', 'VM', 'OUT1', 'OUT2'];
      points.forEach(([a, b], i) => stroke(colours[i], [a, b], i === 2 ? [a, y - 16] : [i < 2 ? a + 16 : a - 16, b]));
      g.fillStyle = t.fill; g.strokeStyle = t.ink;
      g.beginPath(); g.roundRect(x + 16, y - 16, width - 32, height + 32, 4); g.fill(); g.stroke();
      points.forEach(([a, b], i) => label(g, names[i], i === 2 ? a : i < 2 ? x + 20 : x + width - 20, i === 2 ? y - 9 : b, { colour: t.dim, size: size - 1.5, align: i === 2 ? 'center' : i < 2 ? 'left' : 'right' }));
      label(g, 'Driver', x + width / 2, y + height / 2, { colour: t.ink, size: 12, weight: 600 });
      break;
    }
    case 'timer': {
      const w = 4 * p.pitch, inset = p.pitch / 2, right = x + w, bottom = y + w;
      const names = ['GND', 'TRIG', 'OUT', 'RST', 'CTRL', 'THR', 'DIS', 'VCC'];
      points.forEach(([a, b], i) => {
        if ((i === 0 && !p.groundPin) || (i === 3 && !p.resetPin)) return;
        stroke(colours[i], [a, b], a === x ? [a + inset, b] : a === right ? [a - inset, b] : [a, b < y ? y - inset : bottom + inset]);
      });
      g.fillStyle = t.fill; g.strokeStyle = t.ink;
      g.beginPath(); g.roundRect(x + inset, y - inset, w - 2 * inset, w + 2 * inset, 4); g.fill(); g.stroke();
      points.forEach(([a, b], i) => {
        if ((i === 0 && !p.groundPin) || (i === 3 && !p.resetPin)) return;
        const small = { colour: t.dim, size: size - 1.5 };
        if (a === x) label(g, names[i], a + inset + 4, b, { ...small, align: 'left' });
        else if (a === right) label(g, names[i], a - inset - 4, b, { ...small, align: 'right' });
        else label(g, names[i], a, b < y ? y - inset + 8 : bottom + inset - 8, small);
      });
      label(g, '555', x + w / 2, y + w / 2, { colour: t.ink, size: 15, weight: 600 });
      break;
    }
    case 'motor': {
      along(() => { leads(32); });
      moving(32);
      g.fillStyle = t.fill; g.strokeStyle = t.ink;
      g.beginPath(); g.arc(...middle, 16, 0, 7); g.fill(); g.stroke();
      const turn = flow.get(`${p.id}.turn`) / Flow.PER_VOLT * 2;
      g.lineWidth = 3;
      for (let k = 0; k < 3; ++k) { const a = turn + (k * 2 * Math.PI) / 3; line(g, [[middle[0] + 4 * Math.cos(a), middle[1] + 4 * Math.sin(a)], [middle[0] + 11 * Math.cos(a), middle[1] + 11 * Math.sin(a)]]); }
      g.lineWidth = STROKE;
      beside('Motor', 21);
      if (!print) label(g, `${run.speed(p.id).toFixed(2)} rad/s`, middle[0] + 21, middle[1] + 12, { colour: t.dim, size, align: 'left' });
    }
  }
}

function drawGate(g: Pen, p: PartOf<'gate'>, t: Theme, colours: string[], along: (draw: () => void) => void, length: number) {
  const out = colours.at(-1)!, single = p.inputs === 1, h = single ? 10 : Math.max(p.pitch * 1.35 * Math.max(1, p.inputs / 2), 11), body = single ? 18 : 2 * h * 0.95, a = (length - body - (p.invert ? 7 : 0)) / 2, end = a + body;
  along(() => {
    const curve = p.kind === 'and' ? 0 : h * 0.35;
    (single ? [0] : inputOffsets(p)).forEach((across, i) => { g.strokeStyle = colours[i]; line(g, [[0, -across], [a + curve * (1 - (across / h) ** 2), -across]]); });
    g.strokeStyle = out;
    line(g, [[end + (p.invert ? 7 : 0), 0], [length, 0]]);
    g.fillStyle = t.fill; g.strokeStyle = t.ink;
    g.beginPath();
    if (single && p.kind === 'and') { g.moveTo(a, -h); g.lineTo(end, 0); g.lineTo(a, h); g.closePath(); }
    else if (p.kind === 'and') { g.moveTo(a, -h); g.lineTo(end - h, -h); g.arc(end - h, 0, h, -Math.PI / 2, Math.PI / 2); g.lineTo(a, h); g.closePath(); }
    else { g.moveTo(a, -h); g.quadraticCurveTo(end - h * 0.7, -h, end, 0); g.quadraticCurveTo(end - h * 0.7, h, a, h); g.quadraticCurveTo(a + 2 * curve, 0, a, -h); g.closePath(); }
    g.fill(); g.stroke();
    if (p.kind === 'xor') { g.beginPath(); g.moveTo(a - 4, -h); g.quadraticCurveTo(a - 4 + 2 * curve, 0, a - 4, h); g.stroke(); }
    if (p.invert) { g.beginPath(); g.arc(end + 3.5, 0, 3.5, 0, 7); g.fill(); g.stroke(); }
  });
}

/** One line about what a part is doing now, for the inspector. */
export function reading(p: Part, run: SchematicRunner): string {
  const v = ends(p).map((e) => run.voltage(e));
  switch (p.type) {
    case 'resistor': case 'capacitor': case 'diode': case 'switch': case 'motor': return `${volts(v[0] - v[1])} across it, ${engineering(run.current(p.id), 'A')} through it.`;
    case 'led': { const amps = run.current(p.id), most = LEDS[p.colour].amps; return `${volts(v[0] - v[1])} across it, ${engineering(amps, 'A')} through it.${amps > most ? ` That is more than the ${engineering(most, 'A')} it can take.` : ''}`; }
    case 'transistor': return `${volts(v[0] - v[2])} from collector to emitter, ${engineering(run.current(p.id), 'A')} into the collector, ${engineering(Math.abs((v[0] - v[2]) * run.current(p.id)), 'W')} of heat.`;
    case 'mosfet': return `${volts(v[0] - v[2])} from drain to source, ${engineering(run.current(p.id), 'A')} into the drain, ${engineering(Math.abs((v[0] - v[2]) * run.current(p.id)), 'W')} of heat.`;
    case 'gate': return `Output ${volts(v.at(-1)!)}.`;
    case 'block': return `Output ${volts(v.at(-1)!)}.`;
    case 'photodiode': return `${volts(v[0] - v[1])} from anode to cathode. The light ${p.lit ? 'is on and' : 'is off, and'} drives ${engineering(photocurrent(p), 'A')}.`;
    case 'opamp': case 'comparator': return `Output ${volts(v[2])}, with ${volts(v[0] - v[1])} between its inputs.`;
    case 'decoder': { const low = v.slice(4).findIndex((u) => u < p.high / 2); return low < 0 ? 'Every output is high.' : `Output ${low} is low.`; }
    case 'driver': return v[0] < p.high / 2 ? 'Braking.' : `${v[1] > p.high / 2 ? 'Forward' : 'Reverse'}, ${volts(v[3] - v[4])} across the motor.`;
    case 'timer': return `Output ${volts(v[2])}.`;
    default: return `${volts(v[0])}.`;
  }
}
