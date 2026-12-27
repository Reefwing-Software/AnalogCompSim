# Live engine

The live engine simulates circuits in the time domain and lets you change them while they run. It is written in C++17 with no dependencies, and is compiled to a 44 kB WebAssembly module for the browser.

> **Status:** prototype. The circuit format and the programming interface will change.

## What it simulates

| Element | Notes |
| --- | --- |
| Resistor, capacitor, switch | A switch is 0.1 Ω closed and 1 GΩ open |
| Voltage source | DC, sine or square |
| Op amp | Finite gain, bandwidth, slew rate, output range, offset and output resistance |
| Sum and integral | Ideal equations with any number of weighted inputs |

`js/blocks.mjs` turns integrator, summer and coefficient blocks into either ideal elements or the op amp circuit that would go on a board, with E96 resistors.

The default op amp uses generic round values and is not a model of any particular part. Bias current, output current limit, supply current and noise are not modelled.

## Method

- **Equations:** modified nodal analysis, solved by Newton iteration. The factorised matrix is reused until it stops converging quickly.
- **Integration:** the TR-BDF2 rule. The plan proposed trapezoidal steps with a backward Euler fallback. TR-BDF2 is also second order, and it damps modes much faster than the time step, so a 1 MHz op amp can be stepped at 5 µs without ringing. Backward Euler is still used for the first step after a switch or source edge.
- **Matrix:** sparse LU. The pivot order is chosen once and reused while the circuit's structure stays the same.
- **Square waves:** steps are split at each edge, so edges are not rounded to the time grid.

If a step does not converge, it is halved, up to 14 times, before an error is reported. The step size is otherwise fixed and there is no automatic error control. Effects shorter than a step, such as an op amp settling after an edge, are damped rather than drawn accurately.

## Build and test

You need CMake, a C++17 compiler, Node.js 20 or later and Emscripten.

```sh
cmake -S engine -B build/native && cmake --build build/native --config Release
ctest --test-dir build/native -C Release --output-on-failure

npm ci
npm run build:engine   # build/wasm/acs-engine.wasm
npm test
npm run bench
npm run build:demo     # build/demo.html, which opens straight from disk
```

The native tests compare the engine with exact solutions. The Node.js tests compare component circuits with ngspice. Both sides use the same op amp equations, so agreement tests the solver and not whether the op amp model matches a real part.

## Example

```js
const engine = await loadEngine(wasmBytes);
const sim = engine.simulate({
  step: 5e-6,
  elements: [
    { id: 'V1', type: 'voltage', nodes: ['in', 'gnd'], wave: { kind: 'dc', offset: -0.5 } },
    { id: 'A1', type: 'integrator', out: 'out', inputs: [{ node: 'in', gain: 1000 }] },
  ],
}, 'component');                                   // or 'ideal'

const rows = sim.run({ samples: 100, stride: 4, probes: ['out'] }); // [time, out, time, out, ...]
sim.set('A1.R1', 'value', 4700);                   // takes effect on the next step
```
