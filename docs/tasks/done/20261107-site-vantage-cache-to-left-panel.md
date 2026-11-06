---
id: 20261107-site-vantage-cache-to-left-panel
type: feature-modify
title: SiteVantage — キャッシュの区画を右パネルの下段から左パネルの節へ移す
feature: site-vantage
target: site-vantage/src/shared/{left,right}-sections.ts、src/renderer/app/{left-panel,right-panel,left-toolbar-layout,right-toolbar-layout,right-toolbar}.ts、i18n、docs/features/site-vantage/{functional-design,detailed-design}/{left-toolbar,right-toolbar,cache,cache-delete}.md
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「キャッシュのパネルは左パネルに移動して」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — キャッシュの区画を左パネルへ

## 1. やったこと

- 機能設計 §23.3・§23.5(左: 5 番目の節 `cache`、常に押せる)、§21.3・§21.8(右: 下段が空。空なら下段と区切りを描かず、畳みの計算の下段の高さは 0)、§7.10(左パネルの節)、§35(キャッシュの削除の区画の場所)と、詳細設計 §24.2・§24.3・§22.2・§22.3 を改めた。
- `LEFT_SECTIONS` に `cache` を足し、`RIGHT_SECTIONS` から除いた。覚えていた右の区画 `cache` は既定の区画(`display`)として読む(これまでの除いた区画と同じ扱い)。`<sv-cache-panel>` は左パネルの `left-section-cache` に置き、右パネルの `right-section-cache` を除いた。辞書は `leftToolbar.section.cache` を足し `rightToolbar.section.cache` を除いた。
- 単体試験(UT-3016・UT-3022・右の区画の設定の読み・左の節の列を見るもの)を直した。

## 2. 後で行うもの

- E2E(`e2e/right-toolbar.spec.ts` の `right-tool-cache`・`right-section-cache` を使うケース、キャッシュの各 spec の区画の開き方)の直しと機能試験・総合試験の仕様の見直しは、ユーザー指示で後でまとめて行う(2026-11-07)。
