---
id: 20261103-site-vantage-cloud-crop
type: feature-modify
title: SiteVantage — 点群のクロップ表示
feature: site-vantage
target: site-vantage/(renderer の 3D 表示と右パネル)
status: doing
created: 2026-11-03
issue: "2026-11-03 のユーザー指示「点群のクロップ表示は対応して」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 点群のクロップ表示(機能の修正・改造)

## 1. やりたいこと

IVION の点群表示と同じく、点群を箱(直方体)で切り取って見られるようにする。作業は `site-vantage-crop` ブランチで行い、後で `site-vantage` へ取り込む。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- 点群のクロップ表示に対応する。

オーケストレータが置いた前提(ユーザーが後で変えられる):

- 方式は bundle-editor の点群のクロップ(`bundle-editor/packages/app/src/renderer/view/crop-box.ts`・`crop-layer.ts`、bundle-editor の機能設計の該当節)を移植元にし、IVION と同じ操作感にする。箱の中だけを描き、外の点は頂点シェーダで捨てる。
- 操作: 右パネルの表示の設定に「クロップ」の入切を置く。入れると、今の視点で見えている範囲に合う箱(無ければサイトの箱)を出す。箱の面と角の取っ手をドラッグして大きさを変え、箱を動かし、鉛直の軸の周りに回せる。「箱をリセット」でサイトの箱に戻す。
- クロップ中は箱の外のノードを読まない(LOD の選択で箱と交わらないノードを外す)。POI の表示が入れば、箱の外の POI も隠す。
- 箱はサイトごとにこの PC に保存し、次に開いたときに戻す。サイトを切り替えると、そのサイトの保存した箱(無ければ切)に替わる。
- キャッシュ・PIN・解析には影響させない(表示だけの切り取り)。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件・機能設計・詳細設計の修正(`interactive: false`)
- [ ] 2. 単体試験仕様の修正
- [ ] 3. 実装 → 単体試験
- [ ] 4. 総合・機能試験仕様の修正(要件層を変えるので総合試験仕様は Codex レビュー 1 回)
- [ ] 5. 機能試験・総合試験の該当分を実施

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。操作感を実物で判断するため。
- 並行作業: site-vantage・site-vantage-cache・site-vantage-poi の各ブランチが同じ文書とコードを触る。番号の帯は、要件 REQ-50〜59・AC-100〜119、機能設計 §9、詳細設計 §10、単体試験 UT-800〜899・UT-W400〜。文書はパーツのファイル(functional-design/crop.md、detailed-design/crop.md、test-unit/crop.yml)に書き、本体の編集は最小にする。
