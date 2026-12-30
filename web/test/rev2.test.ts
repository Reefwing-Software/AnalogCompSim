// The second revision of the reflex shield: its logic against the equations it was drawn from, the order of a stop, and the
// time from the light to the drivers.
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, test } from 'vitest';
import { type Simulation, loadEngine } from '../../engine/js/engine.mjs';
import { boardProblem } from '../src/circuitBoard';
import { type Question, delayAt, typicalDelay, worstCaseNow } from '../src/delay';
import { emptyProject, parseProject, serialise } from '../src/project';
import { resume } from '../src/runner';
import { AWAKE, DELAYS, LOGIC_TOLERANCE, LOGIC_VOLTS, REV2, REV2_NAME, SCHMITT, SENSOR } from '../src/rev2';
import { type Part, type Schematic, TLV3201, netsOf, schematicCircuit } from '../src/schematic';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const project = REV2[REV2_NAME], schematic = project.schematic!, nets = netsOf(schematic);
const idOf = (name: string) => schematic.parts.find((p) => p.type !== 'label' && 'name' in p && p.name === name)!.id;
const inputOf = (name: string) => schematic.parts.find((p) => p.type === 'input' && nets.at(p.from) === name)!.id;
const motors = schematic.parts.filter((p) => p.type === 'motor').map((p) => p.id);

class Bench {
  sim: Simulation;
  constructor(s: Schematic = schematic) { this.sim = engine.simulate(schematicCircuit(s, netsOf(s)).circuit); }
  /** Long waits need no short steps. Edges and delays are found within a step anyway. */
  run(seconds: number) {
    this.sim.setStep(seconds >= 0.02 ? 50e-6 : 10e-6);
    this.sim.run({ samples: 1, stride: Math.max(1, Math.round(seconds / this.sim.step)) });
    return this;
  }
  high = (net: string) => this.sim.voltage(net) > LOGIC_VOLTS / 2;
  light(side: 'FL' | 'FR', on: boolean) { this.sim.set(`${idOf(`LIGHT_${side}`)}.light`, 'value', on ? SENSOR.amps : SENSOR.dark); return this; }
  input(name: string, on: boolean) { this.sim.set(inputOf(name), 'value', on ? LOGIC_VOLTS : 0); return this; }
  button(name: 'START' | 'STOP_RELEASED', closed: boolean) { this.sim.set(idOf(name), 'closed', closed ? 1 : 0); return this; }
  start() { this.button('START', true).run(25e-3); return this.button('START', false).run(25e-3); }
  /** The enable is high for part of the time when the reflexes drive the motors, so this takes the largest of a period. */
  speed = () => Math.max(...motors.map((m) => Math.abs(this.sim.state(m, 1))));
}

describe('power, start and stop', () => {
  const b = new Bench();
  test('the motors stay off at power-up until START is pressed', () => {
    b.run(0.9);
    expect([b.high('RUN'), b.high('nRUN'), b.high('nSLEEP'), b.high('EN_L'), b.high('EN_R')]).toEqual([false, true, false, false, false]);
    expect(b.speed()).toBeLessThan(1e-3);
    b.start();
    expect([b.high('RUN'), b.high('nRUN'), b.high('nSLEEP'), b.high('EN_L'), b.high('EN_R')]).toEqual([true, false, true, true, true]);
  }, 30_000);

  test('a stop at full speed brakes first, and the drivers go to sleep long after the motors have stopped', () => {
    b.run(1);
    const full = b.speed();
    expect(full).toBeGreaterThan(10);
    b.button('STOP_RELEASED', false).run(1e-3);
    expect([b.high('RUN'), b.high('EN_PRE_L'), b.high('EN_L'), b.high('EN_R'), b.high('nSLEEP')]).toEqual([false, false, false, false, true]);
    // EN low is brake: the drivers hold both ends of each motor at one voltage while they are awake.
    let stopped = Infinity, asleep = Infinity;
    for (let t = 0.02; t < 6 && asleep === Infinity; t += 0.02) {
      b.run(0.02);
      expect(b.high('EN_L') || b.high('EN_R')).toBe(false);
      if (stopped === Infinity && b.speed() < 0.01 * full) stopped = t;
      if (!b.high('nSLEEP')) asleep = t;
    }
    expect(stopped).toBeLessThan(1);
    expect(asleep).toBeLessThan(6);
    // The soonest that it can be, with every part at the end of its tolerance that shortens it.
    const from = LOGIC_VOLTS * (1 - LOGIC_TOLERANCE) - 0.7, to = SCHMITT.middle - SCHMITT.hysteresis / 2 + SCHMITT.offset;
    const soonest = AWAKE.empty * 0.99 * AWAKE.farads * 0.8 * Math.log(from / to);
    expect(soonest).toBeGreaterThan(2 * stopped);
    expect(asleep).toBeGreaterThan(soonest);
  }, 60_000);

  test('letting go of the stop does not start the motors, and START does nothing while it is pressed', () => {
    b.start();
    expect([b.high('RUN'), b.high('EN_L')]).toEqual([false, false]);
    b.button('STOP_RELEASED', true).run(0.1);
    expect([b.high('RUN'), b.high('EN_L')]).toEqual([false, false]);
    b.start();
    expect([b.high('RUN'), b.high('nSLEEP'), b.high('EN_L')]).toEqual([true, true, true]);
  }, 30_000);
});

describe('at an edge', () => {
  const running = () => new Bench().run(0.9).start();
  test('the motors brake, and then only reverse is let through', () => {
    const b = running().run(1), full = b.speed();
    b.light('FL', false).run(300e-6);
    expect([b.high('FLOOR_FL'), b.high('FWD_INHIBIT'), b.high('EN_L'), b.high('EN_R'), b.high('RUN'), b.high('nSLEEP')]).toEqual([false, true, false, false, true, true]);
    b.run(0.4);
    expect(b.speed()).toBeLessThan(0.02 * full);
    expect(b.high('nBRAKE_WIN')).toBe(false); // still in the brake window, where reverse is held too
    b.input('MCU_PH_L', false).input('MCU_PH_R', false).run(1e-3);
    expect([b.high('EN_L'), b.high('EN_R')]).toEqual([false, false]);
    b.run(0.5);
    expect([b.high('nBRAKE_WIN'), b.high('FWD_INHIBIT'), b.high('EN_L'), b.high('EN_R')]).toEqual([true, true, true, true]);
    b.input('MCU_PH_L', true).run(1e-3);
    expect([b.high('EN_L'), b.high('EN_R')]).toEqual([false, true]);
  }, 60_000);

  test('gates that are faster than their largest delays let no forward pulse through', () => {
    // The state of a robot that drives forward goes into circuits whose gates have delays of their own.
    const base = running(), dark = `${idOf('LIGHT_FL')}.light`, floor = schematic.parts.find((p) => p.type === 'comparator' && nets.at(p.to) === 'FLOOR_FL')!.id;
    const withDelays = (scale: () => number) => {
      const parts = schematic.parts.map((p): Part => (p.type === 'gate' && p.delay ? { ...p, delay: p.delay * scale() } : p));
      const { elements } = schematicCircuit({ parts }).circuit;
      for (const e of elements) resume(e, base.sim);
      const sim = engine.simulate({ elements, step: 10e-6 });
      sim.run({ samples: 5 });
      sim.set(dark, 'value', SENSOR.dark);
      sim.setStep(500e-9);
      return sim;
    };
    const first = withDelays(() => 1);
    first.run({ samples: 300 });
    const about = first.state(floor, 1); // no gate comes before this
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let n = 0; n < 40; ++n) {
      const sim = withDelays(() => 0.1 + 0.9 * random());
      sim.run({ samples: Math.floor((about - 50e-9 - sim.time) / sim.step) });
      sim.setStep(about - 50e-9 - sim.time);
      sim.run({ samples: 1 });
      expect(sim.voltage('EN_L')).toBeGreaterThan(3);
      sim.setStep(0.25e-9);
      const rows = sim.run({ samples: 600, probes: ['EN_L', 'PH_L', 'EN_R', 'PH_R'] }), when = sim.state(floor, 1);
      for (const side of [0, 2]) {
        let low = false;
        for (let i = 0; i < rows.length; i += 5) {
          const on = rows[i + 1 + side] > 1.65, forward = rows[i + 2 + side] > 1.65;
          if (!on) low = true;
          if (low && on && forward) throw new Error(`Set ${n}: forward again ${rows[i] - when} s after the comparator.`);
          if (!low) expect(rows[i] - when, `set ${n}`).toBeLessThan(2 * DELAYS.nand + DELAYS.and + 0.5e-9);
        }
        expect(low).toBe(true);
      }
      sim.dispose();
    }
  }, 60_000);
});

test('the gates give what the equations say, for many settings of the inputs', () => {
  const names = ['MCU_EN_L', 'MCU_PH_L', 'MCU_EN_R', 'MCU_PH_R', 'SHIELD_EN', 'POWER_GOOD', 'APP_EN', 'FREEZE_NERVE', 'AVOID_L_REQ', 'AVOID_R_REQ', 'APP_L_REQ', 'APP_R_REQ'];
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const b = new Bench().run(0.9), seen = { stopped: 0, window: 0, edge: 0, reflex: 0, blocked: 0 };
  for (let n = 0; n < 320; ++n) {
    if (n % 40 === 0) { // another floor, within the brake window that an edge starts, and after it
      const group = n / 40;
      b.input('POWER_GOOD', true).light('FL', true).light('FR', true).run(0.8).start().light('FL', group % 4 < 2).light('FR', group % 4 !== 1 && group % 4 !== 2);
      if (group >= 4) b.run(0.8);
    }
    const v = Object.fromEntries(names.map((name) => [name, name === 'POWER_GOOD' ? n % 40 < 34 : random() < (/^(MCU|SHIELD)/.test(name) ? 0.6 : 0.3)]));
    for (const name of names) b.input(name, v[name]);
    b.run(300e-6);
    // This can end on an edge of PWM_HW, which the gates follow some nanoseconds later. So look a little after it.
    b.sim.setStep(100e-9);
    b.sim.run({ samples: 2 });
    const run = b.high('RUN'), window = !b.high('nBRAKE_WIN'), floors = b.high('FLOOR_FL') && b.high('FLOOR_FR'), pwm = b.high('PWM_HW');
    if (!v.POWER_GOOD) expect(run).toBe(false);
    const freeze = window || v.FREEZE_NERVE, avoid = v.AVOID_L_REQ || v.AVOID_R_REQ, approach = v.APP_EN && (v.APP_L_REQ || v.APP_R_REQ), move = avoid || approach;
    const reflex = v.SHIELD_EN && (freeze || move), inhibit = !floors || window;
    const enable = pwm && !freeze && move;
    const phase = { L: (v.AVOID_L_REQ && !v.AVOID_R_REQ) || (!avoid && approach && v.APP_R_REQ), R: (v.AVOID_R_REQ && !v.AVOID_L_REQ) || (!avoid && approach && v.APP_L_REQ) };
    for (const side of ['L', 'R'] as const) {
      const pre = run && (reflex ? enable : v[`MCU_EN_${side}`]), ph = run && (reflex ? phase[side] : v[`MCU_PH_${side}`]);
      const out = pre && !(v.SHIELD_EN && inhibit && ph);
      expect([b.high(`EN_PRE_${side}`), b.high(`PH_${side}`), b.high(`EN_${side}`)], `${n} ${side} ${JSON.stringify({ ...v, run, window, floors, pwm })}`).toEqual([pre, ph, out]);
      if (pre && !out) ++seen.blocked;
    }
    seen.stopped += Number(!run); seen.window += Number(window); seen.edge += Number(!floors); seen.reflex += Number(reflex && run);
  }
  for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(20);
}, 60_000);

describe('from the light to the drivers', () => {
  let q: Question;
  beforeAll(() => { q = { schematic, stimulus: idOf('LIGHT_FL'), net: 'EN_L', limit: 1e-3, from: new Bench().run(0.9).start().sim }; }, 30_000);

  /** By hand, from the values of the parts: a capacitor that empties through a resistor, past a comparator and three gates. */
  function byHand(worst: boolean, start: number) {
    const w = worst ? 1 : 0, volts = LOGIC_VOLTS * (1 - LOGIC_TOLERANCE * w), r = SENSOR.ohms * (1 + 0.01 * w), rf = SENSOR.feedback * (1 - SENSOR.feedbackTolerance * w);
    const down = SENSOR.down * (1 - 0.01 * w), up = SENSOR.up * (1 + 0.01 * w), ohms = 1 / (1 / r + 1 / rf), farads = SENSOR.farads * (1 + 0.05 * w) + SENSOR.stray;
    const end = ohms * (SENSOR.dark + 1e-9 + volts / rf), trip = (volts * down) / (up + down) - TLV3201.offset * w - TLV3201.overdrive - TLV3201.hysteresis / 2;
    return ohms * farads * Math.log((volts + start - end) / (trip - end)) + TLV3201.delay + 2 * DELAYS.nand + DELAYS.and;
  }

  test('the worst case is bounded by hand from both sides, and no other set of parts is slower', () => {
    const found = worstCaseNow(engine, q);
    // In light that is strong enough, the node starts above the supply by what the photodiode drops, near half a volt. It
    // also conducts at first, which takes the node back to the supply sooner than the resistor alone.
    expect(found.worst.delay).toBeLessThan(byHand(true, 0.5));
    expect(found.worst.delay).toBeGreaterThan(byHand(true, 0.3));
    expect(found.bent).toEqual([]);
    expect(found.random.longest).toBeLessThan(found.worst.delay);
    const net = (id: string) => nets.at(schematic.parts.find((p) => p.id === id)!.to), last = found.worst.path.slice(-3);
    const at = (name: string) => found.worst.path.find((p) => net(p.id) === name)!.at;
    expect(at('FWD_INHIBIT') - at('FLOOR_FL')).toBeCloseTo(DELAYS.nand, 13);
    expect(at('EN_L') - at('FLOOR_FL')).toBeCloseTo(2 * DELAYS.nand + DELAYS.and, 13);
    expect(at('EN_L')).toBe(found.worst.delay);
    expect(last.length).toBe(3);
    // Every corner of the six parts that matter the most.
    const top = found.ends.slice(0, 6), rest = new Map(found.ends.map((e) => [e.id, e.at]));
    for (let n = 0; n < 2 ** top.length; ++n) {
      const places = new Map(rest);
      top.forEach((e, i) => places.set(e.id, (n >> i) & 1 ? e.at : -e.at));
      expect(delayAt(engine, q, places)).toBeLessThanOrEqual(found.worst.delay + 1e-9);
    }
    // A finer step changes nothing that matters.
    const coarse = delayAt(engine, q, rest, 1e-6), fine = delayAt(engine, q, rest, 50e-9), finer = delayAt(engine, q, rest, 12.5e-9);
    expect(Math.abs(coarse - finer)).toBeLessThan(0.1e-6);
    expect(Math.abs(fine - finer)).toBeLessThan(5e-9);
    expect(Math.abs(found.worst.delay - finer)).toBeLessThan(0.03e-6);
  }, 120_000);

  test('light that is left over an edge adds to the delay', () => {
    const left = (dark: number) => typicalDelay(engine, { ...q, schematic: { parts: schematic.parts.map((p) => (p.type === 'photodiode' ? { ...p, dark } : p)) } }).delay;
    expect(left(100e-9)).toBeGreaterThan(left(25e-9));
    expect(left(300e-9)).toBeGreaterThan(left(100e-9));
    expect(() => left(1e-6)).toThrow(/does not change for good/);
  }, 30_000);
});

test('it survives saving, and has no board', () => {
  expect(parseProject(serialise(project))).toEqual({ ...emptyProject(), ...project });
  expect(boardProblem(project)).toMatch(/has no (comparator|photodiode) yet/);
  expect(new Set(schematic.parts.map((p) => p.id)).size).toBe(schematic.parts.length);
});
