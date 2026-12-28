// Colours for everything drawn on a canvas. The page's own colours are in styles.css.
export type Theme = {
  bg: string; grid: string; ink: string; dim: string; fill: string; select: string; over: string;
  /** Wire colours: at 0 V, and at strong positive and negative voltages. */
  zero: number[]; positive: number[]; negative: number[];
  traces: string[];
  /** Strength of the light around live wires and traces. */
  glow: number;
};
export const LIGHT: Theme = {
  bg: '#ffffff', grid: '#e3e3df', ink: '#17181a', dim: '#5a5d61', fill: '#ffffff', select: '#0a7d70', over: '#c62828',
  zero: [150, 153, 156], positive: [214, 84, 10], negative: [20, 98, 190], traces: ['#c24a00', '#1462be', '#6d3fa8', '#5b5f1c'], glow: 0,
};
export const DARK: Theme = {
  bg: '#0f1113', grid: '#262b2f', ink: '#e9ecee', dim: '#98a1a9', fill: '#1b1f23', select: '#45d3bb', over: '#ff7b6b',
  zero: [122, 126, 130], positive: [255, 142, 66], negative: [98, 170, 255], traces: ['#ff9a4d', '#74b3ff', '#c6a0f5', '#c9cd72'], glow: 0.16,
};
/** Greyscale, for print. Traces also differ by dash pattern. */
export const PRINT: Theme = {
  ...LIGHT, dim: '#333333', over: '#000000', zero: [90, 90, 90], positive: [0, 0, 0], negative: [90, 90, 90],
  traces: ['#000000', '#777777', '#444444', '#999999'],
};
export function pageTheme(): Theme {
  const chosen = document.documentElement.dataset.theme;
  return (chosen ? chosen === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches) ? DARK : LIGHT;
}
