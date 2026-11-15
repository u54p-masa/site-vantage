---
id: 20261115-site-vantage-hide-volume-orientation
type: feature-modify
title: SiteVantage — スペースクリアのボリュームに全方向の向き(3 軸の回転)を持たせる(mmview2 の pchv-ui-01)
feature: site-vantage
target: site-vantage
status: todo
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow:
---

# SiteVantage — スペースクリアのボリュームに全方向の向き(3 軸の回転)を持たせる(mmview2 の pchv-ui-01)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

site-vantage のスペースクリアは 2026-11-09 の parity(aabc3140e、[20261109-site-vantage-hide-volume-mmview2-parity](../done/20261109-site-vantage-hide-volume-mmview2-parity.md))で mmview2 にそろえた後、mmview2 で pchv-ui-01〜06 が入った。本タスクはその土台の pchv-ui-01(0d04b37fa、mmview2 pointcloud-hide-volume 機能設計 §2.19)。

- 局所座標の形に向き(3 軸)と基準の点を持たせる。「回転」のモードでギズモの X・Y のリングと ±X・±Y を使え、再配置の「水平にする」を押せる。枠線・縞・プレビュー・視点・再配置の基準面も向きを掛けて描く。
- site-vantage の今: `HideVolume` に向きが無く、サイト座標の多角形と bottom/top だけ。

変える所: `site-vantage/src/shared/hide-volume.ts`(型・`hasOnly` の検証・古い形の読み込み)、`src/main/settings-store.ts`、`renderer/view/` の hide-volume・cloud-material・hide-volume-session・hide-volume-handles・hide-volume-layer・hide-volume-fill、`app/hide-volume-ops-panel.ts`。簡易物理も向きを見るよう `renderer/physics/index-build.ts`・`index-run.ts`、`view/pick.ts`・`pick-hidden.ts`。文書は機能設計 `hide-volume*.md` §62.4・§62.5・§62.8・§62.14、詳細設計 §62。

取り込まないもの: customData v1/v2 を POI に保存する形と古いアプリでの読み方(site-vantage は設定へ保存するので、形の版の扱いを `settings-store` 用に読み替える)。後続の pchv-ui-02〜06 のタスクはこれに依存する。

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
