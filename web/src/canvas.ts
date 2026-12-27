import { type RefObject, useEffect, useRef } from 'react';
import type { Pen } from './draw';

/** Calls `paint` on every animation frame with the canvas cleared and scaled to CSS pixels. */
export function usePaint(canvas: RefObject<HTMLCanvasElement | null>, paint: (g: Pen, width: number, height: number) => void) {
  const latest = useRef(paint);
  latest.current = paint;
  useEffect(() => {
    let id = requestAnimationFrame(function draw() {
      id = requestAnimationFrame(draw);
      const c = canvas.current;
      if (!c) return;
      const { width, height } = c.getBoundingClientRect(), ratio = Math.min(devicePixelRatio || 1, 2);
      const w = Math.round(width * ratio), h = Math.round(height * ratio);
      if (!w || !h) return;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const g = c.getContext('2d')!;
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, width, height);
      latest.current(g, width, height);
    });
    return () => cancelAnimationFrame(id);
  }, [canvas]);
}
