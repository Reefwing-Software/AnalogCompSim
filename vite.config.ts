import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'web',
  base: './', // works from any folder, such as a GitHub Pages project site
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { fs: { allow: ['..'] } },
  // Tests simulate seconds of a circuit, which takes a busy machine longer than the usual limit of 5 s.
  test: { include: ['test/**/*.test.ts', '../mcp/test/**/*.test.ts'], environment: 'node', testTimeout: 30_000 },
});
