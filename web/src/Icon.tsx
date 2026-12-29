// Line icons on a 20 by 20 grid.
const PATHS = {
  play: <path d="M7 4.5v11l9-5.5z" fill="currentColor" />,
  pause: <path d="M7 5v10M13 5v10" strokeWidth="2.6" />,
  restart: <path d="M4.5 4v4.2h4.2M5 8a6 6 0 1 1-.6 4" />,
  undo: <path d="M7.5 4.5L4 8l3.5 3.5M4.5 8H12a4 4 0 0 1 0 8H8.5" />,
  redo: <path d="M12.5 4.5L16 8l-3.5 3.5M15.5 8H8a4 4 0 0 0 0 8h3.5" />,
  search: <><circle cx="9" cy="9" r="4.8" /><path d="M12.6 12.6L16.5 16.5" /></>,
  share: <path d="M10 12.5V3.5M6.5 6.5L10 3l3.5 3.5M5 10v6h10v-6" />,
  plus: <path d="M10 4.5v11M4.5 10h11" />,
  minus: <path d="M4.5 10h11" />,
  fit: <path d="M4 7.5V4h3.5M12.5 4H16v3.5M16 12.5V16h-3.5M7.5 16H4v-3.5" />,
  hand: <path d="M6.5 11V5.7a1.2 1.2 0 0 1 2.4 0V9.5V4.2a1.2 1.2 0 0 1 2.4 0V9.5V5a1.2 1.2 0 0 1 2.4 0V10V7a1.2 1.2 0 0 1 2.3 0v5a5 5 0 0 1-5 5c-2 0-3.2-.8-4.2-2.3L4 11.5c-.9-1.5 1-2.6 2-1.3z" />,
  back: <path d="M11.5 5L6.5 10l5 5" />,
  down: <path d="M6 8l4 4 4-4" />,
  close: <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />,
  left: <><rect x="3.5" y="4" width="13" height="12" rx="2" /><path d="M8 4v12" /></>,
  right: <><rect x="3.5" y="4" width="13" height="12" rx="2" /><path d="M12 4v12" /></>,
  scope: <><rect x="3.5" y="4" width="13" height="12" rx="2" /><path d="M3.5 11h13" /></>,
  file: <path d="M5.5 3h6L15 6.5V17H5.5zM11.5 3v3.5H15" />,
  trash: <path d="M4.5 6h11M8 6V4h4v2M6 6l.700 10h6.6L14 6" />,
  out: <path d="M8 5H5v10h10v-3M11 4.5h4.5V9M15 5l-6 6" />,
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => <svg className="i" viewBox="0 0 20 20" aria-hidden="true">{PATHS[name]}</svg>;

/** The mark: an integrator, the block at the heart of every analog computer. */
export const Mark = () => (
  <svg className="mark" viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="7.5" className="tile" />
    <path d="M7.5 8.5h3.2v15H7.5z" className="bar" /><path d="M13.2 8.5L25.5 16l-12.3 7.5z" className="tri" />
  </svg>
);
