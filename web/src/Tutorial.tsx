import { useEffect, useRef, useState } from 'react';
import { type Editor, type State, useEditor } from './editor';
import { Icon } from './Icon';
import { type Project, emptyProject, isEmpty } from './project';
import { STEPS, isLost } from './tutorial';

type At = number | 'welcome' | 'end';

/** A guided first circuit, above the diagram so that it covers nothing. `onStart` runs when its circuit opens. */
export function Tutorial({ editor, onStart, onClose }: { editor: Editor; onStart: () => void; onClose: () => void }) {
  const s = useEditor(editor), [at, setAt] = useState<At>('welcome'), [reached, setReached] = useState(-1);
  const main = useRef<HTMLButtonElement>(null);
  /** The circuit that was open before, to go back to. */
  const [kept, setKept] = useState<{ project: Project; home: Pick<State, 'doc' | 'file' | 'saved'> } | null>(null);
  const before = kept ?? { project: s.project, home: { doc: s.doc, file: s.file, saved: s.saved } };
  const step = typeof at === 'number' ? STEPS[at] : null, lost = typeof at === 'number' && isLost(editor, at);
  // A step stays done, even if what it did is changed again.
  const now = !!step && !lost && step.done(editor), done = now || (typeof at === 'number' && at <= reached);
  useEffect(() => {
    if (!now || (at as number) <= reached) return;
    if (step!.restarts) editor.restart();
    setReached(at as number);
  }, [now, at]);

  useEffect(() => { main.current?.focus(); }, [at]);
  // The control can come and go with the selection, so it is looked up after every change.
  useEffect(() => {
    const target = step && !done && !lost ? step.target?.(editor) : null;
    target?.setAttribute('data-guide', '');
    return () => target?.removeAttribute('data-guide');
  }, [step, done, lost, s]);
  // On a phone the whole page scrolls, which would take the instructions off the screen.
  useEffect(() => { if (document.documentElement.scrollHeight <= innerHeight + 2) document.querySelector('[data-guide]')?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const start = () => {
    setKept(before);
    editor.load({ ...emptyProject(), name: 'Tutorial' });
    editor.set({ playing: true, compare: 'both', xy: false, speed: 20e-3, window: 0.1 });
    onStart();
    setReached(-1);
    setAt(0);
  };
  const canReturn = !isEmpty(before.project);
  const leave = () => { if (typeof at !== 'number' || lost || !canReturn) onClose(); else setAt('end'); };

  let title, text, buttons;
  if (at === 'welcome') {
    title = 'Build your first circuit';
    text = <p>In {STEPS.length} short steps you will add two blocks, connect them and read the result in the scope. The tutorial opens a new circuit.{canReturn && ` You can go back to ${before.project.name} when it ends.`}</p>;
    buttons = <button ref={main} className="main" onClick={start}>Start</button>;
  } else if (at === 'end') {
    const all = reached === STEPS.length - 1;
    title = all ? 'You have built and tested a circuit' : 'End the tutorial';
    text = <p>{all ? 'File, Open has more circuits to explore. Save keeps your work, and Export makes pictures and files for a circuit board. ' : ''}{canReturn && `Keep this circuit open, or go back to ${before.project.name}?`}</p>;
    buttons = (
      <>
        {!all && <button onClick={() => setAt(Math.min(reached + 1, STEPS.length - 1))}>Continue the tutorial</button>}
        {canReturn && <button onClick={() => { editor.goBack(before.project, before.home); onClose(); }}>Go back</button>}
        <button ref={main} className="main" onClick={onClose}>{canReturn ? 'Keep this circuit' : 'Finish'}</button>
      </>
    );
  } else if (lost) {
    title = 'The tutorial circuit has changed';
    text = <p>This step needs blocks that are no longer on the diagram. Undo may bring them back, or you can start again with a new circuit.</p>;
    buttons = <button ref={main} className="main" onClick={start}>Start again</button>;
  } else {
    title = step!.title;
    text = <p>{done ? step!.result : step!.text}</p>;
    buttons = (
      <>
        {at > 0 && <button onClick={() => setAt(at - 1)}>Back</button>}
        {done
          ? <button ref={main} className="main" onClick={() => setAt(at + 1 < STEPS.length ? at + 1 : 'end')}>Next</button>
          : <button ref={main} onClick={() => step!.act(editor)}>Do it for me</button>}
      </>
    );
  }
  return (
    <section id="tutorial" aria-label="Tutorial">
      <div className="says" role="status">
        <h2>{done && !lost && <span className="tick" aria-label="Done">✓</span>}{title}{typeof at === 'number' && <small>Step {at + 1} of {STEPS.length}</small>}</h2>
        {text}
      </div>
      <div className="row">{buttons}</div>
      <button className="icon quiet" aria-label="Close the tutorial" title="Close the tutorial" onClick={leave}><Icon name="close" /></button>
    </section>
  );
}
