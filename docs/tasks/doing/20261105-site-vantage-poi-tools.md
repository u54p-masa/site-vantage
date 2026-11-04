---
id: 20261105-site-vantage-poi-tools
type: feature-modify
title: SiteVantage — 右パネルに mmview2 の POIツール相当の区画を足す
feature: site-vantage
target: site-vantage/(main の IVION の POI の読み書き・ファイルの口、renderer の右パネルの POI の区画とダイアログ、E2E の支え)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「いまのPOIの一覧は削除して、mmview2のPOIツール相当を右パネルに足してください。」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 右パネルに POIツールを足す(機能の修正・改造)

## 1. やりたいこと

mmview2 の POIツール(docs/features/poi-tools。POI 一覧・位置登録モード・xlsx インポート・xlsx エクスポート・POIリンク書出し・POI一括編集の 6 区分)に相当するものを、SiteVantage の右パネルの POI の区画に足す。左パネルの POI 一覧(sv-poi-list)の削除と左ツールバーへの作り変えは別の担当(site-vantage-left-toolbar)が行う。作業は `site-vantage-poi-tools` ブランチ(worktree `.claude/worktrees/sv-poitools`)で行う。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- いまの POI の一覧は削除して、mmview2 の POIツール相当を右パネルに足す。

オーケストレータが置いた前提:

- mmview2 の 6 区分を移す。IVION SDK 頼みの部分(画面のクリックで位置を取る等)は SiteVantage 自前の 3D ビューでの拾い方に置き換える。移す / 省くの判断は設計書に表で書く。
- IVION から読む部分は本物の IVION(kke、dev-site-vantage)で応答の形を確かめる。本物は読み取りだけで、POI の作成・更新・削除は本物へ投げない。書き込みの形は mmview2 のコードと既存の資料から決め、偽 IVION で試す。設計書に「書き込みは本物で未確認」と書く。
- 認証は今の方式(mandate)のまま。ja / en・ダーク / ライト。
- 正常系の基本だけを試す。総合試験仕様・Codex レビュー・負荷・異常系は後回し。
- 追加指示(2026-11-05): 設定パネルの「POI を表示」(showPois)を POI の区画へ移し、設定パネルから外す(他の項目は site-vantage-right-split の担当)。right-sections.ts・right-panel.ts の変更は POI の区画まわりの最小限にする。
- 進め方: POI 一覧(右パネル版)・xlsx エクスポート・POIリンク書出しを先に仕上げてコミットし、続けて位置登録・xlsx インポート・一括編集へ進む。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 本物の IVION(kke)で読み取りの応答の形を確かめる
- [ ] 2. 要件・機能設計・詳細設計
- [ ] 3. 単体試験仕様と正常系の機能試験仕様
- [ ] 4. 実装(前半: 一覧・エクスポート・POIリンク書出し)→ 単体試験 → コミット
- [ ] 5. 実装(後半: 位置登録・インポート・一括編集)→ 単体試験 → コミット
- [ ] 6. E2E(偽 IVION)と本物の確かめ(kke、読み取りだけ)
- [ ] 7. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。画面の見え方と操作感を実物で判断するため。
- 番号の帯(並行の sv-ltoolbar・sv-rsplit を避けて離した): REQ-400〜REQ-449 / AC-800〜AC-869 / 要件・機能設計・詳細設計の §26(`requirements/poi-tools.md`・`functional-design/poi-tools.md`・`detailed-design/poi-tools.md`)/ UT-3400〜UT-3499・UT-W2000〜UT-W2099(`test-unit/poi-tools.yml`)/ FT-1900〜FT-1949(`test-functional/poi-tools.yml`)。
