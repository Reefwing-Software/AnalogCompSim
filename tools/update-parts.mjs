// Refreshes web/src/stock.json: LCSC part numbers and stock for the parts AnalogCompSim can choose.
// Run with: node tools/update-parts.mjs
// Behind a proxy, set NODE_USE_ENV_PROXY=1.
import { readFile, writeFile } from 'node:fs/promises';

const MINIMUM = 1000;
// The AD633 has no common substitute, and LCSC never holds many.
const FEWER = { C412448: 100 };
const FILE = new URL('../web/src/stock.json', import.meta.url);
const E96 = [100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130, 133, 137, 140, 143, 147, 150, 154, 158, 162, 165, 169, 174, 178, 182, 187, 191, 196, 200, 205, 210, 215, 221, 226, 232, 237, 243, 249, 255, 261, 267, 274, 280, 287, 294, 301, 309, 316, 324, 332, 340, 348, 357, 365, 374, 383, 392, 402, 412, 422, 432, 442, 453, 464, 475, 487, 499, 511, 523, 536, 549, 562, 576, 590, 604, 619, 634, 649, 665, 681, 698, 715, 732, 750, 768, 787, 806, 825, 845, 866, 887, 909, 931, 953, 976];
// Common values from the 5% series that are also made at 1%.
const E24 = [120, 160, 180, 220, 240, 270, 300, 330, 360, 390, 430, 470, 510, 560, 620, 680, 820, 910];

// EasyEDA refuses requests that come quickly, so this takes a few minutes.
const pause = (seconds) => new Promise((done) => setTimeout(done, 1000 * seconds));
async function request(url, options) {
  for (let attempt = 1; ; ++attempt) {
    await pause(2);
    try {
      const reply = await fetch(url, options);
      if (!reply.ok) throw new Error(`${url}: ${reply.status}`);
      return (await reply.json()).result;
    } catch (error) {
      if (attempt === 3) throw error;
      await pause(30 * attempt);
    }
  }
}
const search = async (keyword) => (await request('https://easyeda.com/api/eda/product/search', {
  method: 'POST', body: new URLSearchParams({ keyword, needAggs: 'false', currPage: '1', pageSize: '50' }),
})).productList ?? [];

// Resistors: UNI-ROYAL 0603WAF, 1%. The part number holds three digits and a multiplier.
const resistors = new Map();
for (const digits of [...E96, ...E24]) {
  for (const p of await search(`0603WAF${digits}`)) {
    const code = /^0603WAF(\d{3})(\d|J)T5E$/.exec(p.mpn);
    if (!code || p.package !== '0603' || p.stock < MINIMUM) continue;
    const ohms = Number((code[1] * 10 ** (code[2] === 'J' ? -1 : Number(code[2]))).toPrecision(3));
    if (ohms >= 10 && ohms <= 1e7 && p.stock > (resistors.get(ohms)?.[3] ?? 0)) resistors.set(ohms, [ohms, p.number, p.mpn, p.stock]);
  }
}

// Every other part is chosen by hand in parts.ts. Check its stock and its footprint.
const source = await readFile(new URL('../web/src/parts.ts', import.meta.url), 'utf8');
const stock = {};
for (const [, lcsc, mpn, footprint] of source.matchAll(/lcsc: '(C\d+)', mpn: '([^']+)',.*?footprintId: '([0-9a-f]{32})'/g)) {
  const found = (await search(mpn)).find((p) => p.number === lcsc);
  if (!found || found.stock < (FEWER[lcsc] ?? MINIMUM)) throw new Error(`${mpn} (${lcsc}) has ${found?.stock ?? 'no'} stock. Choose another part in parts.ts.`);
  const library = await request(`https://easyeda.com/api/products/${lcsc}/components?version=6.4.19.5`);
  if (library.packageDetail.uuid !== footprint) throw new Error(`${mpn} (${lcsc}) now uses footprint ${library.packageDetail.uuid}.`);
  stock[lcsc] = found.stock;
}

const rows = [...resistors.values()].sort((a, b) => a[0] - b[0]).map((r) => `    ${JSON.stringify(r)}`);
await writeFile(FILE, `{\n  "checked": "${new Date().toISOString().slice(0, 10)}",\n  "stock": ${JSON.stringify(stock)},\n  "resistors": [\n${rows.join(',\n')}\n  ]\n}\n`);
console.log(`${rows.length} resistor values and ${Object.keys(stock).length} other parts are in stock.`);
