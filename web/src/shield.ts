// Joins the six reflex circuits into one reflex shield with four nerves, as described in "Hardwired Instincts: Designing
// PrimalBot's Reflex Shield". Each circuit is a sheet of the drawing, and labels join the sheets.
import { parseFalstad } from './falstad';
import type { Part } from './schematic';

type At = [x: number, y: number];
export type Sheets = Record<'monostable' | 'classification' | 'bus' | 'arbitration' | 'bridge' | 'pwm', string>;

const COLUMNS = { classification: 688, bus: 1352, requests: 2120, arbitration: 2624, bridge: 3288 }, ROW = 480;
export const NERVES = [1, 2, 3, 4];
/** Settings of D3 to D1 for each nerve, open is 1: avoid on the left, avoid on the right, approach on the left, and freeze. */
const SETTINGS: Record<number, string> = { 1: '100', 2: '101', 3: '010', 4: '110' };
const REQUESTS = ['FREEZE_REQ', 'AVOID_L_REQ', 'AVOID_R_REQ', 'APP_L_REQ', 'APP_R_REQ'];

export function reflexShield(text: Sheets): Part[] {
  const parts: Part[] = [], counts = new Map<string, number>();
  const add = (p: Part, [dx, dy]: At = [0, 0]) => {
    const prefix = p.id.replace(/\d+$/, ''), n = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, n);
    parts.push({ ...p, id: `${prefix}${n}`, from: [p.from[0] + dx, p.from[1] + dy], to: [p.to[0] + dx, p.to[1] + dy] });
  };
  const wire = (...points: At[]) => points.slice(1).forEach((to, i) => add({ id: 'W', type: 'wire', from: points[i], to }));
  const label = (name: string, from: At, side: 1 | -1) => add({ id: 'N', type: 'label', name, from, to: [from[0] + 32 * side, from[1]] });
  /** Adds one of the circuits. Its logic inputs and test signals stand for other circuits, so labels take their place. */
  const sheet = (file: string, at: At, rename: (name: string) => string, change: (p: Part) => Part | null = (p) => p) => {
    const list = parseFalstad(file).schematic.parts, joined = (p: Part) => {
      // The label that names a stand-in is at the other end of a level line from it.
      const named = list.find((q) => q.type === 'label' && q.from[1] === p.from[1]);
      return named?.type === 'label' ? named.name : '';
    };
    for (const p of list) {
      if (p.type === 'input' || (p.type === 'rail' && p.shape !== 'constant')) add({ id: 'N', type: 'label', name: rename(joined(p)), from: p.from, to: p.to }, at);
      else { const q = change(p); if (q) add(q.type === 'label' ? { ...q, name: rename(q.name) } : q, at); }
    }
  };

  const title = (text: string, from: At) => add({ id: 'T', type: 'text', text, size: 32, from, to: [from[0] + 32, from[1]] });

  for (const n of NERVES) {
    const y = (n - 1) * ROW, own = (name: string) => `${name}_${n}`;
    title(`Nerve ${n}: trigger`, [80, y + 16]);
    title(`Nerve ${n}: class and side`, [COLUMNS.classification + 32, y - 8]);
    title(`Nerve ${n}: requests`, [COLUMNS.bus + 48, y - 8]);
    sheet(text.monostable, [0, y], own, (p) => (p.type === 'output' ? { id: 'N', type: 'label', name: 'ENABLE', from: p.from, to: p.to }
      : p.type === 'switch' ? { ...p, name: own('SENSOR'), offBoard: true } : p));
    sheet(text.classification, [COLUMNS.classification, y], own, (p) => {
      if (p.type !== 'switch') return p;
      const setting = SETTINGS[n]['D3 D2 D1'.split(' ').indexOf(p.name)];
      return { ...p, name: own(p.name), closed: setting === undefined ? p.closed : setting === '0' };
    });
    sheet(text.bus, [COLUMNS.bus, y], own);
  }

  title('Requests of all nerves', [COLUMNS.requests - 96, -8]);
  // Each request is the OR of what the four nerves ask for. This is the only stage that the six circuits do not hold.
  REQUESTS.forEach((name, k) => {
    const x = COLUMNS.requests, y = 32 + k * 144, at = (a: number, b: number): At => [x + a, y + b];
    const or = (from: At, to: At) => add({ id: 'G', type: 'gate', kind: 'or', invert: false, inputs: 2, pitch: 16, high: 5, from, to });
    NERVES.forEach((n, i) => label(`${name}_${n}`, at(0, 32 * i), -1));
    or(at(0, 16), at(96, 16));
    or(at(0, 80), at(96, 80));
    wire(at(96, 16), at(120, 16), at(120, 32), at(144, 32));
    wire(at(96, 80), at(120, 80), at(120, 64), at(144, 64));
    or(at(144, 48), at(240, 48));
    label(name, at(240, 48), 1);
  });

  title('Motor arbitration', [COLUMNS.arbitration + 8, -8]);
  title('PWM generator', [COLUMNS.arbitration + 32, 592]);
  title('Left motors', [COLUMNS.bridge + 32, -8]);
  title('Right motors', [COLUMNS.bridge + 32, ROW - 8]);
  const same = (name: string) => name;
  sheet(text.arbitration, [COLUMNS.arbitration, 88], same);
  // The timer makes the PWM signal. The transistor and motor that it drives in its own circuit give way to the H-bridges.
  sheet(text.pwm, [COLUMNS.arbitration, 576], same, (p) => (p.type !== 'label' && Math.max(p.from[0], p.to[0]) >= 464 ? null : p));
  wire([COLUMNS.arbitration + 416, 784], [COLUMNS.arbitration + 480, 784]);
  sheet(text.bridge, [COLUMNS.bridge, 40], (name) => (name === 'ENABLE' ? 'EN_L' : name));
  sheet(text.bridge, [COLUMNS.bridge, 40 + ROW], (name) => (name === 'ENABLE' ? 'EN_R' : name.replace('DIR_L', 'DIR_R')));
  return parts;
}
