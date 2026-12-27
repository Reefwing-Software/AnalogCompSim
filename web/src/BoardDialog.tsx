import { useEffect, useMemo, useRef, useState } from 'react';
import { makeBoard, partsCsv, partsList } from './board';
import { makeCircuitBoard } from './circuitBoard';
import { toEasyEda } from './easyeda';
import { circuitToEasyEda } from './easyedaCircuit';
import type { Editor } from './editor';
import { saveFile } from './figure';
import { CHECKED } from './parts';
import { fileName } from './project';

export function BoardDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), { project } = editor.state;
  const { board, file } = useMemo(() => {
    if (project.schematic) { const made = makeCircuitBoard(project); return { board: made, file: () => circuitToEasyEda(made) }; }
    const made = makeBoard(project);
    return { board: made, file: () => toEasyEda(made) };
  }, [project]);
  const [status, setStatus] = useState('In EasyEDA, use File, Open, EasyEDA to open the schematic, then convert it to a PCB.');
  useEffect(() => { dialog.current!.showModal(); }, []);
  const save = async (name: string, text: () => string, type: string) => {
    let blob: Blob;
    try { blob = new Blob([text()], { type }); } catch (error) { setStatus((error as Error).message); return; }
    try { await saveFile(name, blob); setStatus(`Saved ${name}.`); } catch { setStatus('The file was not saved.'); }
  };
  const day = new Date(`${CHECKED}T00:00`).toLocaleDateString(undefined, { dateStyle: 'long' });
  return (
    <dialog id="board" ref={dialog} aria-label="Export to EasyEDA" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <h2>Export to EasyEDA</h2>
        <div className="row">
          <button className="main" onClick={() => void save(`${fileName(project)}-easyeda.json`, file, 'application/json')}>Save schematic</button>
          <button onClick={() => void save(`${fileName(project)}-parts.csv`, () => partsCsv(board), 'text/csv')}>Save parts list</button>
          <button onClick={() => dialog.current!.close()}>Close</button>
        </div>
        <p role="status">{status}</p>
        {board.notes.length > 0 && <ul aria-label="Before you order">{board.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <div className="table" tabIndex={0} role="region" aria-label="Parts list">
          <table>
            <thead><tr><th scope="col">Parts</th><th scope="col">Value</th><th scope="col">Part number</th><th scope="col">LCSC stock</th></tr></thead>
            <tbody>
              {partsList(board).map(({ refs, part }) => (
                <tr key={part.lcsc}>
                  <th scope="row">{refs.join(', ')}</th><td>{part.value}</td>
                  <td><a href={`https://www.lcsc.com/product-detail/${part.lcsc}.html`} target="_blank" rel="noreferrer">{part.lcsc}</a> {part.mpn}</td>
                  <td>{part.stock.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>Stock was checked on {day}. Check it again when you order.</p>
      </div>
    </dialog>
  );
}
