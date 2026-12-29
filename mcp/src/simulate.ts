// Runs a circuit without a window and measures its signals, because whole waveforms would swamp an assistant.
import type { Engine, Level } from '../../engine/js/engine.mjs';
import { USUAL } from '../../web/src/conditions';
import { measure } from '../../web/src/measure';
import { type Project, isEmpty } from '../../web/src/project';
import { LONGEST_WINDOW, type Row, SAMPLE, makeRun } from '../../web/src/runner';
import { blockNets, blocksOf, hasBlocks, netTitle, netsOf } from '../../web/src/schematic';

export const MOST_SECONDS = 20, MOST_POINTS = 100;
/** Real time after which a run is given up. AI apps commonly stop waiting after a minute. */
const PATIENCE_MS = 40_000;
/** Blocks work within ±10 V. The rest allows for rounding. */
const RANGE = 10.05;

const short = (v: number) => Number(v.toPrecision(4));

/** When a signal last enters the band of 2% of its swing around its final value, or null if it is still moving near the end. */
function settled(times: number[], values: number[], swing: number): number | null {
  const final = values.at(-1)!, start = times[0], end = times.at(-1)!;
  let k = values.length - 1;
  while (k > 0 && Math.abs(values[k - 1] - final) <= Math.max(0.02 * swing, 1e-3)) --k;
  return times[k] <= end - 0.1 * (end - start) ? short(times[k]) : null;
}

function measured(times: number[], values: number[]) {
  const whole = measure(times, values);
  if (!whole) return null;
  const settles = settled(times, values, whole.swing), m = settles === null ? whole : measure(times, values, values.at(-1))!;
  let low = Infinity, high = -Infinity;
  for (const v of values) { low = Math.min(low, v); high = Math.max(high, v); }
  return {
    min: short(low), max: short(high), peak_to_peak: short(m.swing), mean: short(m.mean), final: short(values.at(-1)!),
    frequency_hz: m.hertz === null ? null : short(m.hertz), rises: m.rises, settles_at_s: settles,
  };
}

export type SimulationOptions = { seconds: number; measure_from?: number; signals?: string[]; points?: number };

export function simulated(engine: Engine, p: Project, { seconds, measure_from, signals, points = 0 }: SimulationOptions) {
  if (isEmpty(p)) throw new Error('The circuit is empty.');
  const s = p.schematic, nets = s && netsOf(s), known = nets?.names ?? p.blocks.map((b) => b.id), wanted = signals ?? p.probes;
  const missing = wanted.find((id) => !known.includes(id));
  if (missing !== undefined) throw new Error(`There is no signal ${missing}. The signals are ${known.join(', ')}.`);
  if (!wanted.length) throw new Error(`Name the signals to measure. They are ${known.join(', ')}.`);
  const from = measure_from ?? Math.max(0, seconds - LONGEST_WINDOW);
  if (from >= seconds) throw new Error('measure_from must be before the end of the run.');
  if (seconds - from > LONGEST_WINDOW + 1e-9) throw new Error(`At most the last ${LONGEST_WINDOW} s can be measured. Raise measure_from.`);

  const run = makeRun(engine, p), began = performance.now();
  try {
    if (run.error) throw new Error(run.error);
    // An overload counts wherever it happens, not only in the signals that are measured.
    const blocks = s ? blocksOf(s) : p.blocks, joins = s && nets && blockNets(s, nets);
    const watched = blocks.map((b) => ({ id: b.id, column: run.column(joins ? joins.out(b.id) : b.id), ideal: 0, component: 0 })).filter((w) => w.column >= 0);
    let last = -1;
    const watch = () => {
      for (let i = run.rows.length - 1; i >= 0 && run.rows[i].t > last; --i)
        for (const w of watched) { w.ideal = Math.max(w.ideal, Math.abs(run.rows[i].ideal[w.column])); w.component = Math.max(w.component, Math.abs(run.rows[i].component[w.column])); }
      last = run.time;
    };
    const total = Math.max(1, Math.round(seconds / SAMPLE)), chunk = 1000;
    for (let done = 0; done < total; done += chunk) {
      run.advance((Math.min(chunk, total - done) + 1e-4) * SAMPLE);
      if (run.error) throw new Error(`The run stopped at ${short(run.time)} s: ${run.error}`);
      watch();
      if (performance.now() - began > PATIENCE_MS && done + chunk < total) throw new Error(`This circuit is slow to simulate and had only reached ${short(run.time)} s. Ask for fewer seconds.`);
    }

    const rows = run.rows.filter((r) => r.t >= from - 1e-9), times = rows.map((r) => r.t), two = !s || hasBlocks(s);
    const values = (level: Level, column: number) => rows.map((r: Row) => r[level][column]);
    const count = Math.min(points, rows.length);
    const chosen = Array.from({ length: count }, (_, i) => Math.round((i * (rows.length - 1)) / Math.max(1, count - 1)));
    const result = wanted.flatMap((id) => {
      const column = run.column(id);
      if (column < 0) return [];
      const real = values('component', column), ideal = two ? values('ideal', column) : null, off = ideal?.map((v, i) => real[i] - v);
      return [{
        signal: id, name: s ? netTitle(s, id) : p.blocks.find((b) => b.id === id)!.name,
        ...(ideal && { ideal: measured(times, ideal) }), components: measured(times, real),
        ...(off && { components_minus_ideal: { rms: short(Math.sqrt(off.reduce((sum, v) => sum + v * v, 0) / off.length)), largest: short(off.reduce((m, v) => Math.max(m, Math.abs(v)), 0)) } }),
        ...(count && { waveform_of_components: chosen.map((i) => short(real[i])) }),
      }];
    });
    const over = watched.filter((w) => w.ideal > RANGE || w.component > RANGE);
    return {
      simulated_s: short(run.time), measured_from_s: short(times[0]), part_set: p.partSet, conditions: p.conditions ?? USUAL, signals: result,
      ...(count && { waveform_times_s: chosen.map((i) => short(times[i])) }),
      warnings: over.map((w) => `${w.id} goes beyond its range of ±10 V: ${short(w.ideal)} V with ideal blocks, and ${short(w.component)} V with components, which clip near 10.5 V. Scale the signals down.`),
    };
  } finally {
    run.dispose();
  }
}
