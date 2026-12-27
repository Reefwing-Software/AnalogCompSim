// The canvas: pan, zoom, select, move and wire blocks.
import { useCallback, useEffect, useRef } from 'react';
import { usePaint } from './canvas';
import { drawDiagram, drawParts, line } from './draw';
import { drawSchematic } from './drawSchematic';
import { type Editor, SPEEDS, useEditor } from './editor';
import { type Camera, type Point, blockAt, diagramBox, frame, inPort, inPortAt, outPort, outPortAt, partsBox, route, wireAt } from './geometry';
import { type Block, type Project, isEmpty } from './project';
import { SchematicRunner } from './runner';
import { type Part, partAt, schematicBox } from './schematic';
import { pageTheme } from './theme';

type Drag =
  | { kind: 'press' } // a push button of a schematic is held down
  | { kind: 'wire'; from: Block }
  | { kind: 'block'; id: string; dx: number; dy: number }
  | { kind: 'pan'; x: number; y: number; camera: Camera };

const clampZoom = (z: number) => Math.max(0.2, Math.min(4, z));

export function Stage({ editor }: { editor: Editor }) {
  const s = useEditor(editor);
  const canvas = useRef<HTMLCanvasElement>(null), section = useRef<HTMLElement>(null), bar = useRef<HTMLDivElement>(null);
  const camera = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const drag = useRef<Drag | null>(null), pointer = useRef<Point>({ x: 0, y: 0 });
  const moving = useRef<{ id: string; x: number; y: number } | null>(null); // a block being dragged, not yet in the project

  const fit = useCallback(() => {
    const { width, height } = canvas.current!.getBoundingClientRect();
    const { open, project } = editor.state;
    const block = editor.block(open);
    if (width) camera.current = frame(project.schematic ? schematicBox(project.schematic) : block ? partsBox(block.type) : diagramBox(project), width, height, [block ? 64 : 24, 24, bar.current!.offsetHeight + 28, 24], project.schematic ? 3 : 1.9);
  }, [editor]);
  useEffect(fit, [fit, s.fit]);
  useEffect(() => {
    const observer = new ResizeObserver(fit);
    observer.observe(section.current!);
    return () => observer.disconnect();
  }, [fit]);

  const world = (e: { clientX: number; clientY: number }): Point => {
    const r = canvas.current!.getBoundingClientRect(), c = camera.current;
    return { x: (e.clientX - r.left - r.width / 2) / c.zoom + c.x, y: (e.clientY - r.top - r.height / 2) / c.zoom + c.y };
  };
  const zoomBy = (factor: number) => { camera.current = { ...camera.current, zoom: clampZoom(camera.current.zoom * factor) }; };

  // React adds wheel listeners as passive, which cannot stop the page from scrolling.
  useEffect(() => {
    const c = canvas.current!;
    const onWheel = (e: WheelEvent) => {
      const pageScrolls = document.documentElement.scrollHeight > innerHeight + 2;
      if (pageScrolls && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const p = world(e), old = camera.current, zoom = clampZoom(old.zoom * Math.exp(-e.deltaY * 0.0015)), k = old.zoom / zoom;
      camera.current = { x: p.x - (p.x - old.x) * k, y: p.y - (p.y - old.y) * k, zoom };
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, []);

  const shown = (): Project => {
    const m = moving.current, { project } = editor.state;
    return m ? { ...project, blocks: project.blocks.map((b) => (b.id === m.id ? { ...b, x: m.x, y: m.y } : b)) } : project;
  };

  usePaint(canvas, (g, width, height) => {
    const t = pageTheme(), c = camera.current, { compare, open, selection } = editor.state, project = shown();
    g.fillStyle = t.grid;
    const step = 40 * c.zoom;
    if (step > 16)
      for (let x = (((width / 2 - c.x * c.zoom) % step) + step) % step; x < width; x += step)
        for (let y = (((height / 2 - c.y * c.zoom) % step) + step) % step; y < height; y += step) g.fillRect(x - 1, y - 1, 2, 2);
    g.translate(width / 2, height / 2);
    g.scale(c.zoom, c.zoom);
    g.translate(-c.x, -c.y);
    if (editor.run instanceof SchematicRunner) {
      const selected = selection && 'block' in selection ? selection.block : null;
      return drawSchematic(g, project.schematic!, editor.run, t, { flow: editor.flow, selected });
    }
    const block = editor.block(open);
    if (block) return drawParts(g, block, editor.run, t, editor.flow);
    drawDiagram(g, project, editor.run, t, { level: compare === 'ideal' ? 'ideal' : 'component', flow: editor.flow, selection, ports: true });
    if (drag.current?.kind === 'wire') {
      const from = outPort(drag.current.from), to = inPortAt(project, pointer.current);
      g.strokeStyle = t.select;
      g.lineWidth = 2.6;
      g.setLineDash([6, 6]);
      line(g, (to ? route(from, inPort(to.block, to.port)) : [from, pointer.current]).map((p) => [p.x, p.y]));
      g.setLineDash([]);
    }
  });

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = world(e), { open, project } = editor.state;
    pointer.current = p;
    const pan = () => { drag.current = { kind: 'pan', x: e.clientX, y: e.clientY, camera: camera.current }; };
    if (project.schematic) {
      const part = partAt(project.schematic, p);
      editor.set({ selection: part && !canOperate(part) ? { block: part.id } : null });
      if (part?.type === 'switch' && part.momentary) { drag.current = { kind: 'press' }; editor.press(part.id); }
      else if (part && canOperate(part)) editor.operate(part.id);
      else pan();
      return;
    }
    if (open) return pan();
    const from = outPortAt(project, p, e.pointerType === 'touch' ? 22 : 14);
    if (from) { drag.current = { kind: 'wire', from }; return; }
    const block = blockAt(project, p);
    if (block) {
      drag.current = { kind: 'block', id: block.id, dx: block.x - p.x, dy: block.y - p.y };
      editor.set({ selection: { block: block.id } });
      return;
    }
    const wire = wireAt(project, p);
    editor.set({ selection: wire ? { wire } : null });
    pan();
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = world(e), d = drag.current, { open, project } = editor.state;
    pointer.current = p;
    if (!d && project.schematic) {
      const part = partAt(project.schematic, p);
      e.currentTarget.style.cursor = part ? 'pointer' : 'grab';
    } else if (!d) {
      e.currentTarget.style.cursor = open ? 'grab' : outPortAt(project, p) ? 'crosshair' : blockAt(project, p) ? 'move' : wireAt(project, p) ? 'pointer' : 'grab';
    } else if (d.kind === 'pan') {
      camera.current = { ...d.camera, x: d.camera.x - (e.clientX - d.x) / d.camera.zoom, y: d.camera.y - (e.clientY - d.y) / d.camera.zoom };
    } else if (d.kind === 'block') {
      moving.current = { id: d.id, x: Math.round((p.x + d.dx) / 10) * 10, y: Math.round((p.y + d.dy) / 10) * 10 };
    }
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current, m = moving.current, b = m && editor.block(m.id);
    drag.current = moving.current = null;
    if (d?.kind === 'press') editor.release();
    if (m && b && (b.x !== m.x || b.y !== m.y)) editor.edit(m.id, { x: m.x, y: m.y }, '');
    if (d?.kind === 'wire') {
      const to = inPortAt(editor.state.project, world(e));
      if (to) editor.connect(d.from.id, to.block.id, to.port);
    }
  };
  const key = (e: React.KeyboardEvent) => {
    const b = editor.selected, steps: Record<string, [number, number]> = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] };
    if (!b || s.open) return;
    if (e.key === 'Enter') editor.enter(b.id);
    if (steps[e.key]) { e.preventDefault(); editor.edit(b.id, { x: b.x + steps[e.key][0], y: b.y + steps[e.key][1] }); }
  };

  return (
    <section id="stage" ref={section} aria-label="Diagram">
      <canvas
        ref={canvas} tabIndex={0}
        aria-label={s.project.schematic ? 'Circuit diagram. The inspector lists its switches and inputs.' : 'Circuit diagram. Use Search to add, select or connect blocks from the keyboard.'}
        onPointerDown={down} onPointerMove={move} onPointerUp={up}
        onPointerCancel={() => { drag.current = moving.current = null; editor.release(); }}
        onDoubleClick={(e) => { if (!s.open) editor.enter(blockAt(editor.state.project, world(e))?.id); }}
        onKeyDown={key}
      />
      {s.open && <button id="back" onClick={editor.leave}>Back to diagram</button>}
      <div id="messages">
        {s.problem && <p role="alert" className="warn">This {s.project.schematic ? 'circuit' : 'diagram'} cannot run. {s.project.schematic ? s.problem : explain(s.problem)}</p>}
        {s.notice && <p role="alert" className="warn">{s.notice} <button onClick={() => editor.set({ notice: null })}>Close</button></p>}
        {isEmpty(s.project) && <p>Choose a block on the left to begin.</p>}
      </div>
      <div id="bar" ref={bar}>
        <button className="main" onClick={() => editor.set({ playing: !s.playing })}>{s.playing ? 'Pause' : 'Run'}</button>
        <button onClick={editor.restart}>Restart</button>
        {(s.held || s.project.blocks.some((b) => b.type === 'integrator')) && (
          <button aria-pressed={s.held} title="Hold every integrator at its start value" onClick={() => editor.hold(!s.held)}>Reset</button>
        )}
        <select aria-label="Simulation speed" value={s.speed} onChange={(e) => editor.set({ speed: Number(e.target.value) })}>
          {SPEEDS.map((v) => <option key={v} value={v}>{v * 1000} ms/s</option>)}
        </select>
        <span className="space" />
        <button className="zoom" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>−</button>
        <button className="zoom" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</button>
        <button onClick={fit}>Fit</button>
      </div>
    </section>
  );
}

const canOperate = (p: Part) => p.type === 'input' || p.type === 'switch';

/** The engine speaks about circuits; the person drew blocks. */
const explain = (problem: string) => (problem.includes('no unique solution') ? 'A loop with no integrator in it has no single answer. Add an integrator or change a gain.' : problem);
