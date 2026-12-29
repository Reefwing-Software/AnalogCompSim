// Talks to the bundled server as an AI app does: a real MCP client that starts the program and uses its input and output.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SUPPLIED } from '../../web/src/examples';
import { parseProject } from '../../web/src/project';

const top = fileURLToPath(new URL('../..', import.meta.url)), program = join(top, 'build/mcp/server.mjs');
const client = new Client({ name: 'test', version: '1' });
let base: string, folder: string;

beforeAll(async () => {
  execFileSync(process.execPath, [join(top, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'mcp/vite.config.ts'], { cwd: top, stdio: 'pipe' });
  base = await mkdtemp(join(tmpdir(), 'acs-mcp-'));
  folder = join(base, 'circuits');
  await mkdir(folder);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [program, folder], stderr: 'ignore' }));
});
afterAll(async () => {
  await client.close();
  await rm(base, { recursive: true, force: true });
});

async function raw(name: string, args: Record<string, unknown> = {}) {
  const { content, isError } = await client.callTool({ name, arguments: args }) as { content: { type: string; text: string }[]; isError?: boolean };
  return { text: content[0].text, isError: !!isError };
}
async function call(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const { text, isError } = await raw(name, args);
  if (isError) throw new Error(text);
  return JSON.parse(text);
}
const saved = async (file: string) => parseProject(await readFile(join(folder, file), 'utf8'));
const signal = (result: any, id: string) => result.signals.find((s: any) => s.signal === id);

// x'' + 2 z w x' + w^2 x = 0 with w = 500 /s, z = 0.1 and x(0) = 5 V.
const oscillator = {
  name: 'Oscillator', signals: ['x', 'v'],
  blocks: [
    { id: 'sum', type: 'summer' },
    { id: 'v', type: 'integrator', name: 'Speed', settings: { gain: 500 } },
    { id: 'x', type: 'integrator', name: 'Place', settings: { gain: 500, initial: 5 } },
    { id: 'minus', type: 'inverter' },
    { id: 'damping', type: 'coefficient', settings: { value: 0.2 } },
  ],
  connections: [
    { from: 'sum', to: 'v' }, { from: 'v', to: 'x' }, { from: 'x', to: 'sum', input: 'A' },
    { from: 'v', to: 'minus' }, { from: 'minus', to: 'damping' }, { from: 'damping', to: 'sum', input: 'B' },
  ],
};

describe('tools', () => {
  test('there are seven, and those that write say so', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([
      ['list_blocks', true], ['list_circuits', true], ['read_circuit', true], ['create_circuit', false], ['edit_circuit', false], ['simulate_circuit', true], ['export_circuit', false],
    ]);
    expect(client.getInstructions()).toMatch(/±10 V/);
    expect((await call('list_blocks')).blocks).toHaveLength(6);
  });

  test('a new circuit is saved, opens as the app would open it, and matches the exact solution', async () => {
    const made = await call('create_circuit', { path: 'osc.acsim', ...oscillator });
    expect(made.runs).toBe(true);
    const p = await saved('osc.acsim');
    expect(p.blocks.map((b) => b.name)).toEqual(['sum', 'Speed', 'Place', 'minus', 'damping']);
    expect(new Set(p.blocks.map((b) => `${b.x},${b.y}`)).size).toBe(5);
    expect((await call('list_circuits')).files).toContain('osc.acsim');

    const run = await call('simulate_circuit', { circuit: 'osc.acsim', seconds: 0.2 }), x = signal(run, 'x');
    const w = 500, z = 0.1, wd = w * Math.sqrt(1 - z * z);
    expect(x.ideal.max).toBeCloseTo(5, 2);
    expect(x.ideal.min).toBeCloseTo(-5 * Math.exp((-z * Math.PI) / Math.sqrt(1 - z * z)), 2);
    expect(Math.abs(x.ideal.frequency_hz / (wd / (2 * Math.PI)) - 1)).toBeLessThan(0.005);
    // The envelope falls to 2% of the swing after ln(5 / (0.02 * swing)) / (z w).
    expect(x.ideal.settles_at_s).toBeLessThan(Math.log(5 / (0.02 * x.ideal.peak_to_peak)) / (z * w) + 1e-3);
    expect(x.ideal.settles_at_s).toBeGreaterThan(0.04);
    expect(x.components_minus_ideal.rms).toBeGreaterThan(0);
    expect(x.components_minus_ideal.largest).toBeLessThan(0.1);
    expect(run.warnings).toEqual([]);
  });

  test('values can be tried without saving, and parts varied', async () => {
    const before = await readFile(join(folder, 'osc.acsim'), 'utf8');
    const at = (more: object) => call('simulate_circuit', { circuit: 'osc.acsim', seconds: 0.05, signals: ['x'], ...more });
    const damped = await at({ change: [{ id: 'damping', settings: { value: 1 } }] });
    expect(signal(damped, 'x').ideal.min).toBeGreaterThan(signal(await at({}), 'x').ideal.min);
    const [a, again, b] = [await at({ part_set: 1 }), await at({ part_set: 1 }), await at({ part_set: 2 })];
    expect(a).toEqual(again);
    expect(signal(a, 'x').components).not.toEqual(signal(b, 'x').components);
    expect(await readFile(join(folder, 'osc.acsim'), 'utf8')).toBe(before);
  });

  test('an edit changes only what it names', async () => {
    const r = await call('edit_circuit', {
      circuit: 'osc.acsim', save_as: 'driven.acsim', name: 'Driven', remove: ['minus'],
      add: [{ id: 'push', type: 'source', settings: { shape: 'sine', volts: 1, hertz: 20 } }], connect: [{ from: 'push', to: 'damping' }], change: [{ id: 'x', settings: { initial: 0 } }],
    });
    expect(r.runs).toBe(true);
    const p = await saved('driven.acsim'), was = await saved('osc.acsim');
    expect(p.wires).toContainEqual({ from: 'push', to: 'damping', port: 0 });
    expect(p.wires).toHaveLength(5);
    expect(p.blocks.find((b) => b.id === 'v')).toEqual(was.blocks.find((b) => b.id === 'v'));
    expect(p.blocks.find((b) => b.id === 'push')!.y).toBeGreaterThan(Math.max(...was.blocks.map((b) => b.y)));
    expect(was.name).toBe('Oscillator');
    const { settings } = (await call('read_circuit', { circuit: 'driven.acsim' })).blocks.find((b: any) => b.id === 'push');
    expect(settings).toEqual({ shape: 'sine', volts: 1, hertz: 20 });
  });

  test('a signal that is not in the scope still gives a warning when it overloads', async () => {
    const run = await call('simulate_circuit', { circuit: 'osc.acsim', seconds: 0.02, signals: ['damping'], change: [{ id: 'x', settings: { initial: 10 } }, { id: 'sum', settings: { gains: [3, 1] } }] });
    expect(run.warnings.join()).toMatch(/v goes beyond its range/);
  });

  test('every example can be read and runs', async () => {
    for (const name of Object.keys(SUPPLIED)) {
      const { runs, signals = [], blocks = [] } = await call('read_circuit', { circuit: `example:${name}` });
      expect(runs, name).toBe(true);
      expect(signals.length + blocks.length, name).toBeGreaterThan(0);
      expect((await call('simulate_circuit', { circuit: `example:${name}`, seconds: 0.01 })).signals.length, name).toBeGreaterThan(0);
    }
  });

  test('spikes are counted', async () => {
    const run = (volts: number) => call('simulate_circuit', { circuit: 'example:FitzHugh-Nagumo neuron', seconds: 0.5, measure_from: 0.1, signals: ['v'], change: [{ id: 'i', settings: { shape: 'constant', volts } }] });
    const firing = signal(await run(2), 'v').components, quiet = signal(await run(0), 'v').components;
    expect(firing.rises / 0.4).toBeCloseTo(firing.frequency_hz, -1);
    expect(firing.peak_to_peak).toBeGreaterThan(10);
    expect(quiet.peak_to_peak).toBeLessThan(0.1);
  });

  test('a drawn circuit takes new values but no new wires', async () => {
    const drawn = Object.entries(SUPPLIED).find(([, p]) => p.schematic?.parts.some((q) => q.type === 'resistor'))!, part = drawn[1].schematic!.parts.find((q) => q.type === 'resistor')!;
    const circuit = `example:${drawn[0]}`;
    await call('edit_circuit', { circuit, save_as: 'drawn.acsim', change: [{ id: part.id, settings: { ohms: 1234 } }] });
    expect((await saved('drawn.acsim')).schematic!.parts.find((q) => q.id === part.id)).toEqual({ ...part, ohms: 1234 });
    expect((await raw('edit_circuit', { circuit: 'drawn.acsim', remove: [part.id] })).text).toMatch(/drawn part by part/);
  });

  test('exports hold the parts', async () => {
    const { parts } = await call('export_circuit', { circuit: 'osc.acsim', format: 'easyeda', path: 'osc-easyeda.json' });
    expect(parts).toBeGreaterThan(10);
    expect(await readFile(join(folder, 'osc-easyeda.json'), 'utf8')).toContain('TL072CDR');
    await call('export_circuit', { circuit: 'osc.acsim', format: 'parts_csv', path: 'osc-parts.csv' });
    expect(await readFile(join(folder, 'osc-parts.csv'), 'utf8')).toContain('JLCPCB Part #');
  });
});

describe('mistakes', () => {
  const [sum, ...rest] = oscillator.blocks;
  test.each([
    ['an unknown setting', { blocks: [{ ...sum, settings: { gian: 3 } }, ...rest] }, /no setting "gian"/],
    ['a value out of range', { blocks: [...rest, { id: 'sum', type: 'summer', settings: { gains: [1, 50] } }] }, /gain B must be from 0.1 to 10/],
    ['a value of the wrong kind', { blocks: [{ ...sum, settings: { gains: 3 } }, ...rest] }, /must be like \[1,1\]/],
    ['two wires on one input', { connections: [...oscillator.connections, { from: 'v', to: 'sum' }] }, /Two wires go to input A of sum/],
    ['an input that is not there', { connections: [{ from: 'v', to: 'x', input: 'B' }] }, /only input A/],
    ['an unknown block', { connections: [{ from: 'v', to: 'zz' }] }, /no block zz/],
    ['an unknown signal', { signals: ['zz'] }, /no signal zz/],
    ['a repeated id', { blocks: [...oscillator.blocks, sum] }, /share the id/],
  ])('%s is explained and nothing is saved', async (_, wrong, message) => {
    const r = await raw('create_circuit', { path: 'wrong.acsim', ...oscillator, ...wrong });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(message);
    expect(await readdir(folder)).not.toContain('wrong.acsim');
  });

  test('a loop with no answer is saved, but reported', async () => {
    const r = await call('create_circuit', { path: 'loop.acsim', name: 'Loop', blocks: [{ id: 'a', type: 'inverter' }, { id: 'b', type: 'inverter' }], connections: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] });
    expect(r.runs).toBe(false);
    expect(r.notes[0]).toMatch(/no unique solution/);
    expect((await raw('simulate_circuit', { circuit: 'loop.acsim', seconds: 0.01, signals: ['a'] })).isError).toBe(true);
  });

  test('a file is not replaced without being told to', async () => {
    const r = await raw('create_circuit', { path: 'osc.acsim', ...oscillator, name: 'Other' });
    expect(r.text).toMatch(/exists already/);
    expect((await saved('osc.acsim')).name).toBe('Oscillator');
    await call('create_circuit', { path: 'spare.acsim', ...oscillator });
    await call('create_circuit', { path: 'spare.acsim', ...oscillator, name: 'Other', overwrite: true });
    expect((await saved('spare.acsim')).name).toBe('Other');
    expect((await readdir(folder)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  test('nothing outside the folder can be read or written', async () => {
    const outside = join(base, 'outside.acsim'), text = await readFile(join(folder, 'osc.acsim'), 'utf8');
    await writeFile(outside, text);
    const links = process.platform !== 'win32';
    if (links) { await symlink(outside, join(folder, 'link.acsim')); await symlink(base, join(folder, 'up')); }
    for (const path of ['../outside.acsim', outside, ...(links ? ['link.acsim', 'up/outside.acsim'] : [])]) {
      expect((await raw('read_circuit', { circuit: path })).text, path).toMatch(/outside the folder/);
      expect((await raw('create_circuit', { path, ...oscillator, overwrite: true })).text, path).toMatch(/outside the folder/);
    }
    expect(await readFile(outside, 'utf8')).toBe(text);
    for (const path of ['notes.txt', 'run.sh', 'osc.json']) expect((await raw('create_circuit', { path, ...oscillator })).text).toMatch(/must be an .acsim file/);
  });

  test('without a folder it stops and says what it needs', () => {
    const { status, stderr } = spawnSync(process.execPath, [program], { encoding: 'utf8' });
    expect(status).toBe(1);
    expect(stderr).toMatch(/Usage/);
  });
});
