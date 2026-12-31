import { type ReactNode, useEffect, useRef } from 'react';
import { Icon } from './Icon';

/** A dialog with a title and a close button. `close` shuts it from inside. */
export function Dialog({ title, className = '', onClose, children }: { title: string; className?: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null), close = () => {
    dialog.current!.close();
    onClose(); // the browser's own close event comes later, and a shortcut pressed before it would be lost
  };
  useEffect(() => {
    dialog.current!.showModal();
    dialog.current!.querySelector<HTMLElement>('input, button.main')?.focus();
  }, []);
  return (
    <dialog className={`shell ${className}`} ref={dialog} aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="inside">
        <div className="top"><h2>{title}</h2><button className="icon quiet" aria-label="Close" onClick={close}><Icon name="close" /></button></div>
        {children(close)}
      </div>
    </dialog>
  );
}

/** A link that leaves the app. */
export const Out = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>;
