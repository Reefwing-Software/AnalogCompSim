// The side panel for a circuit drawn part by part.
import { type ReactNode, useEffect, useId, useState } from 'react';
import { boardProblem } from './circuitBoard';
import { NameField, NumberField, Table } from './Inspector';
import { reading } from './drawSchematic';
import { type Editor, useEditor } from './editor';
import { LIMITS } from './project';
import { SchematicRunner } from './runner';
import { PART_NAMES, type Part, type PartOf, type Schematic, netTitle, netsOf, titleOf } from './schematic';
import { noTable } from './truth';

/** Inputs, switches and potentiometers: everything a person can work while the circuit runs. */
function Controls({ editor, schematic, only }: { editor: Editor; schematic: Schematic; only?: string }) {
  const nets = netsOf(schematic), parts = schematic.parts.filter((p) => !only || p.id === only);
  const items = parts.flatMap((p): ReactNode[] => {
    const name = titleOf(p, nets);
    if (p.type === 'input') return [<button key={p.id} role="switch" aria-checked={p.on} aria-pressed={p.on} onClick={() => editor.operate(p.id)}><span>{name}</span><span>{p.on ? '1' : '0'}</span></button>];
    if (p.type === 'switch' && p.momentary) return [<PushButton key={p.id} editor={editor} part={p} />];
    if (p.type === 'switch') return [<button key={p.id} role="switch" aria-checked={p.closed} onClick={() => editor.operate(p.id)}><span>{name}</span><span>{p.closed ? 'Closed' : 'Open'}</span></button>];
    if (p.type === 'pot') return [<Slider key={p.id} name={name} value={p.position} onChange={(position) => editor.editPart(p.id, { position })} />];
    return [];
  });
  return items.length ? <div className="switches">{items}</div> : null;
}
function PushButton({ editor, part }: { editor: Editor; part: PartOf<'switch'> }) {
  const isKey = (e: React.KeyboardEvent) => e.key === ' ' || e.key === 'Enter';
  return (
    <button
      aria-pressed={part.closed}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); editor.press(part.id); }}
      onPointerUp={() => editor.release()} onPointerCancel={() => editor.release()} onBlur={() => editor.release()}
      onKeyDown={(e) => { if (isKey(e)) { e.preventDefault(); editor.press(part.id); } }}
      onKeyUp={(e) => { if (isKey(e)) { e.preventDefault(); editor.release(); } }}
    ><span>{part.name || 'Push button'}</span><span>{part.closed ? 'Down' : 'Hold to press'}</span></button>
  );
}
function Slider({ name, value, onChange }: { name: string; value: number; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{name}</label><output htmlFor={id}>{Math.round(value * 100)}%</output>
      <input id={id} type="range" min={0} max={1} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function Values({ editor, part: p }: { editor: Editor; part: Part }) {
  const edit = (values: object) => editor.editPart(p.id, values);
  /** A field in a unit that keeps the number readable, such as kΩ. */
  const scaled = (label: string, unit: string, key: string, value: number, [low, high]: readonly [number, number]) => {
    const sizes: [number, string][] = [[1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
    const [size, prefix] = sizes.find(([s]) => value >= s * 0.9999) ?? sizes.at(-1)!;
    return <NumberField label={`${label} (${prefix}${unit})`} value={Number((value / size).toPrecision(6))} limits={[low / size, high / size]} step={1} onChange={(v) => edit({ [key]: v * size })} />;
  };
  switch (p.type) {
    case 'resistor': return scaled('Resistance', 'Ω', 'ohms', p.ohms, LIMITS.ohms);
    case 'pot': return scaled('Track', 'Ω', 'ohms', p.ohms, LIMITS.ohms);
    case 'capacitor': return scaled('Capacitance', 'F', 'farads', p.farads, LIMITS.farads);
    case 'transistor': return <NumberField label="Current gain" value={p.beta} limits={[1, 1000]} step={10} onChange={(beta) => edit({ beta })} />;
    case 'rail': return p.shape === 'constant' ? <NumberField label="Voltage (V)" value={p.volts} limits={[-15, 15]} step={0.5} onChange={(volts) => edit({ volts })} />
      : <NumberField label="Frequency (Hz)" value={p.hertz} limits={[0.1, 10000]} step={10} onChange={(hertz) => edit({ hertz })} />;
    case 'motor': return (
      <>
        <NumberField label="Winding (Ω)" value={p.ohms} limits={[0.01, 1000]} step={0.5} onChange={(ohms) => edit({ ohms })} />
        <NumberField label="Inductance (H)" value={p.henries} limits={[1e-6, 10]} step={0.1} onChange={(henries) => edit({ henries })} />
        <NumberField label="Inertia (kg m²)" value={p.inertia} limits={[1e-7, 10]} step={0.01} onChange={(inertia) => edit({ inertia })} />
      </>
    );
    default: return null;
  }
}

/** Present readings, refreshed five times a second so that they can be read. */
function Reading({ editor, part }: { editor: Editor; part: Part }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 200); return () => clearInterval(id); }, []);
  return editor.run instanceof SchematicRunner && !editor.run.error ? <p>{reading(part, editor.run)}</p> : null;
}

const count = ({ parts }: Schematic) => {
  const totals = new Map<string, number>();
  for (const p of parts) {
    if (['wire', 'ground', 'label', 'output', 'input', 'rail'].includes(p.type)) continue;
    const name = p.type !== 'gate' ? PART_NAMES[p.type] : p.kind === 'and' && p.invert && p.inputs === 1 ? 'Inverter' : `${p.kind === 'xor' ? 'X' : p.invert ? 'N' : ''}${p.kind === 'and' ? 'AND' : 'OR'} gate`;
    totals.set(name, (totals.get(name) ?? 0) + 1);
  }
  return [...totals];
};

export function SchematicInspector({ editor, onTruth, onBoard }: { editor: Editor; onTruth: () => void; onBoard: () => void }) {
  const s = useEditor(editor), { project } = s, schematic = project.schematic!, p = editor.selectedPart;
  if (p) {
    const nets = netsOf(schematic), title = titleOf(p, nets), net = editor.netOf(p.id), probed = !!net && project.probes.includes(net);
    return (
      <aside aria-label="Inspector">
        <h2>{title}</h2>
        <p>{PART_NAMES[p.type]}{title === p.id ? '' : ` ${p.id}`}.</p>
        <Reading editor={editor} part={p} />
        <div key={p.id}><Controls editor={editor} schematic={schematic} only={p.id} /><Values editor={editor} part={p} /></div>
        <div className="actions">
          <button className="main" onClick={() => editor.set({ selection: null })}>Whole circuit</button>
          {net && <button aria-pressed={probed} title={netTitle(schematic, net)} onClick={() => editor.toggleProbe(net)}>{probed ? 'Shown in scope' : 'Show in scope'}</button>}
        </div>
      </aside>
    );
  }
  const reason = noTable(schematic), problem = boardProblem(project);
  return (
    <aside aria-label="Inspector">
      <h2>{project.name}</h2>
      <NameField value={project.name} longest={40} onChange={(v) => editor.change({ ...project, name: v })} />
      <Controls editor={editor} schematic={schematic} />
      {!reason && <div className="actions wide"><button disabled={!!s.problem} onClick={onTruth}>Truth table</button></div>}
      <h3>Parts</h3>
      <Table rows={count(schematic)} />
      <div className="actions wide"><button disabled={!!s.problem || !!problem} onClick={onBoard}>Export to EasyEDA</button></div>
      {problem && <small>{problem}</small>}
      <small>Click an input or a switch in the drawing to change it. Click any other part to see its values.</small>
      <small>Wiring cannot be edited here yet.</small>
    </aside>
  );
}
