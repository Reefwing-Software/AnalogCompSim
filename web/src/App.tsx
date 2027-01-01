import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { AboutDialog } from './AboutDialog';
import { HelpDialog } from './HelpDialog';
import { boardProblem } from './circuitBoard';
import { BoardDialog } from './BoardDialog';
import { BomDialog } from './BomDialog';
import type { Pick } from './details';
import { DetailsDialog } from './DetailsDialog';
import { type NativeItem, desktop } from './desktop';
import { Dialog } from './Dialog';
import { type Editor, useEditor } from './editor';
import { FULL_SCALE } from './draw';
import { FigureDialog } from './FigureDialog';
import { Icon, Mark } from './Icon';
import { Inspector } from './Inspector';
import { Library } from './Library';
import { type Item, MenuBar, keys } from './Menu';
import { Palette } from './Palette';
import { isEmpty } from './project';
import { Runner } from './runner';
import { hasBlocks } from './schematic';
import { SchematicInspector } from './SchematicInspector';
import { Scope } from './ScopePanel';
import { Search } from './Search';
import { ShareDialog } from './ShareDialog';
import { Stage } from './Stage';
import { type Recent, preference, setPreference } from './store';
import { Tutorial } from './Tutorial';
import { DelayDialog } from './DelayDialog';
import { noDelay } from './delay';
import { TruthDialog } from './TruthDialog';
import { noTable } from './truth';
import { canTurn } from './wiring';

type Shown = 'search' | 'figure' | 'board' | 'bom' | 'truth' | 'delay' | 'open' | 'share' | 'about' | 'help' | 'keys';
const SHORTCUTS: [string, string][] = [
  ['Ctrl+K', 'Search every command'], ['Ctrl+S', 'Save'], ['Ctrl+O', 'Open a circuit'], ['Ctrl+Z', 'Undo'], ['Ctrl+Shift+Z', 'Redo'],
  ['Ctrl+C', 'Copy the selection'], ['Ctrl+X', 'Cut the selection'], ['Ctrl+V', 'Paste at the pointer'], ['Ctrl+A', 'Select everything'], ['Shift+click', 'Add to the selection, or take away'],
  ['Space', 'Run or pause'], ['Space+drag', 'Move the view'], ['Pinch', 'Zoom'], ['H', 'Switch dragging between selecting and moving the view'], ['F', 'Hide or show the panels'], ['W', 'Draw wires'], ['R', 'Turn the selected part'], ['Delete', 'Delete the selection'], ['Arrow keys', 'Move the selection'], ['Esc', 'Leave a block or clear the selection'],
];

/** The name of the circuit, which can be changed in place. */
function Title({ editor }: { editor: Editor }) {
  const { project, open, doc, file } = useEditor(editor), [text, setText] = useState(project.name), block = editor.block(open);
  useEffect(() => setText(project.name), [project.name]);
  const apply = () => { const v = text.trim(); if (v && v !== project.name) editor.change({ ...project, name: v }); else setText(project.name); };
  const { edited } = editor;
  useEffect(() => desktop?.title(project.name, edited, file), [project.name, edited, file]);
  return (
    <div className="doc">
      <span className="name" data-text={text}><input aria-label="Circuit name" maxLength={40} size={1} value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></span>
      {block && <span className="in">{block.name}</span>}
      <span className="state">{edited ? (doc || file ? 'Edited' : 'Not saved') : 'Saved'}</span>
    </div>
  );
}

function StatusBar({ editor }: { editor: Editor }) {
  const s = useEditor(editor), [, tick] = useState(0), { project } = s;
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 300); return () => clearInterval(id); }, []);
  const { run } = editor, over = run instanceof Runner ? project.blocks.filter((b) => Math.abs(run.output(b.id, 'component')) > FULL_SCALE) : [];
  const parts = project.schematic?.parts.filter((p) => !['wire', 'ground', 'label', 'text'].includes(p.type)).length;
  return (
    <footer>
      <span className={`lamp ${s.problem && !isEmpty(project) ? 'bad' : s.playing ? 'on' : ''}`}>{s.problem && !isEmpty(project) ? 'Cannot run' : s.held ? 'Held at start values' : s.playing ? 'Running' : 'Paused'}</span>
      <span>{parts === undefined ? `${project.blocks.length} blocks, ${project.wires.length} connections` : `${parts} parts`}</span>
      {(!project.schematic || hasBlocks(project.schematic)) && <span>{project.conditions?.celsius ?? 25} °C</span>}
      {!!project.conditions?.noise && <span>Noise on</span>}
      {project.partSet > 0 && <span>Varied parts, set {project.partSet}</span>}
      <span className="space" />
      {over.length > 0 ? <span className="warn">Overload: {over.map((b) => b.name).join(', ')}</span> : run instanceof Runner && project.blocks.length > 0 && <span>All blocks within ±{FULL_SCALE} V</span>}
    </footer>
  );
}

/** The recent circuits as a menu. Those that share a name also say where they are. */
function recentItems(editor: Editor): Item[] {
  const { recent } = editor.state;
  const place = (r: Recent) => (r.kind === 'example' ? 'example' : r.kind === 'kept' ? 'my circuits' : r.id.split(/[\\/]/).at(-2) || r.id);
  return [
    ...recent.map((r): Item => ({
      id: `${r.kind}:${r.id}`, text: recent.some((o) => o !== r && o.name === r.name) ? `${r.name} (${place(r)})` : r.name, run: () => void editor.openRecent(r),
    })),
    ...(recent.length ? ['-' as const] : []), { text: 'Clear menu', disabled: !recent.length, run: () => editor.clearRecent() },
  ];
}

const within = (v: number, low: number, high: number) => Math.round(Math.max(low, Math.min(high, v)));
/** The parts list holds icons with names, or is a narrow strip of icons. There is no width between. */
const ICONS = 52, NAMES = 150;
const leftWidth = (w: number) => (w < (ICONS + NAMES) / 2 ? ICONS : within(w, NAMES, 560));

/** A line between two panels. Dragging it or the arrow keys change the size of the panel `of`, and a double click brings back the usual size. */
function Splitter({ id, of, label, at, onSize }: { id: string; of: string; label: string; at: (x: number, y: number) => number; onSize: (size: number) => void }) {
  const upright = id !== 'split', grab = useRef(0);
  const size = () => { const r = document.querySelector(`#app > ${of}`)!.getBoundingClientRect(); return upright ? r.width : r.height; };
  const [now, setNow] = useState<number>();
  useEffect(() => {
    const observer = new ResizeObserver(() => setNow(Math.round(size())));
    observer.observe(document.querySelector(`#app > ${of}`)!);
    return () => observer.disconnect();
  }, [of]);
  const grows = { split: 'ArrowUp', 'split-left': 'ArrowRight', 'split-right': 'ArrowLeft' }[id], shrinks = { split: 'ArrowDown', 'split-left': 'ArrowLeft', 'split-right': 'ArrowRight' }[id];
  return (
    <div
      id={id} className="splitter" role="separator" tabIndex={0} aria-orientation={upright ? 'vertical' : 'horizontal'} aria-label={label} aria-valuenow={now} title="Drag to resize. Double-click for the usual size."
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); grab.current = size() - at(e.clientX, e.clientY); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) onSize(at(e.clientX, e.clientY) + grab.current); }}
      onKeyDown={(e) => {
        if (e.key !== grows && e.key !== shrinks) return;
        e.preventDefault();
        // From the strip of icons the next size up has names.
        onSize(id === 'split-left' && e.key === grows && size() < NAMES ? NAMES : size() + (e.key === grows ? 20 : -20));
      }}
      onDoubleClick={() => onSize(0)}
    />
  );
}

/** Also gives what was copied to the rest of the computer. If the browser refuses, it can still be pasted here. */
const toClipboard = (text: string | null) => { if (text) navigator.clipboard?.writeText(text).catch(() => {}); };

export function App({ editor }: { editor: Editor }) {
  const s = useEditor(editor), { project } = s;
  const [dialog, setDialog] = useState<Shown | null>(null), [pick, setPick] = useState<Pick | null>(null), [tutorial, setTutorial] = useState(0); // counts up, so that asking again starts again
  const [look, setLook] = useState(() => preference('look', { left: true, right: true, scope: true, height: 0, leftWidth: 0, rightWidth: 0, theme: '' as '' | 'light' | 'dark' }));
  const change = (values: Partial<typeof look>) => setLook((l) => { const next = { ...l, ...values }; setPreference('look', next); return next; });
  const file = useRef<HTMLInputElement>(null), app = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  busy.current = dialog === 'figure' || dialog === 'board' || dialog === 'truth' || dialog === 'delay';
  const bare = !look.left && !look.right && !look.scope;
  const focus = () => change({ left: bare, right: bare, scope: bare });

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
      if (command && key === 'o') { e.preventDefault(); setDialog('open'); return; }
      if (command && key === 's') { e.preventDefault(); if (e.shiftKey) void editor.download(); else editor.save(); return; }
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.closest('.menu')) return;
      if (command && key === 'z') { e.preventDefault(); if (e.shiftKey) editor.redo(); else editor.undo(); }
      else if (command && key === 'y') { e.preventDefault(); editor.redo(); }
      else if (command && key === 'a') { e.preventDefault(); editor.selectAll(); }
      else if (command || e.altKey) return;
      else if (key === 'delete' || key === 'backspace') { e.preventDefault(); editor.remove(); }
      else if (key === 'escape' && editor.state.open) editor.leave();
      else if (key === 'escape') editor.set({ wiring: false, selection: null });
      else if (key === 'r' && editor.selectedPart && !editor.state.open) editor.turn();
      else if (key === 'w' && editor.state.project.schematic) editor.set({ wiring: !editor.state.wiring, hand: false });
      else if (key === 'h') editor.set({ hand: !editor.state.hand, wiring: false });
      else if (key === 'f') focus();
      else if (key === ' ') {
        // Space alone runs or pauses once it is let go. With a drag it moves the view. On a button it still presses the button.
        const button = target.tagName === 'BUTTON';
        if (!button) e.preventDefault();
        if (!e.repeat) { editor.spaceUsed = button; editor.set({ space: true }); }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !editor.state.space) return;
      editor.set({ space: false, ...(editor.spaceUsed ? {} : { playing: !editor.state.playing }) });
    };
    const letGo = () => { if (editor.state.space) editor.set({ space: false }); };
    addEventListener('keydown', onKey);
    addEventListener('keyup', onKeyUp);
    addEventListener('blur', letGo);
    return () => { removeEventListener('keydown', onKey); removeEventListener('keyup', onKeyUp); removeEventListener('blur', letGo); };
  });

  // The browser's own copy, cut and paste, which the menus of the desktop app also send. In a text field they are about the text.
  useEffect(() => {
    const onClipboard = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (document.querySelector('dialog[open]') || target.closest?.('input, select, textarea') || !e.clipboardData) return;
      if (e.type === 'paste') { const text = e.clipboardData.getData('text/plain'); if (text.trim()) { e.preventDefault(); editor.paste(text); } return; }
      if (getSelection()?.toString()) return;
      const text = e.type === 'cut' ? editor.cut() : editor.copy();
      if (text) { e.preventDefault(); e.clipboardData.setData('text/plain', text); }
    };
    for (const type of ['copy', 'cut', 'paste'] as const) addEventListener(type, onClipboard);
    return () => { for (const type of ['copy', 'cut', 'paste'] as const) removeEventListener(type, onClipboard); };
  }, [editor]);

  const learn = () => setTutorial((n) => Math.abs(n) + 1);
  const setTheme = (theme: typeof look.theme) => { if (theme) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme; change({ theme }); };
  const stopped = !!s.problem || isEmpty(project), noBoard = isEmpty(project) ? 'The circuit is empty.' : s.problem ? 'The circuit cannot run.' : boardProblem(project);
  const board = { disabled: !!noBoard, note: noBoard || undefined }, selected = s.selection !== null && !s.open, part = editor.selectedPart, copies = selected && editor.chosen.length > 0;
  const menus: { label: string; name: string; items: Item[] }[] = [
    { label: 'File', name: 'File', items: [
      { text: 'New block diagram', run: () => editor.clear() }, { text: 'New circuit', run: () => editor.clearCircuit() }, { text: 'Open…', key: 'Ctrl+O', run: () => setDialog('open') }, { text: 'Open a file…', run: () => file.current!.click() }, { text: 'Open recent', items: recentItems(editor) }, '-',
      { text: 'Save', key: 'Ctrl+S', run: () => editor.save() }, ...(desktop ? [{ text: 'Save a copy', run: () => void editor.download('copy') }] : []), // on the web it would do the same as Save as file
      { text: 'Save as file', key: 'Ctrl+Shift+S', run: () => void editor.download() }, '-',
      { text: 'Share…', run: () => setDialog('share') },
    ] },
    { label: 'Edit', name: 'Edit', items: [
      { text: 'Undo', key: 'Ctrl+Z', disabled: !s.undo.length, run: editor.undo }, { text: 'Redo', key: 'Ctrl+Shift+Z', disabled: !s.redo.length, run: editor.redo }, '-',
      ...(project.schematic ? [{ text: 'Draw wires', key: 'W', checked: s.wiring, run: () => editor.set({ wiring: !s.wiring, hand: false }) }, { text: 'Turn', key: 'R', disabled: !part || !canTurn(part) || !!s.open, run: () => editor.turn() }] : []),
      { text: 'Cut', key: 'Ctrl+X', disabled: !copies, run: () => toClipboard(editor.cut()) }, { text: 'Copy', key: 'Ctrl+C', disabled: !copies, run: () => toClipboard(editor.copy()) },
      { text: 'Paste', key: 'Ctrl+V', disabled: !editor.clip || !!s.open, run: () => editor.paste() }, { text: 'Select all', key: 'Ctrl+A', disabled: isEmpty(project) || !!s.open, run: () => editor.selectAll() },
      { text: 'Delete', key: 'Del', disabled: !selected, run: () => editor.remove() }, '-', { text: 'Search commands…', key: 'Ctrl+K', run: () => setDialog('search') },
    ] },
    { label: 'View', name: 'View', items: [
      { text: 'Parts list', checked: look.left, run: () => change({ left: !look.left }) }, { text: 'Inspector', checked: look.right, run: () => change({ right: !look.right }) }, { text: 'Scope', checked: look.scope, run: () => change({ scope: !look.scope }) },
      { text: bare ? 'Show the panels' : 'Hide the panels', key: 'F', run: focus }, { text: 'Fit to screen', run: () => editor.set({ fit: s.fit + 1 }) }, { text: 'Drag to move the view', key: 'H', checked: s.hand, run: () => editor.set({ hand: !s.hand, wiring: false }) }, '-',
      { text: 'Mouse wheel: Zoom', checked: s.wheel === 'zoom', run: () => editor.setWheel('zoom') }, { text: 'Mouse wheel: Move view', checked: s.wheel === 'move', run: () => editor.setWheel('move') }, '-',
      { text: 'Match the system', checked: !look.theme, run: () => setTheme('') }, { text: 'Light', checked: look.theme === 'light', run: () => setTheme('light') }, { text: 'Dark', checked: look.theme === 'dark', run: () => setTheme('dark') },
      ...(project.schematic && !(noTable(project.schematic) && noDelay(project.schematic)) ? ['-' as const] : []),
      ...(project.schematic && !noTable(project.schematic) ? [{ text: 'Truth table…', run: () => setDialog('truth') }] : []),
      ...(project.schematic && !noDelay(project.schematic) ? [{ text: 'Delay…', disabled: stopped, run: () => setDialog('delay') }] : []),
    ] },
    { label: 'Help', name: 'Help', items: [{ text: 'Getting started tutorial', run: learn }, { text: 'How it works and how accurate it is', run: () => setDialog('help') }, { text: 'Keyboard and mouse', run: () => setDialog('keys') }, { text: 'About AnalogCompSim', run: () => setDialog('about') }] },
  ];
  const exports: Item[] = [
    { text: 'Picture or animation…', note: 'PNG or GIF for Medium, PNG for IEEE', disabled: stopped, run: () => setDialog('figure') },
    { text: 'EasyEDA schematic…', ...board, note: board.note ?? 'For a PCB, with parts stocked by LCSC', run: () => setDialog('board') },
    { text: 'Bill of materials…', ...board, note: board.note ?? 'CSV, text or PDF', run: () => setDialog('bom') },
  ];
  // The desktop app shows these menus as native ones. A dialog keeps them from acting, as it does in the page.
  const inDialog = dialog !== null || pick !== null, actions = new Map<string, () => void>();
  const describe = (menu: string, items: Item[]): NativeItem[] => items.map((item) => {
    if (item === '-') return item;
    if ('items' in item) return { text: item.text, items: describe(`${menu}/${item.text}`, item.items) };
    const id = `${menu}/${item.id ?? item.text}`;
    actions.set(id, item.run);
    return { id, text: item.text, key: item.key, checked: item.checked, disabled: inDialog || !!item.disabled };
  });
  const described = desktop && menus.map(({ name, items }) => ({ text: name, items: [...describe(name, items), ...(name === 'File' ? [{ text: 'Export', items: describe('Export', exports) }] : [])] }));
  const native = JSON.stringify(described), act = useRef(actions);
  act.current = actions;
  useEffect(() => { if (native) desktop?.menus(JSON.parse(native)); }, [native]);
  useEffect(() => {
    if (!desktop) return;
    desktop.onMenu((id) => {
      // In a text field, Undo and Redo are about the text.
      const typing = document.activeElement?.matches('input:not([type=range]):not([type=checkbox]), textarea');
      if (typing && (id === 'Edit/Undo' || id === 'Edit/Redo')) document.execCommand(id === 'Edit/Undo' ? 'undo' : 'redo');
      else if (typing && id === 'Edit/Select all') document.execCommand('selectAll');
      else if (id === 'Edit/Select all' && document.querySelector('dialog[open]')) return;
      else act.current.get(id)?.();
    });
    desktop.onOpen((path, name, text) => {
      document.querySelectorAll('dialog').forEach((d) => d.close());
      editor.openText(text, name, path);
    });
    void editor.findFile().then(desktop.ready);
  }, [editor]);

  /** Sizes that were dragged. The style sheet keeps them from crowding out the diagram in a small window. */
  const style = {
    ...(look.height ? { '--scope': `min(${look.height}px, 60%)` } : {}), ...(look.leftWidth ? { '--left': `${look.leftWidth}px` } : {}), ...(look.rightWidth ? { '--right': `${look.rightWidth}px` } : {}),
  } as CSSProperties;
  const edge = () => app.current!.getBoundingClientRect();

  return (
    <div
      id="app" ref={app} style={style} className={[look.left ? '' : 'no-left', look.right ? '' : 'no-right', look.scope ? '' : 'no-scope'].join(' ')}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void editor.openFile(f); }}
    >
      <header>
        <button className="quiet brand" aria-label={desktop ? 'About AnalogCompSim' : 'About AnalogCompSim, Preview'} title="About AnalogCompSim" onClick={() => setDialog('about')}><Mark /><h1>AnalogCompSim</h1>{!desktop && <span className="preview">Preview</span>}</button>
        {!desktop && <MenuBar menus={menus} />}
        <Title editor={editor} />
        <div className="tail">
          <button className="icon quiet" aria-label="Undo" title={`Undo (${keys('Ctrl+Z')})`} onClick={editor.undo} disabled={!s.undo.length}><Icon name="undo" /></button>
          <button className="icon quiet" aria-label="Redo" title={`Redo (${keys('Ctrl+Shift+Z')})`} onClick={editor.redo} disabled={!s.redo.length}><Icon name="redo" /></button>
          <button className="icon quiet" aria-label="Search" title={`Search commands (${keys('Ctrl+K')})`} onClick={() => setDialog('search')}><Icon name="search" /></button>
          <button className="share-button" aria-label="Share" title="Share this circuit" onClick={() => setDialog('share')}><Icon name="share" /><span>Share</span></button>
          <MenuBar className="end" menus={[{ name: 'Export', label: <>Export<Icon name="down" /></>, className: 'main', items: exports }]} />
        </div>
        <input
          ref={file} type="file" accept=".acsim,.json,.txt,application/json,text/plain" hidden aria-label="Project file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void editor.openFile(f); e.target.value = ''; }}
        />
      </header>
      {look.left && <Palette editor={editor} />}
      <div className="middle">
        {tutorial > 0 && <Tutorial key={tutorial} editor={editor} onStart={() => change({ left: true, right: true, scope: true })} onClose={() => setTutorial((n) => -n)} />}
        <Stage editor={editor} />
      </div>
      {look.left && <Splitter id="split-left" of="nav" label="Width of the parts list" at={(x) => x - edge().left} onSize={(w) => change({ leftWidth: w && leftWidth(w) })} />}
      {look.right && <Splitter key={project.schematic ? 'circuit' : 'blocks'} id="split-right" of="aside" label="Width of the inspector" at={(x) => edge().right - x} onSize={(w) => change({ rightWidth: w && within(w, 220, 560) })} />}
      {look.scope && <Splitter id="split" of="#scope" label="Height of the scope" at={(_, y) => document.getElementById('scope')!.getBoundingClientRect().bottom - y} onSize={(h) => change({ height: h && within(h, 150, edge().height - 300) })} />}
      {look.scope && <Scope editor={editor} />}
      {look.right && (project.schematic ? <SchematicInspector editor={editor} onDetails={setPick} onTruth={() => setDialog('truth')} onDelay={() => setDialog('delay')} /> : <Inspector editor={editor} onDetails={setPick} />)}
      <StatusBar editor={editor} />
      {dialog === 'search' && <Search editor={editor} onFigure={() => setDialog('figure')} onBoard={() => setDialog('board')} onBom={() => setDialog('bom')} onTruth={() => setDialog('truth')} onDelay={() => setDialog('delay')} onShare={() => setDialog('share')} onTutorial={learn} onHelp={() => setDialog('help')} onAbout={() => setDialog('about')} onClose={() => setDialog((d) => (d === 'search' ? null : d))} />}
      {dialog === 'open' && <Library editor={editor} onFile={() => file.current!.click()} onClose={() => setDialog(null)} />}
      {dialog === 'share' && <ShareDialog editor={editor} onFigure={() => setDialog('figure')} onClose={() => setDialog((d) => (d === 'share' ? null : d))} />}
      {dialog === 'about' && <AboutDialog editor={editor} onHelp={() => setDialog('help')} onClose={() => setDialog((d) => (d === 'about' ? null : d))} />}
      {dialog === 'help' && <HelpDialog onClose={() => setDialog(null)} />}
      {dialog === 'keys' && <Dialog title="Keyboard and mouse" className="keys" onClose={() => setDialog(null)}>{() => <dl>{[...SHORTCUTS, ...(s.wheel === 'zoom' ? [['Scroll', 'Zoom']] : [['Scroll', 'Move the view'], ['Ctrl+scroll', 'Zoom']])].map(([k, does]) => <div key={k}><dt>{does}</dt><dd><kbd>{keys(k)}</kbd></dd></div>)}</dl>}</Dialog>}
      {dialog === 'figure' && <FigureDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'delay' && project.schematic && <DelayDialog editor={editor} schematic={project.schematic} onClose={() => setDialog(null)} />}
      {dialog === 'truth' && project.schematic && <TruthDialog editor={editor} schematic={project.schematic} onClose={() => setDialog(null)} />}
      {dialog === 'bom' && <BomDialog editor={editor} onClose={() => setDialog(null)} />}
      {pick && <DetailsDialog editor={editor} pick={pick} onClose={() => setPick(null)} />}
      {dialog === 'board' && <BoardDialog editor={editor} onClose={() => setDialog(null)} />}
    </div>
  );
}
