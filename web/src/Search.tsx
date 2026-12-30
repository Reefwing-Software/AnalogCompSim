import { useEffect, useMemo, useRef, useState } from 'react';
import { boardProblem } from './circuitBoard';
import { noDelay } from './delay';
import { type Editor, useEditor } from './editor';
import { BLOCKS, BLOCK_TYPES, isEmpty } from './project';
import { SUPPLIED } from './examples';
import { PART_NAMES, type Part, blocksOf, endUsed, ends, netsOf, pinName, titleOf } from './schematic';
import { noTable } from './truth';
import { CHOICES, PALETTE, canTurn } from './wiring';

type Command = [text: string, group: string, run: () => void];

export function Search({ editor, onClose, onFigure, onBoard, onBom, onTruth, onDelay, onShare, onTutorial, onHelp, onAbout }: { editor: Editor; onClose: () => void; onShare: () => void; onTutorial: () => void; onHelp: () => void; onAbout: () => void; onFigure: () => void; onBoard: () => void; onBom: () => void; onTruth: () => void; onDelay: () => void }) {
  const s = useEditor(editor), dialog = useRef<HTMLDialogElement>(null), results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(''), [active, setActive] = useState(0);
  useEffect(() => { dialog.current!.showModal(); }, []);

  const commands = useMemo<Command[]>(() => {
    const { blocks, wires } = s.project, selected = editor.selected;
    const inputs = blocks.flatMap((b) => Array.from({ length: BLOCKS[b.type].inputs }, (_, port) => ({ b, port })));
    const { schematic } = s.project, nets = schematic && netsOf(schematic);
    const parts = schematic?.parts.filter((p) => p.type !== 'wire' && p.type !== 'ground' && p.type !== 'label') ?? [];
    const part = editor.selectedPart, pins = (p: Part) => ends(p).flatMap((at, i) => (endUsed(p, i) ? [{ at, name: `${titleOf(p, nets!)}${ends(p).length > 1 ? ` ${pinName(p, i)}` : ''}`, net: nets!.at(at) }] : []));
    const inside = blocksOf(schematic), forBlocks = (list: Command[]) => (schematic && !inside.length ? [] : list);
    return [
      ...parts.flatMap((p): Command[] => (p.type === 'input' || p.type === 'photodiode' || (p.type === 'switch' && !p.momentary) ? [[`Toggle ${titleOf(p, nets!)}`, PART_NAMES[p.type], () => editor.operate(p.id)]] : [])),
      ...parts.map((p): Command => [`Select ${titleOf(p, nets!)}`, PART_NAMES[p.type], () => editor.set({ selection: { block: p.id } })]),
      ...CHOICES.map((c): Command => [`Add ${PALETTE[c] === PALETTE[c].toUpperCase() ? PALETTE[c] : PALETTE[c].toLowerCase()}`, 'Part', () => editor.addPart(c)]),
      ...(part && canTurn(part) ? [['Turn the selected part', 'Edit', () => editor.turn()] as Command] : []),
      ...(part ? [['Delete the selected part', 'Edit', () => editor.remove()] as Command] : []),
      ...(s.open ? [] : [
        ...(isEmpty(s.project) ? [] : [['Select all', 'Edit', () => editor.selectAll()] as Command]),
        ...(editor.chosen.length ? [['Copy the selection', 'Edit', () => { editor.copy(); }] as Command] : []),
        ...(editor.chosen.length > 1 ? [['Delete the selection', 'Edit', () => editor.remove()] as Command] : []),
        ...(editor.clip ? [['Paste', 'Edit', () => editor.paste()] as Command] : []),
      ]),
      // Joins two ends from the keyboard.
      ...(part && part.type !== 'wire' ? pins(part).flatMap((a) => schematic!.parts.filter((p) => p !== part && p.type !== 'wire').flatMap(pins).filter((b) => b.net !== a.net)
        .map((b): Command => [`Connect ${a.name} to ${b.name}`, 'Wire', () => editor.drawWire(a.at, b.at)])) : []),
      ...(schematic && !noTable(schematic) ? [['Truth table', 'Check', onTruth] as Command] : []),
      ...(schematic && !s.problem && !noDelay(schematic) ? [['Delay', 'Check', onDelay] as Command] : []),
      ...BLOCK_TYPES.map((t): Command => [`Add ${BLOCKS[t].label.toLowerCase()}`, 'Block', () => editor.add(t)]),
      ...blocks.map((b): Command => [`Select ${b.name}`, BLOCKS[b.type].label, () => editor.set({ selection: { block: b.id }, open: null })]),
      ...[...blocks, ...inside].filter((b) => b.type !== 'source').map((b): Command => [`Open ${b.name}`, 'Components', () => editor.enter(b.id)]),
      ...(selected ? inputs.filter(({ b, port }) => !wires.some((w) => w.from === selected.id && w.to === b.id && w.port === port))
        .map(({ b, port }): Command => [`Connect ${selected.name} to ${b.name}${BLOCKS[b.type].inputs > 1 ? ` input ${'AB'[port]}` : ''}`, 'Wire', () => editor.connect(selected.id, b.id, port)]) : []),
      [s.playing ? 'Pause' : 'Run', 'Simulation', () => editor.set({ playing: !s.playing })],
      ['Restart', 'Simulation', editor.restart],
      ...forBlocks([
        ['Reset integrators', 'Simulation', editor.reset],
        ['Show the error of the components', 'Scope', () => editor.set({ compare: 'error' })],
        ['Compare ideal with components', 'Scope', () => editor.set({ compare: 'both' })],
        ['X-Y view', 'Scope', () => editor.set({ xy: true })],
        ['Time view', 'Scope', () => editor.set({ xy: false })],
      ]),
      ['Fit to screen', 'View', () => editor.set({ fit: s.fit + 1 })],
      ...(s.problem || isEmpty(s.project) ? [] : [['Create figure', 'Export', onFigure] as Command]),
      ...(s.problem || boardProblem(s.project) ? [] : [['Export to EasyEDA', 'Export', onBoard] as Command, ['Export BOM', 'Export', onBom] as Command]),
      ['Save', 'File', () => editor.save()],
      ['Save as file', 'File', () => void editor.download()],
      ['Share', 'File', onShare],
      ['Getting started tutorial', 'Help', onTutorial],
      ['How the simulation works and how accurate it is', 'Help', onHelp],
      ['About AnalogCompSim', 'Help', onAbout],
      ['New empty project', 'File', () => editor.clear()],
      ['New empty circuit', 'File', () => editor.clearCircuit()],
      ...Object.entries(SUPPLIED).map(([name, p]): Command => [`Open ${name.toLowerCase()}`, 'Example', () => editor.load(p)]),
    ];
  }, [editor, onBoard, onBom, onDelay, onFigure, onTruth, s]);
  const words = query.toLowerCase().split(/\s+/);
  // Commands that hold the words as they were typed come first.
  const typed = (c: Command) => (c[0].toLowerCase().includes(query.toLowerCase().trim()) ? 0 : 1);
  const found = commands.filter(([text, group]) => words.every((w) => `${text} ${group}`.toLowerCase().includes(w))).sort((a, b) => typed(a) - typed(b));
  const index = Math.min(active, Math.max(0, found.length - 1));
  useEffect(() => { results.current?.children[index]?.scrollIntoView({ block: 'nearest' }); }, [index]);
  const pick = (c: Command | undefined) => { if (c) { dialog.current!.close(); onClose(); c[2](); } };

  return (
    <dialog id="search" ref={dialog} aria-label="Search" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <input
        placeholder={'Add a block or a part, or type a command'} aria-label="Search commands" autoFocus autoComplete="off" value={query}
        role="combobox" aria-expanded aria-controls="results" aria-activedescendant={found.length ? `result-${index}` : undefined}
        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) setActive((index + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length); }
          if (e.key === 'Enter') { e.preventDefault(); pick(found[index]); }
        }}
      />
      <div id="results" ref={results} role="listbox" aria-label="Commands">
        {found.map((c, i) => <button key={`${c[0]}/${c[1]}/${i}`} id={`result-${i}`} role="option" aria-selected={i === index} tabIndex={-1} onClick={() => pick(c)}>{c[0]}<span>{c[1]}</span></button>)}
        {!found.length && <p>Nothing matches. Try “add” or “figure”.</p>}
      </div>
    </dialog>
  );
}
