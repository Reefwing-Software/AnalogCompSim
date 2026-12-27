// The real parts a board is built from. Every one is stocked by LCSC and has an EasyEDA footprint.
// `node tools/update-parts.mjs` checks this list and refreshes stock.json.
import type { OpAmpModel } from '../../engine/js/engine.mjs';
import stocked from './stock.json';

export type Part = { lcsc: string; mpn: string; maker: string; value: string; footprint: string; footprintId: string; stock: number };
type Chosen = Omit<Part, 'stock'>;
const chosen = (p: Chosen): Part => ({ ...p, stock: (stocked.stock as Record<string, number>)[p.lcsc] ?? 0 });

/** The day the stock was read. */
export const CHECKED = stocked.checked;

export const OP_AMP = chosen({ lcsc: 'C67473', mpn: 'TL072CDR', maker: 'Texas Instruments', value: 'TL072CDR', footprint: 'SOIC-8_L4.9-W3.9-P1.27-LS6.1-BL', footprintId: '1012bfc264ed4c3c95b7659697ddf346' });
export const SWITCHES = chosen({ lcsc: 'C145284', mpn: 'DG403DY-T1-E3', maker: 'Vishay', value: 'DG403DY', footprint: 'SOIC-16_L9.9-W3.9-P1.27-LS6.0-BL', footprintId: '5cafa9ae5a9e4b2ab529c9f08b47eb94' });
export const REGULATOR = chosen({ lcsc: 'C42738', mpn: 'L78L05ABUTR', maker: 'STMicroelectronics', value: 'L78L05', footprint: 'SOT-89-3_L4.5-W2.5-P1.50-LS4.2-TL', footprintId: '78bceec4000c401c8ca0a540a24beebd' });
export const BUTTON = chosen({ lcsc: 'C318884', mpn: 'TS-1187A-B-A-B', maker: 'XKB Connection', value: 'Push button', footprint: 'SW-SMD_4P-L5.1-W5.1-P3.70-LS6.5-TL_H1.5', footprintId: '5b5b16d7faee41f894243f3dab7ab98e' });
export const TRIMMER = chosen({ lcsc: 'C34846', mpn: '3296W-1-103LF', maker: 'Bourns', value: '10kΩ', footprint: 'RES-ADJ-TH_3296W', footprintId: '5e404972447a403ca43a83aeb15e254e' });
export const DECOUPLING = chosen({ lcsc: 'C77055', mpn: 'GRM188R71H104KA93D', maker: 'muRata', value: '100nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' });
export const BULK = chosen({ lcsc: 'C15850', mpn: 'CL21A106KAYNNNE', maker: 'Samsung', value: '10uF', footprint: 'C0805', footprintId: '2ee8eb13a0124a108e622ce40c0c25a8' });
export const HEADER_2 = chosen({ lcsc: 'C492401', mpn: 'PZ254V-11-02P', maker: 'XFCN', value: 'Header 1x2', footprint: 'HDR-TH_2P-P2.54-V-M', footprintId: 'e6b180e1316a4d0690f78b72797504c2' });
export const HEADER_3 = chosen({ lcsc: 'C2937625', mpn: 'PZ254V-11-03P', maker: 'XFCN', value: 'Header 1x3', footprint: 'HDR-TH_3P-P2.54-V-M_PZ254V-11-03P', footprintId: '22f8016875094ca7b1960ce4c2fa59b2' });

/** Integrator capacitors, all 5%. C0G and film hold their value as the voltage across them changes. */
export const TIMING: Record<number, Part> = {
  10e-9: chosen({ lcsc: 'C85973', mpn: 'GRM1885C1H103JA01D', maker: 'muRata', value: '10nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' }),
  100e-9: chosen({ lcsc: 'C97946', mpn: 'GRM31C5C1H104JA01L', maker: 'muRata', value: '100nF', footprint: 'C1206', footprintId: '7bdec8012728462a85919a4d0d033579' }),
  1e-6: chosen({ lcsc: 'C125386', mpn: 'B32529C0105J289', maker: 'TDK', value: '1uF', footprint: 'CAP-TH_L7.3-W4.5-P5.00-D0.5', footprintId: '8a259f3025cd4e87ad214d28a3056b5e' }),
};

const RESISTORS = stocked.resistors as [ohms: number, lcsc: string, mpn: string, stock: number][];
const nearest = (ohms: number) => {
  const distance = (r: number) => Math.abs(Math.log(r / ohms));
  return RESISTORS.reduce((a, b) => (distance(b[0]) < distance(a[0]) ? b : a));
};
/** Nearest 1% resistor in stock, by ratio. */
export const nearestOhms = (ohms: number) => nearest(ohms)[0];
export function resistor(ohms: number): Part {
  const [value, lcsc, mpn, stock] = nearest(ohms);
  const text = value >= 1e6 ? `${value / 1e6}MΩ` : value >= 1e3 ? `${value / 1e3}kΩ` : `${value}Ω`;
  return { lcsc, mpn, maker: 'UNI-ROYAL', value: text, footprint: 'R0603', footprintId: '398691f1f785460098bbe5ee6590333c', stock };
}

/**
 * TL072C on ±12 V: typical values from the Texas Instruments data sheet (SLOS080).
 * Its typical swing is ±13.5 V on ±15 V with a 10 kΩ load, 1.5 V from each supply.
 */
export const TL072: OpAmpModel = { gain: 2e5, bandwidth: 5.25e6, slew: 20e6, maxOut: 10.5, minOut: -10.5, offset: 0, outputOhms: 125 };
export const TYPICAL_OFFSET = 3e-3;
/** The TL072 board runs from plus and minus this. */
export const SUPPLY = 12;
/** DG403 on-resistance: typical value from the Vishay data sheet (61562). */
export const SWITCH_OHMS = 30;
export const RESET_OHMS = 10e3;
/** The data sheet gives output swing for loads down to this. */
export const MINIMUM_LOAD = 2e3;
export const TRACK = 10e3, FEEDBACK = 10e3;
