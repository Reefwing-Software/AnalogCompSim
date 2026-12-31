# Live engine

The live engine simulates circuits in the time domain and lets you change them while they run. It is written in C++17 with no dependencies, and is compiled to an 82 kB WebAssembly module for the browser.

> **Status:** prototype. The circuit format and the programming interface will change.

## What it simulates

| Element | Notes |
| --- | --- |
| Resistor, capacitor, inductor, switch | A switch is 0.1 Ω closed and 1 GΩ open |
| Voltage source, current source | DC, sine or square |
| Op amp | Finite gain, bandwidth, slew rate, output range, offset and output resistance |
| Diode | Exponential, with series resistance. Commonly published 1N4148 values by default |
| Transistor | Ebers-Moll NPN or PNP, without Early effect or charge storage |
| MOSFET | Square law (SPICE level 1) for either channel, with drain resistance and body diode. AO3400A values by default. No gate charge, channel-length modulation or conduction below the threshold |
| DC motor | Winding resistance and inductance, back-EMF, inertia and friction |
| Logic gate | AND, OR or XOR with any number of inputs, optionally inverted. The threshold is half the supply, the output is 50 Ω. There is no delay unless `delay` is set. The output then follows the inputs that much later, and inputs that go back sooner leave it as it is |
| Comparator | Delay, hysteresis and offset, with outputs at 0 V and `high` through 50 Ω. No input bias current, and the delay does not depend on the overdrive |
| 555 timer | Comparators, latch, reset and discharge. The output reaches both supply rails, as a CMOS 555 nearly does and a bipolar one does not |
| Sum and integral | Ideal equations with any number of weighted inputs |
| Product | An ideal product of two voltages |

`js/blocks.mjs` turns integrator, summer, coefficient and multiplier blocks into either ideal elements or the circuit that would go on a board, with E96 resistors. A multiplier chip is an ideal product followed by an output stage with the limits of an op amp.

The default op amp uses generic round values and is not a model of any particular part. Bias current, output current limit and supply current are not modelled.

## Noise

Set `noise` on a resistor (in A/√Hz) or an op amp (in V/√Hz at its input) to add white noise of that density. The thermal noise of a resistor is $\sqrt{4kT/R}$. Each source holds a random value for one step, with standard deviation $d/\sqrt{2h}$ for a density $d$ and a step $h$, so the density does not depend on the step at frequencies well below $1/(2h)$. The circuit's `seed` picks the random numbers, and the same seed gives the same run. Flicker noise, which rises at low frequencies, is not modelled. The ngspice netlist leaves noise out.

## Method

- **Equations:** modified nodal analysis, solved by Newton iteration. The factorised matrix is reused until it stops converging quickly.
- **Integration:** the TR-BDF2 rule. The plan proposed trapezoidal steps with a backward Euler fallback. TR-BDF2 is also second order, and it damps modes much faster than the time step, so a 1 MHz op amp can be stepped at 5 µs without ringing. Backward Euler is still used for the first step after a switch or source edge.
- **Matrix:** sparse LU. The pivot order is chosen once and reused while the circuit's structure stays the same.
- **Square waves:** steps are split at each edge, so edges are not rounded to the time grid.
- **555 timers:** a step in which a timer switches is halved until the moment is known to 1/256 of a step.
- **Gates and comparators with a delay:** a step in which an input passes its threshold is halved until the moment is known to 1/64 of the shortest delay in the circuit, or 1/256 of a step if that is less. The output changes at exactly that moment plus the delay, and a step ends there. So a gate of a few nanoseconds keeps its delay beside a filter of many microseconds. Circuits without such parts take the same steps as before.
- **Op amps that switch:** a step in which an op amp suddenly leaves its present slope is halved, down to a quarter of its unity-gain time constant. In a long step, a comparator with positive feedback has more than one solution, and the iteration could switch it before its input reached the threshold.
- **Motor bridges:** when a bridge reverses, the solver can pass a point where nothing holds the voltage of the motor. It then lends every node 1 µS for that one iteration. The answer comes from an iteration without it, so the result does not contain it.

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

The native tests compare the engine with exact solutions. The Node.js tests compare component circuits with ngspice. Both sides use the same equations for op amps, diodes, transistors, MOSFETs and motors, so agreement tests the solver and not whether a model matches a real part. Timers, gates and comparators are checked against formulas and truth tables instead.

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
