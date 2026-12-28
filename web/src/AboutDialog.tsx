import { useEffect, useRef } from 'react';
import { Dialog } from './Dialog';
import type { Editor } from './editor';
import { Icon, Mark } from './Icon';
import { EXAMPLES } from './project';
import { Runner } from './runner';

/** The Lorenz attractor, computed by the simulator's own engine while the box is open. */
function Attractor({ editor }: { editor: Editor }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let id = 0, stop = () => {};
    // The dialog opens after this effect, and the canvas has no size before that.
    id = requestAnimationFrame(() => {
      const c = canvas.current!, g = c.getContext('2d')!, ratio = Math.min(devicePixelRatio || 1, 2), { width, height } = c.getBoundingClientRect();
      c.width = width * ratio; c.height = height * ratio;
      g.scale(ratio, ratio);
      g.lineJoin = 'round';
      const project = EXAMPLES['Lorenz attractor'], run = new Runner(editor.engine, project), [a, b] = project.probes.map((id) => run.column(id));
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
  }, [editor]);
  return <canvas ref={canvas} aria-hidden="true" />;
}

const Out = ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>;

export function AboutDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  return (
    <Dialog title="About AnalogCompSim" className="about" onClose={onClose}>
      {() => (
        <>
          <div className="hero"><Attractor editor={editor} /><div><Mark /><strong>AnalogCompSim</strong><span>Open-source analog computer simulator</span></div></div>
          <div className="columns">
            <section>
              <h3>Reefwing Software</h3>
              <p>Independent software development in Australia: practical apps, embedded AI systems and games.</p>
              <Out to="https://www.reefwing.com.au">www.reefwing.com.au<Icon name="out" /></Out>
            </section>
            <section>
              <h3>The book: Embedded AI</h3>
              <p><i>Intelligence at the Deep Edge</i>, by David Such. Build, deploy and test AI on embedded devices. Published by No Starch Press.</p>
              <Out to="https://nostarch.com/embedded-ai">See the book<Icon name="out" /></Out>
            </section>
          </div>
          <div className="small">
            <p>Prototype, not yet released. <Out to="https://github.com/Reefwing-Software/AnalogCompSim">Source code</Out> under the MIT licence. Your circuits stay on your device: see the <Out to="https://github.com/Reefwing-Software/AnalogCompSim/blob/main/PRIVACY.md">privacy policy</Out>.</p>
            <p>Footprints: JLCEDA/EasyEDA Official Library (<Out to="https://lceda.cn/">lceda.cn</Out>, <Out to="https://easyeda.com">easyeda.com</Out>). Typeface: IBM Plex Sans, SIL Open Font License. The curve above is the Lorenz attractor, running on the simulator.</p>
          </div>
        </>
      )}
    </Dialog>
  );
}
