// How the circuits that need longer than usual start out.
import { CROSSBARS } from './crossbar';
import { MIXED } from './lamps';
import { NEURAL, RHYTHM } from './neurons';
import { EXAMPLES, type Project } from './project';
import { REFLEXES } from './reflexes';
import type { Compare } from './scope';

/** Every circuit that comes with the app, by the name that the gallery shows. */
export const SUPPLIED: Record<string, Project> = { ...EXAMPLES, ...MIXED, ...REFLEXES, ...NEURAL, ...CROSSBARS };

type View = { speed: number; window: number; xy?: boolean; compare?: Compare };
/** Speed in seconds of circuit time per second of viewing, and the seconds that the scope shows. */
export const VIEWS = new Map<Project, View>([
  [EXAMPLES['FitzHugh-Nagumo neuron'], { speed: 100e-3, window: 0.2 }],
  [EXAMPLES['Integrator drift'], { speed: 100e-3, window: 1, compare: 'error' }],
  [EXAMPLES['Lorenz attractor'], { speed: 20e-3, window: 0.1, xy: true }],
  ...Object.values(REFLEXES).filter((p) => p.name.includes('shield')).map((p) => [p, { speed: 100e-3, window: 1 }] as const),
  ...Object.values(MIXED).map((p) => [p, { speed: 100e-3, window: 0.2 }] as const),
  ...Object.values(CROSSBARS).map((p) => [p, { speed: 100e-3, window: 0.2 }] as const),
  ...Object.values(NEURAL).map((p) => [p, p.name === RHYTHM ? { speed: 500e-3, window: 2 } : { speed: 100e-3, window: 0.2 }] as const),
]);
