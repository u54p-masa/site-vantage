---
id: 20261108-site-vantage-model3d-lit-output-encoding
type: bugfix
title: SiteVantage — 3D 表示に置いた 3D モデル(GLB)がプレビューでは橙なのに配置すると黒く見える(光を受ける材質の出力の色空間)
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/model3d-layer.ts、site-vantage/src/renderer/view/mesh/mesh-layer.ts、site-vantage/src/renderer/view/mesh-tiled/tiled-layer.ts、site-vantage/src/renderer/view/bim/bim-object-layer.ts、docs/features/site-vantage/functional-design/model3d-3.md、docs/features/site-vantage/detailed-design/model3d-2.md、docs/features/site-vantage/test-unit/model3d-loader.yml
status: doing
created: 2026-11-08
issue: "2026-11-08 ユーザー報告。橙の箱の GLB(box_sample_1.glb)が、属性編集のプレビューでは橙に見えるのに、3D 表示へ配置すると黒く見える。ユーザー指示「光源の置き方は IVION + mmview2 を参考にして。それでうまくいってるので」"
interactive: false
flow: design-first
---

# SiteVantage — 配置した 3D モデルが黒く見える

## 1. 症状

- 橙の箱の GLB を 3D 表示へ配置すると、面がほぼ黒(わずかに茶)に見える。選択の枠(青)は見える。属性編集のダイアログのプレビューでは同じモデルが橙(やや暗い茶橙)に見える。

## 2. 原因(調整役の調べ。2026-11-08)

- 光源の置き方は mmview2 と同じである(`model3d-layer.ts` の `createSceneLights` は mmview2 `cad/cad-scene-lights.ts` と同じ値で、`ensureSceneLights(engine.scene)` が 3D 表示のシーン直下に 1 組置く。機能設計 §13.18.2・詳細設計 §14.6.1)。光源が無いのではない。
- 違いは出力の色空間である。3D 表示のレンダラ(`view-engine.ts`)は `ColorManagement.enabled = false` と `renderer.outputColorSpace = LinearSRGBColorSpace` で、点群・パノラマ・印の自前のシェーダがデータの sRGB の値をそのまま画面へ書く作り(詳細設計 base-s05 §5、pano-map §…「色は変換しない」)。光を受ける材質(GLB の `MeshStandardMaterial`、メッシュ・タイル・部材の `MeshLambertMaterial`)は光の計算の結果を線形で出し、mmview2 の光源の値では元の色の 0.17〜0.35 倍になる。これを sRGB へ符号化せずに表示するので、橙 (1, 0.4, 0.05) が線形 (0.17, 0.07, 0.01) → 画面の #2b1203(ほぼ黒)になる。
- プレビューのレンダラ(`preview-engine.ts`)は three の既定(出力 sRGB)のままで、同じ光源・同じ材質で線形の結果を sRGB へ符号化して出すため橙に見える。IVION のレンダラも three の既定なので、mmview2 では同じ光源の値で正しく見える。
- 同じ原因で、メッシュ化・タイル化メッシュ・部材の当てはめの面(頂点色の Lambert)も 3D 表示では暗い。

## 3. 対処の方針

- 3D 表示の描画の設計(自前のシェーダは sRGB の値をそのまま通す。`ColorManagement` は切ったまま、出力は線形のまま)は変えない。点群・パノラマ・印・枠・ギズモの見え方を変えないため。
- 光を受ける材質だけを例外として、出力で sRGB へ符号化する。three の既定の流れ(IVION + mmview2)と同じ結果になる。
  - `model3d-layer.ts` に純関数 `encodeLitOutput(material)`(名前は実装者が決めてよい)を置く。`onBeforeCompile` で断片シェーダの `#include <colorspace_fragment>` の直後に `gl_FragColor = sRGBTransferOETF( gl_FragColor );` を足し(`sRGBTransferOETF` は three の `colorspace_pars_fragment` にある)、頂点色を使う材質では `#include <color_fragment>` を sRGB → 線形の復号(`sRGBTransferEOTF`)を通す形に置き換える(頂点色はデータの sRGB の値で、three の既定の流れでは読み込み側が線形へ直すものだから)。`customProgramCacheKey` を返してプログラムのキャッシュを分ける。同じ材質へ 2 回当てても 1 回と同じにする。
  - 当てる場所: `Model3dLayer` がモデルと補助の表示(座標軸など)を足す・読み直すとき(`add` / 読み直し。`content` と helpers を traverse して `MeshStandardMaterial` / `MeshLambertMaterial` / `MeshPhongMaterial` / `MeshPhysicalMaterial` など光を受ける材質に当てる)、`mesh-layer.ts`・`tiled-layer.ts`・`bim-object-layer.ts` の Lambert の材質を作るとき。
  - 当てない場所: `preview-engine.ts`・`mesh-compare-view.ts`・`mesh-render.ts`(自前のレンダラで three の既定の出力。ローダの結果へ当てると二重になるので、ローダや `applyResolvedLoadCorrections` には入れない)。
- 設計: 機能設計 `model3d-3.md` §13.18.2 に「光を受ける材質は出力で sRGB へ符号化し、三 の既定(IVION)と同じ見え方にする」を 1〜2 文、詳細設計 `model3d-2.md` §14.6.1 に関数と当てる場所・当てない場所を書く。メッシュ・タイル・部材の詳細設計の材質の記述(`mesh-*.md`・`mesh-tiled-*.md`・`bim-*.md` の該当)にも 1 文ずつ足す。
- 単体試験: `test-unit/model3d-loader.yml`(か model3d の単体試験の適切なパーツ)に、当てた材質のシェーダに符号化の行が入ること・頂点色の復号・冪等・`customProgramCacheKey`・プレビューの経路には当たらないことのケースを足す。機能試験は既存の model3d / mesh / bim の spec を流し直す(画の比較があるケース)。

## 4. 記録

(デバッグ者の報告・実行した試験をここに書く)

## 5. 残した課題

(あれば)
