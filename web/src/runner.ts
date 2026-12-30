// Runs a project on the live engine twice, as ideal equations and as components, and records the results.
import type { Engine, Level, PrimitiveElement, Simulation } from '../../engine/js/engine.mjs';
import { STEP, blockElements, blockNoise, nodeOf, toCircuit } from './circuit';
import { USUAL, withNoise } from './conditions';
import { NOISE_DENSITY } from './parts';
import type { Project } from './project';
import { LARGE, LONG_STEP, type Nets, type Part, type Terminal, blockNets, blockTerminals, blocksOf, carryNets, ends, hasSource, lightOf, netsOf, photocurrent, potOhms, schematicCircuit, wireCurrents } from './schematic';

/** Seconds of circuit time between recorded points. */
export const SAMPLE = 50e-6;
/** Longest stretch of circuit time kept for the scope. */
export const LONGEST_WINDOW = 2;
const STRIDE = Math.round(SAMPLE / STEP);
const LEVELS = ['ideal', 'component'] as const;

/** What a drawing of the inside of a block shows. */
export type BlockReadings = {
  readonly held: boolean;
  output(id: string, level: Level): number;
  input(id: string, port: number, level: Level): number;
  current(id: string, part: string): number;
};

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
  /** Letting go starts from the start values, even if the capacitors had no time to reach them. */
  hold(held: boolean) {
    if (held === this.#held) return;
    const voltages = held ? this.#voltages(this.#project) : null;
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

/** Starts an element from where it is in another simulation. */
export function resume(e: PrimitiveElement, was: Simulation) {
  if (e.type === 'capacitor' || e.type === 'motor' || e.type === 'integral') e.initial = was.state(e.id);
  if (e.type === 'motor') e.initialSpeed = was.state(e.id, 1);
  if (e.type === 'timer' || e.type === 'comparator' || (e.type === 'gate' && e.delay)) e.initial = was.state(e.id) > 0;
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

/** Runs a circuit drawn part by part. Blocks in it make two circuits, ideal and with components. Without any there is one, and both columns of a row hold the same values. */
export class SchematicRunner implements Run {
  rows: Row[] = [];
  error: string | null = null;
  #engine: Engine;
  #project: Project;
  #sims: Record<Level, Simulation> | null = null;
  /** The level that `voltage`, `current` and the rest read. */
  shown: Level = 'component';
  #held = false;
  #nets!: Nets;
  #columns = new Map<string, number>();
  #terminals: Record<Level, Terminal[]> = { ideal: [], component: [] };
  #flow: Record<Level, ReturnType<typeof wireCurrents>> = { ideal: () => new Map(), component: () => new Map() };
  #owed = 0;

  constructor(engine: Engine, project: Project) {
    this.#engine = engine;
    this.#project = project;
    this.#build(0);
  }
  get time() { return this.rows.at(-1)?.t ?? 0; }
  get project() { return this.#project; }
  get nets() { return this.#nets; }
  /** The simulation of the components, or null if the circuit cannot be solved. */
  get simulation() { return this.#sims?.component ?? null; }

  restart() {
    this.rows = [];
    this.#build(0);
  }

  /** True while every integrator is held at its start value. */
  get held() { return this.#held; }
  /** Letting go starts the blocks from their start values. The parts drawn around them carry on. */
  hold(held: boolean) {
    if (held === this.#held) return;
    this.#held = held;
    this.#build(this.time, true, !held);
  }

  /** Switches, logic inputs and potentiometers change while the circuit runs. Anything else carries on in a new simulation. */
  update(project: Project) {
    const quiet = this.#project.conditions === project.conditions && this.#project.partSet === project.partSet, before = this.#project.schematic!.parts, parts = project.schematic!.parts;
    this.#project = project;
    if (quiet && before === parts) return;
    const live = quiet && this.#sims && before.length === parts.length && parts.every((p, i) => p === before[i] || this.#operate(before[i], p));
    if (live) return;
    const old = this.#columns, { back } = carryNets(before, parts);
    this.#build(this.time, true);
    // Keep the recorded traces of nets that are still there.
    const names = [...this.#columns.keys()], from = names.map((n) => old.get(back.get(n) ?? ''));
    if (names.length === old.size && names.every((_, i) => from[i] === i)) return;
    this.rows = this.rows.map((r, k) => {
      if (k === this.rows.length - 1 && !this.error) return r;
      const move = (values: Float64Array) => Float64Array.from(from, (i) => (i === undefined ? NaN : values[i])), component = move(r.component);
      return { t: r.t, component, ideal: r.ideal === r.component ? component : move(r.ideal) };
    });
  }
  #operate(from: Part, to: Part): boolean {
    const rest = (p: Part) => JSON.stringify({ ...p, on: 0, closed: 0, position: 0, lit: 0 });
    if (from.id !== to.id || rest(from) !== rest(to)) return false;
    for (const sim of new Set(LEVELS.map((level) => this.#sims![level]))) {
      if (to.type === 'input') sim.set(to.id, 'value', to.on ? to.high : to.low);
      else if (to.type === 'switch') sim.set(to.id, 'closed', to.closed ? 1 : 0);
      else if (to.type === 'photodiode') sim.set(lightOf(to.id), 'value', photocurrent(to));
      else if (to.type === 'pot') potOhms(to).forEach((ohms, i) => sim.set(`${to.id}.${'ab'[i]}`, 'value', ohms));
    }
    return true;
  }

  advance(seconds: number) {
    const sims = this.#sims;
    if (!sims) return;
    this.#owed += seconds / SAMPLE;
    const samples = Math.floor(this.#owed), probes = [...this.#columns.keys()], width = probes.length + 1;
    this.#owed -= samples;
    if (!samples) return;
    try {
      const run = (sim: Simulation) => sim.run({ samples, stride: Math.round(SAMPLE / sim.circuit.step!), probes });
      const component = run(sims.component), ideal = sims.ideal === sims.component ? component : run(sims.ideal);
      for (let i = 0; i < samples; ++i) {
        const row = (values: Float64Array) => values.slice(i * width + 1, (i + 1) * width), real = row(component);
        this.rows.push({ t: component[i * width], component: real, ideal: ideal === component ? real : row(ideal) });
      }
    } catch (error) {
      this.#stop(error);
    }
    trim(this.rows);
  }

  #build(startTime: number, carryOn = false, freshBlocks = false) {
    const schematic = this.#project.schematic!, old = this.#sims, before = carryOn ? old : null, blocks = blocksOf(schematic);
    this.#nets = netsOf(schematic);
    // A net that no part uses, such as a label on its own, is not in the simulation.
    const live = new Set(schematic.parts.flatMap((p) => (['wire', 'label', 'ground', 'output'].includes(p.type) ? [] : ends(p).map((e) => this.#nets.at(e)))));
    this.#columns = new Map(this.#nets.names.filter((n) => live.has(n)).map((n, i) => [n, i]));
    this.error = null;
    this.#sims = null;
    const made: Simulation[] = [], fresh = new Set(freshBlocks ? blocks.map((b) => b.id) : []);
    try {
      if (!hasSource(schematic)) throw new Error('It has no supply or logic input.');
      const { circuit, terminals } = schematicCircuit(schematic, this.#nets), joins = blockNets(schematic, this.#nets), conditions = this.#project.conditions ?? USUAL;
      const levels = blocks.length ? LEVELS : (['component'] as const), inside = levels.map((level) => blockElements(blocks, joins, this.#project, level, this.#held));
      // Both run at one step, which the larger of them decides.
      const step = circuit.elements.length + inside.at(-1)!.length > LARGE ? Math.max(circuit.step!, LONG_STEP) : circuit.step!;
      levels.forEach((level, k) => {
        const drawn = circuit.elements.map((e) => ({ ...e })), elements = [...withNoise(drawn, level === 'ideal' ? USUAL : conditions, () => NOISE_DENSITY.MCP6002), ...(level === 'ideal' ? inside[k] : withNoise(inside[k], conditions, blockNoise(blocks)))];
        const was = before?.[level], known = new Set(was?.circuit.elements.map((e) => `${e.type} ${e.id}`));
        if (was)
          for (const e of elements) if (known.has(`${e.type} ${e.id}`) && !fresh.has(e.id.split('.')[0])) resume(e, was); // unless added since, or starting again
        made.push(this.#engine.simulate({ ...circuit, step, elements, startTime, seed: this.#project.partSet + 1 }));
      });
      const sims = { ideal: made[0], component: made.at(-1)! };
      this.#sims = sims;
      this.#terminals = { ideal: terminals, component: [...terminals, ...blockTerminals(schematic)] };
      this.#flow = { ideal: wireCurrents(schematic, this.#terminals.ideal), component: wireCurrents(schematic, this.#terminals.component) };
      const read = (sim: Simulation) => Float64Array.from(this.#columns.keys(), (n) => sim.voltage(n)), component = read(sims.component);
      const now = { t: startTime, component, ideal: sims.ideal === sims.component ? component : read(sims.ideal) };
      if (this.rows.length) this.rows[this.rows.length - 1] = now; else this.rows.push(now);
    } catch (error) {
      made.forEach((sim) => sim.dispose());
      this.#sims = null;
      this.#stop(error);
    }
    if (old) for (const sim of new Set(LEVELS.map((level) => old[level]))) sim.dispose();
  }
  #stop(error: unknown) {
    this.dispose();
    this.error = error instanceof Error ? error.message : String(error);
  }

  column(net: string) { return this.#columns.get(net) ?? -1; }
  /** Present voltage at a point of the drawing. */
  voltage(point: [number, number]): number { return this.level(this.#nets.at(point) ?? 'gnd'); }
  /** Present voltage of a net. */
  level(net: string): number { return this.rows.at(-1)?.[this.shown][this.column(net)] || 0; }
  /** Present current from the first end of a part to the second, or into its first terminal. With `inside`, that of a part of a block. */
  current(id: string, inside?: string): number { return (inside ? this.#sims?.component.current(`${id}.${inside}`) : this.#sims?.[this.shown].current(id)) ?? 0; }
  /** Present speed of a motor in rad/s. */
  speed(id: string): number { return this.#sims?.[this.shown].state(id, 1) ?? 0; }
  /** Present current along every wire. */
  wires(): Map<string, number> {
    const sim = this.#sims?.[this.shown];
    return sim ? this.#flow[this.shown](this.#terminals[this.shown].map((t) => sim.terminal(t.element, t.k))) : new Map();
  }
  #joins() { return blockNets(this.#project.schematic!, this.#nets); }
  /** Present voltage at the output of a block. */
  output(id: string, level: Level): number { return this.rows.at(-1)?.[level][this.column(this.#joins().out(id))] || 0; }
  /** Present voltage at an input of a block. */
  input(id: string, port: number, level: Level): number { return this.rows.at(-1)?.[level][this.column(this.#joins().input(id, port))] || 0; }

  dispose() {
    const sims = this.#sims;
    if (sims) for (const sim of new Set(LEVELS.map((level) => sims[level]))) sim.dispose();
    this.#sims = null;
  }
}
