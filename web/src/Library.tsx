// Opens a circuit: one kept in this browser, an example or a file.
import { useEffect, useRef, useState } from 'react';
import { CELLS } from './cells';
import { CLASSICS } from './classics';
import { CROSSBARS } from './crossbar';
import { HERE } from './desktop';
import { Dialog } from './Dialog';
import type { Editor } from './editor';
import { thumbnail } from './figure';
import { Icon } from './Icon';
import { MIXED } from './lamps';
import { NETWORKS } from './networks';
import { NEURAL } from './neurons';
import { EXAMPLES, type Project, isEmpty } from './project';
import { REFLEXES } from './reflexes';
import { REV2 } from './rev2';
import { keptCircuits, openKept } from './store';
import { pageTheme } from './theme';

type Card = { key: string; name: string; note: string; project: Project; kept?: string };
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
const size = (p: Project) => (p.schematic ? count(p.schematic.parts.filter((q) => !['wire', 'ground', 'label', 'text'].includes(q.type)).length, 'part') : count(p.blocks.length, 'block'));
const examples = (list: Record<string, Project>): Card[] => Object.entries(list).map(([name, project]) => ({ key: name, name, note: size(project), project }));
const GROUPS: [string, Card[]][] = [
  ['Block diagrams', examples(EXAMPLES)], ['Blocks with components', examples(MIXED)], ['Classic problems', examples(CLASSICS)],
  ['Primal Layers reflexes', examples({ ...REFLEXES, ...REV2 })], ['Neural circuits', examples({ ...NEURAL, ...NETWORKS, ...CELLS, ...CROSSBARS })],
];
const MINE = 'My circuits';
const mine = (): Card[] => keptCircuits().flatMap((k) => {
  try { return [{ key: k.id, name: k.name, note: new Date(k.saved).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }), project: openKept(k), kept: k.id }]; } catch { return []; }
});

const pictures = new Map<string, string>(); // by circuit and theme
let queue = Promise.resolve();
export function Picture({ editor, project, id }: { editor: Editor; project: Project; id: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let wanted = true;
    const t = pageTheme(), key = `${id}/${t.bg}`, ready = pictures.get(key);
    if (ready) { setUrl(ready); return; }
    if (isEmpty(project)) return;
    // One at a time, so that the page stays quick while a long list fills in.
    queue = queue.then(() => new Promise((done) => setTimeout(() => {
      if (wanted) try {
        const canvas = document.createElement('canvas');
        canvas.width = 480; canvas.height = 288;
        thumbnail(editor.engine, project, canvas, t);
        pictures.set(key, canvas.toDataURL());
        setUrl(pictures.get(key));
      } catch (error) { console.warn(error); }
      done();
    }, 0)));
    return () => { wanted = false; };
  }, [editor, id, project]);
  return <span className="picture">{url && <img src={url} alt="" />}</span>;
}

export function Library({ editor, onFile, onClose }: { editor: Editor; onFile: () => void; onClose: () => void }) {
  const [own, setOwn] = useState(mine), [group, setGroup] = useState(own.length ? MINE : GROUPS[0][0]), [query, setQuery] = useState('');
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => { grid.current?.scrollTo(0, 0); }, [group]);
  const all: [string, Card[]][] = [[MINE, own], ...GROUPS], q = query.trim().toLowerCase();
  const shown = q ? all.flatMap(([, cards]) => cards).filter((c) => c.name.toLowerCase().includes(q)) : all.find(([name]) => name === group)![1];
  return (
    <Dialog title="Open a circuit" className="library" onClose={onClose}>
      {(close) => (
        <div className="shelves">
          <div className="groups">
            <input type="search" aria-label="Search circuits" placeholder="Search circuits" value={query} onChange={(e) => setQuery(e.target.value)} />
            {all.map(([name, cards]) => <button key={name} aria-pressed={!q && name === group} onClick={() => { setQuery(''); setGroup(name); }}><span>{name}</span><span>{cards.length}</span></button>)}
            <button className="file" onClick={() => { close(); onFile(); }}><Icon name="file" />Open a file</button>
          </div>
          <div className="grid" ref={grid}>
            {shown.map((c) => (
              <div className="card" key={c.key}>
                <button onClick={() => { close(); editor.load(c.project, c.kept ?? null); }}>
                  <Picture editor={editor} project={c.project} id={c.kept ? `${c.key}/${c.note}` : c.key} /><b>{c.name}</b><small>{c.note}</small>
                </button>
                {c.kept && <button className="icon quiet" aria-label={`Delete ${c.name}`} title={`Delete the circuit kept ${HERE}`} onClick={() => { editor.forget(c.kept!); setOwn(mine()); }}><Icon name="trash" /></button>}
              </div>
            ))}
            {!shown.length && <p>{q ? 'No circuit has that name.' : `Circuits that you save appear here. They stay ${HERE}, so save a file as well if you want a backup.`}</p>}
          </div>
        </div>
      )}
    </Dialog>
  );
}
