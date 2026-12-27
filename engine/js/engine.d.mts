export type Wave = {
  kind: 'dc' | 'sine' | 'square';
  offset?: number; amplitude?: number; hertz?: number; phase?: number; duty?: number;
};
export type OpAmpModel = {
  gain: number; bandwidth: number; slew: number; maxOut: number; minOut: number; offset: number; outputOhms: number;
};
export type WeightedInput = { node: string; gain: number };
export type PrimitiveElement =
  | { id: string; type: 'resistor'; nodes: [string, string]; ohms: number }
  | { id: string; type: 'switch'; nodes: [string, string]; closed: boolean }
  | { id: string; type: 'capacitor'; nodes: [string, string]; farads: number; initial?: number }
  | { id: string; type: 'voltage'; nodes: [string, string]; wave: Wave }
  | { id: string; type: 'opamp'; plus: string; minus: string; out: string; model?: Partial<OpAmpModel> }
  | { id: string; type: 'sum'; out: string; inputs: WeightedInput[] }
  | { id: string; type: 'integral'; out: string; inputs: WeightedInput[]; initial?: number };
/** The reset circuit of an integrator. `start` is a resistor from a supply, and is left out for a start at 0 V. */
export type Reset = { held: boolean; onOhms: number; ohms: number; start?: { node: string; ohms: number } };
export type BlockElement =
  | { id: string; type: 'integrator'; out: string; inputs: WeightedInput[]; initial?: number; farads?: number; reset?: Reset; exactParts?: boolean; level?: Level }
  | { id: string; type: 'summer'; out: string; inputs: WeightedInput[]; ohms?: number; exactParts?: boolean; level?: Level }
  | { id: string; type: 'coefficient'; out: string; input: string; gain: number; ohms?: number; level?: Level };
export type Level = 'ideal' | 'component';
export type Circuit<E = PrimitiveElement | BlockElement> = {
  elements: E[]; step?: number; startTime?: number; opamp?: Partial<OpAmpModel>;
  /** Picks the resistor to use for a wanted value. The nearest E96 value if left out. */
  nearestOhms?: (ohms: number) => number;
};

export const GENERIC_OPAMP: Readonly<OpAmpModel>;
export class Simulation {
  private constructor();
  readonly circuit: Circuit<PrimitiveElement>;
  readonly step: number;
  readonly time: number;
  readonly unknowns: number;
  reset(time?: number): void;
  run(options: { samples: number; stride?: number; probes?: string[] }): Float64Array;
  set(id: string, param: string, value: number): void;
  voltage(node: string): number;
  current(id: string): number;
  state(id: string): number;
  dispose(): void;
}
export type Engine = { simulate(circuit: Circuit, level?: Level): Simulation };
export function loadEngine(bytes: BufferSource): Promise<Engine>;
