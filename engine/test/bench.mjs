// Speed of the live engine. Each circuit is several separate oscillators solved as one system.
import { readFile } from 'node:fs/promises';
import { loadEngine } from '../js/engine.mjs';
import { dampedOscillator } from './circuits.mjs';

const engine = await loadEngine(await readFile(new URL('../../build/wasm/acs-engine.wasm', import.meta.url)));
const copies = (n) => {
  const one = dampedOscillator();
  const rename = (e, k) => ({
    ...e, id: `${e.id}_${k}`, out: `${e.out}_${k}`,
    ...(e.input && { input: `${e.input}_${k}` }),
    ...(e.inputs && { inputs: e.inputs.map((i) => ({ ...i, node: `${i.node}_${k}` })) }),
  });
  return { ...one, elements: Array.from({ length: n }, (_, k) => one.elements.map((e) => rename(e, k))).flat() };
};
console.log('level      op amps  unknowns  steps/s   circuit time per real second at 5 us');
for (const level of ['ideal', 'component'])
  for (const n of [1, 3, 6, 12]) {
    const sim = engine.simulate(copies(n), level);
    sim.run({ samples: 500, probes: ['pos_0'] });
    let steps = 0;
    const start = performance.now();
    while (performance.now() - start < 1500) { sim.run({ samples: 100, stride: 10, probes: ['pos_0', 'vel_0'] }); steps += 1000; }
    const rate = steps / ((performance.now() - start) / 1000);
    console.log(level.padEnd(10), String(level === 'ideal' ? '-' : 5 * n).padStart(7), String(sim.unknowns).padStart(9),
      rate.toFixed(0).padStart(8), `${(rate * 5e-6 * 1000).toFixed(0).padStart(9)} ms`);
    sim.dispose();
  }
