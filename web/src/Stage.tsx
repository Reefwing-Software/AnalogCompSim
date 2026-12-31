// The canvas: pan, zoom, select, move and wire blocks.
import { useCallback, useEffect, useRef } from 'react';
import { usePaint } from './canvas';
import { drawDiagram, drawParts, line } from './draw';
import { drawSchematic } from './drawSchematic';
import { type Editor, SPEEDS, useEditor } from './editor';
import { type Box, type Camera, type Point, blockAt, diagramBox, frame, inPort, inPortAt, outPort, outPortAt, partsBox, route, wireAt } from './geometry';
import { type Block, type Project, isEmpty } from './project';
import { type Readings, SchematicRunner, previewOf } from './runner';
import { type Part, blocksOf, partAt, schematicBox } from './schematic';
import { boxOf, idsIn, idsOf, moved, selectionOf, toggled } from './selection';
import { Icon } from './Icon';
import { pageTheme } from './theme';
import { type At, GRID, drawWire, endAt, moveParts, snap } from './wiring';

type Drag =
  /** A part of a circuit, with the others that are selected. Until it moves, this can still be a click. */
  | { kind: 'part'; id: string; ids: string[]; from: Point; moved: boolean; at?: string }
  /** A wire of a circuit, from an end or from anywhere. */
  | { kind: 'draw'; from: At; moved: boolean; at?: string }
  | { kind: 'wire'; from: Block }
  | { kind: 'block'; block: Block; ids: string[]; dx: number; dy: number; moved: boolean }
  /** A box around what to select, besides `base`. */
  | { kind: 'box'; from: Point; x: number; y: number; base: string[]; moved: boolean }
  | { kind: 'pan'; x: number; y: number; camera: Camera };

const clampZoom = (z: number) => Math.max(0.1, Math.min(4, z));

export function Stage({ editor }: { editor: Editor }) {
  const s = useEditor(editor);
  const canvas = useRef<HTMLCanvasElement>(null), section = useRef<HTMLElement>(null), bar = useRef<HTMLDivElement>(null);
  const camera = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const drag = useRef<Drag | null>(null), pointer = useRef<Point>({ x: 0, y: 0 });
  const moving = useRef<{ ids: string[]; dx: number; dy: number } | null>(null); // blocks being dragged, not yet in the project
  const over = useRef<{ clientX: number; clientY: number } | null>(null); // where the pointer is, while it is over the diagram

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

  const world = (e: { clientX: number; clientY: number }): Point => {
    const r = canvas.current!.getBoundingClientRect(), c = camera.current;
    return { x: (e.clientX - r.left - r.width / 2) / c.zoom + c.x, y: (e.clientY - r.top - r.height / 2) / c.zoom + c.y };
  };
  useEffect(() => {
    editor.centre = () => [camera.current.x, camera.current.y];
    editor.target = () => { if (!over.current) return editor.centre(); const { x, y } = world(over.current); return [x, y]; };
    editor.sees = ([l, t, r, b]: Box) => {
      const v = canvas.current!.getBoundingClientRect(), from = world({ clientX: v.left, clientY: v.top }), to = world({ clientX: v.right, clientY: v.bottom - bar.current!.offsetHeight - 12 });
      return l >= from.x && t >= from.y && r <= to.x && b <= to.y;
    };
  }, [editor]);
  const zoomBy = (factor: number) => { camera.current = { ...camera.current, zoom: clampZoom(camera.current.zoom * factor) }; };

  // React adds wheel listeners as passive, which cannot stop the page from scrolling.
  useEffect(() => {
    const c = canvas.current!;
    const zoomAt = (e: { clientX: number; clientY: number }, factor: number) => {
      const p = world(e), old = camera.current, zoom = clampZoom(old.zoom * factor), k = old.zoom / zoom;
      camera.current = { x: p.x - (p.x - old.x) * k, y: p.y - (p.y - old.y) * k, zoom };
    };
    const onWheel = (e: WheelEvent) => {
      const pageScrolls = document.documentElement.scrollHeight > innerHeight + 2;
      if (pageScrolls && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? c.clientHeight : 1; // Firefox can count in lines
      // A pinch on a trackpad arrives as a scroll with Ctrl, in smaller steps than those of a wheel.
      if (e.ctrlKey || e.metaKey) return zoomAt(e, Math.exp(-Math.max(-50, Math.min(50, e.deltaY * unit)) * (Math.abs(e.deltaY * unit) < 50 ? 0.01 : 0.004)));
      if (editor.state.wheel === 'zoom') return zoomAt(e, Math.exp(-e.deltaY * unit * 0.0015));
      const { x, y, zoom } = camera.current;
      camera.current = { x: x + (e.deltaX * unit) / zoom, y: y + (e.deltaY * unit) / zoom, zoom };
    };
    // Safari reports a pinch in its own way.
    let last = 1;
    const onPinch = (e: Event) => {
      const { scale, clientX, clientY } = e as Event & { scale: number; clientX: number; clientY: number };
      e.preventDefault();
      if (e.type === 'gesturechange' && !drag.current) zoomAt({ clientX, clientY }, scale / last);
      last = scale;
    };
    for (const type of ['gesturestart', 'gesturechange']) c.addEventListener(type, onPinch);
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => { c.removeEventListener('wheel', onWheel); for (const type of ['gesturestart', 'gesturechange']) c.removeEventListener(type, onPinch); };
  }, []);

  const shown = (): Project => {
    const m = moving.current, { project } = editor.state;
    return m ? moved(project, m.ids, m.dx, m.dy) : project;
  };

  /** What is selected if the box ends at the pointer. */
  const boxed = (d: Extract<Drag, { kind: 'box' }>) => [...new Set([...d.base, ...idsIn(editor.state.project, boxOf(d.from, pointer.current))])];

  usePaint(canvas, (g, width, height) => {
    const t = pageTheme(), c = camera.current, { compare, open } = editor.state, project = shown(), b = drag.current;
    const box = b?.kind === 'box' && b.moved ? b : null, selection = box ? selectionOf(boxed(box)) : editor.state.selection;
    g.fillStyle = t.grid;
    const drawBox = ({ from }: { from: Point }) => {
      const [x, y, r, b] = boxOf(from, pointer.current);
      g.fillStyle = g.strokeStyle = t.select;
      g.lineWidth = 1.2 / c.zoom;
      g.globalAlpha = 0.12; g.fillRect(x, y, r - x, b - y); g.globalAlpha = 1;
      g.strokeRect(x, y, r - x, b - y);
    };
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
      const e = edit.current;
      drawSchematic(g, e ?? project.schematic!, e?.readings ?? editor.run, t, { flow: editor.flow, selected: idsOf(selection) });
      if (near.current) { g.strokeStyle = t.select; g.lineWidth = 1.8; g.beginPath(); g.arc(...near.current, 5, 0, 7); g.stroke(); }
      if (box) drawBox(box);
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
    if (box) drawBox(box);
  });

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drag.current || e.button > 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = world(e), { open, project, hand, space } = editor.state, touch = e.pointerType === 'touch', add = e.shiftKey && !touch;
    pointer.current = p;
    const pan = () => { drag.current = { kind: 'pan', x: e.clientX, y: e.clientY, camera: camera.current }; };
    if (space) editor.spaceUsed = true;
    if (open || hand || space || e.button) { e.currentTarget.style.cursor = 'grabbing'; return pan(); }
    // A finger on the background moves the view, because it has no other way to.
    const empty = () => { if (touch) pan(); else drag.current = { kind: 'box', from: p, x: e.clientX, y: e.clientY, base: add ? editor.chosen : [], moved: false }; };
    const toggle = (id: string) => editor.set({ selection: selectionOf(toggled(project, editor.chosen, id)) });
    if (project.schematic) {
      const part = partAt(project.schematic, p), end = add ? null : endNear(p, e.pointerType);
      if (editor.state.wiring || end) { drag.current = { kind: 'draw', from: end ?? [snap(p.x), snap(p.y)], moved: false }; near.current = drag.current.from; return; }
      if (add) return part ? toggle(part.id) : empty();
      const { chosen } = editor, ids = part ? (chosen.includes(part.id) ? chosen : [part.id]) : [];
      editor.set({ selection: selectionOf(ids) });
      if (!part) return empty();
      if (part.type === 'switch' && part.momentary) editor.press(part.id);
      drag.current = { kind: 'part', id: part.id, ids, from: p, moved: false };
      return;
    }
    const from = add ? undefined : outPortAt(project, p, touch ? 22 : 14);
    if (from) { drag.current = { kind: 'wire', from }; return; }
    const block = blockAt(project, p);
    if (block) {
      if (add) return toggle(block.id);
      const { chosen } = editor, ids = chosen.includes(block.id) ? chosen : [block.id];
      drag.current = { kind: 'block', block, ids, dx: block.x - p.x, dy: block.y - p.y, moved: false };
      editor.set({ selection: selectionOf(ids) });
      return;
    }
    if (add) return empty();
    const wire = wireAt(project, p);
    editor.set({ selection: wire ? { wire } : null });
    empty();
  };
  const endNear = (p: Point, pointerType: string) => endAt(editor.state.project.schematic!.parts, p.x, p.y, Math.max(4, Math.min(8, (pointerType === 'touch' ? 14 : 7) / camera.current.zoom))) ?? null;
  /** Where a drag of a circuit has reached: the parts as they would be if it ended here. */
  const dragged = (d: Extract<Drag, { kind: 'part' | 'draw' }>, p: Point, pointerType: string): Part[] => {
    const { parts } = editor.state.project.schematic!;
    if (d.kind === 'part') return moveParts(parts, d.ids, snap(p.x - d.from.x), snap(p.y - d.from.y));
    return drawWire(parts, d.from, endNear(p, pointerType) ?? [snap(p.x), snap(p.y)]);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = world(e), d = drag.current, { open, project, hand, space } = editor.state;
    pointer.current = p;
    over.current = { clientX: e.clientX, clientY: e.clientY };
    if (!d && (open || hand || space)) { near.current = null; e.currentTarget.style.cursor = 'grab'; return; }
    if (!d && project.schematic) {
      const part = partAt(project.schematic, p), { wiring } = editor.state;
      near.current = e.pointerType === 'touch' ? null : endNear(p, e.pointerType);
      e.currentTarget.style.cursor = wiring || near.current ? 'crosshair' : part ? (canOperate(part) ? 'pointer' : 'move') : 'default';
    } else if (!d) {
      e.currentTarget.style.cursor = outPortAt(project, p) ? 'crosshair' : blockAt(project, p) ? 'move' : wireAt(project, p) ? 'pointer' : 'default';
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
      const dx = Math.round((p.x + d.dx) / 10) * 10 - d.block.x, dy = Math.round((p.y + d.dy) / 10) * 10 - d.block.y;
      if (dx || dy) d.moved = true;
      moving.current = { ids: d.ids, dx, dy };
    } else if (d.kind === 'box' && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) {
      d.moved = true;
    }
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current, m = moving.current;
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
    if (d?.kind === 'pan') e.currentTarget.style.cursor = '';
    if (d?.kind === 'box' && d.moved) { pointer.current = world(e); editor.set({ selection: selectionOf(boxed(d)) }); }
    if (m) editor.move(m.ids, m.dx, m.dy);
    // A click on one of several selects that one.
    if (d?.kind === 'block' && !d.moved && d.ids.length > 1) editor.set({ selection: { block: d.block.id } });
    if (d?.kind === 'wire') {
      const to = inPortAt(editor.state.project, world(e));
      if (to) editor.connect(d.from.id, to.block.id, to.port);
    }
  };
  const key = (e: React.KeyboardEvent) => {
    const b = editor.selected, part = editor.selectedPart, by = part ? GRID : 10, steps: Record<string, [number, number]> = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] };
    const { chosen } = editor;
    if (chosen.length > 1 && !s.open && steps[e.key]) { e.preventDefault(); const [dx, dy] = steps[e.key], k = s.project.schematic ? GRID / 10 : 1; editor.move(chosen, dx * k, dy * k, 'group.move'); }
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
        aria-label={s.project.schematic ? 'Circuit diagram. Use Search to add, select or connect parts from the keyboard, the arrow keys to move what is selected, and R to turn a part.' : 'Circuit diagram. Use Search to add, select or connect blocks from the keyboard.'}
        onPointerDown={down} onPointerMove={move} onPointerUp={up}
        onPointerCancel={() => { drag.current = moving.current = edit.current = near.current = null; editor.release(); }}
        onPointerLeave={() => { over.current = null; if (!drag.current) near.current = null; }}
        onDoubleClick={(e) => { if (!s.open) { const { project } = editor.state; editor.enter(project.schematic ? partAt(project.schematic, world(e))?.id : blockAt(project, world(e))?.id); } }}
        data-hand={s.hand || s.space || undefined}
        // The middle button moves the view. On some systems it would also scroll or paste.
        onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }} onMouseUp={(e) => { if (e.button === 1) e.preventDefault(); }}
        onKeyDown={key}
      />
      {s.open && <button id="back" onClick={editor.leave}><Icon name="back" />Back to diagram</button>}
      <div id="messages">
        {s.problem && !isEmpty(s.project) && <p role="alert" className="warn">This {s.project.schematic ? 'circuit' : 'diagram'} cannot run. {s.project.schematic && !blocksOf(s.project.schematic).length ? s.problem : explain(s.problem)}</p>}
        {s.notice && <p role="alert" className="warn">{s.notice} <button onClick={() => editor.set({ notice: null })}>Close</button></p>}
        <div role="status">{s.done && <p key={s.done.id}>{s.done.text}</p>}</div>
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
          <button className="icon" aria-label="Move the view" aria-pressed={s.hand} title="Drag to move the view instead of selecting (H). Holding Space does the same." onClick={() => editor.set({ hand: !s.hand, wiring: false })}><Icon name="hand" /></button>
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

const canOperate = (p: Part) => p.type === 'input' || p.type === 'switch' || p.type === 'photodiode';

/** The engine speaks about circuits; the person drew blocks. */
const explain = (problem: string) => (problem.includes('no unique solution') ? 'A loop with no integrator in it has no single answer. Add an integrator or change a gain.' : problem);
