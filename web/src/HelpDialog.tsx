import { useEffect, useRef } from 'react';
import { Dialog, Out } from './Dialog';

// The figures are the limits held by the tests: accuracy.test.ts here, engine/test/engine.test.mjs, mixed.test.ts and neurons.test.ts.
const CHECKS = [
  ['Damped oscillator, ideal blocks', 'Exact solution of the equation', '0.1 mV'],
  ['Damped oscillator, FitzHugh-Nagumo neuron and Lorenz attractor, component circuits', 'ngspice', '0.5 mV'],
  ['Integrator driven into its limits by a square wave', 'ngspice', '1 mV, or 20 mV in the first 10 µs after an edge'],
  ['Rectifier, and MOSFETs switching a load', 'ngspice', '2 mV'],
  ['Transistor switching a motor', 'ngspice', '5 mV, leaving out the first 20 µs after an edge'],
  ['LEDs', 'ngspice', '20 mV'],
  ['Photodiode that empties a capacitor when the light goes', 'ngspice', '0.1 mV'],
];

/** How the simulation works, how far its results can be trusted, and whose work it rests on. */
export function HelpDialog({ onClose }: { onClose: () => void }) {
  const text = useRef<HTMLDivElement>(null);
  // The arrow keys scroll the text at once.
  useEffect(() => { requestAnimationFrame(() => text.current?.focus()); }, []);
  return (
    <Dialog title="How it works and how accurate it is" className="help" onClose={onClose}>
      {() => (
        <div className="reading" ref={text} tabIndex={0} role="region" aria-label="Help text">
          <p className="lead">The simulator solves its circuits closely: in three of the main examples, every trace is within 0.5 mV of ngspice, an established circuit simulator. A real board will differ by far more than that, because real parts are never exactly their marked values. Expect differences of a few per cent, not millivolts.</p>

          <h3>How it works</h3>
          <p>A design made of blocks is simulated twice, side by side. The <b>ideal</b> run solves the equation of each block. The <b>component</b> run solves the circuit that would build it: op amps, resistors, capacitors and multipliers. The scope shows both, and <b>Error</b> shows the difference.</p>
          <p>For each step in time, the engine writes Kirchhoff’s current law for every node as a set of equations (modified nodal analysis <Ref n={1} />). It solves them by Newton’s method, because diodes, transistors and op amps at their limits are not linear. It then moves forward by TR‑BDF2, a second-order method that stays stable when a circuit has both very fast and very slow parts <Ref n={2} /><Ref n={3} />.</p>
          <p>The step is usually 5 µs, and 10 or 25 µs in some larger circuits. Steps are split at the edges of square waves and shortened when the equations are hard to solve. The step is not adjusted to meet an error target, so detail faster than a few steps is smoothed.</p>

          <h3>How well the engine solves a circuit</h3>
          <p>Automatic tests compare the engine with exact solutions and with ngspice. These are the limits on the difference that the tests allow:</p>
          <div className="scrolls"><table>
            <thead><tr><th scope="col">Circuit</th><th scope="col">Compared with</th><th scope="col">Difference below</th></tr></thead>
            <tbody>{CHECKS.map(([circuit, by, limit]) => <tr key={circuit}><td>{circuit}</td><td>{by}</td><td>{limit}</td></tr>)}</tbody>
          </table></div>
          <p>In these tests ngspice is given the same equations for each part. They show that the engine solves a circuit correctly. They do not show that the equations describe a real part. Timers, comparators and logic gates are checked against formulas and truth tables instead.</p>
          <p>The Lorenz attractor is chaotic, so any tiny difference grows until two runs part company. The comparison covers its first 20 ms. After that, trust the shape of the curve but not the exact path.</p>

          <h3>What to expect from a real board</h3>
          <p>No circuit from this simulator has been measured on a real board yet, so what follows is a prediction.</p>
          <p>The Damped oscillator example was simulated with 200 sets of parts, with resistors within 1%, capacitors within 5% and op amp offsets within 3 mV. Its frequency was off by less than 1.7% in half of the sets, by less than 4.2% in 95% of them, and by 5.5% in the worst. With exact parts it was off by 0.3%, which comes from the limits of the op amps. A small error in frequency adds up over time, so voltages drift apart even when the shape is right.</p>
          <p>To see this for your own design, press <b>Vary parts</b> several times and choose <b>Error</b>. Set the temperature and noise under <b>Conditions</b>.</p>

          <h3>What is left out</h3>
          <ul>
            <li>Op amps have typical gain, bandwidth, slew rate, offset and output range, but no input bias current, output current limit or low-frequency noise.</li>
            <li>Transistors use simple models: Ebers-Moll <Ref n={4} /> for bipolar and Shichman-Hodges <Ref n={5} /> for MOSFETs. Neither stores charge, so very fast switching looks cleaner than it is.</li>
            <li>Logic gates switch at half the supply, and without delay unless you set one. A set delay is the same for every change, whatever the load and the temperature.</li>
            <li>The worst case under <b>Delay</b> covers the tolerances that are set on the parts, and nothing else.</li>
            <li>Some figures are estimates: the curves of the LEDs, and the drift of multipliers and polyester capacitors.</li>
            <li>Boards add stray capacitance, wiring resistance and supply noise. Parts also heat up. None of this is simulated.</li>
          </ul>
          <p>Build and measure a circuit before you rely on it, above all if a fault could cause harm.</p>

          <h3>Credits</h3>
          <p><Out to="https://ngspice.sourceforge.io/">ngspice</Out>, the open-source circuit simulator, is the reference for the tests. They run it through <Out to="https://github.com/eelab-dev/EEcircuit-engine">EEcircuit-engine</Out> by Danial Chitnis. Neither is part of this app.</p>
          <p>The <Out to="https://www.falstad.com/circuit/">Circuit Simulator</Out> by Paul Falstad, brought to the browser by Iain Sharp, inspired the moving currents and live scope. AnalogCompSim can open some of its circuit files, but shares none of its code.</p>
          <p>Part values come from the makers’ data sheets, among them Texas Instruments for the TL072 and Analog Devices for the AD633.</p>
          <p>The details, with every test, are in the <Out to="https://github.com/Reefwing-Software/AnalogCompSim/blob/main/engine/README.md">notes on the engine</Out>.</p>

          <h3>References</h3>
          <ol>
            <li>C.-W. Ho, A. E. Ruehli and P. A. Brennan, “The modified nodal approach to network analysis”, <i>IEEE Transactions on Circuits and Systems</i>, 1975. <Out to="https://doi.org/10.1109/TCS.1975.1084079">doi.org/10.1109/TCS.1975.1084079</Out></li>
            <li>R. E. Bank, W. M. Coughran, W. Fichtner, E. H. Grosse, D. J. Rose and R. K. Smith, “Transient simulation of silicon devices and circuits”, <i>IEEE Transactions on Electron Devices</i>, 1985. <Out to="https://doi.org/10.1109/T-ED.1985.22232">doi.org/10.1109/T-ED.1985.22232</Out></li>
            <li>M. E. Hosea and L. F. Shampine, “Analysis and implementation of TR-BDF2”, <i>Applied Numerical Mathematics</i>, 1996. <Out to="https://doi.org/10.1016/0168-9274(95)00115-8">doi.org/10.1016/0168-9274(95)00115-8</Out></li>
            <li>J. J. Ebers and J. L. Moll, “Large-signal behavior of junction transistors”, <i>Proceedings of the IRE</i>, 1954. <Out to="https://doi.org/10.1109/JRPROC.1954.274797">doi.org/10.1109/JRPROC.1954.274797</Out></li>
            <li>H. Shichman and D. A. Hodges, “Modeling and simulation of insulated-gate field-effect transistor switching circuits”, <i>IEEE Journal of Solid-State Circuits</i>, 1968. <Out to="https://doi.org/10.1109/JSSC.1968.1049902">doi.org/10.1109/JSSC.1968.1049902</Out></li>
          </ol>
        </div>
      )}
    </Dialog>
  );
}

const Ref = ({ n }: { n: number }) => <span className="ref">[{n}]</span>;
