import { useEffect, useRef, useState } from 'react';
import { usePaint } from './canvas';
import { type Editor, WINDOWS, useEditor } from './editor';
import { engineering } from './circuit';
import { measure } from './measure';
import { hasBlocks, netTitle } from './schematic';
import { type Compare, drawScope } from './scope';
import { pageTheme } from './theme';

const COMPARE: [Compare, string][] = [['ideal', 'Ideal'], ['component', 'Components'], ['both', 'Both'], ['error', 'Error']];

/** Measurements of each trace over the time shown, four times a second so that they can be read. */
function Measurements({ editor }: { editor: Editor }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 250); return () => clearInterval(id); }, []);
  const { project, compare, window } = editor.state, { run } = editor, { schematic } = project, traces = pageTheme().traces;
  const end = Math.max(run.time, window), rows = run.rows.filter((r) => r.t >= end - window - 1e-9), times = rows.map((r) => r.t);
  const signals = project.probes.flatMap((id, i) => {
    const column = run.column(id), name = schematic ? netTitle(schematic, id) : project.blocks.find((b) => b.id === id)?.name;
    if (column < 0 || !name) return [];
    const m = measure(times, rows.map((r) => (compare === 'error' ? r.component[column] - r.ideal[column] : r[compare === 'ideal' ? 'ideal' : 'component'][column])));
    return m ? [{ id, name, colour: traces[i], m }] : [];
  });
  if (!signals.length) return null;
  const amount = (v: number) => (Math.abs(v) < 1e-6 ? '0 V' : `${v < 0 ? '−' : ''}${engineering(Number(Math.abs(v).toPrecision(3)), 'V')}`);
  return (
    <div className="measures">
      <table>
        <thead><tr><th scope="col">Signal</th><th scope="col">Pk-pk</th><th scope="col">Mean</th><th scope="col">Freq</th></tr></thead>
        <tbody>{signals.map(({ id, name, colour, m }) => <tr key={id}><th scope="row" title={name}><i style={{ background: colour }} />{name}</th><td>{amount(m.swing)}</td><td>{amount(m.mean)}</td><td>{m.hertz ? engineering(Number(m.hertz.toPrecision(3)), 'Hz') : '–'}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

export function Scope({ editor }: { editor: Editor }) {
  const s = useEditor(editor), canvas = useRef<HTMLCanvasElement>(null), hover = useRef<number | null>(null);
  const blocks = !s.project.schematic || hasBlocks(s.project.schematic);
  usePaint(canvas, (g, width, height) => {
    const { project, compare, xy, window } = editor.state;
    drawScope(g, 0, 4, width, height - 4, project, editor.run, pageTheme(), { compare, xy, window, hover: hover.current });
  });
  return (
    <section id="scope" aria-label="Scope">
      <div className="tools">
        {blocks && (
          <>
            <div className="segment" role="group" aria-label="Model">
              {COMPARE.map(([value, text]) => <button key={value} aria-pressed={s.compare === value} onClick={() => editor.set({ compare: value })}>{text}</button>)}
            </div>
            <div className="segment" role="group" aria-label="Axes">
              <button aria-pressed={!s.xy || s.compare === 'error'} onClick={() => editor.set({ xy: false })}>Time</button>
              <button aria-pressed={s.xy && s.compare !== 'error'} disabled={s.project.probes.length < 2 || s.compare === 'error'} onClick={() => editor.set({ xy: true })}>X-Y</button>
            </div>
          </>
        )}
        <select aria-label="Time shown" value={s.window} onChange={(e) => editor.set({ window: Number(e.target.value) })}>
          {WINDOWS.map((w) => <option key={w} value={w}>{w * 1000} ms</option>)}
        </select>
        <span className="space" />
        {blocks && <button className="quiet" onClick={() => editor.nextPartSet()} title="Resistors within 1%, capacitors within 5%, op amp offsets within 3 mV">Vary parts</button>}
        {blocks && s.project.partSet > 0 && <button className="quiet" onClick={() => editor.exactParts()}>Exact parts</button>}
      </div>
      <canvas
        ref={canvas} role="img" aria-label="Scope traces"
        onPointerMove={(e) => { hover.current = e.clientX - e.currentTarget.getBoundingClientRect().left; }}
        onPointerLeave={() => { hover.current = null; }}
      />
      <Measurements editor={editor} />
    </section>
  );
}
