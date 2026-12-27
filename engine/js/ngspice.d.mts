import type { Simulation } from './engine.mjs';

export function toNgspice(sim: Simulation, options: { stop: number; step: number; options?: string }): { netlist: string; names: Map<string, string> };
