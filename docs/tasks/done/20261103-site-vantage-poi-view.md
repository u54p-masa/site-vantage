---
id: 20261103-site-vantage-poi-view
type: feature-modify
title: SiteVantage — サイトの POI を表示する
feature: site-vantage
target: site-vantage/(main の IVION の取得、renderer の 3D 表示と左右のパネル)
status: doing
created: 2026-11-03
issue: "2026-11-03 のユーザー指示「POIも表示できるようにして」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — サイトの POI を表示する(機能の修正・改造)

## 1. やりたいこと

選んだサイトの POI を、点群の 3D 表示の中に表示する。作業は `site-vantage-poi` ブランチで行い、後で `site-vantage` へ取り込む。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- POI も表示できるようにする。

オーケストレータが置いた前提(ユーザーが後で変えられる):

- 取得: `GET /api/site/{id}/pois`(2026-11-03 の実測で RVCテスト２ は 68 件。位置は `scs_location` のサイト座標、`titles` と `descriptions` は言語ごと、`poi_type_id`、`icon`、`importance`、`visibility_check`、`attributes`)。種別は `GET /api/site/{id}/poi_types`(55 件。`name` は言語ごと、`icon` はインスタンスからの相対パス)と `GET /api/site/{id}/poi_type_groups`(20 件)。通信はメインプロセスで行い、アイコンの画像もメインが取ってレンダラへ渡す。
- 表示: 3D の中で、POI の位置に画面上で一定の大きさのアイコンを置く(POI の `icon` が無ければ種別のアイコン、どちらも無ければ既定の印)。点群に隠れても見える。マウスを乗せるとタイトルを出し、クリックすると右パネルに詳細(タイトル、説明は HTML を除いた文、種別とグループ、更新日時)を出す。
- 一覧: 左パネルにサイトの POI の一覧と絞り込みの検索を置き、選ぶとその POI が見える位置へ視点を移す。
- 切り替え: 右パネルの表示の設定に「POI を表示」を置き、保存する。既定は表示。
- 言語: タイトル・説明・種別名はアプリの言語の値、無ければ英語、それも無ければ最初の値。
- 読み取りだけで、POI の作成・編集・削除はしない。POI はキャッシュしない。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件・機能設計・詳細設計の修正(`interactive: false`)
- [ ] 2. 単体試験仕様の修正
- [ ] 3. 実装 → 単体試験
- [ ] 4. 総合・機能試験仕様の修正(要件層を変えるので総合試験仕様は Codex レビュー 1 回)
- [ ] 5. 機能試験・総合試験の該当分を実施

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。UI の見た目と操作感を実物で判断するため。
- 並行作業: 同じ site-vantage の文書とコードを、20261103-site-vantage-ivion-site-view(site-vantage ブランチ)と 20261103-site-vantage-pointcloud-disk-cache(site-vantage-cache ブランチ)も触る。文書はパーツのファイルに分け、本体の編集は最小にして、取り込み時の衝突を減らす。
