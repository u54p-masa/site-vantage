---
id: 20261108-site-vantage-model3d-lit-output-encoding
type: bugfix
title: SiteVantage — 3D 表示に置いた 3D モデル(GLB)がプレビューでは橙なのに配置すると黒く見える(光を受ける材質の出力の色空間)
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/model3d-layer.ts、site-vantage/src/renderer/view/mesh/mesh-layer.ts、site-vantage/src/renderer/view/mesh-tiled/tiled-layer.ts、site-vantage/src/renderer/view/bim/bim-object-layer.ts、docs/features/site-vantage/functional-design/model3d-3.md、docs/features/site-vantage/detailed-design/model3d-2.md、docs/features/site-vantage/test-unit/model3d-loader.yml
status: done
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

### 4.1. 原因(デバッグ者の確かめ。2026-11-08)

- §2 のとおり。3D 表示のレンダラ(`view-engine.ts`)の出力が線形のままで、光を受ける材質の線形の結果が sRGB へ符号化されずに画面へ出ていた。プレビュー(`preview-engine.ts`)は three の既定の出力(sRGB)で、`linearToOutputTexel` が `sRGBTransferOETF` になるため橙に見える。
- 実物で確かめた: 橙 (1, 0.4, 0.05)・metallicFactor 0 の辺 2 m の箱を 3D 表示へ置くと、修正前のビルドでは光の当たる面が (42, 17, 3)(ユーザーの見た黒っぽい茶)、修正後は (113, 73, 27)。修正後の面の値を線形へ戻すと 1 : 0.4 : 0.05 の比になり、符号化が 1 回だけ掛かっている。
- 補足: glTF の metallicFactor の既定は 1 で、金属の面は環境光を拡散で受けないため、平行光の当たらない面は three の既定の出力でも (0, 0, 0) になる(プレビュー・IVION でも同じ)。E2E の見本の箱は metallicFactor 0 にした。

### 4.2. 対処

- `site-vantage/src/renderer/view/model3d/model3d-layer.ts`: 純関数 `encodeLitOutputShader(fragmentShader, { decodeVertexColors })`(`#include <colorspace_fragment>` の直後に `gl_FragColor = sRGBTransferOETF( gl_FragColor );`、`decodeVertexColors` 真なら `#include <color_fragment>` を頂点色を `sRGBTransferEOTF` で線形へ戻す形に置き換え、印のコメントで冪等)、材質へ当てる `applyLitOutputEncoding`(光を受ける材質だけ。`onBeforeCompile` と `customProgramCacheKey` を足し、もとの `onBeforeCompile` を先に呼ぶ。2 回目は何もしない)、木を辿る `applyLitOutputEncodingTo` を足し、`Model3dLayer.add`(中身)と `setAxes`(座標軸)で当てる。
- `mesh/mesh-layer.ts`・`mesh-tiled/tiled-layer.ts`・`bim/bim-object-layer.ts`: `MeshLambertMaterial` を作るときに `decodeVertexColors: true` で当てる。
- 当てない: `preview-engine.ts`・`mesh-compare-view.ts`・`mesh-render.ts`、ローダ、`applyResolvedLoadCorrections`、ギズモ。
- §3 からの変え: 3D モデルの中身では頂点色を線形へ戻さない(glTF の頂点色 COLOR_0 は仕様で線形で、プレビューも戻さないため。戻すとプレビューと 3D 表示がまた食い違う)。頂点色を戻すのは、データの sRGB の値を頂点色に持つメッシュ・タイル・部材の層だけにした。
- 設計: 機能設計 `functional-design/model3d-3.md` §13.18.2、詳細設計 `detailed-design/model3d-2.md` §14.6.1(関数・当てる場所の表・当てない場所)、`base-s05.md` の色の管理の行、`mesh-main.md` §17.5.4、`mesh-tiled-2.md`、`bim-residual.md` §20.5.3。
- 試験仕様: 単体 `test-unit/model3d-loader.yml` に UT-1447・UT-1448・UT-1449・UT-W862(テストは `site-vantage/test/renderer/view/model3d/lit-output-encoding.test.ts`)。機能 `test-functional/model3d-clone.yml` に FT-3505(`site-vantage/e2e/model3d.spec.ts`)。

### 4.3. 確認の結果

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.test.json`: エラー 0。
- `npx vitest run test/renderer`: 261 ファイル・2,894 件すべて合格(新しい 16 件を含む)。
- `node scripts/build.ts --production` と `--production --test-hooks`: 成功。
- `xvfb-run -a npx playwright test e2e/model3d.spec.ts`: 11 件合格(FT-3505 を含む。光の当たる面の 90 パーセンタイル (113, 73, 27))。陰性の対照として `add` の当てる呼び出しだけを外したビルドで FT-3505 を流し、(42, 17, 3) で不合格になることを確かめてから戻した。
- 検査: `check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_code_refs`(`--feature site-vantage`)はエラー 0。`check_spec_source_paths` のエラー 6 件は worktree に `ng-apps/node_modules` が無いことによる mmview2 の spec のもので、この変更と関係しない。`lint_docs.py docs/features/site-vantage` は error 13(着手前と同じ文書の大きさの超過だけ)。

- `test-functional-results.yml` は調整役が書いた(2026-11-08。FT-3505 を pass で記録。`meta.last_run` は別セッションの進行中のタスクが書き換えるため触っていない)。デバッグ者のコミット 597fd7f26 を取り込み、タスクを done へ。

## 5. 残した課題

- メッシュ・タイル化メッシュ・部材の E2E(画の比較のある `ft-mesh.spec.ts` などの GPU・推論の要るケース)は流していない。面が明るくなるので、色や明るさのしきい値を持つケースがあれば見直しが要る。
- 材質の色(16 進の `color`、IFC の色、部材の灰色 `#9e9e9e`、PLY の基色)は `ColorManagement` を切っているため sRGB の値のまま線形として扱われ、符号化の後は IVION(色の管理あり)よりやや明るく出る。プレビューとは同じ見え方。合わせるなら材質の色も線形へ戻す別の変更になる。
- ギズモの材質(`gizmo.ts` の `MeshStandardMaterial`)には当てていないので、座標軸(当てた)とギズモで同じ赤・緑・青の明るさがわずかに違う。
- メッシュの比較 `mesh-compare-view.ts` とメッシュの描き出し `mesh-render.ts` は頂点色を線形へ戻していない(three の既定の出力で、頂点色は sRGB の値のまま)ので、3D 表示のメッシュとは明るさが違う。
- **2026-11-08 追記**: IVION 12.1.6 の配信物を読んだところ、IVION も色の管理を切って線形のまま表示しており、この符号化は IVION に無かった。`20261108-site-vantage-scene-light-brightness` で符号化を外し、明るさは IVION の平行光 3 本 + mmview2 の 1 組で合わせた(FT-3505 は残した)。
