---
id: 20261105-site-vantage-poi-tools
type: feature-modify
title: SiteVantage — 右パネルに mmview2 の POIツール相当の区画を足す
feature: site-vantage
target: site-vantage/(main の IVION の POI の読み書き・ファイルの口、renderer の右パネルの POI の区画とダイアログ、E2E の支え)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「いまのPOIの一覧は削除して、mmview2のPOIツール相当を右パネルに足してください。」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 右パネルに POIツールを足す(機能の修正・改造)

## 1. やりたいこと

mmview2 の POIツール(docs/features/poi-tools。POI 一覧・位置登録モード・xlsx インポート・xlsx エクスポート・POIリンク書出し・POI一括編集の 6 区分)に相当するものを、SiteVantage の右パネルの POI の区画に足す。左パネルの POI 一覧(sv-poi-list)の削除と左ツールバーへの作り変えは別の担当(site-vantage-left-toolbar)が行う。作業は `site-vantage-poi-tools` ブランチ(worktree `.claude/worktrees/sv-poitools`)で行う。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- いまの POI の一覧は削除して、mmview2 の POIツール相当を右パネルに足す。

オーケストレータが置いた前提:

- mmview2 の 6 区分を移す。IVION SDK 頼みの部分(画面のクリックで位置を取る等)は SiteVantage 自前の 3D ビューでの拾い方に置き換える。移す / 省くの判断は設計書に表で書く。
- IVION から読む部分は本物の IVION(kke、dev-site-vantage)で応答の形を確かめる。本物は読み取りだけで、POI の作成・更新・削除は本物へ投げない。書き込みの形は mmview2 のコードと既存の資料から決め、偽 IVION で試す。設計書に「書き込みは本物で未確認」と書く。
- 認証は今の方式(mandate)のまま。ja / en・ダーク / ライト。
- 正常系の基本だけを試す。総合試験仕様・Codex レビュー・負荷・異常系は後回し。
- 追加指示(2026-11-05): 設定パネルの「POI を表示」(showPois)を POI の区画へ移し、設定パネルから外す(他の項目は site-vantage-right-split の担当)。right-sections.ts・right-panel.ts の変更は POI の区画まわりの最小限にする。
- 進め方: POI 一覧(右パネル版)・xlsx エクスポート・POIリンク書出しを先に仕上げてコミットし、続けて位置登録・xlsx インポート・一括編集へ進む。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 本物の IVION(kke)で読み取りの応答の形を確かめる
- [x] 2. 要件・機能設計・詳細設計 — 要件 `requirements/poi-tools.md`(REQ-400〜410・AC-800〜811)、機能設計 §26(移す / 省くの表は §26.1)、詳細設計 §26、UI 図 `ui/poi-tools.drawio`
- [x] 3. 単体試験仕様と正常系の機能試験仕様 — `test-unit/poi-tools.yml`(UT-3400〜3461 の 37 件)、`test-functional/poi-tools.yml`(FT-1900〜1911)
- [x] 4. 実装(前半: 一覧・エクスポート・POIリンク書出し)→ 単体試験 → コミット
- [x] 5. 実装(後半: 位置登録・インポート・一括編集)→ 単体試験 → コミット(前半と後半は同じ回で仕上がったので 1 つのコミットにした)
- [x] 6. E2E(偽 IVION)と本物の確かめ(kke、読み取りだけ)
- [ ] 7. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。画面の見え方と操作感を実物で判断するため。
- 番号の帯(並行の sv-ltoolbar・sv-rsplit を避けて離した): REQ-400〜REQ-449 / AC-800〜AC-869 / 要件・機能設計・詳細設計の §26(`requirements/poi-tools.md`・`functional-design/poi-tools.md`・`detailed-design/poi-tools.md`)/ UT-3400〜UT-3499・UT-W2000〜UT-W2099(`test-unit/poi-tools.yml`)/ FT-1900〜FT-1949(`test-functional/poi-tools.yml`)。
- 決定(推奨案で決めたもの):
  1. 区画は新しく足さず、これまでの POI の区画(ID `poi`)を「POIツール」にした(右ツールバーのアイコンと設定の `panels.right.section` の値を変えずに済み、並行の右パネルの分割と衝突しにくい)。POI の詳細は区画の下部に出す。
  2. 「POI を表示」(showPois)は表示の設定から POIツールの区画へ移した(追加指示)。
  3. 書き込みは main が直前の `pois:list` で受けたままの行を控え、変える項目だけを重ねて `PUT` する(本物の行は `security`・`point_of_view`・`custom_data` など SiteVantage が読まない項目を持つため)。作成は mkr2poi と同じ項目で `POST`、削除は `DELETE /pois/{id}`。
  4. xlsx・CSV はレンダラで SheetJS 0.20.3(mmview2 と同じ配布元の tarball)で読み書きし、main はファイルの画面と読み書きだけを持つ(パスをレンダラへ渡さない)。
  5. 共有 URL は IVION の URL(`{instance}/?site=&poi=`)に固定した(mmview2 の URL が無いため)。
  6. 一括編集の権限の選択肢は `GET /api/site/{id}/groups` の木と、`GET /api/user` の `site_permissions` に `CAN_MAKE_PUBLIC` があるときの「公開」(mmview2 の `buildSelectableGroups` と同じ字下げ)。
  7. インポートは同じ ID の行を 1 つの POI にまとめ、確かめの件数と結果をそろえた(mmview2 の P-8 を持ち込まない)。テンプレートが無いので既定値(スキップ 0・ID 列 0・タイトル `{{C0}}`・カテゴリ列 1)から始める。
- 省いたもの(機能設計 §26.1 の表): テナントの契約・GlobalAdmin・プロファイルの出し分け、`/api/v2` のインポートのテンプレート、テナント設定の CSV の可否、カテゴリ絞込・エリア絞込、メインのビューの範囲の絞り込みと隠れた POI、ピンの連動、CAD モデル POI・共有計測 POI の表示設定、インポートの位置取り込みモード・表示 / 編集グループの選択・POI プレビュー・Handlebars の構文とヘルパー、CAD の再配置モードとの排他、マップビューの z=0 の拾い方。

### 4.1. 本物の IVION(kke)で確かめたこと(2026-11-05、読み取りだけ)

- `GET /api/site/{id}/pois`(RVCテスト２ は 68 件): 行は `security`(`group_read`・`group_write`・`can_write`)・`id`・`scs_location`・`scs_orientation`・`dataset_location`・`dataset_orientation`・`dataset_id`・`poi_type_id`・`site_model_entity_id`・`titles`・`descriptions`・`icon`・`custom_data`・`importance`・`visibility_check`・`point_of_view`・`updated_date`・`attributes`(値は文字列。mmview2 の `RvcPoiModel` などを含む)。
- `GET /api/site/{id}/groups`: サイトの利用者グループの木(`id`・`name`・`site_id`・`child_groups`・`security`・`attributes` など。Admin > Editor > Viewer・PartnerSharedPOIEditor)。
- `GET /api/user`: `groups`・`primary_groups`・`site_permissions`(サイトごとの権限の名前。`CAN_MAKE_PUBLIC`・`CAN_CREATE_POIS` など)・`site_default_group_read`・`site_default_group_write`。
- `GET /api/site/{id}/site_model` の要素の ID が POI の `site_model_entity_id` と合い、エンティティの名前「事務所NS > 10FL」を出せた。
- 書き込みの口(`POST`・`PUT` の `pois`、`DELETE` の `pois/{id}`)は本物へ投げていない。形は mkr2poi(`srv/images/mkr2poi/processpano.py`)と mmview2(`carryin-route/route-model.service.ts` の削除)の使い方にそろえ、偽 IVION で試した。設計書(要件 §6.26.1・機能設計 §26.3)に「本物で未確認」と書いた。
- E2E の FT-1911(`e2e/kke.spec.ts`)で、一覧(35 件。内部の POI と位置未登録の POI を除いた数)・エクスポート・一括編集の権限の選択肢(公開・Admin・-Editor・- -Viewer・- -PartnerSharedPOIEditor)を本物で確かめた。削除・配置・インポート・更新は押していない。
- 確かめは `POST /api/auth/generate_tokens` で取ったトークンで読み取りの GET だけを投げた(トークンは出力していない)。

### 4.2. 取り込み

- origin/site-vantage(右パネルの分割 07c11cc47)を取り込んだ。「POI を表示」を POIツールへ移したので、残る操作の無くなった「設定」の区画を除いた(機能設計 §21.11 の予定どおり)。`settings-panel.ts` を削除し、`right-sections.ts` の `settings`・右ツールバーの下段(キャッシュだけになった)・辞書の区画の名前と見出しを除いた。覚えた `settings` は既定の区画(表示)で開く。右ツールバーの要件・設計・試験仕様の該当の記述と試験を合わせた。

### 4.3. 試験の結果(2026-11-05)

- vitest の全件(取り込みの後): 5,360 件のうち 5,358 件が合格。落ちた 2 件は worktree で必ず落ちる UT-2394・UT-2784。足した 37 件(UT-3400〜3461)は全件合格。取り込みの前の回では UT-18 が 1 回落ち、単独では合格。
- 型チェック(`npm run typecheck`・`tsc -p e2e/tsconfig.json`)は 0 件。`npm run build` は成功。
- E2E(偽 IVION、取り込みの後): `e2e/poi-tools.spec.ts`(4 本。FT-1900〜1910)と `e2e/right-toolbar.spec.ts`(5 本)の 9 本が合格。ユーザーの指示(主なケースだけでよい)で、広い回帰は取り込みの後には流していない。取り込みの前に流した広い回帰では 146 本のうち 78 本まで進み、落ちたのは ft-failure の 6 本(FT-71・77・82・85・87・88。CSP・公開の口の数・多重起動などの前からの食い違いで、この変更と関係しない)と fake-ivion の 1 本(差し替えの drop の記録。この変更と関係しない)。
- 本物の確かめ: `e2e/kke.spec.ts` の FT-1911 が合格(取り込みの前)。スクリーンショットは `temp/site-vantage-ft-shots/FT-1911/`。
- 文書の検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_refs・check_code_doc_refs・check_doc_links・check_i18n_key_refs・check_test_env_features・check_test_results は 0 件。check_spec_source_paths の 6 件は ng-apps の spec(worktree の ng-apps に node_modules が無い)で、この変更と関係しない。

### 4.4. 残りの作業

- 6 区分(一覧・位置登録・インポート・エクスポート・POIリンク書出し・一括編集)はすべて実装した。未着手の区分は無い。
- 実物レビュー。
- 取り込みの後の広い E2E の回帰(ユーザーの指示で省いた)と、取り込みの後の FT-1911 の流し直し。
- 書き込みの口(POST・PUT・DELETE の pois)の本物での確認(本物は読み取りだけの方針のため未確認)。
- 機能試験・単体試験の結果ファイルへの記録(試験実行者の担当)、`INDEX.md` の再生成。
- フェーズ 7(総合試験仕様・Codex レビュー・異常系と負荷)。
- 左パネルの POI 一覧の削除は site-vantage-left-toolbar の担当(この枝では残している。e2e/poi.spec.ts は左の一覧を使ったまま)。
