export type Wave = {
  kind: 'dc' | 'sine' | 'square';
  offset?: number; amplitude?: number; hertz?: number; phase?: number; duty?: number;
};
export type OpAmpModel = {
  gain: number; bandwidth: number; slew: number; maxOut: number; minOut: number; offset: number; outputOhms: number;
};
export type WeightedInput = { node: string; gain: number };
export type DiodeModel = { saturation: number; emission: number; ohms: number };
export type TransistorModel = { pnp: boolean; beta: number; reverseBeta: number; saturation: number };
/** `k` is in A/V², and the threshold is positive for either channel. */
export type MosfetModel = { pChannel: boolean; threshold: number; k: number; ohms: number; saturation: number };
export type GateKind = 'and' | 'or' | 'xor';
export type PrimitiveElement =
  | { id: string; type: 'resistor'; nodes: [string, string]; ohms: number; /** A/√Hz */ noise?: number }
  | { id: string; type: 'switch'; nodes: [string, string]; closed: boolean }
  | { id: string; type: 'capacitor'; nodes: [string, string]; farads: number; initial?: number }
  | { id: string; type: 'voltage'; nodes: [string, string]; wave: Wave }
  /** Drives its waveform, in amperes, from the first node through itself to the second. */
  | { id: string; type: 'current'; nodes: [string, string]; wave: Wave }
  | { id: string; type: 'inductor'; nodes: [string, string]; henries: number; initial?: number }
  | { id: string; type: 'diode'; nodes: [anode: string, cathode: string]; model?: Partial<DiodeModel> }
  | { id: string; type: 'transistor'; collector: string; base: string; emitter: string; model?: Partial<TransistorModel> }
  | { id: string; type: 'mosfet'; drain: string; gate: string; source: string; model?: Partial<MosfetModel> }
  | {
    id: string; type: 'motor'; nodes: [string, string]; henries: number; ohms: number;
    /** N m/A, V s/rad, kg m² and N m s/rad. */
    torque: number; emf: number; inertia: number; friction: number; initial?: number; initialSpeed?: number;
  }
  | { id: string; type: 'gate'; kind: GateKind; invert?: boolean; out: string; inputs: string[]; high?: number; /** Seconds from the inputs to the output. */ delay?: number; /** Where a delayed gate starts if its inputs do not settle that. */ initial?: boolean }
  /** The output changes `delay` seconds after the inputs have passed each other by half of `hysteresis` volts. `offset` adds to the first input. */
  | { id: string; type: 'comparator'; plus: string; minus: string; out: string; high?: number; delay?: number; hysteresis?: number; offset?: number; initial?: boolean }
  /** A 555. The pins are numbered as on the package: ground, trigger, output, reset, control, threshold, discharge, supply. */
  | { id: string; type: 'timer'; pins: string[]; initial?: boolean }
  | { id: string; type: 'opamp'; plus: string; minus: string; out: string; model?: Partial<OpAmpModel>; /** V/√Hz at the input */ noise?: number }
  | { id: string; type: 'sum'; out: string; inputs: WeightedInput[] }
  /** out = gain * a * b */
  | { id: string; type: 'product'; out: string; inputs: [a: string, b: string]; gain: number }
  | { id: string; type: 'integral'; out: string; inputs: WeightedInput[]; initial?: number };
/** The reset circuit of an integrator. `start` is a resistor from a supply, and is left out for a start at 0 V. */
export type Reset = { held: boolean; onOhms: number; ohms: number; start?: { node: string; ohms: number } };
export type BlockElement =
  | { id: string; type: 'integrator'; out: string; inputs: WeightedInput[]; initial?: number; farads?: number; reset?: Reset; exactParts?: boolean; level?: Level }
  | { id: string; type: 'summer'; out: string; inputs: WeightedInput[]; ohms?: number; exactParts?: boolean; level?: Level }
  | { id: string; type: 'coefficient'; out: string; input: string; gain: number; ohms?: number; level?: Level }
  | { id: string; type: 'multiplier'; out: string; inputs: [a: string, b: string]; level?: Level };
export type Level = 'ideal' | 'component';
export type Circuit<E = PrimitiveElement | BlockElement> = {
  elements: E[]; step?: number; startTime?: number;
  /** Picks the random numbers of the noise. The same seed gives the same run. */
  seed?: number; opamp?: Partial<OpAmpModel>;
  /** The output stage of a multiplier chip. */
  multiplier?: Partial<OpAmpModel>;
  /** Picks the resistor to use for a wanted value. The nearest E96 value if left out. */
  nearestOhms?: (ohms: number) => number;
};

export const GENERIC_OPAMP: Readonly<OpAmpModel>;
export const DIODE: Readonly<DiodeModel>;
export const TRANSISTOR: Readonly<TransistorModel>;
export const MOSFET: Readonly<MosfetModel>;
export class Simulation {
  private constructor();
  readonly circuit: Circuit<PrimitiveElement>;
  readonly step: number;
  readonly time: number;
  readonly unknowns: number;
  reset(time?: number): void;
  run(options: { samples: number; stride?: number; probes?: string[] }): Float64Array;
  setStep(seconds: number): void;
  set(id: string, param: string, value: number): void;
  voltage(node: string): number;
  current(id: string): number;
  terminal(id: string, k: number): number;
  state(id: string, k?: number): number;
  dispose(): void;
}
export type Engine = { simulate(circuit: Circuit, level?: Level): Simulation };
export function loadEngine(bytes: BufferSource): Promise<Engine>;
