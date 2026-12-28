// Draws the app icons from the mark in web/src/Icon.tsx. Run: node desktop/make-icons.mjs
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const bars = '<path d="M7.5 8.5h3.2v15H7.5z" fill="#ff9a4d"/><path d="M13.2 8.5L25.5 16l-12.3 7.5z" fill="#45d3bb"/>';
const tile = `<rect width="32" height="32" rx="7.2" fill="#14181b"/>${bars}`;
const page = 'fill="#f7f8f8" stroke="#c3c9cd" stroke-width=".3"';
const icons = {
  icon: `<svg viewBox="0 0 32 32">${tile}</svg>`,
  // macOS leaves a margin of about a tenth around its icons.
  'icon-mac': `<svg viewBox="-3.88 -3.88 39.76 39.76">${tile}</svg>`,
  document: `<svg viewBox="0 0 32 32"><path ${page} d="M6 1h14l6 6v24H6z"/><path fill="#dfe3e5" d="M20 1v6h6z"/><g transform="translate(9 12) scale(.44)">${tile}</g></svg>`,
};
const browser = await chromium.launch(), tab = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
const place = (file) => fileURLToPath(new URL(`icons/${file}`, import.meta.url));
const draw = async (svg, size) => {
  await tab.setViewportSize({ width: size, height: size });
  await tab.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return tab.screenshot({ omitBackground: true });
};
for (const [name, svg] of Object.entries(icons)) await writeFile(place(`${name}.png`), await draw(svg, 1024));

// electron-builder converts the app icons itself, but not the icon of a file type. Both formats are a list of PNG pictures.
const bytes = (length, fill) => { const b = Buffer.alloc(length); fill(b); return b; };
const chunks = [];
for (const [type, size] of [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]]) {
  const png = await draw(icons.document, size);
  chunks.push(bytes(8, (b) => { b.write(type, 'latin1'); b.writeUInt32BE(png.length + 8, 4); }), png);
}
const icns = Buffer.concat(chunks);
await writeFile(place('document.icns'), Buffer.concat([bytes(8, (b) => { b.write('icns', 'latin1'); b.writeUInt32BE(icns.length + 8, 4); }), icns]));

const sizes = [16, 32, 48, 256], pictures = [];
for (const size of sizes) pictures.push(await draw(icons.document, size));
let at = 6 + 16 * sizes.length;
const entries = pictures.map((png, i) => bytes(16, (b) => {
  b.writeUInt8(sizes[i] % 256, 0); b.writeUInt8(sizes[i] % 256, 1); // 0 means 256
  b.writeUInt16LE(1, 4); b.writeUInt16LE(32, 6); b.writeUInt32LE(png.length, 8); b.writeUInt32LE(at, 12);
  at += png.length;
}));
await writeFile(place('document.ico'), Buffer.concat([bytes(6, (b) => { b.writeUInt16LE(1, 2); b.writeUInt16LE(sizes.length, 4); }), ...entries, ...pictures]));
await browser.close();
