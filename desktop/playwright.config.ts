import { defineConfig } from '@playwright/test';

// Each test starts the desktop app, and only one window should have the focus.
export default defineConfig({ testDir: 'test', outputDir: '../test-results/desktop', forbidOnly: !!process.env.CI, workers: 1, use: { trace: 'retain-on-failure' } });
