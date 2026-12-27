// Turns integrator, summer, coefficient and multiplier blocks into the elements the engine simulates.
//
// The same block can be expanded two ways:
//   ideal      one equation, exact
//   component  the op amp circuit that would go on a board
//
// Blocks use the usual analog computer convention: integrators and summers invert.
//   integrator   dv/dt = -(k1 u1 + k2 u2 + ...)    k in 1/s
//   summer           v = -(g1 u1 + g2 u2 + ...)
//   coefficient      v = a u, with 0 <= a <= 1
//   multiplier       v = u1 u2 / 10 V, which does not invert

const E96 = [
  100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130, 133, 137, 140, 143, 147, 150, 154, 158, 162, 165, 169, 174,
  178, 182, 187, 191, 196, 200, 205, 210, 215, 221, 226, 232, 237, 243, 249, 255, 261, 267, 274, 280, 287, 294, 301, 309,
  316, 324, 332, 340, 348, 357, 365, 374, 383, 392, 402, 412, 422, 432, 442, 453, 464, 475, 487, 499, 511, 523, 536, 549,
  562, 576, 590, 604, 619, 634, 649, 665, 681, 698, 715, 732, 750, 768, 787, 806, 825, 845, 866, 887, 909, 931, 953, 976, 1000,
];

/** Nearest E96 (1%) resistor value, by ratio. */
export function nearestE96(ohms) {
  if (!(ohms > 0) || !Number.isFinite(ohms)) throw new Error('A resistor must be greater than zero ohms.');
  const decade = 10 ** (Math.floor(Math.log10(ohms)) - 2);
  const distance = (v) => Math.abs(Math.log((v * decade) / ohms));
  const best = E96.reduce((a, b) => (distance(b) < distance(a) ? b : a));
  return Number((best * decade).toPrecision(4));
}

const isBlock = (e) => e.type === 'integrator' || e.type === 'summer' || e.type === 'coefficient' || e.type === 'multiplier';
/** A multiplier divides by this, so that two inputs of 10 V give 10 V. */
const MULTIPLIER_VOLTS = 10;

function component(b, { opamp, multiplier = opamp, nearestOhms = nearestE96 }) {
  const inner = (name) => `${b.id}.${name}`;
  if (b.type === 'multiplier') {
    // A multiplier chip: an exact product, then an output stage with the limits of a real one.
    return [
      { id: inner('core'), type: 'product', out: inner('product'), inputs: b.inputs, gain: 1 / MULTIPLIER_VOLTS },
      { id: inner('U1'), type: 'opamp', plus: inner('product'), minus: b.out, out: b.out, model: multiplier },
    ];
  }
  if (b.type === 'coefficient') {
    // Potentiometer followed by a unity-gain buffer.
    const track = b.ohms ?? 10e3;
    const section = (id, from, to, part) => ({ id: inner(id), type: 'resistor', nodes: [from, to], ohms: Math.max(track * part, 1e-3) });
    return [
      section('Rtop', b.input, inner('wiper'), 1 - b.gain),
      section('Rbottom', inner('wiper'), 'gnd', b.gain),
      { id: inner('U1'), type: 'opamp', plus: inner('wiper'), minus: b.out, out: b.out, model: opamp },
    ];
  }
  const sum = inner('sum');
  const round = b.exactParts ? (r) => r : nearestOhms;
  const parts = [{ id: inner('U1'), type: 'opamp', plus: 'gnd', minus: sum, out: b.out, model: opamp }];
  let perGain;
  if (b.type === 'integrator') {
    const farads = b.farads ?? 100e-9;
    parts.push({ id: inner('C1'), type: 'capacitor', nodes: [b.out, sum], farads, initial: b.initial ?? 0 });
    perGain = 1 / farads; // R = 1 / (k C)
    if (b.reset) return [...parts, ...withReset(b, b.reset, inner, sum, round, perGain)];
  } else {
    const ohms = b.ohms ?? 10e3;
    parts.push({ id: inner('Rf'), type: 'resistor', nodes: [b.out, sum], ohms });
    perGain = ohms; // R = Rf / g
  }
  b.inputs.forEach((input, i) => {
    if (!(input.gain > 0)) throw new Error(`${b.id}: a component block needs input gains above zero.`);
    parts.push({ id: inner(`R${i + 1}`), type: 'resistor', nodes: [input.node, sum], ohms: round(perGain / input.gain) });
  });
  return parts;
}

// An integrator with a reset switch. While it runs, S1 connects the input resistor. During a reset S1 opens and S2
// connects R3 across the capacitor, so the output settles at -(R3 / R2) times the supply that R2 comes from.
const OPEN = 1e9;
function withReset(b, reset, inner, sum, round, perGain) {
  if (b.inputs.length !== 1) throw new Error(`${b.id}: an integrator with a reset switch has one input.`);
  const [input] = b.inputs;
  if (!(input.gain > 0)) throw new Error(`${b.id}: a component block needs input gains above zero.`);
  const resistor = (name, from, to, ohms) => ({ id: inner(name), type: 'resistor', nodes: [from, to], ohms });
  return [
    resistor('R1', input.node, inner('in'), round(perGain / input.gain - reset.onOhms)),
    resistor('S1', inner('in'), sum, reset.held ? OPEN : reset.onOhms),
    resistor('S2', inner('start'), sum, reset.held ? reset.onOhms : OPEN),
    resistor('R3', b.out, inner('start'), reset.ohms),
    ...(reset.start ? [resistor('R2', reset.start.node, inner('start'), reset.start.ohms)] : []),
  ];
}

function ideal(b) {
  if (b.type === 'coefficient') return [{ id: b.id, type: 'sum', out: b.out, inputs: [{ node: b.input, gain: b.gain }] }];
  if (b.type === 'multiplier') return [{ id: b.id, type: 'product', out: b.out, inputs: b.inputs, gain: 1 / MULTIPLIER_VOLTS }];
  const inputs = b.inputs.map((i) => ({ node: i.node, gain: -i.gain }));
  if (b.reset?.held) return [{ id: b.id, type: 'voltage', nodes: [b.out, 'gnd'], wave: { kind: 'dc', offset: b.initial ?? 0 } }];
  return [b.type === 'integrator'
    ? { id: b.id, type: 'integral', out: b.out, inputs, initial: b.initial ?? 0 }
    : { id: b.id, type: 'sum', out: b.out, inputs }];
}

/**
 * Replaces every block with engine elements.
 * @param circuit {elements: [...]}, with optional `opamp` and `multiplier` values and a `nearestOhms` function that picks a resistor
 * @param level   'ideal' or 'component', for blocks that do not set their own `level`
 */
export function expand(circuit, level = 'ideal') {
  return {
    ...circuit,
    elements: circuit.elements.flatMap((e) => {
      if (!isBlock(e)) return [e];
      if (e.type === 'coefficient' && !(e.gain >= 0 && e.gain <= 1)) throw new Error(`${e.id}: a coefficient must be between 0 and 1.`);
      return (e.level ?? level) === 'component' ? component(e, circuit) : ideal(e);
    }),
  };
}
