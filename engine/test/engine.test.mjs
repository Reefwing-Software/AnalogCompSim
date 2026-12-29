import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { Simulation as Ngspice } from 'eecircuit-engine';
import { expand, nearestE96 } from '../js/blocks.mjs';
import { loadEngine } from '../js/engine.mjs';
import { toNgspice } from '../js/ngspice.mjs';
import { dampedOscillator } from './circuits.mjs';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
let spice;

/** Largest difference in volts between the live engine and ngspice, ignoring times where skip(time) is true. */
async function compare(t, circuit, { stop, probes, skip = () => false, options }) {
  if (!spice) { spice = new Ngspice(); await spice.start(); }
  const sim = engine.simulate(circuit, 'component');
  const { netlist, names } = toNgspice(sim, { stop: stop * 1.01, step: 1e-6, options });
  spice.setNetList(netlist);
  const result = await spice.runSim();
  const column = (name) => {
    const i = result.variableNames.findIndex((v) => v.toLowerCase() === name);
    assert.notEqual(i, -1, `ngspice returned no ${name}: ${result.variableNames}`);
    return result.data[i].values;
  };
  const time = column('time');
  assert.ok(time.at(-1) >= stop, 'ngspice reached the end time');
  const reference = probes.map((p) => column(`v(${names.get(p)})`));

  const rows = sim.run({ samples: Math.round(stop / sim.step), probes });
  const width = probes.length + 1, worst = probes.map(() => 0), when = probes.map(() => 0);
  let k = 0;
  for (let i = 0; i < rows.length; i += width) {
    const now = rows[i];
    while (time[k + 1] < now) ++k;
    if (skip(now)) continue;
    const f = (now - time[k]) / (time[k + 1] - time[k]);
    probes.forEach((_, p) => {
      const want = reference[p][k] + f * (reference[p][k + 1] - reference[p][k]);
      const error = Math.abs(rows[i + 1 + p] - want);
      if (error > worst[p]) { worst[p] = error; when[p] = now; }
    });
  }
  probes.forEach((p, i) => t.diagnostic(`${p}: largest difference ${(worst[i] * 1000).toFixed(3)} mV at ${(when[i] * 1000).toFixed(3)} ms`));
  sim.dispose();
  return Math.max(...worst);
}

test('ideal blocks follow the exact damped oscillator', () => {
  const w = 1000, z = 0.1, wd = w * Math.sqrt(1 - z * z);
  const rows = engine.simulate(dampedOscillator({ w, z }), 'ideal').run({ samples: 4000, probes: ['pos'] });
  let worst = 0;
  for (let i = 0; i < rows.length; i += 2) {
    const t = rows[i];
    worst = Math.max(worst, Math.abs(rows[i + 1] - 5 * Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t))));
  }
  assert.ok(worst < 1e-4, `largest error ${worst} V`);
});

test('component oscillator agrees with ngspice', async (t) => {
  assert.ok(await compare(t, dampedOscillator(), { stop: 20e-3, probes: ['pos', 'vel', 'acc'] }) < 2e-3);
});

test('saturating integrator with a square wave agrees with ngspice', async (t) => {
  const circuit = {
    step: 5e-6,
    elements: [
      { id: 'V1', type: 'voltage', nodes: ['in', 'gnd'], wave: { kind: 'square', offset: -4, amplitude: 9, hertz: 130, duty: 0.5 } },
      { id: 'A1', type: 'integrator', out: 'out', inputs: [{ node: 'in', gain: 1000 }], exactParts: true },
      { id: 'R1', type: 'resistor', nodes: ['out', 'gnd'], ohms: 2000 },
    ],
  };
  // Each edge moves the op amp output by about 45 mV (0.9 mA through 50 ohms) and the op amp takes a few
  // microseconds to correct it. A 5 us step cannot follow that, so it is held to a looser limit.
  const settling = (now) => { const half = 1 / 260; return now % half < 10e-6 && now > half / 2; };
  assert.ok(await compare(t, circuit, { stop: 30e-3, probes: ['out'], skip: settling }) < 1e-3);
  assert.ok(await compare(t, circuit, { stop: 30e-3, probes: ['out'] }) < 20e-3);
});

const pulses = { id: 'V2', type: 'voltage', nodes: ['drive', 'gnd'], wave: { kind: 'square', offset: 0, amplitude: 5, hertz: 200, duty: 0.6 } };

test('a transistor driving a motor with a flyback diode agrees with ngspice', async (t) => {
  const circuit = {
    step: 5e-6,
    elements: [
      { id: 'V1', type: 'voltage', nodes: ['supply', 'gnd'], wave: { kind: 'dc', offset: 5 } }, pulses,
      { id: 'R1', type: 'resistor', nodes: ['drive', 'base'], ohms: 1000 },
      { id: 'Q1', type: 'transistor', collector: 'motor', base: 'base', emitter: 'gnd' },
      { id: 'D1', type: 'diode', nodes: ['motor', 'supply'] },
      { id: 'C1', type: 'capacitor', nodes: ['motor', 'gnd'], farads: 1e-9 }, // ngspice cannot switch a coil with no capacitance
      { id: 'M1', type: 'motor', nodes: ['supply', 'motor'], henries: 0.1, ohms: 20, torque: 0.01, emf: 0.01, inertia: 1e-6, friction: 1e-6 },
    ],
  };
  // The collector jumps by about 6 V at each edge, where a time grid cannot be compared.
  const edge = (now) => { const phase = now % 5e-3; return phase < 20e-6 || Math.abs(phase - 3e-3) < 20e-6 || phase > 5e-3 - 20e-6; };
  assert.ok(await compare(t, circuit, { stop: 40e-3, probes: ['motor', 'base'], skip: edge, options: 'reltol=1e-5 abstol=1e-9 vntol=1e-6' }) < 5e-3);
});

for (const pChannel of [false, true]) test(`a ${pChannel ? 'P' : 'N'}-channel MOSFET agrees with ngspice`, async (t) => {
  // A slow drive takes the MOSFET through every region, and the source follower lifts its source off the ground.
  const sign = pChannel ? -1 : 1, model = { pChannel, threshold: 1.5, k: 0.02, ohms: 2 };
  const circuit = {
    step: 5e-6,
    elements: [
      { id: 'V1', type: 'voltage', nodes: ['supply', 'gnd'], wave: { kind: 'sine', offset: sign * 3, amplitude: 5, hertz: 130 } },
      { id: 'V2', type: 'voltage', nodes: ['gate', 'gnd'], wave: { kind: 'sine', offset: sign * 2, amplitude: 3, hertz: 200 } },
      { id: 'R1', type: 'resistor', nodes: ['supply', 'drain'], ohms: 220 },
      { id: 'M1', type: 'mosfet', drain: 'drain', gate: 'gate', source: 'gnd', model },
      { id: 'M2', type: 'mosfet', drain: 'supply', gate: 'gate', source: 'follow', model },
      { id: 'R2', type: 'resistor', nodes: ['follow', 'gnd'], ohms: 1000 },
      { id: 'C1', type: 'capacitor', nodes: ['follow', 'gnd'], farads: 1e-6 },
    ],
  };
  assert.ok(await compare(t, circuit, { stop: 25e-3, probes: ['drain', 'follow'] }) < 2e-3);
});

test('a rectifier agrees with ngspice', async (t) => {
  const circuit = {
    step: 5e-6,
    elements: [
      { id: 'V1', type: 'voltage', nodes: ['in', 'gnd'], wave: { kind: 'sine', amplitude: 8, hertz: 200 } },
      { id: 'D1', type: 'diode', nodes: ['in', 'out'] },
      { id: 'R1', type: 'resistor', nodes: ['out', 'gnd'], ohms: 1000 },
      { id: 'C1', type: 'capacitor', nodes: ['out', 'gnd'], farads: 4.7e-6 },
      { id: 'Q1', type: 'transistor', collector: 'gnd', base: 'low', emitter: 'follow', model: { pnp: true, beta: 50 } },
      { id: 'R2', type: 'resistor', nodes: ['out', 'follow'], ohms: 2200 },
      { id: 'R3', type: 'resistor', nodes: ['low', 'gnd'], ohms: 47000 },
    ],
  };
  assert.ok(await compare(t, circuit, { stop: 25e-3, probes: ['out', 'follow', 'low'] }) < 2e-3);
});

test('a diode in series with an open switch runs, whichever way round it is and whatever its supply does', () => {
  for (const nodes of [['p', 's'], ['s', 'p']]) for (const ohms of [null, 1, 1e3]) {
    const sim = engine.simulate({ elements: [
      { id: 'V1', type: 'voltage', nodes: ['s', 'gnd'], wave: { kind: 'sine', offset: 0, amplitude: 5, hertz: 20 } },
      { id: 'D1', type: 'diode', nodes },
      ...(ohms ? [{ id: 'R1', type: 'resistor', nodes: ['p', 'q'], ohms }] : []),
      { id: 'S1', type: 'switch', nodes: [ohms ? 'q' : 'p', 'gnd'], closed: false },
    ] });
    const rows = sim.run({ samples: 1000, stride: 10, probes: ['s', 'p'] });
    // The open switch is 1 GΩ. The diode leaks 2.5 nA backwards, which is 2.5 V across it, and conducts forwards.
    const off = rows.filter((_, i) => i % 3 === 2), sign = nodes[0] === 'p' ? 1 : -1;
    assert.ok(Math.abs(Math.max(...off.map((v) => sign * v)) - 2.52) < 0.05, `${nodes} ${ohms}: ${Math.max(...off.map((v) => sign * v))}`);
    assert.ok(Math.min(...off.map((v) => sign * v)) < -4.9);
    sim.dispose();
  }
});

test('a comparator with positive feedback switches only when its input reaches the threshold', () => {
  // The threshold of the second is 9 mV above the peak of its input.
  const schmitt = (id, input, down) => [
    { id: `${id}1`, type: 'resistor', nodes: ['supply', `${id}t`], ohms: 100e3 },
    { id: `${id}2`, type: 'resistor', nodes: [`${id}t`, 'gnd'], ohms: down },
    { id: `${id}3`, type: 'resistor', nodes: [`${id}o`, `${id}t`], ohms: 100e3 },
    { id: `${id}U`, type: 'opamp', plus: `${id}t`, minus: input, out: `${id}o`, model: { maxOut: 5, minOut: 0, slew: 6e5, bandwidth: 1e6, gain: 4e5, outputOhms: 240 } },
  ];
  for (const step of [25e-6, 10e-6, 5e-6, 1e-6]) {
    const sim = engine.simulate({
      step,
      elements: [
        { id: 'V1', type: 'voltage', nodes: ['supply', 'gnd'], wave: { kind: 'dc', offset: 5 } },
        { id: 'V2', type: 'voltage', nodes: ['in', 'gnd'], wave: { kind: 'sine', offset: 1.49, amplitude: 0.52, hertz: 50 } },
        ...schmitt('a', 'in', 33e3), ...schmitt('b', 'in', 33.9e3),
      ],
    });
    const rows = sim.run({ samples: Math.round(0.4 / 50e-6), stride: Math.round(50e-6 / step), probes: ['ao', 'bo'] });
    let falls = 0;
    // The first cycle of the sine brings both outputs high.
    for (let i = 3 * 400; i < rows.length; i += 3) { falls += rows[i - 2] >= 2.5 && rows[i + 1] < 2.5 ? 1 : 0; assert.ok(rows[i + 2] > 4.9, `at ${rows[i]} s with a step of ${step} s`); }
    assert.equal(falls, 19, `with a step of ${step} s`);
    sim.dispose();
  }
});

test('a switch changed during a run takes effect', () => {
  const sim = engine.simulate({
    elements: [
      { id: 'V1', type: 'voltage', nodes: ['a', 'gnd'], wave: { kind: 'dc', offset: 5 } },
      { id: 'S1', type: 'switch', nodes: ['a', 'b'], closed: false },
      { id: 'R1', type: 'resistor', nodes: ['b', 'gnd'], ohms: 1000 },
      { id: 'C1', type: 'capacitor', nodes: ['b', 'gnd'], farads: 1e-6 },
    ],
  });
  sim.run({ samples: 100 });
  assert.ok(Math.abs(sim.voltage('b')) < 1e-4);
  sim.set('S1', 'closed', 1);
  sim.run({ samples: 100 });
  assert.ok(Math.abs(sim.voltage('b') - 5) < 1e-3);
});

test('a run can be continued from saved voltages', () => {
  const circuit = (startTime, initial) => ({
    startTime,
    elements: [
      { id: 'V1', type: 'voltage', nodes: ['in', 'gnd'], wave: { kind: 'sine', amplitude: 5, hertz: 130 } },
      { id: 'A1', type: 'integrator', out: 'out', inputs: [{ node: 'in', gain: 1000 }], initial },
    ],
  });
  const whole = engine.simulate(circuit(0, 1), 'component');
  whole.run({ samples: 1000 });
  const rest = engine.simulate(circuit(whole.time, whole.state('A1.C1')), 'component');
  whole.run({ samples: 1000 });
  rest.run({ samples: 1000 });
  assert.ok(Math.abs(rest.time - whole.time) < 1e-12);
  assert.ok(Math.abs(rest.voltage('out') - whole.voltage('out')) < 1e-4);
});

test('the same circuit always gives the same numbers', () => {
  const run = () => engine.simulate(dampedOscillator(), 'component').run({ samples: 2000, probes: ['pos', 'vel'] });
  assert.deepEqual(run(), run());
});

test('component blocks use E96 resistors', () => {
  assert.equal(nearestE96(10000), 10000);
  assert.equal(nearestE96(4700), 4750);
  assert.equal(nearestE96(9990), 10000);
  assert.equal(nearestE96(0.033), 0.0332);
  const parts = expand({ elements: [{ id: 'A1', type: 'integrator', out: 'o', inputs: [{ node: 'i', gain: 450 }] }] }, 'component').elements;
  assert.equal(parts.find((p) => p.id === 'A1.R1').ohms, 22100); // 1 / (450 x 100 nF) = 22.2k
});

test('mistakes give a clear message', () => {
  const resistor = (o) => engine.simulate({ elements: [{ id: 'R1', type: 'resistor', nodes: ['a', 'gnd'], ...o }] });
  assert.throws(() => resistor({ ohms: 0 }), /R1: A resistor must be greater than zero ohms/);
  assert.throws(() => resistor({ ohms: 10 }).voltage('zz'), /no node called zz/);
  assert.throws(() => resistor({ ohms: 10 }).set('R1', 'closed', 1), /does not have that parameter/);
  const source = (id, offset) => ({ id, type: 'voltage', nodes: ['a', 'gnd'], wave: { kind: 'dc', offset } });
  assert.throws(() => engine.simulate({ elements: [source('V1', 1), source('V2', 2)] }), /no unique solution/);
});
