// Records the README demo: one UI test, headed, with video.
//
// npm run stack:up
// npx playwright test -c docs/readme/demo.config.ts --headed
//
// Then convert test-results-demo/**/video.webm to docs/readme/demo.gif with ffmpeg.
import { defineConfig, devices } from '@playwright/test';
import base from '../../playwright.config';

export default defineConfig({
  ...base,
  globalSetup: undefined,
  workers: 1,
  outputDir: '../../test-results-demo',
  grep: /customer signs in through the form and lands on the home page/,
  reporter: [['list']],
  use: {
    ...base.use,
    video: { mode: 'on', size: { width: 1280, height: 720 } },
    // Slowed down so each step is visible in the recording; the test itself is unchanged.
    launchOptions: { slowMo: 300 },
  },
  projects: [{ name: 'ui', testDir: '../../tests/ui', use: { ...devices['Desktop Chrome'] } }],
});
