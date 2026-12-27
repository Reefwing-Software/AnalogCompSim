// Blocks: integrators, summers and the rest, whether they stand in a block diagram or in a circuit drawn part by part.

export type BlockType = 'integrator' | 'summer' | 'inverter' | 'coefficient' | 'multiplier' | 'source';
type Placed = { id: string; name: string; x: number; y: number; flip: boolean };
export type Integrator = Placed & { type: 'integrator'; gain: number; farads: number; initial: number };
export type Summer = Placed & { type: 'summer'; gains: [number, number] };
export type Inverter = Placed & { type: 'inverter' };
export type Coefficient = Placed & { type: 'coefficient'; value: number };
export type Multiplier = Placed & { type: 'multiplier' };
export type SourceShape = 'square' | 'sine' | 'constant';
export type Source = Placed & { type: 'source'; shape: SourceShape; volts: number; hertz: number };
export type Block = Integrator | Summer | Inverter | Coefficient | Multiplier | Source;
/** The settings of a block, without its place. */
export type BlockValues = Block extends infer B ? B extends Block ? Omit<B, keyof Omit<Placed, 'name'>> : never : never;

export const CAPACITORS = [10e-9, 100e-9, 1e-6];
/** Allowed range of each number, used by the inspector and when opening a file. */
export const LIMITS = {
  gain: [10, 20000],
  initial: [-10, 10],
  sumGain: [0.1, 10],
  value: [0, 1],
  volts: [-10, 10],
  hertz: [1, 1000],
  ohms: [1, 1e8],
  farads: [1e-12, 1],
} as const satisfies Record<string, readonly [number, number]>;

export const BLOCKS: Record<BlockType, { label: string; inputs: number; does: string }> = {
  integrator: { label: 'Integrator', inputs: 1, does: 'Accumulates its input over time and inverts the sign.' },
  summer: { label: 'Summer', inputs: 2, does: 'Adds its two inputs and inverts the sign.' },
  coefficient: { label: 'Coefficient', inputs: 1, does: 'Scales its input by a value from 0 to 1.' },
  multiplier: { label: 'Multiplier', inputs: 2, does: 'Multiplies its two inputs and divides by 10 V. It does not invert the sign.' },
  inverter: { label: 'Inverter', inputs: 1, does: 'Changes the sign of its input.' },
  source: { label: 'Source', inputs: 0, does: 'Supplies a test signal.' },
};
export const BLOCK_TYPES = Object.keys(BLOCKS) as BlockType[];

export function newBlock(type: BlockType, id: string, name: string, x: number, y: number): Block {
  const placed = { id, name, x, y, flip: false };
  switch (type) {
    case 'integrator': return { ...placed, type, gain: 1000, farads: 100e-9, initial: 0 };
    case 'summer': return { ...placed, type, gains: [1, 1] };
    case 'inverter': case 'multiplier': return { ...placed, type };
    case 'coefficient': return { ...placed, type, value: 0.5 };
    case 'source': return { ...placed, type, shape: 'square', volts: 5, hertz: 50 };
  }
}
