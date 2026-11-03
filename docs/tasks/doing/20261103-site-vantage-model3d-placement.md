---
id: 20261103-site-vantage-model3d-placement
type: feature-modify
title: SiteVantage — 3D モデルの配置(mmview2 の model3d-cad と同じ機能。ファイルはローカルに保存し、保存先を切り替えられる設計)
feature: site-vantage
target: site-vantage/(main の保存先の口とローカル実装、renderer の 3D モデルの読み込み・表示・操作・パネル)
status: doing
created: 2026-11-03
issue: "2026-11-03 のユーザー指示「３Dモデルを配置する機能はmmview2と同じ機能を入れて。但し３Dモデルファイルの保存先はｓ３ではなくローカルストレージにして。保存先はこの先BOXにしたりS3にしたりgdriveにしたり切り替えられるようにしたいので、設計で考慮して」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 3D モデルの配置(機能の修正・改造)

## 1. やりたいこと

mmview2 の 3D モデル配置(docs/features/model3d-cad)と同じ機能を SiteVantage に入れる。モデルのファイルはローカルストレージに置き、保存先を将来 Box・S3・Google Drive へ切り替えられる設計にする。作業は `site-vantage-model3d` ブランチで行い、後で `site-vantage` へ取り込む。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- 3D モデルを配置する機能を mmview2 と同じ機能で入れる。
- モデルのファイルの保存先は S3 ではなくローカルストレージ。
- 保存先は将来 Box・S3・Google Drive などへ切り替えられるよう設計で考慮する。

オーケストレータが置いた前提(ユーザーが後で変えられる):

- 範囲: mmview2 の model3d-cad の機能(対応形式 OBJ・PLY・GLB・FBX・DAE・IFC・STEP・IGES・BREP・URDF-ZIP の読み込み、3D への重畳、ギズモ・数値入力・再配置クリックによる配置、属性、URDF の関節の姿勢と荷物の寸法、一覧・表示の入切・削除など)。正は mmview2 の model3d-cad の要件・機能設計(docs/features/model3d-cad/)と実装(ng-apps/projects/mmview2/src/app/ の cad 関係)。グループ化(model3d-group)とライブラリ(model3d-library)は別の機能なので今回は対象外。2D マップへの重畳は SiteVantage に 2D マップの表示が無いので対象外(表示が入ったら足す)。IVION の 3D ビューへの差し込み(`addToScene`)は SiteVantage では自前の three のシーンへの追加に置き換える。
- 保存先の口: モデルのファイルと配置の記録の読み書きを、保存先の共通の口(例 `ModelStorage`: 一覧・取得・保存・削除・変更の通知、ファイルと配置の記録)を通す。今回はローカル実装(ユーザーデータの下、サイトごと)だけを作る。Box・S3・Google Drive は口の実装を足して設定で切り替える形にし、認証・競合・オフライン・容量の差を口の契約(エラーの種別、楽観的な版、進捗)で吸収する。切り替えの設定の画面は今回は出さない(ローカル固定)が、設定の形は持つ。
- 配置の記録の形式は mmview2 と互換(POI の属性 `RvcPoiModel`・`mmview*` の形と S3 のキーの形)にし、将来 S3 + IVION の保存先を足せば mmview2 のモデルと行き来できるようにする。今回は IVION の POI へは書かない(ローカルに持つ)。
- 計測ツール(site-vantage-measure)のピックの口に 3D モデルのメッシュを足せるようにする。
- 移植元との違いは porting-diff の形で記録する(mmview2 の docs/features/model3d-cad/porting-diff.md の書き方を参考)。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 移植の地図(mmview2 の model3d-cad の要件・機能の一覧と、SiteVantage での扱い)
- [ ] 2. 要件・機能設計・詳細設計の修正(`interactive: false`)
- [ ] 3. 単体試験仕様の修正
- [ ] 4. 実装 → 単体試験
- [ ] 5. 総合・機能試験仕様の修正(要件層を変えるので総合試験仕様は Codex レビュー 1 回)
- [ ] 6. 機能試験・総合試験の該当分を実施

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。移植で量が多く、実物を見て判断する論点が多いため。
- 並行作業と番号の帯: 要件 REQ-90〜139・AC-180〜299、機能設計 §13、詳細設計 §14、単体試験 UT-1200〜1599・UT-W800〜。文書はパーツのファイル(functional-design/model3d*.md、detailed-design/model3d*.md、test-unit/model3d*.yml)に書き、本体の編集は最小にする。
