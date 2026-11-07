---
id: 20261107-site-vantage-crop-hidden-edges-rotate-handle
type: feature-modify
title: SiteVantage — クロップの箱の隠れた辺の点線、頂点のホバーで出す回転・垂直変形の取っ手、ギズモ(XYZ 軸・回転の円弧・面の丸)の既定非表示と設定
feature: site-vantage
target: site-vantage/src/renderer/view/{crop-box,crop-controller,crop-layer,crop-handle-hover,map-crop}.ts、src/shared/bridge-api.ts、src/main/settings-store.ts、src/renderer/services/settings.service.ts、src/renderer/app/{clip-panel,viewport}.ts、i18n、docs/features/site-vantage/{requirements,functional-design,detailed-design}、test-unit/crop-gizmo.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示: 1.「クリップのボックスのエッジは点群の裏に隠れている部分は点線表示して。mmview2 のスペースクリアでやってるので参考にして」 2.「クリップのボックスの頂点にマウスホバーしたら回転を行うハンドル(2D でだしているようなの)がボックスの外側にでるようにして。そのハンドルをドラッグして Z 軸周りに回転できるようにして。頂点からマウスがはずれても 1 秒間は表示しつづけて、つかめるようにして。」 3.「クリップ領域を編集する XYZ 軸と回転のギズモは既定で非表示、設定で表示 / 非表示できるようにして。(クリップのボックスの線と頂点のハンドルは常に表示)」"
interactive: false
flow: design-first
---

# SiteVantage — クロップの箱の隠れた辺・頂点の回転の取っ手・ギズモの表示

## 1. 要望

- 箱の辺のうち点群に隠れた部分を点線で描く(mmview2 のスペースクリアの立体と同じ作り)。
- 頂点にカーソルを載せると箱の外側に 2D と同じ見た目の回転の取っ手を出し、ドラッグで Z 軸の周りに回す。外れても 1 秒は出し続けてつかめる。
- XYZ 軸と回転のギズモを既定で隠し、設定で出し入れする。辺と頂点の取っ手はいつも出す。
- 追加指示(2026-11-07、ギズモを隠した状態のスクリーンショット付き): 1.「クロップのギズモを非表示のときは、XYZ の丸も非表示にして」 2.「クロップの頂点のハンドルにマウスホバーで回転ハンドルを出しているが、その隣に垂直変形(いま右クリックドラッグと同じ)操作ができるハンドルを同じように表示して」。

## 2. 前提・判断

- 作業は site-vantage の HEAD から切った worktree で行った(起動時の worktree が main から切られていたので、clean を確かめてからブランチを site-vantage の HEAD に付け直した)。
- 隠れた辺: mmview2(`pc-hide-volume-scene.ts` の `createThickSegments`)と同じく同じ線を 2 回描き、実線は `LessEqualDepth`、点線は `GreaterDepth`・破線 0.07 m / 間隔 0.05 m・不透明度 1・`computeLineDistances`、どちらも深度を書かない。材質は mmview2 の `LineMaterial`(太さを px で持つ)ではなく `LineBasicMaterial` / `LineDashedMaterial` にした(辺の線の太さ 1 px を変えないため。解像度を合わせる口も要らない)。SiteVantage のスペースクリアの立体(`hide-volume-layer.ts`)は隠れた分を不透明度 0.35 の実線で描いており、今回は変えない(ユーザー指示の対象はクロップの箱)。
- 箱は `ViewEngine` のシーンの透明の組として点群の後に描いているので、点群の深度と比べられる(エッジの強調の間も、点群を除いたシーンを点群の深度の上に重ねる)。点群の透明度が 0 より大きいと点群が深度を書かないので、辺は全部実線になる(既知の振る舞いとして機能設計 §9.13.1 に書いた)。
- 回転の取っ手は 2D と同じ見た目を出しやすいよう、辺と同じ three の層(`CropLayer`)に、カメラへ向けた px の大きさの面(丸・縁・3/4 周の矢印・矢じり・結ぶ線)で描いた。値(半径 10 px・当たり 12 px・離れ 30 px・橙 `#f2994a`)は `crop-box.ts` の定数 1 か所に置き、`map-crop.ts` の `MAP_CROP_ROTATE_*` はそれを指す形にした。
- 置き場所は、画面で箱の中心の px から頂点の px へ向かう向き(箱の外側)へ 30 px。奥行きは頂点と同じ。箱の中心がカメラの後ろなら画面の上向き。
- 回す角は 2D・回転の円弧と同じ「中心の周りの方位の差」で、水平面の高さだけを頂点の z にした(円弧の箱の中心の高さで取ると、頂点の上でカーソルとつまみの向きがずれるため)。`dragCropBox` の `arc` の分岐を共有する。
- 1 秒の猶予は純関数のモジュール `crop-handle-hover.ts`(時刻を引数で受ける)に切り出し、`CropController` が時計(`now`)とタイマー(`schedule`)を依存で受けて、期限に描き直す。
- 当たりの優先順位: 頂点の回転の取っ手 > 角の四角 > 面の丸 > 回転の円弧 > 軸の線(以前は角の四角 > 面の丸 > 回転の円弧 > 軸の線)。回転の取っ手は出した頂点から 30 px 外に出るので、その頂点の角の四角(当たり 8 px)とは重ならない。他の頂点・面の丸と重なる所に出た時は、出ている間だけ回転の取っ手を先に取る(カーソルを載せて出したものを利用者がつかもうとしている見込みが高いため)。
- ギズモに当たるもの(コードと機能設計 §9.5 で確かめた): `CropHandle` の `axis`(箱の中心を通る XYZ の 3 本の軸の線。平行移動)と `arc`(箱の中心の高さの回転の円弧)。常に出すものは、箱の 12 の辺、角の四角(8)、面の丸(6)、頂点の回転の取っ手。面の丸はユーザー指示の「ギズモ」に含まれない(大きさの取っ手)ので常に出す。
- 設定の名前は `cropGizmo`(`SettingsPatch.crop` が箱の書き込みの名前で使われているので `crop.gizmo` にはしなかった)。真偽なので `SETTINGS_LIMITS` には足さない。右パネルの区画は既存のスイッチ(`role="switch"` の checkbox)と同じ形にした。クロップしていない間も変えられる。
- 後回し(ユーザー指示): E2E の実行、UI 画像(`ui/crop.png`)の撮り直し、機能試験仕様・総合試験仕様の更新。E2E の見本(`e2e/crop*.spec.ts`)が軸の線・回転の円弧を掴むケースは、既定でギズモが隠れるので、先に設定 `cropGizmo` を真にする必要がある。
- `INDEX.md`(`scripts/build_doc_index.py` の生成物)は他の作業と衝突しやすいので作り直していない(統合の後に作り直す)。
- 追加指示 1: 面の丸(`CropHandle` の `face`)を `isCropGizmo` に含めた。ギズモを隠している間は面の丸を出さず当たりも取らない(面の 1 つだけを動かす操作はギズモを入れている間だけ)。常に出すのは辺(実線 / 点線)・角の四角・ホバーの取っ手。面の丸のドラッグの途中でギズモを切ると、軸の線・円弧と同じく押した時の箱へ戻す。既存の `site-view-controller.test.ts` の面の丸を使う 3 ケース(UT-844・UT-846・UT-857)は先に `setGizmo(true)` を呼ぶよう直した。
- 追加指示 2: 新しい取っ手の種類 `vertical`(頂点の番号を持つ)を足した。置き場所は回転の取っ手と同じ向き(箱の中心 → 頂点、外側)の 58 px(回転の 30 px からさらに 28 px 外。丸の直径 20 px・当たり 12 px なので重ならない)。動きは角の四角の右ドラッグと同じ `dragCropBox` の `corner` の `vertical` の式で、右ドラッグはそのまま残した。ドラッグ中のカーソルも右ドラッグと同じ `ns-resize`。
- 垂直変形の取っ手の見た目: 回転の取っ手と同じ作法(頂点と結ぶ黄の線・半径 10 px の丸・暗い縁(載せると白の 2 px)・白の中の絵)。2D フロアマップには垂直の取っ手が無い(地図では高さを変えない)ので、色は回転の橙・軸の赤緑青・辺の黄・他のペインの水色と見分けられる紫 `#bb6bd9`、絵は上下の矢印(↕)にした。
- 2 つのホバーの取っ手は `crop-handle-hover.ts` の 1 つの状態で一緒に出し入れする(1 秒の猶予・どちらかに載せれば消えない)。当たりの順位は 2 つとも同じ最上位(取っ手 > 角 > 面 > 円弧 > 軸)。

## 3. 変更

- 要件: `requirements/s03-features.md` に REQ-1045〜REQ-1047、`requirements/s05.md` に AC-117〜AC-119。
- 機能設計: `functional-design/crop.md` の §9.5(取っ手の前置き・重なり)と新しい §9.13。
- 詳細設計: `detailed-design/crop.md` の §10.1(ファイル)・§10.10(対応関係)と新しい §10.14。
- 単体試験仕様: 新しいパーツ `test-unit/crop-gizmo.yml`(UT-7400〜UT-7404・UT-7410〜UT-7412・UT-7420・UT-7421・UT-7430・UT-7431・UT-7440)を `test-unit.yml` の `meta.parts` に足した。`test-unit/center-layout.yml` の UT-6526 の判定文を辺の材質 2 つに合わせた。
- コード: `crop-box.ts`(取っ手 `rotate`・`placeRotateHandle`・`isCropGizmo`・当たりの順・`dragCropBox` の `rotate`・定数)、新規 `crop-handle-hover.ts`、`crop-controller.ts`(`setGizmo`・`gizmo`・`rotateCorner`・時計とタイマー)、`crop-layer.ts`(辺の実線と点線・回転の取っ手)、`map-crop.ts`(回転の取っ手の定数を共有)、`bridge-api.ts`・`settings-store.ts`・`settings.service.ts`(`cropGizmo`)、`clip-panel.ts`(`crop-gizmo-toggle`)、`viewport.ts`(effect 1 つ)、`i18n/{ja,en}.json`(`settings.cropGizmo`・`cropGizmoTitle`)、`test-probe.ts`(取っ手の種類の注記)。
- テスト: 新規 `test/renderer/view/crop-rotate.test.ts`・`crop-handle-hover.test.ts`・`test/renderer/app/crop-gizmo-sources.test.ts`。`crop-controller.test.ts`(harness に時計・タイマーとギズモの入切を足し、UT-7410〜UT-7412)・`crop-layer.test.ts`(UT-6526 を辺 2 本に、UT-7420・UT-7421)・`test/shared/bridge-api.test.ts`(既定値に `cropGizmo` と UT-7431)・`test/main/settings-store.test.ts`(既定値・キーの一覧に `cropGizmo` と UT-7430)。

- 追加指示の分: 要件 REQ-1047 を改め REQ-1048 を足し、AC-118・AC-119 を改めた。機能設計 §9.5・§9.13(§9.13.2 を回転と垂直変形の取っ手に、§9.13.3 のギズモに面の丸)、詳細設計 §10.14 の各節・§10.10、単体試験仕様 `crop-gizmo.yml`(UT-7401・UT-7410 を改め、UT-7405・UT-7406・UT-7407・UT-7413・UT-7422 を足した)、コード(`crop-box.ts` の `vertical`・`placeVerticalHandle`・`isCornerHoverHandle`・定数、`crop-controller.ts`、`crop-layer.ts` の `#addHoverHandle` と上下の矢印、`crop-handle-hover.ts` の型、辞書の `cropGizmoTitle`、`test-probe.ts` の注記)、テスト。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts`、関係する vitest(結果は報告に書く)。
- `python3 tests/check_docs_yaml.py --feature site-vantage`・`check_design_refs.py`・`check_code_doc_refs.py`・`check_i18n_key_refs.py`・`check_spec_source_paths.py`・`check_unit_test_ids.py`。
