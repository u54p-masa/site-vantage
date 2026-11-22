---
id: 20261121-site-vantage-view-ops-lock-pair-buttons
type: feature-modify
title: SiteVantage — 視点操作のパネルの固定の鍵を向きの各ボタンの右に組にして出し、「ビューの固定」の段をなくす(mmview2 の view-ops-lock-pair-buttons)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-21
issue: "2026-11-21 ユーザー依頼: 最新の main を取り込み、mmview2 の改修を site-vantage の同じ機能にも反映する(2026-11-15 の取り込みタスクの起票より後の mmview2 の改修)"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — 視点操作のパネルの固定の鍵を向きの各ボタンの右に組にして出し、「ビューの固定」の段をなくす(mmview2 の view-ops-lock-pair-buttons)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定を引き継ぐ): main の mmview2 で行った改修を site-vantage にも取り込み、挙動が違うところは **mmview2 に合わせる**。

site-vantage の視点操作のパネルは、向きのボタンの段の下に固定の段(題「ビューの固定」)を持つ 2 段の形のまま(done の [20261115-site-vantage-view-lock-mmview2-parity](../done/20261115-site-vantage-view-lock-mmview2-parity.md) は、この改修の前の mmview2 の形を取り込んだもの)。mmview2 では、固定の段をなくして鍵のボタンを向きの各ボタンの右に組にして出し、見出し「視点の向き」を消し、フローティングの幅を 280 px にした。

手本: mmview2 のタスク `20261116-view-ops-lock-pair-buttons`(§1.1 が合意済みの UI。図は `docs/diagrams/view-ops-lock-pair/vp-view-ops-lock-pair.drawio`)、view-preset 機能設計 §2.17・§2.18(`s02-s04-view-lock.md` ほか)、詳細設計 `detailed-design/s04-s05-view-ops.md`、UI の図 `docs/features/view-preset/ui/vp-view-ops-panel.drawio`。コミット 53c7b778f・29f987a68。

変える所: `site-vantage/src/renderer/app/view-ops-menu.ts` ほか視点操作のパネル。文書は site-vantage 機能設計 `view-lock.md` §60・`center-layout.md` §58.15、`ui/view-lock.drawio`/`.png`、詳細設計と対の試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first(UI の見た目が論点で、実物を見てから試験仕様を書くほうが無駄が少ない。2026-11-22 ユーザー指示「可能な限り推奨で進める」により推奨で決定)
- 壁打ちで合意したこと(該当する場合)(2026-11-22。ユーザー指示「可能な限り推奨でどんどん進める」「推奨は可能な限り mmview2 に合わせる」により、壁打ちの確認を省き推奨で決定。違えば実物レビューで直す。清書は opus):
  - mmview2 の 20261116-view-ops-lock-pair-buttons §1.1・§1.2 のとおりにする: 段の見出しを出さない、段「ビューの固定」の行をなくす、4 列のまま各向きのボタンの右に幅 20 px 程度の鍵のボタンを継ぎ目なしで付けて 1 組に見せる(高さ 44 px のまま)、鍵はアイコンだけ(錠前の形・13 px 程度。種類ごとの固定のアイコンは使わない)、鍵を押すとその向きにして固定・同じ鍵をもう一度押すと解除、固定中の組は本体と鍵の両方を入った見た目、固定中は向きのボタンは押せずほかの向きの鍵は押せて固定先を切り替える、鍵のツールチップ・読み上げは今の固定のボタンの説明、固定が使えないときの理由も鍵へ出す、短い名前(view.ops.lockTop など)と段の題のキーは他から参照が無ければ消す。
  - フローティングの幅は 280 px(mmview2 と同じ。他の窓が共有する FLOAT_WIDTH_PX は変えない)。副ペインのポップオーバーも同じ中身・同じ幅。
  - SV だけのカメラの段(オービット・平行投影)は残し、mmview2 にならって見出しは出さず、組の段の上に置く。
  - 固定が使えないときの理由の文は出さない(mmview2 の理由 viewPreset.lock.unavailable は IVION の版に固有で、SV には当たるものが無い)。押せない見た目にし、ツールチップと読み上げは固定の名前のまま(2026-11-22 推奨で決定。清書で要件と機能設計の食い違いが出たのを機能設計の側へそろえた)。
  - 帯の「視点の操作」のボタンの絵(固定の種類ごと)は変えない(mmview2 では共通の絵だが、取り込む mmview2 の改修の範囲外)。
  - 副ペインで固定の段を点群の表示の間だけ出す今の規則は、組の鍵を点群の表示の間だけ出す(無いときは向きのボタンだけ)に読み替える。プライマリのフローティングでは出したまま押せない見た目(今と同じ)。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): 要件 `requirements/view-lock.md`(REQ-970・REQ-974・REQ-1111・REQ-1112・§4.60、AC-1392〜AC-1394 の文言)、機能設計 `functional-design/view-lock.md` §60.2・§60.3・§60.7・§60.11、`center-layout.md` §58.15.2・§58.15.4、`crop-view.md` §45.3・§45.5、UI 図 `ui/view-lock.drawio`/`.png`、詳細設計 `detailed-design/center-layout.md` §58.1・§58.13・§58.16・§58.17、`view-lock.md` §60.1・§60.6・§60.9、`crop-view.md` §45.1・§45.7、単体試験 `test-unit/view-lock.yml`・`center-layout.yml`・`crop-orient.yml`(UT-6548・UT-6549・UT-6537・UT-8625・UT-8626・UT-6711・UT-5730 を改め、UT-8670〜UT-8672 を新設)。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage は総合試験仕様と Codex のレビューを後でまとめる方針)。文言の追随が要る ST: ST-425・ST-432・ST-433・ST-434・ST-484。
  - 機能試験仕様の作成で出た設計の食い違い: 機能設計 crop-view §45.5 の「パノラマの表示の間は向きのボタンを出さない」が §58.15.2・§60.3(出したまま押せない見た目)と食い違っていたので §45.5 を直した。組の読み上げ名(向きの題)は詳細設計と UT-8671 で見て FT には入れない。副ペインのポップオーバーは点群の表示の間しか開かないので「鍵が無い組」の状態は作れない(規則は残し、FT-4813 は鍵がある状態だけを見る)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: 確認した内容 / 指摘と対応 / 確定日: ユーザー指示「実物レビューはスキップして E2E の最後まで完了させて」により実施しない(2026-11-22)。推奨で決めた 3 点(理由の文を出さない・押せない見た目を disabled で描くのでツールチップが出ないことがある・帯のボタンの絵を変えない)は未確認のまま。
- 主な実装(ファイル・コミット): 未コミット。`site-vantage/src/renderer/app/view-ops-menu.ts`(ViewOpsPair・ViewOpsContent・viewOpsPairs・LOCK_TITLES・VIEW_OPS_WIDTH_PX)・`view-ops-panel.ts`(書き直し)・`view-ops-floating.ts`・`viewport.ts`・`view-toolbar.ts`、i18n ja/en から 7 キーを除いた、テスト 4 本。`tests/check_i18n_key_refs.py` の ALLOWLIST に、詳細設計 §60.6 が除いたキーを名指しする 3 行を足した。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 機能試験仕様の書き直しが要る: FT-4103(段の題と短い名前。E2E の view-lock.spec.ts は親の aria-label を「ビューの固定」と照合していて落ちる)・FT-4810(題「3 段」)・FT-4812・FT-4813(押した選択肢の svg と帯のボタンの svg の一致。鍵は錠前だけになる)・FT-4814(段の題の上でのドラッグ・ホイール)。総合試験 ST-425・ST-432〜ST-434・ST-484 は文言の追随が要る(SiteVantage は総合試験仕様を後でまとめる方針)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体 2026-11-22 / ローカル vitest / — / 対象 10 件 pass(4 ファイル 25 件)。全件回帰 503 ファイル 7,756 件中 7,752 pass・4 fail(既知の UT-6864・UT-7486・UT-2394・UT-2784)。typecheck 通過。機能試験(E2E)2026-11-22 / 偽 IVION(Alpha 現場・地図棟)・ローカル Xvfb / SwiftShader / 9 件(FT-4100〜FT-4104・FT-4810・FT-4812〜FT-4814)pass・0 fail・0 blocked。1 回目は 7 pass・2 fail(FT-4103・FT-4810。フローティングの中身に詳細設計 §58.17 のテスト ID view-ops-panel が無かった)→ view-ops-floating.ts に data-testid を足して 2 件を再実施し pass(UT-8625 の原文照合も追随)。spec は view-lock.spec.ts を改め、view-lock-2.spec.ts を新設。仕様は FT-4101(偽 IVION の Alpha 現場に 2D マップが無く手順 4 が実行できないので地図棟へ)・FT-4813(副ペインのボタンは aria-pressed を持たずクラス on で固定中を表す)を改めた。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(仕様の追随は後回し)。E2E の全件回帰と、同じ view-lock.yml の FT-4800〜FT-4809・FT-4811(前のタスクで新設し未実施のまま。今回の変更の判定に関わらない)。
- ドキュメント量: `lint_docs.py` の結果: error 14 件はすべて HEAD からあるサイズ超過で、本タスクで新たに上限を超えたファイルは無い / 増分はわずか(段の型を組の型へ置き換えた記述と、単体試験 3 件)。
- 積み残し・派生タスク: `ui/crop-view.png` は旧い 3 段の見出しの画面のまま(図の描き直しは見送り)。実物レビューを省いたので、推奨で決めた 3 点は次に触ったときに確かめる。FT-4800〜FT-4809・FT-4811 の E2E の spec は未作成。
