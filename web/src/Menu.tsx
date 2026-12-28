// The menus at the top of the window.
import { type ReactNode, useEffect, useRef, useState } from 'react';

export type Item = { text: string; key?: string; run: () => void; disabled?: boolean; checked?: boolean; note?: string } | '-';
const MAC = /Mac|iP(hone|ad)/.test(navigator.platform);
/** Writes a shortcut the way this computer does. */
export const keys = (text: string) => (MAC ? text.replace('Ctrl+Shift+', '⇧⌘').replace('Ctrl+', '⌘') : text);

export function MenuBar({ menus, className = '' }: { menus: { label: ReactNode; name: string; items: Item[]; className?: string }[]; className?: string }) {
  const [open, setOpen] = useState<number | null>(null), bar = useRef<HTMLDivElement>(null), byKey = useRef(false);
  useEffect(() => {
    if (open === null) return;
    const outside = (e: PointerEvent) => { if (!bar.current!.contains(e.target as Node)) setOpen(null); };
    addEventListener('pointerdown', outside);
    if (byKey.current) bar.current!.querySelector<HTMLElement>('[role^=menuitem]:not(:disabled)')?.focus();
    return () => removeEventListener('pointerdown', outside);
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    if (open === null) return;
    const items = [...bar.current!.querySelectorAll<HTMLElement>('.menu [role^=menuitem]:not(:disabled)')], at = items.indexOf(document.activeElement as HTMLElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) items[(at + step + items.length) % items.length]?.focus();
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { byKey.current = true; setOpen((open + (e.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length); }
    else if (e.key === 'Escape') { setOpen(null); bar.current!.querySelectorAll<HTMLElement>('[aria-haspopup]')[open]?.focus(); }
    else if (e.key === 'Tab') return setOpen(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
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
              {items.map((item, k) => (item === '-' ? <hr key={k} /> : (
                <button
                  key={item.text} role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.checked} disabled={item.disabled} tabIndex={-1}
                  onClick={() => { setOpen(null); item.run(); }}
                >
                  <span className="tick">{item.checked ? '✓' : ''}</span><span>{item.text}{item.note && <small>{item.note}</small>}</span>{item.key && <kbd>{keys(item.key)}</kbd>}
                </button>
              )))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
