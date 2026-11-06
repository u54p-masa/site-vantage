---
id: 20261106-site-vantage-gizmo-redraw
type: bugfix
title: SiteVantage — 3D モデルのロック解除・選び直し・モード切替だけでは 3D 表示が描き直されず、ギズモが次の描画まで出ない
feature: site-vantage
target: site-vantage/(renderer の 3D モデルのシーンのサービスとギズモの描き直し)
status: done
created: 2026-11-06
issue: "2026-11-06 の簡易物理の E2E(FT-4704)で見つけた既存の振る舞い。ユーザー指示「1は直して」(2026-11-06)"
---

# 3D モデルのロック解除・選び直し・モード切替でギズモが次の描画まで出ない(Issue 対応)

## 1. 事象

- 再現手順: 配置した 3D モデルの区画で、(a) モデルのロックを外す、(b) 一覧で別の行を選び直す、(c) 操作パネルで移動 / 回転のモードを替える。カメラは動かさない。
- 期待する挙動 / 実際の挙動: 操作の直後にギズモが(新しい対象・新しいモードで)出る / 3D 表示が描き直されず、カメラを動かす(ホイール 1 刻みなど)までギズモが出ない・替わらない。試験の口 `model3d()` の `gizmoHandles` も描く前の同期で決まるため同じく古いまま。
- 環境・発生条件: 簡易物理の入切に依らず起きる(簡易物理とは別の既存の振る舞い)。`model3d-scene.service.ts` の `setLocked` などが描き直し(`requestRender`)を頼まない。E2E `e2e/model-physics.spec.ts` は canvas の上でホイールを 1 刻み戻して描き直させて回避している(機能試験の結果ファイル `common_causes[2]`)。
- 前提(オーケストレータ): 修正は該当の状態変更が描き直しを頼む形にする最小のもの。直ったら E2E の回避(ホイール)を外し、再発防止の単体試験ケースを model3d の単体試験仕様に足す。正常系の基本だけ。

## 2. フェーズ(上から順に。完了したら [x])

- [x] 1. 原因分析・対処検討し、下記「原因と対処」に**原因/対処/確認結果を記録**
- [x] 2. (必要に応じて)要件定義 + 総合試験仕様 の修正 — 不要(振る舞いの約束は変わらない)
- [x] 3. (必要に応じて)機能設計 + 機能試験仕様 の修正 — 不要(機能設計どおりの振る舞いに戻す修正)
- [x] 4. (必要に応じて)詳細設計 + 単体試験仕様 の修正 — 詳細設計 §13(シーンのサービス)の描き直しの契機に 1 行、単体試験仕様に再発防止のケース
- [x] 5. 実装(修正)
- [x] 6. 影響範囲の試験(再発防止の試験ケースを試験仕様へ追加する)— 単体(model3d のシーンのサービス・コントローラ)、E2E は `e2e/model-physics.spec.ts` の回避を外して FT-4704・FT-4705 を再実行

## 3. 原因と対処(チケットの記録)

- **原因**: 3D 表示は要求があったときだけ描く作り(`view-engine.ts` の `requestRender` が 1 フレームにまとめて `beforeRender` を回す)で、ギズモの対象・モードと選択の表示は描く前の同期(`Model3dController.beforeRender` → `syncLayer`・`#syncGizmo`)で `Model3dSceneService` の `selected`・`mode`・行の `locked` から決まる。`Model3dSceneService` の `setVisible`・`setLook`・`commit`・`revertRow`・`discardAll` は状態を変えた後に描き直しの聞き手(`#render`。Controller が置き、`syncLayer` と `site.requestRender` を呼ぶ)を呼ぶが、`setLocked`・`select`・`setMode` は signal を書くだけで呼んでいなかった。そのため一覧・操作パネルからのロック解除・選び直し・モード切替では次の描画の契機(カメラの操作など)が来るまで同期が走らず、ギズモも試験の口の `gizmoHandles` も古いままだった。3D 表示のクリックで選ぶ道(`Model3dController` のクリック)は自分で `site.requestRender` を呼ぶので起きない。3 件とも同じ道筋。
- **対処**: `site-vantage/src/renderer/services/model3d-scene.service.ts` の `select`・`setLocked`・`setMode` と、同じく描く前の同期が読む状態を書くだけだった `setSpace`(ギズモの local と world)・`setReference`(同時変形のギズモの付く先。受け付けたときだけ)が、状態を変えた後に `#render()` を呼ぶようにした(描画のループは変えない。重なった要求は `view-engine.ts` が 1 フレームにまとめる)。
- **修正したドキュメント**: 詳細設計 `detailed-design/model3d-2.md` §14.8.1 に描き直しの契機を 1 行(口の名前に `setSpace`・`setReference` を含む)。単体試験仕様 `test-unit/model3d-services.yml` に UT-1405(ロック解除・選び直し・モード切替・座標系の切替・参照アイテムの選び直しでそれぞれ描き直しが 1 回)を追加し、`test/renderer/services/model3d-scene.service.test.ts` に受け皿の it を追加。結果は `test-unit-results.yml` に UT-1405 を追記。
- **確認結果**: `npx vitest run test/renderer/services/model3d-scene.service test/renderer/view/model3d` 19 ファイル 139 件 pass(UT-1405 は座標系の切替・参照アイテムの選び直しまで広げた後の値)、`test/renderer` 全体 225 ファイル 2394 件 pass、`npm run typecheck` 成功。`check_unit_test_ids`・`check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`(いずれも `--feature site-vantage`)exit 0、`check_test_results` で消失なし。`lint_docs.py` は触ったファイルで error 0(既存の 8 件は触っていないファイルのサイズ超過)。E2E(回避のホイールを外した FT-4704・FT-4705)は未実施(別担当)。

## 4. 記録

- 主な実装(ファイル・コミット): `site-vantage/src/renderer/services/model3d-scene.service.ts`(`select`・`setLocked`・`setMode`・`setSpace`・`setReference` が状態を変えた後に `#render()` を呼ぶ)、`test/renderer/services/model3d-scene.service.test.ts`(UT-1405)、`e2e/model-physics.spec.ts`(ホイールの回避 7 行を外した)。
- **実施記録**(結果の正は `test-*-results.yml`): 単体 2026-11-06 model3d-scene.service と view/model3d の 19 ファイル 139 件 pass、test/renderer 全体 2394 件 pass。E2E 2026-11-06 偽 IVION、回避を外した `e2e/model-physics.spec.ts` を修正前(HEAD e1ce17298 の一時 worktree)で流して FT-4704 がギズモ 0 個で落ちることを確かめ(再現)、修正後に FT-4700〜FT-4705 の 6 件 pass(ホイールなしでハンドル 4 個)。実施しなかった範囲: 座標系の切替・参照アイテムの選び直し(`setSpace`・`setReference`)の E2E(単体 UT-1405 で確認)、総合試験。
- 再発防止で追加した試験ケース(ID): UT-1405(ロック解除・選び直し・モード切替・座標系の切替・参照の選び直しで、それぞれ描き直しの要求が 1 回増える)。
- ドキュメント量: `lint_docs.py` は触ったファイルで error 0(フォルダ全体の 8 件は既存のサイズ超過)。増分は詳細設計 §14.8.1 の 1 行と単体試験仕様 1 ケース。
- 派生タスク: なし。
