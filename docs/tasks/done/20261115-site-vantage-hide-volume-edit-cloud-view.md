---
id: 20261115-site-vantage-hide-volume-edit-cloud-view
type: feature-modify
title: SiteVantage — スペースクリアの作成・編集中の点群の見せ方(領域内のみ描画・マゼンタのハイライト)を選べるようにする(mmview2 の pchv-ui-04)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — スペースクリアの作成・編集中の点群の見せ方(領域内のみ描画・マゼンタのハイライト)を選べるようにする(mmview2 の pchv-ui-04)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

mmview2 の pchv-ui-04(37cafc789、機能設計 §2.21)。前提: [20261115-site-vantage-hide-volume-orientation](../done/20261115-site-vantage-hide-volume-orientation.md)。

- 操作パネルの下段に「点群の表示」の区画を付け、チェックボックス 2 つで「クリア領域内の点群のみ描画」「マゼンタでハイライト」を選べる。入れた状態は覚えておく。パノラマ表示のときは押せない(site-vantage のパノラマに点群が描かれるかで決める)。
- 変える所: `view/cloud-material.ts`(編集中の 1 つを別の uniform で渡す)、`cloud-view.ts`、`app/hide-volume-ops-panel.ts`、`services/hide-volume.service.ts`(覚える先は `settings.service.ts`)、機能設計 §62.4・§62.5 と対の試験仕様。試験の口と単体試験も足す。

取り込まないもの: 「IVION の版で効かない」条件。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正(総合試験仕様は後回し。§4)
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点が操作パネルの区画の見た目と出し入れ(UI)で、mmview2 の手本(37cafc789、pointcloud-hide-volume 機能設計 §2.21)の値をそのまま移すため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。mmview2 の pchv-ui-04 に合わせた。
  - 区画「点群の表示」を知らせの行の下・[キャンセル][保存]の行のすぐ上に、モード・置く前か後かによらずいつも出す。見出しと 2 つのチェックの文言(ja / en)・CSS の値・既定 OFF・押すとすぐ効くこと・見え方の 4 通り(外は描かない・中はマゼンタ #ff00ff)・除去で消えた点は消えたまま・描かない外の点にもピックは当たる・効くのは形を置いてからセッションの終わりまで、は mmview2 と同じ。
  - パノラマの表示の間は 2 つとも押せず、理由「パノラマ表示では点群が描かれないため選べません」を 2 つを包む要素のツールチップに出す(SiteVantage のパノラマの表示は点群を出さないため)。mmview2 の「IVION の版で効かない」理由と保存中に押せなくすることは持たない(自前の材質で、保存は待たずに終わる)。
  - 値を覚える先は SiteVantage の既存の作り(塗る範囲 fill と同じ)に合わせて表示設定の `panels.hideVolume.pointsInsideOnly`・`pointsHighlight` にした(mmview2 は localStorage の 2 キー)。押した側だけを書く規則は同じ。
  - 押せないチェックはネイティブの disabled でなく aria-disabled で描きハンドラで捨てる(SiteVantage の操作パネルの既存の規則。mmview2 はネイティブの disabled)。
  - 見せ方は点群の材質を共有するので、下段のペインの点群表示にも効く(除去と同じ。主の 3D 表示がパノラマの間も下段のペインには効いたまま)。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の functional-design/hide-volume.md・hide-volume-session.md(§62.4)・detailed-design/hide-volume.md(§62.1〜§62.12)・hide-volume-session.md(§62.20・§62.23)・requirements/hide-volume.md の節から引いた。
  - 要件 requirements/hide-volume.md: REQ-1117(新設)、REQ-1099 の箇条、§4.62 の非機能、AC-1655〜AC-1657(新設)。
  - 機能設計: hide-volume-session.md §62.4.2(表に「点群の表示」)・§62.4.10(文言)・§62.4.11(新設)、hide-volume.md 冒頭の REQ の範囲・§62.5・§62.8・§62.9・§62.10(移植元との対応 2 行)・§62.11。UI イメージ ui/hide-volume-point-display.drawio・.png(新規)。
  - 詳細設計: detailed-design/hide-volume-point-display.md §62.26(新設のパーツ)と detailed-design.md の索引、hide-volume.md §62.1・§62.4・§62.5・§62.12、hide-volume-session.md §62.20.2・§62.23、hide-volume-orientation.md の svInside の箇条。
  - 試験仕様: test-unit/hide-volume-8.yml(UT-8690〜UT-8697 を足した)、renderer-view.yml(UT-252)、hide-volume.yml(UT-6853・UT-6856)、hide-volume-3.yml(UT-7244)、hide-volume-7.yml(UT-8639・UT-8648)、test-unit.yml・test-unit.md の帯の記述。test-functional/hide-volume-6.yml(FT-4850〜FT-4852 を足した)、test-functional.md §2.20(口 HN・手順 HE・手順 HP・区画の testid)・パーツの表、test-functional.yml の注記。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。要件を変えたので、新しい REQ-1117・AC-1655〜AC-1657 の総合試験(対応は未定)と、操作パネルの並びを見る ST-435(REQ-1099)の追随が要る。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 区画の置き場と 13 px の見た目、マゼンタの見え方(SwiftShader の E2E の画面でだけ見た)、覚える先を設定ファイルにしたこと、パノラマの表示の間も下段のペインには効いたままであること、チェックの aria-disabled の見た目(不透明度 0.4)。確定日: なし(省略)。
- 主な実装(ファイル・コミット): site-vantage/src/shared/bridge-api.ts・src/main/settings-store.ts(設定の 2 つの真偽)、src/renderer/view/hide-volume.ts(表の行 64・hideOrigin / packHideTable の edit・hidePointOutcome)、view/cloud-material.ts(svInside の切り出しと見せ方の 2 つの uniform)、view/cloud-view.ts(setHideEdit・hideEditApplied)、services/hide-volume.service.ts(pointDisplay・editShape・toggle)、view/hide-volume-session.ts(pointDisplayBlock)、app/hide-volume-ops-panel.ts(区画)、app/viewport.ts(配線と口)、src/shared/test-probe.ts(口 points)、i18n ja / en。テスト test/renderer/view/hide-volume-point-display.test.ts(新規)ほか既存 8 本の期待の追随。E2E e2e/hide-volume-point-display.spec.ts(新規)、e2e/support/hide-volume.ts(手順 HE・wallAndMagenta・口 HN・savedPointDisplay)。コミットはオーケストレータが行う。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 形の表の高さが 64 → 65 になり、口 hideVolume に points が増えたので、それを固定値で見ていた単体試験(UT-252・UT-6853・UT-6856・UT-8639・UT-7244・UT-7246・UT-130・UT-6881・UT-6882・UT-7249・UT-7278・UT-7488・UT-8649・UT-7474・UT-8648)を直して流した。E2E の手順 HM を手順 HE + 保存に分けた(振る舞いは同じ)ので、手順 HM を使う既存の FT(FT-4400 など)は次に流すときに確かめる。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / ローカルの devcontainer・vitest / — / 新設 8 件(UT-8690〜UT-8697)と期待を直した 16 件すべて pass。全件 `npx vitest run` は 505 ファイル 7804 件中 fail 4(既知の UT-6864・UT-7486・UT-2394・UT-2784 だけ)。`npm run typecheck` と e2e の tsc はエラー 0。
    - 機能(E2E): 2026-11-22 / ローカルの devcontainer・偽 IVION(ドールハウス棟・地図棟) / ANGLE SwiftShader / 3 件(新設 FT-4850〜FT-4852)で pass 3・fail 0・blocked 0。FT-4852 は 1 回目にパノラマの無い Alpha 現場を使った spec の誤り、2 回目に描き直しを待たずに aria-disabled を読んだ spec の誤りで落ち、直した 3 回目で pass。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(後回しの方針)。E2E の全件回帰(主なケースだけの方針)。kke の実環境の spec(使わない方針)。
- ドキュメント量: `lint_docs.py` は error 14・warning 0(14 件はどれも既知のサイズ超過で、このタスクで新たに上限を超えたファイルは無い)。機能フォルダの増分は約 40 KB(PNG を除き、生成物の INDEX.md を含む。詳細設計の新しいパーツ §62.26、機能設計 §62.4.11、単体 8 件・機能 3 件の試験仕様を足したため)。
- 積み残し・派生タスク: 総合試験仕様の追随(REQ-1117・AC-1655〜AC-1657 の ST、ST-435)と Codex のレビュー(後回し)。実物レビュー(省略した推奨の確かめ)。手順 HM を使う既存の FT の再確認。
