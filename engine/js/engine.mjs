// JavaScript interface to the live engine.
import { expand } from './blocks.mjs';

const WAVES = { dc: 0, sine: 1, square: 2 };
const PARAMS = { value: 0, closed: 1, offset: 2, amplitude: 3, hertz: 4, initial: 5 };
export const GENERIC_OPAMP = Object.freeze({
  gain: 1e5, bandwidth: 1e6, slew: 5e5, maxOut: 10.5, minOut: -10.5, offset: 0, outputOhms: 50,
});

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
      case 'opamp': {
        const m = { ...GENERIC_OPAMP, ...e.model };
        index = w.acs_opamp(c, this.#node(e.plus), this.#node(e.minus), this.#node(e.out),
          m.gain, m.bandwidth, m.slew, m.maxOut, m.minOut, m.offset, m.outputOhms);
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
      default: throw new Error(`${e.id}: unknown element type ${e.type}.`);
    }
    if (index < 0) throw new Error(`${e.id}: ${this.#error().message}`);
    this.#elements.set(e.id, index);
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

  get time() { return this.#wasm.acs_time(this.#ptr); }
  get unknowns() { return this.#wasm.acs_unknowns(this.#ptr); }
  voltage(node) { return this.#wasm.acs_voltage_at(this.#ptr, this.#existing(node)); }
  current(id) { return this.#wasm.acs_current(this.#ptr, this.#element(id)); }
  state(id) { return this.#wasm.acs_state(this.#ptr, this.#element(id)); }

  dispose() {
    if (!this.#ptr) return;
    this.#wasm.free(this.#buffer);
    this.#wasm.acs_delete(this.#ptr);
    this.#ptr = this.#buffer = this.#bufferSize = 0;
  }
}
