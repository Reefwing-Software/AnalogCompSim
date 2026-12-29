// What an oscilloscope measures: how far a signal swings and how often it repeats.
/** `rises` counts how often the signal rises through the level that periods are timed at. */
export type Measured = { swing: number; mean: number; hertz: number | null; rises: number };

/** Periods are timed at the middle of the swing. A signal that dies away needs `level`, the value it ends at, because the middle of its swing is not where it swings around. */
export function measure(times: ArrayLike<number>, values: ArrayLike<number>, level?: number): Measured | null {
  let low = Infinity, high = -Infinity, sum = 0, n = 0;
  for (let i = 0; i < values.length; ++i) { const v = values[i]; if (Number.isNaN(v)) continue; low = Math.min(low, v); high = Math.max(high, v); sum += v; ++n; }
  if (!n) return null;
  const swing = high - low, mean = sum / n, middle = level ?? (low + high) / 2, margin = swing * 0.05, rises: number[] = [];
  // A rise counts once the signal has been clearly below the middle, so that noise is not counted.
  let below = false;
  for (let i = 1; i < values.length && swing > 1e-4; ++i) {
    if (values[i] < middle - margin) below = true;
    else if (below && values[i] >= middle) {
      const a = values[i - 1], b = values[i];
      rises.push(a < middle ? times[i - 1] + ((times[i] - times[i - 1]) * (middle - a)) / (b - a) : times[i]);
      below = false;
    }
  }
  const periods = rises.slice(1).map((t, i) => t - rises[i]), usual = periods.reduce((a, b) => a + b, 0) / periods.length;
  // Signals that do not repeat evenly, such as chaotic ones, have no single frequency.
  const steady = periods.length > 1 && periods.every((p) => Math.abs(p - usual) < 0.1 * usual);
  return { swing, mean, hertz: steady ? 1 / usual : null, rises: rises.length };
}
