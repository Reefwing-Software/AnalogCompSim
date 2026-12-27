// Runs a project on the live engine twice, as ideal equations and as components, and records the results.
import type { Engine, Level, Simulation } from '../../engine/js/engine.mjs';
import { STEP, nodeOf, toCircuit } from './circuit';
import { USUAL, withNoise } from './conditions';
import { NOISE_DENSITY } from './parts';
import type { Project } from './project';
import { type Nets, type Part, type Terminal, carryNets, ends, hasSource, netsOf, potOhms, schematicCircuit, wireCurrents } from './schematic';

/** Seconds of circuit time between recorded points. */
export const SAMPLE = 50e-6;
/** Longest stretch of circuit time kept for the scope. */
export const LONGEST_WINDOW = 2;
const STRIDE = Math.round(SAMPLE / STEP);
const LEVELS = ['ideal', 'component'] as const;

export type Row = { t: number } & Record<Level, Float64Array>;
/** What the scope and the editor need from either kind of run. */
export interface Run {
  rows: Row[];
  error: string | null;
  readonly time: number;
  readonly project: Project;
  restart(): void;
  update(project: Project): void;
  advance(seconds: number): void;
  column(id: string): number;
  dispose(): void;
}
export const makeRun = (engine: Engine, project: Project): Runner | SchematicRunner => (project.schematic ? new SchematicRunner(engine, project) : new Runner(engine, project));

/** Drops points that are too old for the scope to show. */
function trim(rows: Row[]) {
  const extra = rows.length - Math.round(LONGEST_WINDOW / SAMPLE) - 1;
  if (extra > 0) rows.splice(0, extra);
}

export class Runner implements Run {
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
    if (before.blocks === project.blocks && before.wires === project.wires && before.partSet === project.partSet && before.conditions === project.conditions) return;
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
    trim(this.rows);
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

/** What a drawing of a circuit shows of its run. */
export type Readings = Pick<SchematicRunner, 'project' | 'voltage' | 'current' | 'speed' | 'wires'>;
/** The readings of a circuit, for a drawing of it with an edit that is not finished. */
export function previewOf(run: SchematicRunner, parts: Part[]): Readings {
  const nets = netsOf({ parts }), { back } = carryNets(run.project.schematic!.parts, parts);
  return {
    project: { ...run.project, schematic: { ...run.project.schematic, parts } }, voltage: (at) => run.level(back.get(nets.at(at) ?? '') ?? 'gnd'),
    current: (id) => run.current(id), speed: (id) => run.speed(id), wires: () => run.wires(),
  };
}

/** Runs a circuit drawn part by part. It has one level, so both columns of a row hold the same values. */
export class SchematicRunner implements Run {
  rows: Row[] = [];
  error: string | null = null;
  #engine: Engine;
  #project: Project;
  #sim: Simulation | null = null;
  #nets!: Nets;
  #columns = new Map<string, number>();
  #terminals: Terminal[] = [];
  #flow: ReturnType<typeof wireCurrents> = () => new Map();
  #owed = 0;

  constructor(engine: Engine, project: Project) {
    this.#engine = engine;
    this.#project = project;
    this.#build(0);
  }
  get time() { return this.rows.at(-1)?.t ?? 0; }
  get project() { return this.#project; }
  get nets() { return this.#nets; }

  restart() {
    this.rows = [];
    this.#build(0);
  }

  /** Switches, logic inputs and potentiometers change while the circuit runs. Anything else carries on in a new simulation. */
  update(project: Project) {
    const quiet = this.#project.conditions === project.conditions, before = this.#project.schematic!.parts, parts = project.schematic!.parts;
    this.#project = project;
    if (quiet && before === parts) return;
    const live = quiet && this.#sim && before.length === parts.length && parts.every((p, i) => p === before[i] || this.#operate(before[i], p));
    if (live) return;
    const old = this.#columns, { back } = carryNets(before, parts);
    this.#build(this.time, true);
    // Keep the recorded traces of nets that are still there.
    const names = [...this.#columns.keys()], from = names.map((n) => old.get(back.get(n) ?? ''));
    if (names.length === old.size && names.every((_, i) => from[i] === i)) return;
    this.rows = this.rows.map((r, k) => {
      if (k === this.rows.length - 1 && !this.error) return r;
      const row = Float64Array.from(from, (i) => (i === undefined ? NaN : r.component[i]));
      return { t: r.t, ideal: row, component: row };
    });
  }
  #operate(from: Part, to: Part): boolean {
    const sim = this.#sim!, rest = (p: Part) => JSON.stringify({ ...p, on: 0, closed: 0, position: 0 });
    if (from.id !== to.id || rest(from) !== rest(to)) return false;
    if (to.type === 'input') sim.set(to.id, 'value', to.on ? to.high : to.low);
    else if (to.type === 'switch') sim.set(to.id, 'closed', to.closed ? 1 : 0);
    else if (to.type === 'pot') potOhms(to).forEach((ohms, i) => sim.set(`${to.id}.${'ab'[i]}`, 'value', ohms));
    return true;
  }

  advance(seconds: number) {
    if (!this.#sim) return;
    this.#owed += seconds / SAMPLE;
    const samples = Math.floor(this.#owed), probes = [...this.#columns.keys()], width = probes.length + 1;
    this.#owed -= samples;
    if (!samples) return;
    try {
      const values = this.#sim.run({ samples, stride: Math.round(SAMPLE / this.#sim.circuit.step!), probes });
      for (let i = 0; i < samples; ++i) {
        const row = values.slice(i * width + 1, (i + 1) * width);
        this.rows.push({ t: values[i * width], ideal: row, component: row });
      }
    } catch (error) {
      this.#stop(error);
    }
    trim(this.rows);
  }

  #build(startTime: number, carryOn = false) {
    const schematic = this.#project.schematic!, old = carryOn ? this.#sim : null;
    this.#nets = netsOf(schematic);
    // A net that no part uses, such as a label on its own, is not in the simulation.
    const live = new Set(schematic.parts.flatMap((p) => (['wire', 'label', 'ground', 'output'].includes(p.type) ? [] : ends(p).map((e) => this.#nets.at(e)))));
    this.#columns = new Map(this.#nets.names.filter((n) => live.has(n)).map((n, i) => [n, i]));
    this.error = null;
    this.#sim = null;
    try {
      if (!hasSource(schematic)) throw new Error('It has no supply or logic input.');
      const { circuit, terminals } = schematicCircuit(schematic, this.#nets);
      circuit.elements = withNoise(circuit.elements, this.#project.conditions ?? USUAL, () => NOISE_DENSITY.MCP6002);
      const known = new Set(old?.circuit.elements.map((e) => `${e.type} ${e.id}`));
      if (old)
        for (const e of circuit.elements) {
          if (!known.has(`${e.type} ${e.id}`)) continue; // added since
          if (e.type === 'capacitor' || e.type === 'motor') e.initial = old.state(e.id);
          if (e.type === 'motor') e.initialSpeed = old.state(e.id, 1);
          if (e.type === 'timer') e.initial = old.state(e.id) > 0;
        }
      this.#sim = this.#engine.simulate({ ...circuit, startTime });
      this.#terminals = terminals;
      this.#flow = wireCurrents(schematic, terminals);
      const row = Float64Array.from(this.#columns.keys(), (n) => this.#sim!.voltage(n)), now = { t: startTime, ideal: row, component: row };
      if (this.rows.length) this.rows[this.rows.length - 1] = now; else this.rows.push(now);
    } catch (error) {
      this.#stop(error);
    }
    old?.dispose();
  }
  #stop(error: unknown) {
    this.dispose();
    this.error = error instanceof Error ? error.message : String(error);
  }

  column(net: string) { return this.#columns.get(net) ?? -1; }
  /** Present voltage at a point of the drawing. */
  voltage(point: [number, number]): number { return this.level(this.#nets.at(point) ?? 'gnd'); }
  /** Present voltage of a net. */
  level(net: string): number { return this.rows.at(-1)?.component[this.column(net)] || 0; }
  /** Present current from the first end of a part to the second, or into its first terminal. */
  current(id: string): number { return this.#sim?.current(id) ?? 0; }
  /** Present speed of a motor in rad/s. */
  speed(id: string): number { return this.#sim?.state(id, 1) ?? 0; }
  /** Present current along every wire. */
  wires(): Map<string, number> {
    const sim = this.#sim;
    return sim ? this.#flow(this.#terminals.map((t) => sim.terminal(t.element, t.k))) : new Map();
  }
  dispose() { this.#sim?.dispose(); this.#sim = null; }
}
