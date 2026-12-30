// JavaScript interface to the live engine.
import { expand } from './blocks.mjs';

const WAVES = { dc: 0, sine: 1, square: 2 };
const PARAMS = { value: 0, closed: 1, offset: 2, amplitude: 3, hertz: 4, initial: 5, noise: 6 };
export const GENERIC_OPAMP = Object.freeze({
  gain: 1e5, bandwidth: 1e6, slew: 5e5, maxOut: 10.5, minOut: -10.5, offset: 0, outputOhms: 50,
});

const GATES = { and: 0, or: 1, xor: 2 };
export const DIODE = Object.freeze({ saturation: 2.52e-9, emission: 1.752, ohms: 0.568 });
export const TRANSISTOR = Object.freeze({ pnp: false, beta: 100, reverseBeta: 1, saturation: 1e-14 });
/** Fits the typical on-resistance and transconductance in the AO3400A data sheet. */
export const MOSFET = Object.freeze({ pChannel: false, threshold: 1.05, k: 95, ohms: 0.016, saturation: 1e-12 });

// The two functions the WebAssembly module expects from its host.
const IMPORTS = {
  env: { emscripten_notify_memory_growth() {} },
  wasi_snapshot_preview1: { proc_exit() { throw new Error('The engine stopped, probably because it ran out of memory.'); } },
};

/**
 * @param {BufferSource} bytes the contents of build/wasm/acs-engine.wasm
 * @returns {Promise<{simulate: (circuit: object, level?: string) => Simulation}>}
 */
export async function loadEngine(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, IMPORTS);
  instance.exports._initialize?.();
  return { simulate: (circuit, level) => new Simulation(instance.exports, expand(circuit, level)) };
}

export class Simulation {
  #wasm; #ptr; #nodes = new Map([['gnd', 0], ['0', 0]]); #elements = new Map(); #buffer = 0; #bufferSize = 0;

  constructor(wasm, circuit) {
    this.#wasm = wasm;
    this.#ptr = wasm.acs_new();
    this.circuit = circuit;
    try {
      this.step = circuit.step ?? 5e-6;
      this.#check(wasm.acs_set_step(this.#ptr, this.step));
      wasm.acs_seed(this.#ptr, circuit.seed ?? 1);
      for (const e of circuit.elements) this.#add(e);
      this.reset(circuit.startTime);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  // Views are made on each use because they stop working when the memory grows.
  #doubles(at, count) { return new Float64Array(this.#wasm.memory.buffer, at, count); }
  #ints(at, count) { return new Int32Array(this.#wasm.memory.buffer, at, count); }

  #error() {
    const at = this.#wasm.acs_error(this.#ptr), bytes = new Uint8Array(this.#wasm.memory.buffer);
    return new Error(new TextDecoder().decode(bytes.subarray(at, bytes.indexOf(0, at))));
  }
  #check(ok) { if (!ok) throw this.#error(); }

  #node(name) {
    if (typeof name !== 'string' || !name) throw new Error('Every connection needs a node name.');
    if (!this.#nodes.has(name)) this.#nodes.set(name, this.#wasm.acs_node(this.#ptr));
    return this.#nodes.get(name);
  }
  #existing(name) {
    if (!this.#nodes.has(name)) throw new Error(`There is no node called ${name}.`);
    return this.#nodes.get(name);
  }
  #element(id) {
    if (!this.#elements.has(id)) throw new Error(`There is no element called ${id}.`);
    return this.#elements.get(id);
  }
  // Scratch memory for passing arrays, kept between calls.
  #scratch(bytes) {
    if (bytes > this.#bufferSize) {
      this.#wasm.free(this.#buffer);
      this.#buffer = this.#wasm.malloc(bytes);
      this.#bufferSize = bytes;
    }
    return this.#buffer;
  }

  #add(e) {
    const w = this.#wasm, c = this.#ptr;
    if (this.#elements.has(e.id)) throw new Error(`Two elements are called ${e.id}.`);
    const pair = () => e.nodes.map((n) => this.#node(n));
    let index;
    switch (e.type) {
      case 'resistor': index = w.acs_resistor(c, ...pair(), e.ohms); break;
      case 'switch': index = w.acs_switch(c, ...pair(), e.closed ? 1 : 0); break;
      case 'capacitor': index = w.acs_capacitor(c, ...pair(), e.farads, e.initial ?? 0); break;
      case 'voltage': {
        const v = e.wave;
        if (!(v.kind in WAVES)) throw new Error(`${e.id}: unknown waveform ${v.kind}.`);
        index = w.acs_voltage(c, ...pair(), WAVES[v.kind], v.offset ?? 0, v.amplitude ?? 0, v.hertz ?? 0,
          v.kind === 'square' ? v.duty ?? 0.5 : v.phase ?? 0);
        break;
      }
      case 'current': {
        const v = e.wave;
        if (!(v.kind in WAVES)) throw new Error(`${e.id}: unknown waveform ${v.kind}.`);
        index = w.acs_current_source(c, ...pair(), WAVES[v.kind], v.offset ?? 0, v.amplitude ?? 0, v.hertz ?? 0,
          v.kind === 'square' ? v.duty ?? 0.5 : v.phase ?? 0);
        break;
      }
      case 'comparator':
        index = w.acs_comparator(c, this.#node(e.plus), this.#node(e.minus), this.#node(e.out), e.high ?? 5, e.delay ?? 0, e.hysteresis ?? 0, e.offset ?? 0, e.initial ? 1 : 0);
        break;
      case 'opamp': {
        const m = { ...GENERIC_OPAMP, ...e.model };
        index = w.acs_opamp(c, this.#node(e.plus), this.#node(e.minus), this.#node(e.out),
          m.gain, m.bandwidth, m.slew, m.maxOut, m.minOut, m.offset, m.outputOhms);
        break;
      }
      case 'inductor': index = w.acs_inductor(c, ...pair(), e.henries, e.initial ?? 0); break;
      case 'diode': {
        const m = { ...DIODE, ...e.model };
        index = w.acs_diode(c, ...pair(), m.saturation, m.emission, m.ohms);
        break;
      }
      case 'transistor': {
        const m = { ...TRANSISTOR, ...e.model };
        index = w.acs_transistor(c, this.#node(e.collector), this.#node(e.base), this.#node(e.emitter), m.pnp ? 1 : 0, m.beta, m.reverseBeta, m.saturation);
        break;
      }
      case 'mosfet': {
        const m = { ...MOSFET, ...e.model };
        index = w.acs_mosfet(c, this.#node(e.drain), this.#node(e.gate), this.#node(e.source), m.pChannel ? 1 : 0, m.threshold, m.k, m.ohms, m.saturation);
        break;
      }
      case 'motor':
        index = w.acs_motor(c, ...pair(), e.henries, e.ohms, e.torque, e.emf, e.inertia, e.friction, e.initial ?? 0, e.initialSpeed ?? 0);
        break;
      case 'gate': {
        if (!(e.kind in GATES)) throw new Error(`${e.id}: unknown gate ${e.kind}.`);
        const nodes = e.inputs.map((n) => this.#node(n)), out = this.#node(e.out), ids = this.#scratch(4 * nodes.length + 8);
        this.#ints(ids, nodes.length).set(nodes);
        index = w.acs_gate(c, GATES[e.kind], e.invert ? 1 : 0, out, ids, nodes.length, e.high ?? 5, e.delay ?? 0, e.initial ? 1 : 0);
        break;
      }
      case 'timer': {
        const nodes = e.pins.map((n) => this.#node(n)), ids = this.#scratch(40);
        if (nodes.length !== 8) throw new Error(`${e.id}: a timer has eight pins.`);
        this.#ints(ids, 8).set(nodes);
        index = w.acs_timer(c, ids, e.initial ? 1 : 0);
        break;
      }
      case 'sum':
      case 'integral': {
        const nodes = e.inputs.map((i) => this.#node(i.node)), out = this.#node(e.out);
        const gains = this.#scratch(12 * nodes.length + 8), ids = gains + 8 * nodes.length;
        this.#doubles(gains, nodes.length).set(e.inputs.map((i) => i.gain));
        this.#ints(ids, nodes.length).set(nodes);
        index = w.acs_block(c, e.type === 'integral' ? 1 : 0, out, ids, gains, nodes.length, e.initial ?? 0);
        break;
      }
      case 'product': index = w.acs_product(c, this.#node(e.out), ...e.inputs.map((n) => this.#node(n)), e.gain); break;
      default: throw new Error(`${e.id}: unknown element type ${e.type}.`);
    }
    if (index < 0) throw new Error(`${e.id}: ${this.#error().message}`);
    this.#elements.set(e.id, index);
    if (e.noise) this.set(e.id, 'noise', e.noise);
  }

  /** Goes to `time` with every capacitor and integral at its initial voltage. */
  reset(time = 0) { this.#check(this.#wasm.acs_reset(this.#ptr, time)); }

  /**
   * Runs the circuit and records node voltages.
   * @returns {Float64Array} rows of [time, probe 1, probe 2, ...]
   */
  run({ samples, stride = 1, probes = [] }) {
    const width = probes.length + 1;
    const ids = probes.map((p) => this.#existing(p));
    const bytes = 8 * samples * width;
    const out = this.#scratch(bytes + 4 * ids.length + 8);
    this.#ints(out + bytes, ids.length).set(ids);
    const done = this.#wasm.acs_run(this.#ptr, samples, stride, out + bytes, ids.length, out);
    if (done < samples) throw this.#error();
    return this.#doubles(out, samples * width).slice();
  }

  /** Changes a value while the circuit runs, such as set('R1', 'value', 4700) or set('S1', 'closed', 1). */
  set(id, param, value) {
    const input = /^gain(\d+)$/.exec(param);
    if (!input && !(param in PARAMS)) throw new Error(`Unknown parameter ${param}.`);
    this.#check(this.#wasm.acs_set(this.#ptr, this.#element(id), input ? 16 + Number(input[1]) : PARAMS[param], Number(value)));
  }

  /** Changes the time step from here on. */
  setStep(seconds) {
    this.#check(this.#wasm.acs_set_step(this.#ptr, seconds));
    this.step = seconds;
  }

  get time() { return this.#wasm.acs_time(this.#ptr); }
  get unknowns() { return this.#wasm.acs_unknowns(this.#ptr); }
  voltage(node) { return this.#wasm.acs_voltage_at(this.#ptr, this.#existing(node)); }
  current(id) { return this.#wasm.acs_current(this.#ptr, this.#element(id)); }
  /** Current into an element at one of its terminals, counted in the order its connections are listed. */
  terminal(id, k) { return this.#wasm.acs_terminal(this.#ptr, this.#element(id), k); }
  state(id, k = 0) { return this.#wasm.acs_state(this.#ptr, this.#element(id), k); }

  dispose() {
    if (!this.#ptr) return;
    this.#wasm.free(this.#buffer);
    this.#wasm.acs_delete(this.#ptr);
    this.#ptr = this.#buffer = this.#bufferSize = 0;
  }
}
