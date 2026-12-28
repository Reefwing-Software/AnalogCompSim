// Draws the app icons from the mark in web/src/Icon.tsx. Run: node desktop/make-icons.mjs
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
for (const [name, svg] of Object.entries(icons)) {
  await tab.setContent(`<style>body{margin:0}svg{display:block;width:1024px;height:1024px}</style>${svg}`);
  await tab.screenshot({ path: fileURLToPath(new URL(`icons/${name}.png`, import.meta.url)), omitBackground: true });
}
await browser.close();
