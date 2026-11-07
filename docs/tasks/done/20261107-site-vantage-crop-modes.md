---
id: 20261107-site-vantage-crop-modes
type: feature-modify
title: SiteVantage — クロップを帯の独立したボタン + 設定(▾)にし、クロップのモード(矩形 / フロア / 奥行き)を足し、右パネルの「断面」の区画を廃止する
feature: site-vantage
target: site-vantage/src/shared/crop-mode.ts(新規)、src/renderer/view/crop-mode.ts(新規)、src/renderer/app/crop-popover.ts(新規)、src/renderer/app/{viewport,view-toolbar,view-ops-menu,pane-3d,floor-map,status-line,right-panel,right-toolbar-layout}.ts、src/renderer/services/{crop,dollhouse,settings}.service.ts、src/renderer/view/{ceiling,cloud-material,cloud-view,lod-selector,site-view-controller,hide-volume}.ts、clip-panel.ts は削除、docs/features/site-vantage/{requirements,functional-design,detailed-design,test-unit} ほか
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示(視点の操作のパネルのスクリーンショット付き)「ここからクロップを除いて。クロップは独立した ON / OFF ボタンとして。さらにクロップは点群のボタンと同じように横に設定を開くのをつけて、クロップ ON のとき設定を開けるようにして」「クロップモード(矩形 / フロア / カット)」「断面のパネルは廃止して」"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — クロップを帯の独立したボタン + 設定(▾)にし、クロップのモードを足し、断面の区画を廃止する

## 1. 要望

- 視点の操作のパネル(カメラ・向き・固定)からクロップを除き、クロップを帯の独立した ON / OFF ボタンにする。点群のボタンと同じく横に設定の副ボタン(▾)を付け、クロップが ON のときだけ設定を開ける。
- 設定の中身: クロップモード(アイコン + 下に文字のタイルで切り替え)= 矩形(通常のクロップ)・フロア(上下だけクロップ)・カット(カメラのニア位置とファー位置でクロップ。「いいネーミングない?」)。矩形はクロップ領域表示(今の「箱の編集」)と座標軸の編集ギズモ表示(クロップ領域表示が ON のときだけ ON にできる)、フロアはフロア(階の選択)と高さ、カットはニアとファー。
- 右パネルの「断面」の区画は廃止する。

## 2. 前提・判断

- 追加のユーザー指示(2026-11-07、フロアと奥行きのパネルのスクリーンショット付き「高さは数値でも入れられるようにして。あともう少し幅を広くして」「これも同じく数値でも入れられるようにして」): 高さ・ニア・ファーの値の表示を数値の欄(`input type="number"`。確定で保存)にし、ポップオーバーの幅を 260 px から 320 px に広げた。辞書は `cropMode.meters` を `cropMode.unit`(単位 m)に替えた。
- 追加のユーザー指示(同日、矩形のパネルのスクリーンショット付き「レイアウト整えて(スイッチは右寄せ、ラベル折り返しなし)、リセットも右寄せ。あとリセットは不要」「クロップモードというラベル不要。あとボタンは横幅いっぱいになるように伸ばして」): 「クロップモード」の見出しを除き(aria-label には残す)、モードのタイルを 3 列で横幅いっぱいに、スイッチと欄を行の右端へ寄せ、名前は折り返さない。矩形のリセットのボタンは除いた(副ペインの自分の箱のリセットは残す)。

- 起動時の worktree が main から切られていて `site-vantage/` が無かったので、clean を確かめてからブランチを `site-vantage` の HEAD(58bec51f7)に付け直して作業した。
- **「カット」の名前**: 候補は「奥行き」「前後」「視距離」。**「奥行き」(en: Depth)を採った**。カメラから見た奥行き(視線方向の距離)のニアとファーの間だけを描く意味がそのまま読め、ニア / ファーの語とも合う。「前後」は矩形の箱の前後の面と紛れ、「視距離」は硬い。名前は辞書の `cropMode.depth` の 1 か所だけなので、後から変えやすい。
- **フロアの箱の作り方**: xy はサイトの箱いっぱい、z は [選んだ階の床, 床 + 高さ] の角 0 の箱(`floorCropBox`)を `CropService.viewBox` が作り、矩形の箱と同じ口(`SiteViewController.setCrop`)で当てる。したがって LOD の絞り込み・クロップのオービットの注視点(箱の中心 = サイトの水平の中心・その階の中ほどの高さ)・全体を表示・POI の印の出し方は矩形と同じに効く。枠・取っ手・ギズモと 2D フロアマップの箱は出さない(`CropController.setEditable(false)`、`CropService.mapBox` は null)。階の既定は床の最も低い階、高さの既定は同じ建物の 1 つ上の階の床まで(無ければ `floorCeiling(f) − 床` = 床 + 2.5 m か上端まで)、階が無い・読めないときは床 = サイトの箱の下面・高さ = サイトの箱の高さ。階を選び直すと高さは既定へ戻す(階ごとに階の高さが違うため)。
- **奥行きの作り方**: `CropBox` は鉛直の軸の周りしか回らないので、箱ではカメラの仰角を表せない。ブリーフの「カメラの向きの箱」の案に代えて、**視線方向の距離の 2 枚の平面(スラブ)**で切る。今の階の切り取りの仕組み(共有の `uCeiling` とノードごとの `uCeilingPlane`)をそのまま置き換え、共有の `uDepth`・`uDepthRange`(near, far)とノードごとの `uDepthPlane`(ノード基準の座標から 視線 · (点 − 視点) を求める係数)にした。係数は差で求めるので、原点から遠いサイト座標でも 32 ビットへ丸めた判定が倍精度と一致する(UT-7505 c)。描く前ごと(`beforeEachRender`)に視点が変わっていれば全ノードの係数を書き直す(ノードの数 × 4 項目で、点の配列は作り直さない)。LOD の選び直しには当てない(矩形・フロアだけ箱で絞る)。拾い(計測・POI の印)とスペースクリアの枠線の切り取りにも同じスラブを当てる。
- **フロア / 奥行きのオービットの注視点**: フロアは箱の中心(矩形と同じ)。奥行きは箱が無いときと同じ(範囲がカメラに付いて動くので、範囲の中心を注視点にすると回すたびに注視点が動いてしまうため)。向きのボタンでクロップ中に一人称からオービットへ替える条件も、`crop.active()` から `crop.viewBox() !== null`(矩形とフロア)に改めた。
- **副ペインの扱い**: 主ボタンはそのペインのクロップ(`PaneCrop` の off / own / linked)の入切で、入れるときはプライマリがクロップ中なら linked、でなければ own(`paneCropToggled`)。▾ のパネルの先頭に当て方の 2 択(自分の箱 / プライマリと同じ箱)のタイルを置いた。自分の箱は**矩形だけ**(モードはプライマリだけが持つ)にし、パネルにはリセット(`CropService.resetPaneBox`)と「矩形だけ」の 1 行を出す。プライマリと同じ箱はプライマリの設定に従い、矩形・フロアは同じ箱で切るが、**奥行きはプライマリのカメラに付くので副ペインには当てない**(副ペインを描く間 `uDepth` を偽にする)。
- 値の持ち方: 設定(`AppSettings`。アプリ全体で 1 組)に `cropMode`・`cropFloor: { floor: 床の z | null, height: m | null }`・`cropDepth: { near, far }` を足した(`src/shared/crop-mode.ts`。0.1〜1,000 m・0〜10,000 m・差 0.1 m 以上)。クロップの入切は今までどおりサイトごとの箱(`crops`)の有無で、モードを替えても矩形の箱は覚えておく。スライダーは動かす間は保存せず、離したときに保存する。
- **階の切り取りの廃止**: ドールハウスの `cut`・`ceiling`(`DollhouseService` の `cut`・`ceiling`・`effectiveCeiling`・`setCut`・`selectFloor`・`slide`・`commitSlide`)、`SiteViewController.setCeiling`、`CloudView.setCeiling`、`LodSelector.select` の天井の引数、状態行の「{height} m より上を除く」を除いた。保存の行の `cut`・`ceiling` は読むときに形だけ確かめて捨てる(前の版のファイルを読める)。`ceiling.ts` には `floorCeiling`・`floorOptions`・`showBox(site, crop)` だけを残した。体積の計測の天井(`volume.service.ts` の `ceilingBeforeRead`)は体積の条件そのものの天井で、ドールハウスの天井を読んでいなかったので変えていない。
- 2D フロアマップの箱・メッシュ化 / 部材 / タイル化の「クロップの範囲」・簡易物理の索引の範囲は、矩形の箱(`CropService.box`)のまま(フロア・奥行きのモードの範囲には替えていない)。
- 右パネルの「断面」の区画は `RIGHT_SECTIONS` から `'clip'` を除き(10 区画・4 つのまとまり)、`clip-panel.ts` を削除した。保存された `section: 'clip'` は既定(poi)で読む。
- ギズモのスイッチは、ブリーフどおりクロップ領域表示が OFF のとき `disabled` と `aria-disabled` にした(以前は「クロップしていない間も変えられる」だった)。
- 移植元 mmview2 との差: mmview2 にクロップのモードは無く、SiteVantage 独自の機能(差を設けたのではなく新規)。
- 後回し(ユーザー指示): E2E の実行と直し、UI 画像(draw.io)の描き直し、機能試験・総合試験の仕様(`test-functional/crop.yml`・`crop-view.yml`・`dollhouse.yml`・`right-toolbar.yml` など)の更新。断面の区画・階の切り取り・視点の操作のクロップに依存する E2E の spec: `site-vantage/e2e/center-layout.spec.ts`・`crop-edit.spec.ts`・`crop-view.spec.ts`・`crop.spec.ts`・`dollhouse.spec.ts`・`ft-crop.spec.ts`・`ft-view.spec.ts`・`map-crop.spec.ts`・`model-physics.spec.ts`・`projection.spec.ts`・`right-toolbar.spec.ts`・`view-lock.spec.ts`・`volume.spec.ts`、支えの `e2e/fake-ivion/shapes.ts`。試験の口 `dollhouse()` から `cut`・`ceiling` を除いたので、それを読む spec も直す。

## 3. 変更

- 要件(文書の担当のサブエージェントが書いた): `requirements/s03-features.md`(REQ-1050〜REQ-1054 を足し、REQ-72・REQ-73 の階の切り取りを廃止)、`requirements/s05.md`(AC-1500〜AC-1508 を足し、AC-145〜149 を廃止)、`requirements/{right-toolbar,pano-map,center-layout,crop-view}.md`、`requirements.md`。
- 機能設計: `functional-design/crop.md`(§9.3・§9.5・§9.12・§9.13.3 を直し、新しい §9.14「クロップのモードと設定のポップオーバー」)、`functional-design/dollhouse.md`(§11.5 を廃止)、`functional-design/{right-toolbar,center-layout,pano-adjust}.md`、`functional-design.md`。
- 詳細設計: `detailed-design/crop.md`(§10.13.4・§10.14.4 を直し、新しい §10.15「クロップのモード」)、`detailed-design/dollhouse.md`(§12.5・§12.6 を廃止)、`detailed-design/{right-toolbar,center-layout,pano-adjust}.md`、`detailed-design.md`。
- 単体試験仕様: 新しい `test-unit/crop-modes.yml`(UT-7500〜UT-7507・UT-7510〜UT-7512・UT-7520〜UT-7523・UT-7530・UT-7531・UT-7540〜UT-7544)を `test-unit.yml` の `meta.parts` に足した。廃止(obsolete)にした: UT-1017・UT-1018・UT-1020・UT-1022〜UT-1028・UT-1035・UT-W607。改めた: UT-1021・UT-W601・UT-1032・UT-1033・UT-1036・UT-1038・UT-1039・UT-1054・UT-1055・UT-1069・UT-1070・UT-W604・UT-W606・UT-687・UT-6872・UT-6880・UT-6864・UT-252・UT-852・UT-882・UT-869・UT-7440・UT-5730・UT-6537・UT-6544・UT-6549・UT-3000・UT-3001・UT-3012〜UT-3014・UT-3022・UT-3031・UT-3035。
- コード: 新規 `src/shared/crop-mode.ts`・`src/renderer/view/crop-mode.ts`・`src/renderer/app/crop-popover.ts`。設定の配線は `src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts`。状態は `src/renderer/services/crop.service.ts`(モード・`viewBox`・`mapBox`・`depth`・`boxEditable` ほか)と `app.config.ts`(階の一覧を渡す)。描き方は `src/renderer/view/{cloud-material,cloud-view,site-view-controller,lod-selector,hide-volume,ceiling}.ts`。帯は `src/renderer/app/{viewport,view-toolbar,view-ops-menu,pane-3d}.ts`、地図は `floor-map.ts`(`mapBox`)、状態行は `status-line.ts`。階の切り取りの除去は `src/renderer/services/dollhouse.service.ts`・`src/shared/dollhouse.ts`・`src/shared/test-probe.ts`。区画の除去は `src/shared/right-sections.ts`・`src/renderer/app/{right-panel,right-toolbar-layout}.ts`、`clip-panel.ts` を削除。辞書 `ja.json`・`en.json`(`cropMode.*` を足し、断面・階の切り取りの鍵を除いた)。
- テスト: 新規 `test/renderer/view/crop-mode.test.ts`・`test/shared/crop-mode.test.ts`・`test/renderer/services/crop-modes.service.test.ts`・`test/renderer/view/cloud-view-depth.test.ts`・`test/renderer/app/crop-modes-sources.test.ts`。削除 `test/renderer/view/cloud-view-ceiling.test.ts`。直した: `ceiling.test.ts`・`cloud-material.test.ts`・`lod-selector.test.ts`・`cloud-display-view.test.ts`・`cloud-view.test.ts`・`hide-volume.test.ts`・`site-view-controller.test.ts`・`dollhouse.service.test.ts`・`crop.service.test.ts`・`instance.service.test.ts`・`test/shared/{dollhouse,right-sections,bridge-api,test-probe}.test.ts`・`test/main/{settings-store,ipc}.test.ts`・`test/renderer/app/{app-sources,center-layout-sources,crop-edit-sources,crop-gizmo-sources,crop-orient-sources,hide-volume-sources,right-split-sources,right-toolbar-layout,right-toolbar-sources}.test.ts`。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts` が通る。
- `npx vitest run`(全件): 477 ファイル中 476 が通る。落ちる 1 ファイル `test/inference/bim-ifc-webifc.test.ts`(2 件)は、この worktree に推論の試験の生成物 `inference/tests/out/*.ifc` が無いための ENOENT で、今回の変更と関係しない。
- 文書の検査: `check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_code_refs`・`check_doc_links`(切れ 0)・`check_unit_test_ids` が exit 0。`check_spec_source_paths` の 6 件は ng-apps の `node_modules` がこの worktree に無いための既知のもの(mmview2 の spec で、今回の変更と関係しない)。
