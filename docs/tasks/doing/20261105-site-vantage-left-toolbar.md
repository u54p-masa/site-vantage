---
id: 20261105-site-vantage-left-toolbar
type: feature-modify
title: SiteVantage — 左パネルを左端の縦のツールバーで節を切り替える形へ改め、左パネルの POI の一覧を除く
feature: site-vantage
target: site-vantage/(renderer の左パネルの枠・左ツールバー・トップバー・設定の左パネルの項目、E2E の支え)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「左パネルも右パネル同様に一番左にツールバーをもってそこで切り替えるようにしてください。」「左パネルは、インスタンスの選択とサイトの選択で１パネル。いまのPOIの一覧は削除して、mmview2のPOIツール相当を右パネルに足してください。」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 左パネルの左ツールバー(機能の修正・改造)

## 1. やりたいこと

今の左パネルは、接続先・ログイン・サイト・データセット・POI の節を縦に積んでいる。これを右パネルの右ツールバー(20261104-site-vantage-right-toolbar)の鏡写しとして、画面の左端の縦のツールバーのアイコンで節を切り替える形にする。あわせて左パネルの POI の一覧を除く(POI の一覧と検索は、右パネルに足す mmview2 の POI ツール相当が受け持つ。これは別の担当のタスク)。作業は `site-vantage-left-toolbar` ブランチ(worktree `.claude/worktrees/sv-ltoolbar`)で行う。

## 2. 決定事項

ユーザーの指示:

- 左パネルも右パネルと同じく、一番左にツールバーを持ち、そこで切り替える。
- 左パネルは、インスタンスの選択とサイトの選択で 1 つのパネルにする。
- 今の POI の一覧は削除する(mmview2 の POI ツール相当を右パネルに足すのは別の担当)。

オーケストレータが置いた前提:

- 左ツールバーは右ツールバーと同じ見た目・ボタンの大きさ・トグルの動き(開いている節のボタンをもう一度押すと閉じる)。今の出し分けの条件で使えない節のボタンは無効にする。
- 設定は `panels.left` に `section` を足す(右と同じ形、古い設定も読める)。節の定義は `src/shared/left-sections.ts` に右と対称に置く。
- データセットの一覧は、もう 1 つの左の節「データセット」に置く(推奨案。ユーザーは言及していない)。
- POI の一覧の部品は除くが、POI の取得の共通のサービス(`poi.service.ts` など)は残す。`right-sections.ts` にはなるべく触れない。
- 進め方: 正常系の基本だけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は後回し。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件・機能設計・詳細設計
- [ ] 2. 単体試験仕様と正常系の機能試験仕様
- [ ] 3. 実装 → 単体試験
- [ ] 4. 既存の E2E の寄せと、正常系の E2E の見本
- [ ] 5. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`): impl-first(右ツールバーと同じ)。
- 番号の帯: REQ-370〜389 / AC-740〜769 / 要件 §3.23・§4.23・§5.23・§6.23(`requirements/left-toolbar.md`)/ 機能設計 §23(`functional-design/left-toolbar.md`)/ 詳細設計 §24(`detailed-design/left-toolbar.md`)/ UT-3200〜3299・UT-W1900〜W1999(`test-unit/left-toolbar.yml`)/ FT-1800〜1849(`test-functional/left-toolbar.yml`)。並行の右パネルの POI ツール(sv-poitools)が右ツールバーの次の番号(§3.22・§22・REQ-350 帯など)を使えるよう 1 つ空けた。
