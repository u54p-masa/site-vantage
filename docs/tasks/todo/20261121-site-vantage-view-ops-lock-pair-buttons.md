---
id: 20261121-site-vantage-view-ops-lock-pair-buttons
type: feature-modify
title: SiteVantage — 視点操作のパネルの固定の鍵を向きの各ボタンの右に組にして出し、「ビューの固定」の段をなくす(mmview2 の view-ops-lock-pair-buttons)
feature: site-vantage
target: site-vantage
status: todo
created: 2026-11-21
issue: "2026-11-21 ユーザー依頼: 最新の main を取り込み、mmview2 の改修を site-vantage の同じ機能にも反映する(2026-11-15 の取り込みタスクの起票より後の mmview2 の改修)"
interactive: true
upstream_model:
flow:
---

# SiteVantage — 視点操作のパネルの固定の鍵を向きの各ボタンの右に組にして出し、「ビューの固定」の段をなくす(mmview2 の view-ops-lock-pair-buttons)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定を引き継ぐ): main の mmview2 で行った改修を site-vantage にも取り込み、挙動が違うところは **mmview2 に合わせる**。

site-vantage の視点操作のパネルは、向きのボタンの段の下に固定の段(題「ビューの固定」)を持つ 2 段の形のまま(done の [20261115-site-vantage-view-lock-mmview2-parity](../done/20261115-site-vantage-view-lock-mmview2-parity.md) は、この改修の前の mmview2 の形を取り込んだもの)。mmview2 では、固定の段をなくして鍵のボタンを向きの各ボタンの右に組にして出し、見出し「視点の向き」を消し、フローティングの幅を 280 px にした。

手本: mmview2 のタスク `20261116-view-ops-lock-pair-buttons`(§1.1 が合意済みの UI。図は `docs/diagrams/view-ops-lock-pair/vp-view-ops-lock-pair.drawio`)、view-preset 機能設計 §2.17・§2.18(`s02-s04-view-lock.md` ほか)、詳細設計 `detailed-design/s04-s05-view-ops.md`、UI の図 `docs/features/view-preset/ui/vp-view-ops-panel.drawio`。コミット 53c7b778f・29f987a68。

変える所: `site-vantage/src/renderer/app/view-ops-menu.ts` ほか視点操作のパネル。文書は site-vantage 機能設計 `view-lock.md` §60・`center-layout.md` §58.15、`ui/view-lock.drawio`/`.png`、詳細設計と対の試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [ ] 要件が変わる → `requirements.md` + `test-system.md` を修正
- [ ] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [ ] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

`flow:` を決めたら、下の 2 列のうち**選んだほうだけを残す**(もう一方の列と見出しは削除する)。要件・機能設計層を変えないタスクは 3a のまま(順序の違いが無い)。

### 3a. `flow: spec-first`(実装前に試験仕様を直す)

- [ ] 1. 影響層の設計を修正（要件・機能設計層は**壁打ちして決める**対話フェーズ）
- [ ] 2. 人間が設計変更を承認(Codex の上流レビューは通さない)※要件・機能設計を変更した場合のみ
- [ ] 3. 対になる試験仕様を修正
- [ ] 4. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映 ※**要件層を変更した場合のみ**(機能試験仕様はレビューしない)
- [ ] 5. 実装 → 単体試験(詳細設計層を変えた場合)
- [ ] 6. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し(試験仕様も差分で追随)→ 確定
- [ ] 7. 該当層の試験を再実施・デバッグ(修正した層の試験は必ず、影響範囲も確認)

### 3b. `flow: impl-first`(実装・実物レビューの後に試験仕様を直す)

- [ ] 1. 影響層の設計を修正（要件・機能設計層は**壁打ちして決める**対話フェーズ）
- [ ] 2. 人間が設計変更を承認(Codex の上流レビューは通さない)
- [ ] 3. 詳細設計 + 単体試験仕様を修正(詳細設計層に変更がある場合)
- [ ] 4. 実装 → 単体試験
- [ ] 5. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し → 確定
- [ ] 6. 総合・機能試験仕様を修正(**正は設計書、実装を根拠にしない**)
- [ ] 7. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映 ※**要件層を変更した場合のみ**(機能試験仕様はレビューしない)
- [ ] 8. 該当層の試験を再実施・デバッグ(修正した層の試験は必ず、影響範囲も確認)

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」):
- 壁打ちで合意したこと(該当する場合):
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も):
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 判定 / 指摘と対応 / **不対応の理由** / カバレッジの穴(該当しない場合は「対象外」):
  - 人間の指示による追加の Codex レビュー(無ければ「なし」):
- 実物レビュー: 確認した内容 / 指摘と対応 / 確定日:
- 主な実装(ファイル・コミット):
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない):
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」):
- ドキュメント量: `lint_docs.py` の結果(error 0)/ 機能フォルダの増分(KB)と、増えた理由:
- 積み残し・派生タスク:
