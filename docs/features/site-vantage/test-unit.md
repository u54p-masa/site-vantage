---
feature: site-vantage
title: SiteVantage — IVION のサイトの点群表示
updated: 2026-11-15
---

# 単体試験仕様書 — SiteVantage — IVION のサイトの点群表示

> V字の下段(詳細設計)に対応する試験。プログラム的に試験する。対象: [`detailed-design.md`](detailed-design.md)。

## 1. テストケース

ケースの正は [`test-unit.yml`](test-unit.yml) の `meta.parts` が指すパーツ([`test-unit/`](test-unit/))で、このファイルには書かない。

- ブラックボックス(`type: blackbox`)とホワイトボックス網羅(`type: whitebox`)を YAML で管理する
- パーツはプロセスとモジュールの境目で分け、ケース ID はパーツごとの帯から採る(帯は `meta.parts` のコメント)
- 実行コマンド・フレームワーク・カバレッジ目標は YAML の `meta:` に、カバレッジ実測は結果ファイルの `meta.coverage_measured` に記録する
- 人間が観点を足すときは該当パーツに `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 実行結果は `test-unit-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/site-vantage -o tests.xlsx`

## 2. 前提環境

- devcontainer(Linux)の Node 22。`packages/app/` で `npm ci` した状態。`ng build lib` は要らない。
- Electron もディスプレイも使わない。`electron` のモジュールは `test/main/fake-electron.ts` と `vi.mock` で差し替える。
- 実 IVION にも AWS にも接続しない。IVION は偽の `fetch` で作り、試験データは試験の中で作る。
- ファイルが要る試験は `os.tmpdir()` の下に試験ごとのフォルダを作り、試験の後で消す。
- 推論の部品(`packages/app/inference/`)の試験は Python 3.12 の pytest で、`npm run test:inference` が作る `inference/.venv` の pytest で流す(`.venv` を作るのに `uv` を使う)。GPU・CUDA・実モデルの重みは使わず、Qwen3-VL と SAM は `tests/` の偽のモデルに替える。実モデルでの確かめは GPU の PC での手作業(機能設計 §14.2.4)。
- メッシュ化の推論の部品(`packages/app/inference/` の `sv_inference/mesh/`・`input_job.py`・`childproc.py`・`progress.py`・`lanes.py`・`pano_depth.py`)は同じ `inference/.venv`(Open3D・NumPy・SciPy あり、PyTorch なし)の pytest で回す(実の推論の部品も IVION も起こさない。深度推定と Qwen3-VL は偽物)。
- 部材の当てはめの推論の部品(`packages/app/inference/` の `sv_inference/bim/`)は Python 3.12 の pytest で、torch と GPU に依らない試験用の依存に Open3D・SciPy・IfcOpenShell・trimesh を入れた環境で回す(実の推論の部品も IVION も起こさない)。メッシュ化と同じ `inference/.venv` の pytest で流す(試験用の依存は extra `test`。詳細設計 §18.11)。

## 3. 方針

- 網羅基準: 分岐網羅(C1)。目標は `meta.coverage_target`。
- 独立した期待値: Morton の復号は手で決めたビットの固定バイト列で確かめ、座標と色の期待値は本体の式を通さない。階層のレコードも試験の中でバイト単位に組み立てる。
- 体積の期待値: 格子・底面・補いは手計算の小さな入力で、精度は既知の形(`e2e/fake-ivion/shapes.ts`)の解析解と要件 §4.5 の許容(±2%)で確かめる。原点から遠い座標は、同じ形を遠くへ置いた結果との一致で見る。
- 秘密の漏れ: 偽の IVION が返すトークンと署名付き URL に目印を入れ、IPC の戻り・`auth:changed`・`console`・保存ファイルの直列化に目印が無いことを見る。
- キャッシュ: `DiskCache` はファイルの操作の口と時計を偽物で受け、`ENOSPC`・`EACCES`・途中で落ちた一時ファイル・壊れた索引を試験の中で起こす。再起動をまたぐケースだけ実フォルダを使う。SHA-256 の期待値は `node:crypto` で求め、本体を通さない(詳細設計 §8.8)。
- オフライン: 接続できない状態は偽の `fetch` が `network` で終わる形で、ログインが無い状態はログアウトで作る。戻りの試しの 30 秒は偽のタイマーで回す(詳細設計 §8.10.7)。
- 保存先の口: どの保存先の実装も共通の試験の束(`test/main/model3d/storage-contract.ts`)を通す。束は偽の保存先(段 A・段 B)と失敗を差し込む包みで、応答の消失・同時の編集・認証の期限切れ・通知の取りこぼし・回収を再現する(詳細設計 §14.11.2)。ローカルの保存先は実際の一時フォルダで試す。
- 3D モデルの形式別の解析: web-ifc と occt-import-js は偽で差し替えて wasm を読まない。three を使う部品は WebGL の無い Node で three のオブジェクトだけを作って試す。
- 推論の部品との口: HMAC は `inference/tests/vectors/hmac.json` の試験ベクトルを vitest と pytest の両方で照合し、片側だけの思い違いを互いに見つける(詳細設計 §15.2.3)。鍵の漏れは鍵を生・16 進・Base64 の 3 つの形で探す。
- メッシュ化(パーツ `mesh-*.yml`): 分け方は詳細設計 §17.11 に従う。TS と Python に 2 つある式(`shared/mesh-grid.ts` と `grid.py`、`autoDepth` と `depth_for`、`mesh-voxel.ts` と `mesh_room.py` の `voxelize`)は共有の試験ベクトルを両側で読んでずれを見る。精度(膜・点群との距離・表裏・切り落とし・補った点)は合成の部屋(§17.8)を奥行きのタイルのある版と無い版で面張りし、`mesh_score.py` で数えて要件 §4.16.7 の合格線と比べる。
- 部材の当てはめ(パーツ `bim-*.yml`): 分け方は詳細設計 §18.11 に従う。TS と Python に 2 つある判定(`checkParams` と `params.py`、`sameMember` と `same_member`、`bim-shapes.ts` と `shapes.py`)は共有の試験ベクトルを両側で読んでずれを見る。精度(壁の基準線 ±2 cm・配管の外径 ±5 mm)は間隔 5 mm の合成の部屋(§18.8)をラベルありとなしで当てはめ、`score_members` で数える。部屋の H 形鋼の柱は見つけの数に入れず、その点を主に使った壁が無いことと、外接の矩形の角柱か残差かを見る(機能設計 §17.14.2)。子の入口(`fit.run_job`・`objects.run_job`)は試験の中で直に呼び、入力のジョブの送り直し・寿命・子の起動と取り消しはメッシュ化の `input_job.py`・`mesh/child.py` の試験に任せる(詳細設計 §18.11)。
- タイル化メッシュ(パーツ `mesh-tiled-*.yml`): 分け方は詳細設計 §19.11 に従う。格子の式(`shared/tile-grid.ts` と `tests/tile_grid.py`)は `tests/vectors/tile-grid.json` を両側で読む。待ち行列は IO の無い `TileScheduler` に出来事の列を渡して試す。精度(継ぎ目の隙間と重なり・芯の外の頂点・粗さの段・範囲全体の距離と膜と表裏)は合成の大きな部屋(§19.8)を 4 タイルで面張りし、要件 §4.18.5 の合格線と比べる。
- 部材の残りの点群のオブジェクト化(パーツ `bim-residual*.yml`): 分け方は詳細設計 §20.11 に従う。TS と Python に 2 つある GLB と印のファイルの読み(`inspectGlb`・`parseMarks` と `objfiles.py`)は `inference/tests/vectors/bim-object-files.json` を、点群の奥行きの格子(メッシュ化の `mesh-depth.ts` と `objview.py`)は `bim-object-depth.json` を両側で読んでずれを見る。精度(外接箱 ±2 cm・接触面 5 mm・体積 ±5%)は箱 A・B・C を足した間隔 5 mm の合成の部屋(§20.8)を、真の要素を部材として渡してラベルありとなしで流し、`score_objects` で数える。孫の時間切れは上限を短くした条件で見る。
- CAD 変換の部品(パーツ `cad-convert*.yml`。UT-7120〜7176・UT-7177〜7186・UT-W3025〜3040): 分け方は詳細設計 §67.13 に従う。main は偽の spawn と実際の一時フォルダ、アプリの終了(UT-7182〜7184・UT-W3036・W3037・W3040)は終わらない偽の子と `killCadChild` の記録、`main.ts` の `before-quit` は原文の照合で見る。配置 1 回につき変換 1 回と属性編集のプレビュー(UT-7177〜7180・UT-W3038・W3039)は偽の `ModelLoader`・偽のカタログ・偽の置き場で、札の層(UT-7181)は `viewport.ts` の原文で、変換を始めた回数(UT-7186)は `CadStatusService` を直に作って見る。`place-dialog.ts`・`model-preview.ts` は `renderer/app/**` の除外どおり分母に数えない。ノードとメッシュの名前(UT-7185)は pytest で製品名を付けた STEP を変換して見る。
- 3D モデルの簡易物理(パーツ `model-physics*.yml`。UT-7000〜UT-7099・UT-7700〜UT-7749): 分け方は詳細設計 §65.19 に従う。支持面の走査・足元の除く領域・規則 B の使い回し(パーツ `model-physics-5.yml`。UT-7700〜)は、柱と鍵を手で組んだ入力で境(柱の境・窓の幅・除く領域の z の境)を値で見て、積み重ねの絞りは試験の中に置く絞らない参照の実装との一致で見る。接地の除外範囲・当たりが残る水平の移動・接地の控え(パーツ `model-physics-6.yml`。UT-7717〜)は、範囲と帯の境を単精度・二進で表せる値で置いて見て、サービスの控えは sweep.ts を素通しの spy に包み `startContactRule`・`sweepMove` に渡る接地で読む(控えは private で signal にしないため)。索引の方式 `bitmap` の追加分(パーツ `model-physics-3.yml`。UT-7061〜)は、`cellBlock`・`bits` を手で組んだ索引(パーツ冒頭の B1・B2)で問い合わせを見て、期待のボクセルの中心と上面は格子の原点とボクセルの番号から手計算し本体の式を通さない。`points` の振る舞いは既存のケース(UT-7000〜UT-7060)が固定する。
- 簡易物理のタイル単位の構築と塊の読み書き(パーツ `model-physics-4.yml`。UT-7078〜UT-7099): タイルの経路は共通のタイル T(パーツ冒頭)と小さな tileM で通し、1 タイルと複数タイルで作った索引の一致で固定する。1 GiB の上限は長さの数だけで確かめ(置き場の 1 GiB 超は疎なファイル)、1 GiB のバイト列を作らない。既存の構築のケースは外接箱全体を覆う 1 タイルで流す。
- スペースクリアのセッション(パーツ `hide-volume-2.yml`・`hide-volume-3.yml`。UT-7200〜UT-7249): 分け方は詳細設計 §62.12 の 7 区分に従う。幾何(角・頂点・高さ・ポリゴン化・移動と回転)の期待の座標は手計算の小さな矩形と多角形で決め、本体の式を通さない。持ち手は偽の口・偽のカメラ・実物の `TransformGizmo` で、ハンドルの層は WebGL を持たない Scene の上で試す。再配置の期待の値は回してから基準点を求め直す手順(詳細設計 §62.17.3)を手計算で当てる(3D モデルの再配置の式はその機能のケースが固定する)。
- スペースクリアを mmview2 に揃えた分(パーツ `hide-volume-5.yml`・`hide-volume-6.yml`。UT-7280〜UT-7299・UT-7450〜UT-7499): 分け方は詳細設計 §62.12 の帯の表に従う。振る舞いが変わった既存のケースは同じ ID のまま期待を直し、撤去した口(2D フロアマップの立体・選んだ立体・球の寄せ方・調停の `step` の流用)のケースは obsolete にする。ツールチップの部品は偽の時計と DOM で待ちと猶予を見て、置き方は純関数 `placeSvTooltip` で見る。吹き出しの見え方は E2E に任せる。
- スペースクリアの塗り(パーツ `hide-volume-4.yml`。UT-7250〜UT-7279): 分け方は詳細設計 §62.24.11 に従う。面の頂点・UV・面積は手計算の正方形・長方形・L 字で決め、本体の式を通さない。縞の描き方は偽の描く口で呼んだ順を見て、画素の色・継ぎ目・隠れの見え方は E2E に任せる。層の塗りは WebGL を持たない Scene の上の実物の層で、メッシュの参照と `dispose` の呼び出しで使い回しを見る。
- スペースクリアの立体の向き(パーツ `hide-volume-7.yml`。UT-8630〜UT-8649): 分け方は詳細設計 §62.25.10 に従う。角・写像・回転の期待の値は、軸まわりの 90° と 30° のように手で書ける行列から求め、本体の換算を通さない。基準の点を遠くに置いた点(10 万 m 台)で写像の往復と内外の判定の桁を見る。他のスペースクリアのパーツは、姿勢を書かない形を基準の点 (0, 0, 0)・向き 0(局所 = サイト)として読み、向きを持つ前の期待の値をそのまま使う。
- スペースクリアの形状編集の上面のハンドルと取っ手(パーツ `hide-volume-8.yml`。UT-8680〜UT-8689): 取っ手の出し入れは偽の時計とタイマー(`now`・`schedule`・`unschedule`)で猶予の 1 秒を進める。取っ手の px は持ち手の口 `grip` から読み、ドラッグの期待の値は隅を局所の Z の向きに動かした画面の差か、押した点の視線と面の交点を中心のまわりに回した点から求める。
- スペースクリアの作成・編集中の点群の見せ方(パーツ `hide-volume-8.yml`。UT-8690〜UT-8697): 見え方は CPU の写し `hidePointOutcome` の値と、頂点シェーダの原文の並びの照合で見る(GPU の画素は機能試験で見る)。`CloudView.setHideEdit` は WebGL なしの実物で uniform・表・ノードの行列を読む。
- スペースクリアの 2D フロアマップでの表示と操作(パーツ `hide-volume-9.yml`。UT-8821〜UT-8850): 純関数は 1 m = 40 px で y を反す素朴な写しで px を求める。地図の canvas の描き物と入力の配線は原文の照合で見て、描いた結果と操作は機能試験(口 F の `drawn.hide`)で見る。
- 移動のギズモに添える水平の回転(パーツ `model3d-gizmo-rotate.yml`。UT-8698〜UT-8704): ギズモは実物の `TransformGizmo` を WebGL の無い three のカメラで使い、円弧のドラッグの期待の値は円弧の真ん中から矢印の向きへ動かした点の画面の位置から求める。3D モデルとスペースクリアの持ち手は既存の試験の組(`model3dHarness`・偽の口)へ口 `moveWithRotate` を足して見る。部品は原文と辞書の照合で見る。
- 層の分担: 単体試験は画面を持たない判定を持つ。実 IVION との接続、OS の暗号化、実際の描画と操作感、部品の見た目、性能は機能試験と総合試験が持つ。

対象から除くモジュールと理由は次のとおり。

| 対象 | 理由 |
|---|---|
| `src/main/main.ts`・`src/renderer/main.ts`・`app.config.ts`・worker の入口 | 配線だけ。結果は機能試験が見る |
| `view/view-engine.ts`・`cloud-material.ts`・`cloud-view.ts`・`crop-layer.ts`・`volume-layer.ts`・`poi-layer.ts`・`poi-icon-image.ts` | 描画のクラスで計測から除く。振る舞いを固定するケースは持つが分母に数えない |
| `view/measure-overlay.ts` | 描画の列を SVG とラベルの要素へ書くだけの DOM の層。列は `measure-draw.ts` のケースが見て、見え方は機能試験が見る |
| `view/poi-layer.ts`・`poi-icon-image.ts` | 描画と DOM の画像の部品で計測から除く(判定は `poi-text.ts`・`poi-pick.ts` に寄せてある。詳細設計 §9.1)。`PoiLayer` の頂点と材質の設定を固定するケースは持つが分母に数えない |
| `renderer/app/**` | 画面の部品で計測から除く。見え方は機能試験が見る |
| `scripts/package-win.ts` | 配布物の組み立ての入口で配線だけ。切り出した判定は `scripts/package/` のケースが見る |
| `view/model3d/occt.worker.ts`・`view/model3d/preview-engine.ts` | worker の入口と WebGL の描画で計測から除く。変換の待ち行列は `occt-loader.ts`、プレビューの見え方は機能試験が見る |
| `src/main/ai/pano-worker.ts`・`src/renderer/ai/label.worker.ts` | worker の入口で配線だけ。中身は `handlePanoMessage`・`label-core.ts` のケースが見る |
| `src/renderer/view/pano-markers.ts` | three のオブジェクトを作るだけ。押した印の判定は `pano-pick.ts` のケースが見る |
| `src/main/plates/plate-db-worker.ts`・`src/renderer/plates/plate.worker.ts` | worker の入口で配線だけ。中身は `handleDbMessage`・`handlePlateMessage` のケースが見る |
| `src/renderer/view/plate-markers.ts` | three のオブジェクトを作るだけ。判定は `plate-pick.ts`・`plate-fly.ts` のケースが見る |
| OCR の子の `sv_ocr/__main__.py`・`sv_ocr/engine.py` | 起動の振り分けと PaddleOCR の薄い包み。GPU の PC の確かめ(機能設計 §15.6.2)が見る |
| 推論の部品の `models/sam.py`・`models/qwen.py`・`__main__.py` | 公式の実装の薄い包みと下位のコマンドの振り分け。GPU の PC の確かめ(機能設計 §14.2.4)と E2E の偽の推論の部品が見る |
| `renderer/mesh/mesh.worker.ts`・`view/mesh/*.ts`・`app/mesh/*.ts` | メッシュ化の worker の入口・three と WebGL の描画・画面の部品(詳細設計 §17.11)。判定は `mesh-protocol.ts`・`mesh-marks.ts`・`mesh-select.ts`・`mesh-pointed.ts`・`mesh-faces.ts` に寄せてあり、振る舞いは機能試験が見る |
| 推論の部品の `models/depth.py`・`__main__.py` の `mesh-child` の振り分け | GPU のモデルの包みと入口の振り分け(詳細設計 §17.11) |
| `renderer/bim/bim.worker.ts`・`view/bim/bim-layer.ts`・`view/bim/bim-controller.ts`・`app/bim/*.ts` | 部材の当てはめの worker の入口・three のオブジェクト・配線・画面の部品(詳細設計 §18.11)。判定は `bim-pack.ts`・`bim-shapes.ts`・`bim-pick.ts`・`bim-residual.ts`・`bim-list.ts`・`bim-fields.ts` に寄せてあり、振る舞いは機能試験が見る |
| `view/mesh-tiled/tile-glb.worker.ts`・`tiled-layer.ts`・`app/mesh-tiled/*.ts`(`tile-map-geom.ts` を除く) | タイル化メッシュの worker の入口・three の層・画面の部品(詳細設計 §19.11)。判定は `tile-lod.ts`・`tile-loader.ts`・`tile-glb-parse.ts`・`tile-map-geom.ts` に寄せてあり、振る舞いは機能試験が見る |
| `view/bim/bim-object-layer.ts`・`view/bim/bim-split-view.ts` | オブジェクト化の three のオブジェクトとギズモの配線(詳細設計 §20.11)。判定は `bim-object-mesh.ts`・`bim-split-plane.ts` に寄せてあり、振る舞いは機能試験が見る |

## 4. 最新の実施状況

結果の正は [`test-unit-results.yml`](test-unit-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: 2026-11-21(タスク [20261121-site-vantage-physics-ground-skip-embedded-move](../../tasks/done/20261121-site-vantage-physics-ground-skip-embedded-move.md))。対象 39 件(UT-7030 ほか)を実施。全件回帰(7,748 件)も 1 回
- 合否集計: 対象 pass 39 / fail 0 / blocked 0。全件回帰は 4 fail(既知: UT-6864・UT-7486・UT-2394・UT-2784)
- 注記: contact・sweep・drop は分岐 100、model-physics.service.ts 98.02。E2E は未実施
