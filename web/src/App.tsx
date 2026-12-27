import { useEffect, useRef, useState } from 'react';
import { BoardDialog } from './BoardDialog';
import { FigureDialog } from './FigureDialog';
import { Inspector } from './Inspector';
import { Scope } from './ScopePanel';
import { SchematicInspector } from './SchematicInspector';
import { Search } from './Search';
import { Stage } from './Stage';
import { TruthDialog } from './TruthDialog';
import { type Editor, useEditor } from './editor';
import { BLOCKS, BLOCK_TYPES, type BlockType, EXAMPLES, isEmpty } from './project';
import { REFLEXES } from './reflexes';

const ICONS: Record<BlockType, React.ReactNode> = {
  integrator: <path d="M5 3h5v22H5zM10 3l24 11-24 11z" />,
  summer: <path d="M7 3l27 11L7 25z" />,
  coefficient: <circle cx="19" cy="14" r="10" />,
  inverter: <><path d="M10 5l19 9-19 9z" /><circle cx="31" cy="14" r="2" /></>,
  source: <><circle cx="19" cy="14" r="10" /><path d="M13 17v-6h6v6h6v-6" /></>,
};

export function App({ editor }: { editor: Editor }) {
  const s = useEditor(editor);
  const [dialog, setDialog] = useState<'search' | 'figure' | 'board' | 'truth' | null>(null);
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
      else if (key === ' ' && target.tagName !== 'BUTTON') { e.preventDefault(); editor.set({ playing: !editor.state.playing }); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [editor]);

  const openBlock = editor.block(s.open);
  return (
    <div
      id="app" className={s.project.schematic ? 'schematic' : undefined}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void editor.openFile(f); }}
    >
      <header>
        <h1>AnalogCompSim<span className="title">{openBlock ? `${s.project.name} / ${openBlock.name}` : s.project.name}</span></h1>
        <span className="space" />
        <select
          aria-label="New project or example" value=""
          onChange={(e) => { if (e.target.value === 'new') editor.clear(); else editor.load(EXAMPLES[e.target.value] ?? REFLEXES[e.target.value]); }}
        >
          <option value="" disabled>New</option>
          <option value="new">Empty project</option>
          <optgroup label="Block diagrams">{Object.keys(EXAMPLES).map((name) => <option key={name}>{name}</option>)}</optgroup>
          <optgroup label="Primal Layers reflexes">{Object.keys(REFLEXES).map((name) => <option key={name}>{name}</option>)}</optgroup>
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
      {!s.project.schematic && <nav aria-label="Add a block">
        {BLOCK_TYPES.map((type) => (
          <button key={type} title={`Add ${BLOCKS[type].label.toLowerCase()}`} onClick={() => editor.add(type)}>
            <svg viewBox="0 0 38 28" aria-hidden="true">{ICONS[type]}</svg>{BLOCKS[type].label}
          </button>
        ))}
      </nav>}
      <Stage editor={editor} />
      <Scope editor={editor} />
      {s.project.schematic ? <SchematicInspector editor={editor} onTruth={() => setDialog('truth')} onBoard={() => setDialog('board')} /> : <Inspector editor={editor} onBoard={() => setDialog('board')} />}
      {dialog === 'search' && <Search editor={editor} onFigure={() => setDialog('figure')} onBoard={() => setDialog('board')} onTruth={() => setDialog('truth')} onClose={() => setDialog((d) => (d === 'search' ? null : d))} />}
      {dialog === 'figure' && <FigureDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'truth' && s.project.schematic && <TruthDialog editor={editor} schematic={s.project.schematic} onClose={() => setDialog(null)} />}
      {dialog === 'board' && <BoardDialog editor={editor} onClose={() => setDialog(null)} />}
    </div>
  );
}
