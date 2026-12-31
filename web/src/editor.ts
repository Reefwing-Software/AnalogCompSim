// The editor's state and every action on it. React components read `state`; canvases read `run` on each frame.
import { useSyncExternalStore } from 'react';
import type { Engine } from '../../engine/js/engine.mjs';
import { HERE, baseName, desktop } from './desktop';
import { Flow, type Selection } from './draw';
import { advanceSchematic } from './drawSchematic';
import { looksLikeFalstad, openFalstad } from './falstad';
import { saveFileAs } from './figure';
import { type Box, diagramBox } from './geometry';
import { BLOCKS, type Block, type BlockType, MAX_PROBES, type Project, emptyCircuit, emptyProject, fileName, isEmpty, newBlock, parseProject, serialise } from './project';
import { type Conditions, USUAL } from './conditions';
import { asCircuit } from './convert';
import { SUPPLIED, VIEWS } from './examples';
import { type Runner, SAMPLE, SchematicRunner, makeRun } from './runner';
import { type Clip, clipOf, everyId, idsOf, moved, pasted, readClip, selectionOf, without } from './selection';
import { type Part, blocksOf, carryNets, hasBlocks, netsOf, probeNet } from './schematic';
import type { Compare } from './scope';
import { type Recent, addRecent, clearRecent, currentFile, currentId, dropRecent, forget, keep, keptCircuits, openKept, preference, recentCircuits, setPreference, setCurrentId, setCurrentFile } from './store';
import { type At, type Choice, addPart, drawWire, movePart, reshape, swapped, turned } from './wiring';

export const WINDOWS = [0.02, 0.04, 0.1, 0.2, 0.5, 1, 2];
/** Seconds of circuit time per second of viewing. */
export const SPEEDS = [0.5e-3, 2e-3, 5e-3, 20e-3, 100e-3, 500e-3];
/** One file holds one circuit, as JSON. */
export const EXTENSION = '.acsim';
const HISTORY = 100, KEY = 'analogcompsim.project';

export type State = {
  project: Project;
  selection: Selection;
  /** The block whose components are shown, or null for the diagram. */
  open: string | null;
  playing: boolean;
  /** Whether every integrator is held at its start value. */
  held: boolean;
  compare: Compare;
  xy: boolean;
  window: number;
  speed: number;
  undo: Project[];
  redo: Project[];
  /** Whether a drag anywhere in a circuit draws a wire. */
  wiring: boolean;
  /** Whether a drag anywhere moves the view. */
  hand: boolean;
  /** Whether Space is held down, which does the same. */
  space: boolean;
  /** What scrolling does, with a wheel or a trackpad. */
  wheel: 'zoom' | 'move';
  /** The kept circuit that Save replaces, or null for one that was never saved. */
  doc: string | null;
  /** In the desktop app, the file that Save replaces. */
  file: string | null;
  /** The project as it was last saved. */
  saved: Project | null;
  /** The circuits opened last, newest first. */
  recent: Recent[];
  /** Why the diagram cannot run. */
  problem: string | null;
  /** Something to tell the user, such as a file that could not be opened. */
  notice: string | null;
  /** What Save just did, shown for a few seconds. The number tells one save from the next. */
  done: { text: string; id: number } | null;
  /** Changes when the view should be fitted to the diagram. */
  fit: number;
};

type Home = Pick<State, 'doc' | 'file' | 'saved'>;

export class Editor {
  state: State;
  readonly engine: Engine;
  run: Runner | SchematicRunner;
  flow = new Flow();
  /** Middle of what the canvas shows, where new parts go. */
  centre: () => At = () => [0, 0];
  /** Where a paste goes: the pointer if it is over the diagram, or else the middle of it. */
  target: () => At = () => [0, 0];
  /** Whether all of a box can be seen. */
  sees: (box: Box) => boolean = () => true;
  /** Whether the view was dragged since Space went down, so that letting go of it does not run or pause. */
  spaceUsed = false;
  /** What was copied last here. */
  clip: string | null = null;
  #listeners = new Set<() => void>();
  #lastKey: string | null = null;
  #lastTime = 0;
  #quiet: ReturnType<typeof setTimeout> | undefined;
  /** Where Save went before and after each circuit was opened, so that undoing the opening cannot save one circuit over another. */
  #opened: { from: Project; to: Project; before: Home; after: Home }[] = [];

  constructor(engine: Engine, project: Project, playing: boolean) {
    this.engine = engine;
    this.run = makeRun(engine, project);
    this.state = {
      project, selection: null, open: null, playing, held: false, compare: 'both', xy: false, window: 0.04, speed: 2e-3,
      undo: [], redo: [], wiring: false, hand: false, space: false, wheel: preference<{ wheel: State['wheel'] }>('mouse', { wheel: 'zoom' }).wheel === 'move' ? 'move' : 'zoom', doc: null, file: null, saved: null, recent: recentCircuits(), problem: this.run.error, notice: null, done: null, fit: 0,
    };
    const kept = keptCircuits().find((k) => k.id === currentId());
    if (kept) {
      // Reading a file puts its values in a fixed order, so both sides are compared after reading.
      let same = false;
      try { same = serialise(openKept(kept)) === serialise(project); } catch { /* it cannot be read, so it is not the same */ }
      this.state = { ...this.state, doc: kept.id, saved: same ? project : null };
    }
    this.run.advance(0.015); // so there is something to see before the first frame
  }

  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
  set(changes: Partial<State>) {
    this.state = { ...this.state, ...changes };
    this.#listeners.forEach((f) => f());
  }

  // ---- changing the project
  /**
   * Replaces the project and adds an undo step.
   * Changes in quick succession that share a key, such as those from a slider, make one undo step.
   */
  change(project: Project, extra: Partial<State> = {}, key: string | null = null) {
    const now = performance.now(), joined = key !== null && key === this.#lastKey && now - this.#lastTime < 1000;
    this.#lastKey = key;
    this.#lastTime = now;
    const undo = joined ? this.state.undo : [...this.state.undo, this.state.project].slice(-HISTORY);
    this.#show(project, { ...extra, undo, redo: [] });
  }
  #show(project: Project, extra: Partial<State>) {
    if (!project.schematic === this.run instanceof SchematicRunner) {
      // From blocks to a schematic, or back.
      this.run.dispose();
      this.run = makeRun(this.engine, project);
      this.flow = new Flow();
      extra = { ...extra, held: false, wiring: false, fit: this.state.fit + 1 };
    } else this.run.update(project);
    const next = { ...this.state, ...extra }, has = (id: string) => (project.schematic?.parts ?? project.blocks).some((b) => b.id === id);
    const s = next.selection;
    this.set({
      ...extra, project, problem: this.run.error,
      selection: s && 'wire' in s ? (project.wires.some((w) => w.to === s.wire.to && w.port === s.wire.port) ? s : null) : selectionOf(idsOf(s).filter(has)),
      open: next.open && has(next.open) ? next.open : null,
    });
    try { localStorage.setItem(KEY, serialise(project)); } catch { /* storage can be switched off or full */ }
  }
  undo = () => this.#step('undo', 'redo');
  redo = () => this.#step('redo', 'undo');
  #step(from: 'undo' | 'redo', to: 'undo' | 'redo') {
    const project = this.state[from].at(-1);
    if (!project) return;
    this.#lastKey = null;
    const now = this.state.project, back = from === 'undo', opened = this.#opened.findLast((o) => (back ? o.to === now && o.from === project : o.from === now && o.to === project));
    if (opened) {
      const { doc, file, saved } = this.state;
      opened[back ? 'after' : 'before'] = { doc, file, saved };
    }
    const home = opened?.[back ? 'before' : 'after'];
    this.#show(project, { [from]: this.state[from].slice(0, -1), [to]: [...this.state[to], now], ...home });
    if (home) setHome(home);
  }

  /** A block of the diagram or of the circuit. */
  block(id: string | null): Block | undefined { const { blocks, schematic } = this.state.project; return id === null ? undefined : [...blocks, ...blocksOf(schematic)].find((b) => b.id === id); }
  /** The selected block of a diagram. Those of a circuit are parts. */
  get selected(): Block | undefined { const s = this.state.selection; return s && 'block' in s ? this.state.project.blocks.find((b) => b.id === s.block) : undefined; }

  edit(id: string, values: Partial<Block>, key = `${id}.${Object.keys(values)}`) {
    const { project } = this.state, part = this.part(id);
    if (part?.type === 'block') return this.editPart(id, { block: { ...part.block, ...values } }, key);
    this.change({ ...project, blocks: project.blocks.map((b) => (b.id === id ? { ...b, ...values } as Block : b)) }, {}, key);
  }
  add(type: BlockType) {
    const { project } = this.state;
    if (project.schematic) return this.addPart(type);
    let n = 1;
    while (project.blocks.some((b) => b.id === `${type}${n}`)) ++n;
    const box = diagramBox(project), empty = !project.blocks.length;
    const x = empty ? 0 : (box[0] + box[2]) / 2;
    let y = empty ? 0 : box[3] + 50;
    while (project.blocks.some((b) => Math.hypot(b.x - x, b.y - y) < 90)) y += 100;
    const grid = (v: number) => Math.round(v / 10) * 10, id = `${type}${n}`;
    const block = newBlock(type, id, `${BLOCKS[type].label} ${n}`, grid(x), grid(y));
    this.change({ ...project, blocks: [...project.blocks, block] }, { selection: { block: id }, open: null, fit: this.state.fit + 1 });
  }
  remove() {
    const { project, selection: s, open } = this.state;
    if (!s || open) return;
    if ('wire' in s) return this.change({ ...project, wires: project.wires.filter((w) => w.to !== s.wire.to || w.port !== s.wire.port) });
    this.#put(without(project, idsOf(s)));
  }
  /** Shows an edited project. The nets of a circuit that is still one can have new names. */
  #put(project: Project, extra: Partial<State> = {}, key: string | null = null) {
    if (project.schematic && this.state.project.schematic) this.setParts(project.schematic.parts, extra, key); else this.change(project, extra, key);
  }

  // ---- several at once
  /** The blocks and parts that are selected, wires of a circuit among them. */
  get chosen(): string[] { return idsOf(this.state.selection); }
  selectAll() { if (!this.state.open) this.set({ selection: selectionOf(everyId(this.state.project)) }); }
  move(ids: string[], dx: number, dy: number, key: string | null = null) { if (dx || dy) this.#put(moved(this.state.project, ids, dx, dy), {}, key); }
  /** Returns the text for the clipboard, or null if nothing that can be copied is selected. */
  copy(): string | null {
    const { open, project } = this.state, ids = this.chosen;
    if (open || !ids.length) return null;
    this.clip = clipOf(project, ids);
    this.set({ notice: null }); // which also lets the menus know that there is something to paste
    return this.clip;
  }
  cut(): string | null { const text = this.copy(); if (text) this.remove(); return text; }
  /** Adds what was copied and selects it. */
  paste(text: string | null = this.clip) {
    if (!text || this.state.open) return;
    let clip: Clip;
    try { clip = readClip(text); } catch { return this.set({ notice: 'The clipboard holds no blocks or parts.' }); }
    if (isEmpty(clip.clip)) return;
    const { project, ids, box } = pasted(this.state.project, clip, this.target());
    this.#put(project, { selection: selectionOf(ids), wiring: false, notice: null, ...(this.sees(box) ? {} : { fit: this.state.fit + 1 }) });
  }
  connect(from: string, to: string, port: number) {
    const { project } = this.state, wire = { from, to, port };
    if (project.wires.some((w) => w.from === from && w.to === to && w.port === port)) return;
    this.change({ ...project, wires: [...project.wires.filter((w) => w.to !== to || w.port !== port), wire] }, { selection: { wire } });
  }
  toggleProbe(id: string) {
    const { project } = this.state, { probes } = project;
    this.change({ ...project, probes: probes.includes(id) ? probes.filter((p) => p !== id) : [...probes, id].slice(-MAX_PROBES) });
  }
  nextPartSet() { const { project } = this.state; this.change({ ...project, partSet: project.partSet + 1 }); }
  /** The temperature and noise. */
  setConditions(values: Partial<Conditions>) {
    const { project } = this.state, conditions = { ...USUAL, ...project.conditions, ...values };
    const usual = conditions.celsius === USUAL.celsius && conditions.noise === USUAL.noise;
    this.change({ ...project, conditions: usual ? undefined : conditions }, {}, `conditions.${Object.keys(values)}`);
  }
  exactParts() { this.change({ ...this.state.project, partSet: 0 }); }

  // ---- schematics
  part(id: string | undefined): Part | undefined { return this.state.project.schematic?.parts.find((p) => p.id === id); }
  get selectedPart(): Part | undefined { const s = this.state.selection; return s && 'block' in s ? this.part(s.block) : undefined; }
  #withPart(id: string, values: object): Project {
    const { project } = this.state;
    return { ...project, schematic: { ...project.schematic, parts: project.schematic!.parts.map((p) => (p.id === id ? { ...p, ...values } as Part : p)) } };
  }
  editPart(id: string, values: object, key = `${id}.${Object.keys(values)}`) { this.setParts(this.#withPart(id, values).schematic!.parts, {}, key); }
  /** Changes the parts of a circuit. The scope stays on the same nets, whose names can change with the wiring. */
  setParts(parts: Part[], extra: Partial<State> = {}, key: string | null = null) {
    const { project } = this.state, before = project.schematic?.parts;
    if (!before || parts === before) return;
    const { forward } = carryNets(before, parts), kept = project.probes.flatMap((n) => forward.get(n) ?? []).filter((n) => n !== 'gnd');
    const held = this.#pressed?.id; // an edit lets go of a button
    this.#pressed = null;
    if (held) parts = parts.map((p) => (p.id === held && p.type === 'switch' ? { ...p, closed: false } : p));
    this.change({ ...project, schematic: { ...project.schematic, parts }, probes: [...new Set(kept)] }, extra, key);
  }
  /** Adds a component or a block to a circuit. The first component in a block diagram makes a circuit of it, in the same undo step. */
  addPart(choice: Choice | BlockType) {
    const project = asCircuit(this.state.project), added = addPart(project.schematic!.parts, choice, this.centre()), extra = { selection: { block: added.id }, wiring: false };
    if (this.state.project.schematic) this.setParts(added.parts, extra);
    else this.change({ ...project, schematic: { parts: added.parts } }, { ...extra, open: null });
  }
  movePart(id: string, dx: number, dy: number, key: string | null = null) { this.setParts(movePart(this.state.project.schematic!.parts, id, dx, dy), { selection: { block: id } }, key); }
  drawWire(from: At, to: At) { this.setParts(drawWire(this.state.project.schematic!.parts, from, to), { selection: null }); }
  /** Changes how the selected part lies, or what stands in its place. Its wires stay joined. */
  #alter(change: (p: Part) => Part) {
    const p = this.selectedPart, next = p && change(p);
    if (p && next !== p) this.setParts(reshape(this.state.project.schematic!.parts, p.id, next!));
  }
  turn() { this.#alter(turned); }
  flip() { this.#alter((p) => (p.type === 'transistor' || p.type === 'mosfet' || p.type === 'opamp' || p.type === 'comparator' ? { ...p, mirror: !p.mirror } : p)); }
  swap() { this.#alter(swapped); }
  /** Works a logic input or a switch. That is using the circuit, not changing its design, so it adds no undo step. */
  operate(id: string) {
    const p = this.part(id);
    if (p?.type === 'input') this.#use(id, { on: !p.on });
    if (p?.type === 'switch' && !p.momentary) this.#use(id, { closed: !p.closed });
    if (p?.type === 'photodiode') this.#use(id, { lit: !p.lit });
  }
  #use(id: string, values: object) { const project = this.#withPart(id, values); this.#show(project, this.edited ? {} : { saved: project }); }
  #pressed: { id: string; time: number } | null = null;
  /** Holds a push button down until `release`. */
  press(id: string) {
    const p = this.part(id);
    if (p?.type !== 'switch' || !p.momentary || this.#pressed) return;
    this.#pressed = { id, time: this.run.time };
    this.#use(id, { closed: true });
  }
  release() {
    const p = this.#pressed;
    if (!p) return;
    this.#pressed = null;
    // A quick click still has to reach the circuit.
    if (this.run.time < p.time + 2 * SAMPLE) this.run.advance(2 * SAMPLE);
    if (this.part(p.id)) this.#use(p.id, { closed: false });
  }
  /** The net a part is probed at: its output if it has one, or else its first end that is not grounded. */
  netOf(id: string): string | undefined {
    const p = this.part(id), { schematic } = this.state.project;
    return p && schematic && probeNet(p, netsOf(schematic));
  }

  // ---- whole projects
  /** Whether the project that is open chose its own speed and window. */
  #ownView = false;
  load(project: Project, doc: string | null = null, file: string | null = null) {
    this.hold(false);
    this.#pressed = null;
    // Reflex pulses last milliseconds, so circuits run faster than block diagrams.
    const quick = (p: Project) => !!p.schematic && !hasBlocks(p.schematic), usual = quick(project) ? 20e-3 : 2e-3, own = VIEWS.get(project), left = this.#ownView;
    const speed = !left && quick(project) === quick(this.state.project) ? this.state.speed : usual;
    // The view that a slow circuit starts with is too long for the others.
    const view = { speed, window: left ? 0.04 : this.state.window, xy: !left && !own && this.state.xy, compare: left || own ? 'both' : this.state.compare, ...own };
    this.#ownView = !!own;
    const { project: from, doc: d, file: f, saved } = this.state, after = { doc, file, saved: doc || file ? project : null };
    this.#opened = [...this.#opened, { from, to: project, before: { doc: d, file: f, saved }, after }].slice(-HISTORY);
    this.change(project, { selection: null, open: null, wiring: false, notice: null, done: null, ...view, ...after, fit: this.state.fit + 1 });
    setHome(after);
    const example = Object.keys(SUPPLIED).find((name) => SUPPLIED[name] === project);
    if (doc) this.#remember('kept', doc, project.name);
    else if (example) this.#remember('example', example, example);
    this.restart();
  }
  /** Opens a circuit that was open before, with the place that Save had then. */
  goBack(project: Project, { doc, file, saved }: Home) {
    this.load(project, doc, file);
    this.set({ saved });
  }
  #remember(kind: Recent['kind'], id: string, name: string) { this.set({ recent: addRecent({ kind, id, name }) }); }
  async openRecent(r: Recent) {
    try {
      if (r.kind === 'example' && SUPPLIED[r.id]) return this.load(SUPPLIED[r.id]);
      const kept = r.kind === 'kept' && keptCircuits().find((k) => k.id === r.id);
      if (kept) return this.load(openKept(kept), kept.id);
      // The desktop app sends the file to `openText`, or says itself why it cannot.
      if (r.kind === 'file' && desktop) { if (!await desktop.open(r.id)) this.set({ recent: dropRecent(r) }); return; }
    } catch { /* it is no longer there */ }
    this.set({ recent: dropRecent(r), notice: `${r.name} could not be opened.` });
  }
  clearRecent() { desktop?.clearRecent(); this.set({ recent: clearRecent() }); }
  /** Deletes a kept circuit. If it is open, it stays open and counts as not saved. */
  forget(id: string) {
    forget(id);
    this.set({ recent: dropRecent({ kind: 'kept', id, name: '' }), ...(this.state.doc === id ? { doc: null, saved: null } : {}) });
  }
  clear() { this.load(emptyProject()); }
  clearCircuit() { this.load(emptyCircuit()); }
  async openFile(file: File) {
    const path = desktop?.pathOf(file) || null;
    try { this.openText(await file.text(), file.name, path); } catch (error) { this.set({ notice: (error as Error).message }); }
  }
  /** Opens the text of a file. Save goes back to `path`, except for a Falstad file, which it would turn into another kind. */
  openText(text: string, name: string, path: string | null = null) {
    try {
      if (looksLikeFalstad(text)) this.load(openFalstad(text, name.replace(/(\.circuitjs)?\.txt$/i, '').replaceAll('_', ' ')));
      else this.load(parseProject(text), null, path);
      if (path) this.#remember('file', path, baseName(path));
    } catch (error) { this.set({ notice: (error as Error).message }); }
  }
  /** Finds the file that was open when the desktop app closed. */
  async findFile() {
    const path = currentFile();
    if (!desktop || !path) return;
    try {
      const { project } = this.state, same = serialise(parseProject(await desktop.read(path))) === serialise(project);
      this.set({ file: path, saved: same ? project : null });
    } catch { setCurrentFile(null); /* it was moved or deleted, so the circuit counts as not saved */ }
  }
  /** Says what a save did. Without this, saving a circuit that is already saved would look as if nothing happened. */
  #tell(text: string) {
    clearTimeout(this.#quiet);
    const done = { text, id: (this.state.done?.id ?? 0) + 1 };
    this.set({ notice: null, done });
    this.#quiet = setTimeout(() => { if (this.state.done === done) this.set({ done: null }); }, 6000);
  }
  #failed(notice: string) { this.set({ notice, done: null }); }
  get edited() { return this.state.project !== this.state.saved; }
  /** Saves to the file the circuit came from, or else keeps it in this browser or app. */
  save() {
    const { file, project } = this.state;
    if (file) {
      desktop!.write(file, serialise(project)).then(
        () => { if (this.state.file === file) { this.set({ saved: project }); this.#tell(`Saved to ${baseName(file)}.`); } },
        () => this.#failed(`${baseName(file)} could not be saved. Use File, Save as file.`),
      );
      return;
    }
    try {
      const doc = keep(project, this.state.doc);
      this.set({ doc, file: null, saved: project });
      setHome({ doc, file: null });
      this.#remember('kept', doc, project.name);
      this.#tell(`Saved ${project.name} ${HERE}. To find it, use File, Open.`);
    } catch { this.#failed(`There is no room to keep the circuit ${HERE}. Use File, Save as file.`); }
  }
  /** Saves a file that anyone can open. Returns its name, or null if it was not saved. In the desktop app, Save goes to that file from then on, unless it is a file to share or a copy. A copy gets a name of its own, and the original stays open. */
  async download(what: 'circuit' | 'copy' | 'share' = 'circuit'): Promise<string | null> {
    const { project: open } = this.state, project = what === 'copy' ? { ...open, name: `${open.name.slice(0, 35)} copy` } : open;
    const follow = what === 'circuit', tell = (text: string) => { if (what !== 'share') this.#tell(what === 'copy' ? `${text} The original stays open.` : text); };
    const name = `${fileName(project)}${EXTENSION}`, text = serialise(project);
    try {
      if (!desktop) {
        const to = await saveFileAs(name, new Blob([text], { type: 'application/json' }));
        if (to) tell(to.chosen ? `Saved ${to.name}.` : `Sent ${to.name} to your browser's downloads.`);
        return to && to.name;
      }
      const path = await desktop.save(name, new TextEncoder().encode(text));
      if (path && follow) {
        this.set({ doc: null, file: path, saved: project });
        setHome({ doc: null, file: path });
      }
      if (path) this.#remember('file', path, baseName(path));
      if (path) tell(`Saved to ${baseName(path)}.`);
      return path && baseName(path);
    } catch { this.#failed('The file was not saved.'); return null; }
  }

  // ---- running and viewing
  setWheel(wheel: State['wheel']) { setPreference('mouse', { wheel }); this.set({ wheel }); }
  restart = () => { this.run.restart(); this.set({ problem: this.run.error }); };
  hold(held: boolean) { this.run.hold(held); this.set({ held, problem: this.run.error }); }
  /** A quick press of the reset button. */
  reset = () => { this.hold(true); this.hold(false); };
  enter(id: string | undefined) {
    const b = this.block(id ?? null);
    if (b && b.type !== 'source') this.set({ open: b.id, selection: { block: b.id }, fit: this.state.fit + 1 });
  }
  leave = () => this.set({ open: null, fit: this.state.fit + 1 });
  /** Called on every animation frame. */
  frame(seconds: number) {
    const { playing, speed, compare, open } = this.state;
    if (this.run instanceof SchematicRunner) this.run.shown = compare === 'ideal' ? 'ideal' : 'component';
    if (!playing || this.run.error) return;
    this.run.advance(seconds * speed);
    if (this.run instanceof SchematicRunner) advanceSchematic(this.flow, this.run, seconds, open);
    else this.flow.advance(this.run, compare === 'ideal' ? 'ideal' : 'component', open, seconds);
    if (this.run.error !== this.state.problem) this.set({ problem: this.run.error });
  }
}

/** Remembers where Save goes, for the next start. */
const setHome = ({ doc, file }: Pick<Home, 'doc' | 'file'>) => { setCurrentId(doc); setCurrentFile(file); };

export function savedProject(): Project | null {
  try { const text = localStorage.getItem(KEY); return text ? parseProject(text) : null; } catch { return null; }
}
export const useEditor = (editor: Editor) => useSyncExternalStore(editor.subscribe, () => editor.state);
