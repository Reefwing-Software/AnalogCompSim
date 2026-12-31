// The four nerves of each reflex shield against the behaviour that the article describes, written here a second time as
// motion and not as gates.
import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadEngine } from '../../engine/js/engine.mjs';
import { REFLEXES } from '../src/reflexes';
import { MOTOR, MOTOR_VOLTS, TIMING, WHEELS } from '../src/shield';
import { netsOf, schematicCircuit } from '../src/schematic';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));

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

function shield(title: string, nerves: Nerve[]) {
  const { parts } = REFLEXES[title].schematic!, nets = netsOf({ parts }), { circuit } = schematicCircuit({ parts }, nets), idOf = (name: string) => parts.find((p) => p.type === 'switch' && p.name === name)!.id;
  // Labels can share a net, which then has one of their names.
  const node = (name: string) => nets.at(parts.find((p) => p.type === 'label' && p.name === name)!.from)!;
  const sim = engine.simulate(circuit), high = (name: string) => sim.voltage(node(name)) > 2.5;
  nerves.forEach((nerve, i) => code(nerve).forEach((level, k) => sim.set(idOf(`D${3 - k}_${i + 1}`), 'closed', 1 - level)));
  return {
    sim, high,
    touch: (n: number, on: boolean) => sim.set(idOf(`SENSOR_${n}`), 'closed', on ? 1 : 0),
    wait: (seconds: number) => sim.run({ samples: 1, stride: Math.round(seconds / circuit.step!), probes: [] }),
    /** What the motors would do over one PWM period, and how much of it they are driven. */
    motion: (): { motion: Motion; driven: number; pwm: number } => {
      const samples = 200, probes = ['PWM', 'EN_L', 'EN_R', 'DIR_L', 'DIR_R'].map(node), v = sim.run({ samples, stride: Math.round(40e-6 / circuit.step!), probes });
      const at = (i: number, k: number) => v[i * 6 + k + 1] > 2.5, count = (k: number) => Array.from({ length: samples }, (_, i) => at(i, k)).filter(Boolean).length / samples;
      for (let i = 0; i < samples; ++i) { expect(at(i, 1)).toBe(at(i, 2)); if (at(i, 1)) expect(at(i, 0)).toBe(true); }
      const [left, right] = [at(samples - 1, 3), at(samples - 1, 4)];
      return { motion: !count(1) ? 'stop' : left && right ? 'forward' : left ? 'turn right' : right ? 'turn left' : 'reverse', driven: count(1), pwm: count(0) };
    },
  };
}
const nerve = (kind: Nerve['kind'], side: Nerve['side'] = 'left'): Nerve => ({ kind, side });

describe.each(['Reflex shield', 'Compact reflex shield'])('%s', (title) => {
  test('moves as the article says for every set of requests and sides', () => {
    // Nerves 1 and 2 avoid, 3 and 4 approach: every set of sensors, then with a freeze in place of one, and with nerves that ask for nothing.
    const usual = [nerve('avoid', 'left'), nerve('avoid', 'right'), nerve('approach', 'left'), nerve('approach', 'right')], seen = new Set<Motion>();
    for (const nerves of [usual, ...[0, 3].map((i) => usual.map((n, k) => (k === i ? nerve('freeze', n.side) : n))), usual.map((n, i) => (i % 2 ? nerve('none', n.side) : n))])
      for (let set = 0; set < 16; ++set) {
        const run = shield(title, nerves), active = nerves.filter((_, i) => (set >> i) & 1);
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
  test('a short touch on any nerve moves the motors for about half a second and then lets go', () => {
    const { sim, high, touch, wait, motion } = shield(title, [1, 2, 3, 4].map(() => nerve('avoid', 'left')));
    // The four touches are 40 ms apart, and so are the ends of the four reflexes.
    for (let n = 1; n <= 4; ++n) {
      expect(high(`ENABLE_${n}`)).toBe(false);
      touch(n, true); wait(1e-3); touch(n, false); wait(39e-3);
      expect([1, 2, 3, 4].map((k) => high(`ENABLE_${k}`))).toEqual([1, 2, 3, 4].map((k) => k <= n));
    }
    wait(337e-3); // 497 ms after the first touch
    const lasts = 1.1 * TIMING.ohms * TIMING.farads;
    expect(lasts).toBeCloseTo(0.517, 9);
    for (let n = 1; n <= 4; ++n) {
      expect([1, 2, 3, 4].map((k) => high(`ENABLE_${k}`))).toEqual([1, 2, 3, 4].map((k) => k >= n));
      expect(motion().motion).toBe('turn right');
      wait(30e-3); // and what the motion took, so this is just before the next one ends
    }
    expect(motion().motion).toBe('stop');
    sim.dispose();
  }, 30_000);
});

describe('Reflex shield with motor drivers', () => {
  const title = 'Reflex shield with motor drivers', { parts } = REFLEXES[title].schematic!, motors = parts.filter((p) => p.type === 'motor').map((p) => p.id);
  // Forward is the way that a motor turns when its DIR is high, and each wheel is mounted to suit.
  const SIGNS: Record<Motion, [left: number, right: number]> = { stop: [0, 0], forward: [1, 1], reverse: [-1, -1], 'turn left': [-1, 1], 'turn right': [1, -1] };
  test('all four motors turn as the article says, within the current limit, and brake when the sensors let go', () => {
    expect(motors).toHaveLength(WHEELS.length);
    for (const nerves of [[nerve('avoid', 'left')], [nerve('avoid', 'right')], [nerve('avoid', 'left'), nerve('avoid', 'right')], [nerve('approach', 'left'), nerve('approach', 'right')], [nerve('avoid', 'left'), nerve('freeze')]]) {
      const { sim, touch, wait } = shield(title, nerves), [left, right] = SIGNS[expected(nerves)];
      nerves.forEach((_, i) => touch(i + 1, true));
      let most = 0;
      for (let k = 0; k < 150; ++k) { wait(0.4e-3); for (const id of motors) most = Math.max(most, Math.abs(sim.current(id))); }
      motors.forEach((id, k) => {
        const speed = sim.state(id, 1), side = k < 2 ? left : right;
        if (side) expect(speed * side, `${WHEELS[k]}, ${expected(nerves)}`).toBeGreaterThan(3); else expect(Math.abs(speed)).toBeLessThan(0.01);
      });
      if (left) { expect(most).toBeGreaterThan(1.3); expect(most).toBeLessThan(1.55); } else expect(most).toBeLessThan(0.01);
      sim.dispose();
    }
  }, 60_000);
  test('a freeze that turns into a turn moves the motors, whenever it happens', () => {
    // Enable rises and both directions change together, so every motor bridge starts and steers at once.
    for (const steps of [1, 44, 131]) {
      const nerves = [nerve('freeze', 'left'), nerve('avoid', 'right'), nerve('approach', 'left'), nerve('approach', 'right')], { sim, touch, wait, motion } = shield(title, nerves);
      touch(1, true); touch(3, true);
      wait(steps * sim.step);
      nerves[0] = nerve('avoid', 'left'); nerves[2] = nerve('approach', 'right');
      nerves.forEach((n, i) => code(n).forEach((level, k) => sim.set(parts.find((p) => p.type === 'switch' && p.name === `D${3 - k}_${i + 1}`)!.id, 'closed', 1 - level)));
      wait(30e-3);
      expect(motion().motion).toBe('turn right');
      motors.forEach((id, k) => expect(sim.state(id, 1) * (k < 2 ? 1 : -1), WHEELS[k]).toBeGreaterThan(3));
      sim.dispose();
    }
  }, 60_000);
  test('it keeps running, within the current limit, when its switches change at random faster than anyone can press them', () => {
    const switches = parts.filter((p) => p.type === 'switch');
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647, some = (n: number) => Math.floor(random() * n);
    for (let round = 0; round < 16; ++round) {
      const { sim, wait } = shield(title, []), closed = new Map(switches.map((p) => [p.id, p.closed]));
      for (let k = 0; k < 40; ++k) {
        for (let n = some(8); n >= 0; --n) { const { id } = switches[some(switches.length)]; closed.set(id, !closed.get(id)); sim.set(id, 'closed', closed.get(id) ? 1 : 0); }
        wait((1 + some(60)) * sim.step);
        for (const id of motors) expect(Math.abs(sim.current(id)), `round ${round}, change ${k}`).toBeLessThan(1.55);
      }
      sim.dispose();
    }
  }, 60_000);
  test('the motor model gives the current, speed and torque of its data sheet', () => {
    const speed = (160 * 2 * Math.PI) / 60, free = (MOTOR.friction * speed) / MOTOR.torque;
    expect(free).toBeCloseTo(0.17, 2);
    expect(free * MOTOR.ohms + MOTOR.emf * speed).toBeCloseTo(MOTOR_VOLTS, 1);
    expect(MOTOR_VOLTS / MOTOR.ohms).toBeCloseTo(2.8, 1);
    expect((MOTOR.torque * MOTOR_VOLTS) / MOTOR.ohms).toBeCloseTo(0.8 * 0.0980665, 2);
  });
});
