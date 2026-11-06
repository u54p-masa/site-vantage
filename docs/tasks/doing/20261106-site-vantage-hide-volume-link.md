---
id: 20261106-site-vantage-hide-volume-link
type: feature-modify
title: SiteVantage — スペースクリアをドールハウスの拾いとプロジェクトエクスプローラーへ結ぶ
feature: site-vantage
target: site-vantage/(renderer の描かない点の条件 pick-hidden・スペースクリアの service・プロジェクトエクスプローラーの port・app.config の通知、i18n、E2E)
status: doing
created: 2026-11-06
issue: "2026-11-06 にスペースクリア(§62)・プロジェクトエクスプローラー(§63)・ドールハウスで描かない点を拾わない修正が並行で作られてマージされ、結合が 2 つ残った"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — スペースクリアの結合(機能の改修)

## 1. やりたいこと

並行で作られた 3 つの変更の結合を 1 タスクで結ぶ。

- 描かない点を拾わない条件を `pick-hidden.ts` の純関数 `isPointHidden` の 1 か所に寄せる(今はスペースクリアの立体の判定が `site-view-controller.ts` のピックの `accept` に直に足してある)。
- スペースクリアの立体をプロジェクトエクスプローラーへ結ぶ(作ったら取り込み先へ入り、「開く」「名前」「アイテムを足す」の候補が効く)。

## 2. 決定事項(すべて推奨案)

- 立体の判定は `pick-hidden.ts` の描画の状態 `DrawState` に `volumes`(当てている立体の列)を足し、視点に依らない純関数 `isPointHiddenFixed` を `isPointHidden` が最初に見る形にする。`cloudPickable` が `CloudView.hideShapes` を渡す。計測の断面の走査(`SectionScan`)は `cloudPickable` を通らないので、計測の `accept` には `CloudView.hiddenAt`(同じ `isPointHiddenFixed`)を残し、`pickQuery` の `accept` だけクロップと天井に戻す。`site-view-controller.ts` の変更は 1 行とコメント 2 行。
- 作ったときの通知は他の機能と同じく service に `created` の signal を 1 本足し、`app.config.ts` の effect で `ProjectService.notifyCreated('hideVolume', id, name)` へ渡す。
- 「開く」は右パネルの断面の区画でその立体を選び、入りにし、編集は始めず、視点はその立体の箱へ寄せる。
- `notice.projectHideVolumeUnsupported` は不要になったので消す。
- スペースクリアの立体の 3D 枠線と 2D フロアマップのドラッグの E2E は後回しにし、`docs/tasks/todo/20261106-site-vantage-hide-volume-outline.md` に起票する。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 設計の改め — 詳細設計 §62・§63・描かない点の条件の節、機能設計 §62・§63.10
- [x] 2. 試験仕様の改め — `test-unit/hide-volume.yml`・`test-unit/project-explorer.yml`・`test-functional/project-explorer.yml`
- [x] 3. 実装 → 単体試験
- [x] 4. E2E — `e2e/project-explorer.spec.ts` に 1 本、`e2e/hide-volume.spec.ts`・`e2e/dollhouse.spec.ts` の再実行
- [x] 5. 後回しの起票 — `docs/tasks/todo/20261106-site-vantage-hide-volume-outline.md`

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
- 文書(2026-11-06): 要件 REQ-1003・REQ-1005 と §6.63 の領域削除の文を改めた。機能設計 §62.1 のピックの行・§62.6・§62.10 に 1 行・§62.13(他の機能との関係。新規)、§63.4・§63.5・§63.6・§63.10 に 1 行。詳細設計 §62.1・§62.4(`hideVolumeSphere`)・§62.6・§62.7(`created`・`focus`・`fitSphere`)・§62.12・§62.13(新規)、§12.12.3(`DrawState.volumes`・`isPointHiddenFixed`・立体の行)、§63.5・§63.6・§63.8。INDEX.md を作り直した。
- 試験仕様: 単体 `test-unit/hide-volume.yml` の UT-6863 を改め、UT-6866〜UT-6868 を足した。`test-unit/project-explorer.yml` の UT-6931・UT-6935 を改め、UT-6945・UT-6946 を足した。機能 `test-functional/project-explorer.yml` に FT-4505 を足し、`test-functional/dollhouse.yml` の FT-1609 の判定(仰角)を改めた。
- 実装: `pick-hidden.ts`・`pick.ts`・`cloud-view.ts`・`site-view-controller.ts`(pickQuery の accept)・`hide-volume.ts`(`hideVolumeSphere`)・`hide-volume.service.ts`(`created`・`focus`・視点の口の `fitSphere`)・`project.service.ts`(`CANDIDATE_KINDS` に `hideVolume`、未対応の分岐を除く)・`project-ports.ts`(`hide` の口・候補・名前・開く)・`app.config.ts`(`hide.created` → `notifyCreated('hideVolume')`)。辞書 ja / en から `notice` の領域削除の未対応の文言を消した。
- 単体試験: 変えた 7 ファイル(pick-hidden・hide-volume・hide-volume.service・project-ports・project.service・project-explorer-sources ほか)は合格。全体の流しは 420 ファイル中 418 が合格で、落ちたのは bim-ifc-webifc(作業ツリーに `inference/tests/out` の生成物が無い)と tiled-service UT-2475(負荷。単独で合格)で、どちらも本タスクと無関係。`npm run typecheck` は 0 件。
- E2E: `e2e/project-explorer.spec.ts` の 2 本(FT-4500〜FT-4504 と新しい FT-4505)が合格。`e2e/hide-volume.spec.ts` 2 本と `e2e/dollhouse.spec.ts` の 4 本は合格。`dollhouse.spec.ts` の FT-1609 は全体を表示の後の仰角 −35° の判定で落ちた: 並行で入った「全体を表示」の改め(今の向きのまま箱を収める。a9c9a2acc)と、ドールハウスの拾いの修正で足された本ケースの判定が噛み合っていなかった(本タスクの変更とは無関係)。FT-1602 と同じく「仰角が負」へ改めて再実行し合格(通常 z=3.000・ドールハウス z=0.000)。
- 後回しの起票: `docs/tasks/todo/20261106-site-vantage-hide-volume-outline.md`(3D の枠線の常時表示、FT-4404 の地図棟での E2E)。
- 検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_doc_refs・check_i18n_key_refs・check_code_refs・check_doc_links・check_test_results はエラー 0。
- 推奨案で決めたこと: 画面から拾うのタブには領域削除を足さない(`PICK_KINDS` は替えない。候補の関数は入っている立体だけを返せる)/領域削除の参照切れは示さないまま/`focus` は切っている立体を入りにして保存する/下書きの間に開いたら選ぶだけで寄せない。

