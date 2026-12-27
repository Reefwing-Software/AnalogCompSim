import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';

const failures: string[] = [];
test.beforeEach(async ({ page }) => {
  failures.length = 0;
  page.on('pageerror', (e) => failures.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') failures.push(m.text()); });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});
test.afterEach(() => { expect(failures).toEqual([]); });

const command = async (page: Page, text: string) => {
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search commands' }).fill(text);
  await page.keyboard.press('Enter');
};
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });

/** Saves through the interface and returns the file's contents. */
const saved = async (page: Page) => {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  return JSON.parse(await readFile(await (await download).path(), 'utf8'));
};

test('builds a circuit from an empty project and keeps it after a reload', async ({ page }) => {
  await page.getByLabel('New project or example').selectOption('Empty project');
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
  await page.getByLabel('New project or example').selectOption('Empty project');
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
  await page.getByLabel('New project or example').selectOption('Empty project');
  await page.getByTitle('Add inverter').click();
  await page.getByTitle('Add inverter').click();
  await command(page, 'connect inverter 2 to inverter 1');
  await command(page, 'select inverter 1');
  await command(page, 'connect inverter 1 to inverter 2');
  await expect(page.getByRole('alert')).toContainText('A loop with no integrator');
  await expect(page.getByRole('button', { name: 'Create figure' })).toBeDisabled();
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
    await page.getByRole('button', { name: 'Create figure' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create figure' });
    await dialog.getByLabel('Figure preset').selectOption(preset);
    await dialog.getByRole('button', { name: 'Render' }).click();
    await expect(dialog.getByRole('status')).toContainText(`${size[0]} × ${size[1]} px`, { timeout: 30_000 });
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Save' }).click();
    const bytes = await readFile(await (await download).path());
    expect(bytes.toString('latin1', 0, type.length)).toBe(type);
    expect(bytes.length).toBeLessThan(25e6);
    // Rendering again gives the same picture.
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
    for (const name of ['Restart', 'Fit', 'Create figure', 'Components', 'Source']) await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
    expect((await page.getByRole('banner').boundingBox())!.height).toBeLessThan(70); // one row of buttons
    expect((await page.getByLabel('Scope traces').boundingBox())!.height).toBeGreaterThan(80);
  });

test('a phone-sized window scrolls down but not sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('exports a schematic and a parts list for EasyEDA', async ({ page }) => {
  await page.getByRole('button', { name: 'Export to EasyEDA' }).click();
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

  // Reset holds the integrators, and letting go runs on.
  const reset = page.getByRole('button', { name: 'Reset', exact: true });
  await reset.click();
  await expect(reset).toHaveAttribute('aria-pressed', 'true');
  await reset.click();
  await expect(reset).toHaveAttribute('aria-pressed', 'false');

  // A design with nothing to build cannot be exported.
  await page.getByLabel('New project or example').selectOption('Empty project');
  await expect(page.getByRole('button', { name: 'Export to EasyEDA' })).toBeDisabled();
});

test('runs a reflex circuit, works its button and changes a value', async ({ page }) => {
  await page.getByLabel('New project or example').selectOption('Reflex monostable');
  await expect(page.getByRole('navigation', { name: 'Add a block' })).toHaveCount(0);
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
  await page.getByLabel('New project or example').selectOption('Reflex bus');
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
  await page.getByLabel('New project or example').selectOption('Reflex classification');
  await page.getByRole('button', { name: 'Truth table' }).click();
  const dialog = page.getByRole('dialog', { name: 'Truth table' });
  await expect(dialog.getByRole('row')).toHaveCount(17);
  await expect(dialog.getByRole('status')).toContainText('all 16 combinations of its 4 inputs');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save as CSV' }).click();
  expect((await readFile(await (await download).path(), 'utf8')).split('\n')[0]).toContain('D3,D2,D1,D0');
});

test('opens a Falstad file, and names a part it does not have', async ({ page }) => {
  const open = (text: string) => page.getByLabel('Project file').setInputFiles({ name: 'my_divider.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
  const divider = '$ 1 0.000005 10 50 5 43\nR 0 0 0 -32 0 0 40 5 0 0 0.5\nr 0 0 0 64 0 1000\nr 0 64 0 128 0 1000\ng 0 128 0 144 0 0\n';
  await open(divider);
  await expect(inspector(page).getByRole('heading', { name: 'my divider' })).toBeVisible();
  await open(`${divider}l 0 64 64 64 0 1 0\n`);
  await expect(page.getByRole('alert')).toContainText('does not have yet: inductor');
  await expect(inspector(page).getByRole('heading', { name: 'my divider' })).toBeVisible();
  await page.getByLabel('New project or example').selectOption('Leaky integrator');
  await expect(page.getByTitle('Add integrator')).toBeVisible();
});

test('a reflex circuit fits a small window and exports a figure', async ({ page }) => {
  await page.getByLabel('New project or example').selectOption('H-bridge driver');
  await page.setViewportSize({ width: 660, height: 520 });
  expect(await page.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.scrollWidth])).toEqual([520, 660]);
  await page.getByRole('button', { name: 'Create figure' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create figure' });
  await dialog.getByRole('button', { name: 'Render' }).click();
  await expect(dialog.getByRole('status')).toContainText('1400 × 1120 px', { timeout: 30_000 });
});

test('exports a reflex circuit for EasyEDA, or says why it cannot', async ({ page }) => {
  await page.getByLabel('New project or example').selectOption('PWM generator');
  await inspector(page).getByRole('button', { name: 'Export to EasyEDA' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export to EasyEDA' });
  await expect(dialog.getByRole('list', { name: 'Before you order' })).toContainText('Use a logic-level MOSFET');
  await expect(dialog.getByRole('region', { name: 'Parts list' })).toContainText('TLC555CDR');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save schematic' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('pwm-generator-easyeda.json');
  expect(JSON.parse(await readFile(await file.path(), 'utf8')).schematics[0].dataStr.shape.length).toBeGreaterThan(40);
  await dialog.getByRole('button', { name: 'Close' }).click();

  await page.getByLabel('Project file').setInputFiles({ name: 'twelve.txt', mimeType: 'text/plain', buffer: Buffer.from('$ 1 0.000005 10 50 5 43\nR 0 0 0 -32 0 0 40 12 0 0 0.5\nr 0 0 0 64 0 1000\ng 0 64 0 80 0 0\n') });
  await expect(inspector(page).getByRole('button', { name: 'Export to EasyEDA' })).toBeDisabled();
  await expect(inspector(page)).toContainText('needs one supply from 3 V to 6 V. This circuit uses 12 V');
});
