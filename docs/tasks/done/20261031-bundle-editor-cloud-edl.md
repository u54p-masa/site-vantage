---
id: 20261031-bundle-editor-cloud-edl
type: feature-modify
title: NavVis bundle 編集ツール — 点群のエッジを浮かせるシェーディング(Eye-Dome Lighting)を選べるようにする
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view の cloud-depth.ts の CloudDepthPass、services/cloud-settings.service.ts、app/viewport.ts の点群の欄)
status: done
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「点群のエッジが分かるようにするシェーディングもできるようにして」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — 点群のエッジの強調(改修)

## 1. やりたいこと

- 点群表示で、面の境目・段差・輪郭が分かるシェーディングを選べるようにする。

## 2. 決定事項(推奨案)

1. 方式は Eye-Dome Lighting(EDL)にする。Potree・IVION・CloudCompare が使う、点群の深度だけで陰を付ける後処理で、法線が無くても効く。
2. 点群の深度は、ボリュームの見え方の改修で入れた `CloudDepthPass`(点群を DepthTexture 付きの描画先へ 1 回描く)のものを使う。描画先の色を画面へ写すときに EDL の陰を掛ける。点群を 2 回描かない。
3. 陰の式は Potree の EDL に合わせる: 画素と周りの画素(上下左右など 4〜8 方向・半径 1〜2 px)の奥行きの対数の差のうち、周りより奥にある分を足し、shade = exp(−強さ × 300 × 和) を色に掛ける。点の無い画素は周りの点の縁として暗くする(輪郭が出る)。強さと半径は定数にして、実物レビューで決め直す(初期値は Potree の既定に合わせる)。
4. 点群の欄に「エッジの強調」の ON / OFF を置く。既定は OFF(遅い PC があるため)。起動ごとに既定へ戻す。点の色(カラー / データセットの色)のどちらにも重ねる。
5. 編集の図形・マーカー・クロップの箱には当てない(点群の色を写す段だけで掛けるため)。オルソでも効く(奥行きは描画先の深度から求める)。
6. 機能設計 02-app-ui.md §2.10 に 1 項を足し、右下の欄の項を改めた。

## 3. フェーズ

- [x] 1. 機能設計の更新
- [x] 2. 詳細設計・単体試験仕様の更新(UT-1040〜UT-1049 の帯)
- [x] 3. 実装・単体試験
- [x] 4. 実物レビュー
- [x] 5. 機能試験仕様の更新

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見え方は実物で決めるため。
- フェーズ 2(詳細設計・単体試験仕様): 詳細設計 14-volume-occlusion.md に §4.43.1(エッジの強調の式・近傍・点の無い画素・オルソの奥行き・`CLOUD_EDL`・`CloudSettings.edl`)を足し、§1.17・§5.38(問いが真で根を受けたときの 3 の描き方)を改めた。式は Potree 1.8 の edl.fs に合わせ、和は近傍の数(8)で割った平均にした(Potree と同じ)。オルソは近い面が −10,000 m で奥行きが負になり log が取れないので、奥行き ÷ (画面の縦の長さ × 0.6516 × ln 2)にした(縦の画角 75° の透視で同じ縦の長さが入る距離での log2 の差と同じ大きさ)。マーカー・クロップの箱に陰を掛けないため、ON のときは点群の根だけを描画先へ描き、写す段で深度も画面へ書き(`gl_FragDepth`)、残りのシーンを重ねる。単体試験仕様は test-unit/app-volume-occlusion.yml に UT-1040〜UT-1049 の 10 件。
- フェーズ 3(実装・単体試験): `view/cloud-depth.ts`(純関数・`EDL_FRAGMENT_SHADER`・`CloudDepthPass.setEdl`)・`view/view-engine.ts`(`setEdl`)・`view/view-controller.ts`(`refreshEdl`)・`services/cloud-settings.service.ts`(`edl`・`setEdl`)・`app/viewport.ts`(`cloud-edl` のチェックボックスと effect)・`i18n/ja.json`(`cloud.edl`)。UT-1040〜UT-1049 は全て pass、全体の vitest は 176 ファイル 1688 本 pass、typecheck・`npm run build -w @bundle-editor/app` は通った。
- M6 の撮影(xvfb + SwiftShader、1600 × 1000): `temp/bundle-editor-repro-edl/` の e0(カラー OFF)・e1(カラー ON)・e2 / e3(データセットの色 OFF / ON)・e4 / e5(オルソ OFF / ON)・e6(ON のままパノラマ表示。掛からない)・e1-corner(右下の欄)。ON は面の境目・窓枠・柱の輪郭が浮き、点と点の隙間の縁も黒く出る(Potree と同じ見え方。強さ・半径は実物レビューで決める)。
- 描画 1 回の時間(rAF のコールバック + readPixels で同期。SwiftShader、約 290 万点): 中央値 OFF 1202 / 1265 ms、ON 1231 / 1267 ms で、差は揺れの範囲(数 % 以内)。時間はほぼ点の描画で、EDL の全面 1 回の後処理は目立たない。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): b13350e32。UT-1040〜1049、FT-64・136、ST-63・P20 pass。実物レビューは利用者 OK。
