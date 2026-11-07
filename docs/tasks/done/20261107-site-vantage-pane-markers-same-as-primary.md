---
id: 20261107-site-vantage-pane-markers-same-as-primary
type: feature-modify
title: SiteVantage — 副ペインのロケーションマーカーをプライマリと同じ印で描き、遮蔽の入切をペインごとの表示設定にする
feature: site-vantage
target: site-vantage/src/renderer/{app/pane-3d,app/display-panel,app/primary-display-panel,app/viewport,view/view-engine,view/pano-view-controller,view/pano-discs}.ts、src/shared/pane-display.ts、docs/features/site-vantage/{functional-design,detailed-design}/{center-layout,cloud-settings,pano-map}.md、test-unit/center-layout.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「ロケーションマーカーはプライマリビューと同じ描画にして」「(遮蔽が全ペイン共通なのは)これはなぜ？ペイン毎に設定できるようにするのは困難？」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 副ペインのロケーションマーカーをプライマリと同じ印にする

## 1. やったこと

- 機能設計 §58.14・§47.2・§20.5.12 と詳細設計 §58.7(`SubViewFrame.marks`・`SubViewMarks`)・§58.16・§47.6・§21.4.16 の設定の置き場を改めた。
- 副ペインは 2D の楕円を描くのをやめ、`PanoViewController.subViewMarks()`(プライマリと同じ `PanoDiscs` のシーン)を `SubViewFrame.marks` に渡して 3D 表示に描かせる。`ViewEngine.#drawSubViews` は `marks.occlude` なら副ペインごとの `MarkComposite` の描画先へ点群を描き、色と寄せた深度を写してから印を深度の比較付きで描く(プライマリの遮蔽の合成と同じ)。違えば印を地なしで重ねる。
- `PanoViewController.#select` は印の入切(`show`)をグループの選びではなく `PanoDiscs.setGroups` の `visible` に写し(副ペインがプライマリで隠した印を描けるように)、`#targetAt` は入切が偽なら当たりを返さない。`PanoDiscs` に `visible`・`setVisible`。
- 遮蔽の入切 `markerOcclusion` を `PaneDisplay` の 9 項目めにし(`SharedDisplay` は `pointBudget` だけ)、表示設定のパネルの「※」を外した。プライマリは従来どおり AppSettings の同じ項目。
- 単体試験 UT-6542 を改め、UT-6545(原文)を足した。

## 2. 後で行うもの

- E2E(`e2e/center-layout.spec.ts` のペインの印の位置・`cloud-settings.spec.ts` の遮蔽の共通の確認)の直しと機能試験・総合試験の仕様の見直しは、ユーザー指示で後でまとめて行う(2026-11-07)。
- ペインのパノラマの表示では遮蔽を掛けない(奥行きの画像はプライマリのパノラマのものしか無い)。要るなら別のタスク。
