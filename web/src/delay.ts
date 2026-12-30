// Times how long a circuit takes to answer a change at one of its inputs, with its parts as marked and at the worst ends
// of their tolerances.
import type { Engine, PrimitiveElement, Simulation } from '../../engine/js/engine.mjs';
import { CAPACITOR_TOLERANCE, RESISTOR_TOLERANCE, engineering, spread } from './circuit';
import { resume } from './runner';
import { type Part, type PartOf, type Schematic, hasBlocks, lightOf, netTitle, netsOf, schematicCircuit, titleOf } from './schematic';

export type Stimulus = PartOf<'photodiode' | 'input' | 'switch'>;
export const stimuli = ({ parts }: Schematic) => parts.filter((p): p is Stimulus => p.type === 'photodiode' || p.type === 'input' || p.type === 'switch');
/** The nets that can be timed: those with a label or an output. */
export function answers(s: Schematic): string[] {
  const nets = netsOf(s);
  return [...new Set(s.parts.flatMap((p) => (p.type === 'label' || p.type === 'output' ? [nets.at(p.from)!] : [])))].filter((n) => n !== 'gnd');
}
/** Why a circuit has nothing to time, or null if it has. */
export const noDelay = (s: Schematic): string | null => (hasBlocks(s) ? 'It has blocks, whose parts this does not cover.' : !stimuli(s).length ? 'It has no input, switch or photodiode to change.' : !answers(s).length ? 'It has no label or output to time.' : null);

/** How far a value can be from what is marked, as a fraction. A supply is exact unless it says otherwise. */
export const toleranceOf = (p: PartOf<'resistor' | 'capacitor' | 'rail'>) => p.tolerance ?? (p.type === 'resistor' ? RESISTOR_TOLERANCE : p.type === 'capacitor' ? CAPACITOR_TOLERANCE : 0);

// ---- tolerances

/** Something with a tolerance. Its place in it runs from -1 to 1, with 0 for the value that is marked. */
type Knob = { id: string; name: string; /** What it is at a place. */ says: (place: number) => string };
type Places = ReadonlyMap<string, number>;
/** Supplies of one voltage are one supply, and logic and comparators that name that voltage run on it. */
const supplyId = (volts: number) => `supply ${volts}`;
const isSupply = (p: Part): p is PartOf<'rail'> => p.type === 'rail' && p.shape === 'constant';
const lightAt = (p: PartOf<'photodiode'>, place: number) => p.amps + Math.max(0, place) * (p.most - p.amps);

function knobsOf(s: Schematic): Knob[] {
  const nets = netsOf(s), knobs = new Map<string, Knob>();
  for (const p of s.parts) {
    const name = titleOf(p, nets), add = (says: Knob['says'], id = p.id, as = name) => knobs.set(id, { id, name: as, says });
    if (p.type === 'resistor' && toleranceOf(p)) add((k) => engineering(p.ohms * (1 + k * toleranceOf(p)), 'Ω'));
    if (p.type === 'capacitor' && toleranceOf(p)) add((k) => engineering(p.farads * (1 + k * toleranceOf(p)), 'F'));
    if (isSupply(p) && toleranceOf(p)) add((k) => engineering(p.volts * (1 + k * toleranceOf(p)), 'V'), supplyId(p.volts), `${p.volts} V supply`);
    if (p.type === 'comparator' && p.offset) add((k) => `offset ${engineering(k * p.offset, 'V')}`);
    if (p.type === 'photodiode' && p.most > p.amps) add((k) => `${engineering(lightAt(p, k), 'A')} when lit`);
  }
  return [...knobs.values()];
}

/** The circuit with every part at its place, as it is drawn and as the engine solves it. */
function circuitAt(s: Schematic, places: Places): { parts: Part[]; elements: PrimitiveElement[] } {
  const place = (id: string) => places.get(id) ?? 0, scales = new Map<number, number>();
  for (const p of s.parts) if (isSupply(p)) scales.set(p.volts, 1 + place(supplyId(p.volts)) * Math.max(...s.parts.filter((q) => isSupply(q) && q.volts === p.volts).map((q) => toleranceOf(q as PartOf<'rail'>))));
  const parts = s.parts.map((p): Part => {
    const own = place(p.id), scale = (volts: number) => volts * (scales.get(volts) ?? 1);
    if (p.type === 'resistor') return { ...p, ohms: p.ohms * (1 + own * toleranceOf(p)) };
    if (p.type === 'capacitor') return { ...p, farads: p.farads * (1 + own * toleranceOf(p)) };
    if (p.type === 'photodiode') return { ...p, amps: lightAt(p, own) };
    if (isSupply(p)) return { ...p, volts: scale(p.volts) };
    return 'high' in p ? { ...p, high: scale(p.high) } : p;
  });
  const offsets = new Map(s.parts.flatMap((p) => (p.type === 'comparator' ? [[p.id, place(p.id) * p.offset]] : [])));
  return { parts, elements: schematicCircuit({ ...s, parts }).circuit.elements.map((e) => (e.type === 'comparator' ? { ...e, offset: offsets.get(e.id) } : e)) };
}

// ---- the part of a circuit that decides a voltage

/** The nets that an element puts current into, and those that it only reads. */
function nodesOf(e: PrimitiveElement): { joins: string[]; reads: string[] } {
  switch (e.type) {
    case 'gate': case 'product': return { joins: [e.out], reads: e.inputs };
    case 'sum': case 'integral': return { joins: [e.out], reads: e.inputs.map((i) => i.node) };
    case 'comparator': case 'opamp': return { joins: [e.out], reads: [e.plus, e.minus] };
    case 'mosfet': return { joins: [e.drain, e.source], reads: [e.gate] };
    case 'transistor': return { joins: [e.collector, e.base, e.emitter], reads: [] };
    case 'timer': return { joins: [0, 2, 4, 6, 7].map((k) => e.pins[k]), reads: [1, 3, 5].map((k) => e.pins[k]) };
    default: return { joins: e.nodes, reads: [] };
  }
}
/**
 * Everything that the voltage of a net depends on. What only listens to it is left out, which changes nothing, because
 * inputs draw no current. A supply holds its net whatever else is there, so the search stops at one.
 */
export function causesOf(elements: PrimitiveElement[], net: string): PrimitiveElement[] {
  const joined = new Map<string, PrimitiveElement[]>(), held = new Map<string, PrimitiveElement>();
  for (const e of elements) {
    for (const n of nodesOf(e).joins) joined.set(n, [...(joined.get(n) ?? []), e]);
    if (e.type === 'voltage' && e.nodes[1] === 'gnd') held.set(e.nodes[0], e);
  }
  const kept = new Set<PrimitiveElement>(), seen = new Set(['gnd']), queue = [net];
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    if (seen.has(n)) continue;
    seen.add(n);
    for (const e of held.has(n) ? [held.get(n)!] : joined.get(n) ?? []) {
      if (kept.has(e)) continue;
      kept.add(e);
      const { joins, reads } = nodesOf(e);
      queue.push(...joins, ...reads);
    }
  }
  return elements.filter((e) => kept.has(e));
}

// ---- timing

export type Question = {
  schematic: Schematic;
  /** The part that changes: a light, an input or a switch goes over to its other state. */
  stimulus: string;
  /** The net that answers. */
  net: string;
  /** The longest that the answer can take, in seconds. The circuit gets as long to settle first. */
  limit: number;
  /** Where to start from, such as the run on the screen. Everything starts empty without it. */
  from?: Simulation | null;
  /** Nets to record. */
  probes?: string[];
};
export type Timing = {
  /** Seconds from the change to the moment when the answer reaches the level that it stays at. */
  delay: number;
  /** When each gate and comparator with a delay last changed, in the order of time. */
  path: { id: string; at: number }[];
  /** Rows of seconds since the change and the voltage of each probe. */
  trace: Float64Array;
};
const SAMPLES = 2000, SETTLING = 1000;

const delayed = (e: PrimitiveElement) => e.type === 'comparator' || (e.type === 'gate' && !!e.delay);
/** Changes what drives the circuit. */
function change(sim: Simulation, p: Stimulus) {
  if (p.type === 'photodiode') sim.set(lightOf(p.id), 'value', p.lit ? p.dark : p.amps);
  else if (p.type === 'input') sim.set(p.id, 'value', p.on ? p.low : p.high);
  else sim.set(p.id, 'closed', p.closed ? 0 : 1);
}

/** Simulates one set of parts, or gives null if the net had no lasting change within `horizon` seconds. */
function timeOnce(engine: Engine, q: Question, places: Places, horizon: number, step = horizon / SAMPLES): Timing | null {
  const s = q.schematic, set = circuitAt(s, places), stimulus = stimuli(set).find((p) => p.id === q.stimulus)!, title = netTitle(s, q.net);
  const elements = causesOf(set.elements, q.net), known = new Set(q.from?.circuit.elements.map((e) => `${e.type} ${e.id}`));
  if (!elements.some((e) => e.id.split('.')[0] === stimulus.id)) throw new Error(`${title} does not depend on ${titleOf(stimulus, netsOf(s))}.`);
  if (q.from) for (const e of elements) if (known.has(`${e.type} ${e.id}`)) resume(e, q.from);
  const nets = new Set(elements.flatMap((e) => { const { joins, reads } = nodesOf(e); return [...joins, ...reads]; })), probes = [q.net, ...(q.probes ?? []).map((n) => (nets.has(n) ? n : 'gnd'))], width = probes.length + 1;
  const sim = engine.simulate({ elements, step: q.limit / SETTLING });
  try {
    const rest = sim.run({ samples: SETTLING, probes: [q.net] }), start = sim.time, before = sim.voltage(q.net);
    change(sim, stimulus);
    // Much can happen in the first moments, such as a photodiode that stops conducting, so they get finer steps.
    const rows: Float64Array[] = [];
    for (let finer = 256; finer > 1; finer /= 2) { sim.setStep(step / finer); rows.push(sim.run({ samples: 8, probes })); }
    sim.setStep(step);
    rows.push(sim.run({ samples: Math.max(1, Math.round((start + horizon - sim.time) / step)), probes }));
    const trace = new Float64Array(rows.reduce((n, r) => n + r.length, 0)), samples = trace.length / width;
    rows.reduce((at, r) => { trace.set(r, at); return at + r.length; }, 0);
    const after = trace[(samples - 1) * width + 1], swing = after - before;
    for (let i = 0; i < trace.length; i += width) trace[i] -= start;
    const levels = elements.flatMap((e) => (e.type === 'gate' && e.out === q.net ? [e.high ?? 5] : []));
    // Half way over. A logic net has to go from one level to the other.
    if (Math.abs(swing) < 0.5 * Math.min(1, ...levels)) return null;
    const over = (v: number) => (v - before) / swing >= 0.5;
    for (let i = SETTLING / 2; i < SETTLING; ++i) if (over(rest[2 * i + 1])) throw new Error(`${title} changes by itself, so there is no single delay to time.`);
    const path = elements.flatMap((e) => (delayed(e) && sim.state(e.id, 1) > start ? [{ id: e.id, at: sim.state(e.id, 1) - start }] : [])).sort((a, b) => a.at - b.at);
    const driver = elements.find((e) => delayed(e) && nodesOf(e).joins[0] === q.net), loaded = elements.some((e) => e.type === 'capacitor' && e.nodes.includes(q.net));
    // The engine knows to a fraction of a delay when such an output changed. Any other answer is read off the trace.
    if (driver && !loaded) return { delay: sim.state(driver.id, 1) - start, path, trace };
    let i = samples - 1;
    while (i >= 0 && over(trace[i * width + 1])) --i;
    const [t0, v0] = i < 0 ? [0, before] : [trace[i * width], trace[i * width + 1]], t1 = trace[(i + 1) * width], v1 = trace[(i + 1) * width + 1];
    return { delay: t0 + ((t1 - t0) * (0.5 * (before + after) - v0)) / (v1 - v0), path, trace };
  } finally {
    sim.dispose();
  }
}

export type WorstCase = {
  typical: Timing;
  /** The longest delay that was found, and the shortest. */
  worst: Timing;
  soonest: Timing;
  /** Where each part is for the longest delay, and what that end of its tolerance alone adds. `at` runs from -1 to 1. */
  ends: { id: string; name: string; at: number; value: string; marked: string; adds: number }[];
  /** Parts that make the answer later, or sooner, at both ends of their tolerance. The worst case may lie between. */
  bent: string[];
  /** Delays of sets of parts picked at random within their tolerances, and how many sets there were. */
  random: { longest: number; shortest: number; sets: number };
  /** Simulations that it took. */
  runs: number;
};
export const RANDOM_SETS = 40;

/** The delay with the parts as marked. */
export function typicalDelay(engine: Engine, q: Question): Timing {
  const first = timeOnce(engine, q, new Map(), q.limit);
  if (!first) throw new Error(`${netTitle(q.schematic, q.net)} does not change for good within ${engineering(q.limit, 's')}.`);
  return timeOnce(engine, q, new Map(), Math.min(q.limit, 2.5 * first.delay)) ?? first;
}
/** The delay with chosen parts away from their marked values, by id, from -1 to 1 for the ends of their tolerances. */
export const delayAt = (engine: Engine, q: Question, places: Places, step?: number) => timeOnce(engine, q, places, q.limit, step)?.delay ?? Infinity;

/**
 * Looks for the parts, within their tolerances, that make the delay longest and shortest. Each part goes to both ends of
 * its tolerance while the others are as marked, and the ends that delay the most are put together. That is right if the
 * delay only rises or only falls along each tolerance, so the result is then tested: with each part moved alone, to its
 * middle and to its other end, and with sets of parts picked at random. Anything longer takes its place. The same goes for
 * the shortest. It yields the share of the work that is done.
 */
export function* worstCase(engine: Engine, q: Question): Generator<number, WorstCase> {
  const typical = typicalDelay(engine, q), inside = new Set(causesOf(circuitAt(q.schematic, new Map()).elements, q.net).flatMap((e) => [e.id, e.id.split('.')[0]]));
  const onSupply = (id: string) => q.schematic.parts.some((p) => inside.has(p.id) && ((isSupply(p) && supplyId(p.volts) === id) || ('high' in p && supplyId(p.high) === id)));
  const knobs = new Map(knobsOf(q.schematic).filter((k) => inside.has(k.id) || onSupply(k.id)).map((k) => [k.id, k])), grain = 2e-6 * typical.delay;
  const total = 6 * knobs.size + RANDOM_SETS + 5;
  let runs = 2, horizon = Math.min(q.limit, 2.5 * typical.delay);
  const time = (places: Places): Timing => {
    for (;;) {
      ++runs;
      const t = timeOnce(engine, q, places, horizon);
      if (t) return t;
      if (horizon >= q.limit) throw new Error(`With some parts in their tolerances, ${netTitle(q.schematic, q.net)} does not change for good within ${engineering(q.limit, 's')}.`);
      horizon = Math.min(q.limit, 2 * horizon);
    }
  };
  const done = () => Math.min(0.99, runs / total);

  const alone = new Map<string, { late: number; adds: number }>(), bent: string[] = [];
  for (const [id, { name }] of knobs) {
    const high = time(new Map([[id, 1]])).delay - typical.delay;
    yield done();
    const low = time(new Map([[id, -1]])).delay - typical.delay;
    yield done();
    if (Math.max(Math.abs(high), Math.abs(low)) <= grain) continue;
    alone.set(id, high >= low ? { late: 1, adds: high } : { late: -1, adds: low });
    if (Math.min(high, low) > grain || Math.max(high, low) < -grain) bent.push(name);
  }
  type Found = { way: 1 | -1; places: Map<string, number>; timing: Timing };
  const [latest, soonest] = ([1, -1] as const).map((way): Found => { const places = new Map([...alone].map(([id, { late }]) => [id, way * late])); return { way, places, timing: time(places) }; });
  const beats = (t: Timing, f: Found) => f.way * (t.delay - f.timing.delay) > grain;
  /** Moves one part at a time for as long as that helps. */
  function* climb(f: Found): Generator<number, void> {
    for (let again = true, round = 0; again && round < 4; ++round) {
      again = false;
      for (const id of alone.keys()) for (const place of [0, f.places.get(id)! > 0 ? -1 : 1]) {
        const places = new Map(f.places).set(id, place), timing = time(places);
        yield done();
        if (beats(timing, f)) { Object.assign(f, { places, timing }); again = true; }
      }
    }
  }
  yield* climb(latest);
  yield* climb(soonest);
  const random = { longest: 0, shortest: Infinity, sets: RANDOM_SETS };
  for (let n = 1; n <= RANDOM_SETS; ++n) {
    const places = new Map([...alone.keys()].map((id) => [id, spread(`${id}/${n}/delay`)])), timing = time(places);
    random.longest = Math.max(random.longest, timing.delay);
    random.shortest = Math.min(random.shortest, timing.delay);
    yield done();
    for (const f of [latest, soonest]) if (beats(timing, f)) { Object.assign(f, { places, timing }); yield* climb(f); }
  }
  // Over the whole time, in case the answer changes again later than the shorter runs could see.
  const long = timeOnce(engine, q, latest.places, q.limit), worst = long && long.delay > latest.timing.delay * 1.01 ? long : latest.timing;
  const ends = [...alone].map(([id, { adds }]) => { const k = knobs.get(id)!, at = latest.places.get(id)!; return { id, name: k.name, at, value: k.says(at), marked: k.says(0), adds }; }).sort((x, y) => y.adds - x.adds);
  return { typical, worst, soonest: soonest.timing, ends, bent, random, runs: runs + 1 };
}
/** Runs it to the end at once. */
export function worstCaseNow(engine: Engine, q: Question): WorstCase {
  const work = worstCase(engine, q);
  for (;;) { const { done, value } = work.next(); if (done) return value; }
}

/** Both traces side by side, for a spreadsheet or to compare with a measurement. */
export function delayCsv(q: Question, { typical, worst }: Pick<WorstCase, 'typical' | 'worst'>): string {
  const names = [q.net, ...(q.probes ?? [])].map((n) => netTitle(q.schematic, n).replace(/[",\n]/g, ' ')), width = names.length + 1;
  const row = (values: ArrayLike<number>) => Array.from(values, (v, i) => (i % width ? v.toFixed(4) : v.toExponential(6))).join(',');
  const lines = Array.from({ length: Math.max(typical.trace.length, worst.trace.length) / width }, (_, i) => [typical, worst].map(({ trace }) => { const at = trace.subarray(i * width, (i + 1) * width); return at.length ? row(at) : ','.repeat(width - 1); }).join(','));
  return `${['typical', 'worst case'].flatMap((which) => [`time (s) ${which}`, ...names.map((n) => `${n} (V) simulated ${which}`)]).join(',')}\n${lines.join('\n')}\n`;
}
