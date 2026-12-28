// The menus at the top of the window.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** `id` tells apart items that may have the same text. An item with `items` opens a menu beside it. */
export type Item = { id?: string; text: string; key?: string; run: () => void; disabled?: boolean; checked?: boolean; note?: string } | { text: string; items: Item[] } | '-';
const MAC = /Mac|iP(hone|ad)/.test(navigator.platform);
/** Writes a shortcut the way this computer does. */
export const keys = (text: string) => (MAC ? text.replace('Ctrl+Shift+', '⇧⌘').replace('Ctrl+', '⌘') : text);

export function MenuBar({ menus, className = '' }: { menus: { label: ReactNode; name: string; items: Item[]; className?: string }[]; className?: string }) {
  const [open, setOpen] = useState<number | null>(null), bar = useRef<HTMLDivElement>(null), byKey = useRef(false);
  const [sub, setSub] = useState<string | null>(null), later = useRef(0);
  /** Opens or closes the menu beside an item. The short wait lets the pointer cross other items on its way there. */
  const hover = (name: string | null) => { clearTimeout(later.current); later.current = window.setTimeout(() => setSub(name), 200); };
  useEffect(() => {
    clearTimeout(later.current);
    setSub(null);
    if (open === null) return;
    const outside = (e: PointerEvent) => { if (!bar.current!.contains(e.target as Node)) setOpen(null); };
    addEventListener('pointerdown', outside);
    if (byKey.current) bar.current!.querySelector<HTMLElement>('[role^=menuitem]:not(:disabled)')?.focus();
    return () => removeEventListener('pointerdown', outside);
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    if (open === null) return;
    clearTimeout(later.current); // a pointer at rest over the menu must not undo what the keys do
    const now = document.activeElement as HTMLElement, list = now.closest('.menu') ?? bar.current!.querySelector('.menu')!, beside = now.closest('.submenu .menu');
    const items = [...list.querySelectorAll<HTMLElement>('[role^=menuitem]:not(:disabled)')].filter((el) => el.closest('.menu') === list), at = items.indexOf(now);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) items[(at + step + items.length) % items.length]?.focus();
    else if (e.key === 'ArrowRight' && now.matches('.submenu > button')) {
      const { parentElement: holder } = now;
      flushSync(() => setSub(now.dataset.sub!));
      holder!.querySelector<HTMLElement>(':scope > .menu [role^=menuitem]:not(:disabled)')?.focus();
    } else if (beside && (e.key === 'ArrowLeft' || e.key === 'Escape')) { now.closest('.submenu')!.querySelector('button')!.focus(); setSub(null); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { byKey.current = true; setOpen((open + (e.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length); }
    else if (e.key === 'Escape') { setOpen(null); bar.current!.querySelectorAll<HTMLElement>('.menu-holder > button')[open]?.focus(); }
    else if (e.key === 'Tab') return setOpen(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const show = (items: Item[], within: string | null) => items.map((item, k) => (item === '-' ? <hr key={k} /> : 'items' in item ? (
    <div key={item.text} className="submenu" onPointerEnter={() => hover(item.text)}>
      <button
        role="menuitem" aria-haspopup="menu" aria-expanded={sub === item.text} tabIndex={-1} data-sub={item.text}
        onClick={(e) => {
          clearTimeout(later.current);
          const { parentElement: holder } = e.currentTarget;
          flushSync(() => setSub(item.text));
          if (e.detail === 0) holder!.querySelector<HTMLElement>(':scope > .menu [role^=menuitem]:not(:disabled)')?.focus();
        }}
      ><span className="tick" /><span>{item.text}</span><span className="more" aria-hidden>›</span></button>
      {sub === item.text && <div className="menu" role="menu" aria-label={item.text}>{show(item.items, item.text)}</div>}
    </div>
  ) : (
    <button
      key={item.id ?? item.text} role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.checked} disabled={item.disabled} tabIndex={-1}
      onPointerEnter={() => { if (!within) hover(null); }} onClick={() => { setOpen(null); item.run(); }}
    >
      <span className="tick">{item.checked ? '✓' : ''}</span><span className="text">{item.text}{item.note && <small>{item.note}</small>}</span>{item.key && <kbd>{keys(item.key)}</kbd>}
    </button>
  )));
  return (
    <div className={`menus ${className}`} ref={bar} onKeyDown={onKey}>
      {menus.map(({ label, name, items, className: look }, i) => (
        <div key={name} className="menu-holder">
          <button
            className={look} aria-haspopup="menu" aria-expanded={open === i} aria-label={name}
            onClick={(e) => { byKey.current = e.detail === 0; setOpen(open === i ? null : i); }}
            onPointerEnter={() => { if (open !== null && open !== i) { byKey.current = false; setOpen(i); } }}
          >{label}</button>
          {open === i && (
            <div className="menu" role="menu" aria-label={name}>
              {show(items, null)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
