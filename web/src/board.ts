// Turns a project into the parts and nets of a circuit board: the component circuit that is simulated,
// packed two op amps to a TL072 and two integrator resets to a DG403, with supplies, decoupling and connectors added.
import { engineering, integratorOhms, startOhms, summerOhms } from './circuit';
import { BULK, BUTTON, CHECKED, DECOUPLING, FEEDBACK, HEADER_2, HEADER_3, MINIMUM_LOAD, MULTIPLIER, OP_AMP, type Part, REGULATOR, RESET_OHMS, SWITCHES, TIMING, TRACK, TRIMMER, resistor } from './parts';
import { BLOCKS, type Block, type Project } from './project';

export const GND = 'GND', PLUS = '+12V', MINUS = '-12V', LOGIC = '+5V';
/** High while the integrators run, low to reset them. */
export const RUN = 'RUN';
export type Kind = 'R' | 'C' | 'RV' | 'U' | 'J' | 'SW' | 'D' | 'Q';
/** One part on the board. `pins` gives the net on each pin number. */
export type Placed = { ref: string; kind: Kind; part: Part; pins: Record<string, string> };
/** One op amp and the parts around it. */
export type Section = {
  block: Block | null;
  title: string;
  inputs: Placed[];
  feedback: Placed | null;
  /** An integrator's reset resistors: R3 across the capacitor, and R2 from a supply unless it starts at 0 V. */
  reset: { across: Placed; start: Placed | null } | null;
};
export type Package = {
  amp: Placed; sections: [Section, Section]; decoupling: [Placed, Placed];
  /** The DG403 beside a TL072 that has integrators. */
  switches: { chip: Placed; decoupling: [Placed, Placed, Placed] } | null;
};
/** An AD633, which needs no other parts than its decoupling. */
export type MultiplierChip = { block: Block; chip: Placed; title: string; decoupling: [Placed, Placed] };
/** Shared by every reset switch: a 5 V supply, a pull-up, a push button and a connector. */
export type Control = { regulator: Placed; decoupling: [Placed, Placed]; pullUp: Placed; button: Placed; header: Placed };
export type Connector = { header: Placed; title: string };
/** The parts of the blocks, and the supplies and reset that they share. */
export type BlockBoard = {
  packages: Package[];
  multipliers: MultiplierChip[];
  supply: { header: Placed; bulk: [Placed, Placed] };
  control: Control | null;
};
export type Board = BlockBoard & {
  name: string;
  connectors: Connector[];
  parts: Placed[];
  /** What the person should know before ordering the board. */
  notes: string[];
};

/** Pin numbers of each op amp in the TL072. */
export const AMP_PINS = [{ minus: '2', plus: '3', out: '1' }, { minus: '6', plus: '5', out: '7' }] as const;
/** Pin numbers of the AD633 in its SOIC package, which differ from those of the DIP. */
export const MULTIPLIER_PINS = { inputs: ['7', '1'], grounded: ['8', '2', '4'], out: '5', plus: '6', minus: '3' } as const;
/** Pin numbers of each switch pair in the DG403: `input` is closed while RUN is high, `reset` while it is low. */
export const SWITCH_PINS = [{ input: ['16', '1'], reset: ['4', '3'] }, { input: ['9', '8'], reset: ['5', '6'] }] as const;
export const hasBoard = (p: Project) => p.blocks.some((b) => b.type !== 'source');

/** A net name for every block: its name in capitals, made unique. */
export function netNames(p: Project): Map<string, string> {
  const used = new Set([GND, RUN]), names = new Map<string, string>();
  for (const b of p.blocks) {
    const base = b.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'NET';
    let name = base;
    for (let n = 2; used.has(name); ++n) name = `${base}_${n}`;
    used.add(name);
    names.set(b.id, name);
  }
  return names;
}

function titleOf(b: Block): string {
  switch (b.type) {
    case 'integrator': return `${b.name}: integrator, ${b.gain} per second, starts at ${b.initial} V`;
    case 'summer': return `${b.name}: summer, gains ${b.gains[0]} and ${b.gains[1]}`;
    case 'inverter': return `${b.name}: inverter`;
    case 'multiplier': return `${b.name}: multiplier, A x B / 10 V`;
    case 'coefficient': return `${b.name}: set the trimmer to ${b.value.toFixed(2)}`;
    case 'source': return b.name;
  }
}

/** A list of parts, and a way to add to it that numbers each kind from 1. */
export function numbered() {
  const parts: Placed[] = [], count: Partial<Record<Kind, number>> = {};
  const place = (kind: Kind, part: Part, pins: Record<string, string>): Placed => {
    count[kind] = (count[kind] ?? 0) + 1;
    const placed = { ref: `${kind}${count[kind]}`, kind, part, pins };
    parts.push(placed);
    return placed;
  };
  return { parts, place };
}

/** Net names at the output and the inputs of a block. */
type Joins = { out: (b: Block) => string; input: (b: Block, port: number) => string };
/** `logic` is the net of the 5 V that the reset switches use. */
export function placeBlocks(list: Block[], { out: outOf, input }: Joins, place: ReturnType<typeof numbered>['place'], logic = LOGIC): BlockBoard {
  // Integrators come first, so that two of them share a TL072 and a DG403.
  const working = list.filter((b) => b.type !== 'source' && b.type !== 'multiplier'), isIntegrator = (b: Block) => b.type === 'integrator';
  const blocks: (Block | null)[] = [...working.filter(isIntegrator), ...working.filter((b) => !isIntegrator(b))];
  if (blocks.length % 2) blocks.push(null);
  const packages: Package[] = [];
  for (let i = 0; i < blocks.length; i += 2) {
    const ampPins: Record<string, string> = { 8: PLUS, 4: MINUS };
    const amp = place('U', OP_AMP, ampPins);
    let switches: Package['switches'] = null;
    if (blocks[i]!.type === 'integrator') {
      // Pins 2 and 7 have no connection inside. They and the switches that are not used are grounded.
      const pins: Record<string, string> = { 11: PLUS, 12: logic, 14: MINUS, 13: GND, 15: RUN, 10: RUN, 2: GND, 7: GND };
      for (const pair of SWITCH_PINS) for (const pin of [...pair.input, ...pair.reset]) pins[pin] = GND;
      switches = {
        chip: place('U', SWITCHES, pins),
        decoupling: [place('C', DECOUPLING, { 1: PLUS, 2: GND }), place('C', DECOUPLING, { 1: MINUS, 2: GND }), place('C', DECOUPLING, { 1: logic, 2: GND })],
      };
    }
    const section = (b: Block | null, k: 0 | 1): Section => {
      const pin = AMP_PINS[k], out = b ? outOf(b) : `${amp.ref}.spare`;
      // Nets inside one section hold a dot, which a block's net name cannot.
      const sum = `${amp.ref}.${k ? 'B' : 'A'}`;
      const connect = (minus: string, plus: string) => { ampPins[pin.minus] = minus; ampPins[pin.plus] = plus; ampPins[pin.out] = out; };
      // An op amp that is not used follows ground, so that it stays quiet.
      if (!b) { connect(out, GND); return { block: null, title: 'Not used', inputs: [], feedback: null, reset: null }; }
      const title = titleOf(b);
      if (b.type === 'coefficient') {
        connect(out, sum);
        // Turning the screw clockwise moves the wiper towards pin 3, which raises the value.
        return { block: b, title, inputs: [place('RV', TRIMMER, { 1: GND, 2: sum, 3: input(b, 0) })], feedback: null, reset: null };
      }
      connect(sum, GND);
      if (b.type === 'integrator') {
        const from = `${amp.ref}.${k ? 'B' : 'A'}.in`, middle = `${amp.ref}.${k ? 'B' : 'A'}.start`, start = startOhms(b), pair = SWITCH_PINS[k];
        Object.assign(switches!.chip.pins, { [pair.input[0]]: from, [pair.input[1]]: sum, [pair.reset[0]]: middle, [pair.reset[1]]: sum });
        return {
          block: b, title,
          inputs: [place('R', resistor(integratorOhms(b)), { 1: input(b, 0), 2: from })],
          feedback: place('C', TIMING[b.farads], { 1: sum, 2: out }),
          reset: {
            across: place('R', resistor(RESET_OHMS), { 1: middle, 2: out }),
            start: start ? place('R', resistor(start), { 1: b.initial > 0 ? MINUS : PLUS, 2: middle }) : null,
          },
        };
      }
      const ohms = b.type === 'summer' ? b.gains.map(summerOhms) : [FEEDBACK];
      return {
        block: b, title,
        inputs: ohms.map((r, port) => place('R', resistor(r), { 1: input(b, port), 2: sum })),
        feedback: place('R', resistor(FEEDBACK), { 1: sum, 2: out }), reset: null,
      };
    };
    packages.push({
      amp, switches,
      sections: [section(blocks[i], 0), section(blocks[i + 1], 1)],
      decoupling: [place('C', DECOUPLING, { 1: PLUS, 2: GND }), place('C', DECOUPLING, { 1: MINUS, 2: GND })],
    });
  }

  const multipliers = list.filter((b) => b.type === 'multiplier').map((b): MultiplierChip => {
    const { inputs, grounded, out, plus, minus } = MULTIPLIER_PINS;
    const pins: Record<string, string> = { [out]: outOf(b), [plus]: PLUS, [minus]: MINUS };
    inputs.forEach((pin, port) => { pins[pin] = input(b, port); });
    for (const pin of grounded) pins[pin] = GND;
    return { block: b, chip: place('U', MULTIPLIER, pins), title: titleOf(b), decoupling: [place('C', DECOUPLING, { 1: PLUS, 2: GND }), place('C', DECOUPLING, { 1: MINUS, 2: GND })] };
  });

  const supply = {
    header: place('J', HEADER_3, { 1: PLUS, 2: GND, 3: MINUS }),
    bulk: [place('C', BULK, { 1: PLUS, 2: GND }), place('C', BULK, { 1: MINUS, 2: GND })] as [Placed, Placed],
  };
  const control: Control | null = working.some(isIntegrator) ? {
    regulator: place('U', REGULATOR, { 3: PLUS, 2: GND, 1: logic }),
    decoupling: [place('C', DECOUPLING, { 1: PLUS, 2: GND }), place('C', DECOUPLING, { 1: logic, 2: GND })],
    pullUp: place('R', resistor(10e3), { 1: logic, 2: RUN }),
    // Pins 1 and 2 are joined inside the button, and so are 3 and 4.
    button: place('SW', BUTTON, { 1: RUN, 2: RUN, 3: GND, 4: GND }),
    header: place('J', HEADER_2, { 1: RUN, 2: GND }),
  } : null;
  return { packages, multipliers, supply, control };
}

export function makeBoard(p: Project): Board {
  const nets = netNames(p), { parts, place } = numbered();
  const drivers = new Map(p.wires.map((w) => [`${w.to}:${w.port}`, w.from]));
  const input = (b: Block, port: number) => {
    const from = drivers.get(`${b.id}:${port}`);
    return from === undefined ? GND : nets.get(from)!;
  };
  const made = placeBlocks(p.blocks, { out: (b) => nets.get(b.id)!, input }, place);
  const connector = (b: Block, title: string): Connector => ({ header: place('J', HEADER_2, { 1: nets.get(b.id)!, 2: GND }), title });
  const sources = p.blocks.filter((b) => b.type === 'source' && p.wires.some((w) => w.from === b.id));
  const outputs = p.blocks.filter((b) => b.type !== 'source' && p.probes.includes(b.id));
  const connectors = [...sources.map((b) => connector(b, `${b.name}: input`)), ...outputs.map((b) => connector(b, `${b.name}: output`))];
  const notes = blockNotes(p.blocks, (b, port) => { const from = drivers.get(`${b.id}:${port}`); return from === undefined ? null : p.blocks.find((q) => q.id === from)!; });
  if (!connectors.some((c) => c.title.endsWith('output'))) notes.push('No output has a connector. Show a block in the scope to give it one.');
  return { ...made, name: p.name, connectors, parts, notes };
}

/** What drives an input: a block, null for nothing, or 'other' for something that is not a block. */
type Driver = (b: Block, port: number) => Block | 'other' | null;
/** The resistance that a block's output has to drive. `extra` is the conductance of what is not a block. */
function loadOf(blocks: Block[], b: Block, driver: Driver, extra: number): number {
  const conductance = blocks.reduce((total, to) => {
    const inputs = Array.from({ length: BLOCKS[to.type].inputs }, (_, port) => port).filter((port) => { const from = driver(to, port); return from && from !== 'other' && from.id === b.id; });
    return inputs.reduce((sum, port) => sum + 1 / (to.type === 'integrator' ? integratorOhms(to) : to.type === 'summer' ? summerOhms(to.gains[port]) : to.type === 'coefficient' ? TRACK : to.type === 'multiplier' ? Infinity : FEEDBACK), total);
  }, extra + (b.type === 'summer' || b.type === 'inverter' ? 1 / FEEDBACK : b.type === 'integrator' ? 1 / RESET_OHMS : 0));
  return 1 / conductance;
}

/** What to know about the parts of blocks before ordering them. */
export function blockNotes(blocks: Block[], driver: Driver, extra: (b: Block) => number = () => 0): string[] {
  const notes: string[] = [], working = blocks.filter((b) => b.type !== 'source');
  if (working.some((b) => b.type === 'integrator')) notes.push('Hold the reset button for about a tenth of a second after power-up, then let go to start the run. To reset from a microcontroller, pull the RUN connector low with an open-drain output.');
  if (working.some((b) => b.type === 'integrator' && startOhms(b))) notes.push('Start values are set by resistors from the ±12 V supplies, so they are as accurate as those supplies.');
  const multipliers = working.filter((b) => b.type === 'multiplier').length;
  if (multipliers) notes.push(`This board needs ${multipliers} AD633 multiplier${multipliers > 1 ? 's' : ''}, by far the most costly part here. LCSC had ${MULTIPLIER.stock} on ${CHECKED}, so check the stock before you order.`);
  const open = working.flatMap((b) => (BLOCKS[b.type].inputs === 2 ? [0, 1] : [0]).filter((port) => driver(b, port) === null)
    .map((port) => (BLOCKS[b.type].inputs === 2 ? `${b.name} input ${'AB'[port]}` : `the input of ${b.name}`)));
  if (open.length) notes.push(`Nothing is connected to ${open.join(' or ')}, so the board grounds it, as the simulation does.`);
  for (const b of working) {
    const load = loadOf(blocks, b, driver, extra(b));
    if (load < MINIMUM_LOAD) notes.push(`${b.name} drives ${engineering(load, 'Ω')}. The ${b.type === 'multiplier' ? 'AD633' : 'TL072'} is specified down to ${engineering(MINIMUM_LOAD, 'Ω')}, so its output may clip earlier than simulated. A smaller capacitor or a lower gain raises the load resistance.`);
  }
  return notes;
}

// ---- parts list

export type Line = { refs: string[]; part: Part };
/** One line for each different part. */
export function partsList(board: Pick<Board, 'parts'>): Line[] {
  const lines = new Map<string, Line>();
  for (const { ref, part } of board.parts) {
    const line = lines.get(part.lcsc);
    if (line) line.refs.push(ref); else lines.set(part.lcsc, { refs: [ref], part });
  }
  return [...lines.values()];
}
/** The columns that JLCPCB assembly reads, then two for people. */
export function partsCsv(board: Pick<Board, 'parts'>): string {
  const cell = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
  const rows = partsList(board).map(({ refs, part }) => [part.value, refs.join(','), part.footprint, part.lcsc, refs.length, `${part.maker} ${part.mpn}`]);
  return `\ufeff${[['Comment', 'Designator', 'Footprint', 'JLCPCB Part #', 'Quantity', 'Manufacturer part'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
