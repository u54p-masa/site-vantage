---
id: 20261108-site-vantage-scene-light-brightness
type: feature-modify
title: SiteVantage — 3D 表示とプレビューの光源と出力を IVION 12.1.6 + mmview2 と同じにする(配置した 3D モデルがまだ暗い)
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/model3d-layer.ts、site-vantage/src/renderer/view/model3d/preview-engine.ts、site-vantage/src/renderer/view/mesh/mesh-layer.ts、site-vantage/src/renderer/view/mesh-tiled/tiled-layer.ts、site-vantage/src/renderer/view/bim/bim-object-layer.ts、docs/features/site-vantage/functional-design/model3d-3.md、docs/features/site-vantage/detailed-design/model3d-2.md、docs/features/site-vantage/test-unit/model3d-loader.yml
status: doing
created: 2026-11-08
issue: "2026-11-08 ユーザー報告「色は少しマシになりましたが、まだ暗い」(出力の符号化 20261108-site-vantage-model3d-lit-output-encoding の後)。橙 (1, 0.4, 0.05) の箱の光の当たる面が (113, 73, 27) で、橙に見えない。ユーザー指示「mmview2 だけでなく IVION のレンダラーや光源等も調べて同じ表示を目指して」"
interactive: false
flow: design-first
---

# SiteVantage — 光源と出力を IVION + mmview2 と同じにする

## 1. 要望

- 配置した 3D モデルが、出力の符号化(`20261108-site-vantage-model3d-lit-output-encoding`)の後もまだ暗い。mmview2 だけでなく IVION のレンダラと光源を調べ、IVION + mmview2 と同じ表示を目指す(2026-11-08 ユーザー指示)。

## 2. 調べ(調整役。2026-11-08。IVION 12.1.6 の配信物 `https://frontend.iv-cdn.navvis.com/12.1.6/1/main.js` と chunk 46 本を取って読んだ)

- three の版は **r186**(SiteVantage・mmview2 と同じ)。
- 色の管理: `main.js` の起動で **`ColorManagement.enabled = false`**。
- レンダラ(`createRenderer`): `new WebGLRenderer({ preserveDrawingBuffer: true, alpha: true, antialias: true })`、**`outputColorSpace = LinearSRGBColorSpace`**、`autoClear = false`、`sortObjects = true`、トーンマッピングは既定(`NoToneMapping`)、露出 1。画面の外の描画先(MSAA 4)へ描き、`BlitPass` で画面へ写す。写す段のシェーダは `outColor = texture(uColor, vUv)`(EDL ありは陰を掛けるだけ)で、**ガンマ補正・sRGB の符号化は無い**。つまり IVION は線形の値をそのまま画面へ出す(SiteVantage の 3D 表示と同じ構成。先に足した sRGB の符号化は IVION には無い)。
- 光源(レンダラの管理クラスの constructor): **平行光 3 本、色 0x555555、強さ 5.5**、位置(= 向き。target は原点)を `(1, 0, 0.5)`・`(-0.7, 0.7, 0.5)`・`(-0.7, -0.7, -0.5)` の正規化で置き、`scene`・`underlayScene`・`overlayScene` の 3 つへそれぞれ clone して置く。環境光は **IFC の層(`IFC_LAYER_IDENTIFIER`)にだけ 0xAAAAAA × 0.5**(`prepareIfcSpecificLight`)。
- 環境マップ: IVION 自身の 3D モデル(LOD の instance)の `MeshStandardMaterial` には PMREM(キューブマップから)の envMap を当てる(`recurseSetEnvMap`)。mmview2 が置く CAD にはこれは当たらない(mmview2 は envMap を設定しない)。
- mmview2: 自分の光源(環境光 0x404040 × 0.5、平行光 白 × 0.7、位置 (100, 100, 100))を IVION のメインビューとマップのシーンへ 1 組足す。読み込んだ材質はそのまま(glTF は `MeshStandardMaterial`、OCCT・IFC は `MeshLambertMaterial`、PLY は `MeshPhongMaterial`)。
- よって mmview2 の CAD の見え方 = **IVION の 3 本の平行光 + mmview2 の 1 組、線形のまま表示**。3 本の平行光は白 0.55 相当 × 3 方向で、上面 (0, 0, 1) が元の色の約 0.53 倍(+ mmview2 の組で 0.69 倍)、側面が 0.37〜0.78 倍と、どの面も形が読める明るさになる。SiteVantage が暗かったのは、mmview2 の 1 組(上面で 0.17 倍)しか無かったため。

## 3. 方針(IVION + mmview2 と同じにする)

- 出力: 3D 表示は今の構成(`ColorManagement` 無効・出力 `LinearSRGBColorSpace`・トーンマッピング無し)が IVION と同じなので保つ。**先に足した「光を受ける材質の出力の sRGB 符号化」(`encodeLitOutputShader` / `applyLitOutputEncoding` / `applyLitOutputEncodingTo` と、mesh・tiled・bim の層での適用、頂点色の復号)は外す**(IVION に無く、同じ表示にならない)。単体試験 UT-1447〜UT-1449・UT-W862 とテスト `lit-output-encoding.test.ts` は消し、設計書の記述(機能設計 §13.18.2、詳細設計 §14.6.1、`base-s05.md`、`mesh-main.md` §17.5.4、`mesh-tiled-2.md`、`bim-residual.md` §20.5.3)を元の形(IVION と同じ線形の出力)に戻して、IVION 12.1.6 で確かめた事実を 1〜2 文で書く。
- 光源: `createSceneLights` を **IVION の 3 本の平行光(0x555555 × 5.5、向き (1, 0, 0.5)・(−0.7, 0.7, 0.5)・(−0.7, −0.7, −0.5) の正規化、target は原点)+ mmview2 の 1 組(環境光 0x404040 × 0.5、平行光 0xffffff × 0.7、位置 (100, 100, 100))の 5 つ**にする(IVION の IFC だけの環境光 0xAAAAAA × 0.5 は入れない。置くのはシーン直下に 1 組のまま。名前は試験の口のため全部に付ける)。
- プレビュー(`preview-engine.ts`)とメッシュの比較・描き出し(`mesh-compare-view.ts`・`mesh-render.ts`)も **出力を `LinearSRGBColorSpace` にして同じ光源を使い**、3D 表示と同じ見え方にする(mmview2 のプレビューは別の値だが、SiteVantage は 3D 表示との一致を優先する)。
- 単体試験: UT-1450(光源の値)を 5 つの組に直す。機能試験 FT-3505 の判定(最大 > 0x40、R > G > B)はそのままで、note の実測を直す(見積もり: 上面が元の色の 0.69 倍で、橙 (1, 0.4, 0.05) なら (176, 70, 9) 前後)。
- 要件 `requirements/model3d.md`・AC-217 の「mmview2 と同じ環境光と平行光」「同じ明るさ」は、「IVION + mmview2 と同じ光源と出力」に文言を直す(数値は機能設計に置く)。

## 4. 記録

- 原因: §2 のとおり。SiteVantage の光源は mmview2 の 1 組(環境光 0x404040 × 0.5・平行光 白 × 0.7)だけで、mmview2 の CAD が受けている IVION の平行光 3 本(0x555555 × 5.5)が無かった。出力は IVION と同じ線形のままが正しく、先に足した光を受ける材質の sRGB 符号化は IVION に無い。改める前(符号化あり・mmview2 の 1 組)の FT-3505 の実測は (113, 73, 27)。
- 対処(触ったファイル):
  - `site-vantage/src/renderer/view/model3d/model3d-layer.ts`: `createSceneLights` を IVION の平行光 3 本 + mmview2 の 1 組の 5 つにし、名前の列 `SCENE_LIGHT_NAMES` と `isSceneLight` を足した(`ensureSceneLights` と試験の口が使う)。光を受ける材質の出力の符号化(`encodeLitOutputShader`・`isLitMaterial`・`applyLitOutputEncoding`・`applyLitOutputEncodingTo` と、`add`・`setAxes` での適用)を外した。
  - `site-vantage/src/renderer/view/mesh/mesh-layer.ts`・`mesh-tiled/tiled-layer.ts`・`bim/bim-object-layer.ts`: 符号化と頂点色の復号の適用を外した。
  - `site-vantage/src/renderer/view/model3d/preview-engine.ts`・`mesh/mesh-compare-view.ts`: レンダラの出力を `LinearSRGBColorSpace` にした(`mesh-render.ts` は 3D 表示のレンダラで画面外の描画先へ描くので変えていない)。
  - `site-vantage/src/renderer/app/viewport.ts`: 試験の口の光源の名前の列を `isSceneLight` で集める。
  - 設計: 機能設計 `functional-design/model3d-3.md` §13.18.2、詳細設計 `detailed-design/model3d-2.md` §14.6.1(光源の表と出力)、`base-s05.md`(色の管理の行に IVION 12.1.6 で確かめた事実)、`mesh-main.md` §17.5.4・`mesh-tiled-2.md` §19.5.3・`bim-residual.md` §20.5.3(符号化の記述を外した)。要件 `requirements/model3d.md` REQ-117・`requirements/model3d-2.md` AC-217 を「IVION + mmview2 と同じ光源と出力」に改めた。
  - 単体試験: UT-1447〜UT-1449・UT-W862 と `site-vantage/test/renderer/view/model3d/lit-output-encoding.test.ts` を消した。UT-1450 を 5 つの組の値に直し、UT-1442 の光源の数を 5 にした(`test/renderer/view/model3d/model3d-layer.test.ts`)。
  - 機能試験: FT-3505 の題と期待の文言(判定は同じ)と note の実測、`site-vantage/e2e/model3d.spec.ts` の題とコメント。
- 確認の結果:
  - `npx tsc --noEmit -p tsconfig.renderer.json`: エラー 0。`npx vitest run test/renderer`: 260 ファイル・2,966 件すべて合格(消した lit-output-encoding.test.ts の分だけ減った)。`node scripts/build.ts --production`: 成功。
  - E2E `xvfb-run -a npx playwright test e2e/model3d.spec.ts`(全件、`--test-hooks` でビルド): 11 件すべて合格。FT-3505 は面の画素 40,200・90 パーセンタイル (172, 71, 12)(§3 の見積もり (176, 70, 9) 前後と合う)。画は濃い橙で、光の当たらない下の面も形が読める。
  - `check_docs_yaml.py`・`check_unit_test_ids.py`・`check_design_refs.py`・`check_code_doc_refs.py`・`check_i18n_key_refs.py`(いずれも `--feature site-vantage`): エラー 0。`lint_docs.py docs/features/site-vantage`: error 13(着手前と同じ。触ったファイルに指摘なし)。

## 5. 残した課題

- 金属(glTF の metallicFactor 1)の面は環境光を拡散で受けないので、平行光の当たらない面は暗いまま。環境マップは入れていない(IVION も mmview2 の CAD には envMap を当てない)。
- 単体試験の結果ファイルに UT-1447〜UT-1449・UT-W862 の結果が残っていれば、調整役が扱う(デバッグ者は結果ファイルを触っていない)。
- `docs/features/site-vantage/README.md` のタスクの行(20261108-site-vantage-model3d-lit-output-encoding)は過去の記録として残した。
