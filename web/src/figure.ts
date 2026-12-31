// Exports figures. A figure always replays the project from t = 0, so the same project gives the same picture.
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { Engine } from '../../engine/js/engine.mjs';
import { baseName, desktop } from './desktop';
import { Flow, type Pen, drawDiagram, drawParts } from './draw';
import { advanceSchematic, drawSchematic } from './drawSchematic';
import { diagramBox, frame, partsBox } from './geometry';
import type { Project } from './project';
import { type Runner, SchematicRunner, makeRun } from './runner';
import { blocksOf, schematicBox } from './schematic';
import { type ScopeOptions, drawScope } from './scope';
import { LIGHT, PRINT, type Theme } from './theme';

export const PRESETS = {
  png: 'Medium still, 1400 px PNG',
  gif: 'Medium animation, 800 px GIF',
  ieee: 'IEEE one column, 3.5 in at 600 dpi',
} as const;
export type Preset = keyof typeof PRESETS;
export type FigureOptions = Pick<ScopeOptions, 'compare' | 'xy' | 'window'> & { open: string | null };
export type Figure = { name: string; blob: Blob; width: number; height: number };

function draw(g: Pen, width: number, height: number, scale: number, run: Runner | SchematicRunner, flow: Flow, t: Theme, o: FigureOptions, print: boolean) {
  const p = run.project, w = width / scale, h = height / scale, split = h * 0.6;
  const block = [...p.blocks, ...blocksOf(p.schematic)].find((b) => b.id === o.open), level = o.compare === 'ideal' ? 'ideal' : 'component';
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.fillStyle = t.bg;
  g.fillRect(0, 0, w, h);
  const camera = frame(block ? partsBox(block.type) : p.schematic ? schematicBox(p.schematic) : diagramBox(p), w, split, [16, 20, 8, 20], p.schematic && !block ? 3 : 1.9);
  g.save();
  g.translate(w / 2, split / 2);
  g.scale(camera.zoom, camera.zoom);
  g.translate(-camera.x, -camera.y);
  if (block) drawParts(g, block, run, t, flow, print);
  else if (run instanceof SchematicRunner) { run.shown = level; drawSchematic(g, p.schematic!, run, t, { flow, print }); } else drawDiagram(g, p, run, t, { level, flow, print });
  g.restore();
  drawScope(g, 8, split, w - 16, h - split - 6, p, run, t, { ...o, print });
}

/** A small picture of a project, for a list of circuits. */
export function thumbnail(engine: Engine, project: Project, canvas: HTMLCanvasElement, t: Theme) {
  const g = canvas.getContext('2d')!, { width, height } = canvas, run = makeRun(engine, project), flow = new Flow();
  try {
    run.advance(3e-3); // so that the wires have their colours
    const quiet = { ...t, grid: 'transparent' }, camera = frame(project.schematic ? schematicBox(project.schematic) : diagramBox(project), width, height, [16, 16, 16, 16], 3);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, width, height);
    g.translate(width / 2, height / 2);
    g.scale(camera.zoom, camera.zoom);
    g.translate(-camera.x, -camera.y);
    if (run instanceof SchematicRunner) { run.shown = 'component'; drawSchematic(g, project.schematic!, run, quiet, { flow }); } else drawDiagram(g, project, run, quiet, { level: 'component', flow });
  } finally { run.dispose(); }
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; ++k) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
/** Adds the print resolution to a PNG, so page layout programs place it at the right size. */
export function withResolution(png: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(21), view = new DataView(chunk.buffer), perMetre = Math.round(dpi / 0.0254);
  view.setUint32(0, 9);
  chunk.set([...'pHYs'].map((c) => c.charCodeAt(0)), 4);
  view.setUint32(8, perMetre);
  view.setUint32(12, perMetre);
  chunk[16] = 1; // units are metres
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 17)) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8);
  view.setUint32(17, ~crc >>> 0);
  const afterHeader = 33, out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, afterHeader));
  out.set(chunk, afterHeader);
  out.set(png.subarray(afterHeader), afterHeader + chunk.length);
  return out;
}

const pause = (ms = 0) => new Promise((done) => setTimeout(done, ms));
/** Lets the page redraw and take clicks during long work, about ten times a second. */
function breather() {
  let last = performance.now();
  return async (report: () => void) => {
    if (performance.now() - last < 100) return;
    report();
    await pause();
    last = performance.now();
  };
}

/** Makes a figure. `progress` is called as the work goes on, and stops the work if it throws. */
export async function makeFigure(engine: Engine, project: Project, preset: Preset, options: FigureOptions, progress: (text: string) => void): Promise<Figure> {
  progress('Rendering…');
  // A font that never arrives must not hold up the figure, which is then drawn in the system font.
  await Promise.race([document.fonts.ready, pause(2000)]);
  await pause(20); // time to show the message
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  const base = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'figure';
  const run = makeRun(engine, project), flow = new Flow(), level = options.compare === 'ideal' ? 'ideal' : 'component';
  const rest = breather();
  try {
    if (run.error) throw new Error(run.error);
    if (preset === 'gif') {
      canvas.width = 800; canvas.height = 640;
      const pixels = () => g.getImageData(0, 0, canvas.width, canvas.height).data;
      const frames = 80, gif = GIFEncoder();
      // One palette for every frame, taken from a finished frame so that all the colours are in it.
      const sample = makeRun(engine, project);
      sample.advance(options.window / 4);
      draw(g, canvas.width, canvas.height, 1, sample, flow, LIGHT, options, false);
      sample.dispose();
      const palette = quantize(pixels(), 128);
      for (let i = 0; i < frames; ++i) {
        draw(g, canvas.width, canvas.height, 1, run, flow, LIGHT, options, false);
        gif.writeFrame(applyPalette(pixels(), palette), canvas.width, canvas.height, { palette: i ? undefined : palette, delay: i === frames - 1 ? 1200 : 60 });
        run.advance(options.window / (frames - 1) + 1e-9);
        if (run instanceof SchematicRunner) { run.shown = level; advanceSchematic(flow, run, 0.06, options.open); }
        else flow.advance(run, level, options.open, 0.06);
        await rest(() => progress(`Rendering frame ${i + 1} of ${frames}…`));
      }
      gif.finish();
      return { name: `${base}.gif`, blob: new Blob([gif.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' }), width: canvas.width, height: canvas.height };
    }
    const print = preset === 'ieee';
    canvas.width = print ? 2100 : 1400;
    canvas.height = print ? 1800 : 1120;
    const slices = 200;
    for (let i = 1; i <= slices; ++i) {
      run.advance(options.window / slices + 1e-9 / slices);
      await rest(() => progress(`Rendering… ${Math.floor((i / slices) * 100)}%`));
    }
    if (run.error) throw new Error(run.error);
    draw(g, canvas.width, canvas.height, print ? canvas.width / 430 : 2, run, flow, print ? PRINT : LIGHT, options, print);
    let blob = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('The picture could not be made.'))), 'image/png'));
    if (print) blob = new Blob([withResolution(new Uint8Array(await blob.arrayBuffer()), 600)], { type: 'image/png' });
    return { name: `${base}${print ? '-ieee' : ''}.png`, blob, width: canvas.width, height: canvas.height };
  } finally {
    run.dispose();
  }
}

declare global {
  interface Window { /** A host page can take over saving, for example where links cannot start a download. */ acsSaveFile?: (name: string, blob: Blob) => Promise<void>;
    /** Only some browsers have it, such as Chrome and Edge. */ showSaveFilePicker?: (options: { suggestedName: string; startIn: 'downloads'; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle> }
}
/** Saves a file. Gives the name it got, or null if the user cancelled. */
export async function saveFile(name: string, blob: Blob): Promise<string | null> {
  if (desktop) { const path = await desktop.save(name, new Uint8Array(await blob.arrayBuffer())); return path && baseName(path); }
  if (window.acsSaveFile) { await window.acsSaveFile(name, blob); return name; }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  return name;
}
/** Saves a circuit from a web page, and asks where if the browser can. `chosen` is false for a plain download. Gives null if the user cancelled. */
export async function saveFileAs(name: string, blob: Blob): Promise<{ name: string; chosen: boolean } | null> {
  let to: FileSystemFileHandle | undefined;
  if (window.showSaveFilePicker && !window.acsSaveFile) {
    try {
      to = await window.showSaveFilePicker({ suggestedName: name, startIn: 'downloads', types: [{ description: 'AnalogCompSim circuit', accept: { [blob.type]: [name.slice(name.lastIndexOf('.'))] } }] });
    } catch (error) {
      if ((error as Error).name === 'AbortError') return null;
      // The browser does not let this page ask, for example inside another page. A download still works.
    }
  }
  if (!to) { const saved = await saveFile(name, blob); return saved === null ? null : { name: saved, chosen: false }; }
  const out = await to.createWritable();
  await out.write(blob);
  await out.close();
  return { name: to.name, chosen: true };
}
