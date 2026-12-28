// Starts the packaged app with a file, checks that it opens, and checks that nothing went to the network.
// Run after `npm run package`: node desktop/test/packaged.mjs [program]
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const out = 'build/desktop', mac = (folder) => `${out}/${folder}/AnalogCompSim.app/Contents/MacOS/AnalogCompSim`;
const program = process.argv[2] ?? { darwin: [mac(process.arch === 'arm64' ? 'mac-arm64' : 'mac')], win32: [`${out}/win-unpacked/AnalogCompSim.exe`], linux: [`${out}/linux-unpacked/analogcompsim`] }[process.platform].find(existsSync);
if (!program) throw new Error('There is no package. Run npm run package first.');

const folder = await mkdtemp(join(tmpdir(), 'acs-')), circuit = join(folder, 'packaged.acsim'), log = join(folder, 'net.json'), port = 9339;
await writeFile(circuit, JSON.stringify({ format: 'analogcompsim', version: 1, name: 'Packaged', blocks: [], wires: [], probes: [], partSet: 0 }));
const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${join(folder, 'settings')}`, `--log-net-log=${log}`, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), circuit];
const app = spawn(program, args, { stdio: 'inherit' }), ended = new Promise((done) => app.on('exit', done));
try {
  let browser;
  for (let i = 0; !browser; ++i) try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch (error) { if (i === 40) throw error; await pause(500); }
  const page = () => browser.contexts()[0]?.pages().find((p) => p.url() === 'app://analogcompsim/index.html');
  for (let i = 0; !page(); ++i) { if (i === 40) throw new Error('The window did not open.'); await pause(250); }
  await page().waitForFunction(() => document.querySelector('[aria-label="Circuit name"]')?.value === 'Packaged', undefined, { timeout: 20_000 });
  console.log('It opened the file.');
  await pause(5000); // time for anything that Chromium does in the background
  const session = await browser.newBrowserCDPSession();
  session.send('Browser.close').catch(() => {}); // the app may end before it answers
  await Promise.race([ended, pause(10_000)]);
} finally { app.kill(); }

const names = await readFile(log, 'utf8');
const hosts = new Set([...names.matchAll(/"(?:url|host|hostname|server_info|group_id)":"([^"]*)"/g)].map((m) => m[1]).filter((u) => /\w\.\w/.test(u) && !/^(https?:\/\/)?(127\.0\.0\.1|localhost)/.test(u) && !/^(app|devtools|data|blob):/.test(u)));
if (hosts.size) throw new Error(`The app tried to reach: ${[...hosts].join(', ')}`);
if (names.length < 1000) throw new Error('The network log is empty, so this proves nothing.');
console.log(`It reached nothing on the network (${names.length} bytes of log).`);
process.exit(0);
