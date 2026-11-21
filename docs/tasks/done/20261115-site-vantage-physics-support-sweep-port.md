---
id: 20261115-site-vantage-physics-support-sweep-port
type: feature-modify
title: SiteVantage — 簡易物理の計算の層に mmview2 の改修(支持面の探し方・足元のまばらな点・ドラッグ中の規則の使い回し)を取り込む
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model: opus
flow: spec-first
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
- [x] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [x] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

### 3a. `flow: spec-first`(実装前に試験仕様を直す)

- [x] 1. 影響層の設計を修正（要件・機能設計層は**壁打ちして決める**対話フェーズ）
- [x] 2. 人間が設計変更を承認(Codex の上流レビューは通さない)※要件・機能設計を変更した場合のみ
- [x] 3. 対になる試験仕様を修正
- [x] 4. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映 ※**要件層を変更した場合のみ**(機能試験仕様はレビューしない)
- [x] 5. 実装 → 単体試験(詳細設計層を変えた場合)
- [x] 6. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し(試験仕様も差分で追随)→ 確定
- [x] 7. 該当層の試験を再実施・デバッグ(修正した層の試験は必ず、影響範囲も確認)

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): spec-first(計算の規則の変更で、設計書だけで振る舞いを判断できるため。2026-11-15 ユーザー選択)
- 壁打ちで合意したこと(該当する場合)(2026-11-15 ユーザー承認。清書のモデルは opus。手本の mmview2 の機能設計があり、合意がほぼ文面まで固まっているため):
  - 機能設計 §65.6.4 支持面の走査を mmview2 model3d-physics 機能設計 §4.4.2 にそろえる。足元の格子を一辺 max(格子, v) の柱に束ね、足元の代表点を 1 回だけ走査して柱ごとの「その支持に底を合わせたときの高さ」の鍵を集め、鍵を高い順に掃いて [k − v/2, k] に鍵を持つ柱の数が要る数以上になる最も高い k を支持にする。要る数は max(ceil(柱の数 × 支持に要る格子の割合), 3)(柱が 3 未満ならその数)。H を下げて走査し直す方式(上限 16 回)は廃止。ビットマップの索引で支持の高さを球の頂に取る決まりは site-vantage 固有として残す。
  - §65.6.5 置いて確かめる: 支持に置いた直後と持ち上げの判定では、足元(外接箱の xy)の代表点のうち支持の高さより上から置いた底 + 乗り越えられる段差の高さまでのものを当たりに数えない(mmview2 §4.4.3)。側面と段差より上の点は数える。
  - §65.7.2 移動の 1 回: 当たったまま始まる移動の規則はドラッグの始めに 1 回だけ求めて使い回す(基準は始めの姿勢の当たりの最短距離。mmview2 §4.5.1・`startContactRule`)。今の「移動のたびに p0 の距離で求め直す」をやめる。
  - 要件(REQ)は変えない。機能設計・詳細設計と対の機能試験・単体試験の仕様を直す。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): 詳細設計 `detailed-design/model-physics.md` §65.2.2・§65.9〜§65.12・§65.16〜§65.19、`model-physics-ui.md` §65.15。機能試験 FT-4795〜FT-4799(新パーツ `test-functional/model-physics-support.yml`。偽 IVION に見本「足元棟」を足す前提。§2.13)。単体試験 UT-7027・UT-7028・UT-7029・UT-7031 を直し、UT-7700〜UT-7711 を新設(新パーツ `test-unit/model-physics-5.yml`)。機能設計 `functional-design/model-physics.md` §65.6.4・§65.6.5・§65.7.2・§65.9.1、図 65-3(`diagrams/model-physics-drop.drawio`・`.png`)。2026-11-15 ユーザーが確定
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 判定 / 指摘と対応 / **不対応の理由** / カバレッジの穴(該当しない場合は「対象外」): 対象外(要件層を変えていない)
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: 確認した内容 / 指摘と対応 / 確定日: 2026-11-21 ユーザーが合格とした(指摘なし。設計への差し戻しなし)。
- 主な実装(ファイル・コミット): 未コミット。`site-vantage/src/renderer/physics/{physics-constants,drop,contact,sweep}.ts`(`supportColumns`・`requiredColumns`・`supportKeys`・`sweepSupport`・`CloudSkip`・`counterpartsInRange`・`startContactRule`・`sweepMove` の `startHits`)、`services/model-physics.service.ts`(ドラッグの始めに規則 B を 1 回作り、索引か設定が変わったらその回の位置で作り直す)、テスト `test/renderer/physics/{drop,contact,sweep}.test.ts`・`physics-fakes.ts`(`bitmapOf` を移した)・`services/model-physics.service.test.ts`、偽 IVION の見本「足元棟」(`e2e/fake-ivion/dollhouse-room.ts`、サイト 153・データセット 85)と `e2e/physics-helpers.ts`。実装者(再開後)の確認: typecheck・build 可、物理と model-physics.service のテスト 485 件 pass。全件では物理の外の 2 ファイル(web-ifc・hide-volume-sources の辞書)で 4 件 fail(回によって件数が変わる。本タスク外)。単体試験仕様の UT-7029 e・UT-7707 d・UT-7706 a/c/d の入力が設計(面までの距離で判定)と合わず、テストは入力を直してあった → 仕様をテストに合わせて直す(unit-test-spec-author へ委譲)。UT-7709 e は a〜c と UT-7056 で代えている。仕様をテストに合わせて直した(UT-7709 e は a〜c に統合)。単体試験(絞り込み)2026-11-15: 16 件 pass・回帰 0 fail。分岐カバレッジ sweep.ts 100・contact.ts 99.23・drop.ts 94.47 で未達 → WhiteBox UT-7712〜UT-7716 を足した。オーケストレータが推奨で確定(ユーザー委任): `requiredColumns` の柱 0 本 → 1 は mmview2 と同じなのでコードを変えず詳細設計 §65.10 に書き足した(このため `detailed-design/model-physics.md` が 50KB を超え、§65.10 の 6 の注記を縮めた)。`supportKeys` の `lineOf` の -1 側は到達しない(cx/cy を寄せた後に呼ぶ。mmview2 も同じ)ので `/* v8 ignore next */` で除外する
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): UT-7029 e は 16 回の打ち切りを期待していたので落ちる(仕様は直した)。`test/renderer/physics/drop.test.ts` が `PHYSICS_DROP_ITER_MAX` を参照している。積み重ねの相手を索引の範囲で絞るようになり、範囲の外のモデルは支持にならない(機能設計どおり)。ドラッグ中に索引の入れ替え・設定の変更があったら、その回の位置で規則を作り直す(オーケストレータ判断で採用)。詳細設計 `model-physics.md` は 51,187 B で上限 50KB の間際。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体(絞り込み)2026-11-15 / ローカル vitest / — / 対象 21 件 pass・0 fail・0 blocked(物理と model-physics.service の 12 ファイル 503 件 pass。drop・contact・sweep の分岐 100)。全件回帰・機能試験は未実施(フェーズ 7) / 単体(全件回帰)2026-11-21 / ローカル vitest(three 0.187.0、main の取り込み後)/ — / 503 ファイル 7,628 件: pass 7,624・fail 4・blocked 0。fail の内訳: UT-6864・UT-7486(スペースクリアの案内文が mmview2 の置く面の向きの機能の後の文と違う。todo の 20261115-site-vantage-hide-volume-place-by-normal で取り込む)、UT-2394・UT-2784(`npm run test:inference` が作る `inference/tests/out/*.ifc` が手元に無い。このタスクと無関係)。typecheck 通過。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 機能試験(E2E)はこのタスクでは流していない(実物レビューの合格で代えた。2026-11-21 ユーザー判断。SiteVantage は主なケースの E2E を後でまとめて流す方針)。
- ドキュメント量: `lint_docs.py` の結果(error 0)/ 機能フォルダの増分(KB)と、増えた理由:
- 積み残し・派生タスク: このタスクの機能試験(E2E)の実施。案内文の 2 件(UT-6864・UT-7486)は place-by-normal のタスクで取り込む。
- **中断と再開のメモ(2026-11-15、コンテナのリビルドのため中断)**: フェーズ 1〜4 は済み(機能設計・詳細設計・機能試験 FT-4795〜FT-4799・単体試験 UT-7027〜7031 の修正と UT-7700〜UT-7711 の新設、結果ファイルの untested 化まで)。フェーズ 5 の実装の途中で実装者を止めた。作業ツリーに途中の変更がある: `site-vantage/src/renderer/physics/{contact,drop,physics-constants,sweep}.ts`・`services/model-physics.service.ts`、`site-vantage/test/renderer/physics/{contact,drop,physics-fakes,sweep}.test.ts`・`services/model-physics.service.test.ts`、`site-vantage/e2e/fake-ivion/dollhouse-room.ts`(見本「足元棟」)・`e2e/physics-helpers.ts`。E2E の spec(FT-4795〜FT-4799)は未着手と見られる。再開時は実装者に「途中の差分(`git diff -- site-vantage`)を読み、詳細設計どおりか確かめてから続きを実装する」として委譲し直す(UT-7700〜UT-7711 の `implemented` はまだ false)。
- **並行で進めていたタスク(同じ日)**: 20261115-site-vantage-project-explorer-selection-sync・20261115-site-vantage-view-lock-mmview2-parity・20261115-site-vantage-hide-volume-orientation も doing。ID の割り当ては各タスクの「壁打ちで合意したこと」にある(重ならないよう帯を分けた)。共有のファイル(結果 yml・`test-*.yml` の meta.parts・INDEX.md)はオーケストレータだけが書く。
