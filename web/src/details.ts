// What stands on the board for each part of a design: the real component, its reference and what it does there.
import { type BlockBoard, type Placed, makeBoard } from './board';
import { engineering } from './circuit';
import { boardProblem, makeCircuitBoard } from './circuitBoard';
import { LED_PARTS, type Part as Component } from './parts';
import type { Project } from './project';
import { LEDS, type LedColour, PART_NAMES, type Part, type Schematic, blockOf, blocksOf, netsOf, titleOf } from './schematic';

/** The groups of the parts list for the inside of blocks. */
export type BlockGroup = 'Op amp sections' | 'Resistors' | 'Capacitors' | 'Potentiometers' | 'Switch pairs' | 'Multiplier chips';
/**
 * One use of a component. `ref` is its name on the board, or null if the design cannot become a board yet. `owner` is the
 * block or the drawn part that it belongs to, and `slot` its name in the list of the parts of one block.
 */
export type Use = { ref: string | null; part: Component; group: string; inBlock: boolean; owner: string; role: string; slot?: string };
/** What was clicked: a line of a parts list, a line of the list of one block, or one drawn part. */
export type Pick = { title: string; group: string; inBlock: boolean } | { title: string; owner: string; slots?: string[] };

const NOT_PARTS: Part['type'][] = ['wire', 'ground', 'label', 'text', 'output', 'input', 'rail', 'block'];
/** The name of a drawn part's line in the parts list, or null for what is not a part. */
export function groupOf(p: Part): string | null {
  if (NOT_PARTS.includes(p.type)) return null;
  if (p.type !== 'gate') return PART_NAMES[p.type];
  return p.kind === 'and' && p.invert && p.inputs === 1 ? 'Inverter' : `${p.kind === 'xor' ? 'X' : p.invert ? 'N' : ''}${p.kind === 'and' ? 'AND' : 'OR'} gate`;
}
/** How many of each part are drawn. */
export function partCounts({ parts }: Schematic): [string, number][] {
  const totals = new Map<string, number>();
  for (const p of parts) { const name = groupOf(p); if (name) totals.set(name, (totals.get(name) ?? 0) + 1); }
  return [...totals];
}

function insideBlocks({ packages, multipliers }: BlockBoard, known: boolean): Use[] {
  const uses: Use[] = [];
  for (const { amp, sections, switches } of packages) sections.forEach(({ block: b, inputs, feedback, reset }, k) => {
    if (!b) return;
    const add = (group: BlockGroup, { ref, part }: Placed, slot: string, role: string) => uses.push({ ref: known ? ref : null, part, group, inBlock: true, owner: b.id, slot, role: `${b.name}: ${role}` });
    const half = 'AB'[k];
    add('Op amp sections', amp, 'U1', `op amp ${half}`);
    inputs.forEach((q, i) => (b.type === 'coefficient' ? add('Potentiometers', q, 'P1', `set to ${b.value.toFixed(2)}`) : add('Resistors', q, `R${i + 1}`, `input${inputs.length > 1 ? ` ${'AB'[i]}` : ''}`)));
    if (feedback) { if (b.type === 'integrator') add('Capacitors', feedback, 'C1', 'integrates'); else add('Resistors', feedback, 'Rf', 'feedback'); }
    if (reset) {
      if (reset.start) add('Resistors', reset.start, 'R2', 'sets the start value');
      add('Resistors', reset.across, 'R3', 'empties the capacitor in a reset');
      add('Switch pairs', switches!.chip, 'S1', `switch pair ${half}, for the reset`);
    }
  });
  for (const { block: b, chip } of multipliers) uses.push({ ref: known ? chip.ref : null, part: chip.part, group: 'Multiplier chips' satisfies BlockGroup, inBlock: true, owner: b.id, slot: 'U1', role: `${b.name}: multiplies` });
  return uses;
}

/** What a drawn part is set to, for the parts that have a value. */
function setTo(p: Part): string {
  switch (p.type) {
    case 'resistor': return engineering(p.ohms, 'Ω');
    case 'capacitor': return engineering(p.farads, 'F');
    case 'pot': return `${engineering(p.ohms, 'Ω')}, set to ${Math.round(p.position * 100)}%`;
    case 'led': return LEDS[p.colour].name;
    case 'transistor': return p.pnp ? 'PNP' : 'NPN';
    case 'mosfet': return p.pChannel ? 'P-channel' : 'N-channel';
    default: return '';
  }
}

export type Uses = { uses: Use[]; problem: string | null };
export function usesOf(project: Project): Uses {
  const problem = boardProblem(project), { schematic } = project, blocks = schematic ? blocksOf(schematic) : project.blocks;
  if (!schematic) return { uses: problem ? [] : insideBlocks(makeBoard(project), true), problem };
  if (problem) {
    // The blocks can still say what they are made of, without names on a board.
    const alone: Project = { ...project, schematic: undefined, blocks, wires: [], probes: [] };
    return { uses: boardProblem(alone) ? [] : insideBlocks(makeBoard(alone), false), problem };
  }
  const board = makeCircuitBoard(project), nets = netsOf(schematic), uses: Use[] = [];
  for (const p of schematic.parts) {
    const group = groupOf(p), made = board.drawn.get(p.id), title = titleOf(p, nets), text = [title, setTo(p)].filter(Boolean).join(': ');
    if (!group) continue;
    const add = ({ ref, part }: Placed, more = '') => uses.push({ ref, part, group, inBlock: false, owner: p.id, role: text + more });
    if (made) { if ('chip' in made) add(made.chip, `, pins ${made.pins.join(', ')}`); else add(made); }
    for (const extra of board.extraGates) if (extra.of === p.id) add(extra.chip, `, pins ${extra.pins.join(', ')}`);
  }
  return { uses: [...uses, ...(board.blocks ? insideBlocks(board.blocks, true) : [])], problem };
}

export type DetailLine = { part: Component; uses: Use[] };
/** The components behind what was clicked, one line for each different one. */
export function detailsOf({ uses }: Uses, pick: Pick): DetailLine[] {
  const lines = new Map<string, DetailLine>();
  for (const use of uses) {
    if ('group' in pick ? use.group !== pick.group || use.inBlock !== pick.inBlock : use.owner !== pick.owner || (pick.slots && !pick.slots.includes(use.slot!))) continue;
    const line = lines.get(use.part.lcsc);
    if (line) line.uses.push(use); else lines.set(use.part.lcsc, { part: use.part, uses: [use] });
  }
  return [...lines.values()];
}

/** The name of a drawn part or a block, for a button that selects it. */
export const ownerName = (project: Project, id: string) => {
  const p = project.schematic?.parts.find((q) => q.id === id);
  return p ? (p.type === 'block' ? blockOf(p).name : p.id) : project.blocks.find((b) => b.id === id)?.name ?? id;
};

// Read from the part numbers and the data sheets.
const LOSES = 'Class 2 ceramic: it loses capacitance under voltage';
const ABOUT: Record<string, string> = {
  C67473: 'Two op amps with JFET inputs. Typical bandwidth 5.25 MHz, slew rate 20 V/µs and offset 3 mV. It runs from ±12 V here.',
  C412448: 'Four-quadrant analog multiplier. It gives (X1 − X2)(Y1 − Y2) / 10 V, with a typical total error of 1% of full scale.',
  C145284: 'Two pairs of analog switches, about 30 Ω each. They reset the integrators.',
  C42738: 'Voltage regulator, 5 V and 100 mA. It supplies the logic side of the reset switches.',
  C318884: 'Push button, 5.1 mm square, open until it is pressed.',
  C77055: `50 V, 10%, X7R. ${LOSES}.`, C15850: `25 V, 10%, X5R. ${LOSES}.`,
  C85973: '50 V, 5%, C0G. Its value holds under voltage and temperature.', C97946: '50 V, 5%, C0G. Its value holds under voltage and temperature.',
  C125386: '63 V, 5%, polyester film, with leads. Its value holds under voltage.',
  C6811: 'Six inverters.', C337768: 'Four AND gates with two inputs.', C6838: 'Four OR gates with two inputs.', C6763: 'Four XOR gates with two inputs.',
  C10090: 'Four NAND gates with two inputs.', C6816: 'Three NAND gates with three inputs.', C546715: 'Two NAND gates with four inputs.', C350559: 'Four NOR gates with two inputs.',
  C5602: 'Decoder with three select inputs, three enables and eight outputs that are low when chosen.',
  C7377: 'Two op amps with a bandwidth of 1 MHz, for a single supply of 1.8 V to 6 V. Inputs and outputs reach both supplies.',
  C575551: 'Driver for one brushed motor: 4.5 V to 37 V, 3.5 A peak, with a current limit.',
  C72478: 'Aluminium electrolytic, 35 V. Pin 1 is positive.', C6986: 'CMOS 555 timer, 2 V to 15 V. Its output reaches both supplies.',
  C100026: 'NPN transistor, 80 V and 1 A, with a current gain of 100 to 250.', C47787: 'PNP transistor, 80 V and 1 A, with a current gain of 100 to 250.',
  C20917: 'N-channel MOSFET, 30 V, 4.7 A at 70 °C. It turns on fully from 3 V.', C15127: 'P-channel MOSFET, 30 V, 3.2 A at 70 °C. It turns on fully from 3 V.',
  C81598: 'Small fast silicon diode. Pin 1 is the cathode.', C7420365: 'Schottky diode, 40 V and 3 A. Pin 1 is the anode.',
  C40736: 'Four switches in one case, with a pitch of 1.27 mm.', C8465: 'Screw terminal for two wires, 5 mm pitch.',
  C14858: '50 V, 5%, C0G. Its value holds under voltage and temperature.', C27675: '50 V, 5%, C0G. Its value holds under voltage and temperature.', C27694: '50 V, 5%, C0G. Its value holds under voltage and temperature.',
  C100040: `50 V, 10%, X7R. ${LOSES}.`, C16033: `50 V, 10%, X7R. ${LOSES}.`, C1621: `50 V, 10%, X7R. ${LOSES}.`, C21122: `50 V, 10%, X7R. ${LOSES}.`, C1622: `50 V, 10%, X7R. ${LOSES}.`,
  C21120: `25 V, 10%, X7R. ${LOSES}.`, C106851: `16 V, 10%, X7R. ${LOSES}.`, C5673: `25 V, 10%, X5R. ${LOSES}.`, C23630: `16 V, 10%, X5R. ${LOSES}.`, C19666: `16 V, 10%, X5R. ${LOSES}.`, C45783: `25 V, 20%, X5R. ${LOSES}.`,
};
/** What to know about a component, or an empty text. */
export function aboutPart(part: Component): string {
  if (part.footprint === 'R0603') return 'Thick film, 1%, 0.1 W, 100 ppm/°C.';
  if (part.footprint === 'RES-ADJ-TH_3296W') return 'Trimmer with 25 turns, 10%, 0.5 W. The screw is on top.';
  if (part.value.startsWith('Header')) return 'Pin header, 2.54 mm pitch.';
  const colour = (Object.keys(LED_PARTS) as LedColour[]).find((c) => LED_PARTS[c].part.lcsc === part.lcsc);
  if (colour) return `About ${LEDS[colour].volts} V at 5 mA, and ${LEDS[colour].amps * 1e3} mA at most. Pin ${LED_PARTS[colour].anode} is the anode.`;
  return ABOUT[part.lcsc] ?? '';
}
