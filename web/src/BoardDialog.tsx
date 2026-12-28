import { useEffect, useMemo, useRef, useState } from 'react';
import { makeBoard, partsCsv } from './board';
import { makeCircuitBoard } from './circuitBoard';
import { toEasyEda } from './easyeda';
import { circuitToEasyEda } from './easyedaCircuit';
import type { Editor } from './editor';
import { saveFile } from './figure';
import { PartsTable } from './PartsTable';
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
    try { const saved = await saveFile(name, blob); if (saved) setStatus(`Saved ${saved}.`); } catch { setStatus('The file was not saved.'); }
  };
  return (
    <dialog className="parts" ref={dialog} aria-label="Export to EasyEDA" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <h2>Export to EasyEDA</h2>
        <div className="row">
          <button className="main" onClick={() => void save(`${fileName(project)}-easyeda.json`, file, 'application/json')}>Save schematic</button>
          <button onClick={() => void save(`${fileName(project)}-parts.csv`, () => partsCsv(board), 'text/csv')}>Save parts list</button>
          <button onClick={() => dialog.current!.close()}>Close</button>
        </div>
        <p role="status">{status}</p>
        {board.notes.length > 0 && <ul aria-label="Before you order">{board.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <PartsTable board={board} />
      </div>
    </dialog>
  );
}
