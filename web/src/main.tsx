import { createRoot } from 'react-dom/client';
import wasmUrl from '../../build/wasm/acs-engine.wasm?url&inline';
import { loadEngine } from '../../engine/js/engine.mjs';
import { App } from './App';
import { Editor, savedProject } from './editor';
import { Hero } from './Hero';
import { EXAMPLES } from './project';
import reefwing from './reefwing.png';
import { preference } from './store';
import '@fontsource-variable/ibm-plex-sans/wght.css';
import './styles.css';

const { theme } = preference('look', { theme: '' });
if (theme) document.documentElement.dataset.theme = theme;

const root = createRoot(document.getElementById('root')!);
try {
  // The engine is small, so it travels inside the script and needs no second download.
  const bytes = Uint8Array.from(atob(wasmUrl.slice(wasmUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  const engine = await loadEngine(bytes);
  // The desktop app shows this first, in a small window of its own.
  if (location.hash === '#splash') root.render(<div className="splash"><Hero engine={engine} /><img className="maker" src={reefwing} alt="Reefwing Software" /></div>);
  else {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const editor = new Editor(engine, savedProject() ?? EXAMPLES['Damped oscillator'], !still);
    root.render(<App editor={editor} />);
  }
} catch (error) {
  console.error(error);
  window.acsDesktop?.ready();
  root.render(<p className="failed" role="alert">AnalogCompSim could not start. It needs a browser with WebAssembly.</p>);
}
