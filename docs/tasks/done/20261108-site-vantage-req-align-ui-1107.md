---
id: 20261108-site-vantage-req-align-ui-1107
type: feature-modify
title: SiteVantage — 2026-11-07 の UI の変更に取り残された要件を機能設計・コードに合わせて直す(文書のみ)
feature: site-vantage
target: docs/features/site-vantage/requirements/{s03-features,s05,model3d,model3d-2,cloud-settings,pano-map,hide-volume,model-physics,cache-download,bim,mesh-tiled}.md、docs/features/site-vantage/functional-design/crop.md、docs/features/site-vantage/test-system/{crop,crop-real-nonfunctional}.yml
status: done
created: 2026-11-08
issue: "20261108-site-vantage-spec-review-ui-1107 §5.1 で、2026-11-07 の UI の変更のとき機能設計・詳細設計・コードは直したが要件が取り残された箇所を 6 件報告した。"
interactive: false
flow: spec-first
---

# SiteVantage — 2026-11-07 の UI の変更への要件のそろえ(2026-11-08)

## 1. 要望

- [20261108-site-vantage-spec-review-ui-1107](20261108-site-vantage-spec-review-ui-1107.md) §5.1 の要件と機能設計の食い違い 6 件を、機能設計とコード(今の UI)を正として要件の側で直す。
- 要件を直したら、V 字の右の総合試験仕様の該当ケースも合わせる。コードは触らず、E2E は流さない。

## 2. 前提・判断

- 正は機能設計とコード。要件の REQ-n / AC-n は番号を変えず本文だけを直し、廃止したものは「(2026-11-07 に廃止)」を添えて残した(欠番にしない)。節の形(表かブロック)は今の形のまま。表のセルは 300 字以内。
- 箱のリセット: 機能設計 `crop.md` §9.14.3・§9.14.6 とコード(UI からの `CropService.reset` の呼び出しが無い)に合わせ、REQ-54 と AC-111 を廃止にした。箱を初めからやり直す形は「クロップを切って入れ直す」(切ると保存した箱を消し、入れると今の位置を中心にした 10 × 10 × 3 m の回していない箱で始まる。REQ-50・REQ-53)とした。同じ機能設計の中で残っていた §9.3・§9.4・§9.7・§9.12 のリセットの記述と §9.9 の対応表の REQ-54 の行も §9.14 に合わせた(§9.7・§9.12・§9.9 は指示書に挙がっていないが、同じ食い違いなので一緒に直した)。
- 総合試験 ST-402・ST-412・ST-414 は、今の UI に無い「リセット」の手順を除いた。ST-402 は入れられる条件だけを見るケースに、ST-412 は「切って入れ直すと既定の箱で始まり、開き直しても残る」ことと「矩形の設定にリセットが無い」ことを見るケースに、ST-414 は最後の段を切って入れ直す形に替えた。理由は各ケースの note に書いた。`test-system-results.yml` は触らない(3 件とも今は結果を持たない形のまま)。
- ST-412 を REQ-50・REQ-53・REQ-1051・AC-100・AC-108・AC-1504 の受入に足したので、要件の「対応する総合試験」の欄にも ST-412 を足した。
- 原点に合わせた読込: AC-193 に加え、REQ-99(`model3d.md` §7.4)の本文に残っていた「サイトの原点に置ける」「原点版は (0, 0, 0)」も直した(配置座標は配置ダイアログ REQ-100 で変えられる)。
- マーカーの遮蔽の置き場は、機能設計 `cloud-settings.md` §47・`pano-map.md` §20.5.12 に合わせ、各ペインの帯のアイコンボタンでペインごとに保存する、とした。
- 簡易物理(`model-physics.md`)の「階の切り取りだけでは入れない」は、コード(`ModelPhysicsService` が `CropService.settled`、すなわち矩形の箱を見る)に合わせ、「フロア・奥行きのモードの間も索引の範囲は矩形の箱」に替えた。
- `s03-features.md` §3.11 の見出し「ドールハウス表示・オービット・階の切り取り」は、他の文書が節番号と題で指しうるので変えていない(節の冒頭で廃止を述べている)。
- E2E の実行、UI 画像の撮り直し、機能試験仕様の更新はユーザー指示で後回し。

## 3. 変更

- `requirements/s03-features.md`: REQ-54 を廃止に。REQ-1051 の矩形の設定からリセットを除いた。REQ-25 のキャッシュの節を左パネル(左ツールバーの 5 番目の節。§3.23)に。§3.7 の PIN の階を「クロップのフロアのモードの階」に。REQ-50・REQ-53・REQ-1051 の対応する総合試験に ST-412 を足した。
- `requirements/s05.md`: AC-111 を廃止に。AC-1504 のリセットの項を「リセットが無いこと」に。AC-100・AC-108・AC-1504 の総合試験の欄に ST-412 を足した。
- `requirements/model3d.md`(REQ-99)・`model3d-2.md`(AC-193): 原点に合わせた読込を除いた。
- `requirements/cloud-settings.md` §6.47: マーカー(遮蔽)は帯のアイコンボタン(REQ-565)とした。
- `requirements/pano-map.md` REQ-565: 置き場の項の食い違いを解いた。
- `requirements/hide-volume.md`・`model-physics.md`・`cache-download.md`: 廃止した階の切り取りを今の機能として書く文を、クロップのモードの形に直した。`bim.md`・`mesh-tiled.md`: 「階の切り取り(REQ-73)」の呼び名を「REQ-73 の読み方の階(クロップのフロアのモードと同じ)」に改めた。
- `functional-design/crop.md`: §9.3・§9.4・§9.7・§9.12 のリセットの記述を §9.14 に合わせ、§9.9 の REQ-54 の行に廃止を添えた。
- `test-system/crop.yml`: 冒頭の注釈、ST-402・ST-412 を改めた。`test-system/crop-real-nonfunctional.yml`: ST-414 を改めた。
- `INDEX.md` を作り直した。

### 3.1. 追加の直し(2026-11-08、コーディネータの指示。§5 の初版の残りのうち文書で片付くもの)

- `functional-design/model3d-2.md` §13.11: 配置ダイアログの表の「配置座標」の「原点版は 0」を、原点に合わせた読込は 2026-11-07 に除いた形(原点へ置くときは欄を 0 にする)に直した。
- `functional-design/model-physics.md` §65.5.1・`detailed-design/model-physics.md`: 索引に入れる点の「階の切り取り」を「クロップのフロア・奥行きのモード」に替え、どのモードでも索引の範囲は矩形の箱(`CropService.settled`)とした。詳細設計の `settled` の説明からリセットを外し、`CropService.reset()` に呼び手が無いことを添えた。
- `detailed-design/crop.md`(ファイル構成の表、§10.4 の `setCrop`、§10.6 の選び直し、§10.8 のリセット、副ペインのポップオーバーの矩形の項)・`detailed-design/crop-view.md`(`setCrop`): 関数の記述は残し、「`CropService.reset()` は 2026-11-07 に UI から外れ、呼び手が無い(除去は別タスク)」を添えた。副ペインのポップオーバーの項にあった「副ペインの自分の箱の `crop-reset` は残す」は、同じ文書の `resetPaneBox` の項・機能設計 §9.14.6・コード(`crop-reset` が renderer に無い)と食い違うので、同日の追加指示で除いた形に直した。
- `functional-design/crop.md` §9.9: FT-415 は今、入れたときの箱がサイトの箱の広がりと再起動で変わらないことを見る(`test-functional/crop.yml`。design_ref §9.3・§9.4・§9.7)ので、REQ-54 の行から REQ-50・REQ-53 の行へ移し、REQ-54 の行は「なし」にした。yml は触っていない。

## 4. 確認

- `python3 tests/check_docs_yaml.py --feature site-vantage`: エラー 0 件(exit 0)。
- `python3 tests/check_design_refs.py --feature site-vantage`: エラー 0 件(exit 0)。
- `python3 tests/check_i18n_key_refs.py --feature site-vantage`: エラー 0 件(exit 0)。
- `python3 tests/check_code_refs.py --feature site-vantage`: エラー 0 件(exit 0)。
- `python3 tests/check_doc_links.py`: 切れ 0(exit 0)。
- §3.1 の後: 上の 5 つと `python3 tests/check_code_doc_refs.py --feature site-vantage` をもう一度流し、いずれも exit 0。
- `python3 /workspace/temp/rvc-dev-model/scripts/build_doc_index.py docs/features/site-vantage`: INDEX.md を書き直した。

## 5. 残した課題

- (§3.1 で片付けた)機能設計 `model3d-2.md` §13.11 の「原点版は 0」、機能設計・詳細設計 `model-physics.md` の「階の切り取り」、詳細設計 `crop.md`・`crop-view.md`・`model-physics.md` のリセットの記述、機能設計 `crop.md` §9.9 の FT-415 の行。
- コードの `CropService.reset()`・`resetPaneBox` は UI から呼ばれないまま残っている。除去は別タスク(詳細設計にはその旨を添えた)。
- ST-402・ST-412・ST-414 の実行(E2E)は後回し。
