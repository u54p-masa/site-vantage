---
id: 20261031-bundle-editor-cloud-color-mode
type: feature-modify
title: NavVis bundle 編集ツール — 点群の色をカラーとデータセットの色(単色)から選べるようにする
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view の CloudView・cloud-material、services/cloud-settings.service.ts、app/viewport.ts の点群の欄)
status: done
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「点群はカラー表示だけでなく、単色（データセットの選択色）も選べるようにして」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — 点群の色の選び方(改修)

## 1. やりたいこと

- 点群表示で、点の色を「カラー」(RGB)と「データセットの色」(データセットごとの単色)から選べるようにする。

## 2. 決定事項(推奨案)

1. ビューの右下の点群の欄(点の大きさ・上限の並び)に、点の色の選び口「カラー / データセットの色」を置く。既定はカラー。全データセットにまとめて当てる。
2. データセットの色は、マーカーと同じデータセットの色(機能設計 §2.11.1。一覧の色の見本で選ぶ色)の単色で描く。一覧で色を変えたらすぐ点群にも当てる。陰影は付けない(指示どおりの単色)。見えにくければ実物レビューで決め直す。
3. 点の大きさと同じく、起動ごとに既定へ戻す。プロジェクトファイルには書かない。
4. 色はシェーダの uniform で切り替え、点の色の配列は作り直さない(ノードを読み直さない)。
5. 点の大きさの既定を「固定」から「アダプティブ」に変える(2026-10-31 のユーザー指示「点群表示はあだぷてぃぶを既定値にして」。同じ CloudSettings を触るのでこのタスクで行う)。
6. 機能設計 02-app-ui.md §2.10(点の色の項と右下の欄)・§2.11.1(当てるもの)を改めた。要件は REQ-17(点群表示)の範囲とし、変えない。

## 3. フェーズ

- [x] 1. 機能設計の更新
- [x] 2. 詳細設計・単体試験仕様の更新(UT-1030〜UT-1039 の帯)
- [x] 3. 実装・単体試験
- [x] 4. 実物レビュー
- [x] 5. 機能試験仕様の更新

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見え方は実物で決めるため。
- 詳細設計(フェーズ 2): 新しいパーツ detailed-design/17-cloud-color-mode.md(§1.20・§4.48・§5.41)に書き、目次と対応表(06-07-mapping-constraints.md の末尾)に足した。左の列の 2 枠化のタスクが同時に 16-dataset-list.md(§1.19・§2.20・§4.46〜§4.47・§5.40)を起こしたので、番号が重ならないよう 17 と §1.20・§4.48・§5.41 にした。04-05-app.md は「色は頂点の色をそのまま出す」を §4.48 への参照に替え、CloudSettings の行に点の色の選び方を足した(増やしていない)。
- 設計で決めたこと: 選び方は共有の uniform `uColorMode`(0 カラー / 1 データセットの色)、色は材質ごとの `uDatasetColor`。色の表の変化は色の替わったデータセットの材質だけ書き換え、ノードは読み直さない。点の強調(マゼンタ)はデータセットの色のときも見えるよう、強調の点に属性 `aHighlight` を足し、その点は頂点の色のまま描く。
- 単体試験仕様: 新しいパーツ test-unit/app-cloud-color-mode.yml に UT-1030〜UT-1037 の 8 件(帯は UT-1030〜UT-1039)。既定の変更で UT-498 の期待を直し、UT-790 は試験を固定へ替えてから回す形に直した(期待は同じ)。
- 実装(フェーズ 3): cloud-settings.service.ts(`colorMode`・`setColorMode`、点の大きさの既定をアダプティブ)・cloud-material.ts・cloud-view.ts(`setColorMode`・`setDatasetColors`・強調の印)・view-controller.ts(`refreshCloudColor`・`refreshStyle`・要約の始まり・点群表示へ入るとき)・viewport.ts(`cloud-color-mode`)・ja.json(`cloud.color`・`cloud.colorRgb`・`cloud.colorDataset`)。
- 確認: vitest 全体 176 ファイル 1,670 本が合格(--testTimeout=30000)、typecheck・build 通過。撮影は temp/bundle-editor-repro-colormode/(M6、既定のアダプティブでカラー / データセットの色、固定 2 px でカラー / データセットの色)。データセットの色は陰影が無いので、近くでは面の形が読みにくい(実物レビューの論点)。
- 機能試験仕様で既定が固定を前提にした手順: test-functional/app-viewer.yml の FT-64(手順で「点の大きさを 5 px に替えて」、判定で「点の大きさの選択肢が 1〜5 px で既定が 2 px」「手順 5 で点の大きさが 2 px」。既定がアダプティブだと px の選び口が出ない)。フェーズ 5 で直す。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): 5fc3e2374・b13350e32。UT-1030〜1037、FT-64(既定を減衰・カラーに改め済み)・135・136、ST-63・P20 pass。実物レビューは利用者 OK。
