import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type ElectronApplication, type Page, _electron, expect, test } from '@playwright/test';

const root = process.env.CI && process.platform === 'linux' || process.getuid?.() === 0 ? ['--no-sandbox'] : [];
let folder: string, app: ElectronApplication, page: Page;

/** Starts the app with its own settings and waits until the splash screen has gone. */
async function start(...files: string[]) {
  app = await _electron.launch({ args: ['.', ...root, `--user-data-dir=${join(folder, 'settings')}`, ...files] });
  await expect.poll(() => app.windows().length).toBeGreaterThan(0);
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())), { timeout: 15_000 }).toEqual([true]);
  // The splash screen can stay in this list for a moment after it has gone.
  await expect.poll(() => app.windows().map((w) => w.url())).toEqual(['app://analogcompsim/index.html']);
  page = app.windows()[0];
}
test.beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'acs-')); });
test.afterEach(async () => { await app.close(); });

const menu = (...path: string[]) => app.evaluate(({ BrowserWindow, Menu }, names) => {
  let items = Menu.getApplicationMenu()!.items;
  for (const name of names.slice(0, -1)) items = items.find((i) => i.label === name)!.submenu!.items;
  const item = items.find((i) => i.label === names.at(-1))!;
  if (!item.enabled) throw new Error(`${names.join(' > ')} is off`);
  const [window] = BrowserWindow.getAllWindows();
  // macOS itself does the work of Cut, Copy and Paste, so there a click from here would do nothing. This is what it sends.
  if (process.platform === 'darwin' && ['cut', 'copy', 'paste'].includes(item.role ?? '')) Menu.sendActionToFirstResponder(`${item.role}:`);
  else item.click({}, window, window.webContents);
}, path);
const enabled = (name: string, text: string) => app.evaluate(({ Menu }, [m, t]) => Menu.getApplicationMenu()!.items.find((i) => i.label === m)!.submenu!.items.find((i) => i.label === t)!.enabled, [name, text]);
/** Answers the next save dialog with a path, or cancels it. */
const answer = (filePath?: string) => app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = (async () => ({ canceled: !path, filePath: path ?? '' })) as typeof dialog.showSaveDialog; }, filePath);
const state = () => page.locator('.doc .state');
const name = () => page.getByLabel('Circuit name');
const rename = async (text: string) => { await name().fill(text); await name().press('Enter'); };
const circuit = async (title: string, file: string) => { const path = join(folder, file); await writeFile(path, JSON.stringify({ format: 'analogcompsim', version: 1, name: title, blocks: [], wires: [], probes: [], partSet: 0 })); return path; };
const nameIn = async (path: string) => JSON.parse(await readFile(path, 'utf8')).name;

test('shows the splash screen before the main window', async () => {
  app = await _electron.launch({ args: ['.', ...root, `--user-data-dir=${join(folder, 'settings')}`] });
  await expect.poll(() => app.windows().some((w) => w.url().endsWith('#splash'))).toBe(true);
  const splash = app.windows().find((w) => w.url().endsWith('#splash'))!;
  await expect(splash.locator('.hero')).toContainText('AnalogCompSim');
  await expect.poll(() => splash.getByAltText('Reefwing Software').evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(274);
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(1);
  await expect(app.windows()[0].getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('copies and pastes the selection from the Edit menu', async () => {
  await start();
  const heading = page.getByRole('complementary', { name: 'Inspector' }).getByRole('heading').first(), count = page.getByRole('contentinfo');
  await menu('Edit', 'Select All');
  await expect(heading).toHaveText('5 blocks selected');
  await menu('Edit', 'Copy');
  await menu('Edit', 'Paste');
  await expect(count).toContainText('10 blocks, 12 connections');
  await menu('Edit', 'Cut');
  await expect(count).toContainText('5 blocks, 6 connections');
  // In a text field they are about the text.
  await name().focus();
  await menu('Edit', 'Select All');
  await expect.poll(() => name().evaluate((i: HTMLInputElement) => i.selectionEnd! - i.selectionStart!)).toBe('Damped oscillator'.length);
  await menu('Edit', 'Copy');
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Damped oscillator');
  await expect(count).toContainText('5 blocks, 6 connections');
});

test('has native menus that follow the circuit and rest while a dialog is open', async () => {
  await start();
  await expect(page.getByRole('banner').getByRole('button', { name: 'File', exact: true })).toHaveCount(0);
  expect(await enabled('Edit', 'Undo')).toBe(false);
  await menu('File', 'New circuit');
  await expect.poll(() => enabled('Edit', 'Undo')).toBe(true);
  await menu('Edit', 'Undo');
  await expect(name()).toHaveValue('Damped oscillator');
  await menu('File', 'Export', 'Bill of materials…');
  await expect(page.getByRole('dialog', { name: 'Export BOM' })).toBeVisible();
  await expect.poll(() => enabled('File', 'Save')).toBe(false);
});

test('starts the tutorial from the native Help menu', async () => {
  await start();
  await menu('Help', 'Getting started tutorial');
  const guide = page.getByRole('region', { name: 'Tutorial' });
  await guide.getByRole('button', { name: 'Start' }).click();
  await expect(guide).toContainText('Step 1 of 10');
});

test('opens the file it was started with, and Save writes to it', async () => {
  const path = await circuit('From a file', 'one.acsim');
  await start(path);
  await expect(name()).toHaveValue('From a file');
  await expect(state()).toHaveText('Saved');
  // Without changes nothing else shows that it was saved.
  await menu('File', 'Save');
  await expect(page.locator('#messages').getByRole('status')).toHaveText('Saved to one.acsim.');
  await rename('Changed');
  await expect(state()).toHaveText('Edited');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(state()).toHaveText('Saved');
  expect(await nameIn(path)).toBe('Changed');

  // The next start still knows the file.
  await app.close();
  await start();
  await expect(name()).toHaveValue('Changed');
  await expect(state()).toHaveText('Saved');
  await rename('Again');
  await menu('File', 'Save');
  await expect.poll(() => nameIn(path)).toBe('Again');
});

test('undoing the opening of a file goes back to the file before', async () => {
  const one = await circuit('One', 'one.acsim'), two = await circuit('Two', 'two.acsim');
  await start(one);
  await expect(name()).toHaveValue('One');
  const open = (path: string) => app.evaluate(({ app: a }, p) => { a.emit('open-file', { preventDefault() {} }, p); }, path);
  await open(two);
  await expect(name()).toHaveValue('Two');
  await menu('Edit', 'Undo');
  await rename('One changed');
  await menu('File', 'Save');
  await expect.poll(() => nameIn(one)).toBe('One changed');
  expect(await nameIn(two)).toBe('Two');
});

test('saves a file where the user says, and nothing when they cancel', async () => {
  await start();
  await answer();
  await menu('File', 'Save as file');
  await expect(state()).toHaveText('Not saved');
  const path = join(folder, 'mine.acsim');
  await answer(path);
  await menu('File', 'Save as file');
  await expect(state()).toHaveText('Saved');
  await expect(page.locator('#messages').getByRole('status')).toHaveText('Saved to mine.acsim.');
  expect(await nameIn(path)).toBe('Damped oscillator');
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toContain('Damped oscillator');

  // A copy goes to a file of its own, and Save still goes to the first one.
  const copy = join(folder, 'copy.acsim');
  await answer(copy);
  await menu('File', 'Save a copy');
  await expect(page.locator('#messages').getByRole('status')).toHaveText('Saved to copy.acsim. The original stays open.');
  expect(await nameIn(copy)).toBe('Damped oscillator copy');
  await rename('Changed');
  await menu('File', 'Save');
  await expect.poll(() => nameIn(path)).toBe('Changed');
  expect(await nameIn(copy)).toBe('Damped oscillator copy');

  await answer(join(folder, 'parts.csv'));
  await menu('File', 'Export', 'Bill of materials…');
  await page.getByRole('dialog', { name: 'Export BOM' }).getByRole('button', { name: 'CSV' }).click();
  await expect(page.getByRole('dialog', { name: 'Export BOM' })).toContainText('Saved parts.csv.');
  expect(await readFile(join(folder, 'parts.csv'), 'utf8')).toContain('TL072CDR');
});

test('lists supplied circuits and files under Open recent, and opens them from there', async () => {
  const recent = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.find((i) => i.label === 'File')!.submenu!.items.find((i) => i.label === 'Open recent')!.submenu!.items.filter((i) => i.type !== 'separator').map((i) => i.label));
  const path = await circuit('A && B', 'R&D.acsim');
  await start(path);
  await expect(name()).toHaveValue('A && B');
  await menu('File', 'Open…');
  const gallery = page.getByRole('dialog', { name: 'Open a circuit' });
  await gallery.getByLabel('Search circuits').fill('Lorenz attractor');
  await gallery.locator('.card button').first().click();
  await expect(name()).toHaveValue('Lorenz attractor');
  // A doubled & is how a menu shows one.
  await expect.poll(recent).toEqual(['Lorenz attractor', 'R&&D.acsim', 'Clear menu']);

  await menu('File', 'Open recent', 'R&&D.acsim');
  await expect(name()).toHaveValue('A && B');
  await expect(state()).toHaveText('Saved');
  await expect.poll(recent).toEqual(['R&&D.acsim', 'Lorenz attractor', 'Clear menu']);
  await menu('File', 'Open recent', 'Lorenz attractor');
  await expect(name()).toHaveValue('Lorenz attractor');

  // A file that has gone leaves the list.
  await rm(path);
  await app.evaluate(({ dialog }) => { dialog.showErrorBox = () => {}; });
  await menu('File', 'Open recent', 'R&&D.acsim');
  await expect.poll(recent).toEqual(['Lorenz attractor', 'Clear menu']);
  await menu('File', 'Open recent', 'Clear menu');
  await expect.poll(recent).toEqual(['Clear menu']);
});

test('makes a figure, and a second start opens its file in the same window', async () => {
  await start();
  await menu('File', 'Export', 'Picture or animation…');
  await page.getByRole('dialog', { name: 'Create figure' }).getByRole('button', { name: 'Render' }).click();
  await expect(page.getByRole('dialog', { name: 'Create figure' }).locator('img')).toBeVisible({ timeout: 20_000 });
  const path = await circuit('Second', 'second.acsim');
  await app.evaluate(({ app: a }, p) => { a.emit('second-instance', {}, ['app', p], '/'); }, pathToFileURL(path).href);
  await expect(name()).toHaveValue('Second');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('the page cannot reach the network or files the user did not choose', async () => {
  const path = await circuit('Private', 'private.acsim');
  await start();
  const said = await page.evaluate(async (p) => {
    const why = (e: Error) => `no: ${e.message}`;
    return [await fetch('https://example.com').then(() => 'yes', why), await window.acsDesktop!.read(p).then(() => 'yes', why), await window.acsDesktop!.write(p, '').then(() => 'yes', why)];
  }, path);
  for (const s of said) expect(s).toMatch(/^no: /);
  expect(await nameIn(path)).toBe('Private');
});
