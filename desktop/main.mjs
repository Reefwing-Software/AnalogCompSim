// The desktop app: one window around the web editor, with native menus, files and a splash screen.
import { BrowserWindow, Menu, app, dialog, ipcMain, protocol, screen, session, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), PAGES = join(HERE, '..', 'dist'), HOME = 'app://analogcompsim/';
const MAC = process.platform === 'darwin', SPLASH = 2200; // ms, long enough to see the curve grow
const OPENS = ['.acsim', '.json', '.txt'];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' data: blob:; base-uri 'none'; form-action 'none'";

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// ---- what is remembered between runs: the window's place, and which files the page may read and write again
const memory = join(app.getPath('userData'), 'desktop.json');
let kept = { bounds: undefined, full: false, files: [], folder: undefined };
try { kept = { ...kept, ...JSON.parse(readFileSync(memory, 'utf8')) }; } catch { /* the first run */ }
const remember = (values) => { kept = { ...kept, ...values }; try { writeFileSync(memory, JSON.stringify(kept)); } catch { /* it starts at the usual size next time */ } };
/** The page can only read and write files that the user chose. */
const allow = (path) => { remember({ files: [path, ...kept.files.filter((f) => f !== path)].slice(0, 50), folder: dirname(path) }); return path; };
const check = (path) => { if (!kept.files.includes(path)) throw new Error('This file was not opened in AnalogCompSim.'); return path; };

/** Writes beside the file and then swaps, so that a fault half way leaves the old file whole. */
async function replace(path, content) {
  const target = await realpath(path).catch(() => path), part = `${target}.part`;
  try { await writeFile(part, content); await rename(part, target); } catch {
    await rm(part, { force: true }).catch(() => {});
    await writeFile(target, content); // the folder may take no new files
  }
}

let main = null, ready = false;
const waiting = [];
const send = (channel, ...values) => { if (main && !main.isDestroyed()) main.webContents.send(channel, ...values); };

async function openPath(path) {
  if (!ready) { waiting.push(path); return true; }
  let opened = false;
  try {
    const text = await readFile(path, 'utf8');
    allow(path);
    app.addRecentDocument(path);
    send('open', path, basename(path), text);
    opened = true;
  } catch (error) { dialog.showErrorBox('The file could not be opened', `${path}\n${error.message}`); }
  if (main?.isMinimized()) main.restore();
  main?.focus();
  return opened;
}
/** Files named on a command line, which is how Windows and Linux pass on a double click. Linux can name them by URL. */
const named = (args, folder) => args.map((a) => { try { return a.startsWith('file:') ? fileURLToPath(a) : a; } catch { return a; } }).filter((a) => !a.startsWith('-') && OPENS.includes(extname(a).toLowerCase())).map((a) => (isAbsolute(a) ? a : resolve(folder, a)));

// ---- windows
const web = () => ({ preload: join(HERE, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged });

function openWindows() {
  const splash = new BrowserWindow({ width: 640, height: 340, frame: false, resizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, center: true, show: false, title: 'AnalogCompSim', backgroundColor: '#0b0d0f', webPreferences: { ...web(), preload: undefined } });
  let shown = Date.now();
  splash.once('ready-to-show', () => { if (!splash.isDestroyed() && !main?.isVisible()) { shown = Date.now(); splash.show(); } });
  void splash.loadURL(`${HOME}index.html#splash`);

  // A place on a screen that is no longer connected is not used.
  const b = kept.bounds, seen = b && screen.getAllDisplays().some(({ workArea: w }) => b.x < w.x + w.width - 80 && b.x + b.width > w.x + 80 && b.y >= w.y - 10 && b.y < w.y + w.height - 80);
  main = new BrowserWindow({ width: 1360, height: 860, ...(seen ? b : {}), minWidth: 480, minHeight: 420, show: false, title: 'AnalogCompSim', backgroundColor: '#0f1113', webPreferences: web(), ...(process.platform === 'linux' ? { icon: join(HERE, 'icons', 'icon.png') } : {}) });
  const reveal = () => {
    clearTimeout(late);
    setTimeout(() => {
      if (!main || main.isDestroyed() || main.isVisible()) return;
      if (kept.full) main.maximize();
      main.show();
      if (!splash.isDestroyed()) splash.destroy();
    }, Math.max(0, SPLASH - (Date.now() - shown)));
  };
  const late = setTimeout(reveal, 10_000); // so that a fault never leaves only the splash screen
  ipcMain.once('ready', (event) => {
    if (!ours(event)) return;
    ready = true;
    reveal();
    // The last file named is the one that stays open.
    const last = waiting.splice(0).at(-1);
    if (last) void openPath(last);
  });
  main.on('close', () => remember({ bounds: main.getNormalBounds(), full: main.isMaximized() }));
  main.on('closed', () => { main = null; if (!splash.isDestroyed()) splash.destroy(); });
  void main.loadURL(`${HOME}index.html`);
}

// ---- requests from the page
const ours = (event) => !!main && event.sender === main.webContents && event.senderFrame?.url.startsWith(HOME);
const handle = (name, answer) => ipcMain.handle(name, (event, ...values) => { if (!ours(event)) throw new Error('Refused'); return answer(...values); });

handle('save', async (name, bytes) => {
  const ending = extname(name).slice(1), suggested = join(kept.folder ?? app.getPath('documents'), basename(name));
  const { canceled, filePath } = await dialog.showSaveDialog(main, { defaultPath: suggested, filters: [{ name: { acsim: 'AnalogCompSim circuit', csv: 'CSV table', txt: 'Text' }[ending] ?? ending.toUpperCase(), extensions: [ending] }] });
  if (canceled || !filePath) return null;
  await replace(filePath, bytes);
  if (ending === 'acsim') { allow(filePath); app.addRecentDocument(filePath); } else remember({ folder: dirname(filePath) });
  return filePath;
});
handle('write', async (path, text) => { await replace(check(path), String(text)); });
handle('read', async (path) => readFile(check(path), 'utf8'));
handle('open', (path) => openPath(check(path)));
ipcMain.on('clear-recent', (event) => { if (ours(event)) app.clearRecentDocuments(); });
ipcMain.on('allow', (event, path) => { if (ours(event) && isAbsolute(path)) allow(path); });
ipcMain.on('title', (event, name, edited, path) => {
  if (!ours(event)) return;
  main.setTitle(MAC ? name : `${edited ? '• ' : ''}${name} - AnalogCompSim`);
  if (MAC) { main.setRepresentedFilename(path && kept.files.includes(path) ? path : ''); main.setDocumentEdited(edited); }
});

// ---- menus
const choose = (id) => () => send('menu', id);
const key = (text) => ({ Del: 'Delete' }[text] ?? text.replace('Ctrl+', 'CmdOrCtrl+'));
/** The page describes its menus. It also handles the shortcuts, so most are only shown here. */
const native = (item) => {
  if (item === '-') return { type: 'separator' };
  // A single & would mark a letter instead of being shown.
  const label = item.text.replaceAll('&', '&&');
  if (item.items) return { label, submenu: item.items.map(native) };
  // macOS always acts on a shortcut in a menu, so a single letter there would get in the way of typing.
  const shortcut = item.key && !(MAC && !item.key.includes('+')) ? { accelerator: key(item.key), registerAccelerator: false } : {};
  return { label, enabled: !item.disabled, ...(item.checked === undefined ? {} : { type: 'checkbox', checked: item.checked }), ...shortcut, click: choose(item.id) };
};
function setMenu(menus) {
  const about = menus.flatMap((m) => m.items).find((i) => i.text?.startsWith('About '));
  const list = menus.map(({ text, items }) => {
    // The roles below do the work of these, in text fields too. They reach the page as its own copy, cut and paste.
    const roles = text === 'Edit' ? ['Cut', 'Copy', 'Paste', 'Select all'] : [];
    const submenu = items.filter((i) => !(MAC && i === about) && !roles.includes(i.text)).map(native);
    if (text === 'File') {
      submenu.push({ type: 'separator' }, MAC ? { role: 'close' } : { role: 'quit' });
    }
    if (text === 'Edit') submenu.splice(3, 0, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { label: 'Select All', accelerator: 'CmdOrCtrl+A', registerAccelerator: false, click: choose('Edit/Select all') }, { type: 'separator' });
    if (text === 'View') submenu.push({ type: 'separator' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]));
    return { label: text, submenu };
  });
  if (MAC) {
    list.unshift({ label: app.name, submenu: [...(about ? [native(about), { type: 'separator' }] : []), { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] });
    list.splice(-1, 0, { role: 'windowMenu' });
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(list));
}
ipcMain.on('menus', (event, menus) => { if (ours(event)) setMenu(menus); });

// ---- starting
app.on('open-file', (event, path) => { event.preventDefault(); void openPath(path); });
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_, args, folder) => {
    const last = named(args.slice(1), folder).at(-1);
    if (last) void openPath(last);
    else if (main) { if (main.isMinimized()) main.restore(); main.focus(); }
  });
  waiting.push(...named(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd()));
  app.on('web-contents-created', (_, contents) => {
    contents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) void shell.openExternal(url); return { action: 'deny' }; });
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(() => {
    // The privacy policy says that the app sends nothing, so nothing but its own files can be loaded.
    session.defaultSession.webRequest.onBeforeRequest((details, answer) => answer({ cancel: !/^(app|data|blob|devtools|chrome-extension):/.test(details.url) }));
    // Chromium would fetch spelling dictionaries from Google, past the rule above, even when no window checks spelling.
    session.defaultSession.setSpellCheckerEnabled(false);
    if (!MAC) { session.defaultSession.setSpellCheckerLanguages([]); session.defaultSession.setSpellCheckerDictionaryDownloadURL(`${HOME}none/`); }
    session.defaultSession.setPermissionRequestHandler((_, __, answer) => answer(false));
    protocol.handle('app', async (request) => {
      const { host, pathname } = new URL(request.url), file = resolve(PAGES, `.${decodeURIComponent(pathname)}`);
      if (host !== 'analogcompsim' || !file.startsWith(PAGES + sep)) return new Response('Not found', { status: 404 });
      try { return new Response(await readFile(file), { headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': POLICY } }); } catch { return new Response('Not found', { status: 404 }); }
    });
    setMenu([]);
    openWindows();
  });
}
