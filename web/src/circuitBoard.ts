// Turns a circuit drawn part by part into the parts and nets of a circuit board: gates are packed into logic chips and
// switches into DIP switches, and the supply, decoupling, connectors and pull-down resistors are added.
import { type BlockBoard, GND, LOGIC, MINUS, PLUS, type Placed, RUN, blockNotes, hasBoard, numbered, placeBlocks } from './board';
import type { Block } from './block';
import { engineering } from './circuit';
import {
  BUTTON, CAPACITORS, DECODER_CHIP, DECOUPLING, DIODE, DRIVER_CHIP, RAIL_OP_AMP, DIP_SWITCH, HEADERS, HEADER_2, LED_PARTS, LOGIC_CHIPS, type Logic, MOSFET_AMPS, NMOS, NPN, PMOS, PNP, POWER_DIODE, RESERVOIR, SUPPLY, TERMINAL, TIMER, TIMING,
  TRIMMERS, BULK, nearestIn, nearestOhms, resistor,
} from './parts';
import type { Project } from './project';
import { DRIVER_OHMS, LEDS, MOSFETS, type Part, type PartOf, type Schematic, blockInput, blockNets, blocksOf, endUsed, ends, netsOf, titleOf } from './schematic';

/** One gate of a logic chip or one switch of a DIP switch. A gate lists its input pins and then its output. */
export type Unit = { chip: Placed; pins: string[] };
export type LogicUnit = Unit & { logic: Logic };
export type Header = { header: Placed; title: string; signals: { net: string; name: string }[] };
export type CircuitBoard = {
  name: string;
  schematic: Schematic;
  parts: Placed[];
  notes: string[];
  /** Name of the net at a point of the drawing. */
  net: (point: [number, number]) => string;
  /** Name of the positive supply, or null if the circuit has none. */
  supplyNet: string | null;
  /** What stands in the place of each part of the drawing. Supplies, inputs and gates that need several chips have nothing. */
  drawn: Map<string, Placed | Unit | LogicUnit>;
  /** Gates that make up one that no single chip provides. */
  extraGates: (LogicUnit & { of: string })[];
  /** `power` is the pins of the supply and ground. Inputs that nothing uses are grounded, or raised to the supply. */
  chips: { chip: Placed; decoupling: Placed | null; power: [string, string]; grounded: string[]; raised: string[]; open: string[] }[];
  supply: { header: Placed; bulk: Placed } | null;
  /** A terminal and a reservoir for each supply that only feeds motors. */
  motorSupplies: { header: Placed; bulk: Placed }[];
  /** Parts with two pins that the drawing does not show. */
  added: Placed[];
  headers: Header[];
  /** What the blocks of the circuit are made of, if it has any. */
  blocks: BlockBoard | null;
};
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join(''));
/** Marks the net of a pin that is left open on purpose. */
export const OPEN = 'open ';

const CHIP_PINS: Record<Logic, string[][]> = (() => {
  const quad = [['1', '2', '3'], ['4', '5', '6'], ['9', '10', '8'], ['12', '13', '11']];
  return {
    not: [['1', '2'], ['3', '4'], ['5', '6'], ['9', '8'], ['11', '10'], ['13', '12']],
    and: quad, or: quad, xor: quad, nand: quad,
    nand3: [['1', '2', '13', '12'], ['3', '4', '5', '6'], ['9', '10', '11', '8']],
    nand4: [['1', '2', '4', '5', '6'], ['9', '10', '12', '13', '8']],
    nor: [['2', '3', '1'], ['5', '6', '4'], ['8', '9', '10'], ['11', '12', '13']],
  };
})();
/** Pins of A0 to A2, E and outputs 0 to 7, in the order of the ends of a decoder. */
export const DECODER_PINS = ['1', '2', '3', '6', '15', '14', '13', '12', '11', '10', '9', '7'];
/** Pins of the non-inverting input, inverting input and output. */
const AMP_PINS = [['3', '2', '1'], ['5', '6', '7']];
const DIP_PINS = [['1', '8'], ['2', '7'], ['3', '6'], ['4', '5']];
const VOLTS = [3, 6] as const;
/** From the least that the DRV8876 runs on to 80% of what the reservoir is rated for. */
const MOTOR_VOLTS = [4.5, 28] as const;
const PULL_DOWN = 100e3;
/** The 5 V of the reset switches, on a board that has 5 V from outside as well. */
const SWITCH_LOGIC = '+5V_RESET';
const MAX_SIGNALS = 9;

/** Whether an end of a part only listens to its net, as the inputs of logic do. */
const listens = (part: Part, end: number) => (part.type === 'gate' && end < part.inputs) || (part.type === 'decoder' && end < 4) || ((part.type === 'driver' || part.type === 'opamp') && end < 2) || (part.type === 'block' && blockInput(part, end));
/** Whether a circuit has blocks made of op amps, which run on ±12 V. */
const onTwelve = (s: Schematic) => blocksOf(s).some((b) => b.type !== 'source');
/** The supply of the blocks that a constant voltage stands for, if there is one. */
const blockRail = (volts: number) => (volts === SUPPLY ? PLUS : volts === -SUPPLY ? MINUS : null);
const constantRails = ({ parts }: Schematic) => parts.filter((p): p is PartOf<'rail'> => p.type === 'rail' && p.shape === 'constant' && p.volts !== 0);
/** Nets with a constant supply that feeds nothing but motor drivers, and the voltage of each. */
function motorSupplies(s: Schematic, nets = netsOf(s)): Map<string, number> {
  const feeds = new Map<string, boolean>(), rails = constantRails(s);
  for (const p of s.parts) if (p.type !== 'wire' && p.type !== 'label' && p.type !== 'capacitor') ends(p).forEach((e, i) => {
    const n = nets.at(e);
    if (n && endUsed(p, i) && !(p.type === 'rail' && p.shape === 'constant')) feeds.set(n, (feeds.get(n) ?? true) && p.type === 'driver' && i === 2);
  });
  return new Map(rails.flatMap((r) => { const n = nets.at(r.from)!; return n !== 'gnd' && feeds.get(n) ? [[n, Number(r.volts.toPrecision(6))] as const] : []; }));
}
/** Every supply voltage that the parts of a circuit expect, other than those of motors. */
function supplies(s: Schematic): number[] {
  const gates = s.parts.filter((p) => p.type === 'gate' || p.type === 'decoder' || p.type === 'driver' || p.type === 'opamp').map((p) => p.high);
  const nets = netsOf(s), motors = motorSupplies(s, nets), twelve = onTwelve(s);
  return [...new Set([...constantRails(s).filter((p) => !motors.has(nets.at(p.from)!) && !(twelve && blockRail(p.volts))).map((p) => p.volts), ...gates].map((v) => Number(v.toPrecision(6))))];
}

/** Why a project cannot become a board, or null if it can. */
export function boardProblem(p: Project): string | null {
  const s = p.schematic;
  if (!s) return hasBoard(p) ? null : 'Add a block that has parts first.';
  if (!s.parts.some((q) => !['wire', 'ground', 'label', 'text', 'output', 'input', 'rail', 'block'].includes(q.type)) && !onTwelve(s)) return 'The circuit has no parts to put on a board.';
  const missing = s.parts.find((q) => q.type === 'comparator' || q.type === 'photodiode');
  if (missing) return `EasyEDA export has no ${missing.type} yet, and the circuit uses one.`;
  const volts = supplies(s);
  if (volts.length > 1 || volts.some((v) => v < VOLTS[0] || v > VOLTS[1])) return `EasyEDA export needs one supply from ${VOLTS[0]} V to ${VOLTS[1]} V${onTwelve(s) ? ' beside the ±12 V of the blocks' : ''}. This circuit uses ${volts.map((v) => `${v} V`).join(' and ')}.`;
  if (s.parts.some((q) => q.type === 'driver')) {
    if (volts[0] > 5.5) return 'A motor driver takes logic of 5.5 V at most.';
    const bad = [...motorSupplies(s).values()].find((v) => v < MOTOR_VOLTS[0] || v > MOTOR_VOLTS[1]);
    if (bad !== undefined) return `The supply of a motor driver has to be ${MOTOR_VOLTS[0]} V to ${MOTOR_VOLTS[1]} V. This circuit uses ${bad} V.`;
  }
  if (!volts.length && s.parts.some((q) => q.type === 'timer')) return 'EasyEDA export needs a constant supply for the 555 timer.';
  const slanted = s.parts.find((q) => !['wire', 'label', 'text', 'output', 'input', 'rail', 'ground', 'pot', 'timer', 'decoder', 'driver'].includes(q.type) && q.from[0] !== q.to[0] && q.from[1] !== q.to[1]);
  return slanted ? `EasyEDA export needs every part level or upright, and ${slanted.id} is drawn at an angle.` : null;
}

export function makeCircuitBoard(p: Project): CircuitBoard {
  const problem = boardProblem(p), schematic = p.schematic;
  if (problem || !schematic) throw new Error(problem ?? 'This project has no schematic.');
  const { parts, place } = numbered(), notes: string[] = [];
  const nets = netsOf(schematic), all = schematic.parts, volts = supplies(schematic)[0], supplyNet = volts === undefined ? null : `+${volts}V`;
  const blocks = blocksOf(schematic), twelve = onTwelve(schematic);

  // ---- names of nets
  const joins = blockNets(schematic, nets);
  type Touch = { part: Part; end: number };
  const touching = new Map<string, Touch[]>();
  for (const part of all) if (part.type !== 'wire' && part.type !== 'label') ends(part).forEach((e, end) => {
    if (endUsed(part, end)) { const n = nets.at(e)!; touching.set(n, [...(touching.get(n) ?? []), { part, end }]); }
  });
  const used = new Set([GND, 'VREF', 'nFAULT', ...(supplyNet ? [supplyNet] : []), ...(twelve ? [PLUS, MINUS, RUN, LOGIC, SWITCH_LOGIC] : [])]), names = new Map<string, string>([['gnd', GND]]);
  const tidy = (text: string) => text.replace(/[^\p{L}\p{N}+/-]+/gu, '_').replace(/^_+|_+$/g, '') || 'NET';
  const name = (net: string, wanted: string) => {
    let full = wanted;
    for (let n = 2; used.has(full); ++n) full = `${wanted}_${n}`;
    used.add(full);
    names.set(net, full);
  };
  const motorRails = motorSupplies(schematic, nets), motorNets = new Set<string>();
  for (const r of constantRails(schematic)) {
    const n = nets.at(r.from)!, own = motorRails.get(n);
    if (n === 'gnd') continue;
    // A motor supply has its own terminal, even at the voltage of the logic.
    names.set(n, own === undefined ? (twelve && blockRail(r.volts)) || supplyNet! : own === volts || (twelve && own === SUPPLY) ? 'VMOTOR' : `+${own}V`);
    if (own !== undefined) { used.add(names.get(n)!); motorNets.add(names.get(n)!); }
  }
  const labelled = new Map<string, string>();
  for (const q of all) if (q.type === 'label') { const n = nets.at(q.from)!; if (!labelled.has(n)) labelled.set(n, q.name); }

  // Nothing drives a net that only reaches inputs of gates. With a label it is an input of the board, and otherwise it is grounded.
  const inputNets = new Map<string, string>(), grounded: string[] = [];
  for (const q of all) if (q.type === 'input' || (q.type === 'rail' && q.shape !== 'constant')) { const n = nets.at(q.from)!; if (!names.has(n) && !inputNets.has(n)) inputNets.set(n, titleOf(q, nets)); }
  // The sources of blocks are signals from outside the board.
  for (const b of blocks) if (b.type === 'source') { const n = joins.out(b.id); if (!names.has(n) && !inputNets.has(n)) inputNets.set(n, b.name); }
  for (const [n, list] of touching) {
    if (names.has(n) || !list.every(({ part, end }) => listens(part, end))) continue;
    if (labelled.has(n)) inputNets.set(n, labelled.get(n)!); else { names.set(n, GND); grounded.push(...list.map((t) => t.part.id)); }
  }
  for (const [n, list] of touching) if (!names.has(n) && list.length === 1 && list[0].part.type === 'timer' && list[0].end === 3) names.set(n, supplyNet!);
  for (const [n, text] of [...inputNets, ...labelled]) if (!names.has(n)) name(n, tidy(text));
  for (const b of blocks) { const n = joins.out(b.id); if (!names.has(n)) name(n, tidy(b.name.toUpperCase())); }
  const outputs = all.filter((q) => q.type === 'output').map((q) => nets.at(q.from)!);
  for (const n of outputs) if (!names.has(n)) name(n, 'OUTPUT');
  let next = 0;
  for (const n of nets.names) if (!names.has(n)) { do { ++next; } while (used.has(`N${next}`)); name(n, `N${next}`); }
  const net = (point: [number, number]) => names.get(nets.at(point)!)!;

  // ---- parts that stand where they are drawn
  const drawn: CircuitBoard['drawn'] = new Map(), extraGates: CircuitBoard['extraGates'] = [], added: Placed[] = [];
  const free = new Map<Logic | 'switch' | 'opamp', { chip: Placed; pins: string[][] }>(), groups: { chip: Placed; logic: Logic | 'switch' | 'opamp' }[] = [];
  const unit = (logic: Logic | 'switch' | 'opamp', on: string[]): Unit => {
    let group = free.get(logic);
    if (!group?.pins.length) {
      const chip = logic === 'switch' ? place('SW', DIP_SWITCH, {}) : logic === 'opamp' ? place('U', RAIL_OP_AMP, { 8: supplyNet!, 4: GND }) : place('U', LOGIC_CHIPS[logic], { 14: supplyNet!, 7: GND });
      group = { chip, pins: [...(logic === 'switch' ? DIP_PINS : logic === 'opamp' ? AMP_PINS : CHIP_PINS[logic])] };
      free.set(logic, group);
      groups.push({ chip, logic });
    }
    const pins = group.pins.shift()!;
    pins.forEach((pin, i) => { group.chip.pins[pin] = on[i]; });
    return { chip: group.chip, pins };
  };
  const gate = (logic: Logic, on: string[]): LogicUnit => ({ ...unit(logic, on), logic });
  const drivers: { part: PartOf<'driver'>; placed: Placed }[] = [], terminals: string[] = [];
  const timers: Placed[] = [], decoders: Placed[] = [];
  /** Nets whose voltage sets when a timer or an op amp switches. */
  const timing = new Set(all.flatMap((q) => (q.type === 'timer' ? [nets.at(ends(q)[5])!] : q.type === 'opamp' ? ends(q).slice(0, 2).map((e) => nets.at(e)!) : [])));
  const nameOf = (q: Part) => (titleOf(q, nets) === q.id ? '' : ` (${titleOf(q, nets)})`);
  const replaced = (what: string, wanted: number, got: number, unitName: string) => {
    if (Math.abs(Math.log(got / wanted)) > 0.05) notes.push(`${what} is ${engineering(got, unitName)} on the board. The circuit uses ${engineering(wanted, unitName)}, which is not in the parts list.`);
  };

  /** Large capacitors that a timer empties, by value. */
  const emptied = new Map<number, string[]>();
  for (const q of all) {
    const at = ends(q), n = at.map((e, i) => (endUsed(q, i) ? net(e) : ''));
    switch (q.type) {
      case 'resistor': {
        const placed = place('R', resistor(q.ohms), { 1: n[0], 2: n[1] });
        replaced(placed.ref, q.ohms, nearestOhms(q.ohms), 'Ω');
        drawn.set(q.id, placed);
        break;
      }
      case 'capacitor': {
        const [farads, usual] = nearestIn(CAPACITORS, q.farads), sets = at.some((e) => timing.has(nets.at(e)!) && nets.at(e) !== 'gnd');
        const placed = place('C', (sets && TIMING[farads]) || usual, { 1: n[0], 2: n[1] });
        replaced(placed.ref, q.farads, farads, 'F');
        const discharged = all.some((t) => t.type === 'timer' && at.some((e) => nets.at(e) === nets.at(ends(t)[6]) && nets.at(e) !== 'gnd'));
        if (discharged && farads >= 1e-6) emptied.set(farads, [...(emptied.get(farads) ?? []), placed.ref]);
        drawn.set(q.id, placed);
        break;
      }
      case 'diode': {
        const across = all.some((m) => m.type === 'motor' && new Set([nets.at(m.from), nets.at(m.to), nets.at(q.from), nets.at(q.to)]).size === 2 && nets.at(q.from) !== nets.at(q.to));
        const placed = across ? place('D', POWER_DIODE, { 1: n[0], 2: n[1] }) : place('D', DIODE, { 2: n[0], 1: n[1] });
        if (across) notes.push(`${placed.ref} carries the motor current each time the transistor turns off, so it is an SS34 (3 A) and not a 1N4148.`);
        drawn.set(q.id, placed);
        break;
      }
      case 'led': {
        const { part, anode } = LED_PARTS[q.colour], placed = place('D', part, { [anode]: n[0], [anode === '1' ? '2' : '1']: n[1] });
        drawn.set(q.id, placed);
        if (!all.some((r) => r.type === 'resistor' && ends(r).some((e) => nets.at(e) !== 'gnd' && at.some((o) => nets.at(o) === nets.at(e))))) notes.push(`${placed.ref} has no resistor beside it. It takes ${LEDS[q.colour].amps * 1e3} mA at most, so add one unless something else limits its current.`);
        break;
      }
      case 'transistor': {
        const placed = place('Q', q.pnp ? PNP : NPN, { 1: n[1], 2: n[0], 3: n[2] });
        drawn.set(q.id, placed);
        const motor = all.find((m): m is PartOf<'motor'> => m.type === 'motor' && [nets.at(m.from), nets.at(m.to)].includes(nets.at(at[0])));
        const base = all.find((r): r is PartOf<'resistor'> => r.type === 'resistor' && [nets.at(r.from), nets.at(r.to)].includes(nets.at(at[1])));
        if (motor && base && volts) {
          const most = (q.beta * (volts - 0.7)) / base.ohms, stall = volts / motor.ohms;
          if (most < stall) notes.push(`With ${engineering(base.ohms, 'Ω')} at its base, ${placed.ref} passes at most ${most.toFixed(1)} A at a gain of ${q.beta}, and the motor would draw ${stall.toFixed(1)} A when stalled. ${placed.ref} then has most of the supply across it and gives off up to ${((volts - most * motor.ohms) * most).toFixed(1)} W, which can be too hot for a part this size. Replace it with a MOSFET for a real motor.`);
        } else if (q.beta < 100 || q.beta > 250) notes.push(`${placed.ref} is simulated with a gain of ${q.beta}. The ${placed.part.value} has a gain of 100 to 250.`);
        break;
      }
      case 'mosfet': {
        const kind = q.pChannel ? 'p' : 'n', placed = place('Q', q.pChannel ? PMOS : NMOS, { 1: n[1], 2: n[2], 3: n[0] }), usual = MOSFETS[kind];
        drawn.set(q.id, placed);
        const motor = all.find((m): m is PartOf<'motor'> => m.type === 'motor' && [nets.at(m.from), nets.at(m.to)].includes(nets.at(at[0])));
        const stall = motor && volts ? volts / motor.ohms : 0;
        if (stall > MOSFET_AMPS[kind]) notes.push(`The motor would draw ${stall.toFixed(1)} A when stalled, and ${placed.ref} (${placed.part.value}) carries ${MOSFET_AMPS[kind]} A at most at 70 °C. Use a motor with a higher resistance, or a larger MOSFET.`);
        if (q.threshold !== usual.threshold || q.k !== usual.k || q.ohms !== usual.ohms) notes.push(`${placed.ref} is an ${placed.part.value} on the board, and its values in the simulation were changed from those of that part.`);
        break;
      }
      case 'pot': {
        const [ohms, part] = nearestIn(TRIMMERS, q.ohms), placed = place('RV', part, { 1: n[0], 3: n[1], 2: n[2] });
        replaced(placed.ref, q.ohms, ohms, 'Ω');
        notes.push(`Set ${placed.ref}${nameOf(q)} to ${Math.round(q.position * 100)}% to match the simulation. Turning it clockwise raises the setting.`);
        drawn.set(q.id, placed);
        break;
      }
      case 'decoder': {
        // An output that nothing uses is left open.
        const on = at.map((e, i) => (i > 3 && touching.get(nets.at(e)!)!.length === 1 && !labelled.has(nets.at(e)!) ? `${OPEN}${q.id}.${i}` : net(e)));
        const placed = place('U', DECODER_CHIP, { ...Object.fromEntries(on.map((name, i) => [DECODER_PINS[i], name])), 4: GND, 5: GND, 8: GND, 16: supplyNet! });
        decoders.push(placed);
        drawn.set(q.id, placed);
        break;
      }
      case 'driver': {
        // Pin 16 low takes enable and direction as they are here, and pin 7 low is chopping with automatic retry.
        const placed = place('U', DRIVER_CHIP, {
          1: n[0], 2: n[1], 3: supplyNet!, 4: 'nFAULT', 5: 'VREF', 7: GND, 8: n[3], 9: GND, 10: n[4], 11: n[2], 15: GND, 16: GND, 17: GND,
        });
        for (const [pin, what] of [['6', 'IPROPI'], ['12', 'VCP'], ['13', 'CPH'], ['14', 'CPL']]) placed.pins[pin] = `${placed.ref}_${what}`;
        drivers.push({ part: q, placed });
        drawn.set(q.id, placed);
        break;
      }
      case 'timer': {
        const pins = Object.fromEntries(at.map((e, i) => {
          if (i === 0 && !q.groundPin) return ['1', GND];
          if (i === 3 && !q.resetPin) return ['4', net(at[7])];
          return [`${i + 1}`, net(e)];
        }));
        const placed = place('U', TIMER, pins);
        timers.push(placed);
        drawn.set(q.id, placed);
        if (touching.get(nets.at(at[4])!)!.length === 1) added.push(place('C', nearestIn(CAPACITORS, 10e-9)[1], { 1: pins[5], 2: GND }));
        break;
      }
      case 'motor': {
        const placed = place('J', TERMINAL, { 1: n[0], 2: n[1] });
        terminals.push(placed.ref);
        drawn.set(q.id, placed);
        break;
      }
      case 'switch':
        // Pins 1 and 2 are joined inside the button, and so are 3 and 4.
        drawn.set(q.id, q.offBoard ? place('J', HEADER_2, { 1: n[0], 2: n[1] }) : q.momentary ? place('SW', BUTTON, { 1: n[0], 2: n[0], 3: n[1], 4: n[1] }) : unit('switch', n));
        break;
      case 'opamp': drawn.set(q.id, unit('opamp', n)); break;
      case 'gate': {
        const inputs = n.slice(0, -1), out = n.at(-1)!, plain = q.kind, inverted: Logic | null = q.kind === 'and' ? 'nand' : q.kind === 'or' ? 'nor' : null;
        if (plain === 'and' && q.invert && (inputs.length === 3 || inputs.length === 4)) { drawn.set(q.id, gate(inputs.length === 3 ? 'nand3' : 'nand4', [...inputs, out])); break; }
        if (inputs.length === 1 && q.invert) { drawn.set(q.id, gate('not', [...inputs, out])); break; }
        if (inputs.length === 2 && !(q.invert && !inverted)) { drawn.set(q.id, gate(q.invert ? inverted! : plain, [...inputs, out])); break; }
        // One input is a buffer, more than two are a chain, and an inverted XOR is an XOR and an inverter.
        const add = (logic: Logic, on: string[]) => extraGates.push({ ...gate(logic, on), of: q.id });
        if (inputs.length === 1) { add('and', [inputs[0], inputs[0], out]); break; }
        const inside = (k: number) => `${q.id}.${k}`, last = q.invert && !inverted ? inside(inputs.length) : out;
        let sum = inputs[0];
        for (let k = 1; k < inputs.length; ++k) {
          const end = k === inputs.length - 1, to = end ? last : inside(k);
          add(end && q.invert && inverted ? inverted : plain, [sum, inputs[k], to]);
          sum = to;
        }
        if (last !== out) add('not', [last, out]);
        break;
      }
      default: break; // text has nothing on the board, and wires, labels, grounds, supplies, inputs and outputs are nets or connectors
    }
  }
  for (const [farads, refs] of emptied) {
    const one = refs.length === 1;
    notes.push(`${listed(refs)} (${engineering(farads, 'F')}) ${one ? 'empties' : 'empty'} straight through pin 7 of ${one ? 'the timer' : 'their timers'}, where the current can pass the 150 mA limit of the TLC555. A capacitor of 100 nF with a resistor ${Math.round(farads / 100e-9)} times larger gives the same time. Ceramic capacitors this large also lose value under voltage, which shortens the time.`);
  }
  const cables = all.filter((q): q is PartOf<'switch'> => q.type === 'switch' && !!q.offBoard);
  if (cables.length) notes.push(`${listed(cables.map((q) => titleOf(q, nets)))} ${cables.length > 1 ? 'connect to the headers' : 'connects to the header'} ${listed(cables.map((q) => (drawn.get(q.id) as Placed).ref))}.`);
  if (grounded.length) notes.push(`Nothing drives an input of ${[...new Set(grounded)].join(' or ')}, so the board grounds it.`);

  // ---- parts that the drawing does not show
  const chips: CircuitBoard['chips'] = groups.map(({ chip, logic }) => {
    const spare = free.get(logic)!.chip === chip ? free.get(logic)!.pins : [], gates = logic !== 'switch';
    // An op amp that nothing uses compares ground with the supply, so its output stays low.
    const amp = logic === 'opamp', low = spare.flatMap((pins) => (amp ? pins.slice(0, 1) : gates ? pins.slice(0, -1) : pins)), raised = amp ? spare.map((pins) => pins[1]) : [], open = gates ? spare.map((pins) => pins.at(-1)!) : [];
    for (const pin of low) chip.pins[pin] = GND;
    for (const pin of raised) chip.pins[pin] = supplyNet!;
    for (const pin of open) chip.pins[pin] = `${OPEN}${chip.ref}.${pin}`;
    return { chip, decoupling: gates ? place('C', DECOUPLING, { 1: supplyNet!, 2: GND }) : null, power: amp ? ['8', '4'] : ['14', '7'], grounded: low, raised, open };
  });
  for (const timer of timers) added.push(place('C', DECOUPLING, { 1: timer.pins[8], 2: GND }));
  for (const decoder of decoders) added.push(place('C', DECOUPLING, { 1: decoder.pins[16], 2: GND }));
  if (terminals.length) notes.push(terminals.length > 1 ? `The motors connect to the screw terminals ${listed(terminals)}.` : `The motor connects to the screw terminal ${terminals[0]}.`);
  if (drivers.length) {
    // Half of the logic supply sets the scale, and the resistor at pin 6 the limit: 1 mA flows from it for each ampere in the motor.
    const half = volts / 2, setting = ({ limit }: PartOf<'driver'>) => half / (limit * 1e-3);
    const held = new Map<string, string[]>();
    for (const { part, placed: { ref, pins } } of drivers) {
      added.push(place('R', resistor(setting(part)), { 1: pins[6], 2: GND }), place('C', DECOUPLING, { 1: pins[11], 2: GND }), place('C', DECOUPLING, { 1: pins[12], 2: pins[11] }), place('C', nearestIn(CAPACITORS, 22e-9)[1], { 1: pins[13], 2: pins[14] }));
      const motor = all.find((m): m is PartOf<'motor'> => m.type === 'motor' && [m.from, m.to].every((e) => [pins[8], pins[10]].includes(net(e))));
      const from = motorRails.get(nets.at(ends(part)[2])!) ?? volts, stall = motor ? from / (motor.ohms + 2 * DRIVER_OHMS) : 0;
      if (stall > part.limit) held.set(`${part.limit} ${stall.toFixed(1)}`, [...(held.get(`${part.limit} ${stall.toFixed(1)}`) ?? []), ref]);
    }
    added.push(place('R', resistor(10e3), { 1: supplyNet!, 2: 'VREF' }), place('R', resistor(10e3), { 1: 'VREF', 2: GND }), place('R', resistor(10e3), { 1: supplyNet!, 2: 'nFAULT' }));
    for (const [key, refs] of held) { const [limit, stall] = key.split(' '); notes.push(`${listed(refs)} (DRV8876) ${refs.length > 1 ? 'hold their motors' : 'holds its motor'} to ${limit} A. A stalled motor would draw ${stall} A, so it starts with ${Math.round((100 * Number(limit)) / Number(stall))}% of its full torque.`); }
    const most = Math.max(...drivers.map(({ part }) => part.limit)), watts = most ** 2 * 2 * DRIVER_OHMS * 1.5;
    notes.push(`At ${most} A a driver gives off about ${watts.toFixed(1)} W when hot, and warms by about ${Math.round(watts * 44.3)} °C on the data sheet's test board. Solder the pad under it to a ground plane with vias.`);
    notes.push('The faults of the drivers share one output, nFAULT, which is low during a fault. Do not connect it to a controller that takes less than the logic supply.');
  }
  const motorSupply = [...motorNets].map((n) => ({ header: place('J', TERMINAL, { 1: n, 2: GND }), bulk: place('C', RESERVOIR, { 1: n, 2: GND }) }));
  if (motorSupply.length) notes.push(`The motor supply connects to ${listed(motorSupply.map(({ header }) => `${header.ref} (${header.pins[1]})`))}, with pin 1 positive. The board has no fuse and no protection against a reversed battery.`);
  const supply = supplyNet ? { header: place('J', HEADER_2, { 1: supplyNet, 2: GND }), bulk: place('C', BULK, { 1: supplyNet, 2: GND }) } : null;
  // An input that is not connected would float, so each one that a gate reads is held low.
  for (const n of inputNets.keys()) if (touching.get(n)?.some((t) => listens(t.part, t.end))) added.push(place('R', resistor(PULL_DOWN), { 1: names.get(n)!, 2: GND }));

  let made: BlockBoard | null = null;
  if (twelve) {
    const { out, input } = joins, driver = (b: Block, port: number) => {
      const n = input(b.id, port), from = blocks.find((q) => out(q.id) === n);
      return from ?? (names.get(n) === GND && touching.get(n)!.every(({ part, end }) => listens(part, end)) ? null : 'other');
    };
    made = placeBlocks(blocks, { out: (b) => names.get(out(b.id))!, input: (b, port) => names.get(input(b.id, port))! }, place, supplyNet === LOGIC ? SWITCH_LOGIC : LOGIC);
    // As if the far end of every resistor were at ground, which is the most that it can take.
    const extra = (b: Block) => all.reduce((sum, q) => sum + (ends(q).some((e) => nets.at(e) === out(b.id)) ? (q.type === 'resistor' || q.type === 'pot' ? 1 / q.ohms : 0) : 0), 0);
    notes.push(...blockNotes(blocks, driver, extra));
    for (const b of blocks) {
      const chips = (touching.get(out(b.id)) ?? []).filter(({ part, end }) => part.type !== 'block' && listens(part, end)).map((t) => t.part.id);
      if (chips.length) notes.push(`${b.name} can reach ±10 V or more, and ${listed([...new Set(chips)])} ${chips.length > 1 ? 'take' : 'takes'} 0 V to ${volts} V at an input. Put a resistor of 100 kΩ between them, or the chip can be damaged.`);
    }
    if (supplyNet) notes.push(`The board takes two supplies: ±12 V for the blocks, and ${volts} V for the rest.`);
  }

  const inputNames = new Set(inputNets.values()), seen = new Set<string>();
  // A label that is there more than once joins parts of the drawing, so it is not an output of the board.
  const times = new Map<string, number>();
  for (const q of all) if (q.type === 'label') times.set(q.name, (times.get(q.name) ?? 0) + 1);
  const passed = ([n]: [string, string]) => !touching.get(n)!.every((t) => t.part.type === 'input' || t.part.type === 'rail' || (t.part.type === 'block' && t.part.block.type === 'source'));
  const inputSignals = [...inputNets].filter(passed).map(([n, title]) => ({ net: names.get(n)!, name: title }));
  const outputSignals = all.flatMap((q) => {
    if (q.type !== 'label' && q.type !== 'output') return [];
    const n = nets.at(q.from)!, title = q.type === 'label' ? q.name : 'Output';
    if (inputNames.has(title) || seen.has(title) || (q.type === 'label' && times.get(title)! > 1) || [GND, supplyNet].includes(names.get(n)!) || !touching.has(n)) return [];
    seen.add(title);
    return [{ net: names.get(n)!, name: title }];
  });
  // As in a block diagram, what the scope shows of the blocks has a connector.
  for (const b of blocks) {
    const n = joins.out(b.id), own = names.get(n)!;
    if (b.type !== 'source' && p.probes.includes(n) && !outputSignals.some((o) => o.net === own)) outputSignals.push({ net: own, name: b.name });
  }
  const headers: Header[] = [];
  for (const [title, list] of [['Inputs', inputSignals], ['Outputs', outputSignals]] as const) for (let i = 0; i < list.length; i += MAX_SIGNALS) {
    const signals = list.slice(i, i + MAX_SIGNALS), pins = Object.fromEntries([...signals.map((x) => x.net), GND].map((v, k) => [k + 1, v]));
    headers.push({ header: place('J', HEADERS[signals.length + 1], pins), title: i ? `${title}, continued` : title, signals });
  }
  if (drivers.length) headers.push({ header: place('J', HEADERS[2], { 1: 'nFAULT', 2: GND }), title: 'Status', signals: [{ net: 'nFAULT', name: 'nFAULT' }] });
  const idle = [...inputNets].filter((x) => !passed(x)).map(([, title]) => title);
  if (idle.length) notes.push(`${idle.join(' and ')} ${idle.length > 1 ? 'are' : 'is'} not used by any part of this circuit, so the board leaves ${idle.length > 1 ? 'them' : 'it'} out.`);
  const analog = blocks.filter((b) => b.type === 'source' && inputSignals.some((x) => x.net === names.get(joins.out(b.id)))).map((b) => b.name);
  if (analog.length) notes.push(`${headers[0].header.ref} takes ${listed(analog)}, which ${analog.length > 1 ? 'are signals' : 'is a signal'} of up to ±10 V.`);
  if (inputSignals.length > analog.length) notes.push(`${headers[0].header.ref} takes the ${analog.length ? 'logic ' : ''}inputs. Drive them with 0 V and ${volts ?? 5} V logic. An input of a gate that is left unconnected reads 0.`);
  if (!drivers.length && !headers.some((h) => h.title.startsWith('Outputs'))) notes.push('No output has a connector, because the circuit has no labels or outputs to name one.');

  // A pin with nothing else on its net is left open.
  const count = new Map<string, number>();
  for (const q of parts) for (const n of Object.values(q.pins)) count.set(n, (count.get(n) ?? 0) + 1);
  const alone = parts.flatMap((q) => Object.entries(q.pins).filter(([, n]) => !n.startsWith(OPEN) && n !== GND && n !== supplyNet && !/\.spare$/.test(n) && count.get(n) === 1).map(([pin]) => `${q.ref} pin ${pin}`));
  if (alone.length) notes.push(`Nothing is connected to ${alone.join(', ')}.`);
  return { name: p.name, schematic, parts, notes, net, supplyNet, drawn, extraGates, chips, supply, motorSupplies: motorSupply, added, headers, blocks: made };
}
