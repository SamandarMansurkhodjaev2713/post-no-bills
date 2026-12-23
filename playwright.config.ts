import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PORT ?? 5210);

// Без этих ключей headless Chromium рисует WebGL процессором, и стена уходит в картинки.
const gpu =
  process.platform === 'darwin'
    ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
    : [];

export default defineConfig({
  testDir: 'tests',
  // Каждая стена занимает видеопамять, поэтому открываем их по одной.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${port}/`, trace: 'on-first-retry' },
  webServer: {
    command: `npx vite preview --port ${port} --strictPort`,
    url: `http://localhost:${port}/`,
    // Vite не поднимает второй просмотр того же проекта, поэтому дома берём уже открытый.
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: 'chromium', launchOptions: { args: gpu } },
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'phone', use: { ...devices['iPhone 13'] } },
  ],
});
