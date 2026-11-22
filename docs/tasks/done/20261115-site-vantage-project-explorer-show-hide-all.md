---
id: 20261115-site-vantage-project-explorer-show-hide-all
type: feature-modify
title: SiteVantage — プロジェクトエクスプローラーに「すべて表示 / すべて非表示」と POI の目のボタンを足す(mmview2 の pexp-rework-06)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — プロジェクトエクスプローラーに「すべて表示 / すべて非表示」と POI の目のボタンを足す(mmview2 の pexp-rework-06)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

mmview2 の pexp-rework-06(6fd7561ab)。前提: [20261115-site-vantage-project-explorer-row-actions](../done/20261115-site-vantage-project-explorer-row-actions.md)。

- フォルダの ⋯ とプロジェクトのコマンドバーに「すべて表示 / すべて非表示」。対象はモデル・スペースクリアの除去・計測・POI のピン。POI の行に目のボタン。スペースクリアの除去は 64 個まで(mmview2 の上限にそろえる)。

変える所: `services/project.service.ts`(下のノードは `subtree` で集める)、`project-ports.ts`、`poi.service.ts`(`setShown` の上に画面だけの隠した POI の集合)、`app/project-explorer.ts`。文書は機能設計 §63.3 と対の試験仕様。

取り込まないもの: 搬入経路・ツアー・共有計測(site-vantage に無い種類)。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正(総合試験仕様は後回し)
- [x] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [x] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first(論点が入口の置き場・知らせ・POI の行の目の UI のため。指示書の方針)
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。ID の割り当ては REQ-1165・REQ-1166(REQ-1167〜REQ-1169 は予備)・AC-1760〜AC-1763・UT-9001〜UT-9016(UT-9017〜UT-9030 は予備)・FT-4955〜FT-4957。
  - 意味と対象は mmview2 の pexp-rework-06(6fd7561ab。機能設計 §2.14)に合わせる: 3D モデルは表示、領域削除は「すべて表示」で除去を有効・「すべて非表示」で無効(形状の表示は変えない)、計測は表示、POI はピン。ビュープリセット・前の版の視点・体積の記録・関連プロジェクトと参照切れは対象外。結果は行ごとの切り替えと同じ口を通す。
  - 入口: フォルダの「⋮」の「下へ」と「削除」のあいだに「すべて表示」「すべて非表示」(mmview2 は「移動…」と「削除」のあいだ。SiteVantage に移動が無いので削除の直前)。選んだプロジェクトは、mmview2 のコマンドバーの代わりにプロジェクトの行のドロップダウンと「⋮」のあいだに目と斜線の目の絵のボタン(22 × 22 px)。プロジェクトの「⋮」には足さない(mmview2 と同じくボタンだけ)。
  - 失敗の数え方と上限は mmview2 に合わせる: 押せない状態(3D モデルの読み込み中・競合、直している立体)と、一覧を読む前の 3D モデル・計測と、表示にしても表示にならなかった 3D モデルを失敗に数える。一覧に無い領域削除は数えない(参照切れを示さない種類)。除去の上限は既存の 64(HIDE_VOLUME_LIMITS.maxEnabled。mmview2 と同じ値なので変えていない)で、ツリーの表示の順で先のものから有効にし、残りは失敗に数えない。
  - 進み方は SiteVantage に合わせて 1 か所だけ変えた: 領域削除と計測をその場で合わせ(領域削除は 1 回の保存にまとめる)、3D モデルだけを表示の順に 1 件ずつ待つ。結果は mmview2 の 1 件ずつと同じ(機能設計 §63.10)。
  - 知らせは区画の帯の下の専用の行(project-bulk-notice。「×」で消せる)に、mmview2 と同じ文(処理中の「まとめて切り替えています(n / total)」・失敗の数・スペースクリアの上限の文、両方なら続ける)。処理中は入口を押せない(ボタンは aria-disabled、メニューの項目は disabled)。行ごとの操作は処理中も使える。サイトが替わったら残りを捨てて知らせない。
  - POI のピン: 隠した集合は PoiService.hiddenIds(タスク本文の「setShown の上に画面だけの隠した POI の集合」)。表示の木の判定と重ねて 3D 表示と 2D フロアマップの印から除く。保存せず、サイトの切り替えで空。文書が替わったら、どのノードにも入っていない POI を集合から外す(mmview2 の刈り込みと同じ。刈り込みは ProjectService の #apply)。行の目は 22 px の目 / 斜線の目、aria-pressed = 出している、文言「ピンを隠す」/「ピンを表示」。
  - 要件 §6.63 と機能設計 §63.10 の「持たない」から、ノードの「すべて表示」「すべて非表示」と POI のピンの表示を外した(POI の行の開くのボタンは持たないまま)。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の「63. プロジェクトエクスプローラー」の各パーツの節から引いた。要件 `requirements/project-explorer.md`(REQ-1150 の POI の箇条、REQ-1165・REQ-1166 と AC-1760〜AC-1763 を新設、§6.63)。機能設計 `functional-design/project-explorer.md`(冒頭・§63.1・§63.3・§63.3.2・§63.3.4・§63.3.5 新設・§63.9・§63.10・§63.11)と図 `ui/project-explorer.drawio` / `.png`(プロジェクトの行の目と斜線の目、POI の行の目、凡例 ③⑥)。詳細設計 `detailed-design/project-explorer.md`(冒頭・§63.1・§63.4・§63.5・§63.5.3・§63.5.4 新設・§63.6・§63.7・§63.7.3 の絵の段落を短くした・§63.8・§63.9・§63.10)と `detailed-design/poi-tree.md` §33.5 に 1 行。単体試験仕様 `test-unit/project-explorer-bulk.yml`(新規、UT-9001〜UT-9016)と `test-unit.yml` の meta.parts、`test-unit/project-explorer-row-actions.yml` の UT-8916 の題。機能試験仕様 `test-functional/project-explorer.yml`(手順 PP と FT-4955〜FT-4957)と `test-functional.yml`・`test-functional.md` の索引。README §2 に 1 行。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る総合試験は REQ-1165・REQ-1166・AC-1760〜AC-1763 の ST(未起こし。要件の対応する総合試験は「未定(後回し)」)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: プロジェクトの入口をドロップダウンと「⋮」のあいだの絵のボタンにしたこと(220 px の最小幅でドロップダウンが縮む見え方は見ていない)、フォルダの「⋮」の項目の位置(削除の直前)、領域削除と計測を先にその場で合わせて 3D モデルだけを待つ進み方、知らせの行を「×」で消せるようにしたこと、POI の行の目を POI の一覧にある POI にだけ出すこと。確定日: 2026-11-22(推奨で確定)。
- 主な実装(ファイル・コミット): `site-vantage/src/renderer/services/project-bulk.ts`(新規。collectBulkTargets・judgeBulkItem・nextHiddenPois・pruneHiddenPois・bulkEndNotice)、`src/shared/project-tree.ts`(subtreeItems)、`project-ports.ts`(ProjectRowDeps.poi と POI の state・run の pin、ProjectBulkDeps・ProjectBulkPort・projectBulkPort)、`project-row-ops.ts`(ProjectRowState の poi、op の pin、メニューの showAll・hideAll と nodeMenuEntries の bulk)、`project.service.ts`(deps.bulk、bulkRunning・bulkNotice、runBulk、#apply の刈り込み、siteChanged で知らせを消す)、`poi.service.ts`(hiddenIds・setHidden、shownPois と印の列から除く、#advance で空)、`app/project-explorer.ts`(project-show-all・project-hide-all、project-bulk-notice、メニューの showAll・hideAll)、`app.config.ts`(rows の poi、bulk: projectBulkPort)、i18n(project.showAll・hideAll・bulkProgress・bulkFailed・op.hidePin・op.showPin)。テスト `test/renderer/services/project-bulk.test.ts`(新規)と `project-row-ops.test.ts`(UT-8916 の期待と偽の口に poi)、E2E `e2e/project-explorer-show-hide-all.spec.ts`(新規)。コミットはこの worktree のブランチ。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): UT-8916 はフォルダの並びに showAll・hideAll が入ったので期待と題を改めて再実施した(pass)。project-row-ops.test.ts の偽の ProjectRowDeps に poi の口を足した(UT-8918・UT-8919 の期待は変えていない)。フォルダとプロジェクトの「⋮」の並びを読む既存の E2E(FT-4926 のプロジェクトの並びは不変)を確かめるため e2e/project-explorer-row-actions.spec.ts も流した(結果は下)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体 2026-11-22 / worktree の devcontainer、vitest / — / 新設 16 件(UT-9001〜UT-9016)と改めた UT-8916 が pass。全件は 521 ファイル 7,949 件で fail 3 件: 既知の UT-2394・UT-2784 と、UT-2477 d(mesh-tiled の tiled-service.test.ts。全件の負荷の下での時間の race で、そのファイルだけを流し直すと 53 件 pass。本タスクと無関係)。typecheck 通過。機能(E2E) 2026-11-22 / ローカルの Electron(`node scripts/build.ts --production --test-hooks`)+ 偽 IVION(Alpha 現場・Measure 棟)/ SwiftShader / 新設 3 件(FT-4955〜FT-4957)と確かめに流した FT-4925〜FT-4927 の計 6 件がすべて 1 回目で pass(fail 0・blocked 0)。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(後回しの方針で ST を起こしていない)。E2E の全件回帰(方針で行わない)。2D フロアマップの印から隠れることは単体(UT-9015 の shownPois)だけで見て、E2E では 3D 表示の印(口 PM)だけを見た。3D モデルの読み込みの失敗・領域削除の上限・処理中の知らせの表示は単体だけで見た(E2E の見本は終わった後の知らせの消え方だけ)。ダークテーマと最小幅の見え方は見ていない。
- ドキュメント量: `lint_docs.py` の結果は error 14(既知のサイズ超過 14 件のまま。新たに上限を超えたファイルは無い。detailed-design/project-explorer.md は 50.7 KB で上限 50 KB に近いので、§63.7.3 の絵の段落を短くした)・warning 1(既知の W007)。機能フォルダの増分は約 36 KB(本文の増分 約 16 KB、新しい単体試験パーツ 13.6 KB、機能試験 6.2 KB。結果ファイル・INDEX を除く)。増えた理由はまとめての切り替えの新しい節(機能設計 §63.3.5 の 2 表と箇条・詳細設計 §63.5.4)と、単体 16 件・機能 3 件の仕様。
- 積み残し・派生タスク: 総合試験仕様(REQ-1165・REQ-1166・AC-1760〜AC-1763)と Codex のレビュー(後回し)。detailed-design/project-explorer.md が 50 KB の上限の手前(50.7 KB)なので、次にこの節を足すタスクは §63 の詳細設計を削るか(規約 §5.3)、パーツを分ける判断が要る。
