import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { STEP, toCircuit } from '../src/circuit';
import type { Conditions } from '../src/conditions';
import { NEURAL } from '../src/neurons';
import { DRIFT, NOISE_DENSITY } from '../src/parts';
import { EXAMPLES, type Project } from '../src/project';
import { Runner, SAMPLE, SchematicRunner } from '../src/runner';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const drift = EXAMPLES['Integrator drift'], oscillator = EXAMPLES['Damped oscillator'];
const under = (p: Project, conditions?: Conditions): Project => ({ ...p, conditions });
/** The component circuit minus the ideal one, for one block. */
function errors(p: Project, id: string, seconds: number) {
  const run = new Runner(engine, p);
  run.advance(seconds + 1e-9);
  expect(run.error).toBeNull();
  const column = run.column(id), out = run.rows.map((r) => r.component[column] - r.ideal[column]);
  run.dispose();
  return out;
}
const rms = (v: number[]) => Math.sqrt(v.reduce((a, b) => a + b * b, 0) / v.length);

describe('temperature', () => {
  test('an integrator drifts at the rate its offset gives', () => {
    const p = under(drift, { celsius: 45, noise: 0 }), elements = toCircuit(p, 'component').elements;
    const rates = drift.blocks.map((b) => {
      const amp = elements.find((e) => e.id === `${b.id}.U1`)!, offset = amp.type === 'opamp' ? amp.model!.offset! : NaN;
      expect(Math.abs(offset)).toBeLessThanOrEqual(DRIFT.offset * 20);
      const wanted = offset * 1000 * 0.5, end = errors(p, b.id, 0.5).at(-1)!;
      // The gain is 0.3% low, the parts drift by up to 0.2% each, and the offset itself is on the output too.
      expect(Math.abs(end - wanted)).toBeLessThan(0.01 * Math.abs(wanted) + 1e-5);
      return offset;
    });
    expect(new Set(rates).size).toBe(3);
  });
  test('nothing drifts at 25 °C', () => {
    expect(toCircuit(under(oscillator, { celsius: 25, noise: 0 }), 'component').elements).toEqual(toCircuit(oscillator, 'component').elements);
  });
  test('the ideal blocks do not change', () => {
    expect(toCircuit(under(oscillator, { celsius: 70, noise: 1000 }), 'ideal')).toEqual(toCircuit(oscillator, 'ideal'));
  });
});

describe('noise', () => {
  test('is the same in every run, and grows with its factor', () => {
    const at = (noise: number) => errors(under(drift, { celsius: 25, noise }), 'w', 0.1);
    expect(at(1000)).toEqual(at(1000));
    expect(rms(at(1000)) / rms(at(100))).toBeCloseTo(10, 1);
  });
  test('makes an integrator wander as theory says', () => {
    const factor = 1000, apart = 0.05, steps = Math.round(apart / SAMPLE), kT4 = 4 * 1.380649e-23 * 298.15;
    const changes = ['w', 'y', 'z'].flatMap((id) => { const v = errors(under(drift, { celsius: 25, noise: factor }), id, 2); return v.slice(200, -steps).map((x, i) => v[200 + i + steps] - x); });
    // The noise of the op amp is on the output directly, and the noise of the op amp and of the 10 kΩ resistor is integrated.
    const amp = (factor * NOISE_DENSITY.TL072) ** 2, resistor = factor ** 2 * kT4 * 10e3;
    const wanted = Math.sqrt((2 * amp) / (2 * STEP) + ((amp + resistor) * 1000 ** 2 * apart) / 2);
    expect(rms(changes) / wanted).toBeGreaterThan(0.85);
    expect(rms(changes) / wanted).toBeLessThan(1.15);
  });
  test('makes the spikes of a neuron irregular', () => {
    const intervals = (noise: number) => {
      const run = new SchematicRunner(engine, under(NEURAL['Spiking neuron'], { celsius: 25, noise }));
      run.advance(0.6);
      expect(run.error).toBeNull();
      const column = run.column(run.project.probes.find((n) => /spike/i.test(n))!), v = run.rows.map((r) => r.component[column]);
      const times = run.rows.flatMap((r, i) => (i && v[i - 1] < 2.5 && v[i] >= 2.5 ? [r.t] : []));
      return times.slice(1).map((t, i) => t - times[i]).slice(1);
    };
    const spread = (v: number[]) => Math.max(...v) - Math.min(...v), quiet = intervals(0), noisy = intervals(1000);
    expect(quiet.length).toBeGreaterThan(5);
    expect(spread(quiet)).toBeLessThan(1.5 * SAMPLE);
    expect(spread(noisy)).toBeGreaterThan(4 * SAMPLE);
    expect(Math.abs(noisy.length - quiet.length)).toBeLessThanOrEqual(2);
  });
});
