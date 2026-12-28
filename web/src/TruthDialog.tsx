import { useEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from './editor';
import { saveFile } from './figure';
import { fileName } from './project';
import type { Schematic } from './schematic';
import { type Level, type TruthTable, truthCsv, truthTable } from './truth';

export function TruthDialog({ editor, schematic, onClose }: { editor: Editor; schematic: Schematic; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const table = useMemo<TruthTable | string>(() => { try { return truthTable(editor.engine, schematic); } catch (error) { return (error as Error).message; } }, [editor, schematic]);
  const [status, setStatus] = useState('');
  useEffect(() => { dialog.current!.showModal(); }, []);
  const close = <button onClick={() => dialog.current!.close()}>Close</button>;
  const save = async (t: TruthTable) => {
    const name = `${fileName(editor.state.project)}-truth-table.csv`;
    try { const saved = await saveFile(name, new Blob([truthCsv(t)], { type: 'text/csv' })); if (saved) setStatus(`Saved ${saved}.`); } catch { setStatus('The table was not saved.'); }
  };
  const cell = (v: Level, key: string, className = '') => <td key={key} className={`${className}${v ? ' one' : ''}`}>{v ?? '?'}</td>;
  return (
    <dialog id="truth" ref={dialog} aria-label="Truth table" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <h2>Truth table</h2>
        {typeof table === 'string' ? <><p role="alert">{table}</p><div className="row">{close}</div></> : (
          <>
            <div className="row"><button className="main" onClick={() => void save(table)}>Save as CSV</button>{close}</div>
            <p role="status">{status || `The circuit was simulated with all ${table.rows.length} combinations of its ${table.inputs.length} inputs.${table.switches ? ' A switch counts as 1 when it is open.' : ''}`}</p>
            <div className="table" tabIndex={0} role="region" aria-label="Rows of the truth table">
              <table>
                <thead><tr>{table.inputs.map((n) => <th scope="col" key={n}>{n}</th>)}{table.outputs.map((n, i) => <th scope="col" key={n} className={i ? '' : 'first'}>{n}</th>)}</tr></thead>
                <tbody>{table.rows.map((r) => (
                  <tr key={r.inputs.join('')}>{r.inputs.map((v, i) => cell(v, table.inputs[i]))}{r.outputs.map((v, i) => cell(v, `out ${table.outputs[i]}`, i ? 'out' : 'out first'))}</tr>
                ))}</tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
