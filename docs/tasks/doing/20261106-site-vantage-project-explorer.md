---
id: 20261106-site-vantage-project-explorer
type: feature-add
title: SiteVantage — プロジェクトエクスプローラー(プロジェクト・フォルダのツリーでアイテムを整理する)を mmview2 から移植する
feature: site-vantage
target: site-vantage/(main の保存、renderer の左パネルの区画とツリー、各機能からの取り込み、E2E の支え)
status: doing
created: 2026-11-06
issue: "2026-11-06 のユーザー指示「クリアスペース、とプロジェクトエクスプローラの機能も mmview2 から移植してください」「可能な限り並列で」"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — プロジェクトエクスプローラーの移植(機能の追加)

## 1. やりたいこと

mmview2 のプロジェクトエクスプローラー(docs/features の `project-explorer`: 点検・改修のような一塊の仕事を「プロジェクト」とし、その下の「フォルダ」のツリーに POI・3D モデル・領域削除(スペースクリア)・ビュープリセット・計測・他のサイトの関連プロジェクトへのリンク(アイテム)を集めて、あとから探せるようにする。取り込み先を指定すると新規アイテムが自動で入る)を SiteVantage に移植する。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- プロジェクトエクスプローラーを mmview2 から移植する。

オーケストレータが置いた前提:

- 移植元の要件・機能設計(`docs/features/project-explorer/`)を正とし、保存先だけ SiteVantage に合わせる: mmview2 はプロジェクト・フォルダを 1 件ずつ POI にして IVION に保存するが、SiteVantage はインスタンス・サイトごとのローカルの保存(メインの `project-store.ts`。計測の `measure-store.ts`・体積の `volume-store.ts` と同じ作法の JSON)にする。IVION の POI には書かない。
- アイテムの種類と参照先: POI(IVION の POI の ID)、3D モデル(配置の ID。機能 model3d)、領域削除(スペースクリアの立体の ID。機能 hide-volume。並行して作っているので、ID の形は `string` とだけ決めて結合は後で)、ビュープリセット(視点の保存。SiteVantage に対応物が無ければ、このタスクで「視点(位置・向き・投影・ナビゲーションの種類)の保存」をアイテムとして持つ)、計測(計測の ID。機能 measure・volume)、他のサイトの関連プロジェクト(インスタンス ID・サイト ID・プロジェクト ID のリンク。開くとそのサイトへ移る)。
- 画面: 左パネルに新しい区画「プロジェクト」(左ツールバーのボタンを足す。機能 left-toolbar の区画の表に 1 行)。ツリー(プロジェクト → フォルダ → アイテム)、追加・改名・削除・並べ替え(ドラッグは後回しでよい。上下のボタンで可)、アイテムをダブルクリックで開く(POI へ向く・モデルを選ぶ・立体を選ぶ・視点へ移る・計測を選ぶ・リンク先のサイトを開く)、「取り込み先」にフォルダを指定すると、その間に作った POI・3D モデル・立体・計測が自動で入る(各機能の作成の口から通知を受ける)。「画面から拾う」(mmview2 の仕様)は、表示中の POI・モデル・計測を一覧から選んで入れる形で移植する。
- 正常系の基本だけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は不要。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件・機能設計・詳細設計 — `requirements/project-explorer.md`、`functional-design/project-explorer.md`(新しい章番号)、`detailed-design/project-explorer.md`、UI イメージ `ui/project-explorer.drawio`/`.png`。移植元との差は機能設計の「移植元との対応」の表に書く
- [ ] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/project-explorer.yml`・`test-functional/project-explorer.yml`
- [ ] 3. 実装 → 単体試験(保存・IPC・ツリーの純関数・区画・各機能からの通知)
- [ ] 4. 正常系の E2E — 新規 `e2e/project-explorer.spec.ts`(偽 IVION。プロジェクトとフォルダを作り、取り込み先にして計測を 1 つ作るとツリーに入り、ダブルクリックで選ばれ、再起動後も残る)

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
