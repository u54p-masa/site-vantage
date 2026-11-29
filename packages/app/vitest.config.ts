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
        // 画面の部品(app/)。タイル化メッシュの地図の座標の純関数 tile-map-geom.ts だけは数える(詳細設計 §19.11)。
        'src/renderer/app/*.ts',
        'src/renderer/app/!(mesh-tiled)/**',
        'src/renderer/app/mesh-tiled/!(tile-map-geom).ts',
        'src/renderer/view/{view-engine,cloud-view,cloud-material,crop-layer,node-decoder.worker,volume-layer,measure-overlay,poi-layer,poi-icon-image}.ts',
        'src/renderer/volume/volume.worker.ts',
        // worker の入口と WebGL の描画(詳細設計 §14.11.3)。memory-storage.ts・faulty-storage.ts は共通の試験の対象なので除外しない。
        'src/renderer/view/model3d/occt.worker.ts',
        'src/renderer/view/model3d/preview-engine.ts',
        // AI のラベル付けの worker の入口と、パノラマの印の three のオブジェクト(詳細設計 §15.14)。中身は pano-protocol.ts・label-core.ts・pano-pick.ts で数える。
        'src/main/ai/pano-worker.ts',
        'src/renderer/ai/label.worker.ts',
        'src/renderer/view/pano-markers.ts',
        // パノラマの表示の床の円盤の three のオブジェクト(詳細設計 §21.6・§21.4.12)。式は height-band.ts で数える。
        'src/renderer/view/pano-discs.ts',
        // メッシュ化の worker の入口・three と WebGL の層・画面の部品(詳細設計 §17.11)。中身は mesh-protocol.ts・mesh-marks.ts などで数える。
        'src/renderer/mesh/mesh.worker.ts',
        'src/renderer/view/mesh/**',
        'src/renderer/app/mesh/**',
        // 部材の当てはめの worker の入口・three の層と配線・画面の部品(詳細設計 §18.11・§20.11。オブジェクトの層・分ける平面の配線を含む)。中身は bim-protocol.ts・bim-shapes.ts・bim-object-mesh.ts などで数える。
        'src/renderer/bim/bim.worker.ts',
        'src/renderer/view/bim/**',
        'src/renderer/app/bim/**',
        // タイル化メッシュの worker の入口と three の層(詳細設計 §19.11)。
        'src/renderer/view/mesh-tiled/tile-glb.worker.ts',
        'src/renderer/view/mesh-tiled/tiled-layer.ts',
        // プレートの読み取りの worker の入口と、記録の印の three のオブジェクト(詳細設計 §16.16)。中身は plate-db-core.ts・plate-core.ts・plate-pick.ts・plate-fly.ts で数える。
        'src/main/plates/plate-db-worker.ts',
        'src/renderer/plates/plate.worker.ts',
        'src/renderer/view/plate-markers.ts',
        // 簡易物理の worker の入口と、接触点・上掛けの three のオブジェクト(詳細設計 §65.1)。中身は physics-protocol.ts・model3d-layer.ts で数える。
        'src/renderer/physics/physics.worker.ts',
        'src/renderer/view/model3d/physics-marks.ts',
        // bundle の読み取りプロセスの入口(詳細設計 §72.3)。中身は bundle-reader.ts で数える。
        'src/main/bundle/reader/reader-entry.ts',
      ],
      reportsDirectory: 'coverage',
    },
  },
});
