// Writes build/demo.html: the demo page with the engine and its WebAssembly inside, so it opens straight from disk.
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('..', import.meta.url);
const read = (path, encoding = 'utf8') => readFile(new URL(path, root), encoding);
// Each module becomes a function body, so private names in one cannot clash with another.
const asModule = async (path, exported) => {
  const body = (await read(path)).replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  return `const { ${exported} } = (() => {\n${body}\nreturn { ${exported} };\n})();\n`;
};
const wasm = await read('build/wasm/acs-engine.wasm', 'base64');
const library = [
  `const wasm = Uint8Array.from(atob('${wasm}'), (c) => c.charCodeAt(0));\n`,
  await asModule('engine/js/blocks.mjs', 'expand'),
  await asModule('engine/js/engine.mjs', 'loadEngine'),
  await asModule('engine/test/circuits.mjs', 'dampedOscillator'),
].join('');
const page = (await read('demo/index.html')).replace(/^import .*;\n/gm, '').replace('<script type="module">\n', () => `<script type="module">\n${library}`);
await writeFile(new URL('build/demo.html', root), page);
