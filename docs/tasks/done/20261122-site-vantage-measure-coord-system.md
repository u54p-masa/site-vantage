---
id: 20261122-site-vantage-measure-coord-system
type: feature-modify
title: SiteVantage — 計測の座標をサイト座標と地理座標で切り替えられるようにする
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-22
issue: "2026-11-22 ユーザー依頼: SiteVantage の todo 17 件の取り込みで見送った機能を起票して進める"
interactive: true                # 要件・機能設計を変更する場合はユーザーと壁打ちして決める(既定)
upstream_model:                  # 上流清書のモデル(fable=既定 / opus / sonnet)。簡単な清書は下げてトークン節約(SKILL §3.3)
flow: impl-first                 # 試験仕様の順序: spec-first(実装前に総合・機能試験仕様を直す / 従来)
                                 #                 impl-first(実装・実物レビューの後に直す。UI・使い勝手が論点のとき)
                                 # 要件・機能設計層を変える場合のみ意味を持つ。未指定なら /dev-task が開始時に尋ねる
---

# SiteVantage — 計測の座標をサイト座標と地理座標で切り替えられるようにする(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定を引き継ぐ): 挙動は mmview2 に合わせる。SiteVantage には (Beta) を付けない。

mmview2(IVION)は計測の座標の表示をサイト座標と地理座標で切り替えられる。計測の編集の操作(done の [20261115-site-vantage-measure-ivion-edit-ops](../done/20261115-site-vantage-measure-ivion-edit-ops.md))では、SiteVantage がサイトから地理座標系への変換の情報をオフラインで持たないので見送った。

- まず mmview2 がその情報をどこから得ているか(IVION の API・SDK の口)と、SiteVantage の IVION の取り込み(ivion-client)でそれを読み、サイトのデータと一緒に手元へ持てるかを調べる。
- 持てるなら、計測の詳細・カーソルの座標・書き出しの座標に、座標系の選択(サイト / 地理)を足す。持てないなら、その理由と代案を記録して止める。
- 変える所(見込み): `site-vantage/src/main/ivion-client*`・サイトのデータの保存、`view/measure-format.ts`、文書は計測とサイトの取り込みの節と対の試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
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

### 4.1. 調べの結果(2026-11-22。kke の実環境には触れていない)

(この節の「持てない」という結論は、§4.3 の SDK の本体の調べで覆った。経緯として残す。)

結論: 確かめられた情報の範囲では、SiteVantage はサイト座標から地理座標への変換の情報を IVION の REST から取って手元に持てない(持てると言える根拠が無い)。設計は変えず、ここで止める(status は doing のまま)。

- mmview2 の計測の座標系の切り替えは IVION の画面そのもので、mmview2 のコード(`ng-apps/projects/mmview2/src/app/ivion/measurement.service.ts` など)は計測の座標をサイト座標(`scs_geometry`)としてしか扱わない。mmview2 が地理座標を扱う所は、ドローンパノラマの `DroneTransformService`(`drone-pano/drone-transform.service.ts`)と CDF の書き出しの参照系の候補(`CdfPointcloudExportService._resolveReferenceSystemCandidates`)だけで、どちらも IVION の SDK の `api.transform.service`(`TransformServiceInterface`)を使う。順は `localReferenceSystemReady` → `downloadProj4Definition(EPSG 名)` → `getReferenceSystem` → `getTransform(系, crsLocal)`。
- SDK の公開型(`@navvis/ivion` の `api.d.ts`)で地理の基準に当たるのは、`TransformServiceInterface` の `crsLocal`(`NAVVIS:LOCAL`)と `crsGlobal`(WGS 84)、その間の `localToGlobal`・`globalToLocal`(proj4 による)と、`DatasetInterface.crs`(`ReferenceSystemInterface`: `name`・`geodetic`・`proj4def`・`srtext`)だけ。`NAVVIS:LOCAL` を地理にどう結ぶか(原点の緯度経度・軸の向き・投影)は型に無く、SDK の実体はインスタンスから実行時に読み込まれる(npm のパッケージは `api.d.ts` とローダの `api.js` だけ)ので、SDK がどの REST の応答から作っているかを手元で読めない。`TransformServiceInterface` の説明には局所の系が時々置き直される(relocated)とあり、局所の系とサイト座標が同じとも型からは言えない(mmview2 の CDF の書き出しは `NAVVIS:LOCAL` と `NAVVIS:Site` を別の候補として試す)。
- SiteVantage が読む REST の応答(`ivion-client.ts`・`site-session.ts`・`ipc.ts` の `sitesList`)は、`/api/sites` の行の `id`・`name`・`description`、datasets の行(`reference_system_id` など)、`affine_ref_sys/{ref}?include_site_transform=true` の `site_transform`(データセット → サイトの 12 項目)、images・pois の `scs_location`・`scs_orientation`・`dataset_location`・`dataset_orientation` で、どれもサイト座標かデータセット座標の中の置き方である。地図の北の向きの調べ(機能設計 §20.5 の「北の向き」、2026-11-07)と、POI の調べ(done の 20261105-site-vantage-poi-tools §4.1、2026-11-05 に kke で読み取り)でも、地理の項目は見つかっていない。偽 IVION(`e2e/fake-ivion/server.ts`)の `affine_ref_sys` も `id` と `site_transform` だけを返す。
- 手掛かりは 2 つあるが、どちらも実機で未確認: (1) `affine_ref_sys/{ref}` の応答の `site_transform` 以外の項目(データセットの参照系の土台の測地系と、それへのアフィンを持つ可能性。mmview2 も SiteVantage も `site_transform` しか読んでおらず、全体の形を記録した文書は無い)。(2) mmview2 のドローンパノラマの取り込み(done の 20260824-15-feature-import-drone-pano-edit)で「全 19 サイトの `location`(緯度経度と高さ)を読み取りで確認」とあるが、どの応答の項目かは書かれていない。サイトの代表点の緯度経度だけでは、サイト座標の軸と北の関係と投影が決まらないので、変換には足りない。
- このため偽 IVION の応答の形を、SDK の型・mmview2 のコードと文書から決められない(根拠の無い形を作ると、メモ「IVION は本物で先に確かめる」に反する)。

### 4.2. 代案(推奨順)

- A(推奨): kke のロックアウトの恐れが解けたら(合っている資格情報が確かめられたら)、読み取りだけで次を確かめる。`GET /api/sites` の行の全項目(`location` の有無と形)、`GET /api/site/{id}/datasets` の行の参照系の項目、`GET /api/site/{id}/affine_ref_sys/{ref}`(`include_site_transform` の有無の両方)の全項目。土台の測地系(EPSG 名か proj4 の定義)とアフィンが取れれば、PIN の記録に足してオフラインで持ち、main で proj4 により変換する(SiteVantage は proj4 を依存に持たないので足す。EPSG の定義は SDK の `downloadProj4Definition` に当たる取り寄せが要るので、記録に定義の文字列ごと残す)。同じ情報で地図の北の向き(`FloorMapService.north`)も決まる。
- B: 接続中に IVION の Web の SDK を隠した窓で読み込み、`localReferenceSystemReady` の後に `localToGlobal` で数点を変換して当てはめ、結果をサイトの記録に残す。SiteVantage は SDK を使わず REST だけで作っているので、窓・認証・通信の制限(`network-guard.ts`)の作りを大きく変える。`NAVVIS:LOCAL` とサイト座標が一致するかも確かめが要る。
- C: サイトごとに利用者が地理の基準を入れる(EPSG の名前と基準点 2 点、または原点の緯度経度と北の向き)。オフラインで動くが、IVION の値と食い違いうる。

### 4.3. 追加の調べ(2026-11-22。IVION の SDK の本体を読んだ結果)

- ユーザー指摘「IVION の FrontEnd API で取れているなら REST(非公開を含む)で必ず取れる」を受けて、kke の index.html が読む SDK の本体(`frontend.iv-cdn.navvis.com/12.1.8/1/main.js` と chunk。公開の CDN で認証なし)を読んだ。
- `AffineRefSysRepository` が `GET /api/site/{site}/affine_ref_sys` の一覧を読み、各行の `name`・`parent_id`・`type`(`SITE` ほか)・`spatial_reference`(例 `EPSG:6677`)・`spatial_reference_string`(WKT)・`rx`・`ry`・`tx`・`ty`・`tz` から、`parent_id` をたどる平面のアフィンの連なりを組む。`spatial_reference` を持つ根で地理に結ぶ。`type` が `SITE` の行がサイト座標(`NAVVIS:LOCAL`)になる。
- 根の投影の定義は `ReferenceSystemRepository.getProj4Definition` が `GET /api/transform/proj4?srid=<番号>` で取り(応答 `proj4text`、要るなら `nadgridname`・`nadgridcontent`(base64))、proj4 に登録する。ほかに `GET /api/transform/reference_system/{name}`(`geodetic`・`name`・`description`・`proj4def`・`srtext`)と `GET /api/[site/{site}/]transform/reference_systems?query=&type=` がある。
- 代案 A は、この 2 つの口(affine_ref_sys の全行と proj4)を取り込みで読んで手元に持ち、main で proj4 を使って変換する形になる。
- kke での確かめ: `POST /api/auth/generate_tokens`(パスワードでのトークンの発行)を 1 回だけ試し、403 で断られたので再試行せずに止めた(ロックアウトの恐れのため)。応答の実物はまだ見ていない。
- 2026-11-23 に SiteVantage と同じ mandate の承認で入ろうとしたところ、資格情報を送る前の `POST /api/auth/mandate/request` が 403 だった(2026-11-08 の ft-kke では通っていた)。パスワードは送っていない。kke 側の接続の制限か mandate の無効化を疑い、ユーザーの確認待ち。
- 2026-11-23 ユーザー情報: 403 の原因は kke の IVION のインスタンスそのものの障害で、API が全部使えない状態だった(資格情報や mandate の問題ではない)。ユーザーがサポートに調査を依頼済みで、実物で確かめられるのは 2026-11-24 以降の見込み。以後 kke には接続していない。

### 4.4. 記録欄

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点が画面(座標系の選択欄・地理座標の表記)と、実物の応答を確かめられない地理基準の読みの作りで、実装と E2E で形を確かめてから試験仕様を書いた。
- 壁打ちで合意したこと(該当する場合): 2026-11-23 ユーザー指示「ウで進めて」(実物の kke で確かめず、応答の形を IVION の SDK のコードから読んで作り、偽 IVION をその形に合わせる)。以下は 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。いずれも実物では確かめていない。
  - 読む口は `GET /api/site/{site}/affine_ref_sys`(一覧)と `GET /api/transform/proj4?srid=N`(根が EPSG のとき)。SDK の `AffineRefSysRepository.registerTransform` と同じく、SITE の行から親をたどり、親が無い行の `spatial_reference`(無ければ `spatial_reference_string` の WKT)を根の投影とする。
  - 変換の式は SDK の `AffineRefSysEntity.updateTransform` の行列(x' = rx·x − ry·y + tx、y' = ry·x + rx·y + ty、z' = z + tz。rx・ry は倍率込みの cos・sin)をサイトの行から根へ順に当て、根の投影から proj4 で EPSG:4326 へ写す。高さは根の投影の to_meter を掛ける(SDK の `GeodeticTransform` の `verticalUnitConversion`)。
  - 座標系の選択肢は「サイト座標」「地理座標(WGS 84)」の 2 つに絞った(IVION は任意の EPSG を選べるが、オフラインで使うには選んだ投影の定義を取り込みで持つ必要があるため。根の投影(例 平面直角座標系)を選べるようにするのは積み残し)。
  - 地理座標の表記は IVION の `MeasurementPointValueDisplayComponent` に合わせて経度・緯度を度(° 付き)、高さを単位系の長さにした。桁は IVION の最大の 8 桁に固定した(IVION は 3〜8 桁の可変)。詳細の見出しは 経度・緯度・Z、カーソルの座標は「経度 … 緯度 … Z …」。
  - 座標系の設定は単位系と同じく全体の設定 1 つ(IVION はサイトごとに持つ)。地理基準を持たないサイトでは設定が地理座標でもサイト座標で出し、選択欄の geo を disabled にして title で理由を出す。読めなかったことは知らせない。
  - 書き出しは CSV(見出しを lon・lat・z に替え、経度・緯度 8 桁・高さ 4 桁)と PDF(点の座標・副題)だけを座標系に従わせ、DXF はサイト座標のまま。
  - PIN は地理基準をサイトの記録 `geo_ref`(差分の確認に比べない)で 1 件残し、持たない・拒否・欠け・形の違いは残さずに続け、通信の失敗は PIN を止める。オフラインは記録を読み、古い PIN(記録の無いもの)は持たないとする。
  - proj4 は npm の `proj4` 2.22.0(2026-08-31 公開。2.23.0 は 2 週間に満たないので避けた)を `--save-exact` で足した。レンダラの束に入るのでオフラインで動く。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md で計測(機能設計 §12.13・§12.14・§12.18.7・§12.19、詳細設計 §13.19)とキャッシュ(機能設計 §7.7・§7.8・§7.15)を引いた。新設: 要件 §3.77・§5.77・§6.77(`requirements/measure-coords.md`、REQ-1200〜REQ-1202・AC-1830〜AC-1834)、機能設計 §12.22(`functional-design/measure-coords.md`)、詳細設計 §13.22(`detailed-design/measure-coords.md`)、単体試験仕様 `test-unit/measure-coords.yml`(UT-9211〜UT-9230)、機能試験仕様 `test-functional/measure-coords.yml`(FT-5025〜FT-5028)、UI 図 `ui/measure-coords.drawio`・`.png`。改め: requirements.md の目次と §6 の突き合わせていない項目の列、`requirements/measure-edit.md` §6.73・`requirements/measure-ivion.md` の範囲外の記述(座標系は §3.77 で扱う)、`functional-design/measure.md` の対応関係の表(REQ-1200〜REQ-1202)と §12.13 の座標系、`functional-design/measure-2.md` §12.18.7、functional-design.md・detailed-design.md の目次、test-unit.yml・test-functional.yml の meta.parts と計測の実行の行、`test-unit/measure-units.yml` の UT-9104 の期待(書き出しの流れの引数)。節番号は依頼どおり(要件 §3.77・機能設計 §12.22・詳細設計 §13.22)。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): スキップ。ユーザー指示で上流確認を省略・速度優先。総合試験仕様は後回し(SiteVantage の方針)で、REQ-1200〜REQ-1202 に対応する ST は未作成(要件の「対応する総合試験: 未定」)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点は上の壁打ちの列のとおり(選択肢を 2 つに絞ったこと・8 桁固定・全体の設定 1 つ・DXF をサイト座標のままにしたこと・選択欄の置き場が単位系の行の下)。
- 主な実装(ファイル・コミット): コミットはオーケストレータが行う。`site-vantage/src/shared/geo-ref.ts`(新設。行の読み・連なり・アフィン・記録の形)、`src/renderer/view/geo-convert.ts`(新設。proj4 での変換)、`src/main/site-session.ts`(`readGeoRef`・`#fetchGeoRef`・`#getJson`、`OfflineStore.geoRef`・`PinSource.readGeoRef`)、`src/main/ipc.ts`・`src/preload/preload.ts`・`src/shared/bridge-api.ts`(`site:geo-ref`、設定 `measureCoords`)、`src/main/cache/pin-job.ts`・`pin-ledger.ts`・`cache-service.ts`(記録 `geo_ref` と `geoRefSha`)、`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts`、`src/shared/measure.ts`(`MeasureCoords`・`ToGeo`・`MeasureFormat.geo`)、`src/renderer/view/measure-format.ts`(`formatDegree`・`coordParts`・`pointText`・`measureFormatOf` の第 2 引数・`cursorGeo`)、`src/renderer/app/measure-panel.ts`(選択欄 `measure-coords`・`detailRows`)、`src/renderer/services/measure.service.ts`(signal `geo`)、`src/renderer/app.config.ts`・`app/viewport.ts`・`app/floor-map.ts`・`view/measure-export.ts`・`services/measure-export.service.ts`、辞書 ja / en。`package.json`・`package-lock.json` に `proj4` 2.22.0(と依存の `mgrs`・`wkt-parser`)。偽 IVION: `e2e/fake-ivion/server.ts`(`affine_ref_sys` の一覧・`transform/proj4`・`setGeoRef`)、`e2e/fake-ivion/catalog.ts`(`PROJ4_DEFS`・`MEASURE_GEO_ROWS`、計測の棟に地理基準)。E2E `e2e/measure-coords.spec.ts`。単体 `test/shared/geo-ref.test.ts`・`test/renderer/view/geo-convert.test.ts`・`test/main/site-session-geo.test.ts`・`test/main/cache/pin-geo.test.ts`・`test/renderer/view/measure-coords.test.ts`、既存の `test/main/settings-store.test.ts`(UT-9224 を足し、既定の設定の列に `measureCoords`)。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): チャネルが 1 本(`site:geo-ref`)と設定の項目が 1 つ(`measureCoords`)増えたので、件数や項目の列を持つ既存の試験を直した(`test/shared/bridge-api.test.ts` の UT-175 と既定値、`test/main/ipc.test.ts` の UT-177 の 51 本、`test/main/preload.test.ts` の UT-182、`test/main/settings-store.test.ts` の UT-130・UT-131、`test/renderer/services/instance.service.test.ts` の UT-288、`test/renderer/view/measure-units.test.ts` の UT-9104・UT-9105 の原文の照合)。`test-unit/main-guard.yml` の UT-175 の期待の文はこのタスクの前から本数が古い(39 本・104 本。コードは 42 本・107 本だった)ので、今回の 43 本・108 本へ直すのは別に行う。サイトを開くたびに `affine_ref_sys` の一覧(と根が EPSG なら `transform/proj4`)を 1 回読むので、要求の本数を数える既存の E2E があれば 1〜2 本増える(偽 IVION は応答する。今回流した範囲では影響なし)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体 2026-11-23 / ローカルの devcontainer(共有の作業ツリー)/ vitest 全件 8,148 件中 pass 8,146・fail 2(既知の UT-2394・UT-2784。UT-6864・UT-7486 はこの回では fail しなかった)、新設 UT-9211〜UT-9230 の 20 件 pass、`npm run typecheck` 0 件。機能 2026-11-23 / 同じ環境・偽 IVION / ANGLE SwiftShader / `e2e/measure-coords.spec.ts` FT-5025〜FT-5028 の 4 件 pass(回帰の確かめに `e2e/measure-units.spec.ts` 3 件 pass)。総合: 実施なし。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 実 IVION(kke)での地理基準の応答の確かめ(kke のインスタンスの障害で API が使えない。§4.3)。2D フロアマップのラベル・カーソルの座標・PDF の地理座標は E2E で流していない(単体の UT-9226・UT-9228 で確かめた)。全件の E2E の回帰(方針で行わない)。総合試験(後回し)。
- ドキュメント量: 機能フォルダの増分 約 171 KB(md 3 本 20.5 KB・yml 2 本 23.3 KB・drawio 13.0 KB・png 114.5 KB)と既存の md・yml の数行。`lint_docs.py` は error 14・warning 1 で、どれも既知のサイズ超過と詳細設計の合計(このタスクで上限を超えたファイルは無い。新設の md は最大 10.5 KB)。検査(2026-11-23、/workspace): check_doc_links・check_test_results・check_docs_yaml・check_unit_test_ids・check_design_refs・check_i18n_key_refs・check_code_refs・check_code_doc_refs・check_spec_source_paths はすべて exit 0。
- 積み残し・派生タスク:
  - 実物(kke)との突き合わせ: kke のインスタンスが復旧した後(2026-11-24 以降の見込み)に、読み取りだけで `GET /api/site/{id}/affine_ref_sys` の行の全項目(`type` の値・`parent_id` のつながり・`spatial_reference` の形・`rx`・`ry` の値)と `GET /api/transform/proj4?srid=N` の応答(`proj4text`・格子の有無)を確かめ、偽 IVION(`catalog.ts` の `MEASURE_GEO_ROWS`・`PROJ4_DEFS`、`server.ts` の既定の行)をその形に合わせる。あわせて、同じサイトの点を IVION の画面の地理座標と SiteVantage の値で比べる(1 点で十分。経度・緯度 8 桁と高さ)。地理基準を持たないサイトが一覧に何を返すか(空の配列か投影の無い SITE の行か 404 か)も確かめる。応答の形は SDK(12.1.8)から読んだもので、実物(kke)との突き合わせは積み残し。
  - 根の投影(平面直角座標系など)を座標系の選択肢に足す(記録に定義を持つのでオフラインでも出せる)。IVION のように任意の EPSG を選ぶのは、取り込み時に定義を持てないので見送る。
  - 地図の北の向き(機能設計 §20.5 の「北の向き」の課題)は同じ地理基準から求められる(サイトの行から根への回転と投影の子午線収差)。別タスクで起こす。
  - 総合試験仕様(REQ-1200〜REQ-1202 の ST)は後回し。
