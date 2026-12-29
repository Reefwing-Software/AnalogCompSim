// The tools that an AI assistant gets. Each works on .acsim files in one folder.
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { Engine } from '../../engine/js/engine.mjs';
import { version } from '../../package.json';
import { makeBoard, partsCsv } from '../../web/src/board';
import { boardProblem, makeCircuitBoard } from '../../web/src/circuitBoard';
import { NOISE, TEMPERATURES } from '../../web/src/conditions';
import { toEasyEda } from '../../web/src/easyeda';
import { circuitToEasyEda } from '../../web/src/easyedaCircuit';
import { SUPPLIED } from '../../web/src/examples';
import { BLOCKS, BLOCK_TYPES, CAPACITORS, LIMITS, MAX_PROBES, type Project, isEmpty, parseProject, serialise } from '../../web/src/project';
import { makeRun } from '../../web/src/runner';
import { netTitle, netsOf } from '../../web/src/schematic';
import { changed, checked, created, edited, withExtras } from './edit';
import type { Folder } from './folder';
import { MOST_POINTS, MOST_SECONDS, simulated } from './simulate';

const EXAMPLE = 'example:';
const INSTRUCTIONS = `AnalogCompSim simulates analog computers. Circuits are .acsim files in one folder, and the user opens them in the AnalogCompSim app.
Call list_blocks before you build a circuit. Integrators and summers invert the sign, and every signal has to stay within ±10 V, so scale the equations in voltage and in time.
After you create or edit a circuit, simulate it and compare the measurements with what the user asked for. The results come from a simulation, not from a real board.
If the user has the circuit open in the app, they have to open the file again to see a change, and saving there replaces it.`;

const EQUATIONS = {
  integrator: 'd(out)/dt = -gain * A, starting from out = initial. gain is in 1/s.',
  summer: 'out = -(gains[0] * A + gains[1] * B)',
  coefficient: 'out = value * A',
  multiplier: 'out = A * B / 10 V',
  inverter: 'out = -A',
  source: 'constant: out = volts. sine: out = volts * sin(2 pi hertz t). square: +volts for the first half of each period, then -volts.',
};
const SETTINGS = {
  integrator: { gain: LIMITS.gain, farads: CAPACITORS, initial: LIMITS.initial },
  summer: { gains: [LIMITS.sumGain, LIMITS.sumGain] },
  coefficient: { value: LIMITS.value }, multiplier: {}, inverter: {},
  source: { shape: ['constant', 'sine', 'square'], volts: LIMITS.volts, hertz: LIMITS.hertz },
};

const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const path = z.string().min(1).max(300);
const circuit = path.describe(`Path of an .acsim file in the server's folder, or "${EXAMPLE}" and the name of a supplied example`);
const settings = z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.array(z.number())])).describe('Settings by name, as list_blocks or read_circuit shows them. Those left out keep their values');
const change = z.array(z.strictObject({ id, settings })).max(100);
const block = z.strictObject({
  id: id.describe('Short and unique. Wires and signals refer to it'), type: z.enum(BLOCK_TYPES as [string, ...string[]]) as unknown as z.ZodType<Project['blocks'][number]['type']>,
  name: z.string().trim().min(1).max(40).optional().describe('What the diagram shows. The id if left out'), settings: settings.optional(),
  x: z.number().optional().describe('Leave out x and y to have the block placed. Neighbours are about 240 apart'), y: z.number().optional(), flip: z.boolean().optional().describe('Faces left, for a feedback path'),
});
const input = z.enum(['A', 'B']).optional().describe('A if left out. Only summers and multipliers have B');
const connection = z.strictObject({ from: id.describe('The block whose output it is'), to: id, input });
const part_set = z.number().int().min(0).max(1e6).optional().describe('0 for exact parts. Any other number picks a repeatable set of parts within tolerance (resistors 1%, capacitors 5%), so several numbers make a tolerance study');
const conditions = z.strictObject({
  celsius: z.number().min(TEMPERATURES[0]).max(TEMPERATURES[1]),
  noise: z.number().refine((n) => NOISE.some(([f]) => f === n), `must be ${NOISE.map(([f]) => f).join(', ')}`).describe(`How many times the noise of real parts: ${NOISE.map(([f]) => f).join(', ')}`),
}).optional().describe('25 °C without noise if left out');
const signals = z.array(z.string()).max(MAX_PROBES).optional();
const overwrite = z.boolean().optional().describe('Replaces a file that exists. Only when the user wants that');
const name = z.string().trim().min(1).max(40);

const answer = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });

export function createServer(folder: Folder, engine: Engine): McpServer {
  const server = new McpServer({ name: 'analogcompsim', version }, { instructions: INSTRUCTIONS });

  const open = async (from: string): Promise<Project> => {
    if (!from.startsWith(EXAMPLE)) return parseProject(await folder.read(from));
    const wanted = from.slice(EXAMPLE.length).trim();
    if (!Object.hasOwn(SUPPLIED, wanted)) throw new Error(`There is no example ${wanted}. The examples are ${Object.keys(SUPPLIED).join(', ')}.`);
    return SUPPLIED[wanted];
  };
  const save = (to: string, p: Project, replace: boolean) => folder.write(to, serialise(p), /\.acsim$/i, 'an .acsim file', replace);

  /** What stands in the way of running the circuit or making a board of it. */
  const review = (p: Project) => {
    if (isEmpty(p)) return { runs: false, notes: ['The circuit is empty.'] };
    const run = makeRun(engine, p), { error } = run;
    run.dispose();
    const problem = boardProblem(p), notes: string[] = [];
    if (error) notes.push(`The circuit cannot run: ${error}`);
    if (problem) notes.push(`It cannot become a board yet: ${problem}`);
    else notes.push(...(p.schematic ? makeCircuitBoard(p) : makeBoard(p)).notes);
    return { runs: !error, notes };
  };

  server.registerTool('list_blocks', {
    title: 'List blocks', description: 'Lists the kinds of block with their equations, settings and limits, and the rules for wiring and scaling them. Call it before you build a circuit.',
    inputSchema: z.strictObject({}), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => answer({
    blocks: BLOCK_TYPES.map((type) => ({ type, inputs: ['none', 'A', 'A and B'][BLOCKS[type].inputs], does: BLOCKS[type].does, equation: EQUATIONS[type], settings: SETTINGS[type] })),
    settings_note: 'A pair of numbers is the lowest and highest value allowed. The farads of an integrator, and the shape of a source, are one of the values listed.',
    rules: [
      'One output can drive many inputs. Each input takes one wire, so add signals with a summer. An input without a wire is at 0 V.',
      'Signals must stay within ±10 V. Choose how many volts stand for one unit of each variable.',
      `The lowest integrator gain is ${LIMITS.gain[0]} per second, so slow equations have to run faster than real time. To run k times faster, multiply every integrator gain by k. State the scales in your answer.`,
      'The input resistor of an integrator is 1 / (gain * farads). Pick the capacitor that puts it between about 2 kΩ and 1 MΩ.',
      'A loop without an integrator in it, such as two inverters in a ring, may have no solution.',
      'Each block is simulated as its ideal equation and as a circuit of real parts: TL072 op amps on ±12 V, 1% resistors, and an AD633 for each multiplier, which is costly.',
    ],
  }));

  server.registerTool('list_circuits', {
    title: 'List circuits', description: 'Lists the .acsim files in the folder that the user chose, and the examples that come with AnalogCompSim.',
    inputSchema: z.strictObject({}), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => answer({ folder: folder.root, files: await folder.circuits(), examples: Object.keys(SUPPLIED).map((n) => EXAMPLE + n) }));

  server.registerTool('read_circuit', {
    title: 'Read a circuit', description: 'Returns what a circuit holds and whether it runs. A circuit is a block diagram, or is drawn part by part.',
    inputSchema: z.strictObject({ circuit }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ circuit: from }) => {
    const p = await open(from), s = p.schematic, shared = { name: p.name, part_set: p.partSet, conditions: p.conditions, ...review(p) };
    if (s) return answer({ kind: 'drawn part by part', ...shared, shown_in_scope: p.probes, signals: netsOf(s).names.map((n) => ({ signal: n, name: netTitle(s, n) })), parts: s.parts.filter((q) => q.type !== 'wire') });
    return answer({
      kind: 'block diagram', ...shared, shown_in_scope: p.probes,
      blocks: p.blocks.map(({ id: key, name: title, type, x, y, flip, ...values }) => ({ id: key, name: title, type, settings: values, x, y, flip })),
      connections: p.wires.map((w) => ({ from: w.from, to: w.to, input: 'AB'[w.port] })),
    });
  });

  server.registerTool('create_circuit', {
    title: 'Create a circuit', description: 'Writes a new block diagram to an .acsim file, and reports whether it runs. Simulate it afterwards.',
    inputSchema: z.strictObject({
      path: path.describe('Path of the new .acsim file in the server\'s folder'), name: name.describe('Title of the circuit'),
      blocks: z.array(block).min(1).max(100), connections: z.array(connection).max(200),
      signals: signals.describe(`Ids of the blocks to show in the scope, at most ${MAX_PROBES}. They also get connectors on a board`), part_set, conditions, overwrite,
    }), annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ path: to, name: title, blocks, connections, overwrite: replace = false, ...extras }) => {
    const p = created(title, blocks, connections, extras);
    return answer({ saved: await save(to, p, replace), ...review(p) });
  });

  server.registerTool('edit_circuit', {
    title: 'Edit a circuit', description: 'Changes an .acsim file. Steps apply in this order: remove, add, disconnect, connect, change. In a circuit that is drawn part by part, only values can be changed. If anything is wrong, nothing is saved.',
    inputSchema: z.strictObject({
      circuit, save_as: path.optional().describe('Writes to this new .acsim file and leaves the first one as it is. Needed for an example'), name: name.optional(),
      remove: z.array(id).max(100).optional().describe('Ids of blocks to remove, with their wires'), add: z.array(block).max(100).optional(),
      disconnect: z.array(z.strictObject({ to: id, input })).max(200).optional(), connect: z.array(connection).max(200).optional().describe('A new wire replaces the one on that input'),
      change: change.optional().describe('New values for blocks or parts'), signals: signals.describe('Replaces the ids of the blocks to show in the scope'), part_set, conditions,
    }), annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ circuit: from, save_as, ...edit }) => {
    if (from.startsWith(EXAMPLE) && !save_as) throw new Error('An example cannot be changed. Give save_as to make your own copy.');
    const p = edited(await open(from), edit);
    return answer({ saved: await save(save_as ?? from, p, !save_as), ...review(p) });
  });

  server.registerTool('simulate_circuit', {
    title: 'Simulate a circuit', description: `Runs a circuit from its start values and measures its signals, once with ideal equations and once with real parts. It gives the lowest, highest, mean and final voltage, frequency, settling time and the error of the real parts, and warns of overloads. frequency_hz is null for a signal that does not repeat evenly, and can be several percent off for one that dies away unless the run lasts until it settles. rises counts upward crossings of the middle of the swing, such as spikes, or of the final value if the signal settles. settles_at_s is when the signal comes within 2% of its swing of its final value for good, or null. Nothing is saved, so use "change" to try values.`,
    inputSchema: z.strictObject({
      circuit, seconds: z.number().min(1e-3).max(MOST_SECONDS).describe('Circuit time to run'),
      measure_from: z.number().min(0).optional().describe('Start of the part to measure, in seconds, to leave out the settling. At most the last 2 s can be measured'),
      signals: z.array(z.string()).max(20).optional().describe('Block ids, or for a drawn circuit the signals that read_circuit lists. Those in the scope if left out'),
      change: change.optional().describe('Values to try in this run only'), part_set, conditions,
      points: z.number().int().min(2).max(MOST_POINTS).optional().describe('Also returns this many evenly spaced points of each waveform. Usually not needed'),
    }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ circuit: from, change: changes = [], part_set: set, conditions: around, ...options }) => {
    const p = checked(withExtras(changed(await open(from), changes), { part_set: set, conditions: around }));
    return answer(simulated(engine, p, options));
  });

  server.registerTool('export_circuit', {
    title: 'Export a circuit', description: 'Writes the EasyEDA schematic of a circuit, or its parts list as CSV for JLCPCB. The user imports the schematic in EasyEDA and lays out the board there. Pictures and animations are exported from the app.',
    inputSchema: z.strictObject({ circuit, format: z.enum(['easyeda', 'parts_csv']), path: path.describe('File to write in the server\'s folder: .json for easyeda, .csv for parts_csv'), overwrite }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ circuit: from, format, path: to, overwrite: replace = false }) => {
    const p = await open(from), problem = boardProblem(p);
    if (problem) throw new Error(problem);
    const drawn = p.schematic ? makeCircuitBoard(p) : null, plain = drawn ? null : makeBoard(p), board = (drawn ?? plain)!;
    const saved = format === 'easyeda' ? await folder.write(to, drawn ? circuitToEasyEda(drawn) : toEasyEda(plain!), /\.json$/i, 'a .json file', replace)
      : await folder.write(to, partsCsv(board), /\.csv$/i, 'a .csv file', replace);
    return answer({ saved, parts: board.parts.length, notes: board.notes });
  });

  return server;
}
