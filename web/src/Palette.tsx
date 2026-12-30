// The list of blocks and parts on the left.
import { useState } from 'react';
import { type Editor, useEditor } from './editor';
import { BLOCK_ICONS, PART_ICONS } from './partIcons';
import { BLOCKS, BLOCK_TYPES } from './project';
import { type Choice, PALETTE } from './wiring';

const GROUPS: [string, Choice[]][] = [
  ['Passive', ['resistor', 'capacitor', 'pot']],
  ['Semiconductors', ['diode', 'led', 'photodiode', 'npn', 'pnp', 'nmos']],
  ['Chips', ['opamp', 'comparator', 'gate', 'timer', 'decoder', 'driver']],
  ['Controls and loads', ['input', 'switch', 'button', 'motor']],
  ['Supplies and notes', ['supply', 'ground', 'label', 'text']],
];
const partName = (c: Choice) => ({ npn: 'NPN transistor', pnp: 'PNP transistor', nmos: 'MOSFET', timer: '555 timer', led: 'LED' } as Partial<Record<Choice, string>>)[c] ?? PALETTE[c].toLowerCase();

export function Palette({ editor }: { editor: Editor }) {
  const s = useEditor(editor), [query, setQuery] = useState(''), q = query.trim().toLowerCase();
  const all = [
    { name: 'Blocks', items: BLOCK_TYPES.map((t) => ({ key: t as string, text: BLOCKS[t].label, title: BLOCKS[t].label.toLowerCase(), icon: BLOCK_ICONS[t], add: () => editor.add(t) })) },
    ...GROUPS.map(([name, list]) => ({ name, items: list.map((c) => ({ key: c as string, text: PALETTE[c], title: partName(c), icon: PART_ICONS[c], add: () => editor.addPart(c) })) })),
  ];
  const groups = all.map((g) => ({ ...g, items: g.items.filter((i) => `${i.text} ${i.title} ${g.name}`.toLowerCase().includes(q)) })).filter((g) => g.items.length);
  return (
    <nav aria-label="Add">
      <input type="search" aria-label="Filter blocks and parts" placeholder="Filter parts" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && groups[0]) { groups[0].items[0].add(); setQuery(''); } }} />
      <div className="list">
        {s.project.schematic && !q && <button className="wire" aria-pressed={s.wiring} title="Draw wires (W)" onClick={() => editor.set({ wiring: !s.wiring, hand: false })}>
          <svg viewBox="0 0 38 28" aria-hidden="true"><path d="M4 22h15V6h15" /><circle cx="4" cy="22" r="2" /><circle cx="34" cy="6" r="2" /></svg><span>Wire</span>
        </button>}
        {groups.map((g) => (
          <section key={g.name} aria-label={g.name}>
            <h3>{g.name}</h3>
            {g.items.map((i) => <button key={i.key} title={`Add ${i.title}`} onClick={i.add}><svg viewBox="0 0 38 28" aria-hidden="true">{i.icon}</svg><span>{i.text}</span></button>)}
          </section>
        ))}
        {!groups.length && <p>No part has that name.</p>}
      </div>
    </nav>
  );
}
