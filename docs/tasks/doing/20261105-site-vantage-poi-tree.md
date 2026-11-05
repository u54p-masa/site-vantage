---
id: 20261105-site-vantage-poi-tree
type: feature-modify
title: SiteVantage — 左パネルに POI のグループ / タイプの木で表示を入切する節を足し、POI の印を IVION と同じ描き方にする
feature: site-vantage
target: site-vantage/(左ツールバーの節 POI、POI の表示の絞り込み、サイトごとの表示の設定の保存)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「POIはデフォルトでは全て非表示にしてください。左パネルにPOIのグループとタイプのツリーをIVIONと同様に表示するパネルを追加してください。そこで表示のON/OFFを設定できるようにしてください。そして設定をローカルに覚えるようにして、次回からは覚えた設定で表示するようにしてください。」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 左パネルに POI の表示の木を足す(機能の修正・改造)

## 1. やりたいこと

POI を既定で全部非表示にし、左パネルに IVION Web の POI のフィルタと同じグループ → タイプの木を出す節「POI」を足す。木のチェックで表示を入切し、サイトごとにローカルの設定へ覚えて次に同じサイトを開いたときに復元する。作業は `site-vantage-poi-tree` ブランチ(worktree `.claude/worktrees/sv-poitree`)で行う。

## 2. 決定事項

- ユーザーの指示は上の issue のとおり。
- 追加の指示(2026-11-05、ユーザー原文):「POIの描画のしかたもIVIONと同様にして。」(同じタスクで行う。パノラマの場所の印は別の担当なので POI の印だけ)
- オーケストレータが置いた前提: IVION から読む形は本物の kke で先に確かめる(読み取りのみ)。左ツールバーに節「POI」を足し、サイト未選択の間は押せない。覚えていないグループ / タイプは非表示。正常系の基本だけを試す(総合試験仕様・Codex レビュー・負荷・異常系は後回し)。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 本物の IVION(kke)で POI のグループ・タイプの形と、IVION Web の POI の画面・印の描き方を確かめる
- [x] 2. 要件・機能設計・詳細設計 — 要件 `requirements/poi-tree.md`(§3.33。REQ-500〜507・AC-920〜928)、機能設計・詳細設計 §33、UI 図 `ui/poi-tree.drawio`
- [x] 3. 単体試験仕様と正常系の機能試験仕様 — `test-unit/poi-tree.yml`(UT-4000〜4044 の 17 件)、`test-functional/poi-tree.yml`(FT-2000〜2004)
- [x] 4. 実装 → 単体試験 → コミット
- [x] 5. E2E(偽 IVION の主なケース)と本物の確かめ(kke、読み取りだけ)
- [ ] 6. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。木の見え方と印の描き方を実物で判断するため。
- 番号の帯: REQ-500〜519 / AC-920〜939 / 要件・機能設計・詳細設計の §33(当初 §31 で起こしたが、取り込んだ origin/site-vantage のパノラマの切り替わりの演出が §31 を使っていたので §33 へ改めた)/ UT-4000〜4049・UT-W3000〜3019 / FT-2000〜2019。

### 4.1. 本物の IVION(kke)で確かめたこと(2026-11-05、読み取りだけ)

- REST(`POST /api/auth/generate_tokens` で取ったトークンで GET だけ。トークンは出力していない): RVCテスト２(site 696456380062627)で `poi_type_groups` 20 件(`id`・`name`・`security`。NavVis 既定の 8 件は name が de と en だけ、自社の 12 件は ja と en。アイコン無し)、`poi_types` 55 件(`id`・`name`・`icon`(`img/poi_navvis/...` の相対)・`poi_type_group_id`・`visibility_zoom_min`・`visibility_zoom_max`)、`pois` 68 件。種類はどれも一覧に在るグループに属し、POI の `poi_type_id` はどれも一覧に在る種類(8 種類に偏る)。POI の `visibility_check` は 68 件すべて真。POI の `icon` は null・`poi/image/<site>/icon-*.png|jpg` の相対・`data:image/jpeg;base64` の 3 通り。グループと種類の木を返す別の口(`/api/poi_type_groups` など)は 404。
- IVION Web(版 12.1.6。headless の chrome でアカウント umeda_test のフォームから入り、読み取りだけ): 左の縦のツールの「POIs」に「All」→ グループ → 一段下げた種類(右端にアイコン)のチェックの木。グループ・種類とも名前の順、常に開いている、件数なし。編集の権限で「Add group」「Add category」。
- IVION Web の 3D(パノラマ)の印: 種類のアイコンの絵(青い四角に白い絵)そのままで約 32 px、台・縁・地面への線なし。ホバーで印の右に濃い半透明の帯の題名、選ぶと題名が残り左に詳細の画面。その位置で近くの他の POI(壁の向こう)は描かれていなかった。点群の表示に切り替えて引いた画面は、操作の窓が重なり撮れなかった(距離による大きさの変化は確かめきれていない。IVION の既定の振る舞いとして一定とした)。
- スクリーンショットは作業の一時フォルダにだけ置いた(リポジトリに入れていない。トークン・パスワードは写っていない)。

### 4.2. 決定(推奨案で決めたもの)

1. 「POI を表示」(showPois)は廃止し、表示の木の「すべて」へ寄せた。前の版の設定の値は読み捨てる(既定の全部非表示から始める)。`settings:update` の showPois は知らないキーとして拒む。
2. 保存は `settings.json` の `poiFilters`(`{instanceId, siteId, state: {types: 種類の ID の昇順, untyped}}` の列、500 組まで)。列に無い種類は外れなので、覚えていない種類(後から増えたもの)は非表示。インスタンスを除くとその行を捨てる。
3. 一覧に在るグループに属さない種類と、一覧に在る種類を持たない POI(「種類なし」)は最後の「グループなし」へ(kke の実在のグループ「その他」と分けた)。件数は IVION Web に無いが指示に従って足した。
4. POIツールの一覧は表示の入切と独立(全件)。出していない POI を一覧で選ぶと詳細と視点の移動はするが印は出ない。
5. 印の描き方: アイコンの四角 32 px・状態で大きさを変えない・ホバー / 選択で右に題名の名札・visibility_check の印は点群に 0.3 m の寄せで隠れ、隠れた印は選べない(当たりの判定で点群の拾いと比べる)。違えた点は機能設計 §33.7 の表(`data:` のアイコンは取りに行かず種類の絵、パノラマの表示の間の隠れとホバー・クリックは扱わない)。
6. アイコンを手元に持つ形はこれまでの POI の表示(main がインスタンスから取り、POI を含めた PIN に入れる)のままとした。

### 4.3. 試験の結果(2026-11-05、origin/site-vantage の取り込みの後)

- vitest の全件: 5,396 件のうち 5,390 件が合格。落ちた 6 件のうち 2 件は取り込みで足された形に追いつかせて直し(site-session の UT-600 の項目の数・UT-4031 がクロップのボタンの `crop.setEnabled(` を拾った)、単独で合格。残る 4 件は worktree で必ず落ちる UT-2394・UT-2784 と、並べて流したときだけ時間切れになる tiled-service・mesh-pano(単独では 76 件とも合格)。足した単体試験 UT-4000〜4044 は全件合格。
- 型チェック(`npm run typecheck`・`tsc -p e2e/tsconfig.json`)は 0 件。`node scripts/build.ts --production --test-hooks` は成功。
- E2E(偽 IVION): `poi-tree.spec.ts`(FT-2000〜2002 の 2 本)・`poi.spec.ts`(FT-2004 を含む見本)・`left-toolbar.spec.ts`(2 本)・`poi-tools.spec.ts`(4 本)・`right-toolbar.spec.ts`(5 本)の 14 本が合格(right-toolbar の POI の 1 本は既定が非表示になったので `showAllPois` を足して流し直した)。`poi.spec.ts` の見本は 501(visibility_check 真で点の箱の中)が点群に隠れて選べない(仕様どおり)ので、見本では隠れない形にした。スクリーンショットは `temp/site-vantage-ft-shots/poi-tree/`・`poi-sample/`。
- 本物(kke): `e2e/kke.spec.ts` の FT-2003 が合格。RVCテスト２で木のグループ 20、既定は「Showing 0 / 68」で印 0、「All」で印 68・「Showing 68 / 68」。画面は `temp/site-vantage-ft-shots/FT-2003/`。書き込みの要求は無い。
- 文書の検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_refs・check_code_doc_refs・check_doc_links・check_i18n_key_refs・check_test_env_features・check_test_results は 0 件。check_spec_source_paths の 6 件は ng-apps の既知のもの。
- 取り込み: origin/site-vantage(パノラマの円形ワイプ・クロップのボタン・ロケーションマーカーのボタン)をマージし、目次の衝突を解いて §31 → §33 に改めた。

### 4.4. 残り

- パノラマの表示の間の POI の隠れ(パノラマの深度)とホバー・クリック(パノラマの場所の印の受け口を作り直している担当と合わせる)。`data:` のアイコンの POI の絵。
- IVION Web の点群の表示での印の距離による大きさ・重なりの扱いの確認。
- 総合試験仕様・Codex レビュー・異常系と負荷。
