// Reads circuits saved by the Falstad circuit simulator (CircuitJS). Written from the files themselves; it shares no code
// with CircuitJS, which has a different licence.
//
// Each line is a part: a type code, the x and y of both ends, flags, and then values that depend on the type.
import { MAX_PROBES, type Project, emptyProject } from './project';
import { LEDS, type LedColour, PREFIX, type Part, type Schematic, ends, netsOf } from './schematic';

/** Lines that are not parts: settings, scopes, hints, sliders and shared models. */
const SETTINGS = new Set(['$', 'o', 'h', '38', '34', '32', '%', '?', 'B', '!']);
const GATES: Record<string, ['and' | 'or' | 'xor', boolean]> = { 150: ['and', false], 151: ['and', true], 152: ['or', false], 153: ['or', true], 154: ['xor', false] };
/** Types people are likely to have, named so that the message is useful. */
const KNOWN: Record<string, string> = {
  l: 'inductor', v: 'voltage source with two ends', i: 'current source', a: 'op amp', z: 'Zener diode', S: 'two-way switch', x: 'text',
  155: 'D flip-flop', 156: 'JK flip-flop', 181: 'lamp', 178: 'relay', 187: 'spark gap', 193: 'T flip-flop',
};
const ESCAPES: Record<string, string> = { s: ' ', p: '+', q: '=', h: '#', a: '&', r: '\r', n: '\n', '\\': '\\' };
const plain = (text = '') => text.replace(/\\(.)/g, (_, c: string) => ESCAPES[c] ?? c).trim().slice(0, 40);

/** The colour of our own LEDs that is nearest to the red, green and blue of an LED, which are the last numbers but one. */
function colourOf(values: string[]): LedColour {
  const rgb = values.slice(-4, -1).map(Number);
  if (rgb.length < 3 || rgb.some((v) => !(v >= 0 && v <= 1))) return 'red';
  const far = (c: LedColour) => LEDS[c].rgb.reduce<number>((sum, v, i) => sum + (v / 255 - rgb[i]) ** 2, 0);
  return (Object.keys(LEDS) as LedColour[]).reduce((a, b) => (far(b) < far(a) ? b : a));
}

export const looksLikeFalstad = (text: string) => /^\s*\$ /.test(text);

export function parseFalstad(text: string): { schematic: Schematic; probes: string[] } {
  const parts: Part[] = [], order: (Part | null)[] = [], scopes: number[] = [], missing = new Set<string>(), counts = new Map<string, number>();
  text.split(/\r?\n/).forEach((line, index) => {
    const [code, ...rest] = line.trim().split(/\s+/);
    if (!code) return;
    if (code === 'o') scopes.push(Number(rest[0]));
    if (SETTINGS.has(code)) return;
    const wrong = (): never => { throw new Error(`Line ${index + 1} of the Falstad file cannot be read.`); };
    const number = (i: number, fallback?: number) => {
      const v = rest[i] === undefined ? fallback : Number(rest[i]);
      return v !== undefined && Number.isFinite(v) ? v : wrong();
    };
    const above = (v: number) => (v > 0 ? v : wrong());
    const [x, y, a, b, flags] = [0, 1, 2, 3, 4].map((i) => number(i));
    const place = { id: '', from: [x, y] as [number, number], to: [a, b] as [number, number] };
    const closed = (i: number) => rest[i] === '0' || rest[i] === 'false';
    let part: Part | null = null;
    switch (code) {
      case 'w': part = { ...place, type: 'wire' }; break;
      case 'g': part = { ...place, type: 'ground' }; break;
      case 'O': part = { ...place, type: 'output' }; break;
      case 'd': part = { ...place, type: 'diode' }; break;
      case '162': part = { ...place, type: 'led', colour: colourOf(rest) }; break;
      case '207': part = { ...place, type: 'label', name: plain(rest.slice(5).join(' ')) || wrong() }; break;
      case 'R': {
        const shape = (['constant', 'sine', 'square'] as const)[number(5)], amplitude = number(7), bias = number(8, 0);
        if (!shape) { missing.add('supply with that waveform'); break; }
        part = shape === 'constant' ? { ...place, type: 'rail', shape, volts: amplitude + bias, amplitude: 0, hertz: 1, duty: 0.5 }
          : { ...place, type: 'rail', shape, volts: bias, amplitude, hertz: above(number(6)), duty: number(10, 0.5) };
        break;
      }
      // For a logic input, position 0 is low. For a switch, position 0 is closed.
      case 'L': part = { ...place, type: 'input', on: !closed(5), high: number(7, 5), low: number(8, 0) }; break;
      case 's': part = { ...place, type: 'switch', closed: rest[5] === '0' || rest[5] === 'true', momentary: rest[6] === 'true', name: plain(rest.slice(7).join(' ')) }; break;
      case 'r': part = { ...place, type: 'resistor', ohms: above(number(5)) }; break;
      case 'c': part = { ...place, type: 'capacitor', farads: above(number(5)) }; break;
      case 't': part = { ...place, type: 'transistor', pnp: number(5) < 0, beta: above(number(8, 100)), mirror: (flags & 1) === 1 }; break;
      // Read as an N-channel part drawn the usual way. How the file draws the other kinds has not been checked, so they are refused.
      case 'f':
        if (flags & 9) { missing.add(flags & 1 ? 'P-channel MOSFET' : 'MOSFET that is flipped'); break; }
        part = { ...place, type: 'mosfet', pChannel: false, threshold: number(5, 1.5), k: above(number(6, 0.02)), ohms: 0, mirror: false };
        break;
      case '174': part = { ...place, type: 'pot', ohms: above(number(5)), position: Math.max(0, Math.min(1, number(6))), name: plain(rest.slice(7).join(' ')) }; break;
      case 'I': part = { ...place, type: 'gate', kind: 'and', invert: true, inputs: 1, pitch: 8, high: above(number(6, 5)) }; break;
      case '165':
        if (flags & ~7) { missing.add('555 timer that is flipped'); break; }
        part = { ...place, type: 'timer', pitch: flags & 1 ? 16 : 32, resetPin: (flags & 2) !== 0, groundPin: (flags & 4) !== 0 };
        break;
      case '415':
        part = { ...place, type: 'motor', henries: above(number(5)), ohms: above(number(6)), torque: number(7) * number(11, 1), emf: number(8) * number(11, 1), inertia: above(number(9)), friction: number(10) };
        break;
      default: {
        const gate = GATES[code];
        if (gate) part = { ...place, type: 'gate', kind: gate[0], invert: gate[1], inputs: Math.max(1, Math.min(8, number(5))), pitch: flags & 1 ? 8 : 16, high: above(number(7, 5)) };
        else missing.add(KNOWN[code] ?? `part of type ${code.slice(0, 12)}`);
      }
    }
    order.push(part);
    if (!part) return;
    const n = (counts.get(part.type) ?? 0) + 1;
    counts.set(part.type, n);
    part.id = `${PREFIX[part.type]}${n}`;
    parts.push(part);
  });
  if (missing.size) throw new Error(`This Falstad circuit uses parts that AnalogCompSim does not have yet: ${[...missing].join(', ')}.`);
  if (!parts.length) throw new Error('This Falstad file has no parts in it.');

  // Show what the file's scopes showed, or else the first few labels.
  const schematic = { parts }, nets = netsOf(schematic), wanted = scopes.flatMap((i) => { const p = order[i]; return p ? [nets.at(ends(p)[0])!] : []; });
  const labels = parts.flatMap((p) => (p.type === 'label' ? [nets.at(p.from)!] : p.type === 'output' ? [nets.at(p.from)!] : []));
  const probes = [...new Set(wanted.length ? wanted : labels.length ? labels : nets.names)].filter((n) => n !== 'gnd').slice(0, MAX_PROBES);
  return { schematic, probes };
}

export function openFalstad(text: string, name: string): Project {
  return { ...emptyProject(), name: name.slice(0, 40) || 'Falstad circuit', ...parseFalstad(text) };
}
