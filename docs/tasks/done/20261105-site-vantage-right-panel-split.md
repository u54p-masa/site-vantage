---
id: 20261105-site-vantage-right-panel-split
type: feature-modify
title: SiteVantage — 右パネルを機能ごとの区画に分け、右ツールバーのボタンで切り替える
feature: site-vantage
target: site-vantage/(renderer の右パネルの区画・設定の区画の中身の振り分け、右ツールバーの区画の表、E2E の支え)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「右パネルは機能毎にパネルをわけてツールバーのボタンで切り替えるようにして」"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — 右パネルを機能ごとの区画に分ける(機能の修正・改造)

## 1. やりたいこと

右ツールバー(20261104-site-vantage-right-toolbar)で区画を切り替える形になったが、「表示の設定」の区画に点群の表示・階の切り取りとクロップ・推論の部品の導入・部材の当てはめの設定・プレートのグループの編集・POI の表示が同居している。機能ごとに 1 つの区画へ分け、右ツールバーのボタンで切り替える。作業は `site-vantage-right-split` ブランチ(worktree `.claude/worktrees/sv-rsplit`)で行う。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- 右パネルは機能ごとにパネルを分けて、ツールバーのボタンで切り替える。

オーケストレータが置いた前提:

- 機能の設定はその機能の区画へ移す(推論の部品の導入 → AI のラベル付け、部材の当てはめの設定 → 部材の当てはめ、プレートのグループ → プレートの読み取り)。
- 点群の表示(点の上限・点の大きさ・背景色)を新しい区画「表示」に、階の切り取り・クロップを新しい区画「断面」に分ける。アイコンは右ツールバーの既存の描き方に合わせる。
- 「POI を表示」は移さない(POI の区画は sv-poitools の担当が作り変えている。POI の担当が POI ツールへ移す予定)。right-panel.ts の POI の区画には触らない。
- 「設定」の区画には機能に属さない全体の設定だけを残す。
- 保存済みの区画が消えた値・知らない値なら既定の区画へ落ちる(`isRightSection`)。
- 左パネル(app-shell.ts の左側)には触らない(sv-ltoolbar の担当)。
- 正常系の基本だけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は不要。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計 — 要件 `requirements/right-toolbar.md`(REQ-332・334・336 の改め、REQ-338・AC-679 を足す)、機能設計 §21.3・§21.6・§21.7・§21.9・§21.11、詳細設計 §22.1〜§22.5・§22.9
- [x] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/right-toolbar.yml`(UT-3000〜3022 の改め、UT-3030〜3035 を足す)・`test-unit/crop-view.yml` の UT-852、`test-functional/right-toolbar.yml`(FT-1700・FT-1702 の改め、FT-1705・FT-1706 を足す)、`test-functional.md` §2.14 の読み替え
- [x] 3. 実装 → 単体試験
- [x] 4. 既存の E2E の寄せと、正常系の E2E — `e2e/right-toolbar.spec.ts` に FT-1705・FT-1706 の見本 2 本を足した

## 4. 記録

- 試験仕様の順序(`flow`): design-first。振り分けの表(機能設計 §21.11)を先に決めてから部品を分けた。
- 番号の帯: 右ツールバーの帯の続き(REQ-338・AC-679・機能設計 §21.11・詳細設計 §22.9・UT-3030〜3035・FT-1705〜1706)。
- 決定(推奨案で決めたもの):
  1. 区画は 14 個。上段は「サイトの情報・POI の詳細」「表示・断面」「計測・体積の計測」「3D モデル・ライブラリ」「AI のラベル付け・プレートの読み取り・メッシュ化・部材の当てはめ」、下段は「設定・キャッシュ」。区画の ID は `display`(表示 / Display、目の絵柄)と `clip`(断面 / Clipping、箱の上面を切る面の絵柄)。
  2. 既定の区画を `settings` から `display` へ替えた。前の版で覚えた `settings` はそのまま「設定」で開く(知らない値は従来どおり既定へ落ちる。UT-3001)。
  3. 振り分け: 点の上限・点の大きさ・背景色 → 表示。クロップ・階の切り取り → 断面。推論の部品の入口 → AI のラベル付けの節の末尾(節の状態によらず出す)。プレートのグループの編集 → プレートの読み取り(もとから読み取りの欄に同じボタンがあったので表示の設定の側を除き、読み取りの欄を出さない「使えない」状態にも行を足した)。部材の当てはめの厚みとオブジェクト化の条件 → 部材の当てはめの節の末尾の「設定」(新しい部品 `bim/bim-settings.ts`)。
  4. 「POI を表示」は設定の区画に残した(POI の担当が POI のツールへ移す予定)。移した後に設定の区画に残るものが無ければ区画ごと除く(機能設計 §21.11)。言語・テーマはトップバーに残す(§21.5)。
  5. AI のラベル付けのアイコンは推論の部品が無くても出す(入口を持つため)。プレート・メッシュ化はこれまでどおり hidden の間は出さない。
  6. 推論の部品のダイアログを右パネルの直下(区画の外)へ移した。右ツールバー化の後、ダイアログは表示の設定の区画の中にあり、他の区画(プレート・メッシュ化・部材の当てはめの「推論の部品の画面を開く」)から開くと隠れた区画の中で見えなかった(右ツールバー化で生じた不具合をこの作業で直した)。
  7. 部材の当てはめの設定の誤りの testId を `bim-settings-range`・`bim-settings-pair` に改めた(同じ区画のオブジェクト化の範囲の選択欄 `bim-object-range` と重なるため)。
- E2E の寄せ: `openSection('settings')` で点の上限などを読んでいた ft-shell・ft-view・st-ui・st-failure は `display`、ft-crop は `clip`(起動の直後にも開く。FT-417 の当たりの確かめは点の大きさのスライダから箱のリセットへ替えた)、crop・dollhouse は `clip`、poi・kke の「POI を表示」は `settings`、inference-bundle は `aiLabel` を開く。

### 4.1. 試験の結果(2026-11-05)

- vitest の全件: 5,245 件のうち 5,241 件が合格。落ちた 4 件は worktree で必ず落ちる UT-2394・UT-2784 と、既知の不安定な UT-18、UT-1622(負荷の高い間。2 件とも単独では合格)。足した UT-3030〜3035 と改めた UT-3000〜3022・UT-852 は全件合格。
- 型チェック(`npm run typecheck`・`tsc -p e2e/tsconfig.json`)は 0 件、`npm run build` は成功。
- E2E(`env -u RVC_TEST_PASSWORD_DEV -u RVC_TEST_PASSWORD_DEV04 xvfb-run -a npx playwright test … --grep-invert FT-53`、`--test-hooks` でビルド):
  - right-toolbar・inference-bundle・crop・dollhouse・poi: 13 件すべて合格。
  - ft-shell・ft-view・ft-crop・ft-instance・ft-failure・ft-site・samples・plate・ai-label・pano-map・volume・measure・cache・model3d: 121 件のうち 115 件が合格。落ちた 6 件は ft-failure の FT-71・FT-77・FT-81・FT-85・FT-87・FT-88。FT-81 以外の 5 件は基の版(dca965eca)でも同じく落ちる(CSP の期待・公開の口の数など、期待が古い。この変更と関係しない)。FT-81 は単独で合格(負荷の高い間の知らせの閉じの待ち)。
- 文書の検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_doc_links・check_code_refs・check_code_doc_refs・check_i18n_key_refs・check_test_results は 0 件。check_spec_source_paths の 6 件は ng-apps の spec(この worktree の ng-apps に node_modules が無い)で、この変更と関係しない。

### 4.2. 残りの作業

- UI 図 `ui/right-toolbar.drawio` の描き直し(表示・断面のアイコン、設定の区画の名前)。今の図は「表示の設定」の頃のまま。`ui/main-window.png` は 2026-11-08 に実画面の撮影(ライト・ダーク)へ差し替え、`ui/main-window.drawio` は削除した(描き直しは要らない)。
- 「POI を表示」の POI のツールへの移し(POI の担当、sv-poitools)。移した後に設定の区画に残るものが無ければ区画ごと除く(機能設計 §21.11)。
- 機能試験・単体試験の結果ファイルへの FT-1705・FT-1706・UT-3030 帯の記録(試験実行者の担当)と `INDEX.md` の再生成。
- 窓の最小の高さ(640 px)で推論の部品があるとき、上段 12 個(高さ 516 px)が「⋯」へ畳まれうる(単体試験の式どおり。E2E では見ていない)。
- ft-failure の基の版から落ちる 5 件(FT-71・FT-77・FT-85・FT-87・FT-88)の期待の直し(別のタスク)。
