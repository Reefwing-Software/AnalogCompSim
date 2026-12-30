// Writes a component-level circuit as an ngspice netlist, so that an independent solver can check the live engine.
// The op amp uses the same equations as the live engine, so agreement tests the solver, not the op amp model.
import { DIODE, GENERIC_OPAMP, MOSFET, TRANSISTOR } from './engine.mjs';

const CLAMP_KNEE = 0.05; // volts, as in circuit.cpp

/**
 * @param sim   a Simulation; its present capacitor and op amp voltages become the initial conditions
 * @param stop  end time in seconds
 * @param step  largest time step in seconds
 * @param options  ngspice tolerances; a coil that is switched needs looser ones than the default
 */
export function toNgspice(sim, { stop, step, options = 'reltol=1e-6 abstol=1e-13 vntol=1e-9 chgtol=1e-17' }) {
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
      case 'voltage': case 'current': {
        const w = e.wave, off = w.offset ?? 0, amp = w.amplitude ?? 0, period = 1 / (w.hertz || 1);
        const wave = w.kind === 'dc' ? `DC ${off}`
          : w.kind === 'sine' ? `SIN(${off} ${amp} ${w.hertz} 0 0 ${((w.phase ?? 0) * 180) / Math.PI})`
            : `PULSE(${off + amp} ${off} ${(w.duty ?? 0.5) * period} 1n 1n ${(1 - (w.duty ?? 0.5)) * period} ${period})`;
        lines.push(`${e.type === 'voltage' ? 'V' : 'I'}${i} ${node(e.nodes[0])} ${node(e.nodes[1])} ${wave}`);
        break;
      }
      case 'inductor': lines.push(`L${i} ${node(e.nodes[0])} ${node(e.nodes[1])} ${e.henries} ic=${sim.state(e.id)}`); break;
      case 'diode': {
        const m = { ...DIODE, ...e.model };
        lines.push(`D${i} ${node(e.nodes[0])} ${node(e.nodes[1])} DM${i}`, `.model DM${i} D(IS=${m.saturation} N=${m.emission} RS=${m.ohms})`);
        break;
      }
      case 'transistor': {
        const m = { ...TRANSISTOR, ...e.model };
        lines.push(`Q${i} ${node(e.collector)} ${node(e.base)} ${node(e.emitter)} QM${i}`,
          `.model QM${i} ${m.pnp ? 'PNP' : 'NPN'}(IS=${m.saturation} BF=${m.beta} BR=${m.reverseBeta})`);
        break;
      }
      case 'mosfet': {
        // The size only sets a gate capacitance, too small to matter here.
        const m = { ...MOSFET, ...e.model };
        lines.push(`M${i} ${node(e.drain)} ${node(e.gate)} ${node(e.source)} ${node(e.source)} MM${i} W=1u L=1u`,
          `.model MM${i} ${m.pChannel ? 'PMOS' : 'NMOS'}(LEVEL=1 VTO=${m.pChannel ? -m.threshold : m.threshold} KP=${m.k} RD=${m.ohms} IS=${m.saturation})`);
        break;
      }
      case 'motor': {
        // The speed is the voltage of a node with the inertia as its capacitor and the friction as its conductance.
        const x = `x${i}`;
        lines.push(`V${i} ${node(e.nodes[0])} ${x}a 0`, `R${i} ${x}a ${x}b ${e.ohms}`, `L${i} ${x}b ${x}c ${e.henries} ic=${sim.state(e.id)}`,
          `E${i} ${x}c ${node(e.nodes[1])} ${x} 0 ${e.emf}`, `F${i} 0 ${x} V${i} ${e.torque}`,
          `C${i} ${x} 0 ${e.inertia} ic=${sim.state(e.id, 1)}`, `G${i} ${x} 0 ${x} 0 ${e.friction}`);
        break;
      }
      case 'product': lines.push(`B${i} ${node(e.out)} 0 V=${e.gain}*${e.inputs.map((n) => (node(n) === '0' ? '0' : `v(${node(n)})`)).join('*')}`); break;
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
      default: throw new Error(`${e.id}: a ${e.type} cannot be written for ngspice. Expand blocks at component level first.`);
    }
  });
  lines.push(`.options ${options}`, `.tran ${step} ${stop} 0 ${step} uic`, '.end');
  return { netlist: lines.join('\n'), names };
}
