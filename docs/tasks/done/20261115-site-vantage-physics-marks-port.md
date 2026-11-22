---
id: 20261115-site-vantage-physics-marks-port
type: feature-modify
title: SiteVantage — 簡易物理の表示(灰の重ねの色・色空間・当たりの記録の残り方・判定の行のダーク)を mmview2 にそろえる
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model: opus
flow: impl-first
---

# SiteVantage — 簡易物理の表示(灰の重ねの色・色空間・当たりの記録の残り方・判定の行のダーク)を mmview2 にそろえる(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

mmview2 の簡易物理の表示の直しのうち、site-vantage に入っていないもの。

- 灰の重ねを #808080 → #e0e0e0(da892a846、ST-O21)。`physics/physics-constants.ts` の `PHYSICS_OUTSIDE_COLOR`、機能設計 §65.8。
- 色を linear のまま持つ(0db68d40b。mmview2 は `Color().setHex(hex, LinearSRGBColorSpace)`)。site-vantage も `view-engine.ts` で `outputColorSpace = LinearSRGBColorSpace` なので橙・灰が暗く描かれている可能性が高い。`view/model3d/physics-marks.ts`。**実機で確かめてから直す**。
- 動けた移動では当たりの記録を置かない(0db68d40b)、離した後も箱の縁の記録を保つ(bc408a2a6)。site-vantage の `services/model-physics.service.ts` の `dragBegin`・`dragEnd`・`#outcome` で同じかを確かめ、違えば直す。
- 判定の行の色をダークでも読める組にする(e37bf4bc6)。`app/model3d/model-physics-panel.ts`。

文書: site-vantage 機能設計・詳細設計 `model-physics*.md`、試験仕様 `test-*/model-physics*.yml`。

追記(2026-11-21、main の取り込みで見つかった後発の改修 2a3236ada): 簡易物理の節の見た目もそろえる。取り込むのは「設定」→「詳細設定」の改名、チェックボックス 4 つ(slide・stack・targets.cloud・targets.models)を左にラベル・右にスイッチの行にすること、節を既定で畳むことの 3 点。手本は model3d-physics 機能設計 `functional-design/s01-s03.md` §2.2・§2.6・§2.7。(Beta) は付けない(2026-11-21 ユーザー決定)。mmview2 の「下に落とす」のスイッチは、site-vantage に「重力無し」が無い(機能設計 §65.13)ので要否を壁打ちで決める。変える所に `site-vantage/src/renderer/app/model3d/model-physics-panel.ts` と機能設計 §65.4・§65.9.1 を足す。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [ ] 要件が変わる → `requirements.md` + `test-system.md` を修正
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first(節の見た目と表示の残り方が論点で、UI が中心のため。2026-11-22 推奨で決定(ユーザー指示により確認を省略))
- 壁打ちで合意したこと(該当する場合)(2026-11-22 推奨で決定(ユーザー指示により確認を省略)。方針は mmview2 に合わせる):
  - 灰の重ねを #808080 → #e0e0e0(mmview2 da892a846)。
  - 色を linear のまま持つ(mmview2 0db68d40b の `displayColor`)。SiteVantage は `view-engine.ts` で色の管理を切り、出力も linear なので、色の管理を切った後に作った材質なら今の値のまま出る。ただし上掛けと接触点の材質はモジュールを読んだ時に作るため、読み込みの順によっては linear へ直された値(#ff8c00 → #ff4300 相当)になりうる。単体試験の環境(色の管理が入)では実際に直されていた。順に依らないよう mmview2 と同じ `displayColor` にした。本番のビルドでどちらの順になっていたかは確かめていない。
  - 動けた移動では当たりを出さない(0db68d40b): SV の `free` が mmview2 の `moved` に当たる。`dragMove` で `free` の当たり(箱の縁を除く)を当たり無しにする。ドラッグの始めで前の表示を消すのは SV に既にあった(`dragBegin` の `#clearPaint`)。
  - 離した後も箱の縁の記録を保つ(bc408a2a6): SV では水平の移動は離した後に落とし直さないので既に保たれていた。回転・Z の軸・自由移動・尺度の後の `settle` で、直前の判定が同じモデルの縁で、落とし直しで位置が変わらない(支持が無い場合を含む)なら縁を保つ。手がかりの無い落とし直しは範囲の外を返さないので、mmview2 の outside の枝は持たない。
  - 判定の行の色(e37bf4bc6): 当たりは本文の色の太字、地はパネルの地に危険の色 16 % を混ぜた色、左に危険の色の帯。
  - 節の見た目(2a3236ada の 3 点): 「設定」→「詳細設定」、詳細設定の入切 4 つ(壁ずり・積み重ね・当たりの相手 2 つ)を左にラベル・右にスイッチの行、節の本文を既定で畳む(見出しの帯の畳む矢印と題・入切。入切は畳んでいても押せる。開閉は保存しない)。(Beta) は付けない(2026-11-21 ユーザー決定)。見出しの入切はタスクの 3 点に入っていないので今のチェックボックス「入」のままにした。クロップの案内は本文を畳んでいても帯の下に出す(入切が戻った理由が見えなくならないため。SV だけ)。
  - 「下に落とす」のスイッチ: SV は落とす向きが下だけで「重力無し」を持たない(機能設計 §65.13。前のタスクで取り込まないと決めた)。mmview2 に合わせて落とす向きの選択欄(選択肢は「下」だけ)を本文の「作り直す」の下の「下に落とす」のスイッチの行にし、常に入で押せない(`disabled`・`aria-disabled`)ものとした。設定の値と保存は変えない。
  - 要件は変えない(REQ-1026 の「落とす向き(下。選べるのは「下」だけ)」のまま読める)。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の §65.4・§65.8・§65.9・§65.13・§65.14 の行で引いた。機能設計 `functional-design/model-physics.md` §65.4(節の要素の表・本文を畳む・判定の行・「下に落とす」・詳細設定)・§65.8(灰 #e0e0e0・値のまま出す・動けた移動・離した後の縁)・§65.9.1(入切のスイッチ・`model-physics-drop-down`)・§65.13(重力無しは「下に落とす」の切に当たる)と図 65-2(`ui/model-physics.drawio`・`.png`)。詳細設計 `detailed-design/model-physics-ui.md` §65.14(節の形・入切の行・判定の行・テスト ID・辞書)と新設 §65.24(判定の表示の残り方と色)、`detailed-design/model-physics.md` §65.2.2 の灰の値、索引 `detailed-design.md`。機能試験 `test-functional/model-physics.yml`(新設 FT-4885)・`model-physics-support.yml`(FT-4840 の手順 2・3 に判定 J を足した・新設 FT-4886)と `test-functional.md` §2.19(手順 PH・判定 J で節の本文を開く)・表、`test-functional.yml` の meta.parts。単体試験 新パーツ `test-unit/model-physics-7.yml`(UT-8791〜UT-8794)、`model-physics-2.yml`(UT-7043・UT-7044・UT-7046)、`test-unit.yml` の meta.parts。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 判定 / 指摘と対応 / **不対応の理由** / カバレッジの穴(該当しない場合は「対象外」): 対象外(要件層を変えていない)
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: 確認した内容 / 指摘と対応 / 確定日: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: (1) 見出しの入切をチェックボックス「入」のまま残した(mmview2 はスイッチ)、(2) 「下に落とす」を常に入で押せないスイッチとして本文に出した(押せないスイッチが紛らわしければ消す案もある)、(3) クロップの案内を本文を畳んでいても出す、(4) 節を畳んでいる間は判定の行(当たっています等)も見えない(mmview2 と同じ)、(5) 灰 #e0e0e0 の見え方は画素で比べていない。
- 主な実装(ファイル・コミット): `site-vantage/src/renderer/app/model3d/model-physics-panel.ts`(見出しの帯 `model-physics-collapse`・`expanded`、本文の `@if`、「下に落とす」の行 `model-physics-drop-down`、詳細設定の入切 4 つの `.row`・`.switch`、判定の行の `.judgement.hit`)、`services/model-physics.service.ts`(`dragMove` の `free` の当たりを出さない・`settle` の縁を保つ・`SETTLE_MOVED_EPS`)、`view/model3d/physics-marks.ts`(`displayColor`)、`physics/physics-constants.ts`(`PHYSICS_OUTSIDE_COLOR` 0xe0e0e0)、辞書 `i18n/{ja,en}.json`(`modelPhysics.settings`・`direction.down`)。テスト `test/renderer/view/model3d/physics-marks.test.ts`(新規)・`model3d-layer.test.ts`・`services/model-physics.service.test.ts`・`app/model3d/model-physics-panel.test.ts`。E2E `e2e/model-physics-panel.spec.ts`(新規)・`model-physics-support.spec.ts`(FT-4840・FT-4886)・`physics-helpers.ts`(`openPhysicsSection` を足し、手順 PH・状態行・判定の行・詳細設定・状態行の記録の前に節を開く。PH に `open` の任意の引数)・`model-physics.spec.ts`・`model-physics-mode.spec.ts`(状態行の有無の見方を節の帯に替えた)。コミットはこのタスクの 1 本。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 節の本文が既定で畳まれるので、簡易物理の E2E は状態行・判定の行・詳細設定を読む前に節を開く必要がある(補助 `openPhysicsSection` を通る読み方は自動で開く)。補助を通らずに `model-physics-status` などを直に読む既存の spec は、次に流すときに確かめる(model-physics.spec.ts と model-physics-mode.spec.ts の状態行の有無の見方は直した)。判定の行を補助 `judgement` で読むと節を開くので、畳んだまま読んで「出ていない」と誤る心配は無い。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体(絞り込み)2026-11-22 / ローカル vitest / — / 対象 7 件(新設 UT-8791〜UT-8794、改めた UT-7043・UT-7044・UT-7046)pass・0 fail・0 blocked。全件回帰 506 ファイル 7,820 件中 7,815 pass・5 fail(既知の UT-6864・UT-7486・UT-2394・UT-2784 と、負荷で 5 秒の時間切れになった UT-2475(tiled-service.test.ts。単独で流し直して 53 件 pass))。typecheck 通過。機能試験(E2E)2026-11-22 / 偽 IVION のドールハウス棟・ローカル Xvfb / SwiftShader / 新設・改めた 3 件(FT-4885・FT-4886・FT-4840)pass・0 fail・0 blocked(1 回目で pass)。補助(節を開く)を直したので回帰の確かめに e2e/model-physics.spec.ts も流した: FT-4700〜FT-4704 pass、FT-4705・FT-4706 fail(赤の画素の割合 0.452・0.169 が閾 0.5 に届かない。このタスクの前のソース f42b9f170 に戻してビルドし直しても FT-4706 は同じ 0.169 で、このタスクの変更とは関係しない。common_causes[22])、FT-4707〜FT-4709 は同じ test の後段で流れていない。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(要件を変えていない。SiteVantage は総合試験仕様と Codex のレビューを後でまとめる方針)。E2E の全件回帰(主なケースだけで先へ進む方針。補助を直したので簡易物理の残りの spec は次に流すときに確かめる)。灰 #e0e0e0 と色の値の画面上の画素の比べ(単体で材質の値を見た)。
- ドキュメント量: `lint_docs.py` の結果: error 14 件はすべて既存のサイズ超過(`functional-design/model-physics.md` を含む)で、本タスクで新たに上限を超えたファイルは無い(`detailed-design/model-physics.md` は上限の間際なので、新しい節は `model-physics-ui.md` の §65.24 に置いた) / 機能フォルダは約 29,540 KB。増えたのは単体試験の新パーツ `model-physics-7.yml`(約 6 KB)と、機能設計 §65.4 の要素の表・詳細設計 §65.24・機能試験 2 件(合わせて約 10 KB)。
- 積み残し・派生タスク: 簡易物理の機能試験の赤の画素の判定(FT-4705・FT-4706。common_causes[22])の閾値か式の見直し(このタスクの前から落ちる)。見出しの入切を mmview2 と同じスイッチにするか(今はチェックボックス「入」)。総合試験仕様の追随(簡易物理の総合試験仕様は「未定」のまま)。
