// The temperature and noise that a component circuit is simulated with.
import type { PrimitiveElement } from '../../engine/js/engine.mjs';

/** `noise` multiplies the noise of the real parts, because at its true size it is hard to see beside signals of volts. */
export type Conditions = { celsius: number; noise: number };
/** Part values and op amp offsets are exact at this temperature, unless parts are varied. */
export const ROOM = 25;
export const USUAL: Conditions = { celsius: ROOM, noise: 0 };
/** The range that the TL072C and the AD633J are made for. */
export const TEMPERATURES = [0, 70] as const;
export const NOISE: readonly (readonly [factor: number, label: string])[] = [[0, 'Off'], [1, 'As in real parts'], [10, '10 times real'], [100, '100 times real'], [1000, '1000 times real']];

const BOLTZMANN = 1.380649e-23, KELVIN = 273.15;

/** Gives every resistor its thermal noise and every op amp the noise that `density` names, in volts per root hertz. */
export function withNoise(elements: PrimitiveElement[], { celsius, noise }: Conditions, density: (e: PrimitiveElement) => number): PrimitiveElement[] {
  if (!noise) return elements;
  return elements.map((e) => {
    if (e.type === 'resistor') return { ...e, noise: noise * Math.sqrt((4 * BOLTZMANN * (celsius + KELVIN)) / e.ohms) };
    return e.type === 'opamp' ? { ...e, noise: noise * density(e) } : e;
  });
}
