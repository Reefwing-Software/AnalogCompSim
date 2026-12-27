import { useEffect, useMemo, useRef } from 'react';
import { type Pick, aboutPart, detailsOf, ownerName, usesOf } from './details';
import type { Editor } from './editor';
import { checkedOn, lcscLink } from './PartsTable';

/** The components behind a line of a parts list. */
export function DetailsDialog({ editor, pick, onClose }: { editor: Editor; pick: Pick; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), { project } = editor.state;
  const { lines, problem } = useMemo(() => { const all = usesOf(project); return { lines: detailsOf(all, pick), problem: all.problem }; }, [project, pick]);
  useEffect(() => { dialog.current!.showModal(); }, []);
  const show = (id: string) => { dialog.current!.close(); if (editor.state.open) editor.leave(); editor.set({ selection: { block: id } }); };
  const count = new Set(lines.flatMap((l) => l.uses.map((u) => u.ref))).size, known = lines.every((l) => l.uses.every((u) => u.ref));
  return (
    <dialog className="parts" ref={dialog} aria-label={pick.title} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <div className="row head"><h2>{pick.title}</h2><button onClick={() => dialog.current!.close()}>Close</button></div>
        {problem && <p>{lines.length ? 'These have no names on a board yet. ' : 'The components are chosen once the design can become a board. '}{problem}</p>}
        {!problem && !lines.length && <p>The board has no component for this.</p>}
        {known && lines.length > 1 && <p>{count} components on the board, {lines.length} different.</p>}
        <div className="cards">
          {lines.map(({ part, uses }) => {
            const refs = [...new Set(uses.flatMap((u) => (u.ref ? [u.ref] : [])))];
            return (
              <section key={part.lcsc} aria-label={part.mpn}>
                <h3>{part.value}{part.value === part.mpn ? '' : <span> {part.mpn}</span>}</h3>
                {aboutPart(part) && <p>{aboutPart(part)}</p>}
                <dl>
                  {refs.length > 0 && <div><dt>On the board</dt><dd>{refs.join(', ')}</dd></div>}
                  <div><dt>Maker</dt><dd>{part.maker}</dd></div>
                  <div><dt>Package</dt><dd>{part.footprint}</dd></div>
                  <div><dt>LCSC part</dt><dd>{lcscLink(part)}</dd></div>
                  <div><dt>LCSC stock</dt><dd>{part.stock.toLocaleString()}</dd></div>
                </dl>
                <ul aria-label="Used for">
                  {uses.map((u, i) => <li key={i}><button title={`Select ${ownerName(project, u.owner)}`} onClick={() => show(u.owner)}><span>{u.role}</span><span>{u.ref}</span></button></li>)}
                </ul>
              </section>
            );
          })}
        </div>
        {lines.length > 0 && <p>Choose a use to select it in the design. Stock was checked on {checkedOn()}.</p>}
      </div>
    </dialog>
  );
}
