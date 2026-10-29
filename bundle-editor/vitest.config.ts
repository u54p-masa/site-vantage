import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// 全パッケージの試験を 1 つの設定で走らせる(詳細設計 §1.3)。
// @bundle-editor/core はソースへ alias し、試験の前にビルドを要らなくする。
export default defineConfig({
  resolve: {
    alias: {
      '@bundle-editor/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      reportsDirectory: 'coverage',
    },
  },
});
