import { useEffect, useMemo, useRef, useState } from 'react';
import { makeBoard, partsCsv } from './board';
import { bomOf, bomPdf, bomText } from './bom';
import { makeCircuitBoard } from './circuitBoard';
import type { Editor } from './editor';
import { saveFile } from './figure';
import { PartsTable } from './PartsTable';
import { fileName } from './project';

export function BomDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), { project } = editor.state;
  const board = useMemo(() => (project.schematic ? makeCircuitBoard(project) : makeBoard(project)), [project]);
  const [status, setStatus] = useState('The CSV has the columns that JLCPCB assembly reads.');
  useEffect(() => { dialog.current!.showModal(); }, []);
  const save = async (ending: string, type: string, content: () => BlobPart) => {
    const name = `${fileName(project)}-bom.${ending}`;
    try { const saved = await saveFile(name, new Blob([content()], { type })); if (saved) setStatus(`Saved ${saved}.`); } catch { setStatus('The file was not saved.'); }
  };
  return (
    <dialog className="parts" ref={dialog} aria-label="Export BOM" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <h2>Export BOM</h2>
        <div className="row">
          <button className="main" onClick={() => void save('csv', 'text/csv', () => partsCsv(board))}>Save CSV</button>
          <button className="main" onClick={() => void save('txt', 'text/plain', () => `\ufeff${bomText(bomOf(board))}`)}>Save text</button>
          <button className="main" onClick={() => void save('pdf', 'application/pdf', () => bomPdf(bomOf(board)))}>Save PDF</button>
          <button onClick={() => dialog.current!.close()}>Close</button>
        </div>
        <p role="status">{status}</p>
        <PartsTable board={board} />
      </div>
    </dialog>
  );
}
