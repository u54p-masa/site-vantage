---
id: 20261107-site-vantage-view-menu-button
type: feature-modify
title: SiteVantage — 中央パネルの帯の視点の操作を 1 つのアイコンボタンとパネルにまとめ、ドールハウスを表示設定のパネルへ移す
feature: site-vantage
target: site-vantage/src/renderer/app/{viewport,view-toolbar,view-ops-menu,hover-menu,display-panel,display-popover}.ts、i18n、docs/features/site-vantage/{requirements,functional-design,detailed-design,test-unit}
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「この視点の操作は、１個のアイコンボタンにして、マウスホバー(100ms)又はクリックでパネルを開いて、これらを選べるようにして。ボタンはアイコン+文字(下に)にして解かり易くして。あと、トップ、ボトム、サイドにロック中はそのアイコンを表示して。それ以外は視点の操作を表すようなアイコンにして」「ドールハウス表示は 設定パネルのエッジの強調の上にいれて、アイコンボタンはなしにして」"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — 帯の視点の操作を 1 つのボタンとパネルに

## 1. 要望

- 中央パネルの 3D 表示のペインの上部の帯に並ぶ視点の操作のボタンを、1 つのアイコンボタンにまとめる。ボタンにマウスを乗せて 100 ms 経つか、押すとパネルを開き、そこで選ぶ。
- パネルの選択肢はアイコンの下に文字を出して分かりやすくする。
- トップ・ボトム・サイドのビューの固定の間は、ボタンにその固定のアイコンを出す。それ以外は視点の操作を表すアイコンにする。
- ドールハウス表示は帯のアイコンボタンをやめ、表示設定のパネル(帯の「⋯」)の「エッジの強調」の上に入れる。

## 2. 前提・判断

- 対象の範囲: スクリーンショットの「立方体の絵のボタン 4 つの群・鍵の絵のボタン 3 つの群・フィット」は帯の右寄せの並び(向きのボタン 4 つ → 固定のボタン 3 つ → 全体を表示)と読める(向きのアイコンは立方体の線画、固定は立方体と錠前)。依頼の文(呼び手の作業の指示)はオービット・平行投影・クロップと固定の 3 つを挙げていたため、両方を満たすよう、オービット・平行投影・クロップ(カメラの段)、向き 4 つ(向きの段)、固定 3 つ(固定の段)をすべて 1 つのパネルにまとめた。全体を表示は帯に残した。向きを帯に戻す必要があれば `viewOps` から向きの段を外し、帯に組を戻すだけで済む。
- 副ペイン(`ViewToolbar`)の帯にも同じ群(オービット・平行投影・クロップの当て方 2 つ・向き・固定)があるので、同じ部品 `ViewOpsMenu` でそろえた(クロップだけは当て方の 2 つの選択肢)。
- ドールハウスの行は、`DisplayPanel` が `DollhouseService` を inject するのではなく、入力 `dollhouse: DollhouseRow | null` と出力 `dollhouseChange` で受け渡す。副ペインのドールハウスはそのペインの `view.dollhouse` で、プライマリの `DollhouseService` と別の状態だから(同じサービスを読むと副ペインの「⋯」がプライマリの状態を示してしまう)。右パネルの「表示」の区画(`primary-display-panel.ts`)は入力を渡さず行を出さない(パネルの行は帯の「⋯」に限る)。
- 選択肢のテスト ID は今までの帯のボタンと同じ(`view-orbit`・`view-projection`・`view-crop`・`view-orient-<向き>`・`view-lock-<種類>`、副ペインは `pane-<位置>-` を前に付ける)。表示設定のパネルの `view-dollhouse-toggle` はパネルの他の項目と同じく前置きを付けない(副ペインもポップオーバー `pane-<位置>-view-display-panel` の中で区別する)。
- 開閉: ホバーで開いたときは、ボタンとパネルの両方から離れて 200 ms で閉じる。押して開いたとき(ホバーで開いた後に押したときも)は固定し、もう一度押す・外を押す・Escape で閉じる。選択肢を押してもパネルは閉じない(続けて選べる)。開閉は DOM を持たない `HoverMenu`(時計の口を差し替えられる)に切り出して単体試験にした。
- 短い名前の鍵 `view.ops.*`(視点の操作・カメラ・平行投影・トップ・ボトム・サイド・バード・トップ固定・ボトム固定・サイド固定・個別クロップ・連動クロップ)と `view.dollhouseDisplay`(ドールハウス表示)を ja / en に足した。オービット・クロップの下の名前は既存の `view.orbit`・`settings.crop`。
- 要件は帯の形を決めていた(REQ-970 の「固定のボタンの組」、REQ-802 の「右上の向きのボタン」、投影の「点群の表示の道具の組のボタン」、ドールハウスの「入切のボタン」)ので、置き場の記述だけを直した。
- E2E の実行・spec の直し(`view-dollhouse-toggle`・`view-orbit`・`view-orient-*`・`view-lock-*` などを押す前にパネルを開く)・UI 画像の撮り直し・機能試験 / 総合試験の仕様の更新は、ユーザー指示で後でまとめて行う(2026-11-07)。図(`ui/projection.png`・`ui/view-lock.png`・`ui/crop-view.png`)は 2026-11-07 より前の帯の形のままである旨を本文に書いた。

## 3. 変更

- 要件: REQ-970(view-lock)・REQ-802 と §3.45 の前文(crop-view)・§3.53 の切り替え(projection)・REQ-959 の前文(center-layout)・ドールハウスの切り替え(s03-features)・AC-140 / AC-141(s05)の置き場の記述。
- 機能設計: §58.15(視点の操作のボタンとパネル)を新設。§58.14 の帯、§58.11 の対応関係、§11.3・§11.4(ドールハウス・オービット)、§53.4(平行投影)、§9.3(クロップ)、§60.3(固定)、§45.3 の説明と UI(向き)、§20.2(帯の左の組)、§47.2 の並び(7 にドールハウス表示を足した)。
- 詳細設計: §58.17(`HoverMenu`・`ViewOpsMenu`・段の組み立て・プライマリと副ペインの段)を新設。§58.1 のファイル構成、§58.13 の対象、§58.14 の対応関係、§58.16 の帯の並び、§12.7.3(dollhouse)、§60.5(view-lock)、crop-view の向きとオービット、§53.10(projection)、§47.6 の `DisplayPanel`。
- コード: `hover-menu.ts`・`view-ops-menu.ts` を足した。`viewport.ts` と `view-toolbar.ts` の帯からドールハウス・オービット・平行投影・クロップ・向き・固定のボタンを除いて `<sv-view-ops-menu>` を置き、`display-panel.ts`・`display-popover.ts` にドールハウスの行の入出力を足した。
- 単体試験: UT-6548(開閉と段の組み立て)・UT-6549(視点の操作の原文と辞書)を足し、UT-6537・UT-6544・UT-6711・UT-5730・UT-6314・UT-3030 を直した。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts` が通る。
- `npx vitest run` で関係する test ファイル(`view-ops-menu`・`center-layout-sources`・`view-lock-sources`・`crop-orient-sources`・`projection`・`right-split-sources`・`app-sources`)が通る。
- 文書の検査(`check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_spec_source_paths`・`check_unit_test_ids`)が exit 0。
