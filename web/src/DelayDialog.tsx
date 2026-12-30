// Times how long a circuit takes to answer a change, with its parts as marked and at the worst ends of their tolerances.
import { useEffect, useMemo, useRef, useState } from 'react';
import { engineering } from './circuit';
import { type Question, RANDOM_SETS, type Timing, type WorstCase, answers, delayCsv, stimuli, worstCase } from './delay';
import type { Editor } from './editor';
import { saveFile } from './figure';
import { fileName } from './project';
import { SchematicRunner } from './runner';
import { type Schematic, netTitle, netsOf, titleOf } from './schematic';

const LIMITS = [10e-6, 100e-6, 1e-3, 10e-3, 100e-3, 1];
const seconds = (t: number) => { const [scale, unit] = t < 1e-6 ? [1e9, 'ns'] : t < 1e-3 ? [1e6, 'µs'] : t < 1 ? [1e3, 'ms'] : [1, 's']; return `${Number((t * scale).toPrecision(5))} ${unit}`; };
const more = (t: number) => (t > 0 ? `+${engineering(t, 's')}` : engineering(t, 's'));

/** The voltage of each net over time, one above the other on one time axis, with typical and worst parts. */
export function Traces({ q, result }: { q: Question; result: WorstCase }) {
  const [at, setAt] = useState<number | null>(null);
  const nets = [...(q.probes ?? []), q.net], order = [...(q.probes ?? []).map((_, i) => i + 2), 1], width = nets.length + 1;
  const W = 640, LEFT = 44, RIGHT = 8, ROW = 64, GAP = 26, end = 1.25 * result.worst.delay, x = (t: number) => LEFT + (t / end) * (W - LEFT - RIGHT);
  const sets: [string, Timing][] = [['typical', result.typical], ['worst', result.worst]], height = nets.length * (ROW + GAP) + 22;
  const value = ({ trace }: Timing, k: number, t: number) => { let lo = 0, hi = trace.length / width - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (trace[m * width] <= t) lo = m; else hi = m - 1; } return trace[lo * width + k]; };
  const rows = nets.map((net, r) => {
    const k = order[r], top = GAP + r * (ROW + GAP);
    let low = 0, high = 1e-3;
    for (const [, { trace }] of sets) for (let i = k; i < trace.length; i += width) { low = Math.min(low, trace[i]); high = Math.max(high, trace[i]); }
    const y = (v: number) => top + ROW - ((v - low) / (high - low)) * ROW;
    // One point for each half unit across is all that shows, and the first and last of a jump keep it upright.
    const path = ({ trace }: Timing) => {
      let d = '', last = -1, before = '';
      for (let i = 0; i < trace.length && trace[i] <= end; i += width) {
        const px = x(Math.max(0, trace[i])), point = `${px.toFixed(1)} ${y(trace[i + k]).toFixed(1)}`;
        if (px - last < 0.5) { before = point; continue; }
        if (before) d += `L${before}`;
        d += `${d ? 'L' : 'M'}${point}`; last = px; before = '';
      }
      return before ? `${d}L${before}` : d;
    };
    return { net, k, top, low, high, paths: sets.map(([name, t]) => [name, path(t)] as const) };
  });
  return (
    <svg className="traces" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`Simulated voltage of ${nets.map((n) => netTitle(q.schematic, n)).join(', ')} after the change`}
      onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(), t = (((e.clientX - box.left) / box.width) * W - LEFT) / (W - LEFT - RIGHT); setAt(t >= 0 && t <= 1 ? t * end : null); }} onPointerLeave={() => setAt(null)}>
      {rows.map(({ net, k, top, low, high, paths }) => (
        <g key={net}>
          <text x={LEFT} y={top - 7} className="name">{netTitle(q.schematic, net)}{at !== null && `: ${sets.map(([name, t]) => `${engineering(value(t, k, at), 'V')} ${name}`).join(', ')}`}</text>
          <line x1={LEFT} x2={W - RIGHT} y1={top + ROW} y2={top + ROW} /><line x1={LEFT} x2={W - RIGHT} y1={top} y2={top} />
          <text x={LEFT - 6} y={top + 4} textAnchor="end">{high.toFixed(1)} V</text><text x={LEFT - 6} y={top + ROW + 4} textAnchor="end">{low.toFixed(1)} V</text>
          {paths.map(([name, d]) => <path key={name} className={name} d={d} />)}
        </g>
      ))}
      {[0, 1, 2, 3, 4].map((n) => <text key={n} x={x((n / 4) * end)} y={height - 6} textAnchor={n === 0 ? 'start' : n === 4 ? 'end' : 'middle'}>{n ? engineering((n / 4) * end, 's') : '0'}</text>)}
      {at !== null && <><line className="at" x1={x(at)} x2={x(at)} y1={GAP} y2={height - 22} /><text x={Math.min(x(at) + 4, W - 60)} y={GAP + 10}>{engineering(at, 's')}</text></>}
    </svg>
  );
}

export function DelayDialog({ editor, schematic, onClose }: { editor: Editor; schematic: Schematic; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), nets = useMemo(() => netsOf(schematic), [schematic]), from = stimuli(schematic), to = answers(schematic);
  const probed = editor.state.project.probes.filter((n) => to.includes(n));
  const [stimulus, setStimulus] = useState(from[0].id), [net, setNet] = useState(probed.at(-1) ?? to.at(-1)!), [limit, setLimit] = useState(1e-3);
  const [share, setShare] = useState<number | null>(null), [status, setStatus] = useState(''), [problem, setProblem] = useState('');
  const [done, setDone] = useState<{ q: Question; result: WorstCase } | null>(null), job = useRef(0);
  useEffect(() => { dialog.current!.showModal(); return () => { ++job.current; }; }, []);
  const clear = () => { ++job.current; setShare(null); setDone(null); setProblem(''); setStatus(''); };

  const start = () => {
    clear();
    const mine = job.current, run = editor.run instanceof SchematicRunner ? editor.run.simulation : null;
    const q: Question = { schematic, stimulus, net, limit, from: run, probes: probed.filter((n) => n !== net).slice(-2) };
    const work = worstCase(editor.engine, q);
    setShare(0);
    // In short turns, so that the page stays quick.
    const turn = () => {
      if (mine !== job.current) return;
      try {
        for (const until = performance.now() + 40; performance.now() < until;) {
          const step = work.next();
          if (step.done) { setDone({ q, result: step.value }); setShare(null); return; }
          setShare(step.value);
        }
        setTimeout(turn, 0);
      } catch (error) { setProblem((error as Error).message); setShare(null); }
    };
    setTimeout(turn, 0);
  };
  const save = async ({ q, result }: { q: Question; result: WorstCase }) => {
    try { const saved = await saveFile(`${fileName(editor.state.project)}-delay.csv`, new Blob([delayCsv(q, result)], { type: 'text/csv' })); if (saved) setStatus(`Saved ${saved}.`); } catch { setStatus('The file was not saved.'); }
  };
  const busy = share !== null, r = done?.result;
  return (
    <dialog id="delay" ref={dialog} aria-label="Delay" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <h2>Delay</h2>
        <p>How long a circuit takes to answer a change, with its parts as marked and at the worst ends of their tolerances. It starts from the circuit as it is on the screen.</p>
        <div className="row">
          <label>Change <select value={stimulus} onChange={(e) => { clear(); setStimulus(e.target.value); }}>{from.map((p) => <option key={p.id} value={p.id}>{titleOf(p, nets)}</option>)}</select></label>
          <label>Time <select value={net} onChange={(e) => { clear(); setNet(e.target.value); }}>{to.map((n) => <option key={n} value={n}>{netTitle(schematic, n)}</option>)}</select></label>
          <label>Wait up to <select value={limit} onChange={(e) => { clear(); setLimit(Number(e.target.value)); }}>{LIMITS.map((l) => <option key={l} value={l}>{engineering(l, 's')}</option>)}</select></label>
        </div>
        <div className="row">
          <button className={r ? '' : 'main'} disabled={busy} onClick={start}>Find the worst case</button>
          {done && <button className="main" onClick={() => void save(done)}>Save as CSV</button>}
          <button onClick={() => dialog.current!.close()}>Close</button>
        </div>
        {problem ? <p role="alert">{problem}</p> : <p role="status">{status || (busy ? `Simulating… ${Math.floor(share * 100)}%` : r ? `Simulated ${r.runs} times. These are results of a simulation, not measurements.` : '')}</p>}
        {done && r && <>
          <dl>
            <div><dt><i className="typical" />Parts as marked</dt><dd>{seconds(r.typical.delay)}</dd></div>
            <div><dt><i className="worst" />Worst case</dt><dd><strong>{seconds(r.worst.delay)}</strong></dd></div>
            <div><dt>Soonest</dt><dd>{seconds(r.soonest.delay)}</dd></div>
            <div><dt>Longest of {RANDOM_SETS} random sets</dt><dd>{seconds(r.random.longest)}</dd></div>
          </dl>
          <Traces q={done.q} result={r} />
          {r.bent.length > 0 && <p className="warn">Both ends of the tolerance of {r.bent.join(', ')} change the delay the same way, so the true worst case can lie between them and be a little longer.</p>}
          {r.ends.length > 0 && <div className="table" tabIndex={0} role="region" aria-label="Parts in the worst case">
            <table>
              <thead><tr><th scope="col">Part</th><th scope="col">Marked</th><th scope="col">Worst case</th><th scope="col">Adds alone</th></tr></thead>
              <tbody>{r.ends.map((e) => <tr key={e.id}><td>{e.name}</td><td>{e.marked}</td><td>{e.value}</td><td>{more(e.adds)}</td></tr>)}</tbody>
            </table>
          </div>}
          <small>Gates and comparators take the delay that is set on each. Tolerances are 1% for a resistor and 5% for a capacitor unless a part says otherwise, and a supply is exact unless it says otherwise.</small>
        </>}
      </div>
    </dialog>
  );
}
