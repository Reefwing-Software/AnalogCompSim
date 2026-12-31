import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import app from '../../package.json' with { type: 'json' };

const failures: string[] = [];
test.beforeEach(async ({ page }) => {
  failures.length = 0;
  page.on('pageerror', (e) => failures.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') failures.push(m.text()); });
  // The browser's own save dialog cannot be answered from a test, so files are downloaded unless a test puts a stand-in here.
  await page.addInitScript(() => { delete window.showSaveFilePicker; });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});
test.afterEach(() => { expect(failures).toEqual([]); });

const command = async (page: Page, text: string) => {
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search commands' }).fill(text);
  await page.keyboard.press('Enter');
};
/** Opens an example from the gallery. */
const example = async (page: Page, name: string) => {
  await page.keyboard.press('Control+o');
  const gallery = page.getByRole('dialog', { name: 'Open a circuit' });
  await gallery.getByLabel('Search circuits').fill(name);
  await gallery.locator('.card').filter({ has: page.getByText(name, { exact: true }) }).getByRole('button').first().click();
  await expect(gallery).toHaveCount(0);
};
const menu = async (page: Page, name: string, item: string | RegExp) => {
  await page.getByRole('banner').getByRole('button', { name, exact: true }).click();
  await page.getByRole('menu', { name }).getByRole('menuitem', { name: item }).click();
};
const startNew = (page: Page, what: 'block diagram' | 'circuit') => menu(page, 'File', `New ${what}`);
const exportAs = (page: Page, what: string) => menu(page, 'Export', new RegExp(`^${what}`));
const expectNoExport = async (page: Page, what: string, why = '') => {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const item = page.getByRole('menuitem', { name: new RegExp(`^${what}`) });
  await expect(item).toBeDisabled();
  await expect(item).toContainText(why);
  await page.keyboard.press('Escape');
};
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });

/** Saves a file and returns its contents. */
const saved = async (page: Page) => {
  await expect(page.getByRole('toolbar', { name: 'Simulation' })).toBeVisible(); // after a reload
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+Shift+s');
  return JSON.parse(await readFile(await (await download).path(), 'utf8'));
};

test('builds a circuit from an empty project and keeps it after a reload', async ({ page }) => {
  await startNew(page, 'block diagram');
  await page.getByTitle('Add source').click();
  await page.getByTitle('Add integrator').click();
  await command(page, 'select source 1');
  await command(page, 'connect source 1 to integrator 1');
  await expect(inspector(page)).toContainText('Source 1 to Integrator 1');
  await command(page, 'select integrator 1');
  await page.getByLabel('Gain (per second)').fill('450');
  await page.keyboard.press('Enter');
  await expect(inspector(page)).toContainText('22.1 kΩ');
  await page.getByRole('button', { name: 'Show in scope' }).click();
  const project = await saved(page);
  expect(project.wires).toEqual([{ from: 'source1', to: 'integrator1', port: 0 }]);
  expect(project.blocks[1].gain).toBe(450);
  await page.reload();
  expect(await saved(page)).toEqual(project);
});

test('moves, wires and deletes with the mouse, and undoes it', async ({ page }) => {
  await startNew(page, 'block diagram');
  await page.getByTitle('Add source').click();
  const canvas = page.getByLabel(/^Circuit diagram/), box = (await canvas.boundingBox())!;
  // One block, fitted: find it by clicking where the view is centred.
  await page.getByTitle('Add inverter').click();
  const before = await saved(page);
  const [a, b] = before.blocks as { x: number; y: number }[];
  // Two blocks, one above the other, fitted to the view. Work out the camera the same way the page does.
  const bar = (await page.locator('#bar').boundingBox())!.height;
  const area = { left: a.x - 60, right: a.x + 60, top: a.y - 40, bottom: b.y + 82 };
  const zoom = Math.min((box.width - 48) / (area.right - area.left), (box.height - 52 - bar) / (area.bottom - area.top), 1.9);
  const cy = (area.top + area.bottom) / 2 - (24 - bar - 28) / 2 / zoom;
  const at = (x: number, y: number) => [box.x + box.width / 2 + (x - a.x) * zoom, box.y + box.height / 2 + (y - cy) * zoom] as const;
  const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    await page.mouse.move(...to);
    await page.mouse.up();
  };

  await drag(at(a.x + 44, a.y), at(b.x - 44, b.y));
  expect((await saved(page)).wires).toEqual([{ from: 'source1', to: 'inverter1', port: 0 }]);

  await drag(at(b.x, b.y), at(b.x + 100, b.y));
  expect((await saved(page)).blocks[1].x).toBe(b.x + 100);

  await page.keyboard.press('Delete');
  const after = await saved(page);
  expect(after.blocks).toHaveLength(1);
  expect(after.wires).toHaveLength(0);

  for (let i = 0; i < 3; ++i) await page.getByRole('button', { name: 'Undo' }).click();
  expect(await saved(page)).toEqual(before);
  await page.getByRole('button', { name: 'Redo' }).click();
  expect((await saved(page)).wires).toHaveLength(1);
});

test('one slider drag is one undo step', async ({ page }) => {
  await command(page, 'select damping');
  const slider = page.getByRole('slider', { name: 'Value' });
  await slider.focus();
  for (let i = 0; i < 5; ++i) await page.keyboard.press('ArrowRight');
  await expect(inspector(page).getByRole('status')).toHaveText('0.17');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(inspector(page).getByRole('status')).toHaveText('0.12');
});

test('opens a block and shows its parts', async ({ page }) => {
  await command(page, 'open position');
  await expect(page.getByRole('button', { name: 'Back to diagram' }).first()).toBeVisible();
  await expect(inspector(page)).toContainText('100 nF, 5%');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Open block' })).toBeVisible();
});

test('explains a diagram that cannot run, and recovers', async ({ page }) => {
  await startNew(page, 'block diagram');
  await page.getByTitle('Add inverter').click();
  await page.getByTitle('Add inverter').click();
  await command(page, 'connect inverter 2 to inverter 1');
  await command(page, 'select inverter 1');
  await command(page, 'connect inverter 1 to inverter 2');
  await expect(page.getByRole('alert')).toContainText('A loop with no integrator');
  await expectNoExport(page, 'Picture or animation');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('refuses a bad file without losing the project', async ({ page }) => {
  const before = await saved(page);
  await page.getByLabel('Project file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"analogcompsim","version":1}') });
  await expect(page.getByRole('alert')).toContainText('the block list is missing');
  expect(await saved(page)).toEqual(before);
});

for (const [preset, size, type] of [['png', [1400, 1120], '\x89PNG'], ['ieee', [2100, 1800], '\x89PNG'], ['gif', [800, 640], 'GIF89a']] as const)
  test(`exports a ${preset} figure`, async ({ page }) => {
    await exportAs(page, 'Picture or animation');
    const dialog = page.getByRole('dialog', { name: 'Create figure' });
    await dialog.getByLabel('Figure preset').selectOption(preset);
    await dialog.getByRole('button', { name: 'Render' }).click();
    await expect(dialog.getByRole('status')).toContainText(`${size[0]} × ${size[1]} px`, { timeout: 30_000 });
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Save' }).click();
    const bytes = await readFile(await (await download).path());
    expect(bytes.toString('latin1', 0, type.length)).toBe(type);
    expect(bytes.length).toBeLessThan(25e6);
    // Save has taken the place of Render, which comes back when the preset changes. Rendering again gives the same picture.
    await expect(dialog.getByRole('button', { name: 'Render' })).toHaveCount(0);
    await dialog.getByLabel('Figure preset').selectOption(preset === 'png' ? 'ieee' : 'png');
    await expect(dialog.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await dialog.getByLabel('Figure preset').selectOption(preset);
    await dialog.getByRole('button', { name: 'Render' }).click();
    await expect(dialog.getByRole('status')).toContainText(' px,', { timeout: 30_000 });
    const second = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Save' }).click();
    expect((await readFile(await (await second).path())).equals(bytes)).toBe(true);
  });

for (const [width, height] of [[1360, 860], [1000, 620], [760, 560], [660, 520]])
  test(`fits a ${width} by ${height} window with nothing clipped`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const size = await page.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.scrollWidth]);
    expect(size).toEqual([height, width]);
    for (const name of ['Restart', 'Fit to screen', 'Share', 'Export', 'Components', 'Source']) await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
    expect((await page.getByRole('banner').boundingBox())!.height).toBeLessThan(70); // one row of buttons
    expect((await page.getByLabel('Scope traces').boundingBox())!.height).toBeGreaterThan(80);
  });

test('a phone-sized window scrolls down but not sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('shows that a slow figure is being made, and makes it even if a font never loads', async ({ page }) => {
  await example(page, 'Reflex shield');
  await page.evaluate(() => Object.defineProperty(document.fonts, 'ready', { value: new Promise(() => {}) }));
  await exportAs(page, 'Picture or animation');
  const dialog = page.getByRole('dialog', { name: 'Create figure' });
  await dialog.getByRole('button', { name: 'Render' }).click();
  await expect(dialog.getByRole('button', { name: 'Rendering…' })).toBeDisabled();
  await expect(dialog.getByRole('status')).toContainText(/Rendering… \d+%/);
  await expect(dialog.getByRole('status')).toContainText('1400 × 1120 px', { timeout: 30_000 });
  await expect(dialog.getByRole('img', { name: 'Preview of the figure' })).toBeInViewport();
  // Closing during the work stops it.
  await dialog.getByLabel('Figure preset').selectOption('ieee');
  await dialog.getByRole('button', { name: 'Render' }).click();
  await expect(dialog.getByRole('status')).toContainText(/Rendering… \d+%/);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
});

test('exports a schematic and a parts list for EasyEDA', async ({ page }) => {
  await exportAs(page, 'EasyEDA schematic');
  const dialog = page.getByRole('dialog', { name: 'Export to EasyEDA' });
  await expect(dialog.getByRole('list', { name: 'Before you order' })).toContainText('Hold the reset button');
  await expect(dialog.getByRole('region', { name: 'Parts list' })).toContainText('TL072CDR');
  const save = async (button: string) => {
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: button }).click();
    const file = await download;
    return [file.suggestedFilename(), await readFile(await file.path(), 'utf8')] as const;
  };
  const [name, schematic] = await save('Save schematic');
  expect(name).toBe('damped-oscillator-easyeda.json');
  expect(JSON.parse(schematic).schematics[0].dataStr.shape.length).toBeGreaterThan(50);
  const [listName, list] = await save('Save parts list');
  expect(listName).toBe('damped-oscillator-parts.csv');
  expect(list).toContain('C67473');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Reset holds the integrators while it is down, and one press is enough.
  const reset = page.getByRole('button', { name: 'Reset', exact: true }), held = page.getByText('Held at start values');
  await reset.hover();
  await page.mouse.down();
  await expect(held).toBeVisible();
  await page.mouse.up();
  await expect(held).toHaveCount(0);
  await reset.focus();
  await page.keyboard.down('Space');
  await expect(held).toBeVisible();
  await page.keyboard.up('Space');
  await expect(held).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible(); // the space bar did not pause it

  // A design with nothing to build cannot be exported.
  await startNew(page, 'block diagram');
  await expectNoExport(page, 'EasyEDA schematic');
});

test('runs a reflex circuit, works its button and changes a value', async ({ page }) => {
  await example(page, 'Reflex monostable');
  const button = inspector(page).getByRole('button', { name: 'Push button' });
  await button.dispatchEvent('pointerdown', { pointerId: 1 });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await button.dispatchEvent('pointerup', { pointerId: 1 });
  await expect(button).toHaveAttribute('aria-pressed', 'false');

  await command(page, 'select r2');
  await page.getByLabel('Resistance (kΩ)').fill('4.7');
  await page.keyboard.press('Enter');
  const project = await saved(page), value = () => project.schematic.parts.find((p: { id: string }) => p.id === 'R2').ohms;
  expect(value()).toBe(4700);
  await page.reload();
  expect(await saved(page)).toEqual(project);
});

test('clicking a logic input in the drawing changes it', async ({ page }) => {
  await example(page, 'Reflex bus');
  const freeze = inspector(page).getByRole('switch', { name: 'FREEZE' }), before = await freeze.getAttribute('aria-checked');
  // The drawing is centred, so look down its left side for the last of the six inputs.
  const box = (await page.getByLabel(/^Circuit diagram/).boundingBox())!;
  let changed = false;
  for (let x = box.x + box.width * 0.2; x < box.x + box.width * 0.35 && !changed; x += 8) {
    await page.mouse.click(x, box.y + box.height * 0.41);
    changed = await freeze.getAttribute('aria-checked') !== before;
  }
  expect(changed).toBe(true);
});

test('shows and saves a truth table', async ({ page }) => {
  await example(page, 'Reflex classification');
  await page.getByRole('button', { name: 'Truth table' }).click();
  const dialog = page.getByRole('dialog', { name: 'Truth table' });
  await expect(dialog.getByRole('row')).toHaveCount(17);
  await expect(dialog.getByRole('status')).toContainText('all 16 combinations of its 4 inputs');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save as CSV' }).click();
  expect((await readFile(await (await download).path(), 'utf8')).split('\n')[0]).toContain('D3,D2,D1,D0');
});

test('times an answer with typical and worst parts, and saves the traces', async ({ page }) => {
  // A photodiode, a comparator and two gates. The second gate is held low, so it has no answer to give.
  await page.getByLabel('Project file').setInputFiles({ name: 'light-sensor.acsim', mimeType: 'application/json', buffer: await readFile(new URL('./light-sensor.acsim', import.meta.url)) });
  await expect(inspector(page).getByRole('heading', { name: 'Light sensor' })).toBeVisible();
  await page.getByRole('button', { name: 'Delay', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delay' }), find = dialog.getByRole('button', { name: 'Find the worst case' });
  await dialog.getByLabel('Change').selectOption({ label: 'LIGHT' });
  await dialog.getByLabel('Time').selectOption('HELD');
  await find.click();
  await expect(dialog.getByRole('alert')).toContainText('HELD does not change for good');
  await dialog.getByLabel('Time').selectOption('EDGE');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await find.click();
  await expect(dialog.getByRole('status')).toContainText('results of a simulation', { timeout: 30_000 });
  const delays = (await dialog.locator('dd').allTextContents()).map(parseFloat);
  expect(delays).toHaveLength(4);
  const [typical, worst, soonest, random] = delays;
  expect(soonest).toBeLessThan(typical);
  expect(typical).toBeLessThan(worst);
  expect(random).toBeLessThan(worst);
  await expect(dialog.getByRole('img')).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save as CSV' }).click();
  expect((await readFile(await (await download).path(), 'utf8')).split('\n')[0]).toContain('EDGE (V) simulated worst case');
});

test('opens a Falstad file, and names a part it does not have', async ({ page }) => {
  const open = (text: string) => page.getByLabel('Project file').setInputFiles({ name: 'my_divider.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
  const divider = '$ 1 0.000005 10 50 5 43\nR 0 0 0 -32 0 0 40 5 0 0 0.5\nr 0 0 0 64 0 1000\nr 0 64 0 128 0 1000\ng 0 128 0 144 0 0\n';
  await open(divider);
  await expect(inspector(page).getByRole('heading', { name: 'my divider' })).toBeVisible();
  await open(`${divider}l 0 64 64 64 0 1 0\n`);
  await expect(page.getByRole('alert')).toContainText('does not have yet: inductor');
  await expect(inspector(page).getByRole('heading', { name: 'my divider' })).toBeVisible();
  await example(page, 'Leaky integrator');
  await expect(page.getByTitle('Add integrator')).toBeVisible();
});

test('a reflex circuit fits a small window and exports a figure', async ({ page }) => {
  await example(page, 'H-bridge driver');
  await page.setViewportSize({ width: 660, height: 520 });
  expect(await page.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.scrollWidth])).toEqual([520, 660]);
  await exportAs(page, 'Picture or animation');
  const dialog = page.getByRole('dialog', { name: 'Create figure' });
  await dialog.getByRole('button', { name: 'Render' }).click();
  await expect(dialog.getByRole('status')).toContainText('1400 × 1120 px', { timeout: 30_000 });
});

test('exports a reflex circuit for EasyEDA, or says why it cannot', async ({ page }) => {
  await example(page, 'PWM generator');
  await exportAs(page, 'EasyEDA schematic');
  const dialog = page.getByRole('dialog', { name: 'Export to EasyEDA' });
  await expect(dialog.getByRole('list', { name: 'Before you order' })).toContainText('Replace it with a MOSFET');
  await expect(dialog.getByRole('region', { name: 'Parts list' })).toContainText('TLC555CDR');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save schematic' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('pwm-generator-easyeda.json');
  expect(JSON.parse(await readFile(await file.path(), 'utf8')).schematics[0].dataStr.shape.length).toBeGreaterThan(40);
  await dialog.getByRole('button', { name: 'Close' }).click();

  await page.getByLabel('Project file').setInputFiles({ name: 'twelve.txt', mimeType: 'text/plain', buffer: Buffer.from('$ 1 0.000005 10 50 5 43\nR 0 0 0 -32 0 0 40 12 0 0 0.5\nr 0 0 0 64 0 1000\ng 0 64 0 80 0 0\n') });
  await expectNoExport(page, 'EasyEDA schematic', 'needs one supply from 3 V to 6 V. This circuit uses 12 V');
});

type SavedPart = { id: string; type: string; from: [number, number]; to: [number, number]; [key: string]: unknown };
const savedParts = async (page: Page): Promise<SavedPart[]> => (await saved(page)).schematic.parts;

test('draws a circuit from an empty one with the mouse, and undoes it', async ({ page }) => {
  await startNew(page, 'circuit');
  await expect(page.getByText('Choose a block or a part on the left to begin.')).toBeVisible();
  // A new part goes to the middle of the view.
  await page.getByTitle('Add resistor').click();
  const box = (await page.locator('#stage canvas').boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  const drag = async (from: [number, number], to: [number, number]) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2); await page.mouse.move(...to); await page.mouse.up(); };
  const [first] = await savedParts(page);
  await drag([x, y], [x - 240, y]);
  const [moved] = await savedParts(page), zoom = 240 / (first.from[0] - moved.from[0]);
  expect(moved.from[1]).toBe(first.from[1]);
  expect(Math.abs(moved.from[0] % 8)).toBe(0);
  // From its right end to an empty place: two wires with a corner.
  const right: [number, number] = [x + (moved.to[0] - (first.from[0] + 32)) * zoom, y];
  await drag(right, [right[0] + 64 * zoom, y + 32 * zoom]);
  const parts = await savedParts(page), wires = parts.filter((p) => p.type === 'wire');
  expect(wires).toHaveLength(2);
  expect(wires.flatMap((w) => [w.from, w.to])).toContainEqual(moved.to);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await savedParts(page)).toEqual([moved]);
  // The Wire tool starts anywhere, and Escape leaves it.
  await page.getByRole('button', { name: 'Wire', exact: true }).click();
  await drag([x + 80, y - 40], [x + 80 + 40 * zoom, y - 40]);
  expect((await savedParts(page)).filter((p) => p.type === 'wire')).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Wire', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('builds and runs a circuit from the keyboard', async ({ page }) => {
  await command(page, 'new empty circuit');
  for (const part of ['supply', 'resistor', 'capacitor', 'ground']) await command(page, `add ${part}`);
  await expect(inspector(page).getByRole('heading', { name: 'GND1' })).toBeVisible();
  await command(page, 'connect gnd1 to c1 end 2');
  await command(page, 'select r1');
  await command(page, 'connect r1 end 1 to v1');
  await command(page, 'select r1');
  await command(page, 'connect r1 end 2 to c1 end 1');
  await command(page, 'select c1');
  await inspector(page).getByRole('button', { name: 'Show in scope' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(inspector(page).getByText('+5.00 V across it')).toBeVisible();
  // R turns the selected part, and Delete removes it.
  const before = await savedParts(page), turnedFrom = before.find((p) => p.id === 'C1')!;
  await page.keyboard.press('r');
  const after = (await savedParts(page)).find((p) => p.id === 'C1')!;
  expect(after.from[1]).toBe(after.to[1]);
  expect(turnedFrom.from[0]).toBe(turnedFrom.to[0]);
  await expect(inspector(page).getByText('+5.00 V across it')).toBeVisible();
  await page.keyboard.press('Delete');
  expect((await savedParts(page)).some((p) => p.id === 'C1')).toBe(false);
});

test('replaces the transistor of the PWM generator with a MOSFET and exports it', async ({ page }) => {
  await example(page, 'PWM generator');
  await command(page, 'select q1');
  await inspector(page).getByRole('button', { name: 'Use a MOSFET' }).click();
  await expect(inspector(page).getByLabel('Threshold (V)')).toHaveValue('1.05');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect((await savedParts(page)).find((p) => p.id === 'Q1')).toMatchObject({ type: 'mosfet', pChannel: false });
  await inspector(page).getByRole('button', { name: 'Whole circuit' }).click();
  await exportAs(page, 'EasyEDA schematic');
  await expect(page.getByRole('dialog', { name: 'Export to EasyEDA' }).getByRole('region', { name: 'Parts list' })).toContainText('AO3400A');
});

test('changes the timing parts of the one-shot', async ({ page }) => {
  await example(page, 'Reflex monostable');
  const parts = await savedParts(page), id = (test: (p: SavedPart) => boolean) => parts.find(test)!.id;
  await command(page, `select ${id((p) => p.type === 'capacitor' && (p.farads as number) > 5e-6)}`);
  await inspector(page).getByLabel('Capacitance (µF)').fill('0.1');
  await page.keyboard.press('Enter');
  await expect(inspector(page).getByLabel('Capacitance (nF)')).toHaveValue('100');
  await command(page, 'select r2');
  await inspector(page).getByLabel('Resistance (kΩ)').fill('100');
  await page.keyboard.press('Enter');
  await inspector(page).getByRole('button', { name: 'Whole circuit' }).click();
  await exportAs(page, 'EasyEDA schematic');
  await expect(page.getByRole('dialog', { name: 'Export to EasyEDA' })).not.toContainText('150 mA');
});

for (const shield of ['Reflex shield', 'Compact reflex shield', 'Reflex shield with motor drivers']) test(`works a sensor of the ${shield.toLowerCase()} and exports it as one board`, async ({ page }) => {
  await example(page, shield);
  // A reflex lasts half a second, so the view starts faster and longer than for the other circuits.
  await expect(page.getByLabel('Time shown')).toHaveValue('1');
  const canvas = page.getByLabel(/^Circuit diagram/), sensor = inspector(page).getByRole('button', { name: 'SENSOR_2' });
  // The sensors are the first controls, above the sixteen DIP switches.
  await expect(inspector(page).locator('.switches button').first()).toContainText('SENSOR_1');
  await sensor.dispatchEvent('pointerdown', { pointerId: 1 });
  await expect(sensor).toHaveAttribute('aria-pressed', 'true');
  await sensor.dispatchEvent('pointerup', { pointerId: 1 });
  await expect(canvas).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await exportAs(page, 'EasyEDA schematic');
  const dialog = page.getByRole('dialog', { name: 'Export to EasyEDA' });
  await expect(dialog.getByRole('list', { name: 'Before you order' })).toContainText('SENSOR_1, SENSOR_2, SENSOR_3 and SENSOR_4 connect to the headers J1, J2, J3 and J4.');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save schematic' }).click();
  expect((await download).suggestedFilename()).toBe(`${shield.toLowerCase().replaceAll(' ', '-')}-easyeda.json`);

  await page.keyboard.press('Escape');
  await example(page, 'Reflex monostable');
  await expect(page.getByLabel('Time shown')).toHaveValue('0.04');
});

test('puts words on a drawing and moves a switch off the board', async ({ page }) => {
  await startNew(page, 'circuit');
  await page.getByTitle('Add text', { exact: true }).click();
  await inspector(page).getByLabel('Words').fill('Whisker input');
  await page.keyboard.press('Enter');
  await inspector(page).getByLabel('Size').fill('24');
  await page.keyboard.press('Enter');
  await expect(inspector(page).getByRole('heading', { name: 'Whisker input' })).toBeVisible();
  await page.getByTitle('Add button', { exact: true }).click();
  await inspector(page).getByLabel('On the board').selectOption({ label: 'A connector' });
  const parts = await savedParts(page);
  expect(parts.find((p) => p.type === 'text')).toMatchObject({ text: 'Whisker input', size: 24 });
  expect(parts.find((p) => p.type === 'switch')).toMatchObject({ momentary: true, offBoard: true });
  await page.reload();
  expect(await savedParts(page)).toEqual(parts);
});

test('runs the rhythm generator slowly enough to see, and exports it', async ({ page }) => {
  await example(page, 'Rhythm generator');
  await expect(page.getByLabel('Time shown')).toHaveValue('2');
  await expect(page.getByLabel('Simulation speed')).toHaveValue('0.5');
  await expect(inspector(page).getByLabel('Balance')).toBeVisible();
  await exportAs(page, 'EasyEDA schematic');
  const dialog = page.getByRole('dialog', { name: 'Export to EasyEDA' }), download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save schematic' }).click();
  expect((await download).suggestedFilename()).toBe('rhythm-generator-easyeda.json');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The view of a slow circuit does not stay for the next one.
  await example(page, 'Reflex monostable');
  await expect(page.getByLabel('Time shown')).toHaveValue('0.04');
});

test('adds an op amp and exchanges its inputs', async ({ page }) => {
  await example(page, 'Spiking neuron');
  await page.getByTitle('Add op amp').click();
  await expect(inspector(page).getByRole('heading', { name: 'U3' })).toBeVisible();
  await inspector(page).getByRole('button', { name: 'Flip' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(inspector(page)).toContainText('Half of an MCP6002');
});

test('reads another letter after a click on its pixels', async ({ page }) => {
  await example(page, 'Letter reader');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(inspector(page)).toContainText('Op amp');
  await example(page, 'Steering crossbar');
  await inspector(page).getByLabel('Wall left').fill('1');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await exportAs(page, 'EasyEDA schematic');
  await expect(page.getByRole('dialog', { name: 'Export to EasyEDA' })).toContainText('MCP6002');
});

test('computes XOR, recalls a picture and learns', async ({ page }) => {
  await example(page, 'XOR network');
  await inspector(page).getByRole('switch', { name: /^B/ }).click();
  await inspector(page).getByLabel('Threshold').fill('0.75');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await example(page, 'Hopfield memory');
  await inspector(page).getByRole('switch', { name: /^Pixel 1/ }).click();
  await expect(inspector(page).getByRole('switch', { name: /^Pixel 1/ })).toContainText('Open');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await exportAs(page, 'EasyEDA schematic');
  await expect(page.getByRole('dialog', { name: 'Export to EasyEDA' })).toContainText('MCP6002');
  await page.keyboard.press('Escape');
  await example(page, 'Learning neuron');
  await expect(inspector(page)).toContainText('Multiplier chips');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('finds an edge, fires in bursts and senses motion', async ({ page }) => {
  await example(page, 'Lateral inhibition');
  const light = inspector(page).getByRole('switch', { name: /^LIGHT_3/ });
  await light.click();
  await expect(light).toBeChecked();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await example(page, 'Hindmarsh-Rose neuron');
  await expect(inspector(page)).toContainText('Multiplier chips');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await example(page, 'Motion detector');
  await inspector(page).getByLabel('Direction').fill('0.1');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await exportAs(page, 'EasyEDA schematic');
  await expect(page.getByRole('dialog', { name: 'Export to EasyEDA' })).toContainText('AD633');
});

test('opens the classic problems, and works a pump and a dial', async ({ page }) => {
  for (const name of ['Falling object', 'Bouncing ball', 'Car suspension', 'Groundwater', 'Three-dial computer']) {
    await example(page, name);
    await expect(inspector(page).getByRole('heading', { name })).toBeVisible();
    await expect(page.getByLabel('Time shown')).not.toHaveValue('');
    await expect(page.getByRole('alert')).toHaveCount(0);
    if (name === 'Groundwater') {
      const pump = inspector(page).getByRole('switch', { name: 'Second pump' });
      await pump.click();
      await expect(pump).toBeChecked();
    }
    if (name === 'Car suspension') {
      await exportAs(page, 'EasyEDA schematic');
      await expect(page.getByRole('dialog', { name: 'Export to EasyEDA' })).toContainText('two supplies: ±12 V for the blocks, and 5 V for the rest');
      await page.keyboard.press('Escape');
    }
  }
  await inspector(page).getByLabel('Answer').fill('0.3');
  await expect(page.getByRole('row', { name: /^ANSWER/ })).toContainText('1.5 V');
});

test('shows the Lorenz attractor in the X-Y view and opens a multiplier', async ({ page }) => {
  await example(page, 'Lorenz attractor');
  await expect(page.getByRole('button', { name: 'X-Y' })).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector(page)).toContainText('The multipliers are AD633.');
  await page.getByTitle('Add multiplier').click();
  await expect(inspector(page).getByRole('heading', { name: 'Multiplier 1' })).toBeVisible();
  await inspector(page).getByRole('button', { name: 'Open block' }).click();
  await expect(inspector(page)).toContainText('AD633 multiplier');
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The view of this example does not stay for the next one.
  await example(page, 'Damped oscillator');
  await expect(page.getByRole('button', { name: 'X-Y' })).toHaveAttribute('aria-pressed', 'false');
});

test('changes the temperature and noise, and shows the error they cause', async ({ page }) => {
  await page.getByRole('button', { name: 'Error', exact: true }).click();
  await expect(page.getByRole('button', { name: 'X-Y' })).toBeDisabled();
  await inspector(page).getByLabel('Temperature (°C)').fill('60');
  await page.keyboard.press('Enter');
  await inspector(page).getByLabel('Noise').selectOption('1000 times real');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(inspector(page).getByLabel('Noise')).toHaveValue('0');
  await expect(inspector(page).getByLabel('Temperature (°C)')).toHaveValue('60');
  // The example opens in the error view, and the next one does not.
  await example(page, 'Integrator drift');
  await expect(page.getByRole('button', { name: 'Error', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector(page).getByLabel('Temperature (°C)')).toHaveValue('45');
  await example(page, 'Damped oscillator');
  await expect(page.getByRole('button', { name: 'Both' })).toHaveAttribute('aria-pressed', 'true');
  // A drawn circuit has noise but no temperature.
  await example(page, 'Spiking neuron');
  await expect(inspector(page).getByLabel('Noise')).toBeVisible();
  await expect(inspector(page).getByLabel('Temperature (°C)')).toHaveCount(0);
});

test('mixes blocks and components in one design', async ({ page }) => {
  await example(page, 'Damped oscillator');
  const add = page.getByRole('navigation', { name: 'Add' }), before = (await saved(page)).blocks.length;
  await add.getByRole('button', { name: 'LED' }).click();
  // The diagram is now a drawn circuit with the same blocks and one LED.
  const parts = await savedParts(page);
  expect(parts.filter((p) => p.type === 'block')).toHaveLength(before);
  expect(parts.filter((p) => p.type === 'led')).toHaveLength(1);
  await page.getByLabel('Colour').selectOption({ label: 'Blue' });
  expect((await savedParts(page)).find((p) => p.type === 'led')).toMatchObject({ colour: 'blue' });
  await add.getByRole('button', { name: 'PNP' }).click();
  expect((await savedParts(page)).find((p) => p.type === 'transistor')).toMatchObject({ pnp: true });
  await add.getByRole('button', { name: 'Inverter' }).click();
  expect((await savedParts(page)).filter((p) => p.type === 'block')).toHaveLength(before + 1);
  for (let i = 0; i < 4; ++i) await page.getByRole('button', { name: 'Undo' }).click();
  expect((await saved(page)).blocks).toHaveLength(before);

  // The example runs, compares both levels and exports.
  await example(page, 'Drive level lamps');
  await page.getByRole('button', { name: 'Both' }).click();
  await expect(page.getByRole('button', { name: 'Both' })).toHaveAttribute('aria-pressed', 'true');
  await exportAs(page, 'EasyEDA schematic');
  const dialog = page.getByRole('dialog', { name: 'Export to EasyEDA' }), file = page.waitForEvent('download');
  await expect(dialog.getByRole('row', { name: /Yellow LED/ })).toContainText('C2287');
  await expect(dialog.getByRole('row', { name: /TL072CDR/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save schematic' }).click();
  expect(JSON.parse(await readFile(await (await file).path(), 'utf8')).schematics[0].dataStr.shape.length).toBeGreaterThan(80);
});

test('shows the components behind a line of the parts list', async ({ page }) => {
  await example(page, 'Drive level lamps');
  await inspector(page).getByRole('button', { name: 'LED, details' }).click();
  const leds = page.getByRole('dialog', { name: 'LED' });
  await expect(leds.getByRole('region')).toHaveCount(3);
  await expect(leds.getByRole('region', { name: 'KT-0603R' })).toContainText('C2286');
  // A use selects its part in the drawing.
  await leds.getByTitle('Select D2').click();
  await expect(leds).toHaveCount(0);
  await expect(inspector(page).getByRole('heading', { name: 'D2' })).toBeVisible();
  await inspector(page).getByRole('button', { name: 'Part details' }).click();
  await expect(page.getByRole('dialog', { name: 'D2' }).getByRole('region')).toHaveCount(1);
  await page.keyboard.press('Escape');

  // The lists of a block diagram and of one block.
  await example(page, 'Lorenz attractor');
  await inspector(page).getByRole('button', { name: 'Multiplier chips, details' }).click();
  const chips = page.getByRole('dialog', { name: 'Multiplier chips' });
  await expect(chips).toContainText('AD633JRZ-R7');
  await chips.getByTitle(/^Select/).first().click();
  await inspector(page).getByRole('button', { name: 'U1, details' }).click();
  await expect(page.getByRole('dialog').getByRole('region')).toHaveCount(1);
});

test('exports the bill of materials as CSV, text and PDF', async ({ page }) => {
  await example(page, 'Damped oscillator');
  await exportAs(page, 'Bill of materials');
  const dialog = page.getByRole('dialog', { name: 'Export BOM' });
  const save = async (kind: string) => { const file = page.waitForEvent('download'); await dialog.getByRole('button', { name: `Save ${kind}` }).click(); const f = await file; return [f.suggestedFilename(), await readFile(await f.path(), 'utf8')]; };
  const [csvName, csv] = await save('CSV'), [textName, text] = await save('text'), [pdfName, pdf] = await save('PDF');
  expect([csvName, textName, pdfName].map((n) => n.replace(/^.*-bom/, ''))).toEqual(['.csv', '.txt', '.pdf']);
  for (const content of [csv, text, pdf]) expect(content).toContain('C67473');
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  await expect(dialog.getByRole('status')).toHaveText(`Saved ${pdfName}.`);
});

test('keeps circuits in the browser, and opens and deletes them', async ({ page }) => {
  const state = page.locator('.state'), gallery = page.getByRole('dialog', { name: 'Open a circuit' });
  await expect(state).toHaveText('Not saved');
  await page.getByLabel('Circuit name').fill('My oscillator');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+s');
  await expect(state).toHaveText('Saved');
  await page.reload();
  await expect(state).toHaveText('Saved');
  await command(page, 'select damping');
  await page.getByRole('slider', { name: 'Value' }).press('ArrowRight');
  await expect(state).toHaveText('Edited');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(state).toHaveText('Saved');
  await example(page, 'Leaky integrator');
  await page.keyboard.press('Control+s');
  await expect(state).toHaveText('Saved');

  await example(page, 'Reflex bus');
  await expect(state).toHaveText('Not saved');
  await page.keyboard.press('Control+o');
  await expect(gallery.locator('.card')).toHaveCount(2);
  await gallery.getByRole('button', { name: 'Delete Leaky integrator' }).click();
  await expect(gallery.locator('.card')).toHaveCount(1);
  await gallery.locator('.card button').first().click();
  await expect(page.getByLabel('Circuit name')).toHaveValue('My oscillator');
  await expect(state).toHaveText('Saved');
});

test('says what Save and Save as file did, for an opened file without changes and for a new circuit', async ({ page }) => {
  const said = page.locator('#messages').getByRole('status');
  await page.getByLabel('Project file').setInputFiles('web/e2e/light-sensor.acsim');
  await expect(page.getByLabel('Circuit name')).toHaveValue('Light sensor');
  await menu(page, 'File', /^Save (Ctrl|⌘)/);
  await expect(said).toHaveText('Saved Light sensor in this browser. To find it, use File, Open.');
  // A second save changes nothing else on the page, so it must answer again.
  const first = await said.locator('p').elementHandle();
  await menu(page, 'File', /^Save (Ctrl|⌘)/);
  await expect.poll(() => first!.evaluate((p) => p.isConnected)).toBe(false);
  await expect(said).toContainText('Saved Light sensor');
  const download = page.waitForEvent('download');
  await menu(page, 'File', /^Save as file/);
  expect((await download).suggestedFilename()).toBe('light-sensor.acsim');
  await expect(said).toHaveText("Sent light-sensor.acsim to your browser's downloads.");

  await startNew(page, 'circuit');
  await expect(said).toBeEmpty();
  await menu(page, 'File', /^Save (Ctrl|⌘)/);
  await expect(said).toHaveText('Saved Untitled in this browser. To find it, use File, Open.');
  await expect(said).toBeEmpty({ timeout: 10_000 });
});

test('says so when Save could not', async ({ page }) => {
  const said = page.locator('#messages').getByRole('status');
  await menu(page, 'File', /^Save (Ctrl|⌘)/);
  await expect(said).toContainText('Saved Damped oscillator in this browser.');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('', 'QuotaExceededError'); }; });
  await menu(page, 'File', /^Save (Ctrl|⌘)/);
  await expect(page.getByRole('alert')).toContainText('There is no room to keep the circuit in this browser. Use File, Save as file.');
  await expect(said).toBeEmpty();
});

test('Save as file and Save a copy ask where, if the browser can', async ({ page }) => {
  const said = page.locator('#messages').getByRole('status'), downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  const answer = (how: 'choose' | 'cancel' | 'refuse' | 'fail') => page.evaluate((h) => {
    const w = window as typeof window & { asked?: unknown; written?: string };
    w.showSaveFilePicker = async (options) => {
      w.asked = options;
      if (h === 'cancel') throw new DOMException('', 'AbortError');
      if (h === 'refuse') throw new DOMException('', 'SecurityError');
      return { name: 'mine.acsim', createWritable: async () => { if (h === 'fail') throw new DOMException('', 'NotAllowedError'); return { write: async (b: Blob) => { w.written = await b.text(); }, close: async () => {} }; } } as unknown as FileSystemFileHandle;
    };
  }, how);
  await answer('cancel');
  await menu(page, 'File', /^Save as file/);
  await expect.poll(() => page.evaluate(() => (window as typeof window & { asked?: object }).asked)).toMatchObject({ suggestedName: 'damped-oscillator.acsim', startIn: 'downloads' });
  await expect(said).toBeEmpty();
  await answer('choose');
  await menu(page, 'File', /^Save as file/);
  await expect(said).toHaveText('Saved mine.acsim.');
  const written = async () => JSON.parse(await page.evaluate(() => (window as typeof window & { written?: string }).written!)).name;
  expect(await written()).toBe('Damped oscillator');
  // A copy asks too. It leaves the original open and as it was.
  await menu(page, 'File', 'Save a copy');
  await expect(said).toHaveText('Saved mine.acsim. The original stays open.');
  expect(await written()).toBe('Damped oscillator copy');
  expect(await page.evaluate(() => (window as typeof window & { asked?: object }).asked)).toMatchObject({ suggestedName: 'damped-oscillator-copy.acsim', startIn: 'downloads' });
  await expect(page.getByLabel('Circuit name')).toHaveValue('Damped oscillator');
  await expect(page.locator('.state')).toHaveText('Not saved');
  await answer('fail');
  await menu(page, 'File', /^Save as file/);
  await expect(page.getByRole('alert')).toContainText('The file was not saved.');
  await expect(said).toBeEmpty();
  expect(downloads).toEqual([]);
  await answer('refuse');
  await menu(page, 'File', /^Save as file/);
  await expect.poll(() => downloads).toEqual(['damped-oscillator.acsim']);
  await menu(page, 'File', 'Save a copy');
  await expect.poll(() => downloads).toEqual(['damped-oscillator.acsim', 'damped-oscillator-copy.acsim']);
  await expect(said).toHaveText("Sent damped-oscillator-copy.acsim to your browser's downloads. The original stays open.");
});

test('opens the gallery again at once after it closes', async ({ page }) => {
  const gallery = page.getByRole('dialog', { name: 'Open a circuit' });
  await page.keyboard.press('Control+o');
  await expect(gallery).toBeVisible();
  // The browser reports the closing of a dialog a moment later. A shortcut pressed before that must still count.
  await page.evaluate(async () => {
    document.querySelector<HTMLElement>('dialog .card button')!.click();
    await Promise.resolve();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true }));
    await new Promise((done) => setTimeout(done, 200));
  });
  await expect(gallery).toBeVisible();
});

test('lists the circuits opened last, the supplied ones included', async ({ page }) => {
  const name = page.getByLabel('Circuit name'), list = page.getByRole('menu', { name: 'Open recent' });
  const items = async () => { await menu(page, 'File', 'Open recent'); return list.getByRole('menuitem').allTextContents(); };
  expect(await items()).toEqual(['Clear menu']);
  await expect(list.getByRole('menuitem')).toBeDisabled();
  await page.keyboard.press('Escape');

  await example(page, 'Leaky integrator');
  await example(page, 'Reflex bus');
  await example(page, 'Lorenz attractor');
  await example(page, 'Leaky integrator');
  await page.reload();
  expect(await items()).toEqual(['Leaky integrator', 'Lorenz attractor', 'Reflex bus', 'Clear menu']);
  await list.getByRole('menuitem', { name: 'Reflex bus' }).click();
  await expect(name).toHaveValue('Reflex bus');
  await expect(list).toHaveCount(0);

  // A circuit that is kept under the name of an example can be told from it, and leaves the list when it is deleted.
  await page.keyboard.press('Control+s');
  expect(await items()).toEqual(['Reflex bus (my circuits)', 'Reflex bus (example)', 'Leaky integrator', 'Lorenz attractor', 'Clear menu']);
  await list.getByRole('menuitem', { name: 'Reflex bus (my circuits)' }).click();
  await expect(page.locator('.state')).toHaveText('Saved');
  await page.keyboard.press('Control+o');
  await page.getByRole('button', { name: 'Delete Reflex bus' }).click();
  await page.getByRole('dialog', { name: 'Open a circuit' }).getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.state')).toHaveText('Not saved');
  expect(await items()).toEqual(['Reflex bus', 'Leaky integrator', 'Lorenz attractor', 'Clear menu']);
  await page.keyboard.press('Escape');

  // By keyboard: into the menu beside the item, out again, and in to clear it.
  await page.getByRole('banner').getByRole('button', { name: 'File', exact: true }).press('Enter');
  const item = page.getByRole('menuitem', { name: 'Open recent' });
  while (!await item.evaluate((el) => el === document.activeElement)) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(list.getByRole('menuitem', { name: 'Reflex bus' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(item).toBeFocused();
  await expect(list).toHaveCount(0);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect(list.getByRole('menuitem', { name: 'Clear menu' })).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await items()).toEqual(['Clear menu']);
});

test('shares a circuit as a file that opens again', async ({ page }) => {
  const before = await saved(page);
  await page.getByRole('button', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share this circuit' }), download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save file' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('damped-oscillator.acsim');
  await expect(dialog.getByRole('status')).toHaveText('Saved damped-oscillator.acsim.');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await startNew(page, 'circuit');
  await page.getByLabel('Project file').setInputFiles({ name: file.suggestedFilename(), mimeType: '', buffer: await readFile(await file.path()) });
  await expect(page.getByLabel('Circuit name')).toHaveValue('Damped oscillator');
  expect(await saved(page)).toEqual(before);
});

test('the about box links to the maker, the book, the source and the privacy policy', async ({ page }) => {
  await expect(page.getByRole('banner').getByText('Preview', { exact: true })).toBeVisible();
  await menu(page, 'Help', 'About AnalogCompSim');
  await expect(page.getByRole('dialog', { name: 'About AnalogCompSim' })).toContainText('Reefwing Software is a trading name of Kintarla Pty Ltd.');
  await expect(page.locator('.about .hero')).toContainText(`Version ${app.version}`);
  const links = await page.getByRole('dialog', { name: 'About AnalogCompSim' }).getByRole('link').evaluateAll((list) => list.map((a) => (a as HTMLAnchorElement).href));
  expect(links).toEqual(expect.arrayContaining(['https://www.reefwing.com.au/', 'https://nostarch.com/embedded-ai', 'https://github.com/Reefwing-Software/AnalogCompSim', 'https://www.reefwing.com.au/?page_id=1497']));
});

test('the help page explains the simulation, its accuracy and its sources', async ({ page }) => {
  await menu(page, 'Help', 'How it works and how accurate it is');
  const help = page.getByRole('dialog', { name: 'How it works and how accurate it is' });
  await expect(help.getByRole('heading', { level: 3 })).toHaveText(['How it works', 'How well the engine solves a circuit', 'What to expect from a real board', 'What is left out', 'Credits', 'References']);
  await expect(help.getByRole('region', { name: 'Help text' })).toBeFocused();
  const links = await help.getByRole('link').evaluateAll((list) => list.map((a) => (a as HTMLAnchorElement).href));
  expect(links).toEqual(expect.arrayContaining(['https://ngspice.sourceforge.io/', 'https://www.falstad.com/circuit/']));
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  // The search and the about box lead to it too.
  await command(page, 'how accurate');
  await expect(help).toBeVisible();
  await page.keyboard.press('Escape');
  await menu(page, 'Help', 'About AnalogCompSim');
  await page.getByRole('button', { name: 'How the simulation works' }).click();
  await expect(help).toBeVisible();
});

const tutorial = (page: Page) => page.getByRole('region', { name: 'Tutorial' });
const next = (page: Page) => tutorial(page).getByRole('button', { name: 'Next' }).click();

test('the tutorial follows a new user through a first circuit', async ({ page }) => {
  await menu(page, 'Help', 'Getting started tutorial');
  const guide = tutorial(page), canvas = page.getByLabel(/^Circuit diagram/);
  await expect(guide).toContainText('You can go back to Damped oscillator');
  await guide.getByRole('button', { name: 'Start' }).click();
  /** Where a point of the diagram is on the screen, once the view is fitted. The camera is worked out the same way the page does. */
  const view = async () => {
    const { blocks } = await saved(page) as { blocks: { x: number; y: number }[] };
    await page.getByRole('button', { name: 'Fit to screen' }).click();
    const box = (await canvas.boundingBox())!, bar = (await page.locator('#bar').boundingBox())!.height, xs = blocks.map((b) => b.x), ys = blocks.map((b) => b.y);
    const [l, r, t, b] = [Math.min(...xs) - 60, Math.max(...xs) + 60, Math.min(...ys) - 40, Math.max(...ys) + 82];
    const zoom = Math.min((box.width - 48) / (r - l), (box.height - 52 - bar) / (b - t), 1.9), cx = (l + r) / 2, cy = (t + b) / 2 - (24 - bar - 28) / 2 / zoom;
    return { blocks, at: (x: number, y: number) => [box.x + box.width / 2 + (x - cx) * zoom, box.y + box.height / 2 + (y - cy) * zoom] as [number, number] };
  };
  const drag = async (from: [number, number], to: [number, number]) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2); await page.mouse.move(...to); await page.mouse.up(); };
  const done = async (step: number) => { await expect(guide).toContainText(`Step ${step} of 10`); await expect(guide.getByLabel('Done')).toBeVisible(); };

  await expect(page.locator('[data-guide]')).toHaveAttribute('title', 'Add source');
  await expect(guide.getByRole('button', { name: 'Next' })).toHaveCount(0);
  await page.getByTitle('Add source').click();
  await done(1);
  await expect(page.locator('[data-guide]')).toHaveCount(0);
  await next(page);
  await expect(page.locator('[data-guide]')).toContainText('Shape');
  await inspector(page).getByLabel('Shape').selectOption('Sine');
  await done(2);
  await next(page);
  await page.getByTitle('Add integrator').click();
  await done(3);
  await next(page);
  let v = await view(), [s, i] = v.blocks;
  await drag(v.at(i.x, i.y), v.at(s.x + 200, s.y));
  await done(4);
  await next(page);
  v = await view(); [s, i] = v.blocks;
  await drag(v.at(s.x + 44, s.y), v.at(i.x - 44, i.y));
  await done(5);
  await next(page);
  v = await view(); [s, i] = v.blocks;
  for (const b of [s, i]) {
    await page.mouse.click(...v.at(b.x, b.y));
    await inspector(page).getByRole('button', { name: 'Show in scope' }).click();
  }
  await done(6);
  await next(page);
  await page.getByLabel('Gain (per second)').fill('314');
  await page.keyboard.press('Enter');
  await done(7);
  await next(page);
  await page.getByLabel('Start value (V)').fill('5');
  await page.keyboard.press('Enter');
  await done(8);
  // The text says that the output is a wave of 5 V around zero. At 20 ms a second, two cycles take 2 s.
  const row = page.locator('.measures tr').filter({ hasText: 'Integrator 1' });
  await expect(row).toContainText('50 Hz', { timeout: 10_000 });
  await expect(row).toContainText(/10(\.\d)? V/);
  await next(page);
  await page.getByRole('button', { name: 'Vary parts' }).click();
  await done(9);
  await next(page);
  v = await view(); i = v.blocks[1];
  await page.mouse.dblclick(...v.at(i.x, i.y));
  await done(10);
  await next(page);
  await expect(guide).toContainText('You have built and tested a circuit');
  await guide.getByRole('button', { name: 'Keep this circuit' }).click();
  await expect(guide).toHaveCount(0);
  await expect(page.getByLabel('Circuit name')).toHaveValue('Tutorial');
});

test('the tutorial can do its steps itself, and gives back the circuit from before', async ({ page }) => {
  await page.keyboard.press('Control+s');
  await page.getByLabel('Circuit name').fill('Mine');
  await page.keyboard.press('Enter');
  await expect(page.locator('.state')).toHaveText('Edited');
  const before = await saved(page), guide = tutorial(page);
  await command(page, 'tutorial');
  await guide.getByRole('button', { name: 'Start' }).press('Enter');
  for (let n = 0; n < 10; ++n) {
    await guide.getByRole('button', { name: 'Do it for me' }).press('Enter');
    await guide.getByRole('button', { name: 'Next' }).press('Enter');
  }
  await guide.getByRole('button', { name: 'Go back' }).click();
  await expect(guide).toHaveCount(0);
  // Its unsaved change still counts as unsaved, and Save still replaces the same circuit.
  await expect(page.locator('.state')).toHaveText('Edited');
  expect(await saved(page)).toEqual(before);
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+o');
  await expect(page.getByRole('dialog', { name: 'Open a circuit' }).locator('.card').filter({ hasText: 'Mine' })).toHaveCount(1);
});

test('the tutorial can be left early, and says so when its circuit is gone', async ({ page }) => {
  await menu(page, 'Help', 'Getting started tutorial');
  const guide = tutorial(page), auto = guide.getByRole('button', { name: 'Do it for me' });
  await guide.getByRole('button', { name: 'Start' }).click();
  await auto.click();
  await next(page);
  await example(page, 'Lorenz attractor');
  await expect(guide).toContainText('no longer on the diagram');
  await guide.getByRole('button', { name: 'Start again' }).click();
  await expect(guide).toContainText('Step 1 of 10');
  await auto.click();
  await guide.getByRole('button', { name: 'Close the tutorial' }).click();
  await guide.getByRole('button', { name: 'Continue the tutorial' }).click();
  await expect(guide).toContainText('Step 2 of 10');
  await guide.getByRole('button', { name: 'Close the tutorial' }).click();
  await guide.getByRole('button', { name: 'Go back' }).click();
  await expect(page.getByLabel('Circuit name')).toHaveValue('Damped oscillator');
});

test('the side panels can be dragged wider, and the parts list then has more on each row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const list = page.getByRole('navigation', { name: 'Add' }), left = page.getByRole('separator', { name: 'Width of the parts list' }), right = page.getByRole('separator', { name: 'Width of the inspector' });
  const width = async (of: typeof list) => Math.round((await of.boundingBox())!.width);
  const columns = async () => new Set(await list.getByRole('region', { name: 'Blocks' }).getByRole('button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().left))).size;
  const drag = async (line: typeof list, by: number) => {
    const b = (await line.boundingBox())!, x = b.x + b.width / 2, y = b.y + 300;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + by / 2, y); await page.mouse.move(x + by, y); await page.mouse.up();
  };
  expect([await width(list), await columns()]).toEqual([184, 1]);
  await drag(left, 120);
  expect([await width(list), await columns()]).toEqual([304, 2]);
  await drag(left, 120);
  expect([await width(list), await columns()]).toEqual([424, 3]);
  await drag(right, -100);
  expect(await width(inspector(page))).toBe(380);
  await page.reload();
  expect([await width(list), await width(inspector(page))]).toEqual([424, 380]);
  // Small windows keep room for the diagram, and wide ones get the chosen widths back.
  await page.setViewportSize({ width: 720, height: 620 });
  expect(await width(page.locator('#stage'))).toBeGreaterThan(230);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Dragged almost shut, the list becomes a strip of icons. The keyboard opens it again.
  await drag(left, -400);
  expect(await width(list)).toBe(52);
  await expect(list.getByTitle('Add integrator').locator('svg')).toBeInViewport({ ratio: 1 });
  await left.press('ArrowRight');
  expect(await width(list)).toBe(150);
  await left.dblclick();
  await right.dblclick();
  expect([await width(list), await width(inspector(page))]).toEqual([184, 280]);
});

/** Where a point of the diagram is on the page while the view is fitted to `area`. */
const viewOf = async (page: Page, area: [number, number, number, number], closest: number) => {
  const box = (await page.locator('#stage canvas').boundingBox())!, bar = (await page.locator('#bar').boundingBox())!.height;
  const zoom = Math.min((box.width - 48) / (area[2] - area[0]), (box.height - 52 - bar) / (area[3] - area[1]), closest);
  const cx = (area[0] + area[2]) / 2, cy = (area[1] + area[3]) / 2 + (bar + 4) / 2 / zoom;
  return (x: number, y: number): [number, number] => [box.x + box.width / 2 + (x - cx) * zoom, box.y + box.height / 2 + (y - cy) * zoom];
};
const pull = async (page: Page, from: [number, number], to: [number, number], button: 'left' | 'middle' = 'left') => {
  await page.mouse.move(...from); await page.mouse.down({ button });
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2); await page.mouse.move(...to); await page.mouse.up({ button });
};

test('selects blocks with a box, copies, pastes, moves and deletes them', async ({ page }) => {
  await startNew(page, 'block diagram');
  await page.getByTitle('Add source').click();
  await page.getByTitle('Add integrator').click();
  await command(page, 'select source 1');
  await command(page, 'connect source 1 to integrator 1');
  await command(page, 'fit to screen');
  await page.mouse.move(5, 5);
  const before = await saved(page), [a, b] = before.blocks as { x: number; y: number }[];
  // The wire goes 20 out of the blocks on both sides, which the box of the diagram includes.
  const at = await viewOf(page, [a.x - 70, a.y - 40, a.x + 70, b.y + 82], 1.9);
  await pull(page, at(a.x - 100, a.y - 36), at(b.x + 100, b.y + 40));
  await expect(inspector(page).getByRole('heading')).toHaveText('2 blocks selected');
  expect(await saved(page)).toEqual(before);

  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(inspector(page).getByRole('heading')).toHaveText('2 blocks selected');
  const twice = await saved(page);
  expect(twice.blocks.map((q: { name: string }) => q.name)).toEqual(['Source 1', 'Integrator 1', 'Source 2', 'Integrator 2']);
  expect(twice.wires).toHaveLength(2);
  await page.locator('#stage canvas').focus();
  await page.keyboard.press('ArrowRight');
  const moved = await saved(page);
  expect(moved.blocks.map((q: { x: number }) => q.x)).toEqual(twice.blocks.map((q: { x: number }, i: number) => q.x + (i > 1 ? 10 : 0)));
  await page.keyboard.press('Delete');
  expect(await saved(page)).toEqual(before);

  // The menu does the same, and text that is no circuit is refused.
  await page.keyboard.press('Control+a');
  await menu(page, 'Edit', 'Cut');
  expect((await saved(page)).blocks).toHaveLength(0);
  await menu(page, 'Edit', 'Paste');
  expect((await saved(page)).blocks).toHaveLength(2);
  await page.evaluate(() => { const data = new DataTransfer(); data.setData('text/plain', 'hello'); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true })); });
  await expect(page.getByRole('alert')).toContainText('The clipboard holds no blocks or parts.');
});

test('selects, copies and drags parts of a circuit', async ({ page }) => {
  await startNew(page, 'circuit');
  await command(page, 'add resistor');
  await command(page, 'add capacitor');
  await command(page, 'connect c1 end 1 to r1 end 2');
  await page.keyboard.press('Control+a');
  await expect(inspector(page).getByRole('heading')).toContainText('2 parts and ');
  await page.keyboard.press('Control+c');
  const first = await savedParts(page);
  await page.keyboard.press('Control+v');
  const both = await savedParts(page);
  expect(both).toHaveLength(2 * first.length);
  expect(both.filter((p) => p.type !== 'wire').map((p) => p.id)).toEqual(['R1', 'C1', 'R2', 'C2']);
  await page.keyboard.press('Escape');
  await expect(inspector(page).getByRole('heading', { name: 'Untitled' })).toBeVisible();
  await page.keyboard.press('Control+z');
  expect(await savedParts(page)).toEqual(first);

  // A click with Shift adds a part and the wires to it, and a drag of one part then moves them all.
  await startNew(page, 'circuit');
  await page.getByTitle('Add resistor').click();
  await command(page, 'fit to screen');
  const [r1] = await savedParts(page), at = await viewOf(page, [r1.from[0] - 10, r1.from[1] - 10, r1.to[0] + 10, r1.to[1] + 10], 3), middle = (p: SavedPart) => at((p.from[0] + p.to[0]) / 2, (p.from[1] + p.to[1]) / 2);
  await page.mouse.click(...middle(r1));
  await page.keyboard.press('Control+c');
  await page.mouse.move(...at(r1.from[0] + 32, r1.from[1] + 48));
  await page.keyboard.press('Control+v');
  const [, r2] = await savedParts(page);
  expect(r2.from).toEqual([r1.from[0], r1.from[1] + 48]);
  await page.keyboard.down('Shift');
  await page.mouse.click(...middle(r1));
  await page.keyboard.up('Shift');
  await expect(inspector(page).getByRole('heading')).toHaveText('2 parts selected');
  const [x, y] = middle(r1), [u, v] = at((r1.from[0] + r1.to[0]) / 2 + 16, r1.from[1] - 24);
  await pull(page, [x, y], [u, v]);
  const dragged = await savedParts(page);
  expect(dragged.map((p) => p.from)).toEqual([r1, r2].map((p) => [p.from[0] + 16, p.from[1] - 24]));
});

test('Space, the middle button, the wheel and the hand button move the view, and a drag on the background does not', async ({ page }) => {
  const canvas = page.locator('#stage canvas'), box = (await canvas.boundingBox())!, pause = page.getByRole('button', { name: 'Pause', exact: true });
  const from: [number, number] = [box.x + 12, box.y + 12], to: [number, number] = [from[0] + 90, from[1] + 60];
  const project = await saved(page);
  await page.keyboard.press(' ');
  const run = page.getByRole('button', { name: 'Run', exact: true });
  await expect(run).toBeVisible(); // paused, so that the picture changes only with the view
  await command(page, 'fit to screen');
  const picture = () => canvas.evaluate((c: HTMLCanvasElement) => new Promise<string>((done) => requestAnimationFrame(() => requestAnimationFrame(() => { let h = 0; for (const x of c.toDataURL()) h = (h * 31 + x.charCodeAt(0)) | 0; done(`${h}`); }))));
  const still = await picture();
  const fitted = async () => { await page.getByRole('button', { name: 'Fit to screen' }).click(); await canvas.focus(); expect(await picture()).toBe(still); };
  await fitted();
  await pull(page, from, to);
  expect(await picture()).toBe(still);
  await page.keyboard.down(' ');
  await pull(page, from, to);
  await page.keyboard.up(' ');
  await expect(run).toBeVisible(); // a drag with Space does not run the circuit
  expect(await picture()).not.toBe(still);
  await fitted();
  await pull(page, from, to, 'middle');
  expect(await picture()).not.toBe(still);
  await fitted();
  await page.mouse.move(...from);
  // The wheel zooms, for which scrolling sideways does nothing, until the View menu makes it move the view.
  const wheel = async (name: string) => { await page.getByRole('banner').getByRole('button', { name: 'View', exact: true }).click(); return page.getByRole('menuitemcheckbox', { name }); };
  await page.mouse.move(...from);
  await page.mouse.wheel(60, 0);
  expect(await picture()).toBe(still);
  await page.mouse.wheel(0, 60);
  expect(await picture()).not.toBe(still);
  await fitted();
  await expect(await wheel('Mouse wheel: Zoom')).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemcheckbox', { name: 'Mouse wheel: Move view' }).click();
  await page.mouse.move(...from);
  await page.mouse.wheel(60, 0);
  expect(await picture()).not.toBe(still);
  await page.mouse.wheel(-60, 0);
  expect(await picture()).toBe(still);
  await page.mouse.move(...from);
  await page.mouse.wheel(30, 40);
  expect(await picture()).not.toBe(still);
  await page.mouse.wheel(-30, -40);
  expect(await picture()).toBe(still);
  await page.keyboard.press('h');
  await expect(page.getByRole('button', { name: 'Move the view' })).toHaveAttribute('aria-pressed', 'true');
  await pull(page, from, to);
  expect(await picture()).not.toBe(still);
  await page.keyboard.press('h');
  await canvas.focus();
  await page.keyboard.press(' ');
  await expect(pause).toBeVisible();
  expect(await saved(page)).toEqual(project);
  // The choice is remembered.
  await page.reload();
  await expect(await wheel('Mouse wheel: Move view')).toHaveAttribute('aria-checked', 'true');
});
