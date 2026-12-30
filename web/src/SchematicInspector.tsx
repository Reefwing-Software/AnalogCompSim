// The side panel for a circuit drawn part by part.
import { type ReactNode, useEffect, useId, useState } from 'react';
import { groupOf, partCounts } from './details';
import { type Actions, BlockPanel, GroupPanel, Choice, ConditionFields, NameField, NumberField, Table } from './Inspector';
import { reading } from './drawSchematic';
import { type Editor, useEditor } from './editor';
import { LIMITS } from './project';
import { SchematicRunner } from './runner';
import { partTotals } from './circuit';
import { LEDS, type LedColour, MOSFETS, PART_NAMES, type Part, type PartOf, type Schematic, blockOf, blocksOf, netTitle, netsOf, titleOf } from './schematic';
import { noTable } from './truth';
import { noDelay, toleranceOf } from './delay';
import { canTurn } from './wiring';

/** Inputs, switches and potentiometers: everything a person can work while the circuit runs. */
function Controls({ editor, schematic, only }: { editor: Editor; schematic: Schematic; only?: string }) {
  const nets = netsOf(schematic), push = (p: Part) => Number(p.type === 'switch' && p.momentary);
  // Push buttons come first, so that they are at hand in a circuit with many switches.
  const parts = schematic.parts.filter((p) => !only || p.id === only).sort((a, b) => push(b) - push(a));
  const items = parts.flatMap((p): ReactNode[] => {
    const name = titleOf(p, nets);
    if (p.type === 'input') return [<button key={p.id} role="switch" aria-checked={p.on} aria-pressed={p.on} onClick={() => editor.operate(p.id)}><span>{name}</span><span>{p.on ? '1' : '0'}</span></button>];
    if (p.type === 'switch' && p.momentary) return [<PushButton key={p.id} editor={editor} part={p} />];
    if (p.type === 'switch') return [<button key={p.id} role="switch" aria-checked={p.closed} onClick={() => editor.operate(p.id)}><span>{name}</span><span>{p.closed ? 'Closed' : 'Open'}</span></button>];
    if (p.type === 'photodiode') return [<button key={p.id} role="switch" aria-checked={p.lit} onClick={() => editor.operate(p.id)}><span>{name}</span><span>{p.lit ? 'Lit' : 'Dark'}</span></button>];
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
  /** How far a value can be off, for the worst case. */
  const tolerance = (value: number) => <NumberField label="Tolerance (%)" value={Number((value * 100).toPrecision(4))} limits={[0, 50]} step={1} onChange={(v) => edit({ tolerance: v / 100 })} />;
  const nano = (label: string, key: string, value: number, most: number) => <NumberField label={label} value={Number((value * 1e9).toPrecision(6))} limits={[0, most]} step={1} onChange={(v) => edit({ [key]: v / 1e9 })} />;
  const milli = (label: string, key: string, value: number, most: number) => <NumberField label={label} value={Number((value * 1e3).toPrecision(6))} limits={[0, most]} step={1} onChange={(v) => edit({ [key]: v / 1e3 })} />;
  const name = (value: string) => <NameField value={value} longest={40} onChange={(v) => edit({ name: v })} />;
  switch (p.type) {
    case 'resistor': return <>{scaled('Resistance', 'Ω', 'ohms', p.ohms, LIMITS.ohms)}{tolerance(toleranceOf(p))}</>;
    case 'led': return (
      <>
        <Choice<LedColour> label="Colour" value={p.colour} options={(Object.keys(LEDS) as LedColour[]).map((c) => [c, LEDS[c].name])} onChange={(colour) => edit({ colour })} />
        <p>About {LEDS[p.colour].volts} V across it at 5 mA. It takes up to {LEDS[p.colour].amps * 1e3} mA, so put a resistor in series.</p>
      </>
    );
    case 'pot': return <>{name(p.name)}{scaled('Track', 'Ω', 'ohms', p.ohms, LIMITS.ohms)}</>;
    case 'label': return <><NameField value={p.name} longest={40} onChange={(name) => edit({ name })} /><p>Labels with the same name are joined.</p></>;
    case 'switch': return <>{name(p.name)}<Choice label="Works as" value={p.momentary ? 1 : 0} options={[[0, 'Switch'], [1, 'Push button']]} onChange={(v) => edit({ momentary: v === 1, closed: false })} /><Choice label="On the board" value={p.offBoard ? 1 : 0} options={[[0, 'The part'], [1, 'A connector']]} onChange={(v) => edit({ offBoard: v === 1 })} /></>;
    case 'text': return <><NameField label="Words" value={p.text} longest={120} onChange={(text) => edit({ text })} /><NumberField label="Size" value={p.size} limits={[4, 200]} step={2} onChange={(size) => edit({ size })} /></>;
    case 'input': return <NumberField label="High level (V)" value={p.high} limits={[-15, 15]} step={0.5} onChange={(high) => edit({ high })} />;
    case 'gate': {
      const kinds = ['AND', 'NAND', 'OR', 'NOR', 'XOR', 'XNOR'], kind = p.inputs === 1 ? 'NOT' : kinds[2 * ['and', 'or', 'xor'].indexOf(p.kind) + Number(p.invert)];
      return (
        <>
          <Choice
            label="Kind" value={kind} options={[...kinds, 'NOT'].map((k) => [k, k])}
            onChange={(k) => edit(k === 'NOT' ? { kind: 'and', invert: true, inputs: 1 } : { kind: (['and', 'or', 'xor'] as const)[kinds.indexOf(k) >> 1], invert: kinds.indexOf(k) % 2 === 1, inputs: Math.max(2, p.inputs) })}
          />
          {p.inputs > 1 && <Choice label="Inputs" value={p.inputs} options={[2, 3, 4, 5, 6, 7, 8].map((n) => [n, `${n}`])} onChange={(inputs) => edit({ inputs })} />}
          <NumberField label="Supply (V)" value={p.high} limits={[1, 15]} step={0.5} onChange={(high) => edit({ high })} />
          {nano('Delay (ns)', 'delay', p.delay ?? 0, 1e6)}
        </>
      );
    }
    case 'comparator': return (
      <>
        <NumberField label="Supply (V)" value={p.high} limits={[1, 15]} step={0.5} onChange={(high) => edit({ high })} />
        {nano('Delay (ns)', 'delay', p.delay, 1e6)}
        {milli('Overdrive for that delay (mV)', 'overdrive', p.overdrive, 1000)}
        {milli('Hysteresis (mV)', 'hysteresis', p.hysteresis, 10000)}
        {milli('Largest offset (mV)', 'offset', p.offset, 1000)}
        <p>The output changes one delay after the inputs have passed each other by half of the hysteresis and then the overdrive. It starts with the values of a TLV3201. Only the worst case uses the offset.</p>
      </>
    );
    case 'photodiode': return (
      <>
        {name(p.name)}
        {nano('Current when lit (nA)', 'amps', p.amps, 1e8)}
        {nano('Strongest light (nA)', 'most', p.most, 1e8)}
        {nano('Left in the dark (nA)', 'dark', p.dark, 1e8)}
        <p>Click it to switch the light. The strongest light is for the worst case. What is left in the dark is stray light and leakage. The diode has the forward voltage of the detector in a TCND5000.</p>
      </>
    );
    case 'opamp': return <><NumberField label="Supply (V)" value={p.high} limits={[1.8, 6]} step={0.5} onChange={(high) => edit({ high })} /><p>Half of an MCP6002, which runs from ground and this supply. Its output reaches both.</p></>;
    case 'decoder': return <><NumberField label="Supply (V)" value={p.high} limits={[1, 15]} step={0.5} onChange={(high) => edit({ high })} /><p>While E is high, the output whose number is A2 A1 A0 in binary is low. All the others are high.</p></>;
    case 'driver': return (
      <>
        <NumberField label="Current limit (A)" value={p.limit} limits={[0.5, 3.5]} step={0.1} onChange={(limit) => edit({ limit })} />
        <NumberField label="Logic level (V)" value={p.high} limits={[3, 5.5]} step={0.5} onChange={(high) => edit({ high })} />
        <p>A DRV8876. While EN is high it drives the motor, forward if DIR is high. While EN is low it brakes. At the limit it chops the current, and the simulation shows the average.</p>
      </>
    );
    case 'timer': return (
      <>
        <Choice label="Reset pin" value={p.resetPin ? 1 : 0} options={[[1, 'Shown'], [0, 'To supply']]} onChange={(v) => edit({ resetPin: v === 1 })} />
        <Choice label="Ground pin" value={p.groundPin ? 1 : 0} options={[[1, 'Shown'], [0, 'To ground']]} onChange={(v) => edit({ groundPin: v === 1 })} />
      </>
    );
    case 'capacitor': return <>{scaled('Capacitance', 'F', 'farads', p.farads, LIMITS.farads)}{tolerance(toleranceOf(p))}</>;
    case 'transistor': return (
      <>
        <Choice label="Type" value={p.pnp ? 1 : 0} options={[[0, 'NPN'], [1, 'PNP']]} onChange={(v) => edit({ pnp: v === 1, mirror: v === 1 === p.pnp ? p.mirror : !p.mirror })} />
        <NumberField label="Current gain" value={p.beta} limits={[1, 1000]} step={10} onChange={(beta) => edit({ beta })} />
      </>
    );
    case 'mosfet': return (
      <>
        <Choice label="Channel" value={p.pChannel ? 1 : 0} options={[[0, 'N'], [1, 'P']]} onChange={(v) => { if (v === 1 !== p.pChannel) edit({ pChannel: v === 1, mirror: !p.mirror, ...MOSFETS[v ? 'p' : 'n'] }); }} />
        <NumberField label="Threshold (V)" value={p.threshold} limits={[0, 10]} step={0.05} onChange={(threshold) => edit({ threshold })} />
        <NumberField label="k (A/V²)" value={p.k} limits={[1e-4, 1000]} step={5} onChange={(k) => edit({ k })} />
        {/* A resistance of zero is allowed, so the unit stays the same. */}
        <NumberField label="Drain resistance (mΩ)" value={Number((p.ohms * 1e3).toPrecision(6))} limits={[0, 1e5]} step={1} onChange={(v) => edit({ ohms: v / 1e3 })} />
        <p>In saturation the drain current is k/2 (Vgs − Vt)². The values {(['threshold', 'k', 'ohms'] as const).every((n) => p[n] === MOSFETS[p.pChannel ? 'p' : 'n'][n]) ? 'are' : 'were changed from'} those of the {p.pChannel ? 'AO3401A' : 'AO3400A'}.</p>
      </>
    );
    case 'rail': return (
      <>
        <Choice label="Shape" value={p.shape} options={[['constant', 'Constant'], ['square', 'Square'], ['sine', 'Sine']]} onChange={(shape) => edit(shape === 'constant' ? { shape, volts: p.volts + p.amplitude, amplitude: 0 } : p.shape === 'constant' ? { shape, volts: p.volts / 2, amplitude: Math.abs(p.volts) / 2 } : { shape })} />
        <NumberField label={p.shape === 'constant' ? 'Voltage (V)' : 'Middle (V)'} value={p.volts} limits={[-15, 15]} step={0.5} onChange={(volts) => edit({ volts })} />
        {p.shape !== 'constant' && <NumberField label="Amplitude (V)" value={p.amplitude} limits={[0, 15]} step={0.5} onChange={(amplitude) => edit({ amplitude })} />}
        {p.shape !== 'constant' && <NumberField label="Frequency (Hz)" value={p.hertz} limits={[0.1, 10000]} step={10} onChange={(hertz) => edit({ hertz })} />}
        {p.shape === 'constant' && tolerance(toleranceOf(p))}
        {p.shape === 'square' && <NumberField label="Time high (%)" value={Number((p.duty * 100).toPrecision(6))} limits={[1, 99]} step={5} onChange={(v) => edit({ duty: v / 100 })} />}
      </>
    );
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

export function SchematicInspector({ editor, onTruth, onDelay, onDetails }: { editor: Editor; onTruth: () => void; onDelay: () => void } & Actions) {
  const s = useEditor(editor), { project } = s, schematic = project.schematic!, p = editor.selectedPart;
  if (editor.chosen.length > 1) return <aside aria-label="Inspector"><GroupPanel editor={editor} /></aside>;
  if (p?.type === 'block') return <aside aria-label="Inspector"><BlockPanel block={blockOf(p)} editor={editor} probe={editor.netOf(p.id) ?? 'gnd'} onDetails={onDetails} /></aside>;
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
          {(p.type === 'transistor' || p.type === 'mosfet') && <button title="Its wires stay joined" onClick={() => editor.swap()}>{p.type === 'mosfet' ? 'Use a bipolar' : 'Use a MOSFET'}</button>}
          {canTurn(p) && <button title="Turn a quarter turn (R)" onClick={() => editor.turn()}>Turn</button>}
          {(p.type === 'transistor' || p.type === 'mosfet' || p.type === 'opamp' || p.type === 'comparator') && <button title={`Exchange the places of the ${p.type === 'opamp' || p.type === 'comparator' ? 'inputs' : p.type === 'mosfet' ? 'drain and source' : 'collector and emitter'}`} onClick={() => editor.flip()}>Flip</button>}
          {groupOf(p) && <button title="The component on the board" onClick={() => onDetails({ title, owner: p.id })}>Part details</button>}
          <button title="Delete this part (Delete)" onClick={() => editor.remove()}>Delete</button>
          {net && <button aria-pressed={probed} title={netTitle(schematic, net)} onClick={() => editor.toggleProbe(net)}>{probed ? 'Shown in scope' : 'Show in scope'}</button>}
        </div>
      </aside>
    );
  }
  const table = !noTable(schematic), delay = !noDelay(schematic), blocks = blocksOf(schematic);
  return (
    <aside aria-label="Inspector">
      <h2>{project.name}</h2>
      <Controls editor={editor} schematic={schematic} />
      {(table || delay) && <div className={table && delay ? 'actions' : 'actions wide'}>
        {table && <button disabled={!!s.problem} onClick={onTruth}>Truth table</button>}
        {delay && <button disabled={!!s.problem} title="How long an answer takes, and how long it can take" onClick={onDelay}>Delay</button>}
      </div>}
      <ConditionFields editor={editor} temperature={blocks.length > 0} />
      <h3>Parts</h3>
      <Table rows={partCounts(schematic)} onOpen={(group) => onDetails({ title: group, group, inBlock: false })} />
      {blocks.length > 0 && <><h3>Inside the blocks</h3><Table rows={partTotals(blocks).filter(([, n]) => n)} onOpen={(group) => onDetails({ title: group, group, inBlock: true })} /></>}
      <small>Drag a part to move it. Its wires follow. Drag from the end of a part to draw a wire, or choose Wire to start anywhere. Drag over the background to select several parts, which can be copied and pasted.</small>
      {blocks.length > 0 && <small>Double-click a block to open it. The temperature and Vary parts change the parts inside blocks only.</small>}
      <small>Click an input or a switch to change it. Click any other part to see its values, or a line of the list for its components.</small>
    </aside>
  );
}
