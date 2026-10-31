---
id: 20261031-bundle-editor-cloud-process-preview
type: feature-modify
title: NavVis bundle 編集ツール — 点群表示でボリュームの点群への処理を切り替え、処理後の点群をプレビューする
feature: bundle-editor
target: bundle-editor/packages/app(renderer の EditToolbar・CloudView・cloud-material、マスクのヘルパーの要求)、packages/core(点の処理の口)
status: doing
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「点群のボリュームの　切り取り、色をボカシ、単色塗　を切り替えたい。あとプレビューもしたい」「パノラマじゃなくて、点群データ自体のね」「パノラマはいまのままでOK」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — 点群の処理の切り替えとプレビュー(改修)

## 1. やりたいこと

- 点群表示で、3D ボリュームの点群への処理(切り取り / ぼかす / モザイク / べた塗り)をすぐ切り替えられるようにする。
- 処理をかけた後の点群をビューでプレビューする。パノラマのプレビューは今のまま変えない。

## 2. 補足・制約

- 点群への処理の選択は、今は属性の欄(機能設計 §2.23)にだけある。点群のプレビューは無い(プレビューはパノラマだけ)。
- 書き出しの点の処理は core(§3.13。ボクセルごとの色の集計・べた塗りの平均色・切り取りの 1 点残し)にある。

## 3. 決定事項(推奨案)

1. 点群表示の道具の列に「点群のプレビュー」の切り替えを置く。パノラマの「ぼかしのプレビュー」とは別の切り替え。既定は OFF。
2. 選択中のボリュームがあるとき、その右に点群への処理の 4 つの切り替えと、強さ(ぼかす・モザイク)か色(べた塗り)を並べる。属性の欄と同じ値で、処理の切り替えは履歴に入る。
3. ON の間は、描いている点(LOD で選んだノード)に書き出しと同じ決め方で処理をかけて描く。切り取りは描かず、ぼかす・モザイクはボクセルごとの集計の色、べた塗りは塗りつぶしの色(平均色は書き出しと同じ平均色)。重なりと「当てない」の扱いも書き出しと同じ。
4. 色の決め方は core の書き出しの関数を使い、書き出しと食い違わないようにする。ボクセルの集計がボリュームの中の全部の点を要るとき(平均色・ボクセルの平均)は、マスクのヘルパー(書き出しと同じ Node のプロセス)で求めて結果(ボクセル → 色の表、平均色)をレンダラへ返す。点ごとの内外の判定と色の当て方はレンダラで行い、ノードを読み直さない。詳しい分担は詳細設計で決める。
5. 作り直しはボリュームの形・処理・書き出し設定の変更とノードの読み込みのとき。ドラッグ中は作らない。作っている間は「点群のプレビューを作成中… n 秒」の札を出し、前の見え方を残す。
6. ON の間はボリュームの中の点の強調を止める。プレビューはファイルに書かない。
7. 要件 REQ-35 に 1 項と AC-54 を足し、機能設計 05-app-edit-ui.md に §2.21.2 を足した。要件を変えたので、実物レビューの後に総合試験仕様のカバレッジ(AC-54)を数え直す。

## 4. フェーズ

- [x] 1. 要件・機能設計の更新
- [x] 2. 詳細設計・単体試験仕様の更新(UT-1060〜UT-1099 の帯)
- [x] 3. 実装・単体試験
- [ ] 4. 実物レビュー
- [ ] 5. 総合試験仕様(AC-54 のケース)・機能試験仕様の更新

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見え方と応答の速さは実物で決めるため。
- ボリュームごとの処理の設定のタスク(20261031-bundle-editor-per-volume-settings)の形の上に作る。道具の行の強さ・色は選択中のボリュームの値を指す。
- 点群の色(cloud-material・cloud-view)とエッジの強調(cloud-depth)を直している別のタスクと同じファイルを触るので、それらの実装が終わってから実装に入る。
- 詳細設計は新しいパーツ 19-cloud-process-preview.md(§1.22・§4.50〜§4.54・§5.43)。点の判定は core の新しい mask/cloud-preview.ts(CloudPreviewJudge。書き出しと同じ部品 pointInPrism・overlapRanks・compareCloudProcess・voxelKey・lookupVoxelColor で組み、書き出しの judge は変えない)を幾何の入口から出す。全部の点が要る塗り方(ボクセルの色の表・平均色)は core の新しい pipeline/cloud-preview-collect.ts(planMask と aggregateCloudColors をそのまま通す)を mask-service の op cloudPreview → 読み取りプロセスの maskCloudPreview で求める。
- レンダラは CloudPreviewService が塗り方を形・高さ・方式とその値の鍵で控え、変わったボリュームだけを求め直す。CloudView は描いているノードに当て、色の配列は元を残して差し替え用を別に作り、落とす点は材質の印 aPreview(2)で描かない。ノードは読み直さない。ON の間は強調を止める。
- 単体試験は UT-1060〜UT-1077(app-cloud-process-preview.yml)。書き出しとの一致は合成 bundle の全候補ノードで maskOctreeNode と点ごとに突き合わせる(UT-1063)。全体回 1786 本合格。
- M6 で撮った画像は temp/bundle-editor-repro-cloudprev/(0-off・1-cut・2-blur・3-mosaic・4-fill・5-toolbar。ぼかす・モザイクは強さ 20 cm)。撮影の手順は temp/bundle-editor-st-edit/repro-cloudprev.mjs。

