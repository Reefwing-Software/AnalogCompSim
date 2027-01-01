import { useState } from 'react';
import { Dialog } from './Dialog';
import { type Editor, EXTENSION } from './editor';
import { Icon } from './Icon';
import { Picture } from './Library';
import { fileName, serialise } from './project';

export function ShareDialog({ editor, onFigure, onClose }: { editor: Editor; onFigure: () => void; onClose: () => void }) {
  const { project, problem } = editor.state, [status, setStatus] = useState(''), kb = new Blob([serialise(project)]).size / 1e3;
  return (
    <Dialog title="Share this circuit" className="share" onClose={onClose}>
      {(close) => (
        <>
          <div className="filecard">
            <Picture editor={editor} project={project} id={`share/${serialise(project)}`} />
            <div><b>{fileName(project)}{EXTENSION}</b><small>{kb < 10 ? kb.toFixed(1) : Math.round(kb)} kB. Holds the whole circuit.</small></div>
            <button className="main" onClick={async () => { const name = await editor.download('share'); if (name) setStatus(`Saved ${name}.`); }}>Save file</button>
          </div>
          <p>Send the file by email, attach it to an article or keep it in GitHub. To open it, drop it on AnalogCompSim or use File, Open.</p>
          <p>Nothing is uploaded. The circuit stays on your computer until you send the file.</p>
          <div className="foot"><button className="quiet" disabled={!!problem} onClick={() => { close(); onFigure(); }}>Share a picture or an animation instead<Icon name="out" /></button><span role="status">{status}</span></div>
        </>
      )}
    </Dialog>
  );
}
