---
id: 20261031-bundle-editor-cloud-dataset-visibility
type: feature-modify
title: NavVis bundle 編集ツール — 点群表示でデータセットごとに点群を出す・消す
feature: bundle-editor
target: bundle-editor/packages/app(renderer/app の DatasetList、renderer/view の CloudView・LodSelector、床の点・強調・ダブルクリック)
status: doing
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「点群表示のときに、データセット毎に点群表示のON/OFFをできるようにして」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — データセットごとの点群の表示(改修)

## 1. やりたいこと

- 点群表示で、データセットごとに点群を出す・消すを切り替えられるようにする。

## 2. 決定事項(推奨案)

1. 一覧のデータセットの見出しの行に、目の印のボタンを置く(色の見本の左)。消しているときは斜線の目にして、名前を薄くする。
2. Alt を押しながら目を押すと、そのデータセットだけを出す(IVION などでよくある「これだけ表示」)。
3. 消したデータセットは LOD の対象から外し、点の上限をほかへ回す。読み込み済みのノードは捨てずに残す(出し直したらすぐ描く)。
4. 消したデータセットの点は、床の点・ボリュームの中の点の強調・ダブルクリックの移動の対象にしない(見えていない点を拾わないため)。
5. マーカー・番号・2D 地図・パノラマ表示・書き出しは変えない。書き出しは全部のデータセットを処理する。
6. 出す / 消すは bundle を開いている間だけ持ち、プロジェクトファイルには書かない。開き直すとすべて出す。
7. 機能設計は新しいパーツ 08-cloud-dataset-visibility.md の §2.11.3 に書き、02-app-ui.md §2.8 から参照した(02-app-ui.md は 51,200 バイトの上限に近いため)。要件は REQ-17(点群表示)の範囲の改修とし、変えない。

## 3. フェーズ

- [x] 1. 機能設計の更新
- [ ] 2. 詳細設計・単体試験仕様の更新(UT-995〜UT-999・UT-1000〜UT-1009 の帯)
- [ ] 3. 実装・単体試験
- [ ] 4. 実物レビュー
- [ ] 5. 機能試験仕様の更新

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見た目と使い勝手は実物で確かめるため。
- 点群の読み込みを IVION に合わせるタスク(20261031-bundle-editor-cloud-lod-ivion)と CloudView・LodSelector を取り合うので、その実装が終わってから実装に入る。
