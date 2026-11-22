---
id: 20261122-site-vantage-measure-coord-system
type: feature-modify
title: SiteVantage — 計測の座標をサイト座標と地理座標で切り替えられるようにする
feature: site-vantage
target: site-vantage
status: doing
created: 2026-11-22
issue: "2026-11-22 ユーザー依頼: SiteVantage の todo 17 件の取り込みで見送った機能を起票して進める"
interactive: true                # 要件・機能設計を変更する場合はユーザーと壁打ちして決める(既定)
upstream_model:                  # 上流清書のモデル(fable=既定 / opus / sonnet)。簡単な清書は下げてトークン節約(SKILL §3.3)
flow:                            # 試験仕様の順序: spec-first(実装前に総合・機能試験仕様を直す / 従来)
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

### 4.1. 調べの結果(2026-11-22。kke の実環境には触れていない)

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

### 4.3. 記録欄

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): 対象外(調べの段で止めたため、設計・実装に入っていない)
- 壁打ちで合意したこと(該当する場合): なし(止めて報告。代案の選択は 4.2 の A を推奨)
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): なし(機能文書は変えていない。読んだのは機能設計 §12.13・§12.18.7・§20.4・§20.5、要件の計測の編集の範囲外の記述)
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 対象外
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: 対象外(作っていない)
- 主な実装(ファイル・コミット): なし
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): なし
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 実施なし
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 全範囲。変換の情報を持てる根拠が無いため(4.1)
- ドキュメント量: 機能フォルダの増分 0 KB
- 積み残し・派生タスク: 4.2 の A の kke での読み取りの確かめ(地図の北の向きの課題と同じ根)。依頼の帯(REQ-1200〜REQ-1204・AC-1830〜AC-1839・UT-9211〜UT-9240・FT-5025〜FT-5034、要件 §3.77・機能設計 §12.22・詳細設計 §13.22)は使っていない。

### 4.3. 追加の調べ(2026-11-22。IVION の SDK の本体を読んだ結果)

- ユーザー指摘「IVION の FrontEnd API で取れているなら REST(非公開を含む)で必ず取れる」を受けて、kke の index.html が読む SDK の本体(`frontend.iv-cdn.navvis.com/12.1.8/1/main.js` と chunk。公開の CDN で認証なし)を読んだ。
- `AffineRefSysRepository` が `GET /api/site/{site}/affine_ref_sys` の一覧を読み、各行の `name`・`parent_id`・`type`(`SITE` ほか)・`spatial_reference`(例 `EPSG:6677`)・`spatial_reference_string`(WKT)・`rx`・`ry`・`tx`・`ty`・`tz` から、`parent_id` をたどる平面のアフィンの連なりを組む。`spatial_reference` を持つ根で地理に結ぶ。`type` が `SITE` の行がサイト座標(`NAVVIS:LOCAL`)になる。
- 根の投影の定義は `ReferenceSystemRepository.getProj4Definition` が `GET /api/transform/proj4?srid=<番号>` で取り(応答 `proj4text`、要るなら `nadgridname`・`nadgridcontent`(base64))、proj4 に登録する。ほかに `GET /api/transform/reference_system/{name}`(`geodetic`・`name`・`description`・`proj4def`・`srtext`)と `GET /api/[site/{site}/]transform/reference_systems?query=&type=` がある。
- 代案 A は、この 2 つの口(affine_ref_sys の全行と proj4)を取り込みで読んで手元に持ち、main で proj4 を使って変換する形になる。
- kke での確かめ: `POST /api/auth/generate_tokens`(パスワードでのトークンの発行)を 1 回だけ試し、403 で断られたので再試行せずに止めた(ロックアウトの恐れのため)。応答の実物はまだ見ていない。
