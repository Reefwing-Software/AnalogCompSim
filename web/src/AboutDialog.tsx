import { version } from '../../package.json';
import { Dialog, Out } from './Dialog';
import type { Editor } from './editor';
import { Hero } from './Hero';
import { Icon } from './Icon';

export function AboutDialog({ editor, onClose, onHelp }: { editor: Editor; onClose: () => void; onHelp: () => void }) {
  return (
    <Dialog title="About AnalogCompSim" className="about" onClose={onClose}>
      {(close) => (
        <>
          <Hero engine={editor.engine} note={`Version ${version}`} />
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
            <p>This is a preview: a prototype, with no release yet. <Out to="https://github.com/Reefwing-Software/AnalogCompSim">Source code</Out> under the MIT licence. Your circuits stay on your device: see the <Out to="https://www.reefwing.com.au/?page_id=1497">privacy policy</Out>.</p>
            <p>Reefwing Software is a trading name of Kintarla Pty Ltd.</p>
            <p>Footprints: JLCEDA/EasyEDA Official Library (<Out to="https://lceda.cn/">lceda.cn</Out>, <Out to="https://easyeda.com">easyeda.com</Out>). Typeface: IBM Plex Sans, SIL Open Font License. The curve above is the Lorenz attractor, running on the simulator. <button className="link" onClick={() => { close(); onHelp(); }}>How the simulation works</button></p>
          </div>
        </>
      )}
    </Dialog>
  );
}
