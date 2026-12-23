import { defineConfig, devices } from '@playwright/test';
import { FAKE_CAMERA } from './tests/e2e/fake-camera';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  // 同時に動かしすぎると読み取りが遅くなり、時間切れになる
  workers: 3,
  expect: { timeout: 10_000 },
  timeout: 40_000,
  globalSetup: './tests/e2e/fake-camera.ts',
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:4173/barcode-scanner/', locale: 'ja-JP' },
  webServer: process.env.BASE_URL ? undefined : {
    command: 'npx vite preview --port 4173 --strictPort --base /barcode-scanner/',
    url: 'http://localhost:4173/barcode-scanner/',
  },
  projects: [
    {
      name: 'android',
      use: {
        ...devices['Pixel 7'],
        permissions: ['camera'],
        launchOptions: {
          args: [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            `--use-file-for-fake-video-capture=${FAKE_CAMERA}`,
          ],
        },
      },
    },
    // 偽カメラは Chromium でしか使えないため、WebKit ではカメラ以外を確かめる
    { name: 'iphone', use: { ...devices['iPhone 15'] }, grepInvert: /@camera/ },
  ],
});
