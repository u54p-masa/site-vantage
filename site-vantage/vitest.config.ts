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
        // worker の入口と WebGL の描画(詳細設計 §14.11.3)。memory-storage.ts・faulty-storage.ts は共通の試験の対象なので除外しない。
        'src/renderer/view/model3d/occt.worker.ts',
        'src/renderer/view/model3d/preview-engine.ts',
        // AI のラベル付けの worker の入口と、パノラマの印の three のオブジェクト(詳細設計 §15.14)。中身は pano-protocol.ts・label-core.ts・pano-pick.ts で数える。
        'src/main/ai/pano-worker.ts',
        'src/renderer/ai/label.worker.ts',
        'src/renderer/view/pano-markers.ts',
        // メッシュ化の worker の入口・three と WebGL の層・画面の部品(詳細設計 §17.11)。中身は mesh-protocol.ts・mesh-marks.ts などで数える。
        'src/renderer/mesh/mesh.worker.ts',
        'src/renderer/view/mesh/**',
        'src/renderer/app/mesh/**',
      ],
      reportsDirectory: 'coverage',
    },
  },
});
