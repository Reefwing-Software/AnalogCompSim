import { useEffect, useRef, useState } from 'react';
import type { Editor } from './editor';
import { type Figure, PRESETS, type Preset, makeFigure, saveFile } from './figure';

export function FigureDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preset, setPreset] = useState<Preset>('png');
  const [status, setStatus] = useState('Figures start from time zero and show the scope’s time range.');
  const [busy, setBusy] = useState(false);
  const [figure, setFigure] = useState<(Figure & { url: string }) | null>(null);
  const open = useRef(true);
  useEffect(() => { open.current = true; dialog.current!.showModal(); return () => { open.current = false; }; }, []);
  useEffect(() => () => { if (figure) URL.revokeObjectURL(figure.url); }, [figure]);

  const render = async () => {
    setBusy(true);
    setFigure(null);
    const { project, compare, xy, window, open: block } = editor.state;
    try {
      const f = await makeFigure(editor.engine, project, preset, { compare, xy, window, open: block }, (text) => {
        if (!open.current) throw new Error('The dialog was closed.');
        setStatus(text);
      });
      if (!open.current) return;
      setFigure({ ...f, url: URL.createObjectURL(f.blob) });
      const mb = f.blob.size / 1e6;
      setStatus(`${f.width} × ${f.height} px, ${mb < 0.1 ? `${Math.round(mb * 1000)} kB` : `${mb.toFixed(1)} MB`}.${preset === 'gif' ? ' Medium accepts up to 25 MB.' : ''}`);
    } catch (error) {
      if (!open.current) return;
      console.error(error);
      setStatus(`The figure could not be made. ${error instanceof Error ? error.message : ''}`);
    }
    setBusy(false);
  };
  const save = async (f: Figure) => {
    try { const saved = await saveFile(f.name, f.blob); if (saved) setStatus(`Saved ${saved}.`); } catch { setStatus('The figure was not saved.'); }
  };
  return (
    <dialog id="figure" ref={dialog} aria-label="Create figure" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <h2>Create figure</h2>
        <div className="row">
          <select aria-label="Figure preset" value={preset} disabled={busy} onChange={(e) => { setPreset(e.target.value as Preset); setFigure(null); setStatus(''); }}>
            {Object.entries(PRESETS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
          {/* The same project always gives the same figure, so there is nothing more to render until the preset changes. */}
          {figure ? <button key="save" className="main" autoFocus onClick={() => void save(figure)}>Save</button>
            : <button key="render" className="main" disabled={busy} onClick={() => void render()}>{busy ? 'Rendering…' : 'Render'}</button>}
          <button onClick={() => dialog.current!.close()}>Close</button>
        </div>
        {figure && <img src={figure.url} alt="Preview of the figure" />}
        <p role="status">{status}</p>
      </div>
    </dialog>
  );
}
