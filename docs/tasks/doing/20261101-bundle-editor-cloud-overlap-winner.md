---
id: 20261101-bundle-editor-cloud-overlap-winner
type: feature-modify
title: NavVis bundle 編集ツール — 点群表示でデータセットが重なる領域に最も密度の濃いデータセットの点だけを出す
feature: bundle-editor
target: bundle-editor/packages/app(shared/overlap-grid.ts・shared/protocol.ts・reader/overlap-*.ts・reader/cloud-store.ts・reader/reader-service.ts・renderer/view/cloud-overlap.ts・renderer/view/cloud-material.ts・renderer/view/cloud-view.ts・renderer/view/constants.ts・renderer/view/point-pick.ts・renderer/view/view-controller.ts・renderer/services/cloud-overlap.service.ts・renderer/services/project-store.service.ts・renderer/services/bundle-session.service.ts・renderer/app/viewport.ts)
status: doing
created: 2026-11-01
flow: impl-first
---

# 点群表示でデータセットが重なる領域に最も密度の濃いデータセットの点だけを出す

## 1. やりたいこと

2026-11-01 のユーザー指示「案Aですすめて。ON/OFFできるようにして。格子のカウントはバックグラウンドで実行してキャッシュする。デフォルトはカウント1にしておき、仮のカウントで表示を決める。計算が進むと綺麗になっていく。保存時にはそのキャッシュも保存して」。

データセットごとの点が同じ壁にほぼ重なり、数 cm のずれと露出の差で手前の点が細かく入れ替わって汚く見えるのを減らす。

## 2. 補足・制約

- 表示だけの機能で、書き出しの結果・プロジェクトファイルの中身・マスク・編集には影響しない。数えが進んでも未保存の印は立てない。
- OFF では今とまったく同じ描画にする。
- キャッシュは `<プロジェクトファイル名の .mask.json を除いたもの>.overlap.bin`。壊れた・合わないファイルは無視して最初から数える。

## 3. 影響する層

- [x] 要件(REQ-45)
- [x] 機能設計(§2.32)
- [x] 詳細設計(§1.34・§2.32・§4.73・§5.56)
- [x] 単体試験(UT-1860〜)
- [ ] 機能試験仕様・総合試験仕様(実物レビューの後に起こす)

## 4. フェーズ

- [x] 1. 実装・単体試験
- [ ] 2. 実物レビュー
- [ ] 3. 機能試験仕様・総合試験仕様の作成と実施

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。重なりの見え方と数える時間を実物で確かめてから E2E の手順を決めるため。
- 実物の確認(2026-11-01、GPU): 撮影は temp/bundle-editor-st-shots/OVL1・OVL2。データセットの色で見たまだら(横に隣り合う色の変わり目の割合)は 0.12〜0.24 → 0.02〜0.14 へ減る。背景が見える画素は全視点で増える(0〜431 → 571〜5,095 画素。画面 46 万画素の約 1.1% まで)。論点は実物レビューへ送る。
- 作り直し(2026-11-01 のユーザー指示「40cmは大きすぎます」「格子毎に一定の数以上の点群が有る場合は2番目以降のデータセットも表示する」): 3D テクスチャをやめて点ごとの印(頂点属性)にし、既定の間隔を 0.1 m、残す点数を 100、勝者の点の倍率を 1.5 にした。区画のストレージとの出し入れは実測(ピーク RSS 0.35 GB)で要らないので作らない。撮影は temp/bundle-editor-st-shots/OVL1(最終)・OVL-N5・OVL-N20・OVL-N50・OVL-N100・OVL-N100-scale1・OVL-fill20・OVL1-40cm(前の作り)。

- 2026-11-02 ユーザー指示: 判定を階ごとの四角柱(XY は 10 cm 格子、Z は階の下から上まで)に改め、階の多角形か高さの範囲から外れる点は全部出すことにした。kke の同じ視点でデータセットの色のまだらが消え、数えは 3.0 秒。キャッシュは版 3 で、古いものは数え直す。
- 2026-11-02 ユーザー指示: 格子を 20 cm にし、勝者の違う隣との境目の両側 5 cm で点を混ぜ、1 m² 未満の勝者の塊を周りへ併合することにした。kke の数えは約 2.7 秒。併合の効果は保存したキャッシュから近似で集計し(多数決なし)、塊は 247 個 → 73 個。
- 2026-11-02 ユーザー指示「いややっぱりいいや」: 併合の上限を 1 m² に戻した。
- 2026-11-02 ユーザー指示: 格子を 10 cm に戻し、境目の混ぜをやめた。1 m² 未満の塊の併合は残す。
- 2026-11-02 ユーザー指示: 格子を 5 cm にした(混ぜなし、1 m² 未満の塊の併合は残す)。kke のキャッシュは約 365 KB。
