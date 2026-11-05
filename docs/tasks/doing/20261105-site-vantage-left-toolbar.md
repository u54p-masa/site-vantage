---
id: 20261105-site-vantage-left-toolbar
type: feature-modify
title: SiteVantage — 左パネルを左端の縦のツールバーで節を切り替える形へ改め、左パネルの POI の一覧を除く
feature: site-vantage
target: site-vantage/(renderer の左パネルの枠・左ツールバー・トップバー・設定の左パネルの項目、E2E の支え)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「左パネルも右パネル同様に一番左にツールバーをもってそこで切り替えるようにしてください。」「左パネルは、インスタンスの選択とサイトの選択で１パネル。いまのPOIの一覧は削除して、mmview2のPOIツール相当を右パネルに足してください。」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 左パネルの左ツールバー(機能の修正・改造)

## 1. やりたいこと

今の左パネルは、接続先・ログイン・サイト・データセット・POI の節を縦に積んでいる。これを右パネルの右ツールバー(20261104-site-vantage-right-toolbar)の鏡写しとして、画面の左端の縦のツールバーのアイコンで節を切り替える形にする。あわせて左パネルの POI の一覧を除く(POI の一覧と検索は、右パネルに足す mmview2 の POI ツール相当が受け持つ。これは別の担当のタスク)。作業は `site-vantage-left-toolbar` ブランチ(worktree `.claude/worktrees/sv-ltoolbar`)で行う。

## 2. 決定事項

ユーザーの指示:

- 左パネルも右パネルと同じく、一番左にツールバーを持ち、そこで切り替える。
- 左パネルは、インスタンスの選択とサイトの選択で 1 つのパネルにする。
- 今の POI の一覧は削除する(mmview2 の POI ツール相当を右パネルに足すのは別の担当)。

オーケストレータが置いた前提:

- 左ツールバーは右ツールバーと同じ見た目・ボタンの大きさ・トグルの動き(開いている節のボタンをもう一度押すと閉じる)。今の出し分けの条件で使えない節のボタンは無効にする。
- 設定は `panels.left` に `section` を足す(右と同じ形、古い設定も読める)。節の定義は `src/shared/left-sections.ts` に右と対称に置く。
- データセットの一覧は、もう 1 つの左の節「データセット」に置く(推奨案。ユーザーは言及していない)。
- POI の一覧の部品は除くが、POI の取得の共通のサービス(`poi.service.ts` など)は残す。`right-sections.ts` にはなるべく触れない。
- 進め方: 正常系の基本だけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は後回し。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計 — 要件 `requirements/left-toolbar.md`(REQ-370〜375・AC-740〜745)、機能設計 §23、詳細設計 §24。POI の一覧を除いた分は要件 REQ-44・AC-80・AC-84、機能設計 §8.4.5、詳細設計 §9.1 を改めた
- [x] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/left-toolbar.yml`(UT-3200〜3203・UT-3210〜3214・UT-3220〜3223 の 13 件)、`test-functional/left-toolbar.yml`(FT-1800〜1804)、手順 LT(test-functional.md §2.15)。既存の UT-3002・UT-3021・UT-700、FT-1・FT-2・FT-6・FT-422・FT-1704 を改めた
- [x] 3. 実装 → 単体試験
- [x] 4. 既存の E2E の寄せと、正常系の E2E の見本 — `e2e/left-toolbar.spec.ts`(2 本。FT-1800〜1804)
- [ ] 5. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`): impl-first(右ツールバーと同じ)。
- 番号の帯: REQ-370〜389 / AC-740〜769 / 要件 §3.23・§4.23・§5.23・§6.23(`requirements/left-toolbar.md`)/ 機能設計 §23(`functional-design/left-toolbar.md`)/ 詳細設計 §24(`detailed-design/left-toolbar.md`)/ UT-3200〜3299・UT-W1900〜W1999(`test-unit/left-toolbar.yml`)/ FT-1800〜1849(`test-functional/left-toolbar.yml`)。並行の右パネルの POI ツール(sv-poitools)が右ツールバーの次の番号(§3.22・§22・REQ-350 帯など)を使えるよう 1 つ空けた。
- 決定(推奨案で決めたもの):
  1. 節は 2 つ。`site`(接続先とサイト: インスタンス・ログイン・サイトの一覧)と `dataset`(データセット)。データセットを別の節にしたのは推奨案(ユーザーは言及していない)。
  2. 既定の節は `site`。押せない節を覚えていた間も `site` を出す(右の `shownSection` と同じ形)。自動で節を替える契機は持たない(ログインの後は覚えた節へ自然に戻る)。
  3. データセットのアイコンは、これまでデータセットの一覧を出していなかった状態(インスタンス未選択、またはログインが無くオフラインで開けるサイトも無い)の間 `disabled`。
  4. アイコン: 右と同じ 16 × 16 の線画。site はサーバーの箱 2 段、dataset は重ねた 3 枚の板。区切り・下段・「⋯」は持たない。
  5. トップバーの `toggle-left` を除いた(右と同じ)。辞書の `top.toggleLeft` を除き、`leftToolbar` を足した。
  6. 押下の `pressSection` は right-toolbar-layout.ts のものを総称の関数にして共用した(右の振る舞いは変えていない)。`right-sections.ts` には触れていない。
  7. POI の一覧の部品 `poi-list.ts` を除いた。`PoiService`・`poi-text.ts`(絞り込み・並べ替え)・辞書の `pois` は右パネルの POI ツールのために残した。
- E2E の支え: `e2e/support/app.ts` に `openLeftSection`(手順 LT)と `closeLeftPanel` を置いた。`addInstance`・`selectInstance`・`openSite` は先に `openLeftSection('site')` を呼ぶ。起動の待ちは `instance-add` から `left-toolbar` に替えた(左パネルの節と開閉が設定に残るため)。データセットの部品を押す・見る spec(総合試験の st-* と ft-envk を含む)は、その前に `openLeftSection('dataset')` を呼ぶ形に寄せた。

### 4.1. 取り込み

- 2026-11-05 に origin/site-vantage(07c11cc47。右パネルの分割と Ubuntu 向けの配布物)を取り込んだ。衝突は目次の行(両方残す)・設定の既定の表(左は節を足し、右の既定は `display`)・右の詳細設計 §22.2(取り込んだ側の文に左の節の文を足す)・ft-shell と st-ui の開き直し(`openLeftSection('site')` と `openSection('display')`)・設定の既定値の単体試験(左に `section: 'site'`、右は `display`)で解いた。番号の帯は取り込んだ側(§28・§29、UT-3900 帯、FT-1980 帯)と重ならない。

- 2 回目: POI ツール(site-vantage-poi-tools)を含む origin/site-vantage を取り込んだ。衝突は test-functional.md の目次の行だけ(両方残す)。左の POI の一覧への参照(要件 REQ-44・AC-80・AC-84、機能設計 §8.4.5・§23、詳細設計 §9、試験仕様 §2.15)の「別のタスク」を POI ツールの機能設計 §26 への参照に改めた。`e2e/poi.spec.ts` は左の一覧を使わない形のまま取り込み側の区画(`openSection('poi')`)に合わさった。

### 4.2. 試験の結果(2026-11-05、取り込みの後)

- 2 回目の取り込みの後: vitest の全件 5,363 件のうち 5,361 件が合格(落ちた 2 件は既知の UT-2784・bim-ifc-webifc)。型チェック 0 件。E2E は `left-toolbar`・`right-toolbar`・`poi`・`poi-tools` の 13 本が合格(新しい依存 xlsx を worktree の node_modules へ入れて流した)。以下は 1 回目の取り込みの後の記録。

- vitest の全件: 5,302 件のうち 5,299 件が合格。落ちた 3 件は既知の UT-2784・bim-ifc-webifc(IFC の出力が無い)と、負荷で揺れる pin-job の UT-483(単独では 39 件とも合格)。足した 13 件(UT-3200〜3223)は全件合格。
- 型チェック: `npm run typecheck` と `tsc -p e2e/tsconfig.json` は 0 件。`node scripts/build.ts --production --test-hooks` は成功。
- E2E(ユーザーの指示で最も主なケースだけ): `e2e/left-toolbar.spec.ts`(2 本)と `e2e/right-toolbar.spec.ts`(5 本)の 7 本が合格(`env -u RVC_TEST_PASSWORD_DEV -u RVC_TEST_PASSWORD_DEV04`)。`e2e/poi.spec.ts`(2 本、一覧を除いた形)は取り込みの前の回で合格。
- 全体の流し直しは途中で止めた(ユーザーの指示)。止めるまでの 89 本のうち 81 本が合格、8 本が不合格: fake-ivion の「認証・署名・手順 S」(偽 IVION の口だけを fetch で試すもので、この変更で触っていないファイル)、FT-85(CSP の期待の文字列に `wasm-unsafe-eval` が無い。この変更と無関係)、FT-87・FT-88・FT-77・FT-82・FT-71・FT-416。後の 6 本は左パネルの節の切り替えとの関係を確かめていない(取り込み元の版との比べは止めた)。取り込みの前の回でデータセットの部品が隠れて落ちた ft-failure・ft-site・ft-view・ft-instance・ft-shell の各ケースは、`openLeftSection('dataset')` を足す形に寄せたが、寄せた後は流していない。

### 4.3. 残りの作業

- フェーズ 5(総合試験仕様・Codex レビュー・異常系と負荷の試験)。
- 既存の E2E の全体の流し直し。特に寄せた後の ft-failure(FT-73・74・76・78・79)・ft-site(FT-46〜49)・ft-view(FT-55・56・61)・ft-instance(FT-35)・ft-shell(FT-9・FT-14)と、取り込みの後に落ちた FT-71・FT-77・FT-82・FT-87・FT-88・FT-416 の原因の切り分け。総合試験の st-* は静的に寄せただけで流していない。
- 機能試験・単体試験の結果ファイルへの FT-1800〜1804・UT-3200 帯の記録(試験実行者の担当)。
- UI 図: 左ツールバーの UI 図(機能設計 §23.1)を描き、`ui/main-window.png`・`ui/login-states.png`・`ui/offline-logged-out.png`・`ui/poi-states.png`(左パネルの POI の節の状態を含む)を描き直す。`INDEX.md` の再生成。
- 辞書の `rightToolbar.poiNone` が残っていれば、左の一覧に触れる文言かを POI ツールの側で確かめる(衝突を避けて触っていない)。
