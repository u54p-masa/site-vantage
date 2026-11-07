---
id: 20261104-site-vantage-right-toolbar
type: feature-modify
title: SiteVantage — 右パネルの切り替えを上部のタブから右端の縦のツールバーのアイコンへ改める
feature: site-vantage
target: site-vantage/(renderer の右パネルの切り替えの枠・トップバー・設定の右パネルの項目、E2E の支え)
status: doing
created: 2026-11-04
issue: "2026-11-04 のユーザー指示「右パネルの切り替えは右のツールバーにして。mmview2 のような感じで」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 右パネルの切り替えを右のツールバーへ(機能の修正・改造)

## 1. やりたいこと

今の右パネルは上部のタブ(表示 / 3D モデル / ライブラリ)で中身を切り替え、「表示」のタブの中に表示の設定・体積・計測・サイトの情報・AI のラベル付け・プレート・メッシュ化・部材の当てはめ・キャッシュの節を縦に並べている。これを mmview2 の右ツールバー(docs/features/right-toolbar-logo-user)のように、画面の右端の縦のツールバーのアイコンで区画を切り替える形にする。作業は `site-vantage-right-toolbar` ブランチ(worktree `.claude/worktrees/sv-rtoolbar`)で行う。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- 右パネルの切り替えは右のツールバーにする。mmview2 のような感じで。

オーケストレータが置いた前提(推奨案は実装者が決めて §4 に書く):

- mmview2 から写すもの: アイコンの縦の並び・区切り・選ぶと開き同じアイコンで閉じる・ホバーの題(title・aria-label)・下端の固定の項目・開いていた区画の記憶・既定で開く区画・狭い画面での折りたたみ。
- 今のタブ・区画をそれぞれツールバーのアイコンにする。並び順とまとめ方・アイコン・ヘッダの右端の置き場は推奨案で決める。
- 各区画の中身には手を入れず、切り替えの枠と配置だけを変える(並行の sv-maptiles・sv-dhnormal との衝突を減らす)。
- アイコンは今のアプリの描き方(インラインの SVG)でそろえ、新しい依存は足さない。
- 右パネルの幅と開閉の保存は今の設定と互換に保ち、開いていた区画も保存する。
- ja / en の辞書と dark / light のテーマに合わせる。
- E2E の支えに区画を開く関数を 1 つ置き、全部の spec をそれに寄せる。仕様の yml の手順の文言もそろえる。
- 進め方(ユーザーの方針): 正常系の基本だけを試す。異常系・負荷・総合試験仕様・Codex のレビューは後回し。本物の IVION の確かめはスクリーンショット 1 回(kke、読み取りだけ)。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計 — 要件 `requirements/right-toolbar.md`(REQ-330〜337・AC-670〜678)、機能設計 §21、詳細設計 §22、UI 図 `ui/right-toolbar.drawio`
- [x] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/right-toolbar.yml`(UT-3000〜3003・UT-3010〜3017・UT-3020〜3023 の 16 件)、`test-functional/right-toolbar.yml`(FT-1700〜1704)
- [x] 3. 実装 → 単体試験
- [x] 4. 既存の E2E の寄せと、正常系の E2E の見本 — `e2e/right-toolbar.spec.ts`(3 本。FT-1700〜1704)
- [x] 5. 本物の IVION(kke)のスクリーンショット — `e2e/kke.spec.ts` の FT-53 にサイトの情報の区画を開いた画面の `right-toolbar.png` を足した
- [ ] 6. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。並びとアイコンの見え方は実物で判断するため。
- 番号の帯: REQ-330〜349 / AC-670〜699 / 要件 §3.21・§4.21・§5.21・§6.21(`requirements/right-toolbar.md`)/ 機能設計 §21(`functional-design/right-toolbar.md`)/ 詳細設計 §22(`detailed-design/right-toolbar.md`)/ UT-3000〜3099・UT-W1700〜W1799(`test-unit/right-toolbar.yml`)/ FT-1700〜1749(`test-functional/right-toolbar.yml`)。並行の sv-dhnormal の FT-1600 帯と UT-1061〜 帯、sv-maptiles の pano-map の帯を避けた。
- 決定(推奨案で決めたもの):
  1. 区画は 12 個。これまでの「表示」のタブの節を 1 つずつ区画にし、3D モデルとライブラリと合わせた。POI の詳細も区画にした(選んでいない間は案内)。
  2. 並び: 上段は「サイトの情報・POI の詳細」「計測・体積の計測」「3D モデル・ライブラリ」「AI のラベル付け・プレートの読み取り・メッシュ化・部材の当てはめ」の 4 つのまとまりを区切りの線で分ける。下段(下端に固定)は「表示の設定・キャッシュ」(アプリ全体の設定と保存の管理なので、mmview2 の下段のデータ管理・管理にならった)。mmview2 の区分の見出しの文字は写さず、線だけにした。
  3. 既定の区画は表示の設定(これまで「表示」のタブの先頭に見えていたもの)。
  4. アイコン: 計測の種類のアイコンと同じ 16 × 16 の線画のインラインの SVG。計測は計測の「距離」の絵柄をそのまま使い、他は同じ描き方で足した(丸の i・ピン・山・立方体・4 つの升・札・文字の板・三角形の網・煉瓦・つまみの線・円筒)。新しい依存は無い。
  5. ヘッダ: 右パネルの開閉のボタンはトップバーから除いた(mmview2 の右ツールバーを常に出すビルドと同じ)。言語・テーマ・ユーザー名のメニューはトップバーに残した(ログインしていない間も言語とテーマを切り替える必要があり、ユーザーのメニューはログアウトしか持たないため)。
  6. 保存: `panels.right` に `section` を足した(`open`・`width` はこれまでのキーのまま。区画の無い前の版の設定は表示の設定で読む)。閉じても区画は残し、出していない区画(推論の部品の無いときの AI・プレート・メッシュ化)を覚えていた間は既定の区画を出す。
  7. 区画の中身: 旧「表示」の区画の部品は右パネルが開いている間はすべて置いたまま隠す(区画を替えても入力中の値・進行中の表示・部品のダイアログを失わない。これまでの「表示」のタブと同じ置き方)。3D モデルとライブラリはこれまでのタブと同じく出している間だけ置く。
  8. 自動で替える契機は POI の選択だけ(これまでの「POI を選ぶと『表示』へ切り替える」の置き換え)。
  9. AI のラベル付け・プレートの読み取り・メッシュ化のアイコンは、その節が何も描かない状態(`hidden`)の間は出さない。
  10. 狭い画面の折りたたみは mmview2 の `foldRightToolbarTopByHeight` の式を写し、「⋯」のメニューへ畳む。ウィンドウの最小(640 px)では畳まない。
  11. 辞書: `rightToolbar` の名前空間を足し、使わなくなったトップバーの右パネルの開閉の題とタブの名前(表示・3D モデル・ライブラリ)を除いた。
- E2E の支え: `e2e/support/app.ts` に `openSection`(手順 RT)と `closeRightPanel` を置いた(手順 O はオブジェクト化で使われていたので RT とした)。既存の spec は、右パネルの区画の中を押す前に `openSection` を呼ぶ形に寄せた(区画は設定に残るので、起動し直した後も同じ区画が出る)。`toggle-right` を押していた ft-shell・st-ui・st-failure は `openSection('settings')`・`closeRightPanel` に替えた。
- 衝突を減らすため: `INDEX.md` は再生成していない(生成物。取り込みのときに作り直す)。区画の部品(settings-panel.ts など)には手を入れていない。

### 4.1. 取り込み

- 作業の途中で origin/site-vantage を 2 回取り込んだ(2D マップの区画 1c44d2ce2、ドールハウス・点の大きさ・背景色 3e49f9a74)。設定の `panels` は `left`・`right`(`section` を含む)・`map` の 3 つを残した。辞書は両方のキーを残し、test-functional.md のドールハウスの §2.13 の後に右ツールバーを §2.14 として置いた。

### 4.2. 試験の結果(2026-11-05、2 回目の取り込みの後)

- vitest の全件: 5,239 件のうち 5,237 件が合格。落ちた 2 件は既知の UT-2394・UT-2784(IFC の出力が無い)。足した 16 件(UT-3000〜3023)は全件合格。途中の回で UT-1385・UT-1902・UT-2046・UT-2475・UT-W1115・plate-csv が負荷の高い間に落ち、単独では全件合格した。
- 型チェック: `npm run typecheck` と `tsc -p e2e/tsconfig.json` は 0 件。`npm run build` は成功。
- E2E(`env -u RVC_TEST_PASSWORD_DEV -u RVC_TEST_PASSWORD_DEV04 xvfb-run -a npx playwright test <samples・fake-ivion・ft-shell・ft-view・ft-site・ft-instance・ft-crop と各機能の見本・mesh・mesh-tiled・bim・bim-residual・right-toolbar> --grep-invert FT-53`): 149 件のうち 146 件が合格。落ちた 3 件: FT-29(既知のときどき落ちるもの)、FT-15・FT-16(取り込んだドールハウスの改めで点の大きさの既定が減衰の 0.7 になり、期待の 2 px と食い違った。FT-15 の期待を 0.7 に、FT-16 の設定のファイルに方式「固定」を足して直した)。直した後に FT-15・FT-16・FT-29 を単独で流して 3 件とも合格。mesh・bim の見本は sv-bim の worktree の `inference/.venv` への一時の symlink で流した(後で消した)。
- 寄せの途中で直した試験の待ち: FT-31(方式を固定にしてからスライダが描き替わるのを待つ。取り込み前の変更でも、全件を流す負荷の下で点の大きさを読む前に描き替わらず落ちた)、FT-43(前のインスタンスの絞り込みの文言が残っている間に読まない)。どちらも取り込みの前の基の版では通り、この変更では描き替えの時間の差で落ちうるので、判定を変えずに待ちを足した。3 回ずつ流して合格。
- 本物の確かめ: `e2e/kke.spec.ts` の FT-53 は合格。スクリーンショットは `temp/site-vantage-ft-shots/FT-53/right-toolbar.png`(作業の報告ではスクラッチの `rtoolbar/kke-FT-53-right-toolbar.png` に写した)。
- 文書の検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_refs・check_code_doc_refs・check_doc_links・check_i18n_key_refs・check_test_env_features・check_test_results は 0 件。check_spec_source_paths の 6 件は ng-apps の spec(この worktree の ng-apps に node_modules が無い)で、この変更と関係しない。

### 4.3. 残りの作業

- フェーズ 6(総合試験仕様・Codex レビュー・異常系と負荷の試験)。
- 機能試験・単体試験の結果ファイルへの FT-1700〜1704・UT-3000 帯の記録(試験実行者の担当)。
- `INDEX.md` の再生成と、メイン画面の UI 図 `ui/main-window.png`(上部のタブの頃の右パネル)の描き直し。
- 「⋯」への折りたたみは単体試験だけで見ている(最小の窓では畳まないため E2E では起こらない)。
