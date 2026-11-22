---
id: 20261115-site-vantage-project-explorer-row-actions
type: feature-modify
title: SiteVantage — プロジェクトエクスプローラーの行にアイコンボタンを付け、⋯ メニューにアイコンを付ける(mmview2 の pexp-rework-03・04)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — プロジェクトエクスプローラーの行にアイコンボタンを付け、⋯ メニューにアイコンを付ける(mmview2 の pexp-rework-03・04)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

mmview2 の pexp-rework-03(0e3df5fb2、直し 46759afaf)と 04(6fd7561ab)、aria の直し 62aa08ea3。前提: [20261115-site-vantage-project-explorer-selection-sync](../done/20261115-site-vantage-project-explorer-selection-sync.md)。

- 行にアイコンボタン(22 px)を付ける。3D モデルは表示・ロック・ジャンプと ⋯ に属性編集。スペースクリアは除去 ON/OFF・形状の表示・ジャンプと ⋯ に編集。視点(ビュープリセット相当)は再現・編集。書けない人にはロックと編集を出さない(site-vantage に権限の別が無ければ常に出す)。計測は表示。
- ⋯ の全項目の先頭に 16 px のアイコン(`aria-hidden`)。削除と外すは赤。
- 目の `aria-pressed` は「表示中 = 真」。
- 各機能の口は既にある(`model3d-scene.service.ts` の setVisible/setLocked、`hide-volume.service.ts` の setEnabled/outlined/focus、`measure.service.ts` の setVisible)。3D モデルの一覧の `model3d-row.ts` の形を使い回す。

変える所: `app/project-explorer.ts`(行の描画とメニュー)、アイコンの部品(`model3d-icon.ts` に倣う)、`project-ports.ts`・`project.service.ts`。文書は機能設計 §63.3.1・§63.3.2・§63.4・UI 図(`ui/project-explorer.drawio` と PNG)と対の試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
- [x] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [x] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

`flow:` を決めたら、下の 2 列のうち**選んだほうだけを残す**(もう一方の列と見出しは削除する)。要件・機能設計層を変えないタスクは 3a のまま(順序の違いが無い)。

### 3b. `flow: impl-first`(実装・実物レビューの後に試験仕様を直す)

- [x] 1. 影響層の設計を修正（要件・機能設計層は**壁打ちして決める**対話フェーズ）
- [x] 2. 人間が設計変更を承認(Codex の上流レビューは通さない)
- [x] 3. 詳細設計 + 単体試験仕様を修正(詳細設計層に変更がある場合)
- [x] 4. 実装 → 単体試験
- [x] 5. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し → 確定
- [x] 6. 総合・機能試験仕様を修正(**正は設計書、実装を根拠にしない**)
- [x] 7. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映 ※**要件層を変更した場合のみ**(機能試験仕様はレビューしない)
- [x] 8. 該当層の試験を再実施・デバッグ(修正した層の試験は必ず、影響範囲も確認)

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first(論点が行のボタンとメニューの見た目・置き場の UI のため。指示書の方針)
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。ID の割り当ては REQ-1150・AC-1730〜AC-1733・UT-8911〜UT-8924(UT-8925〜UT-8940 は予備)・FT-4925〜FT-4927。
  - 行のボタンは mmview2 の pexp-rework-03 に合わせる: 3D モデルは表示・ロック / アンロック・ジャンプと「⋮」の先頭に属性編集…、領域削除は除去 ON / OFF・形状の表示・ジャンプと「⋮」の先頭に編集、ビュープリセットは再現・編集、計測は表示・ジャンプ(タスク本文の「計測は表示」に mmview2 の計測のジャンプを足した)。22 × 22 px・間隔 2 px、札と「⋮」のあいだ。参照切れの行には出さない。
  - 出す条件は各機能の一覧の行と同じ: ロックは表示中で書ける配置だけ、属性編集…は書ける配置だけ(SiteVantage に IVION の権限が無いので、保存先に書けるか `placementsWritable` と記録の `writable` で見る。領域削除・ビュープリセットの編集はいつも出す)。押せない条件も一覧と同じ(読み込み中・競合・書き込み中・直している立体・保存中)。
  - 3D モデルのジャンプは一覧の行のダブルクリックと同じ(選んで視点を寄せる)。領域削除のジャンプは一覧のダブルクリックと同じ `viewVolume`。計測のジャンプは「見る」の `fit` で、選ばない(mmview2 の計測のジャンプが選ばずに POI へ移るのに合わせた)。
  - 属性編集・編集の出る場所: SiteVantage にツリーの下の操作パネル(mmview2 §2.13)が無いので、属性編集…は一覧と同じ配置ダイアログを区画の部品から開き(右パネルは替えない)、領域削除とビュープリセットの編集は右パネルのその機能の区画を出して一覧の行の編集と同じく始める。
  - 「⋮」のメニューの全項目に 16 px の飾りの絵(`aria-hidden`)を置き、文字との間 8 px、外す・削除は赤(mmview2 の pexp-rework-04 §2.4.9)。SiteVantage の項目(開く・名前を変える・フォルダを作る・アイテムを足す・今の視点を足す・取り込み先にする・上へ・下へ)の絵は mmview2 の図形を写し、無いもの(今の視点を足す・上へ・下へ)は本機能で描いた。
  - 目の `aria-pressed` は表示中 = 真(62aa08ea3)。除去・形状の表示のトグルも入り = 真。ロックは一覧の行と同じく `aria-pressed` を付けず、アンロック中をアクセント色にする。
  - 行のボタンと「⋮」の上のダブルクリックは行のダブルクリックに数えない(mmview2 の `isRowDblclickIgnored`)。領域削除の行のダブルクリックは mmview2 のジャンプでなく、SiteVantage の「開く」(全種類のダブルクリックを開くにそろえる)のまま。
  - 取り込まないもの: mmview2 の改修 06(ノードの「すべて表示」「すべて非表示」・POI のピンの表示の切り替え)・POI の行の「開く」のボタン・ツリーの下の操作パネル・各機能のパネルを開かずに一覧を読む `load()`(46759afaf。SiteVantage の各機能の一覧はサイトを開いたときに読むため要らない)。要件 §6.63 と機能設計 §63.10 に書いた。
  - SiteVantage の「⋮」の字形(縦の 3 点)はそのまま。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の「63. プロジェクトエクスプローラー」の各パーツの節から引いた。要件 `requirements/project-explorer.md`(REQ-1150 と AC-1730〜AC-1733 を新設、§6.63 の持ち込まないものに 3 つ足した)。機能設計 `functional-design/project-explorer.md`(冒頭・§63.1・§63.2・§63.3.1・§63.3.2(メニューの絵の表)・§63.3.3・§63.3.4 新設・§63.9・§63.10・§63.11)と図 `ui/project-explorer.drawio` / `.png`(行のボタンとメニューの絵、凡例 ⑥⑦)。詳細設計 `detailed-design/project-explorer.md`(冒頭・§63.1・§63.5・§63.5.3 新設・§63.6・§63.7・§63.7.1・§63.7.3 新設・§63.8・§63.9・§63.10)。単体試験仕様 `test-unit/project-explorer-row-actions.yml`(新規、UT-8911〜UT-8924)と `test-unit.yml` の meta.parts。機能試験仕様 `test-functional/project-explorer.yml`(手順 PI と FT-4925〜FT-4927)と `test-functional.yml`・`test-functional.md` の索引。README §2 に 1 行。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る総合試験は REQ-1150・AC-1730〜AC-1733 の ST(未起こし。要件の対応する総合試験は「未定(後回し)」)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 計測にもジャンプを出したこと、属性編集…を右パネルを替えずに区画から開くこと、領域削除・ビュープリセットの編集で右パネルの区画を出すこと、今の視点を足す・上へ・下へ・開くの絵の形、狭い幅(220 px)で 3 つのボタンと「⋮」が並ぶ見え方(名前と種類の文字が先に縮む。E2E の見本の画面では 320 px の左パネルで種類の文字「3D モデル」まで見えている)。確定日: 2026-11-22(推奨で確定)。
- 主な実装(ファイル・コミット): `site-vantage/src/renderer/services/project-row-ops.ts`(新規。`ProjectRowState`・`projectRowOps`・`projectMenuHead`・`itemMenuEntries`・`nodeMenuEntries`・`PROJECT_MENU_ITEMS`・`isRowDblclickIgnored`)、`project-ports.ts`(`ProjectRowDeps`・`ProjectRowPort`・`projectRowPort`)、`project.service.ts`(`rows` の依存と `rowState`・`rowOps`・`menuHead`・`runOp`)、`app/project-icons.ts`(新規 `PROJECT_ICONS`)、`app/project-explorer.ts`(行の `.ops` のボタン、メニューを並びの `@for` と絵で描く、属性編集の `sv-place-dialog`、ダブルクリックの除外)、`app.config.ts`(`rows: projectRowPort(...)`)、i18n(`project.cmd.attributes`・`project.op.show`・`jump`・`restore`)。テスト `test/renderer/services/project-row-ops.test.ts`(新規)と `test/renderer/app/project-explorer-sources.test.ts`(UT-6941 の照合を並びの形へ)、E2E `e2e/project-explorer-row-actions.spec.ts`(新規)。コミットはこの worktree のブランチ。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): UT-6941 はメニューの項目のテスト ID を原文の固定の文字から並び(`project-cmd-' + e.id`)へ変えたので、照合を並びの表 `PROJECT_MENU_ITEMS` へ改めて再実施した(pass。仕様の文は変わらない)。メニューの項目を押す既存の E2E(FT-4500〜FT-4505)は `project-cmd-<ID>` のテスト ID が同じなので影響しない見込みで、確かめのため e2e/project-explorer.spec.ts も流した(結果は下)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体 2026-11-22 / worktree の devcontainer、vitest / — / 新設 14 件(UT-8911〜UT-8924)と改めた UT-6941 が pass。全件は 518 ファイル 7,923 件で fail 4 件(既知の UT-2394・UT-2784・UT-6864・UT-7486 だけ)。typecheck 通過。機能(E2E) 2026-11-22 / ローカルの Electron(`node scripts/build.ts --production --test-hooks`)+ 偽 IVION(Alpha 現場・Measure 棟)/ SwiftShader / 新設 3 件(FT-4925〜FT-4927)pass。確かめに流した e2e/project-explorer.spec.ts は FT-4500〜FT-4504 が pass、FT-4505 が fail(視点の判定の補助 judgeHW がスペースクリアの版 2 の局所の頂点をサイト座標として読む古さ。本タスクと無関係で、ダブルクリックで開くなどの硬い期待は満たす)。合計 pass 8 / fail 1 / blocked 0。FT-4927 の 1 回目は spec が aria-disabled のボタンを click で押して時間切れになったので、dispatchEvent に直して流し直した。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(後回しの方針で ST を起こしていない)。E2E の全件回帰(方針で行わない)。狭い幅の見え方と行のボタンの押せない状態の描き(薄く描く)の目視は E2E の画面の写しの 1 枚だけで、ダークテーマは見ていない。
- ドキュメント量: `lint_docs.py` の結果は error 14(既知のサイズ超過 14 件のまま。新たに上限を超えたファイルは無い)・warning 1(既知の W007)。機能フォルダの増分は約 43 KB(本文の増分 約 30 KB と新しい単体試験パーツ 13.5 KB。結果ファイル・INDEX を除く)。増えた理由は行の操作の新しい節(機能設計 §63.3.4 の 2 表・詳細設計 §63.5.3 と §63.7.3)と、単体 14 件・機能 3 件の仕様。
- 積み残し・派生タスク: E2E の補助 `e2e/support/hide-volume.ts` の `judgeHW`・`hideRows` をスペースクリアの版 2(origin と向き + 局所の頂点)に合わせて直す(FT-4505 と hide-volume-2・hide-volume-4 の視点の判定。結果ファイルの共通原因の末尾)。総合試験仕様(REQ-1150・AC-1730〜AC-1733)と Codex のレビュー(後回し)。mmview2 の改修 06(ノードの「すべて表示」「すべて非表示」・POI のピンの表示)は todo の [20261115-site-vantage-project-explorer-show-hide-all](../done/20261115-site-vantage-project-explorer-show-hide-all.md) で扱う(要件 §6.63・機能設計 §63.10 の「持たない」はそのタスクで改める)。
