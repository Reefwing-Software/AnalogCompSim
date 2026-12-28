import { createRoot } from 'react-dom/client';
import wasmUrl from '../../build/wasm/acs-engine.wasm?url&inline';
import { loadEngine } from '../../engine/js/engine.mjs';
import { App } from './App';
import { Editor, savedProject } from './editor';
import { EXAMPLES } from './project';
import { preference } from './store';
import '@fontsource-variable/ibm-plex-sans/wght.css';
import './styles.css';

const { theme } = preference('look', { theme: '' });
if (theme) document.documentElement.dataset.theme = theme;

const root = createRoot(document.getElementById('root')!);
try {
  // The engine is small, so it travels inside the script and needs no second download.
  const bytes = Uint8Array.from(atob(wasmUrl.slice(wasmUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const editor = new Editor(await loadEngine(bytes), savedProject() ?? EXAMPLES['Damped oscillator'], !still);
  root.render(<App editor={editor} />);
} catch (error) {
  console.error(error);
  root.render(<p className="failed" role="alert">AnalogCompSim could not start. It needs a browser with WebAssembly.</p>);
}
