// Circuits shared by the tests, the benchmark and the demo.

/** x'' + 2 z w x' + w^2 x = 0, started from x = 5 V. `pos` is x and `vel` is -x'/w. */
export const dampedOscillator = ({ w = 1000, z = 0.1, exactParts = true } = {}) => ({
  step: 5e-6,
  elements: [
    { id: 'A1', type: 'summer', out: 'acc', exactParts, inputs: [{ node: 'pos', gain: 1 }, { node: 'damp', gain: 1 }] },
    { id: 'P1', type: 'coefficient', out: 'damp', input: 'inv', gain: 2 * z },
    { id: 'A2', type: 'integrator', out: 'vel', exactParts, inputs: [{ node: 'acc', gain: w }], initial: 0 },
    { id: 'A3', type: 'summer', out: 'inv', exactParts, inputs: [{ node: 'vel', gain: 1 }] },
    { id: 'A4', type: 'integrator', out: 'pos', exactParts, inputs: [{ node: 'vel', gain: w }], initial: 5 },
  ],
});
