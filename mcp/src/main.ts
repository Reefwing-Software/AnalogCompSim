// Starts the server. An AI app runs this program and talks to it through its standard input and output, so nothing else may be printed there.
import { statSync } from 'node:fs';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadEngine } from '../../engine/js/engine.mjs';
import wasm from '../../build/wasm/acs-engine.wasm?url&inline';
import { Folder } from './folder';
import { createServer } from './server';

const [root, ...rest] = process.argv.slice(2);
if (!root || rest.length || !statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
  console.error(root && !rest.length ? `There is no folder ${root}.` : 'Usage: node server.mjs <folder for your circuits>');
  process.exit(1);
}
const folder = new Folder(root), engine = await loadEngine(Buffer.from(wasm.slice(wasm.indexOf(',') + 1), 'base64'));
serveStdio(() => createServer(folder, engine));
console.error(`AnalogCompSim MCP server, using ${folder.root}`);
