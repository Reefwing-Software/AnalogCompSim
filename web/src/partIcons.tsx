import type { BlockType } from './project';
import type { Choice } from './wiring';

export const BLOCK_ICONS: Record<BlockType, React.ReactNode> = {
  integrator: <path d="M5 3h5v22H5zM10 3l24 11-24 11z" />,
  summer: <path d="M7 3l27 11L7 25z" />,
  coefficient: <circle cx="19" cy="14" r="10" />,
  multiplier: <><rect x="8" y="3" width="22" height="22" rx="3" /><path d="M14 9l10 10M24 9l-10 10" /></>,
  inverter: <><path d="M10 5l19 9-19 9z" /><circle cx="31" cy="14" r="2" /></>,
  source: <><circle cx="19" cy="14" r="10" /><path d="M13 17v-6h6v6h6v-6" /></>,
};

export const PART_ICONS: Record<Choice, React.ReactNode> = {
  resistor: <path d="M2 14h7l2-6 4 12 4-12 4 12 4-12 2 6h7" />,
  capacitor: <path d="M2 14h14M16 4v20M22 4v20M22 14h14" />,
  diode: <path d="M2 14h34M13 6l12 8-12 8zM25 6v16" />,
  led: <path d="M2 17h34M13 10l12 7-12 7zM25 10v14M17 8l4-6M23 9l4-6M18 3l3-1v3M24 4l3-1v3" />,
  photodiode: <path d="M2 17h34M13 10l12 7-12 7zM25 10v14M15 2l4 6M19 8l-3-1M19 8v-3M22 2l4 6M26 8l-3-1M26 8v-3" />,
  npn: <path d="M5 14h11M16 5v18M16 11l12-8M16 17l12 8M28 25l-7-1M28 25l-3-6" />,
  pnp: <path d="M5 14h11M16 5v18M16 11l12-8M16 17l12 8M18 9.5l3-6M18 9.5l7 0" />,
  nmos: <path d="M4 14h9M13 7v14M18 5v18M18 8h12V2M18 20h12v6M30 20l-6-3M30 20l-6 3" />,
  pot: <path d="M2 18h7l2-5 4 10 4-10 4 10 4-10 2 5h7M19 2v9M15 7l4 5 4-5" />,
  switch: <><path d="M2 16h9M27 16h9M12 15L25 7" /><circle cx="12" cy="16" r="1.6" /><circle cx="26" cy="16" r="1.6" /></>,
  button: <><path d="M2 18h9M27 18h9M9 11h20M19 11V4" /><circle cx="12" cy="18" r="1.6" /><circle cx="26" cy="18" r="1.6" /></>,
  input: <><rect x="5" y="6" width="16" height="16" rx="3" /><path d="M21 14h14M11 11l2-1v8" /></>,
  gate: <path d="M2 9h9M2 19h9M11 4h8a10 10 0 010 20h-8zM29 14h7" />,
  opamp: <path d="M9 3l20 11L9 25zM3 9h6M3 19h6M29 14h6M12 9h4M12 19h4M14 17v4" />,
  comparator: <path d="M9 3l20 11L9 25zM3 9h6M3 19h6M29 14h6M12 17h4v-6h4" />,
  decoder: <path d="M11 3h16v22H11zM5 7h6M5 12h6M5 17h6M5 22h6M27 6h6M27 11h6M27 17h6M27 22h6" />,
  driver: <path d="M11 4h16v20H11zM5 9h6M5 19h6M27 9h6M27 19h6M19 0v4M15 11h8l-2-2M23 17h-8l2 2" />,
  timer: <path d="M10 3h18v22H10zM4 8h6M4 14h6M4 20h6M28 8h6M28 14h6M28 20h6" />,
  motor: <><circle cx="19" cy="14" r="10" /><path d="M14 18v-8l5 6 5-6v8M2 14h7M29 14h7" /></>,
  supply: <path d="M19 26V8M12 8h14M15 3h8M19 0v6" />,
  ground: <path d="M19 3v11M9 14h20M13 19h12M17 24h4" />,
  text: <path d="M9 8V4h20v4M19 4v20M14 24h10" />,
  label: <path d="M2 14h8M10 14l6-7h18v14H16z" />,
};
