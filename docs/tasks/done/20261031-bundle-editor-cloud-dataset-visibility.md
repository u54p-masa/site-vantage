---
id: 20261031-bundle-editor-cloud-dataset-visibility
type: feature-modify
title: NavVis bundle 編集ツール — 点群表示でデータセットごとに点群を出す・消す
feature: bundle-editor
target: bundle-editor/packages/app(renderer/app の DatasetList、renderer/view の CloudView・LodSelector、床の点・強調・ダブルクリック)
status: done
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
- [x] 2. 詳細設計・単体試験仕様の更新(UT-995〜UT-999・UT-1000〜UT-1009 の帯)
- [x] 3. 実装・単体試験
- [x] 4. 実物レビュー
- [x] 5. 機能試験仕様の更新

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見た目と使い勝手は実物で確かめるため。
- 点群の読み込みを IVION に合わせるタスク(20261031-bundle-editor-cloud-lod-ivion)と CloudView・LodSelector を取り合うので、その実装が終わってから実装に入る。
- 詳細設計は新しいパーツ detailed-design/15-cloud-dataset-visibility.md(§1.18・§4.44・§4.45・§5.39)。状態は DatasetStyleService の要約ごとの状態に足し、CloudView.setHidden で木を LodSelector に渡さず Group を隠す(読み込み済みのノードは捨てない)。床の点・ダブルクリック・強調は pickNodes と highlight で外す。status-panel.ts は CloudSettings.drawn が出しているデータセットの分になるので変えていない。
- 単体試験は test-unit/app-cloud-dataset-visibility.yml の UT-995〜UT-999・UT-1000〜UT-1006(12 件)。UT-848 の集めるキーに cloudTitle を足した。全体 1,639 本 pass・typecheck・ng build 通過。実装中に、取り消した読み込みの後始末(#pump)が消したデータセットのノードを頼み直す穴を UT-1002 で見つけて塞いだ。
- 画面確認(M6 のサンプル・真上の向き)は temp/bundle-editor-repro-dsvis/: 全部 5,573,261 点 → 1 つ消す 5,125,204 点 → Alt で 1 つだけ 797,240 点 → 全部消すとビューに文言。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): 6cd8236c9。UT-995〜1006、FT-137・138・164、ST-64 pass。実物レビューは利用者 OK。
