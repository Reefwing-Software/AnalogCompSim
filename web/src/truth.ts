// Works out the truth table of a logic circuit by running the drawn circuit once for every combination of its inputs.
import type { Engine } from '../../engine/js/engine.mjs';
import { type PartOf, type Schematic, netsOf, railWave, schematicCircuit, titleOf } from './schematic';

export const MAX_INPUTS = 10;
export type Level = 0 | 1 | null; // null is a voltage that is neither high nor low
export type TruthTable = { inputs: string[]; outputs: string[]; rows: { inputs: Level[]; outputs: Level[] }[]; switches: boolean };

type Driver = PartOf<'input'> | PartOf<'switch'> | PartOf<'rail'>;
/** Logic inputs, switches that stay where they are put, and square-wave supplies. */
const drivers = ({ parts }: Schematic) => parts.filter((p): p is Driver => p.type === 'input' || (p.type === 'switch' && !p.momentary) || (p.type === 'rail' && p.shape !== 'constant'));

/** Why a circuit has no truth table, or null if it has one. */
export function noTable(s: Schematic): string | null {
  if (!s.parts.some((p) => p.type === 'gate' || p.type === 'decoder')) return 'It has no logic gates.';
  const other = s.parts.find((p) => ['capacitor', 'timer', 'motor', 'driver', 'opamp', 'comparator', 'photodiode', 'block'].includes(p.type) || (p.type === 'switch' && p.momentary) || (p.type === 'rail' && p.shape === 'sine'));
  if (other) return `Its outputs depend on time, because of ${other.type === 'block' ? other.block.name : other.id}.`;
  const count = drivers(s).length;
  return !count ? 'It has no inputs to change.' : count > MAX_INPUTS ? `It has ${count} inputs. A table can have up to ${MAX_INPUTS}.` : null;
}

export function truthTable(engine: Engine, s: Schematic): TruthTable {
  const reason = noTable(s);
  if (reason) throw new Error(reason);
  const nets = netsOf(s), list = drivers(s), { circuit } = schematicCircuit(s, nets);
  // A square wave becomes a steady level, which the table sets like any other input.
  for (const e of circuit.elements) if (e.type === 'voltage' && e.wave.kind === 'square') e.wave = { kind: 'dc', offset: 0 };
  const high = s.parts.find((p) => p.type === 'gate' || p.type === 'decoder')!.high;
  // Every label that is not simply the name of an input. Two labels on one net are two columns.
  const names = list.map((p) => titleOf(p, nets)), outputs = new Map<string, string>();
  for (const p of s.parts) if ((p.type === 'label' || p.type === 'output') && !names.includes(titleOf(p, nets))) outputs.set(titleOf(p, nets), nets.at(p.from)!);
  const sim = engine.simulate(circuit);
  try {
    const rows = Array.from({ length: 2 ** list.length }, (_, row) => {
      const inputs = list.map((p, i): Level => {
        const on = (row >> (list.length - 1 - i)) & 1;
        if (p.type === 'switch') sim.set(p.id, 'closed', on ? 0 : 1); // a switch counts as 1 when it is open
        else if (p.type === 'input') sim.set(p.id, 'value', on ? p.high : p.low);
        else { const w = railWave(p); sim.set(p.id, 'value', (w.offset ?? 0) + (on ? w.amplitude ?? 0 : 0)); }
        return on ? 1 : 0;
      });
      sim.reset();
      return { inputs, outputs: [...outputs.values()].map((n): Level => { const v = sim.voltage(n) / high; return v > 0.7 ? 1 : v < 0.3 ? 0 : null; }) };
    });
    return { inputs: names, outputs: [...outputs.keys()], rows, switches: list.some((p) => p.type === 'switch') };
  } finally {
    sim.dispose();
  }
}

export function truthCsv(t: TruthTable): string {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  return `${[[...t.inputs, ...t.outputs], ...t.rows.map((r) => [...r.inputs, ...r.outputs].map((v) => (v === null ? '?' : `${v}`)))].map((r) => r.map(cell).join(',')).join('\n')}\n`;
}
