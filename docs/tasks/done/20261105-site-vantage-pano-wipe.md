---
id: 20261105-site-vantage-pano-wipe
type: feature-modify
title: SiteVantage — パノラマから次のパノラマへ移るとき、画面の中央から円が広がって切り替わる
feature: site-vantage
target: site-vantage/(renderer のパノラマの表示の写真の球と、パノラマの表示の制御)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「パノラマの切り替わりは　中央から丸が広がるように次のパノラマへ移動できますか？１秒くらいで」"
interactive: false
upstream_model: opus
flow: spec-first
---

# SiteVantage — パノラマの切り替わりを中央から円が広がる演出にする(改修)

## 1. やりたいこと

パノラマの表示で隣のパノラマへ移るとき、今は写真が一度に替わる。これを、画面の中央から円が広がって次のパノラマが現れる演出(約 1 秒)にする。作業は `site-vantage-pano-wipe` ブランチ(worktree `.claude/worktrees/sv-panowipe`)で行う。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- パノラマの切り替わりは、中央から丸が広がるように次のパノラマへ移る。所要は 1 秒くらい。

オーケストレータが置いた前提(推奨案):

- 次のパノラマの粗い写真が届いてから演出を始める(届くまでは今のパノラマのまま。今の作りと同じ)。
- 旧パノラマの上に新パノラマを円のマスクで重ね、半径を画面の中央から 0 → 画面の対角の半分まで約 1 秒で広げる(ease-in-out、縁は少しぼかす)。視線の向きは今の移動の決め方を保つ。
- 演出中に別の印を押したら、今の演出を終わらせて(今の行き先にしてから)次へ移る。
- 所要時間は定数。0 なら即座に切り替わる。設定画面には出さない。
- 演出するのはパノラマ → パノラマの移動だけ。点群の表示から入るときと戻るときは演出しない。
- 番号の帯: 要件 §3.31・§4.31・§5.31・§6.31(`requirements/pano-wipe.md`、REQ-520〜・AC-960〜)/ 機能設計 §31(`functional-design/pano-wipe.md`)/ 詳細設計 §31(`detailed-design/pano-wipe.md`)/ FT-2100〜2109(`test-functional/pano-wipe.yml`)/ UT-4100〜4119(`test-unit/pano-wipe.yml`)。
- 進め方(ユーザーの方針): 総合試験仕様・Codex レビュー・負荷・異常系は不要。E2E はごく基本的なものだけ流し、早く実物レビューに出す。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計 — 要件 `requirements/pano-wipe.md`(REQ-520〜524・AC-960〜963)、機能設計 §31、詳細設計 §31
- [x] 2. 単体試験仕様と機能試験仕様(基本) — `test-unit/pano-wipe.yml`(UT-4100〜4103)、`test-functional/pano-wipe.yml`(FT-2100〜2103)
- [x] 3. 実装 → 単体試験
- [x] 4. 基本の E2E — `e2e/pano-wipe.spec.ts`(1 本で FT-2100〜2103)
- [ ] 5. 実物レビュー

## 4. 記録

- 方式: 写真の球のシェーダに前の写真と向きを持たせ、1 回の描画で `gl_FragCoord` と画面の中央の距離により、円の内側を新しい写真・外側を前の写真で描く(2 つの球やステンシルは使わない)。半径は 3 次の ease-in-out で 0 → 対角の半分 + ぼかし 24 px。所要 1,000 ms(`PANO_WIPE_MS`。0 で即座)。
- 途中で別の印を押したとき: 次の写真が届くまでは今の演出が続き、届いたら今の演出を終わらせて(前の写真を捨てて今の行き先にして)次の演出を始める。途中で戻ると演出をやめて戻る。
- 点群の表示から入るとき・戻るときは演出しない。隣の印とラベルは移った時点で次のものに替わる(印の描画は別の担当 site-vantage-pano-marks の範囲なので触らない)。
- 試験の口: 口 V に `wipe`(割合)・`wipeMs`、`setPanoWipeMs(ms)`(試験だけ)。

### 4.1. 試験の結果(2026-11-05)

- 単体: `test/renderer/view/pano-wipe.test.ts` の 7 件(UT-4100〜4103)合格。`test/renderer` 全体は 160 ファイル・1,719 件合格。
- 型チェック: `npm run typecheck` と `tsc -p e2e/tsconfig.json` は 0 件。
- E2E: `e2e/pano-wipe.spec.ts` 1 本(FT-2100〜2103)合格。押してから演出の終わりまで 1.5〜1.6 秒(写真の読み込みを含む)。途中の画(割合 0.45〜0.58)で、前後で色の違う画素のうち円の内側 625/625 が後の色、外側 6,341/6,342 が前の色。
- 既存の `e2e/pano-map.spec.ts` 5 本は全件合格(演出の後も隣へ移る・向きと画角を保つ・プレートから開くが通る)。
- 文書の検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_refs・check_code_doc_refs・check_doc_links・check_i18n_key_refs・check_test_env_features・check_test_results は 0 件。check_spec_source_paths の 6 件は ng-apps の既知。

### 4.2. 残り

- 実物レビュー(見え方・所要・ぼかしの幅の好み)。
- 結果ファイル(`test-functional-results.yml`・`test-unit-results.yml`)への FT-2100〜2103・UT-4100〜4103 の記録(試験実行者の担当)。
