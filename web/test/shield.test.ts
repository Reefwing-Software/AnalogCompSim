// The four nerves of the reflex shield against the behaviour that the article describes, written here a second time as
// motion and not as gates.
import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { REFLEXES } from '../src/reflexes';
import { STEP, schematicCircuit } from '../src/schematic';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const { parts } = REFLEXES['Reflex shield'].schematic!, { circuit } = schematicCircuit({ parts });
const idOf = (name: string) => parts.find((p) => p.type === 'switch' && p.name === name)!.id;

type Nerve = { kind: 'avoid' | 'approach' | 'freeze' | 'none'; side: 'left' | 'right' };
/** D3, D2 and D1 as levels. An open switch is 1. */
const code = ({ kind, side }: Nerve) => [...{ none: [0, 0], approach: [0, 1], avoid: [1, 0], freeze: [1, 1] }[kind], side === 'right' ? 1 : 0];
type Motion = 'stop' | 'forward' | 'reverse' | 'turn left' | 'turn right';
function expected(active: Nerve[]): Motion {
  const asks = (kind: Nerve['kind'], side?: Nerve['side']) => active.some((n) => n.kind === kind && (!side || n.side === side));
  if (asks('freeze')) return 'stop';
  if (asks('avoid')) return asks('avoid', 'left') && asks('avoid', 'right') ? 'reverse' : asks('avoid', 'left') ? 'turn right' : 'turn left';
  if (asks('approach')) return asks('approach', 'left') && asks('approach', 'right') ? 'forward' : asks('approach', 'left') ? 'turn left' : 'turn right';
  return 'stop';
}

function shield(nerves: Nerve[]) {
  const sim = engine.simulate(circuit), high = (name: string) => sim.voltage(name) > 2.5;
  nerves.forEach((nerve, i) => code(nerve).forEach((level, k) => sim.set(idOf(`D${3 - k}_${i + 1}`), 'closed', 1 - level)));
  return {
    sim, high,
    touch: (n: number, on: boolean) => sim.set(idOf(`SENSOR_${n}`), 'closed', on ? 1 : 0),
    wait: (seconds: number) => sim.run({ samples: 1, stride: Math.round(seconds / STEP), probes: [] }),
    /** What the motors would do over one PWM period, and how much of it they are driven. */
    motion: (): { motion: Motion; driven: number; pwm: number } => {
      const samples = 200, probes = ['PWM', 'EN_L', 'EN_R', 'DIR_L', 'DIR_R'], v = sim.run({ samples, stride: 8, probes });
      const at = (i: number, k: number) => v[i * 6 + k + 1] > 2.5, count = (k: number) => Array.from({ length: samples }, (_, i) => at(i, k)).filter(Boolean).length / samples;
      for (let i = 0; i < samples; ++i) { expect(at(i, 1)).toBe(at(i, 2)); if (at(i, 1)) expect(at(i, 0)).toBe(true); }
      const [left, right] = [at(samples - 1, 3), at(samples - 1, 4)];
      return { motion: !count(1) ? 'stop' : left && right ? 'forward' : left ? 'turn right' : right ? 'turn left' : 'reverse', driven: count(1), pwm: count(0) };
    },
  };
}
const nerve = (kind: Nerve['kind'], side: Nerve['side'] = 'left'): Nerve => ({ kind, side });

describe('reflex shield', () => {
  test('moves as the article says for every set of requests and sides', () => {
    // Nerves 1 and 2 avoid, 3 and 4 approach: every set of sensors, then with a freeze in place of one, and with nerves that ask for nothing.
    const usual = [nerve('avoid', 'left'), nerve('avoid', 'right'), nerve('approach', 'left'), nerve('approach', 'right')], seen = new Set<Motion>();
    for (const nerves of [usual, ...[0, 3].map((i) => usual.map((n, k) => (k === i ? nerve('freeze', n.side) : n))), usual.map((n, i) => (i % 2 ? nerve('none', n.side) : n))])
      for (let set = 0; set < 16; ++set) {
        const run = shield(nerves), active = nerves.filter((_, i) => (set >> i) & 1);
        nerves.forEach((_, i) => run.touch(i + 1, ((set >> i) & 1) === 1));
        run.wait(100e-6);
        const { motion, driven, pwm } = run.motion(), want = expected(active);
        expect(motion, JSON.stringify(active)).toBe(want);
        if (want !== 'stop') expect(driven).toBeCloseTo(pwm, 9);
        seen.add(motion);
        run.sim.dispose();
      }
    expect(seen.size).toBe(5);
  }, 60_000);
  test('a touch on any nerve moves the motors for one window and then lets go', () => {
    for (let n = 1; n <= 4; ++n) {
      const run = shield([1, 2, 3, 4].map(() => nerve('avoid', 'left')));
      run.touch(n, true); run.wait(1e-3); run.touch(n, false);
      run.wait(8e-3);
      expect([1, 2, 3, 4].map((k) => run.high(`ENABLE_${k}`))).toEqual([1, 2, 3, 4].map((k) => k === n));
      expect(run.high('DIR_L')).toBe(true);
      run.wait(4e-3);
      expect(run.high(`ENABLE_${n}`)).toBe(false);
      expect(run.motion().motion).toBe('stop');
      run.sim.dispose();
    }
  }, 30_000);
  test('at the values in the six files, a short touch lasts one or two PWM pulses', () => {
    const { sim, touch, wait } = shield([1, 2, 3, 4].map(() => nerve('avoid', 'left'))), pulses = new Set<number>();
    for (let k = 0; k < 6; ++k) {
      wait(13e-3 + k * 1.7e-3);
      touch(1, true); wait(0.5e-3); touch(1, false);
      const v = sim.run({ samples: 1200, stride: 2, probes: ['EN_L'] }), high = [...v].filter((_, i) => i % 2).map((x) => x > 2.5);
      pulses.add(high.filter((h, i) => h && (!i || !high[i - 1])).length);
    }
    expect([...pulses].every((n) => n === 1 || n === 2)).toBe(true);
  }, 30_000);
});
