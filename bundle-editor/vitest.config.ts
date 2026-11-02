import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// 全パッケージの試験を 1 つの設定で走らせる(詳細設計 §1.3)。
// @bundle-editor/core はソースへ alias し、試験の前にビルドを要らなくする。
export default defineConfig({
  resolve: {
    // 幾何の入口を先に置き、完全一致で引く(@bundle-editor/core は前方一致で部分パスまで掴むため。詳細設計 §1.9)。
    alias: [
      { find: /^@bundle-editor\/core\/geometry$/, replacement: fileURLToPath(new URL('./packages/core/src/geometry.ts', import.meta.url)) },
      { find: /^@bundle-editor\/core$/, replacement: fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)) },
    ],
  },
  // レンダラのサービスの @Injectable を読めるよう、decorator を変換する(既定の oxc の変換は decorator を残す)。
  oxc: { decorator: { legacy: true } },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      // アプリのビルドの scripts も数える。除外は test-unit.yml の meta.coverage_target どおり:
      // worker スレッドの入口(core の workers と CLI の mask-service)、アプリの部品(renderer/app/)・描画のクラス・配線(main.ts・reader-entry.ts・renderer の起動と設定・配布物の組み立ての入口 package-win.ts)。
      // view-controller.ts は PanoView(段の差し替え・フェード)と点群表示の配線を束ねる描画の側、pano-node.ts は PanoView の地点ごとのメッシュ。
      // cloud-material.ts(シェーダの文字列と材質を組む)と crop-layer.ts(クロップの箱を three で描く)も描画として除く。点群表示のカメラ(cloud-navigator.ts)は数える。
      include: ['packages/*/src/**/*.ts', 'packages/app/scripts/**/*.ts'],
      exclude: [
        'packages/core/src/workers/worker-entry.ts',
        'packages/cli/src/mask-service/worker-entry.ts',
        'packages/app/src/main/main.ts',
        'packages/app/scripts/package-win.ts',
        'packages/app/src/reader/reader-entry.ts',
        'packages/app/src/reader/overlap-worker.ts',
        'packages/app/src/reader/top-view-worker.ts',
        'packages/app/src/renderer/main.ts',
        'packages/app/src/renderer/app.config.ts',
        'packages/app/src/renderer/app/**',
        'packages/app/src/renderer/view/{view-engine,view-controller,pano-node,cloud-view,cloud-material,crop-layer,marker-layer,number-label-layer,edit-layer,edit-icons,overlay-layer,equirect-view,highlight.worker}.ts',
        'packages/app/src/renderer/map/map-renderer.ts',
      ],
      reportsDirectory: 'coverage',
    },
  },
});
