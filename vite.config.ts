import { defineConfig } from 'vitest/config';

export default defineConfig({
  // GitHub Pages のサブフォルダでも動くように相対パスにする
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
