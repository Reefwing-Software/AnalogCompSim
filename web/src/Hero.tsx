import { useEffect, useRef } from 'react';
import type { Engine } from '../../engine/js/engine.mjs';
import { Mark } from './Icon';
import { EXAMPLES } from './project';
import { Runner } from './runner';

/** The Lorenz attractor, computed by the simulator's own engine for as long as it is shown. */
function Attractor({ engine }: { engine: Engine }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let id = 0, stop = () => {};
    // The dialog opens after this effect, and the canvas has no size before that.
    id = requestAnimationFrame(() => {
      const c = canvas.current!, g = c.getContext('2d')!, ratio = Math.min(devicePixelRatio || 1, 2), { width, height } = c.getBoundingClientRect();
      c.width = width * ratio; c.height = height * ratio;
      g.scale(ratio, ratio);
      g.lineJoin = 'round';
      const project = EXAMPLES['Lorenz attractor'], run = new Runner(engine, project), [a, b] = project.probes.map((id) => run.column(id));
      const x = (v: number) => width * 0.62 + (v / 7.6) * width * 0.36, y = (v: number) => height / 2 - ((v - 4.2) / 6.8) * height * 0.82;
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      let from = 0;
      const draw = (seconds: number) => {
        run.advance(seconds);
        for (let i = Math.max(1, from); i < run.rows.length; ++i) {
          const p = run.rows[i - 1].ideal, q = run.rows[i].ideal, speed = Math.min(1, Math.hypot(q[a] - p[a], q[b] - p[b]) * 1.6);
          g.strokeStyle = `rgba(${Math.round(69 + 186 * speed)}, ${Math.round(211 - 57 * speed)}, ${Math.round(187 - 110 * speed)}, 0.55)`;
          g.lineWidth = 1.1;
          g.beginPath(); g.moveTo(x(p[a]), y(p[b])); g.lineTo(x(q[a]), y(q[b])); g.stroke();
        }
        from = run.rows.length;
      };
      draw(still ? 0.5 : 0.12);
      if (!still) id = requestAnimationFrame(function tick() { draw(0.5e-3); if (run.time < 0.8 && !run.error) id = requestAnimationFrame(tick); });
      stop = () => run.dispose();
    });
    return () => { cancelAnimationFrame(id); stop(); };
  }, [engine]);
  return <canvas ref={canvas} aria-hidden="true" />;
}

/** The name over the curve. The About box shows it, and it fills whatever box it is given, so a desktop version can use it as its splash screen. `note` is a last line of small text. */
export const Hero = ({ engine, note }: { engine: Engine; note?: string }) => <div className="hero"><Attractor engine={engine} /><div><Mark /><strong>AnalogCompSim</strong><span>Open-source analog computer simulator</span>{note && <small>{note}</small>}</div></div>;
