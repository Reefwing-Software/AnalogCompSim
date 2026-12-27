// Turns a project into the parts and nets of a circuit board: the component circuit that is simulated,
// packed two op amps to a TL072, with supplies, decoupling and connectors added.
import { engineering, summerOhms, integratorOhms } from './circuit';
import { BULK, DECOUPLING, FEEDBACK, HEADER_2, HEADER_3, MINIMUM_LOAD, OP_AMP, type Part, TIMING, TRACK, TRIMMER, resistor } from './parts';
import type { Block, Project } from './project';

export const GND = 'GND', PLUS = '+12V', MINUS = '-12V';
export type Kind = 'R' | 'C' | 'RV' | 'U' | 'J';
/** One part on the board. `pins` gives the net on each pin number. */
export type Placed = { ref: string; kind: Kind; part: Part; pins: Record<string, string> };
/** One op amp and the parts around it. */
export type Section = {
  block: Block | null;
  title: string;
  inputs: Placed[];
  feedback: Placed | null;
};
export type Package = { amp: Placed; sections: [Section, Section]; decoupling: [Placed, Placed] };
export type Connector = { header: Placed; title: string };
export type Board = {
  name: string;
  packages: Package[];
  supply: { header: Placed; bulk: [Placed, Placed] };
  connectors: Connector[];
  parts: Placed[];
  /** What the person should know before ordering the board. */
  notes: string[];
};

/** Pin numbers of each op amp in the TL072. */
export const AMP_PINS = [{ minus: '2', plus: '3', out: '1' }, { minus: '6', plus: '5', out: '7' }] as const;
export const hasBoard = (p: Project) => p.blocks.some((b) => b.type !== 'source');

/** A net name for every block: its name in capitals, made unique. */
export function netNames(p: Project): Map<string, string> {
  const used = new Set([GND]), names = new Map<string, string>();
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
    case 'integrator': return `${b.name}: integrator, ${b.gain} per second`;
    case 'summer': return `${b.name}: summer, gains ${b.gains[0]} and ${b.gains[1]}`;
    case 'inverter': return `${b.name}: inverter`;
    case 'coefficient': return `${b.name}: set the trimmer to ${b.value.toFixed(2)}`;
    case 'source': return b.name;
  }
}

export function makeBoard(p: Project): Board {
  const nets = netNames(p), parts: Placed[] = [], count: Partial<Record<Kind, number>> = {};
  const place = (kind: Kind, part: Part, pins: Record<string, string>): Placed => {
    count[kind] = (count[kind] ?? 0) + 1;
    const placed = { ref: `${kind}${count[kind]}`, kind, part, pins };
    parts.push(placed);
    return placed;
  };
  const drivers = new Map(p.wires.map((w) => [`${w.to}:${w.port}`, w.from]));
  const input = (b: Block, port: number) => {
    const from = drivers.get(`${b.id}:${port}`);
    return from === undefined ? GND : nets.get(from)!;
  };

  const blocks: (Block | null)[] = p.blocks.filter((b) => b.type !== 'source');
  if (blocks.length % 2) blocks.push(null);
  const packages: Package[] = [];
  for (let i = 0; i < blocks.length; i += 2) {
    const ampPins: Record<string, string> = { 8: PLUS, 4: MINUS };
    const amp = place('U', OP_AMP, ampPins);
    const section = (b: Block | null, k: 0 | 1): Section => {
      const pin = AMP_PINS[k], out = b ? nets.get(b.id)! : `${amp.ref}.spare`;
      // Nets inside one section hold a dot, which a block's net name cannot.
      const sum = `${amp.ref}.${k ? 'B' : 'A'}`;
      const connect = (minus: string, plus: string) => { ampPins[pin.minus] = minus; ampPins[pin.plus] = plus; ampPins[pin.out] = out; };
      // An op amp that is not used follows ground, so that it stays quiet.
      if (!b) { connect(out, GND); return { block: null, title: 'Not used', inputs: [], feedback: null }; }
      const title = titleOf(b);
      if (b.type === 'coefficient') {
        connect(out, sum);
        // Turning the screw clockwise moves the wiper towards pin 3, which raises the value.
        return { block: b, title, inputs: [place('RV', TRIMMER, { 1: GND, 2: sum, 3: input(b, 0) })], feedback: null };
      }
      connect(sum, GND);
      const ohms = b.type === 'integrator' ? [integratorOhms(b)] : b.type === 'summer' ? b.gains.map(summerOhms) : [FEEDBACK];
      return {
        block: b, title,
        inputs: ohms.map((r, port) => place('R', resistor(r), { 1: input(b, port), 2: sum })),
        feedback: b.type === 'integrator' ? place('C', TIMING[b.farads], { 1: sum, 2: out }) : place('R', resistor(FEEDBACK), { 1: sum, 2: out }),
      };
    };
    packages.push({
      amp,
      sections: [section(blocks[i], 0), section(blocks[i + 1], 1)],
      decoupling: [place('C', DECOUPLING, { 1: PLUS, 2: GND }), place('C', DECOUPLING, { 1: MINUS, 2: GND })],
    });
  }

  const supply = {
    header: place('J', HEADER_3, { 1: PLUS, 2: GND, 3: MINUS }),
    bulk: [place('C', BULK, { 1: PLUS, 2: GND }), place('C', BULK, { 1: MINUS, 2: GND })] as [Placed, Placed],
  };
  const connector = (b: Block, title: string): Connector => ({ header: place('J', HEADER_2, { 1: nets.get(b.id)!, 2: GND }), title });
  const sources = p.blocks.filter((b) => b.type === 'source' && p.wires.some((w) => w.from === b.id));
  const outputs = p.blocks.filter((b) => b.type !== 'source' && p.probes.includes(b.id));
  const connectors = [...sources.map((b) => connector(b, `${b.name}: input`)), ...outputs.map((b) => connector(b, `${b.name}: output`))];
  return { name: p.name, packages, supply, connectors, parts, notes: notesFor(p, sources.length, connectors) };
}

/** The resistance that each block's output has to drive. */
function loadOf(p: Project, b: Block): number {
  const conductance = p.wires.filter((w) => w.from === b.id).reduce((total, w) => {
    const to = p.blocks.find((x) => x.id === w.to)!;
    const ohms = to.type === 'integrator' ? integratorOhms(to) : to.type === 'summer' ? summerOhms(to.gains[w.port]) : to.type === 'coefficient' ? TRACK : FEEDBACK;
    return total + 1 / ohms;
  }, b.type === 'summer' || b.type === 'inverter' ? 1 / FEEDBACK : 0);
  return 1 / conductance;
}

function notesFor(p: Project, sources: number, connectors: Connector[]): string[] {
  const notes: string[] = [], working = p.blocks.filter((b) => b.type !== 'source');
  const started = working.filter((b) => b.type === 'integrator' && b.initial !== 0).map((b) => b.name);
  if (started.length) notes.push(`The board has no reset circuit, so ${started.join(' and ')} will start near 0 V, not at the simulated start value.${sources ? '' : ' With no input signal either, the outputs will stay near 0 V.'}`);
  const open = working.flatMap((b) => (b.type === 'summer' ? [0, 1] : [0]).filter((port) => !p.wires.some((w) => w.to === b.id && w.port === port))
    .map((port) => (b.type === 'summer' ? `${b.name} input ${'AB'[port]}` : `the input of ${b.name}`)));
  if (open.length) notes.push(`Nothing is connected to ${open.join(' or ')}, so the board grounds it, as the simulation does.`);
  for (const b of working) {
    const load = loadOf(p, b);
    if (load < MINIMUM_LOAD) notes.push(`${b.name} drives ${engineering(load, 'Ω')}. The TL072 is specified down to ${engineering(MINIMUM_LOAD, 'Ω')}, so its output may clip earlier than simulated. A smaller capacitor or a lower gain raises the load resistance.`);
  }
  if (!connectors.some((c) => c.title.endsWith('output'))) notes.push('No output has a connector. Show a block in the scope to give it one.');
  return notes;
}

// ---- parts list

export type Line = { refs: string[]; part: Part };
/** One line for each different part. */
export function partsList(board: Board): Line[] {
  const lines = new Map<string, Line>();
  for (const { ref, part } of board.parts) {
    const line = lines.get(part.lcsc);
    if (line) line.refs.push(ref); else lines.set(part.lcsc, { refs: [ref], part });
  }
  return [...lines.values()];
}
/** The columns that JLCPCB assembly reads, then two for people. */
export function partsCsv(board: Board): string {
  const cell = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
  const rows = partsList(board).map(({ refs, part }) => [part.value, refs.join(','), part.footprint, part.lcsc, refs.length, `${part.maker} ${part.mpn}`]);
  return `\ufeff${[['Comment', 'Designator', 'Footprint', 'JLCPCB Part #', 'Quantity', 'Manufacturer part'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
