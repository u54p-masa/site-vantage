---
id: 20261106-site-vantage-hide-volume
type: feature-add
title: SiteVantage — スペースクリア(立体の中の点群を描かない)を mmview2 から移植する
feature: site-vantage
target: site-vantage/(renderer の点群の材質・立体の指定の操作・右パネルの区画・2D マップと 3D の描画、設定の保存、E2E の支え)
status: doing
created: 2026-11-06
issue: "2026-11-06 のユーザー指示「クリアスペース、とプロジェクトエクスプローラの機能も mmview2 から移植してください」「可能な限り並列で」"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — スペースクリアの移植(機能の追加)

## 1. やりたいこと

mmview2 のスペースクリア(docs/features の `pointcloud-hide-volume`: 多角形・矩形と底面・上面の高さで指定した立体の中の点群を描かない)を SiteVantage に移植する。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- クリアスペース(スペースクリア)を mmview2 から移植する。

オーケストレータが置いた前提:

- 移植元の要件・機能設計(`docs/features/pointcloud-hide-volume/`)を正とし、保存先だけ SiteVantage に合わせる: mmview2 は POI として保存するが、SiteVantage はサイトごとのローカルの保存(クロップの箱 `crops` と同じ形で、`hideVolumes` を設定に持つ)にする。IVION の POI には書かない(後で POI への書き出しが要れば別タスク)。
- 立体の指定は、SiteVantage の体積の計測(機能 volume。平面図で多角形を描く)の描き方を使い回す(平面図で多角形・矩形を描き、底面・上面の高さを入力する)。2D マップにも立体の断面(多角形)を描き、選んで動かせる(クロップの 2D マップの操作 §10.12 に倣う)。
- 描かない判定は点群の頂点シェーダで行い(クロップの箱と同じ段。立体は多角形を凸に分けるか、上限 N 個の半平面の組にして uniform で渡す。mmview2 の方式を詳細設計で確かめて同じにする)、すべての 3D ペインに効く。描かない点はクリックで拾わない(2026-11-06 のドールハウスの拾いの修正で入る「描かない点の条件」の純関数に、この立体の条件も足す。マージの順で先に無ければ同じ名前で足し、後で合流させる)。
- 右パネルの「断面」の区画(clip-panel)に「スペースクリア」の小区画を足す: 立体の一覧(名前・入切・編集・削除)、新しく描く、全部の入切。
- 正常系の基本だけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は不要。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計 — `requirements/hide-volume.md`、`functional-design/hide-volume.md`(新しい章番号)、`detailed-design/hide-volume.md`、UI イメージ `ui/hide-volume.drawio`/`.png`。移植元との差は機能設計の「移植元との対応」の表に書く
- [x] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/hide-volume.yml`・`test-functional/hide-volume.yml`
- [x] 3. 実装 → 単体試験
- [x] 4. 正常系の E2E — 新規 `e2e/hide-volume.spec.ts`(偽 IVION。立体を描くとその中の点が描かれず、入切で戻り、再起動後も残る)

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
- 文書(2026-11-06): 要件 §3.62〜§6.62(REQ-990〜REQ-996・AC-1410〜AC-1416)、機能設計 §62(移植元との対応は §62.10)、詳細設計 §62、UI イメージ `ui/hide-volume.drawio`・`.png`、単体試験仕様 `test-unit/hide-volume.yml`(UT-6850〜UT-6865)、機能試験仕様 `test-functional/hide-volume.yml`(FT-4400〜FT-4405)。
- 推奨案で決めたこと: 入切も保存する(移植元はメモリだけ)/置き場は断面の区画の小区画/矩形は平面図の中央に辺 = 表示の高さ ÷ 4 の正方形/高さの既定はサイトの箱の底と上/3D の枠線と縞の塗り・ギズモ・並べ替えと絞り込み・POI タイプ等は持たない/体積の計測を始めたら描いている立体は保存せずにやめる/地図のドラッグは選んだ立体だけ。
- 単体試験: `npx vitest run` の hide-volume の 4 ファイル(UT-6850〜UT-6865)が合格。既存の設定のキーの一覧を持つ試験(settings-store・bridge-api・instance.service)と材質の uniform の一覧(cloud-material UT-252)を `hideVolumes`・`uHide*` の追加に合わせて直した。全体の流しでは tiled-service・plate-query・label-candidates が負荷で落ちたが、単独では合格(本タスクと無関係)。
- E2E: `e2e/hide-volume.spec.ts`(偽 IVION)2 本が合格。FT-4400〜FT-4403・FT-4405 の主な判定を含む。FT-4404(2D フロアマップのドラッグ)は Alpha 現場に 2D マップが無いため E2E では流しておらず、単体(UT-6862・UT-6865)で見た。
- 検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_doc_refs・check_i18n_key_refs・check_code_refs・check_doc_links はエラー 0、`npm run typecheck` 合格。check_spec_source_paths の 6 件は作業ツリーに ng-apps の node_modules が無いことによる既存の分。
