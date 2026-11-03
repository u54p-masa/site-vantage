import { defineConfig } from 'vitest/config';

// site-vantage の単体試験(詳細設計 §1.1)。
export default defineConfig({
  // レンダラのサービスの @Injectable を読めるよう、decorator を変換する(既定の oxc の変換は decorator を残す)。
  oxc: { decorator: { legacy: true } },
  test: {
    include: ['test/**/*.test.ts'],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'scripts/**/*.ts'],
      // 入口と描画のクラスは数えない(詳細設計 §1.1)。
      exclude: [
        'src/main/main.ts',
        'scripts/package-win.ts',
        'src/renderer/main.ts',
        'src/renderer/app.config.ts',
        'src/renderer/app/**',
        'src/renderer/view/{view-engine,cloud-view,cloud-material,crop-layer,node-decoder.worker,volume-layer,measure-overlay,poi-layer,poi-icon-image}.ts',
        'src/renderer/volume/volume.worker.ts',
      ],
      reportsDirectory: 'coverage',
    },
  },
});
