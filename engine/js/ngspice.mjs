// Writes a component-level circuit as an ngspice netlist, so that an independent solver can check the live engine.
// The op amp uses the same equations as the live engine, so agreement tests the solver, not the op amp model.
import { GENERIC_OPAMP } from './engine.mjs';

const CLAMP_KNEE = 0.05; // volts, as in circuit.cpp

/**
 * @param sim   a Simulation; its present capacitor and op amp voltages become the initial conditions
 * @param stop  end time in seconds
 * @param step  largest time step in seconds
 */
export function toNgspice(sim, { stop, step }) {
  const names = new Map([['gnd', '0'], ['0', '0']]);
  const node = (n) => {
    if (!names.has(n)) names.set(n, `n${names.size - 1}`);
    return names.get(n);
  };
  const lines = ['AnalogCompSim circuit'];
  sim.circuit.elements.forEach((e, i) => {
    switch (e.type) {
      case 'resistor': lines.push(`R${i} ${node(e.nodes[0])} ${node(e.nodes[1])} ${e.ohms}`); break;
      case 'switch': lines.push(`R${i} ${node(e.nodes[0])} ${node(e.nodes[1])} ${e.closed ? 0.1 : 1e9}`); break;
      case 'capacitor': lines.push(`C${i} ${node(e.nodes[0])} ${node(e.nodes[1])} ${e.farads} ic=${sim.state(e.id)}`); break;
      case 'voltage': {
        const w = e.wave, off = w.offset ?? 0, amp = w.amplitude ?? 0, period = 1 / (w.hertz || 1);
        const wave = w.kind === 'dc' ? `DC ${off}`
          : w.kind === 'sine' ? `SIN(${off} ${amp} ${w.hertz} 0 0 ${((w.phase ?? 0) * 180) / Math.PI})`
            : `PULSE(${off + amp} ${off} ${(w.duty ?? 0.5) * period} 1n 1n ${(1 - (w.duty ?? 0.5)) * period} ${period})`;
        lines.push(`V${i} ${node(e.nodes[0])} ${node(e.nodes[1])} ${wave}`);
        break;
      }
      case 'opamp': {
        const m = { ...GENERIC_OPAMP, ...e.model };
        const unity = 2 * Math.PI * m.bandwidth, c = 1e-9, k = (c * m.slew) / CLAMP_KNEE ** 2, x = `x${i}`;
        const vd = `(v(${node(e.plus)})-v(${node(e.minus)})+${m.offset})`.replaceAll('v(0)', '0');
        lines.push(`C${i} ${x} 0 ${c} ic=${sim.state(e.id)}`,
          `R${i} ${x} 0 ${m.gain / (unity * c)}`,
          `B${i}a 0 ${x} I=${c * m.slew}*tanh(${unity / m.slew}*${vd})`,
          `B${i}b ${x} 0 I=${k}*(uramp(v(${x})-${m.maxOut})*uramp(v(${x})-${m.maxOut})-uramp(${m.minOut}-v(${x}))*uramp(${m.minOut}-v(${x})))`,
          `E${i} ${x}o 0 ${x} 0 1`, `Ro${i} ${x}o ${node(e.out)} ${Math.max(m.outputOhms, 1e-3)}`);
        break;
      }
      default: throw new Error(`${e.id}: ${e.type} is an ideal block. Expand the circuit at component level first.`);
    }
  });
  lines.push('.options reltol=1e-6 abstol=1e-13 vntol=1e-9 chgtol=1e-17', `.tran ${step} ${stop} 0 ${step} uic`, '.end');
  return { netlist: lines.join('\n'), names };
}
