// Blocks and components in one circuit: a leaky integrator, as a model of a drive level, whose value lights lamps.
import { asCircuit } from './convert';
import { drawing } from './neurons';
import { EXAMPLES, type Project } from './project';
import { type LedColour, type Part, netsOf } from './schematic';
import { type At, drawWire } from './wiring';

export const LAMPS = 'Drive level lamps';

function lamps(): Project {
  const leaky = EXAMPLES['Leaky integrator'];
  // Slow enough to see. The drive follows the stimulus with a time constant of 25 ms.
  const blocks = leaky.blocks.map((b) => (b.type === 'source' ? { ...b, shape: 'sine' as const, volts: 8, hertz: 5 } : b.type === 'integrator' ? { ...b, gain: 40, farads: 1e-6 } : b));
  const base = asCircuit({ ...leaky, name: LAMPS, blocks }), { parts, wire, resistor, ground, title } = drawing();
  const led = (id: string, colour: LedColour, from: At, to: At) => parts.push({ id, type: 'led', colour, from, to });

  // One lamp for each sign of the drive. The inverter drives them, so the green one is lit while the drive is negative.
  resistor(3.9e3, [72, 264], [136, 264]);
  wire([136, 264], [168, 264]); wire([168, 264], [168, 312]);
  led('D1', 'green', [168, 264], [232, 264]);
  led('D2', 'red', [232, 312], [168, 312]);
  wire([232, 264], [232, 312]); wire([232, 312], [264, 312]);
  ground([264, 312]);
  // A lamp that a transistor turns on once the drive passes a threshold.
  parts.push({ id: 'RV1', type: 'pot', name: 'Threshold', ohms: 50e3, position: 0.2, from: [416, 128], to: [448, 0] });
  ground([416, 128]);
  resistor(10e3, [448, 64], [512, 64]);
  parts.push({ id: 'Q1', type: 'transistor', pnp: false, beta: 100, mirror: false, from: [512, 64], to: [560, 64] });
  ground([560, 80]);
  led('D3', 'yellow', [560, -16], [560, 48]);
  resistor(1e3, [560, -80], [560, -16]);
  parts.push({ id: 'V1', type: 'rail', shape: 'constant', volts: 12, amplitude: 0, hertz: 1, duty: 0.5, from: [560, -80], to: [560, -112] });
  title('Lit above the threshold', [592, 104], 12);
  title('Red: positive drive. Green: negative.', [72, 352], 12);

  const at = (id: string) => base.schematic!.parts.find((p) => p.id === id)!.to;
  // Ids of the wires that were there have to stay different from the new ones.
  let all: Part[] = [...base.schematic!.parts, ...parts.map((p) => (p.type === 'wire' ? { ...p, id: `L${p.id}` } : p))];
  all = drawWire(drawWire(all, [304, 0], [416, 0]), at('B4'), [72, 264]);
  const nets = netsOf({ parts: all });
  return { ...base, schematic: { parts: all }, probes: [at('B1'), at('B3')].map((p) => nets.at(p)!) };
}
export const MIXED: Record<string, Project> = { [LAMPS]: lamps() };
