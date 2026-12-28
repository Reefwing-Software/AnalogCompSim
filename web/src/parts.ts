// The real parts a board is built from. Every one is stocked by LCSC and has an EasyEDA footprint.
// `node tools/update-parts.mjs` checks this list and refreshes stock.json.
import type { OpAmpModel } from '../../engine/js/engine.mjs';
import type { LedColour } from './schematic';
import stocked from './stock.json';

export type Part = { lcsc: string; mpn: string; maker: string; value: string; footprint: string; footprintId: string; stock: number };
type Chosen = Omit<Part, 'stock'>;
const chosen = (p: Chosen): Part => ({ ...p, stock: (stocked.stock as Record<string, number>)[p.lcsc] ?? 0 });

/** The day the stock was read. */
export const CHECKED = stocked.checked;

export const OP_AMP = chosen({ lcsc: 'C67473', mpn: 'TL072CDR', maker: 'Texas Instruments', value: 'TL072CDR', footprint: 'SOIC-8_L4.9-W3.9-P1.27-LS6.1-BL', footprintId: '1012bfc264ed4c3c95b7659697ddf346' });
/** Pin 5 gives (X1 - X2)(Y1 - Y2) / 10 V + Z. It is a costly part that LCSC holds a few hundred of. */
export const MULTIPLIER = chosen({ lcsc: 'C412448', mpn: 'AD633JRZ-R7', maker: 'Analog Devices', value: 'AD633', footprint: 'SOIC-8_L4.9-W3.9-P1.27-LS6.0-BL', footprintId: '806a55eb4d3c40ab838f70f86785d85e' });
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

// ---- parts of circuits that are drawn part by part

export type Logic = 'not' | 'and' | 'or' | 'xor' | 'nand' | 'nor' | 'nand3' | 'nand4';
export const LOGIC_CHIPS: Record<Logic, Part> = {
  not: chosen({ lcsc: 'C6811', mpn: 'SN74HC04DR', maker: 'Texas Instruments', value: '74HC04', footprint: 'SOIC-14_L8.7-W3.9-P1.27-LS6.0-BL', footprintId: '0f2364c02f094100b1b3205c9d829099' }),
  and: chosen({ lcsc: 'C337768', mpn: 'SN74HC08DR', maker: 'Texas Instruments', value: '74HC08', footprint: 'SOIC-14_L8.7-W3.9-P1.27-LS6.0-BL', footprintId: '0f2364c02f094100b1b3205c9d829099' }),
  or: chosen({ lcsc: 'C6838', mpn: 'SN74HC32DR', maker: 'Texas Instruments', value: '74HC32', footprint: 'SOIC-14_L8.7-W3.9-P1.27-LS6.0-BL', footprintId: '0f2364c02f094100b1b3205c9d829099' }),
  xor: chosen({ lcsc: 'C6763', mpn: 'SN74HC86DR', maker: 'Texas Instruments', value: '74HC86', footprint: 'SOIC-14_L8.7-W3.9-P1.27-LS6.0-BL', footprintId: '0f2364c02f094100b1b3205c9d829099' }),
  nand: chosen({ lcsc: 'C10090', mpn: 'SN74HC00DR', maker: 'Texas Instruments', value: '74HC00', footprint: 'SOIC-14_L8.7-W3.9-P1.27-LS6.0-BL', footprintId: '0f2364c02f094100b1b3205c9d829099' }),
  nand3: chosen({ lcsc: 'C6816', mpn: 'SN74HC10DR', maker: 'Texas Instruments', value: '74HC10', footprint: 'SOIC-14_L8.7-W3.9-P1.27-LS6.0-BL', footprintId: '0f2364c02f094100b1b3205c9d829099' }),
  nand4: chosen({ lcsc: 'C546715', mpn: '74HC20D,653', maker: 'Nexperia', value: '74HC20', footprint: 'SOP-14_L8.6-W3.9-P1.27-LS6.0-BL', footprintId: 'e69ddeebe4e34357ab0ade32765aa5fb' }),
  nor: chosen({ lcsc: 'C350559', mpn: 'SN74HC02DR', maker: 'Texas Instruments', value: '74HC02', footprint: 'SOIC-14_L8.7-W3.9-P1.27-LS6.0-BL', footprintId: '0f2364c02f094100b1b3205c9d829099' }),
};
/** Pins 4 and 5 are enables that are active low, and pin 6 is the one that is active high. */
export const DECODER_CHIP = chosen({ lcsc: 'C5602', mpn: '74HC138D,653', maker: 'Nexperia', value: '74HC138', footprint: 'SOIC-16_L9.9-W3.9-P1.27-LS6.0-BL', footprintId: '5cafa9ae5a9e4b2ab529c9f08b47eb94' });
/** Two op amps on one supply of 1.8 V to 6 V, whose inputs and outputs reach both ends of it. */
export const RAIL_OP_AMP = chosen({ lcsc: 'C7377', mpn: 'MCP6002T-I/SN', maker: 'Microchip', value: 'MCP6002', footprint: 'SOIC-8_L4.9-W3.9-P1.27-LS6.0-BL', footprintId: '806a55eb4d3c40ab838f70f86785d85e' });
/** A bridge for one motor, up to 37 V and 3.5 A peak. The DRV8874 has the same pins and less than a third of the resistance, but was not in stock at LCSC. */
export const DRIVER_CHIP = chosen({ lcsc: 'C575551', mpn: 'DRV8876PWPR', maker: 'Texas Instruments', value: 'DRV8876', footprint: 'HTSSOP-16_L5.0-W4.4-P0.65-LS6.4-BL-EP', footprintId: '2b0fe88bf9e34ad094f44688a2941809' });
/** For the supply of motors, 35 V. Pin 1 is positive. */
export const RESERVOIR = chosen({ lcsc: 'C72478', mpn: 'RVT1V101M0607', maker: 'ROQANG', value: '100uF', footprint: 'CAP-SMD_BD6.3-L6.6-W6.6-LS7.6-FD', footprintId: '98429e10446f41e793c95f63ad2f3e11' });
/** A CMOS 555, whose output reaches both supplies as the simulated one does. */
export const TIMER = chosen({ lcsc: 'C6986', mpn: 'TLC555CDR', maker: 'Texas Instruments', value: 'TLC555', footprint: 'SOIC-8_L5.0-W4.0-P1.27-LS6.0-BL', footprintId: '71450838f2174409b429143f6acc9d2a' });
export const NPN = chosen({ lcsc: 'C100026', mpn: 'BCX56-16,115', maker: 'Nexperia', value: 'BCX56-16', footprint: 'SOT-89-3_L4.5-W2.5-P1.50-LS4.1-TL-CW', footprintId: 'e9cb747ddd664ed3ae9cd7095f6eba21' });
export const PNP = chosen({ lcsc: 'C47787', mpn: 'BCX53-16,115', maker: 'Nexperia', value: 'BCX53-16', footprint: 'SOT-89-3_L4.5-W2.5-P1.50-LS4.2-TR', footprintId: '81315a7e50734274b60580b5f3c0aa98' });
/** Pins 1 to 3 are the gate, source and drain. Both turn on fully from a 3 V supply. */
export const NMOS = chosen({ lcsc: 'C20917', mpn: 'AO3400A', maker: 'AOS', value: 'AO3400A', footprint: 'SOT-23-3_L2.9-W1.3-P1.90-LS2.4-BR', footprintId: 'bade90667a6e4731855e9a223387b8a6' });
export const PMOS = chosen({ lcsc: 'C15127', mpn: 'AO3401A', maker: 'AOS', value: 'AO3401A', footprint: 'SOT-23_L2.9-W1.3-P1.90-LS2.4-BR', footprintId: '2a819e02584e46aea9f04b619de61270' });
/** Continuous drain current at 70 °C, from the data sheets, in amperes. */
export const MOSFET_AMPS = { n: 4.7, p: 3.2 } as const;
/** Pin 1 is the cathode. */
export const DIODE = chosen({ lcsc: 'C81598', mpn: '1N4148W', maker: 'Semtech', value: '1N4148W', footprint: 'SOD-123F_L2.7-W1.6-LS3.8-RD', footprintId: '1ea2e7045b10400cba09c2b065998c9f' });
/** LEDs in a 0603 case, and the pin of the anode, which differs between them. */
export const LED_PARTS: Record<LedColour, { part: Part; anode: '1' | '2' }> = {
  red: { anode: '1', part: chosen({ lcsc: 'C2286', mpn: 'KT-0603R', maker: 'KENTO', value: 'Red LED', footprint: 'LED-SMD_L1.6-W0.8-R-RD', footprintId: '5294e4298d7a4d9d966148b3893abd7c' }) },
  yellow: { anode: '1', part: chosen({ lcsc: 'C2287', mpn: 'KT-0603Y', maker: 'KENTO', value: 'Yellow LED', footprint: 'LED0603-R-RD', footprintId: '50dc3b6111d549ddb6686d77ab1ebdd8' }) },
  green: { anode: '2', part: chosen({ lcsc: 'C12624', mpn: 'KT-0603G', maker: 'KENTO', value: 'Green LED', footprint: 'LED0603-RD', footprintId: '7335dfa67b564d7988d09a073a20aa42' }) },
  blue: { anode: '2', part: chosen({ lcsc: 'C2288', mpn: 'KT-0603B', maker: 'KENTO', value: 'Blue LED', footprint: 'LED0603-RD', footprintId: '7335dfa67b564d7988d09a073a20aa42' }) },
  white: { anode: '1', part: chosen({ lcsc: 'C2290', mpn: 'KT-0603W', maker: 'KENTO', value: 'White LED', footprint: 'LED0603-R-RD_WHITE', footprintId: 'af16510a196f45a3b2eecfb1ed8360c1' }) },
};
/** Goes across a motor. Pin 1 is the anode. */
export const POWER_DIODE = chosen({ lcsc: 'C7420365', mpn: 'SS34', maker: 'R+O', value: 'SS34', footprint: 'SMA_L4.3-W2.6-LS5.0-FD', footprintId: '6eb5386a2fe24731850de9808c7312aa' });
/** Four switches: pins 1 to 4 face pins 8 to 5. */
export const DIP_SWITCH = chosen({ lcsc: 'C40736', mpn: 'DSHP04TSGET', maker: 'YE', value: 'DIP switch x4', footprint: 'SW-SMD_8P-L6.7-W5.4-P1.27-LS8.4', footprintId: 'b0776b4650f543aa9cad9dca5f62a61d' });
export const TERMINAL = chosen({ lcsc: 'C8465', mpn: 'WJ500V-5.08-2P', maker: 'KANGNEX', value: 'Screw terminal', footprint: 'CONN-TH_2P-P5.00_WJ500V-5.08-2P', footprintId: '2127145c93364200a59baa001c0fca39' });
export const TRIMMERS: readonly (readonly [ohms: number, part: Part])[] = [
  [500, chosen({ lcsc: 'C69564', mpn: '3296W-1-501LF', maker: 'Bourns', value: '500Ω', footprint: 'RES-ADJ-TH_3296W', footprintId: '5e404972447a403ca43a83aeb15e254e' })],
  [1e3, chosen({ lcsc: 'C57089', mpn: '3296W-1-102LF', maker: 'Bourns', value: '1kΩ', footprint: 'RES-ADJ-TH_3296W', footprintId: '5e404972447a403ca43a83aeb15e254e' })],
  [10e3, TRIMMER],
  [50e3, chosen({ lcsc: 'C83686', mpn: '3296W-1-503LF', maker: 'Bourns', value: '50kΩ', footprint: 'RES-ADJ-TH_3296W', footprintId: '5e404972447a403ca43a83aeb15e254e' })],
  [100e3, chosen({ lcsc: 'C48084', mpn: '3296W-1-104LF', maker: 'Bourns', value: '100kΩ', footprint: 'RES-ADJ-TH_3296W', footprintId: '5e404972447a403ca43a83aeb15e254e' })],
];
/** Headers with 2 to 10 pins. */
export const HEADERS: Record<number, Part> = {
  2: HEADER_2, 3: HEADER_3,
  4: chosen({ lcsc: 'C2691448', mpn: 'PZ254V-11-04P', maker: 'XFCN', value: 'Header 1x4', footprint: 'HDR-TH_4P-P2.54-V-M', footprintId: '89f5280378144b629de4998ef974b6b8' }),
  5: chosen({ lcsc: 'C492404', mpn: 'PZ254V-11-05P', maker: 'XFCN', value: 'Header 1x5', footprint: 'HDR-TH_5P-P2.54-V-M', footprintId: '97560a62b45c46d5b6e85aaea1cd55a1' }),
  6: chosen({ lcsc: 'C492405', mpn: 'PZ254V-11-06P', maker: 'XFCN', value: 'Header 1x6', footprint: 'HDR-TH_6P-P2.54-V-M', footprintId: '933d9fe8bedd4aa8bbbeea7cea7bf85a' }),
  7: chosen({ lcsc: 'C492406', mpn: 'PZ254V-11-07P', maker: 'XFCN', value: 'Header 1x7', footprint: 'HDR-TH_7P-P2.54-V-M', footprintId: '14a6bbd93bf647e9a25dd7681f1ee662' }),
  8: chosen({ lcsc: 'C492407', mpn: 'PZ254V-11-08P', maker: 'XFCN', value: 'Header 1x8', footprint: 'HDR-TH_8P-P2.54-V-M', footprintId: '7142253ac24c42e1954a7f7d1d66b136' }),
  9: chosen({ lcsc: 'C492408', mpn: 'PZ254V-11-09P', maker: 'XFCN', value: 'Header 1x9', footprint: 'HDR-TH_9P-P2.54-V-M', footprintId: 'a7200d424e5b456882e8bfedd1450d35' }),
  10: chosen({ lcsc: 'C492409', mpn: 'PZ254V-11-10P', maker: 'XFCN', value: 'Header 1x10', footprint: 'HDR-TH_10P-P2.54-V-M', footprintId: '7b92dfd31bbd4aa88056af7464ad81f6' }),
};
/** Ceramic capacitors for general use. Those that set a time use `TIMING` where it has the value. */
export const CAPACITORS: readonly (readonly [farads: number, part: Part])[] = [
  [100e-12, chosen({ lcsc: 'C14858', mpn: 'CL10C101JB8NNNC', maker: 'Samsung', value: '100pF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [220e-12, chosen({ lcsc: 'C27675', mpn: 'CL10C221JB8NNNC', maker: 'Samsung', value: '220pF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [470e-12, chosen({ lcsc: 'C27694', mpn: 'CL10C471JB8NNNC', maker: 'Samsung', value: '470pF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [1e-9, chosen({ lcsc: 'C100040', mpn: 'CC0603KRX7R9BB102', maker: 'YAGEO', value: '1nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [2.2e-9, chosen({ lcsc: 'C16033', mpn: 'CL10B222KB8NNNC', maker: 'Samsung', value: '2.2nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [4.7e-9, chosen({ lcsc: 'C1621', mpn: 'CL10B472KB8NNNC', maker: 'Samsung', value: '4.7nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [10e-9, TIMING[10e-9]],
  [22e-9, chosen({ lcsc: 'C21122', mpn: 'CL10B223KB8NNNC', maker: 'Samsung', value: '22nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [47e-9, chosen({ lcsc: 'C1622', mpn: 'CL10B473KB8NNNC', maker: 'Samsung', value: '47nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [100e-9, DECOUPLING],
  [220e-9, chosen({ lcsc: 'C21120', mpn: 'CL10B224KA8NNNC', maker: 'Samsung', value: '220nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [470e-9, chosen({ lcsc: 'C106851', mpn: 'CC0603KRX7R7BB474', maker: 'YAGEO', value: '470nF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [1e-6, chosen({ lcsc: 'C5673', mpn: 'CL10A105KA8NNNC', maker: 'Samsung', value: '1uF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [2.2e-6, chosen({ lcsc: 'C23630', mpn: 'CL10A225KO8NNNC', maker: 'Samsung', value: '2.2uF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [4.7e-6, chosen({ lcsc: 'C19666', mpn: 'CL10A475KO8NNNC', maker: 'Samsung', value: '4.7uF', footprint: 'C0603', footprintId: 'f8151fdc728a41ebbc304e11d39e5437' })],
  [10e-6, BULK],
  [22e-6, chosen({ lcsc: 'C45783', mpn: 'CL21A226MAQNNNE', maker: 'Samsung', value: '22uF', footprint: 'C0805', footprintId: '2ee8eb13a0124a108e622ce40c0c25a8' })],
];
const apart = (a: number, b: number) => Math.abs(Math.log(a / b));
/** The entry of a table whose value is nearest by ratio. */
export const nearestIn = (table: readonly (readonly [number, Part])[], value: number) => table.reduce((a, b) => (apart(b[0], value) < apart(a[0], value) ? b : a));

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
/**
 * The output stage of an AD633: typical bandwidth and slew rate from the Analog Devices data sheet. The sheet gives a
 * swing of at least ±11 V on ±15 V. The ±10 V here on ±12 V is an estimate, and the examples stay within ±8.5 V.
 */
export const AD633: OpAmpModel = { gain: 1e5, bandwidth: 1e6, slew: 20e6, maxOut: 10, minOut: -10, offset: 0, outputOhms: 1 };
/** Typical total error at full scale, and typical output offset in volts. */
export const MULTIPLIER_ERROR = 0.01, MULTIPLIER_OFFSET = 5e-3;
/** Noise at 1 kHz from the data sheets, in volts per root hertz: at the input of the op amps, and at the output of the AD633. */
export const NOISE_DENSITY = { TL072: 37e-9, MCP6002: 28e-9, AD633: 0.8e-6 } as const;
/**
 * Change for each °C. The op amp's is typical, from its data sheet. The resistors' and the C0G capacitors' are the limits of
 * their class. The polyester capacitor's is usual for that film. The AD633's is an estimate from its error over temperature.
 */
export const DRIFT = { offset: 18e-6, resistor: 100e-6, c0g: 30e-6, polyester: 600e-6, multiplier: 400e-6 } as const;
/** The TL072 board runs from plus and minus this. */
export const SUPPLY = 12;
/** DG403 on-resistance: typical value from the Vishay data sheet (61562). */
export const SWITCH_OHMS = 30;
export const RESET_OHMS = 10e3;
/** The data sheet gives output swing for loads down to this. */
export const MINIMUM_LOAD = 2e3;
export const TRACK = 10e3, FEEDBACK = 10e3;
