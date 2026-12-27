import { useRef } from 'react';
import { usePaint } from './canvas';
import { type Editor, WINDOWS, useEditor } from './editor';
import { hasBlocks } from './schematic';
import { type Compare, drawScope } from './scope';
import { pageTheme } from './theme';

const COMPARE: [Compare, string][] = [['ideal', 'Ideal'], ['component', 'Components'], ['both', 'Both'], ['error', 'Error']];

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
        {blocks && <button onClick={() => editor.nextPartSet()} title="Resistors within 1%, capacitors within 5%, op amp offsets within 3 mV">Vary parts</button>}
        {blocks && s.project.partSet > 0 && <button onClick={() => editor.exactParts()}>Exact parts</button>}
      </div>
      <canvas
        ref={canvas} role="img" aria-label="Scope traces"
        onPointerMove={(e) => { hover.current = e.clientX - e.currentTarget.getBoundingClientRect().left; }}
        onPointerLeave={() => { hover.current = null; }}
      />
    </section>
  );
}
