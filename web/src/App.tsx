import { useEffect, useRef, useState } from 'react';
import { BoardDialog } from './BoardDialog';
import { BomDialog } from './BomDialog';
import type { Pick } from './details';
import { DetailsDialog } from './DetailsDialog';
import { FigureDialog } from './FigureDialog';
import { Inspector } from './Inspector';
import { Scope } from './ScopePanel';
import { SchematicInspector } from './SchematicInspector';
import { Search } from './Search';
import { Stage } from './Stage';
import { TruthDialog } from './TruthDialog';
import { type Editor, useEditor } from './editor';
import { BLOCKS, BLOCK_TYPES, type BlockType, EXAMPLES, isEmpty } from './project';
import { CROSSBARS } from './crossbar';
import { MIXED } from './lamps';
import { NEURAL } from './neurons';
import { REFLEXES } from './reflexes';
import { CHOICES, type Choice, PALETTE } from './wiring';

const ICONS: Record<BlockType, React.ReactNode> = {
  integrator: <path d="M5 3h5v22H5zM10 3l24 11-24 11z" />,
  summer: <path d="M7 3l27 11L7 25z" />,
  coefficient: <circle cx="19" cy="14" r="10" />,
  multiplier: <><rect x="8" y="3" width="22" height="22" rx="3" /><path d="M14 9l10 10M24 9l-10 10" /></>,
  inverter: <><path d="M10 5l19 9-19 9z" /><circle cx="31" cy="14" r="2" /></>,
  source: <><circle cx="19" cy="14" r="10" /><path d="M13 17v-6h6v6h6v-6" /></>,
};

const PART_ICONS: Record<Choice, React.ReactNode> = {
  resistor: <path d="M2 14h7l2-6 4 12 4-12 4 12 4-12 2 6h7" />,
  capacitor: <path d="M2 14h14M16 4v20M22 4v20M22 14h14" />,
  diode: <path d="M2 14h34M13 6l12 8-12 8zM25 6v16" />,
  led: <path d="M2 17h34M13 10l12 7-12 7zM25 10v14M17 8l4-6M23 9l4-6M18 3l3-1v3M24 4l3-1v3" />,
  npn: <path d="M5 14h11M16 5v18M16 11l12-8M16 17l12 8M28 25l-7-1M28 25l-3-6" />,
  pnp: <path d="M5 14h11M16 5v18M16 11l12-8M16 17l12 8M18 9.5l3-6M18 9.5l7 0" />,
  nmos: <path d="M4 14h9M13 7v14M18 5v18M18 8h12V2M18 20h12v6M30 20l-6-3M30 20l-6 3" />,
  pot: <path d="M2 18h7l2-5 4 10 4-10 4 10 4-10 2 5h7M19 2v9M15 7l4 5 4-5" />,
  switch: <><path d="M2 16h9M27 16h9M12 15L25 7" /><circle cx="12" cy="16" r="1.6" /><circle cx="26" cy="16" r="1.6" /></>,
  button: <><path d="M2 18h9M27 18h9M9 11h20M19 11V4" /><circle cx="12" cy="18" r="1.6" /><circle cx="26" cy="18" r="1.6" /></>,
  input: <><rect x="5" y="6" width="16" height="16" rx="3" /><path d="M21 14h14M11 11l2-1v8" /></>,
  gate: <path d="M2 9h9M2 19h9M11 4h8a10 10 0 010 20h-8zM29 14h7" />,
  opamp: <path d="M9 3l20 11L9 25zM3 9h6M3 19h6M29 14h6M12 9h4M12 19h4M14 17v4" />,
  decoder: <path d="M11 3h16v22H11zM5 7h6M5 12h6M5 17h6M5 22h6M27 6h6M27 11h6M27 17h6M27 22h6" />,
  driver: <path d="M11 4h16v20H11zM5 9h6M5 19h6M27 9h6M27 19h6M19 0v4M15 11h8l-2-2M23 17h-8l2 2" />,
  timer: <path d="M10 3h18v22H10zM4 8h6M4 14h6M4 20h6M28 8h6M28 14h6M28 20h6" />,
  motor: <><circle cx="19" cy="14" r="10" /><path d="M14 18v-8l5 6 5-6v8M2 14h7M29 14h7" /></>,
  supply: <path d="M19 26V8M12 8h14M15 3h8M19 0v6" />,
  ground: <path d="M19 3v11M9 14h20M13 19h12M17 24h4" />,
  text: <path d="M9 8V4h20v4M19 4v20M14 24h10" />,
  label: <path d="M2 14h8M10 14l6-7h18v14H16z" />,
};

const partName = (c: Choice) => ({ npn: 'NPN transistor', pnp: 'PNP transistor', nmos: 'MOSFET', timer: '555 timer', led: 'LED' } as Partial<Record<Choice, string>>)[c] ?? PALETTE[c].toLowerCase();

export function App({ editor }: { editor: Editor }) {
  const s = useEditor(editor);
  const [dialog, setDialog] = useState<'search' | 'figure' | 'board' | 'bom' | 'truth' | null>(null), [pick, setPick] = useState<Pick | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  busy.current = dialog === 'figure' || dialog === 'board' || dialog === 'truth';

  useEffect(() => {
    let last = performance.now(), id = requestAnimationFrame(function tick(now) {
      if (!busy.current) editor.frame(Math.min(0.05, Math.max(0, now - last) / 1000));
      last = now;
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [editor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const command = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), target = e.target as HTMLElement;
      if (document.querySelector('dialog[open]')) return;
      if (command && key === 'k') { e.preventDefault(); setDialog('search'); return; }
      if (command && key === 's') { e.preventDefault(); void editor.save(); return; }
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (command && key === 'z') { e.preventDefault(); if (e.shiftKey) editor.redo(); else editor.undo(); }
      else if (command && key === 'y') { e.preventDefault(); editor.redo(); }
      else if (command || e.altKey) return;
      else if (key === 'delete' || key === 'backspace') { e.preventDefault(); editor.remove(); }
      else if (key === 'escape' && editor.state.open) editor.leave();
      else if (key === 'escape') editor.set({ wiring: false, selection: null });
      else if (key === 'r' && editor.selectedPart && !editor.state.open) editor.turn();
      else if (key === 'w' && editor.state.project.schematic) editor.set({ wiring: !editor.state.wiring });
      else if (key === ' ' && target.tagName !== 'BUTTON') { e.preventDefault(); editor.set({ playing: !editor.state.playing }); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [editor]);

  const actions = { onBoard: () => setDialog('board'), onBom: () => setDialog('bom'), onDetails: setPick };
  const openBlock = editor.block(s.open);
  return (
    <div
      id="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void editor.openFile(f); }}
    >
      <header>
        <h1>AnalogCompSim<span className="title">{openBlock ? `${s.project.name} / ${openBlock.name}` : s.project.name}</span></h1>
        <span className="space" />
        <select
          aria-label="New project or example" value=""
          onChange={(e) => { if (e.target.value === 'new') editor.clear(); else if (e.target.value === 'circuit') editor.clearCircuit(); else editor.load(EXAMPLES[e.target.value] ?? REFLEXES[e.target.value] ?? NEURAL[e.target.value] ?? MIXED[e.target.value] ?? CROSSBARS[e.target.value]); }}
        >
          <option value="" disabled>New</option>
          <option value="new">Empty project</option>
          <option value="circuit">Empty circuit</option>
          <optgroup label="Block diagrams">{Object.keys(EXAMPLES).map((name) => <option key={name}>{name}</option>)}</optgroup>
          <optgroup label="Blocks with components">{Object.keys(MIXED).map((name) => <option key={name}>{name}</option>)}</optgroup>
          <optgroup label="Primal Layers reflexes">{Object.keys(REFLEXES).map((name) => <option key={name}>{name}</option>)}</optgroup>
          <optgroup label="Neural circuits">{Object.keys({ ...NEURAL, ...CROSSBARS }).map((name) => <option key={name}>{name}</option>)}</optgroup>
        </select>
        <button onClick={() => file.current!.click()}>Open</button>
        <input
          ref={file} type="file" accept=".json,.txt,application/json,text/plain" hidden aria-label="Project file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void editor.openFile(f); e.target.value = ''; }}
        />
        <button onClick={() => void editor.save()}>Save</button>
        <button onClick={() => setDialog('search')}>Search<kbd>Ctrl K</kbd></button>
        <button onClick={editor.undo} disabled={!s.undo.length}>Undo</button>
        <button onClick={editor.redo} disabled={!s.redo.length}>Redo</button>
        <button className="main" onClick={() => setDialog('figure')} disabled={!!s.problem || isEmpty(s.project)}>Create figure</button>
      </header>
      <nav aria-label="Add">
        <div className="segment" role="group" aria-label="What to add">
          <button aria-pressed={s.palette === 'blocks'} onClick={() => editor.set({ palette: 'blocks' })}>Blocks</button>
          <button aria-pressed={s.palette === 'parts'} onClick={() => editor.set({ palette: 'parts' })}>Parts</button>
        </div>
        {s.project.schematic && <button aria-pressed={s.wiring} title="Draw wires (W)" onClick={() => editor.set({ wiring: !s.wiring })}>
          <svg viewBox="0 0 38 28" aria-hidden="true"><path d="M4 22h15V6h15" /><circle cx="4" cy="22" r="2" /><circle cx="34" cy="6" r="2" /></svg>Wire
        </button>}
        {s.palette === 'blocks' ? BLOCK_TYPES.map((type) => (
          <button key={type} title={`Add ${BLOCKS[type].label.toLowerCase()}`} onClick={() => editor.add(type)}>
            <svg viewBox="0 0 38 28" aria-hidden="true">{ICONS[type]}</svg>{BLOCKS[type].label}
          </button>
        )) : CHOICES.map((c) => (
          <button key={c} title={`Add ${partName(c)}`} onClick={() => editor.addPart(c)}>
            <svg viewBox="0 0 38 28" aria-hidden="true">{PART_ICONS[c]}</svg>{PALETTE[c]}
          </button>
        ))}
      </nav>
      <Stage editor={editor} />
      <Scope editor={editor} />
      {s.project.schematic ? <SchematicInspector editor={editor} {...actions} onTruth={() => setDialog('truth')} /> : <Inspector editor={editor} {...actions} />}
      {dialog === 'search' && <Search editor={editor} onFigure={() => setDialog('figure')} onBoard={() => setDialog('board')} onBom={() => setDialog('bom')} onTruth={() => setDialog('truth')} onClose={() => setDialog((d) => (d === 'search' ? null : d))} />}
      {dialog === 'figure' && <FigureDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'truth' && s.project.schematic && <TruthDialog editor={editor} schematic={s.project.schematic} onClose={() => setDialog(null)} />}
      {dialog === 'bom' && <BomDialog editor={editor} onClose={() => setDialog(null)} />}
      {pick && <DetailsDialog editor={editor} pick={pick} onClose={() => setPick(null)} />}
      {dialog === 'board' && <BoardDialog editor={editor} onClose={() => setDialog(null)} />}
    </div>
  );
}
