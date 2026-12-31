// Bundles the MCP server and the engine into one file, build/mcp/server.mjs, which needs only Node.js.
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  ssr: { noExternal: true },
  build: {
    ssr: 'src/main.ts', outDir: '../build/mcp', emptyOutDir: true, target: 'node22', copyPublicDir: false,
    rollupOptions: { output: { entryFileNames: 'server.mjs', codeSplitting: false } },
  },
});
