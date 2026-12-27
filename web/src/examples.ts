// How the circuits that need longer than usual start out.
import { NEURAL, RHYTHM } from './neurons';
import type { Project } from './project';
import { REFLEXES } from './reflexes';

/** Speed in seconds of circuit time per second of viewing, and the seconds that the scope shows. */
export const VIEWS = new Map<Project, { speed: number; window: number }>([
  ...Object.values(REFLEXES).filter((p) => p.name.includes('shield')).map((p) => [p, { speed: 100e-3, window: 1 }] as const),
  ...Object.values(NEURAL).map((p) => [p, p.name === RHYTHM ? { speed: 500e-3, window: 2 } : { speed: 100e-3, window: 0.2 }] as const),
]);
