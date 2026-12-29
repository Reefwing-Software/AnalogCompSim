// The canvas: pan, zoom, select, move and wire blocks.
import { useCallback, useEffect, useRef } from 'react';
import { usePaint } from './canvas';
import { drawDiagram, drawParts, line } from './draw';
import { drawSchematic } from './drawSchematic';
import { type Editor, SPEEDS, useEditor } from './editor';
import { type Camera, type Point, blockAt, diagramBox, frame, inPort, inPortAt, outPort, outPortAt, partsBox, route, wireAt } from './geometry';
import { type Block, type Project, isEmpty } from './project';
import { type Readings, SchematicRunner, previewOf } from './runner';
import { type Part, blocksOf, partAt, schematicBox } from './schematic';
import { Icon } from './Icon';
import { pageTheme } from './theme';
import { type At, GRID, drawWire, endAt, movePart, snap } from './wiring';

type Drag =
  /** A part of a circuit. Until it moves, this can still be a click. */
  | { kind: 'part'; id: string; from: Point; moved: boolean; at?: string }
  /** A wire of a circuit, from an end or from anywhere. */
  | { kind: 'draw'; from: At; moved: boolean; at?: string }
  | { kind: 'wire'; from: Block }
  | { kind: 'block'; id: string; dx: number; dy: number }
  | { kind: 'pan'; x: number; y: number; camera: Camera };

const clampZoom = (z: number) => Math.max(0.1, Math.min(4, z));

export function Stage({ editor }: { editor: Editor }) {
  const s = useEditor(editor);
  const canvas = useRef<HTMLCanvasElement>(null), section = useRef<HTMLElement>(null), bar = useRef<HTMLDivElement>(null);
  const camera = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const drag = useRef<Drag | null>(null), pointer = useRef<Point>({ x: 0, y: 0 });
  const moving = useRef<{ id: string; x: number; y: number } | null>(null); // a block being dragged, not yet in the project

  const edit = useRef<{ parts: Part[]; readings: Readings } | null>(null); // what a circuit becomes if the drag ends here
  const near = useRef<At | null>(null); // the end of a part that the pointer is at

  const fit = useCallback(() => {
    const { width, height } = canvas.current!.getBoundingClientRect();
    const { open, project } = editor.state;
    const block = editor.block(open);
    if (width) camera.current = frame(block ? partsBox(block.type) : project.schematic ? schematicBox(project.schematic) : diagramBox(project), width, height, [block ? 64 : 24, 24, bar.current!.offsetHeight + 28, 24], project.schematic && !block ? 3 : 1.9);
  }, [editor]);
  useEffect(fit, [fit, s.fit]);
  useEffect(() => {
    const observer = new ResizeObserver(fit);
    observer.observe(section.current!);
    return () => observer.disconnect();
  }, [fit]);
  useEffect(() => { editor.centre = () => [camera.current.x, camera.current.y]; }, [editor]);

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
    const step = (c.zoom < 0.55 ? 80 : c.zoom < 1.2 ? 40 : 20) * c.zoom;
    if (step > 10)
      for (let x = (((width / 2 - c.x * c.zoom) % step) + step) % step; x < width; x += step)
        for (let y = (((height / 2 - c.y * c.zoom) % step) + step) % step; y < height; y += step) g.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
    g.translate(width / 2, height / 2);
    g.scale(c.zoom, c.zoom);
    g.translate(-c.x, -c.y);
    const block = editor.block(open);
    if (block) return drawParts(g, block, editor.run, t, editor.flow);
    if (editor.run instanceof SchematicRunner) {
      const selected = selection && 'block' in selection ? selection.block : null;
      const e = edit.current;
      drawSchematic(g, e ?? project.schematic!, e?.readings ?? editor.run, t, { flow: editor.flow, selected });
      if (near.current) { g.strokeStyle = t.select; g.lineWidth = 1.8; g.beginPath(); g.arc(...near.current, 5, 0, 7); g.stroke(); }
      return;
    }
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
    if (open) return pan();
    if (project.schematic) {
      const part = partAt(project.schematic, p), end = endNear(p, e.pointerType);
      if (editor.state.wiring || end) { drag.current = { kind: 'draw', from: end ?? [snap(p.x), snap(p.y)], moved: false }; near.current = drag.current.from; return; }
      editor.set({ selection: part ? { block: part.id } : null });
      if (!part) return pan();
      if (part.type === 'switch' && part.momentary) editor.press(part.id);
      drag.current = { kind: 'part', id: part.id, from: p, moved: false };
      return;
    }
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
  const endNear = (p: Point, pointerType: string) => endAt(editor.state.project.schematic!.parts, p.x, p.y, Math.max(4, Math.min(8, (pointerType === 'touch' ? 14 : 7) / camera.current.zoom))) ?? null;
  /** Where a drag of a circuit has reached: the parts as they would be if it ended here. */
  const dragged = (d: Extract<Drag, { kind: 'part' | 'draw' }>, p: Point, pointerType: string): Part[] => {
    const { parts } = editor.state.project.schematic!;
    if (d.kind === 'part') return movePart(parts, d.id, snap(p.x - d.from.x), snap(p.y - d.from.y));
    return drawWire(parts, d.from, endNear(p, pointerType) ?? [snap(p.x), snap(p.y)]);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = world(e), d = drag.current, { open, project } = editor.state;
    pointer.current = p;
    if (!d && project.schematic && !open) {
      const part = partAt(project.schematic, p), { wiring } = editor.state;
      near.current = e.pointerType === 'touch' ? null : endNear(p, e.pointerType);
      e.currentTarget.style.cursor = wiring || near.current ? 'crosshair' : part ? (canOperate(part) ? 'pointer' : 'move') : 'grab';
    } else if (!d) {
      e.currentTarget.style.cursor = open ? 'grab' : outPortAt(project, p) ? 'crosshair' : blockAt(project, p) ? 'move' : wireAt(project, p) ? 'pointer' : 'grab';
    } else if (d.kind === 'part' || d.kind === 'draw') {
      if (!project.schematic) return;
      // Nothing changes until the pointer reaches the next point of the grid.
      const to = d.kind === 'part' ? [snap(p.x - d.from.x), snap(p.y - d.from.y)] : endNear(p, e.pointerType) ?? [snap(p.x), snap(p.y)];
      if (d.at === `${to}`) return;
      d.at = `${to}`;
      const parts = dragged(d, p, e.pointerType);
      if (parts !== project.schematic.parts && !d.moved) { d.moved = true; editor.release(); }
      if (d.kind === 'draw') near.current = endNear(p, e.pointerType) ?? [snap(p.x), snap(p.y)];
      edit.current = d.moved && editor.run instanceof SchematicRunner ? { parts, readings: previewOf(editor.run, parts) } : null;
    } else if (d.kind === 'pan') {
      camera.current = { ...d.camera, x: d.camera.x - (e.clientX - d.x) / d.camera.zoom, y: d.camera.y - (e.clientY - d.y) / d.camera.zoom };
    } else if (d.kind === 'block') {
      moving.current = { id: d.id, x: Math.round((p.x + d.dx) / 10) * 10, y: Math.round((p.y + d.dy) / 10) * 10 };
    }
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current, m = moving.current, b = m && editor.block(m.id);
    drag.current = moving.current = edit.current = near.current = null;
    if ((d?.kind === 'part' || d?.kind === 'draw') && editor.state.project.schematic) {
      const p = world(e), { schematic } = editor.state.project;
      editor.release();
      // Moved and brought back is neither a click nor an edit.
      if (d.moved) return editor.setParts(dragged(d, p, e.pointerType), d.kind === 'draw' ? { selection: null } : {});
      const part = d.kind === 'part' ? editor.part(d.id) : editor.state.wiring ? undefined : partAt(schematic, p);
      if (part) { editor.set({ selection: { block: part.id } }); editor.operate(part.id); }
      return;
    }
    if (m && b && (b.x !== m.x || b.y !== m.y)) editor.edit(m.id, { x: m.x, y: m.y }, '');
    if (d?.kind === 'wire') {
      const to = inPortAt(editor.state.project, world(e));
      if (to) editor.connect(d.from.id, to.block.id, to.port);
    }
  };
  const key = (e: React.KeyboardEvent) => {
    const b = editor.selected, part = editor.selectedPart, by = part ? GRID : 10, steps: Record<string, [number, number]> = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] };
    if (part && !s.open && steps[e.key]) { e.preventDefault(); editor.movePart(part.id, ...steps[e.key], `${part.id}.move`); }
    if (part?.type === 'block' && e.key === 'Enter' && !s.open) editor.enter(part.id);
    if (!b || s.open) return;
    if (e.key === 'Enter') editor.enter(b.id);
    if (steps[e.key]) { e.preventDefault(); editor.edit(b.id, { x: b.x + steps[e.key][0], y: b.y + steps[e.key][1] }); }
  };

  return (
    <section id="stage" ref={section} aria-label="Diagram">
      <canvas
        ref={canvas} tabIndex={0}
        aria-label={s.project.schematic ? 'Circuit diagram. Use Search to add, select or connect parts from the keyboard, the arrow keys to move the selected part, and R to turn it.' : 'Circuit diagram. Use Search to add, select or connect blocks from the keyboard.'}
        onPointerDown={down} onPointerMove={move} onPointerUp={up}
        onPointerCancel={() => { drag.current = moving.current = edit.current = near.current = null; editor.release(); }}
        onPointerLeave={() => { if (!drag.current) near.current = null; }}
        onDoubleClick={(e) => { if (!s.open) { const { project } = editor.state; editor.enter(project.schematic ? partAt(project.schematic, world(e))?.id : blockAt(project, world(e))?.id); } }}
        onKeyDown={key}
      />
      {s.open && <button id="back" onClick={editor.leave}><Icon name="back" />Back to diagram</button>}
      <div id="messages">
        {s.problem && !isEmpty(s.project) && <p role="alert" className="warn">This {s.project.schematic ? 'circuit' : 'diagram'} cannot run. {s.project.schematic && !blocksOf(s.project.schematic).length ? s.problem : explain(s.problem)}</p>}
        {s.notice && <p role="alert" className="warn">{s.notice} <button onClick={() => editor.set({ notice: null })}>Close</button></p>}
        {isEmpty(s.project) && <p>Choose a block or a part on the left to begin.</p>}
      </div>
      <div id="bar" ref={bar}>
        <span className="space" />
        <div className="pill" role="toolbar" aria-label="Simulation">
          <button className="icon" aria-label="Restart" title="Restart from time zero" onClick={editor.restart}><Icon name="restart" /></button>
          <button className="play" aria-label={s.playing ? 'Pause' : 'Run'} title={s.playing ? 'Pause (Space)' : 'Run (Space)'} onClick={() => editor.set({ playing: !s.playing })}><Icon name={s.playing ? 'pause' : 'play'} /></button>
          {(s.held || [...s.project.blocks, ...blocksOf(s.project.schematic)].some((b) => b.type === 'integrator')) && (
            <ResetButton editor={editor} held={s.held} />
          )}
          <Clock editor={editor} />
          <select aria-label="Simulation speed" title="Circuit time per second of viewing" value={s.speed} onChange={(e) => editor.set({ speed: Number(e.target.value) })}>
            {SPEEDS.map((v) => <option key={v} value={v}>{v * 1000} ms/s</option>)}
          </select>
        </div>
        <span className="space" />
        <div className="pill" role="toolbar" aria-label="View">
          <button className="icon zoom" aria-label="Zoom out" onClick={() => zoomBy(0.8)}><Icon name="minus" /></button>
          <button className="icon zoom" aria-label="Zoom in" onClick={() => zoomBy(1.25)}><Icon name="plus" /></button>
          <button className="icon" aria-label="Fit to screen" title="Fit to screen" onClick={fit}><Icon name="fit" /></button>
        </div>
      </div>
    </section>
  );
}

/** Works as the push button on a board does: the integrators are held while it is down, and run when it is let go. */
function ResetButton({ editor, held }: { editor: Editor; held: boolean }) {
  const isKey = (e: React.KeyboardEvent) => e.key === ' ' || e.key === 'Enter', release = () => { if (editor.state.held) editor.hold(false); };
  return (
    <button
      aria-pressed={held} title="Return every integrator to its start value. Hold it down to keep them there."
      onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); editor.hold(true); }}
      onPointerUp={release} onPointerCancel={release} onBlur={release}
      onKeyDown={(e) => { if (isKey(e)) { e.preventDefault(); editor.hold(true); } }}
      onKeyUp={(e) => { if (isKey(e)) { e.preventDefault(); release(); } }}
      onClick={(e) => { if (!e.detail) editor.reset(); }} // from a screen reader, with no pointer or key
    >Reset</button>
  );
}

/** The circuit's own time. It changes on every frame, so it is written straight to the page. */
function Clock({ editor }: { editor: Editor }) {
  const out = useRef<HTMLOutputElement>(null);
  useEffect(() => {
    let id = requestAnimationFrame(function tick() {
      const ms = editor.run.time * 1e3;
      if (out.current) out.current.textContent = ms < 1000 ? `${ms.toFixed(1)} ms` : `${(ms / 1e3).toFixed(3)} s`;
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [editor]);
  return <output ref={out} className="clock" aria-label="Circuit time" aria-live="off" />;
}

const canOperate = (p: Part) => p.type === 'input' || p.type === 'switch';

/** The engine speaks about circuits; the person drew blocks. */
const explain = (problem: string) => (problem.includes('no unique solution') ? 'A loop with no integrator in it has no single answer. Add an integrator or change a gain.' : problem);
