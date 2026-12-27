// Crossbars: a matrix of weights made of resistors, which multiplies a vector of voltages in one step.
//
// Every input drives a column. Where a column meets a row, a resistor turns its voltage into a current, and the row adds
// the currents. An op amp holds the row at half of the supply and turns the sum into a voltage. A resistor cannot have a
// negative weight, so each output has two rows: one for its positive weights and one for its negative weights. The first
// op amp inverts the positive row and feeds the result into the second row, so the second op amp gives the difference.
import type { Project } from './project';
import { type At, SUPPLY, circuit, drawing } from './neurons';
import { nearestOhms } from './parts';
import type { Part } from './schematic';

/** A column: the net that drives it and its weight in each row of outputs. */
type Column = { name: string; weights: number[] };
export type Crossbar = { feedback: number; outputs: string[]; columns: Column[] };

/** Voltages count from here, so that they can stand for negative numbers. */
export const ZERO = SUPPLY / 2;
/** What the crossbar should give for the voltage of each column. */
export const multiply = ({ outputs, columns }: Crossbar, volts: number[]) => outputs.map((_, k) => ZERO + columns.reduce((sum, c, j) => sum + c.weights[k] * (volts[j] - ZERO), 0));

/**
 * Turns towards light, turns away from walls, and drives ahead when it senses neither. The left wheel gets more when the
 * light is on the right or a wall is on the left. Walls count for more than light.
 */
export const STEERING: Crossbar = {
  feedback: 20e3, outputs: ['LEFT_WHEEL', 'RIGHT_WHEEL'],
  columns: [
    { name: 'LIGHT_LEFT', weights: [-0.15, 0.15] },
    { name: 'LIGHT_RIGHT', weights: [0.15, -0.15] },
    { name: 'WALL_LEFT', weights: [0.2, -0.2] },
    { name: 'WALL_RIGHT', weights: [-0.2, 0.2] },
    { name: 'AHEAD', weights: [0.2, 0.2] },
  ],
};

/** Letters on a grid of three by three, row by row. */
export const LETTERS: Record<string, string> = { T: '111010010', L: '100100111', X: '101010101' };
/** Every pixel that agrees with a letter adds a tenth of its voltage to that letter's output, and every other one takes it away. */
export const READER: Crossbar = {
  feedback: 10e3, outputs: Object.keys(LETTERS).map((l) => `IS_${l}`),
  columns: [...Array(9).keys()].map((j) => ({ name: `P${j + 1}`, weights: Object.values(LETTERS).map((bits) => (bits[j] === '1' ? 0.1 : -0.1)) })),
};

const COLUMN = 80, ROW = 96, OUTPUT = 208;

/** Draws a crossbar whose first column is at a point. Every column starts at a label, and every output ends at one. */
function matrix({ wire, label, resistor, opamp }: ReturnType<typeof drawing>, { feedback, outputs, columns }: Crossbar, [x, y]: At) {
  const right = x + columns.length * COLUMN, top = y - 88;
  const row = (k: number, negative: boolean) => y + k * OUTPUT + (negative ? ROW : 0);
  columns.forEach(({ name, weights }, j) => {
    const at = x + j * COLUMN, taps = weights.flatMap((w, k) => (w ? [row(k, w < 0) - 64] : []));
    label(name, [at, top], 0);
    wire(...[top, ...taps].map((v): At => [at, v]));
    weights.forEach((w, k) => {
      if (!w) return;
      const to = row(k, w < 0);
      wire([at, to - 64], [at + 32, to - 64]);
      resistor(nearestOhms(feedback / Math.abs(w)), [at + 32, to - 64], [at + 32, to]);
    });
  });
  outputs.forEach((name, k) => {
    const joins = (negative: boolean) => columns.flatMap(({ weights }, j) => (weights[k] && weights[k] < 0 === negative ? [x + j * COLUMN + 32] : []));
    /** An op amp whose inverting input is at a point, with its feedback. Returns its output. */
    const stage = ([a, b]: At): At => {
      opamp([a + 32, b + 16]);
      label('HALF', [a + 32, b + 32], -1);
      wire([a, b], [a + 32, b]);
      wire([a, b], [a, b - 48], [a + 48, b - 48]);
      resistor(feedback, [a + 48, b - 48], [a + 112, b - 48]);
      wire([a + 112, b - 48], [a + 144, b - 48], [a + 144, b + 16]);
      wire([a + 128, b + 16], [a + 144, b + 16]);
      return [a + 144, b + 16];
    };
    const plus = row(k, false), minus = row(k, true), second = right + 208;
    wire(...joins(false).map((v): At => [v, plus]), [right, plus]);
    const [a, b] = stage([right, plus]);
    // The first result joins the second row through a resistor as large as the feedback.
    wire([a, b], [a + 32, b]);
    resistor(feedback, [a + 32, b], [a + 32, minus]);
    wire(...joins(true).map((v): At => [v, minus]), [a + 32, minus], [second, minus]);
    label(name, stage([second, minus]), 1);
  });
  return { right, bottom: row(outputs.length - 1, true) };
}

function steering(): Part[] {
  const draw = drawing(), { parts, title, stimulus, half, label, wire, supply } = draw;
  title('Steering: walls count more than light', [-480, -168]);
  const levels = [0.2, 0.8, 0, 0];
  STEERING.columns.slice(0, 4).forEach(({ name }, i) => {
    const words = name.toLowerCase().replace('_', ' '), at: At = [i % 2 ? -240 : -448, i < 2 ? 0 : 224];
    const wiper = stimulus(words[0].toUpperCase() + words.slice(1), levels[i], at);
    wire(wiper, [wiper[0] + 16, wiper[1]]);
    label(name, [wiper[0] + 16, wiper[1]], 1);
  });
  supply([-432, 352], [-32, 0]);
  label('AHEAD', [-432, 352], 1);
  matrix(draw, STEERING, [0, 0]);
  half([-208, 352]);
  return parts;
}

function reader(): Part[] {
  const draw = drawing(), { parts, title, label, half, id } = draw;
  title('Letter reader: click the pixels', [-432, -168]);
  // The pixels start as a T.
  [...LETTERS.T].forEach((bit, j) => {
    const at: At = [-368 + (j % 3) * 112, -16 + Math.floor(j / 3) * 80];
    parts.push({ id: id('IN'), type: 'input', on: bit === '1', high: SUPPLY, low: 0, from: at, to: [at[0] - 32, at[1]] });
    label(`P${j + 1}`, at, 1);
  });
  matrix(draw, READER, [0, 0]);
  half([-288, 304]);
  return parts;
}

export const CROSSBARS: Record<string, Project> = {
  'Steering crossbar': circuit('Steering crossbar', steering(), STEERING.outputs),
  'Letter reader': circuit('Letter reader', reader(), READER.outputs),
};
