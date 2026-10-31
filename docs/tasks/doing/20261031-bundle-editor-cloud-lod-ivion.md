---
id: 20261031-bundle-editor-cloud-lod-ivion
type: feature-modify
title: NavVis bundle 編集ツール — 点群の読み込みを IVION に合わせる(点の上限を大きく・見ている範囲だけをメモリに持つ・近くを細かく遠くを粗く)
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view の LodSelector・CloudView・NodeCache、services/cloud-settings.service.ts)
status: doing
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「読み込める点の数をもっともっと増やしてください。あと見ている範囲の点群だけをメモリにもって表示するようにしてください。さらに近いところの点群を詳細に遠くは少し荒くという感じで読むようにしてください」「なんとなくIVIONがやっているのと同じようにしてください」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — 点群の読み込みを IVION に合わせる(改修)

## 1. やりたいこと

- 点群表示で読み込める点の数(表示点数の上限)を大きくする。
- 見ている範囲の点群だけをメモリに持って描く(見えなくなったノードを溜め込まない)。
- 近いところを細かく、遠いところを少し粗く読む。
- 決め方は IVION の点群表示(Potree 系)と同じ考え方にそろえる。

## 2. 補足・制約

### 2.1. 今の作り(2026-10-31 時点のコード)

- 八分木のノードを、視野の中で画面上の大きさ(外接球の半径 ÷ 距離 × 画面の換算)の大きい順に選び、点の合計が上限を超えないところまで選ぶ(`LodSelector.select`)。画面上 100 px に満たないノードは選ばない(`MIN_NODE_PIXELS`)。
- 上限は 50 万・100 万・200 万・300 万・500 万点から選び、既定は 100 万点(`BUDGET_OPTIONS`・`BUDGET_DEFAULT`)。
- 読み込み済みで選ばれていないノードは、点の合計が上限の 2 倍に収まる範囲で古い順に残す(`NodeCache.evict`)。
- 機能設計 04-app-viewer.md の点群の LOD の節と、性能の表(レンダラのメモリ: JS のヒープ 1 GB 以下)が今の正。

### 2.2. IVION の点群の読み込み

(調べた事実をここに書く)

### 2.3. 決定事項(推奨案)

(調べた後に書く)

## 3. 影響する層

- [ ] 要件(REQ-17 の表示点数の上限の記述)
- [x] 機能設計(04-app-viewer.md の点群の LOD・性能の表)
- [x] 詳細設計(LodSelector・CloudView・NodeCache・CloudSettingsService の節)
- [x] 単体試験仕様
- [ ] 総合試験仕様・機能試験仕様(実物レビューの後)

## 4. フェーズ

- [ ] 1. IVION の点群の読み込みを調べる(dev04。見るだけ)
- [ ] 2. 機能設計の更新
- [ ] 3. 詳細設計の更新 → 単体試験仕様
- [ ] 4. 実装
- [ ] 5. 単体試験
- [ ] 6. 実物レビュー
- [ ] 7. 総合試験仕様・機能試験仕様の更新
- [ ] 8. 該当層の試験を再実施・デバッグ

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。点の数・粗さの見え方と描画の速さは、動くものを見ないと判断できないため。
