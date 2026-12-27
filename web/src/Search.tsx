import { useEffect, useMemo, useRef, useState } from 'react';
import { boardProblem } from './circuitBoard';
import { type Editor, useEditor } from './editor';
import { BLOCKS, BLOCK_TYPES, EXAMPLES, isEmpty } from './project';
import { REFLEXES } from './reflexes';
import { PART_NAMES, netsOf, titleOf } from './schematic';
import { noTable } from './truth';

type Command = [text: string, group: string, run: () => void];

export function Search({ editor, onClose, onFigure, onBoard, onTruth }: { editor: Editor; onClose: () => void; onFigure: () => void; onBoard: () => void; onTruth: () => void }) {
  const s = useEditor(editor), dialog = useRef<HTMLDialogElement>(null), results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(''), [active, setActive] = useState(0);
  useEffect(() => { dialog.current!.showModal(); }, []);

  const commands = useMemo<Command[]>(() => {
    const { blocks, wires } = s.project, selected = editor.selected;
    const inputs = blocks.flatMap((b) => Array.from({ length: BLOCKS[b.type].inputs }, (_, port) => ({ b, port })));
    const { schematic } = s.project, nets = schematic && netsOf(schematic);
    const parts = schematic?.parts.filter((p) => p.type !== 'wire' && p.type !== 'ground' && p.type !== 'label') ?? [];
    const forBlocks = (list: Command[]) => (schematic ? [] : list);
    return [
      ...parts.flatMap((p): Command[] => (p.type === 'input' || (p.type === 'switch' && !p.momentary) ? [[`Toggle ${titleOf(p, nets!)}`, PART_NAMES[p.type], () => editor.operate(p.id)]] : [])),
      ...parts.map((p): Command => [`Select ${titleOf(p, nets!)}`, PART_NAMES[p.type], () => editor.set({ selection: { block: p.id } })]),
      ...(schematic && !noTable(schematic) ? [['Truth table', 'Check', onTruth] as Command] : []),
      ...forBlocks(BLOCK_TYPES.map((t): Command => [`Add ${BLOCKS[t].label.toLowerCase()}`, 'Block', () => editor.add(t)])),
      ...blocks.map((b): Command => [`Select ${b.name}`, BLOCKS[b.type].label, () => editor.set({ selection: { block: b.id }, open: null })]),
      ...blocks.filter((b) => b.type !== 'source').map((b): Command => [`Open ${b.name}`, 'Components', () => editor.enter(b.id)]),
      ...(selected ? inputs.filter(({ b, port }) => !wires.some((w) => w.from === selected.id && w.to === b.id && w.port === port))
        .map(({ b, port }): Command => [`Connect ${selected.name} to ${b.name}${BLOCKS[b.type].inputs > 1 ? ` input ${'AB'[port]}` : ''}`, 'Wire', () => editor.connect(selected.id, b.id, port)]) : []),
      [s.playing ? 'Pause' : 'Run', 'Simulation', () => editor.set({ playing: !s.playing })],
      ['Restart', 'Simulation', editor.restart],
      ...forBlocks([
        [s.held ? 'Release reset' : 'Reset integrators', 'Simulation', () => editor.hold(!s.held)],
        ['Compare ideal with components', 'Scope', () => editor.set({ compare: 'both' })],
        ['X-Y view', 'Scope', () => editor.set({ xy: true })],
        ['Time view', 'Scope', () => editor.set({ xy: false })],
      ]),
      ['Fit to screen', 'View', () => editor.set({ fit: s.fit + 1 })],
      ...(s.problem || isEmpty(s.project) ? [] : [['Create figure', 'Export', onFigure] as Command]),
      ...(s.problem || boardProblem(s.project) ? [] : [['Export to EasyEDA', 'Export', onBoard] as Command]),
      ['Save project', 'File', () => void editor.save()],
      ['New empty project', 'File', () => editor.clear()],
      ...Object.entries({ ...EXAMPLES, ...REFLEXES }).map(([name, p]): Command => [`Open ${name.toLowerCase()}`, 'Example', () => editor.load(p)]),
    ];
  }, [editor, onBoard, onFigure, onTruth, s]);
  const words = query.toLowerCase().split(/\s+/);
  const found = commands.filter(([text, group]) => words.every((w) => `${text} ${group}`.toLowerCase().includes(w)));
  const index = Math.min(active, Math.max(0, found.length - 1));
  useEffect(() => { results.current?.children[index]?.scrollIntoView({ block: 'nearest' }); }, [index]);
  const pick = (c: Command | undefined) => { if (c) { dialog.current!.close(); onClose(); c[2](); } };

  return (
    <dialog id="search" ref={dialog} aria-label="Search" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <input
        placeholder={s.project.schematic ? 'Type a command' : 'Add a block, or type a command'} aria-label="Search commands" autoFocus autoComplete="off" value={query}
        role="combobox" aria-expanded aria-controls="results" aria-activedescendant={found.length ? `result-${index}` : undefined}
        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) setActive((index + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length); }
          if (e.key === 'Enter') { e.preventDefault(); pick(found[index]); }
        }}
      />
      <div id="results" ref={results} role="listbox" aria-label="Commands">
        {found.map((c, i) => <button key={`${c[0]}/${c[1]}/${i}`} id={`result-${i}`} role="option" aria-selected={i === index} tabIndex={-1} onClick={() => pick(c)}>{c[0]}<span>{c[1]}</span></button>)}
        {!found.length && <p>Nothing matches. Try “integrator” or “figure”.</p>}
      </div>
    </dialog>
  );
}
