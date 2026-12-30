// How the circuits that need longer than usual start out.
import { BURSTER_NAME, CELLS, EDGES_NAME, MOTION_NAME } from './cells';
import { BOUNCING, CLASSICS, FALLING, GROUNDWATER, SUSPENSION, THREE_DIALS } from './classics';
import { CROSSBARS } from './crossbar';
import { MIXED } from './lamps';
import { LEARNER_NAME, MEMORY_NAME, NETWORKS, XOR_NAME } from './networks';
import { NEURAL, RHYTHM } from './neurons';
import { EXAMPLES, type Project } from './project';
import { REFLEXES } from './reflexes';
import { REV2 } from './rev2';
import type { Compare } from './scope';

/** Every circuit that comes with the app, by the name that the gallery shows. */
export const SUPPLIED: Record<string, Project> = { ...EXAMPLES, ...MIXED, ...REFLEXES, ...REV2, ...NEURAL, ...NETWORKS, ...CELLS, ...CROSSBARS, ...CLASSICS };

type View = { speed: number; window: number; xy?: boolean; compare?: Compare };
/** Speed in seconds of circuit time per second of viewing, and the seconds that the scope shows. */
export const VIEWS = new Map<Project, View>([
  [EXAMPLES['FitzHugh-Nagumo neuron'], { speed: 100e-3, window: 0.2 }],
  [EXAMPLES['Integrator drift'], { speed: 100e-3, window: 1, compare: 'error' }],
  [EXAMPLES['Lorenz attractor'], { speed: 20e-3, window: 0.1, xy: true }],
  [CLASSICS[FALLING], { speed: 5e-3, window: 0.04 }],
  [CLASSICS[BOUNCING], { speed: 100e-3, window: 0.5 }],
  [CLASSICS[SUSPENSION], { speed: 20e-3, window: 0.2, compare: 'component' }],
  [CLASSICS[GROUNDWATER], { speed: 100e-3, window: 0.5 }],
  [CLASSICS[THREE_DIALS], { speed: 100e-3, window: 0.2 }],
  [CELLS[BURSTER_NAME], { speed: 100e-3, window: 0.5 }],
  [CELLS[EDGES_NAME], { speed: 100e-3, window: 0.2 }],
  [CELLS[MOTION_NAME], { speed: 20e-3, window: 0.2 }],
  [NETWORKS[XOR_NAME], { speed: 100e-3, window: 0.2 }],
  [NETWORKS[MEMORY_NAME], { speed: 100e-3, window: 0.5 }],
  [NETWORKS[LEARNER_NAME], { speed: 20e-3, window: 0.2 }],
  ...Object.values({ ...REFLEXES, ...REV2 }).filter((p) => p.name.includes('shield')).map((p) => [p, { speed: 100e-3, window: 1 }] as const),
  ...Object.values(MIXED).map((p) => [p, { speed: 100e-3, window: 0.2 }] as const),
  ...Object.values(CROSSBARS).map((p) => [p, { speed: 100e-3, window: 0.2 }] as const),
  ...Object.values(NEURAL).map((p) => [p, p.name === RHYTHM ? { speed: 500e-3, window: 2 } : { speed: 100e-3, window: 0.2 }] as const),
]);
