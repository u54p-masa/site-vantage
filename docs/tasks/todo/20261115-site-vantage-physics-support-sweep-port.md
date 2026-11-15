---
id: 20261115-site-vantage-physics-support-sweep-port
type: feature-modify
title: SiteVantage — 簡易物理の計算の層に mmview2 の改修(支持面の探し方・足元のまばらな点・ドラッグ中の規則の使い回し)を取り込む
feature: site-vantage
target: site-vantage
status: todo
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow:
---

# SiteVantage — 簡易物理の計算の層に mmview2 の改修(支持面の探し方・足元のまばらな点・ドラッグ中の規則の使い回し)を取り込む(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

site-vantage の `src/renderer/physics/` は 1fe8e6e97(2026-11-08)の状態で mmview2 へ持ち込まれ(2dbf4891c、[20261114-model3d-physics-01-core-rules](../done/20261114-model3d-physics-01-core-rules.md))、その後 mmview2 で次が直された。site-vantage には入っていない。

- 支持面の探し方の作り直し(bc408a2a6、タスク 20261114-model3d-physics-03)。足元を一辺 max(格子, v) の柱に束ね(`supportColumns`)、要る柱の数を割合・下限 3 柱(`requiredColumns`・`PHYSICS_SUPPORT_MIN_COLUMNS`)、回数の上限なしの 1 回の走査(`supportKeys`・`sweepSupport`)にして `PHYSICS_DROP_ITER_MAX = 16` を廃止。既定の設定で箱の底面まで落ちて床にめり込むのが直る。積み重ねのレイを外接箱で絞る(0db68d40b)も含む。
- 置いた直後に足元のまばらな点を当たりに数えない(bc408a2a6。`contact.ts` の `CloudSkip`・`judgeContact` の `skip`、`drop.ts` の `footSkip`)。
- ドラッグの間は始めの姿勢の「当たったまま始まる移動」の規則を使い回す(bc408a2a6。`sweep.ts` の `startContactRule`・`sweepMove(..., startHits)`。水平の移動の中央値 48 → 2.9 ms)。site-vantage は移動のたびに `startRule(from)` を求め直している(`services/model-physics.service.ts`)。

変える所: `site-vantage/src/renderer/physics/` の drop・contact・sweep・physics-constants、`services/model-physics.service.ts`、`test/renderer/physics/`。文書は site-vantage 機能設計 `model-physics.md` §65.6.4・§65.6.5・§65.7.2、詳細設計 `model-physics.md`、`test-unit/model-physics*.yml`。手本は mmview2 の `ng-apps/projects/mmview2/src/app/model3d-physics/` と `docs/features/model3d-physics/`。

取り込まないもの: 主スレッドで点を足す索引の段取り(f9d16aad8・e37bf4bc6。site-vantage は worker とタイル)、IVION の表示と取得の点の座標合わせ(a2d834642)、箱の傾き(site-vantage の箱は yaw だけ)、CAD のグループ、IVION の箱の通知・フロアの取得、kke の機能ゲート。未完了の `20261115-model3d-physics-clearance-side-band`(ST-155)は main で直ったら追いかける。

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
