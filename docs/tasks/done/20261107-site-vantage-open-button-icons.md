---
id: 20261107-site-vantage-open-button-icons
type: feature-modify
title: SiteVantage — 左パネルの開くボタンの絵柄を、サイトは開いたフォルダ・インスタンスはプラグにする
feature: site-vantage
target: site-vantage/src/renderer/app/site-list.ts、site-vantage/src/renderer/app/instance-panel.ts、docs/features/site-vantage/{functional-design,detailed-design}/left-select.md、test-unit/left-select.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「インスタンスを開くのアイコンはこれ(開く)ではなく『接続』を表すアイコンに変えて」「サイトを開くのアイコンも同じで」。両方とも箱から右上へ出る矢印で、別の窓で開く印に見えるため"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 左パネルの開くボタンの絵柄

## 1. やったこと

- 機能設計 §57.3・詳細設計 §57.6 の絵柄の決まりを、サイト(`site-open`)は「開く」を表す開いたフォルダ、インスタンス(`instance-open`)は「接続」を表すプラグ(2 本の刃・胴・コード)へ改めた。大きさ・描き方(16 × 16 の線画を 14 px、stroke 1.5)・置き場・title は変えない。
- 実装は 2 つの SVG の path を替えただけ。単体試験 UT-6405 に path の照合を足した。
- E2E は判定が変わらない(testid・操作・状態の判定は同じ)ので流し直さない。UI イメージ(`ui/left-select-*.png`)の撮り直し(`e2e/left-select.spec.ts` の見本)と、機能試験・総合試験の仕様の見直しは、ユーザー指示ですぐ実物を確かめるため後でまとめて行う(2026-11-07)。
