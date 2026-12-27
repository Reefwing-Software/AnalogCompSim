// Runs a project on the live engine twice, as ideal equations and as components, and records the results.
import type { Engine, Level, Simulation } from '../../engine/js/engine.mjs';
import { STEP, nodeOf, toCircuit } from './circuit';
import type { Project } from './project';

/** Seconds of circuit time between recorded points. */
export const SAMPLE = 50e-6;
/** Longest stretch of circuit time kept for the scope. */
export const LONGEST_WINDOW = 0.2;
const STRIDE = Math.round(SAMPLE / STEP);
const LEVELS = ['ideal', 'component'] as const;

export type Row = { t: number } & Record<Level, Float64Array>;

export class Runner {
  rows: Row[] = [];
  /** Why the diagram cannot be solved, or null. */
  error: string | null = null;
  #engine: Engine;
  #project: Project;
  #sims: Record<Level, Simulation> | null = null;
  #columns = new Map<string, number>();
  #drivers = new Map<string, string>();
  #owed = 0;
  #held = false;

  constructor(engine: Engine, project: Project) {
    this.#engine = engine;
    this.#project = project;
    this.#build(project, 0);
  }

  get time() { return this.rows.at(-1)?.t ?? 0; }
  get project() { return this.#project; }

  restart() {
    this.rows = [];
    this.#build(this.#project, 0);
  }

  /** True while every integrator is held at its start value, as the reset button does on a board. */
  get held() { return this.#held; }
  hold(held: boolean) {
    if (held === this.#held) return;
    const voltages = this.#voltages(this.#project);
    this.#held = held;
    this.#build(this.#project, this.time, voltages);
  }

  /** Changes the project during a run. Time and every integrator's voltage carry on from where they are. */
  update(project: Project) {
    const before = this.#project;
    this.#project = project;
    if (before.blocks === project.blocks && before.wires === project.wires && before.partSet === project.partSet) return;
    const old = this.#columns;
    const voltages = this.#voltages(before);
    this.#build(project, this.time, voltages);
    // Keep the recorded traces of blocks that are still there.
    const from = [...this.#columns.keys()].map((id) => old.get(id));
    const move = (values: Float64Array) => Float64Array.from(from, (k) => (k === undefined ? NaN : values[k]));
    this.rows = this.rows.map((r) => (r.t === this.time && !this.error ? this.rows.at(-1)! : { t: r.t, ideal: move(r.ideal), component: move(r.component) }));
  }

  advance(seconds: number) {
    if (!this.#sims) return;
    this.#owed += seconds / SAMPLE;
    const samples = Math.floor(this.#owed);
    this.#owed -= samples;
    if (samples) this.#record(samples);
  }

  /** Runs a whole number of samples from the present time. */
  #record(samples: number) {
    const probes = [...this.#columns.keys()].map(nodeOf), width = probes.length + 1;
    try {
      const [ideal, component] = LEVELS.map((level) => this.#sims![level].run({ samples, stride: STRIDE, probes }));
      for (let i = 0; i < samples; ++i) {
        const a = i * width;
        this.rows.push({ t: ideal[a], ideal: ideal.slice(a + 1, a + width), component: component.slice(a + 1, a + width) });
      }
    } catch (error) {
      this.#stop(error);
    }
    const extra = this.rows.length - Math.round(LONGEST_WINDOW / SAMPLE) - 1;
    if (extra > 0) this.rows.splice(0, extra);
  }

  /** What every integrator holds now. An ideal integrator that is held is at its start value. */
  #voltages(project: Project): Record<Level, Map<string, number>> | null {
    const sims = this.#sims, integrators = project.blocks.filter((b) => b.type === 'integrator');
    return sims && {
      ideal: new Map(integrators.map((b) => [b.id, this.#held ? b.initial : sims.ideal.state(b.id)])),
      component: new Map(integrators.map((b) => [b.id, sims.component.state(`${b.id}.C1`)])),
    };
  }

  #build(project: Project, startTime: number, voltages: Record<Level, Map<string, number>> | null = null) {
    this.dispose();
    this.error = null;
    this.#columns = new Map(project.blocks.map((b, i) => [b.id, i]));
    this.#drivers = new Map(project.wires.map((w) => [`${w.to}:${w.port}`, w.from]));
    if (!project.blocks.length) return;
    const made: Simulation[] = [];
    try {
      for (const level of LEVELS) {
        const circuit = toCircuit(project, level, this.#held);
        for (const e of circuit.elements)
          if (e.type === 'capacitor' || e.type === 'integral') e.initial = voltages?.[level].get(e.id.split('.')[0]) ?? e.initial;
        made.push(this.#engine.simulate({ ...circuit, startTime }));
      }
      this.#sims = { ideal: made[0], component: made[1] };
      const read = (sim: Simulation) => Float64Array.from(this.#columns.keys(), (id) => sim.voltage(nodeOf(id)));
      const row = { t: startTime, ideal: read(made[0]), component: read(made[1]) };
      if (this.rows.length) this.rows[this.rows.length - 1] = row; else this.rows.push(row);
    } catch (error) {
      made.forEach((sim) => sim.dispose());
      this.#stop(error);
    }
  }

  #stop(error: unknown) {
    this.dispose();
    this.error = error instanceof Error ? error.message : String(error);
  }

  /** Column of a block in every row, or -1. */
  column(id: string) { return this.#columns.get(id) ?? -1; }
  /** Present output voltage of a block. */
  output(id: string, level: Level): number { return this.rows.at(-1)?.[level][this.column(id)] || 0; }
  /** Present voltage at a block's input; 0 when it has no wire. */
  input(id: string, port: number, level: Level): number {
    const from = this.#drivers.get(`${id}:${port}`);
    return from === undefined ? 0 : this.output(from, level);
  }
  /** Present current in amperes through a part of the component circuit, such as part('x', 'R1'). */
  current(id: string, part: string): number { return this.#sims?.component.current(`${id}.${part}`) ?? 0; }

  dispose() {
    if (this.#sims) for (const level of LEVELS) this.#sims[level].dispose();
    this.#sims = null;
  }
}
