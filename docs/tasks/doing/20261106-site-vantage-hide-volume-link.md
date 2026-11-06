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

- 立体の判定は `isPointHidden` に入力として渡す(`CloudView.hiddenAt` 相当の判定関数を引数で受ける形)。`site-view-controller.ts` の変更は数行にとどめる。
- 作ったときの通知は他の機能と同じく service に `created` の signal を 1 本足し、`app.config.ts` の effect で `ProjectService.notifyCreated('hideVolume', id, name)` へ渡す。
- 「開く」は右パネルの断面の区画でその立体を選び、入りにし、編集は始めず、視点はその立体の箱へ寄せる。
- `notice.projectHideVolumeUnsupported` は不要になったので消す。
- スペースクリアの立体の 3D 枠線と 2D フロアマップのドラッグの E2E は後回しにし、`docs/tasks/todo/20261106-site-vantage-hide-volume-outline.md` に起票する。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 設計の改め — 詳細設計 §62・§63・描かない点の条件の節、機能設計 §62・§63.10
- [ ] 2. 試験仕様の改め — `test-unit/hide-volume.yml`・`test-unit/project-explorer.yml`・`test-functional/project-explorer.yml`
- [ ] 3. 実装 → 単体試験
- [ ] 4. E2E — `e2e/project-explorer.spec.ts` に 1 本、`e2e/hide-volume.spec.ts`・`e2e/dollhouse.spec.ts` の再実行
- [ ] 5. 後回しの起票 — `docs/tasks/todo/20261106-site-vantage-hide-volume-outline.md`

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
