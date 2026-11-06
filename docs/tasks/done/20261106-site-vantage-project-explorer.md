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

- [x] 1. 要件・機能設計・詳細設計 — `requirements/project-explorer.md`、`functional-design/project-explorer.md`(新しい章番号)、`detailed-design/project-explorer.md`、UI イメージ `ui/project-explorer.drawio`/`.png`。移植元との差は機能設計の「移植元との対応」の表に書く
- [x] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/project-explorer.yml`・`test-functional/project-explorer.yml`
- [x] 3. 実装 → 単体試験(保存・IPC・ツリーの純関数・区画・各機能からの通知)
- [x] 4. 正常系の E2E — 新規 `e2e/project-explorer.spec.ts`(偽 IVION。プロジェクトとフォルダを作り、取り込み先にして計測を 1 つ作るとツリーに入り、ダブルクリックで選ばれ、再起動後も残る)

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
- 番号の帯: 要件 §3.63〜§6.63(REQ-1000〜REQ-1013・AC-1420〜AC-1427)、機能設計 §63・詳細設計 §63、単体 UT-6900〜UT-6944(帯は UT-6900〜UT-6949)、機能 FT-4500〜FT-4504(帯は FT-4500〜FT-4509)。UI イメージ `ui/project-explorer.drawio`/`.png`。
- 既存の章の改め: 機能設計 §23.3・§23.5(左ツールバーの表に 4 行目「プロジェクト」、サイトを開いていない間は押せない)、詳細設計 §24.2(`LEFT_SECTIONS` に `poi`・`project`)。左ツールバーの既存の単体 UT-3200・UT-3214・UT-3222・UT-3223・UT-4030 と機能 FT-1803 の期待値に `project` を足した。UT-175・UT-182 は口が増えた分を足した。
- 移植元との差は機能設計 §63.10 の表(保存はローカルの JSON、左パネル、ノードの場所・ピン・権限・ドラッグ・「実体も消す」・プロジェクトのアイテムのみ表示・各機能の行の「取り込み先へ」・搬入経路とツアーは持たない、ビュープリセットの代わりに視点、体積の記録を足した)。
- 決定(推奨案で進めた):
  - 保存は `userData/projects/<インスタンス ID>/<サイト ID>.json` の文書 1 つにまとめ、選んだプロジェクト・展開・取り込み先も同じ文書に持たせた(この PC の利用者は 1 人なので「見る人ごと」とサイトごとが一致する)。書きは計測と同じく全体を書き、送っている間の変更は最新の 1 つにまとめる。
  - 口は `project:get`・`project:put`・`project:peek` の 3 本を `project-ipc.ts` に分け(viewer-ipc と同じ形)、ipc.ts には `Backend.localSite`・`selectedInstanceId` とインスタンスの削除の 1 行だけを足した。
  - 各機能からの通知は、計測・配置・体積のサービスに `created` の signal を 1 本ずつ足し(計測は参照切れの判定のため `loaded` も)、app.config の effect で `ProjectService.notifyCreated` へ渡す形にした。POI は作成の口が ID を返さないので、POI の一覧の読み直しで増えた ID を新しく作ったものとみなす(機能設計 §63.12 に制約として書いた)。スペースクリアは `notifyCreated('hideVolume', id, name)` を呼べば入る枠だけ置き、開くは「未対応」の知らせにした。
  - 視点のアイテムは viewport.ts を触らずに読むため、`SiteService.attachView` が受ける controller の `navigator.camera` と `setLook` を `lookPort` として持たせた(viewport.ts は今のまま controller を渡している)。開くときは投影とカメラの種類を替えてから 2 フレーム待って視点を置く。
  - 関連プロジェクトの候補は同じインスタンスのサイトの一覧から選び、その PC に保存された文書から読む(`project:peek`)。開くと `SiteService.openSite` で移り、読み込んだ後にそのプロジェクトを選ぶ。
  - ドラッグ・「移動…」は持たず上下のボタンだけ(決定事項)。外す・削除は実体を消さない(誤操作の影響を小さくする)。フォルダの削除だけ確認を出す。
  - 自動で入れた・アイテムを足したら、入れた先のノードと祖先を展開する(`expandTo`。入ったものがすぐ見えるように。E2E で気づいて足した)。
  - 区画の文言は「プロジェクト / Projects」、種類の印は文字の絵柄(■●◆▧◎△▲⇢)にした。
- 実施: 単体(vitest)は test/shared・test/renderer と test/main の preload・ipc・project-store・project-ipc・measure-store・volume-store の 249 ファイル 3,120 件が pass(ipc.test.ts の UT-180 は全体の負荷で 5 秒を超えたが単独で pass)。`npm run typecheck` 通過。E2E は e2e/project-explorer.spec.ts(FT-4500〜FT-4504)が pass、回帰で left-toolbar.spec(期待値を直した後)・measure.spec・poi-tree.spec が pass。
- 要確認:
  - スペースクリアとの合流: 立体を作った所で `ProjectService.notifyCreated('hideVolume', id, name)` を呼び、`projectActions.open` に `hideVolume` の分岐(立体を選ぶ)を足し、`projectSources` の `nameOf`・`known`・`candidates` にスペースクリアの一覧を足す。推奨: スペースクリアのタスクの後に 1 本の小さなタスクで結ぶ。
  - POI の自動の取り込みは一覧の差で見るので、取り込み先がある間に他の人が IVION で作った POI も入りうる。推奨: 当面このまま(POIツールの書き込みが作った ID を返すようになったら、その ID だけに絞る)。
  - 視点のアイテムは平行投影・オービットの視点の戻し方を E2E で見ていない(透視・一人称だけ)。推奨: 実物レビューで確かめる。
  - 取り込み先の帯の道筋は長いと省略される(title で全文)。実物レビューで幅を見直す。
