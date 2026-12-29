// The steps of the tutorial in the Help menu. A new user builds a source and an integrator, and reads the result in the scope.
import type { Editor } from './editor';
import type { Integrator, Source } from './project';

/** `load` gives an empty diagram, so the first blocks that are added get these ids. */
const SOURCE = 'source1', INTEGRATOR = 'integrator1';
/** With a gain of 2π times the frequency, a sine wave keeps its size. */
export const GAIN = 314, START = 5;

export type Step = {
  title: string;
  /** What to do. */
  text: string;
  /** What happened, once it is done. */
  result: string;
  done: (e: Editor) => boolean;
  /** Does it for the user. */
  act: (e: Editor) => void;
  /** Starts the simulation again when it is done, so that the traces show the new circuit from time zero. */
  restarts?: true;
  /** The control to point at, if it is on the page. */
  target?: (e: Editor) => Element | null | undefined;
};

const source = (e: Editor) => e.state.project.blocks.find((b): b is Source => b.id === SOURCE && b.type === 'source');
const integrator = (e: Editor) => e.state.project.blocks.find((b): b is Integrator => b.id === INTEGRATOR && b.type === 'integrator');
const select = (e: Editor, block: string) => e.set({ selection: { block }, open: null });
const add = (what: string) => () => document.querySelector(`nav [title="Add ${what}"]`);
const inInspector = (what: 'button' | '.field', text: string) => [...document.querySelectorAll(`aside ${what}`)].find((el) => el.textContent!.startsWith(text));
const field = (id: string, label: string) => (e: Editor) => (e.selected?.id === id ? inInspector('.field', label) : null);

export const STEPS: Step[] = [
  {
    title: 'Add a source',
    text: 'The list on the left holds the blocks and parts. Click Source.',
    result: 'Source 1 is on the diagram and selected. It supplies the signal that the circuit will work on.',
    done: (e) => !!source(e), act: (e) => e.add('source'), target: add('source'),
  },
  {
    title: 'Change its settings',
    text: 'The inspector on the right shows the selected block. Set the Shape of Source 1 to Sine. If the inspector shows something else, click Source 1 first.',
    result: 'The source now gives a sine wave of 5 V at 50 Hz.',
    done: (e) => source(e)?.shape === 'sine', act: (e) => { select(e, SOURCE); e.edit(SOURCE, { shape: 'sine' }); }, target: field(SOURCE, 'Shape'),
  },
  {
    title: 'Add an integrator',
    text: 'Click Integrator in the list on the left.',
    result: 'An integrator adds up its input over time. Analog computers use it to solve differential equations.',
    done: (e) => !!integrator(e), act: (e) => e.add('integrator'), target: add('integrator'),
  },
  {
    title: 'Move a block',
    text: 'Signals usually run from left to right. Drag Integrator 1 to the right of Source 1.',
    result: 'Drag with Space held down to move the view, and scroll or pinch to zoom. The View menu can make the mouse wheel move the view instead.',
    done: (e) => { const s = source(e), i = integrator(e); return !!s && !!i && i.x >= s.x + 120; },
    act: (e) => { const s = source(e)!; e.edit(INTEGRATOR, { x: s.x + 240, y: s.y }); e.set({ fit: e.state.fit + 1 }); },
  },
  {
    title: 'Connect the blocks',
    text: 'Drag from the dot on the right of Source 1, its output, to the dot on the left of Integrator 1, its input.',
    result: 'The moving dots show the current. To remove a connection, click it and press Delete.',
    done: (e) => e.state.project.wires.some((w) => w.from === SOURCE && w.to === INTEGRATOR), act: (e) => e.connect(SOURCE, INTEGRATOR, 0),
  },
  {
    title: 'Show the signals',
    text: 'Click Source 1 and press Show in scope in the inspector. Then do the same for Integrator 1.',
    result: 'The scope below draws both signals. The output of the integrator goes flat because it reaches the limit of its op amp. The bar at the bottom of the window warns of the overload.',
    restarts: true, done: (e) => [SOURCE, INTEGRATOR].every((id) => e.state.project.probes.includes(id)),
    act: (e) => [SOURCE, INTEGRATOR].forEach((id) => { if (!e.state.project.probes.includes(id)) e.toggleProbe(id); }),
    target: (e) => (e.selected && !e.state.project.probes.includes(e.selected.id) ? inInspector('button', 'Show in scope') : null),
  },
  {
    title: 'Lower the gain',
    text: `Click Integrator 1. Set its Gain to ${GAIN} and press Enter.`,
    result: 'The simulation started again. The output now swings by 10 V, the same as the input, but it runs from 0 V down to about −10 V. It should be centred on 0 V.',
    restarts: true, done: (e) => integrator(e)?.gain === GAIN, act: (e) => { select(e, INTEGRATOR); e.edit(INTEGRATOR, { gain: GAIN }); }, target: field(INTEGRATOR, 'Gain'),
  },
  {
    title: 'Set the start value',
    text: `An integrator needs a value to start from. Set the Start value of Integrator 1 to ${START} and press Enter.`,
    result: 'The simulation started again. The output is a cosine wave of 5 V: the input was integrated, and the two waves are a quarter of a cycle apart.',
    restarts: true, done: (e) => integrator(e)?.initial === START, act: (e) => { select(e, INTEGRATOR); e.edit(INTEGRATOR, { initial: START }); }, target: field(INTEGRATOR, 'Start value'),
  },
  {
    title: 'Try real parts',
    text: 'Every block is simulated twice: as its equation (Ideal) and as the circuit that would build it (Components). Press Vary parts above the scope to give the circuit parts that are slightly off their marked values.',
    result: 'The solid and dashed traces now differ slightly, as they would on a real board. Error, above the scope, shows the difference. Exact parts goes back.',
    done: (e) => e.state.project.partSet > 0, act: (e) => e.nextPartSet(), target: () => [...document.querySelectorAll('#scope button')].find((b) => b.textContent === 'Vary parts'),
  },
  {
    title: 'Look inside',
    text: 'Double-click Integrator 1 to see the circuit that builds it.',
    result: 'These are the op amp, resistors and capacitors that a circuit board would need. Back to diagram closes the block.',
    done: (e) => e.state.open === INTEGRATOR, act: (e) => e.enter(INTEGRATOR), target: (e) => (e.selected?.id === INTEGRATOR && !e.state.open ? inInspector('button', 'Open block') : null),
  },
];

/** Whether the blocks that a step builds on are gone, for example because another circuit was opened. */
export const isLost = (e: Editor, step: number) => !!e.state.project.schematic || (step > 0 && !source(e)) || (step > 2 && !integrator(e));
