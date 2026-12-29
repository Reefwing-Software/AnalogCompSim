import { useEffect, useId, useState } from 'react';
import { engineering, integratorGain, integratorOhms, partTotals, partsOf, startVolts, summerOhms } from './circuit';
import { volts } from './draw';
import { NOISE, TEMPERATURES, USUAL } from './conditions';
import type { Pick } from './details';
import { type Editor, useEditor } from './editor';
import { keys } from './Menu';
import { BLOCKS, type Block, CAPACITORS, LIMITS, type SourceShape } from './project';

/** A number that is applied on Enter or when the field is left, and kept inside its limits. */
export function NumberField({ label, value, limits: [low, high], step, onChange }: { label: string; value: number; limits: readonly [number, number]; step: number; onChange: (v: number) => void }) {
  const id = useId(), [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const apply = (raw: string) => {
    const v = raw.trim() === '' ? NaN : Number(raw);
    if (!Number.isFinite(v)) return setText(String(value));
    const kept = Math.max(low, Math.min(high, v));
    setText(String(kept));
    if (kept !== value) onChange(kept);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id} type="number" value={text} min={low} max={high} step={step}
        onChange={(e) => {
          setText(e.target.value);
          // The arrows of a number field change the value without typing.
          if (!(e.nativeEvent as InputEvent).inputType) apply(e.target.value);
        }}
        onBlur={(e) => apply(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') apply(e.currentTarget.value); }}
      />
    </div>
  );
}
export function NameField({ label = 'Name', value, longest = 18, onChange }: { label?: string; value: string; longest?: number; onChange: (v: string) => void }) {
  const id = useId(), [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const apply = () => { const v = text.trim(); if (v && v !== value) onChange(v); else setText(value); };
  return (
    <div className="field wide">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" maxLength={longest} value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => { if (e.key === 'Enter') apply(); }} />
    </div>
  );
}
export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(options[e.target.selectedIndex][0])}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </div>
  );
}

/** What rounding to a standard resistor does to a gain. */
function rounding(wanted: number, actual: number, unit: string) {
  const error = (actual / wanted - 1) * 100;
  return Math.abs(error) < 0.005 ? 'an exact match' : `${Number(actual.toPrecision(4))}${unit}, ${error < 0 ? '−' : '+'}${Math.abs(error).toFixed(2)}%`;
}

function Settings({ block: b, editor }: { block: Block; editor: Editor }) {
  const edit = (values: Partial<Block>) => editor.edit(b.id, values);
  const id = useId();
  switch (b.type) {
    case 'integrator': {
      const ohms = integratorOhms(b);
      return (
        <>
          <NumberField label="Gain (per second)" value={b.gain} limits={LIMITS.gain} step={50} onChange={(gain) => edit({ gain })} />
          <NumberField label="Start value (V)" value={b.initial} limits={LIMITS.initial} step={0.5} onChange={(initial) => { edit({ initial }); editor.restart(); }} />
          <Choice label="Capacitor" value={b.farads} options={CAPACITORS.map((c) => [c, engineering(c, 'F')])} onChange={(farads) => edit({ farads })} />
          <p>The reset circuit starts the output at {volts(startVolts(b))}.</p>
          <p>Nearest resistor in stock: {engineering(ohms, 'Ω')} ({rounding(b.gain, integratorGain(b), ' per second')}).</p>
        </>
      );
    }
    case 'summer': return (
      <>
        {b.gains.map((g, i) => (
          <NumberField key={i} label={`Gain, input ${'AB'[i]}`} value={g} limits={LIMITS.sumGain} step={0.1} onChange={(v) => edit({ gains: i ? [b.gains[0], v] : [v, b.gains[1]] })} />
        ))}
        <p>{b.gains.map((g, i) => `R${i + 1}: ${engineering(summerOhms(g), 'Ω')} (${rounding(g, 10e3 / summerOhms(g), '')})`).join('. ')}.</p>
      </>
    );
    case 'coefficient': return (
      <div className="field">
        <label htmlFor={id}>Value</label>
        <output htmlFor={id}>{b.value.toFixed(2)}</output>
        <input id={id} type="range" min={0} max={1} step={0.01} value={b.value} onChange={(e) => edit({ value: Number(e.target.value) })} />
      </div>
    );
    case 'source': return (
      <>
        <Choice<SourceShape> label="Shape" value={b.shape} options={[['square', 'Square'], ['sine', 'Sine'], ['constant', 'Constant']]} onChange={(shape) => edit({ shape })} />
        <NumberField label={b.shape === 'square' ? 'High level (V)' : b.shape === 'sine' ? 'Peak (V)' : 'Level (V)'} value={b.volts} limits={LIMITS.volts} step={0.5} onChange={(volts) => edit({ volts })} />
        {b.shape !== 'constant' && <NumberField label="Frequency (Hz)" value={b.hertz} limits={LIMITS.hertz} step={5} onChange={(hertz) => edit({ hertz })} />}
      </>
    );
    case 'multiplier': return <p>Two inputs of 10 V give 10 V. Connect one signal to both inputs to square it.</p>;
    case 'inverter': return null;
  }
}

/** The temperature, for circuits whose parts have a known drift, and the noise. */
export function ConditionFields({ editor, temperature = false }: { editor: Editor; temperature?: boolean }) {
  const { celsius, noise } = editor.state.project.conditions ?? USUAL;
  return (
    <>
      <h3>Conditions</h3>
      {temperature && <NumberField label="Temperature (°C)" value={celsius} limits={TEMPERATURES} step={5} onChange={(v) => editor.setConditions({ celsius: v })} />}
      <Choice label="Noise" value={noise} options={NOISE.map(([factor, text]) => [factor, text])} onChange={(v) => editor.setConditions({ noise: v })} />
    </>
  );
}

/** A parts list. Each line opens the details of its parts. */
export const Table = ({ rows, onOpen }: { rows: (readonly [string, string | number])[]; onOpen: (name: string) => void }) => (
  <table><tbody>{rows.map(([a, b]) => <tr key={a} className="opens"><th scope="row"><button aria-label={`${a}, details`} onClick={() => onOpen(a)}>{a}</button></th><td>{b}</td></tr>)}</tbody></table>
);
export type Actions = { onDetails: (pick: Pick) => void };

/** A block of a diagram or of a circuit. `probe` is what the scope knows it by. */
export function BlockPanel({ block: b, editor, probe, onDetails }: { block: Block; editor: Editor; probe: string; onDetails: Actions['onDetails'] }) {
  const { open, project } = editor.state, probed = project.probes.includes(probe), parts = partsOf(b);
  return (
    <>
      <h2>{b.name}</h2>
      <p>{BLOCKS[b.type].label}. {BLOCKS[b.type].does}</p>
      <div key={b.id}>
        <NameField value={b.name} onChange={(v) => editor.edit(b.id, { name: v })} />
        <Settings block={b} editor={editor} />
      </div>
      <div className="actions">
        {b.type !== 'source' && (open ? <button onClick={editor.leave}>Back to diagram</button> : <button className="main" onClick={() => editor.enter(b.id)}>Open block</button>)}
        <button aria-pressed={probed} onClick={() => editor.toggleProbe(probe)}>{probed ? 'Shown in scope' : 'Show in scope'}</button>
        {!open && <button onClick={() => (project.schematic ? editor.turn() : editor.edit(b.id, { flip: !b.flip }, ''))}>Flip direction</button>}
        {!open && <button onClick={() => editor.remove()}>Delete block</button>}
      </div>
      {parts.length > 0 && <><h3>Parts</h3><Table rows={parts} onOpen={(name) => onDetails({ title: `${b.name}: ${name}`, owner: b.id, slots: name.split(', ') })} /></>}
    </>
  );
}

/** Several blocks or parts at once. */
export function GroupPanel({ editor }: { editor: Editor }) {
  const { chosen } = editor, { schematic } = editor.state.project, wires = chosen.filter((id) => editor.part(id)?.type === 'wire').length, others = chosen.length - wires;
  const count = (n: number, one: string) => (n ? [`${n} ${one}${n > 1 ? 's' : ''}`] : []);
  return (
    <>
      <h2>{[...count(others, schematic ? 'part' : 'block'), ...count(wires, 'wire')].join(' and ')} selected</h2>
      <p>Drag any of them to move them all. Copy with {keys('Ctrl+C')} and paste with {keys('Ctrl+V')}.</p>
      <div className="actions">
        <button className="main" onClick={() => editor.set({ selection: null })}>{schematic ? 'Whole circuit' : 'Whole diagram'}</button>
        <button onClick={() => editor.remove()}>Delete selection</button>
      </div>
    </>
  );
}

export function Inspector({ editor, onDetails }: { editor: Editor } & Actions) {
  const s = useEditor(editor), { project, selection } = s, b = editor.selected;
  const name = (id: string) => editor.block(id)?.name;
  let content;
  if (editor.chosen.length > 1) content = <GroupPanel editor={editor} />;
  else if (b) {
    content = <BlockPanel block={b} editor={editor} probe={b.id} onDetails={onDetails} />;
  } else if (selection && 'wire' in selection) {
    content = (
      <>
        <h2>Connection</h2>
        <p>{name(selection.wire.from)} to {name(selection.wire.to)}</p>
        <div className="actions"><button onClick={() => editor.remove()}>Delete connection</button></div>
      </>
    );
  } else {
    content = (
      <>
        <h2>{project.name}</h2>
        <ConditionFields editor={editor} temperature />
        <h3>Parts needed</h3>
        <Table rows={partTotals(project.blocks).filter(([, n]) => n)} onOpen={(group) => onDetails({ title: group, group, inBlock: true })} />
        <small>Drag from an output to an input to connect. Double-click a block to open it. Drag over the background to select several blocks, which can be copied and pasted.</small>
        <small>The op amps are TL072 on ±12 V supplies, simulated with typical data sheet values.{project.blocks.some((b) => b.type === 'multiplier') && ' The multipliers are AD633.'}</small>
      </>
    );
  }
  return <aside aria-label="Inspector">{content}</aside>;
}
