<!-- detailed-design.md の分割パーツ(16. パノラマのプレートの読み取りとデータベース化のうち 16.1〜16.7。構成・型・グループ・推論の部品の側・幾何・照合・まとめ)。§16.8 以降は plate-run.md。目次: ../detailed-design.md -->

## 16. パノラマのプレートの読み取りとデータベース化

上位は機能設計 §15([`functional-design/plate.md`](../functional-design/plate.md))で、方式の選択と理由・画面・状態・失敗の振る舞い・値の既定はそちらが正。ここには実装の契約と構造だけを書く。推論の部品・HMAC・枠の形・パノラマの復号と面・見えの分類は §15 のものを使い、ここに書かないことは §15 に従う。単体試験は `test-unit/plate-*.yml`(UT-1800〜1999・UT-W1000〜W1099)の `design_ref` が本章の § を指す。

本パーツは構成・型・グループ・推論の部品の側・幾何・照合・まとめ(§16.1〜§16.7)を、[plate-run.md](plate-run.md) は保存・IPC・CSV・画面の部品・実行の段取り・試験の口(§16.8〜§16.17)を持つ。

§15 の上に載せるもの(AI のラベル付けのブランチは取り込み済み)と、まだ無いものを次の名前と置き場で指す。

| 参照する名前 | 置き場 | 使い方 |
|---|---|---|
| 推論の口 `InferenceProvider`・`REQUEST_KINDS`・`checkRequest`(機能設計 §14.16、詳細設計 §15.17) | `src/main/ai/provider/inference-provider.ts` | 要求の種類 `plateDetect`・`readText` と、能力の `lanes`・`readers`、`laneOf` を足す(§16.4.1) |
| `LocalProvider`(詳細設計 §15.17.4) | `src/main/ai/provider/local-provider.ts` | 通り道ごとの待ち行列を足す(§16.4.1) |
| 全解像度の読み取り `FullResReader`・`sphereFilter`(§15.7.1・§15.16.1) | `src/renderer/volume/full-res-reader.ts` | 交わりの判定 `NodeFilter` に視線の円錐を渡す(§16.5.1) |
| キャッシュと PIN(§8) | `src/main/cache/`・`site-session.ts` の `PinSource` | §15.6.1 と同じ |
| 開いたサイトのデータセットの一覧 `SiteSession.datasetViews()`(§15.16.1) | `src/main/site-session.ts` | 実行の対象のデータセットとパノラマを決める。`SiteSession.listDatasets` を呼ばない(§15.16.1) |
| パノラマの表示 | 別の機能(まだ無い) | 選んだ記録のパノラマを開いて向ける口(§16.11.4) |

### 16.1. ファイル構成

![プレートの読み取りのモジュールと境界](../diagrams/plate-modules.png)

#### 16.1.1. main `src/main/plates/`

| ファイル | 責務(持たないもの) |
|---|---|
| `plate-service.ts` | `PlateService`。`plates:*` の窓口。実行の ID・世代・グループの写し・要求 ID と推論のジョブの対応・切り出しの ID の控え(面と範囲と見かけの大きさ)を持つ。推論の口に投入し、照合を `plate-collate.ts` に頼む(点群・まとめの判定・SQL を持たない) |
| `plate-collate.ts` | 2 本の読みから照合した読みを作る純関数(§16.6.2)。採る文字列・確度・項目の確かめ・矢印の 3D の向き |
| `plate-groups.ts` | グループの定義のファイルの読み書き・初めのグループとの合わせ・版の繰り上げ・書き出しと読み込み(§16.3)。検証は `shared/plate-group.ts` |
| `default-groups.ts` | 初めの 5 つのグループの定義(機能設計 §15.3.2)。日英の名前を持つ |
| `plate-store.ts` | `PlateStore`。データベースの worker thread への要求の窓口。要求ごとの ID・待ち・worker の作り直し。サイトの開閉とインスタンスの削除を worker へ伝える |
| `plate-db-worker.ts` | データベースの worker thread の入口。1 通ごとに `handleDbMessage` を呼ぶだけ |
| `plate-db-core.ts` | `handleDbMessage`。`node:sqlite` を import する唯一のファイル。接続の開閉・移行・各操作のトランザクション(§16.8) |
| `plate-schema.ts` | DDL・索引・移行の段の列(§16.8.2・§16.8.3) |
| `plate-query.ts` | 一覧の絞り込み・並び・範囲から SQL と束縛の値を組む純関数(§16.8.5) |
| `plate-merge.ts` | 実行の結果を既存の記録と合わせ、書く計画(足す・直す・読みを足す・捨てる)を作る純関数(§16.7.3)。トランザクションの中で `plate-db-core.ts` が呼ぶ |
| `plate-csv.ts` | 行の列から CSV の文字列を作る純関数(§16.10) |
| `plate-work.ts` | 作業の置き場 `userData/plates/work/<実行 ID>/` の切り出しの JPEG の書き・読み・消し・起動の片付け |
| `plate-paths.ts` | データベースの置き場とファイル名(§16.8.1)。インスタンスの ID とサイト ID の形を確かめてからパスにする |

パノラマの worker thread(§15.6)に足すもの:

| ファイル | 足すもの |
|---|---|
| `pano-protocol.ts` | 通知の種類 `plateFaces`・`plateMerge`・`plateCrop`・`release`(§16.5.5) |
| `cube-faces.ts` | 細かく探す 24 面の切り出し(§16.5.6)。式は `shared/pano-geometry.ts` の `fineFaceDirection` |
| `face-merge.ts` | 24 面の足跡と結ぶ組(視野の重なる組を幾何から求める)、グループの候補を持つ物のまとめ |
| `plate-crop.ts` | 新規。最も細かい段の要るタイルの選び・正面向きの格子・円筒を開いた格子・周りの見え・JPEG への符号化(§16.5.4) |
| `image-decode.ts` | JPEG の符号化(libjpeg-turbo の wasm の同じ部品の符号化の口) |

#### 16.1.2. shared・renderer

| ファイル | 責務(持たないもの) |
|---|---|
| `shared/plate-api.ts` | `plates:*` のチャネル・DTO・引数の検証関数・理由のコード(§16.9) |
| `shared/plate-group.ts` | グループの型・上限・検証 `parseGroup`・場所の規則の当て `matchPlace`(§16.3・§16.5.2)。main の保存と renderer の編集の欄の確かめが同じものを使う |
| `shared/plate-text.ts` | 正規化・照合の鍵・近さ(§16.6.1) |
| `shared/plate-frame.ts` | プレートの面の軸の決め方・円筒の軸の向きの規則・開いた格子と 3D の行き来・矢印の角度から 3D の向き(§16.5.3)。renderer の worker・main の worker thread・`plate-collate.ts` が同じものを使う |
| `shared/plate-cluster.ts` | 結ぶ対の判定・写りの良さ・読む写りの選び・分け・代表・確度の上げ・位置と向きの平均(§16.7)。renderer の worker と `plate-merge.ts` が同じものを使う |
| `renderer/plates/plate-run.ts` | `PlateRun`。1 回の実行の段取り・先読み・ここまでで終える・取り消し(§16.12)。Angular を知らない |
| `renderer/plates/plate.worker.ts`・`plate-core.ts`・`plate-protocol.ts` | プレートの worker の入口と、1 通の処理 `handlePlateMessage`・受け渡しの形(§16.5.1)。点の保持は `label-core.ts` の保持と LRU を使い回す |
| `renderer/plates/plate-fit.ts` | RANSAC の面・円筒の当てはめ(§16.5.2)。乱数は種を受ける |
| `renderer/plates/plate-place.ts` | 床・天井・壁・面の向き・大きさの判定と、置かれた場所の区分(§16.5.2) |
| `renderer/plates/plate-nodes.ts` | 視線の円錐と球に交わるノードの判定(§16.5.1) |
| `renderer/services/plate.service.ts` | 節の状態(機能設計 §15.11.8)・条件・対象の選び・`PlateRun` の生成と取り消し・保存し直す |
| `renderer/services/plate-records.service.ts` | 一覧の条件・検索の待ち・500 件ずつの読み・選んだ記録と詳細・直し・印の表示の入切・`plates:changed` の受け |
| `renderer/services/plate-groups.service.ts` | グループの一覧・編集中の写し・保存・削除・戻し・書き出し・読み込みの答え |
| `renderer/app/plate-section.ts`・`plate-list.ts`・`plate-detail.ts`・`plate-groups-dialog.ts` | 右パネルの節・一覧・詳細・グループの編集のダイアログ。辞書の名前空間は `plates` |
| `renderer/view/plate-markers.ts`・`plate-pick.ts`・`plate-fly.ts` | 印と矢印の three のオブジェクト、押した印の判定 `pickPlate`、飛ぶ先の視点の計算 `flyTarget`(§16.11.4) |

#### 16.1.3. 推論の部品 `site-vantage/inference/`

| モジュール | 責務(持たないもの) |
|---|---|
| `sv_inference/plate_detect.py` | `plateDetect` の 1 要求の段取り。全部の面の Qwen3-VL → 箱ごとに SAM 3.1。面の間と Qwen3-VL と SAM の間で取り消しを見る |
| `sv_inference/plate_boxes.py` | プレートを探す問いの文と、返答の読み(§16.4.3)。純関数 |
| `sv_inference/read_vlm.py` | `readText` の `vlm` の問いの文・画像の縮め・返答の読み(§16.4.4)。純関数と Qwen3-VL の呼び出しの包み |
| `sv_inference/ocr_proc.py` | OCR の子プロセスの起動・枠のやり取り・時間切れ・止め・起動の失敗の数え(§16.4.5)。偽の子で試験する |
| `sv_inference/lanes.py` | GPU と CPU の 2 つの通り道の占有(§16.4.2) |
| `server.py`・`protocol.py`・`fetch.py`・`probe.py`・`verify.py` | 口の 2 本・要求と応答の検証・OCR のモデルの取得・OCR の環境の調べ・見本のプレートの確かめを足す |
| `ocr/src/sv_ocr/__main__.py`・`worker.py`・`engine.py`・`frames.py` | OCR の子。標準出力の付け替えと枠の繰り返し(`worker.py`)、PaddleOCR の包み(`engine.py`)、長さ付きの枠(`frames.py`) |
| `ocr/requirements-win.lock`・`ocr/requirements-linux.lock` | OCR の環境の固定(PaddlePaddle の CPU 版・PaddleOCR 3.x) |
| `tests/vectors/ocr-frames.json` | 枠の試験ベクトル。`ocr_proc.py` の側と `sv_ocr` の側の pytest が両方読む |

`sv_ocr` は推論の部品の環境の外の別の Python の環境で動くので、`sv_inference` を import しない(逆も)。

#### 16.1.4. 既存のファイルの変更

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `main/main.ts` | `start` | `PlateService`・`PlateStore` を作り、`AiService` と同じ推論の口の実体と実行の錠 `RunLock` を渡す。起動の後に作業の置き場の片付けを待たずに始める |
| `main/ai/run-lock.ts` | 新規 | 実行の錠。持ち主は `label`・`plate`・なしで、`AiService` の `ai:prepare` と `PlateService` の `plates:prepare` が取り、実行の終わり・取り消し・失敗で返す。持たれていれば `busy`。プレートの読み取りは止める失敗の後も `plates:discard` まで持つ。AI のラベル付けの錠は、renderer から実行の終わりの知らせが無いので、`ai:*` の要求が 120 秒(`ai-service.ts` の `LABEL_LEASE_MS`)来なければ返す |
| `main/ai/ai-service.ts` | `AiStatus` | `running`(錠の持ち主)と `plates`(§16.9.1)を足す |
| `main/ipc.ts` | `registerIpc` | §16.9 の口。`siteOpen` の成功・`site:close`・ログイン状態の喪失を `PlateService` と `PlateStore` へ伝える。`instancesRemove` でそのインスタンスのデータベースのフォルダを消す |
| `main/settings-store.ts`・`shared/bridge-api.ts` | `AppSettings`・`parseSettingsPatch` | `plates`(§16.9.3) |
| `shared/result.ts` | `ERROR_KINDS` | 種別 `storage`(データベース)と `conflict`(先に変わった)を足す |
| `main/test-hooks.ts`・`shared/test-probe.ts` | | §16.13 |
| `renderer/view/site-view-controller.ts`・`app/viewport.ts` | | 記録の印の層・押した印の判定・飛ぶ |
| `renderer/app/app-shell.ts`・`settings-panel.ts`・`i18n/{ja,en}.json` | | 節・設定の項・グループの編集の入口・文言 |
| `scripts/build.ts` | | `plate-db-worker.ts` の入口(`dist/main/plate-db-worker.mjs`)。`node:sqlite` は Node の組み込みなので束ねない |
| `scripts/package-inference.ts`・`inference/` の `manifest.json` | | `ocr/` を配布物に入れ、`manifest.json` に `ocr`(§16.4.6)を足す |
| `vitest.config.ts` | | 数えない対象(§16.16) |

### 16.2. 型と DTO

型の正は `shared/plate-api.ts`。ここには型が運ぶ意味と不変条件だけを書く。

| 型 | 中身と不変条件 |
|---|---|
| `GroupDef` | §16.3.1 の形。`id` と `rev` で写しを決める |
| `GroupSnapshot` | `{groupId, rev, def}`。記録と実行が指すのはこれで、定義のファイルの今の値ではない |
| `Sighting` | 写り。`{sightingId, imageId, datasetId, panoPosition, extentRle, angularBox, candidates: {groupId, score}[], edgeCut}`。`sightingId` は実行の中の通し番号。`extentRle` は 4,096 × 2,048 の基準の行の区間の列 |
| `PlateShape` | `{kind: 'plane', center, n, e1, e2, w, h}` か `{kind: 'cylinder', center, n, axis, axisPoint, radius, tRange, phiRange}`。長さは m、サイト座標の倍精度。`n` はパノラマ側を向く単位ベクトル。`fitted` が偽なら面を求められなかった(§16.5.2) |
| `PlaceResult` | `{facing, floorHeight, ceilingDistance, onCylinder, onWall, size, place, unknown}`。値を求められない項目は null で、`unknown` は求められなかった判定の名前の集合 |
| `CropInfo` | `{cropId, sightingId, shape, apparentPx, viewAngleDeg, distance, quality, unreadable}`。`unreadable` は `far`・`oblique`・null |
| `Reading` | 照合した読み。`{cropId, vlm: {status, readable, lines, items, arrow}, ocr: {status, lines: {text, score, poly, vertical}[], meanScore}, confidence, adopted, normalized, key, direction3d}`。`status` は `ok`・`badFormat`・`timeout`・`modelFailed` |
| `ClusterResult` | 決めたまとめ。`{groupSnapshot, sightingIds, readings(4 つまで), representative, confidence, shape, place, direction, nearPanos}` |
| `RecordSummary`・`RecordDetail` | 一覧の行と詳細(§16.9.2)。画像のバイト列を含まない |

- 座標は全部サイト座標(m)。DTO の数値は有限でなければ拒む。
- `Confidence` は `high`・`mid`・`review`・`unreadable`、`ReviewState` は `unconfirmed`・`confirmed`・`edited`、`RecordState` は `normal`・`excluded`、`Place` は `wall`・`equipment`・`floor`・`ceiling`・`pipe`・`unknown`、`DirectionKind` は `none`・`flow`・`arrow`、`DirectionClass` は `one`・`both`・`unknown`・`absent`。

### 16.3. グループの定義

#### 16.3.1. ファイルと形

置き場は `userData/plates/groups.json`(`json-file.ts` で書く)。形は `{version: 1, groups: GroupDef[]}` で、64 個まで。

| キー | 型と範囲 |
|---|---|
| `id` | `^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$` |
| `rev` | 1 以上の整数。保存のたびに 1 増やす |
| `builtin` | 真偽。初めの 5 つの ID のときだけ真で、ファイルの値を信じず ID で決める |
| `enabled` | 真偽 |
| `name` | 文字列(1〜64 字)か `{ja, en}`(各 1〜64 字)。初めのグループは `{ja, en}` で持ち、利用者が名前を直すと文字列になる |
| `color` | 0〜11 の整数(§15.10.3 の 12 色) |
| `detect` | `{prompt: 1〜500 字, samWord: ^[A-Za-z][A-Za-z0-9 -]{0,63}$}` |
| `place` | 規則の列(1〜4 個)。どれか 1 つに合えば通る(§16.5.2) |
| `place[]` | `{facing: 'vertical'・'up'・'down'・'any', toleranceDeg: 0〜90, floorHeight: [min, max] か null(m、−1〜30), ceilingMax: m か null(0〜10), cylinder: 'required'・'forbidden'・'any', radius: [min, max] か null(cm、0.5〜200), wall: 'on'・'off'・'any', size: [min, max] か null(cm、0.5〜500)}`。範囲は min ≦ max |
| `items` | `{key: ^[a-z][a-z0-9_]{0,31}$, name: 1〜64 字, column: 'model'・'product'・'maker'・'location'・'symbol'・'guidance'・null}` の列(1〜16 個)。`key` は重ならず、`column` は null を除いて重ならない |
| `hint` | `{text: 0〜500 字, script: 'latin'・'japanese'・'mixed', vertical: 真偽}` |
| `direction` | `'none'`・`'flow'`・`'arrow'`。`flow` は `place` の全部の規則が `cylinder: 'required'` のときだけ許す |

- 文字列は前後の空白を除いて数え、改行は `prompt` と `hint.text` だけに許す。他の制御文字は拒む。字数は Unicode のコードポイントで数える。
- 機能設計 §15.3.2 の天井の案内の「下向き(±15°)か縦(±20°)で、どちらも天井から 1.0 m 以内」は、`ceilingMax` が 1.0 の規則 2 つの列で表す。面の向きを問わない規則は `toleranceDeg` を 90 とする。
- 読めない・形の違う・`version` が新しいファイルと、定義が 1 つでも `parseGroup` を通らない・ID が重なる・65 個以上のファイルは、どれも壊れとして `groups.json.broken` へ退避して(1 世代)初めの 5 つで始め、`plates:groups` に `loadFailed` を立てる(§2.1 の設定と同じ扱い)。
- 読むとき、初めのグループの ID が無ければ `default-groups.ts` の定義を足す(削除できないので、無いのは壊れか古い版)。

#### 16.3.2. 保存・削除・戻し

- `plates:groups-save`: `parseGroup` を通し、同じ ID があれば `rev` をファイルの値 + 1、無ければ 1 にして書く。`builtin` と `rev` は引数の値を使わない。
- 削除は初めのグループを拒む(`invalidArgument`)。戻しは初めのグループだけを受け、`default-groups.ts` の定義に `rev` = 今 + 1・`enabled` = 真で書く。
- 実行の間は、実行の写しに含まれるグループの保存・削除・戻しを `busy` で拒む。
- ファイルへの書き込みの失敗は `storage` の `dbWrite` で返し、メモリの定義を変えない(書いてからメモリを替える)。

#### 16.3.3. 書き出しと読み込み

書き出しのファイルは `{format: 'sv-plate-groups', version: 1, exportedAt, groups}`(UTF-8、BOM なし)。`groups` は `rev` と `builtin` を除いた定義の列。

読み込みは 2 回の呼び出しで行う。

1. 引数なしの `plates:groups-import`: main が OS の開くダイアログを出し、256 KiB を超えるファイルは読まずに拒む。`format`・`version`・32 個まで・各グループの `parseGroup`・ファイルの中の ID の重なりを確かめ、1 つでも通らなければ理由のコードと何番目か(1 から。`ResultError.detail` に載せる)を返して何も変えない。通れば、読んだ定義を控えて `{token, groups: {id, name}[], duplicates: id[]}` を返す。`token` は UUID で、控えは 10 分か次の読み込みで捨てる。
2. `{token, choices}` の `plates:groups-import`: `choices` は重なった ID ごとの `replace`・`add`。`replace` はその ID の定義を置き換え(`rev` は今 + 1。初めのグループの ID なら初めのグループのまま)、`add` は ID の末尾に `-2`・`-3` … のうち空いた最小のものを付ける(32 字に収まるよう元の ID を切る)。重ならないグループはそのまま足す。合わせて 64 個を超えるなら何も変えずに `tooMany`。`choices` の ID の組が 2 回目の時点の重なりとちょうど一致しなければ(足りない・余る・値が `replace`・`add` でない)`invalidArgument`、実行の写しに含まれる ID の `replace` は `busy`。書き込みに失敗したとき(`storage` の `dbWrite`)は控えを残し、同じ `token` でやり直せる。

### 16.4. 推論の部品の側

#### 16.4.1. 推論の口に足すもの

| 足すもの | 中身 |
|---|---|
| `REQUEST_KINDS` | `plateDetect`・`readText` |
| `payload` の `plateDetect` | `{faceSize, faces: {face, rgb}[], groups: {id, prompt, samWord}[], threshold}`。`face` は 6 面の 0〜5 か細かく探す 24 面の 0〜23(§16.5.6)、`groups` は 1〜8 個 |
| `payload` の `readText` | `{reader: 'vlm'・'ocr', width, height, rgb, script, vertical, items?, hint?, direction?}`。`items`・`hint`・`direction` は `vlm` だけ |
| 結果の `plateDetect` | `{faces: {face, status, plates: {box, groups: {id, score}[], mask}[], boxesInvalid, boxesOverLimit}[], tier, precision, models}` |
| 結果の `readText` | `{status, model, vlm?: {readable, lines, items, arrow: {kind, angleDeg?}}, ocr?: {lines: {text, score, poly, vertical}[]}}`。`status` は面と同じ 4 つ。`model` は `{id, revision}`(`ocr` は id `pp-ocrv5`、revision は 3 つのモデルの revision の先頭 12 字を `+` でつないだもの)で、main 側の時間切れなど応答の無い失敗では null |
| `Capabilities` | `readers`(使える読み手)、`lanes: {gpu: 1, cpu: 1}`(通り道ごとに同時に投入してよい数)、`limits.readTextLongSideMax`(1,600) |
| `laneOf(request)` | `plateDetect`・`segment`・`translate`・`readText` の `vlm` は `gpu`、`readText` の `ocr` は `cpu` |

- アプリの側は通り道ごとに同時に `lanes` の数まで投入する(機能設計 §15.9 の並べての投入。`segment` と `translate` は今までどおり `gpu` の 1 つ)。`LocalProvider` は通り道ごとの待ち行列を持ち、通り道の中は 1 つずつ順に送る。
- `checkRequest` に、`readText` の読み手が `readers` に無い、長辺が上限を超える、`plateDetect` のグループが 0 か 9 個以上、を足す。
- local の能力: `requestKinds` に、文の指示を使える段があるとき `plateDetect` と `readText` を入れ、`readers` は同じ条件で `vlm`、OCR の環境を導入済み(`install.json` の `ocr` が在り、調べの `ocr.ok` が真)のとき `ocr` を足す。
- 失敗の種別の写しは §15.17.3 の表に従い、`readText` の `status` の失敗は飛ばさずにその読み手の失敗として返す(§16.12.3)。

#### 16.4.2. HTTP の口と通り道

| 要求 | 本文 | 応答 | 時間の上限(main) |
|---|---|---|---|
| `POST /v1/plate-detect` | 枠の形(§15.2.1)。見出しは `{requestId, faceSize, faces: {face, blob}[], groups, threshold}`、塊は面の RGB | 枠の形。見出しは `{requestId, tier, precision, models, faces: {face, status, plates: {box, groups, mask}[], boxesInvalid, boxesOverLimit}[]}`、`mask` は塊の番号(§15.2.1 と同じ 1 ビットの格子) | 5 分 |
| `POST /v1/read-text` | 枠の形。見出しは `{requestId, reader, width, height, script, vertical, items?, hint?, direction?}`、塊は RGB の 1 つ | JSON `{requestId, status, model: {id, revision}, vlm?, ocr?}` | `vlm` 60 秒、`ocr` 30 秒 |

- 本文の上限は `plate-detect` 64 MiB、`read-text` 8 MiB。1 面のプレートは 64 個まで(§15.2.1 と同じ)。
- 通り道(`lanes.py`): `gpu` と `cpu` の 2 つの占有の印を持つ。`segment`・`translate`・`plate-detect`・`read-text` の `vlm` は `gpu`、`read-text` の `ocr` は `cpu` を取る。同じ通り道が使用中なら 409 `busy`。健康確認の `state` は、どちらかが使用中なら `busy`。
- 取り消し(`/v1/cancel`)は要求 ID で通り道を引き、`gpu` は §15.1.3 の取り消し、`cpu` は OCR の子を止める(§16.4.5)。
- 503 の本文に `ocrStart`(OCR の子が続けて 2 回起動に失敗した)を足す。main は `unavailable` の理由 `ocrStartFailed` に写す。
- `ocr` の要求も、推論の部品の読み込み中は他の要求と同じく 503 `loading`。OCR の子を持たない(OCR の環境を導入していない)推論の部品への `ocr` は 400。
- 推論の部品は受けた画像と読んだ文字列をファイルとログに書かない(要件 §4.15.4)。

#### 16.4.3. プレートを探す問い(`plate_boxes.py`・`plate_detect.py`)

- 問いの文: 選んだグループの `id` と `prompt`(中の改行は空白に寄せる)を 1 行ずつ並べ、「面の中のプレートごとに `{"box_2d": [x1, y1, x2, y2], "groups": [{"id": …, "score": 0〜1}]}` の JSON の配列を返す」と指示する。文の組み立ては `plate_boxes.py` の 1 か所。
- 返答の読み: §14.7 の表の扱い(JSON の取り出し・座標の 0〜1000 への丸めと入れ替え・面積 0 の箱の無効)に従う。箱のキーは `box_2d` と、Qwen3-VL が慣れた `bbox_2d` の両方を受ける。加えて、`groups` が無い・空・選んだ ID の外を含む箱は無効に数え、`score` は 0〜1 に収まらなければ無効、同じ ID の重なりは高いほうを採る。
- SAM: 有効な箱ごとに、箱の候補のうち `score` の最も高いグループの `samWord` と箱を渡す。マスクが空の箱は捨てて `boxesInvalid` に数える。
- 段取り: 全部の面の Qwen3-VL を済ませてから SAM へ替える(1 要求の中で 1 往復。§14.2.3 の載せ替え)。

#### 16.4.4. 文字を読む `vlm`(`read_vlm.py`)

- 画像: 長辺を 1,280 px 以下に縮め(面積平均)、PNG で Qwen3-VL へ渡す。
- 問いの文: 読む項目のキーと名前、`hint.text`、主な文字、縦書きがありうるか、向きの読み方を並べ、次の JSON だけを返させる。`{"readable": bool, "lines": [str], "items": {key: str}, "arrow": {"kind": "none"|"one"|"both"|"unknown", "angle": 0〜359}}`。`angle` は `kind` が `one` のときだけ。向きの読み方が `none` のグループでは `arrow` を求めず、`{kind: 'none'}` とする。
- 生成: 決まった手順(温度 0)・出力の上限 512 トークン。
- 返答の読み: JSON が読めない、キーが足りない・余分、型が違う、`items` のキーが読む項目の外、行が 64 を超える、1 行が 500 字を超える、`angle` が範囲の外、のどれかで `badFormat`。
- `readable` が偽なら `lines` と `items` を空にして返す(返答の中身を捨てる)。

#### 16.4.5. OCR の子プロセス(`ocr_proc.py`・`sv_ocr`)

- 起動: 最初の `ocr` の要求で `versions/<版>/ocr/.venv` の Python で `-m sv_ocr --models <重みの置き場>` に `--model <名前>@<revision>` を 3 つ(検出・認識・行の向き)足して、`ocr/src` を作業のフォルダにして起動する。環境は §15.3.1 の許した変数に `OMP_NUM_THREADS=4`・`MKL_NUM_THREADS=4`・`FLAGS_use_mkldnn=1` を足したもので、`HF_HOME` と鍵を含めない。親への結び付けと残りの片付けは llama-server と同じ(§15.1.3)。
- 枠: 標準入出力で、`u32 LE 見出しの長さ`・見出し(UTF-8 の JSON)・`u32 LE 塊の長さ`・塊。要求の見出しは `{id, width, height, script, vertical}`、塊は RGB。応答の見出しは `{id, status, lines}`、塊は長さ 0。子は始めに `{ready: true, models}` の枠を 1 つ書く。見出しは 64 KiB、塊は 8 MiB まで。
- 子の始め: 標準出力の記述子を `os.dup` で控えて枠の出口にし、記述子 1 を標準エラーへ付け替える(PaddleOCR と PaddlePaddle の出力が枠に混ざらないため)。標準エラーは親が行の数だけを数えて捨てる。
- 読み(`engine.py`): 行の検出・行の向き・認識の 3 つのモデルを読む。CPU のスレッドは 4 本。`vertical` が偽なら縦の行の検出を使わない。行ごとに `{text, score, poly(4 点・切り出しの画素), vertical}` を返す。
- 時間: 準備の枠は 120 秒、1 要求 30 秒。超えたら子を止めて `timeout` とし、次の要求で起動し直す。
- 起動の失敗: 子が準備の前に終わる・準備の時間切れ・準備の枠の形の不正を 1 回と数える。1 回目の失敗の要求は `modelFailed` を返し、続けて 2 回目の失敗から 503 `ocrStart` を返して、以後は起動しない。準備まで進めば数えを 0 に戻す。
- 試験の偽の OCR の子は、`--models` のフォルダの `scenario.json` を筋書きとして読む(子の環境は許した変数だけなので、筋書きを環境変数で渡さない)。
- 取り消し: 子を止める(Windows は Job Object の終わり、Linux は `SIGKILL`)。止めた要求は `cancelled`。
- 子が要求の間に終わったら、その要求を `modelFailed` とし、起動の失敗には数えない。
- 子の側は、見出しが読めない・塊の長さが `width × height × 3` と合わない要求に `badFormat`、読み手の例外に `modelFailed` を返して続ける(例外の文を返さない)。標準入力の終わりで 0 で終わる。

#### 16.4.6. 導入と配布物に足すもの

| 置き場 | 足すもの |
|---|---|
| `manifest.json`(基の値は `inference/manifest-base.json`。§15.5.2) | `ocr: {requirements: {native, wsl}, models: [id…]}`。`models` の行(§15.5.2)に OCR の 3 つのモデルを `kind: 'ocr'` で足す(`repo` は `PaddlePaddle/<モデル名>`、`revision` は固定)。互換の表 `compat` に OCR の環境の版を足す(`compat.*.ocr` は省略可)。検証で、`kind: 'ocr'` の行の ID の集合と `ocr.models` の一致、`repo` が `PaddlePaddle/` で始まることを確かめる |
| `install.json` | `ocr: {version, models}` か null。OCR の環境を作り終え、モデルを取り終えたときだけ書く |
| 導入の段(§15.5.3) | `selectModels` に「プレートの読み取りの OCR」を出し、選んだときだけ `env` の段で `uv venv` と `uv pip sync ocr/requirements-*.lock` を `versions/<版>/ocr/.venv` に流し、`fetch` で 3 つのモデルを取り、`verifySample` で見本のプレートを読む。段の順は `consent` → `env`(OCR を含む)→ `fetch` → `verifySample` → `record`。OCR を選ばない更新は、前の版の `install.json` の `ocr` の記録を残す |
| 調べ(§15.5.5) | `probe.py` の出力に `ocr: {ok, version}` を足す(OCR の環境の Python で `import paddleocr` を流して版を読む。上限 30 秒) |

- 取り除き・戻しは版の環境ごとなので、OCR の環境も一緒に消え・戻る。
- 版: paddlepaddle 3.2.2(CPU 版)・paddleocr 3.7.0・paddlex 3.7.2(`ocr/requirements-*.lock` が正)。モデルの revision の正は `manifest.json` の `models` の行。
- PaddlePaddle は Windows でも win_amd64・cp312 の wheel で依存の全部が解決できた(2026-11-03。実機での起動は未確認)ので、ONNX Runtime へは替えない。実機で動かないと分かったときは、`engine.py` の中だけで ONNX Runtime の実装に替え、導入の `env` の段に paddle2onnx の変換を足す(機能設計 §15.6.2)。口と枠は変えない。

### 16.5. 幾何

#### 16.5.1. 点を読む範囲とプレートの worker

- 視線の円錐: 写りの外接の角の範囲の中心の方向を軸とし、軸から範囲の 4 隅と辺の中点までの角の最大に 2° を足した角を半角とする。極にかかる写りは軸を極の方向とする。
- ノードの判定(`plate-nodes.ts`): ノードの箱をサイトへ移した外接球(中心 m、半径 R)について、`|m − p| ≤ r + R` かつ、`|m − p| ≤ R` か `∠(軸, m − p) ≤ 半角 + asin(R / |m − p|)`。保守的に多く読む側に倒す。
- プレートの worker との受け渡し(`plate-protocol.ts`): §15.7.4 の `begin`・`need`・`node` を、§15.16.1 で足した項目ごと同じ形で使い(`begin` の `runId` は `plates:prepare` の実行の ID、`need` の `order` はそのパノラマの探す順の番号で LRU の番号に使う)、次を足す。

| 向き | 種類 | 中身 |
|---|---|---|
| → | `platePano` | 世代、画像 ID、`p`・`q`・r、写りの列(`extentRle` と候補)、選んだグループの場所の規則 |
| ← | `plateShapes` | 世代、写りごとに、`PlateShape`・`PlaceResult`・属させたグループか捨てた理由(`placeMismatch`)、worker が持つバイト数 `heldBytes`(§15.16.1 の `panoDone` と同じ意味。予算と縮めに使う) |
| → | `plateCrops` | 世代、`CropInfo` の列 |
| → | `cluster` | 世代、まとめる距離 |
| ← | `clusters` | 世代、まとめごとの写りの番号の列(良さの高い順) |
| → | `decide` | 世代、まとめごとの `Reading` の列 |
| ← | `decided` | 世代、`ClusterResult` の列、`readFailed`(両方の読み手の失敗だけで尽き、記録にしなかったまとめ(分けた後)の数。§16.12.3) |

- §15.16.1 と同じく、worker からのどの応答(`missing` を含む)にも世代を持たせ、`PlateRun` は今と違う世代の応答を捨てる。`platePano` の `p`・`q` は §15.6.1 の画像の一覧の行(`location`・`orientation` を `parseImageRow` が読んだもの)で、§15.7.4 の `pano` と同じくサイト座標の倍精度で渡す(`O` からの相対にするのは §15.16.1 の作業のファイルの見出しの `p` だけ)。
- プレートの点: 写りの範囲(4,096 の基準の格子)の中の点のうち、§15.7.2 の `classify` で見えて当たったもの。縁の格子は写りの範囲の境から 2 px とする。

#### 16.5.2. 当てはめと場所の判定(`plate-fit.ts`・`plate-place.ts`・`shared/plate-group.ts`)

面の当てはめ:

- RANSAC: 3 点で面を作り、許す距離 `τ = max(0.01, 0.002 × 距離)` 以内の点を数える。200 回。乱数は画像 ID と写りの番号から作る種の決まった生成器(xorshift)で、同じ入力で同じ結果になる。採った面の当てはまる点で最小二乗(共分散の最小の固有ベクトル)をとり直す。
- 法線はパノラマ側へ向ける(`n · (p − c) > 0`)。
- 求められないとき(点が 20 未満、当てはまる点が 50% 未満): `fitted` を偽、中心を範囲の中の点の奥行きの中央値(範囲の中に点が無ければ 1 m)の位置、法線を中心からパノラマへの向きとする。

円筒の当てはめ:

- 周りの点: 円筒・床と天井・壁の判定には、見えの分類を問わず、そのパノラマのために読んだノードの点のうち中心から水平に 0.75 m 以内のものを使う(プレートの点だけでは床・壁・配管の全体が入らないため)。
- 対象は中心から 0.3 m 以内の点。点ごとの法線を、2 cm の格子で近い 12 点の共分散の最小の固有ベクトルで求める(近い点が 6 未満の点は使わない)。法線を求められた点が 20 未満なら、円筒の上は判定できない(null)。
- 軸の向き: 法線の外積の和の行列 `Σ nᵢnᵢᵀ` の最小の固有ベクトル。向きは §16.5.3 の規則で 1 つに定める。
- 断面: 点を軸に垂直な面へ写し、3 点の円で RANSAC(200 回、許す距離 τ)を行い、当てはまる点で代数の円の当てはめ(Kåsa)をとり直す。半径がグループの範囲の外なら、その規則では円筒の上でない。
- 円筒の上: 当てはまる点が 60% 以上で、プレートの中心と円筒の面の距離が 3 cm 以内。
- 半径の候補は、選んだグループの全部の規則の半径の範囲の和とする(範囲の無い規則は 1〜40 cm。初めのグループの値)。

場所の判定:

| 判定 | 決めごと |
|---|---|
| 面の向き | `θ = acos(n_z)`。上向きは `θ ≤ tol`、下向きは `180° − θ ≤ tol`、縦は `|θ − 90°| ≤ tol`、`any` は常に合う。円筒の上なら面の向きを `any` とみなす |
| 床と天井 | 中心から水平に 0.5 m の柱の点を 2 cm の層に分け、柱の点の 5% 以上の層を密とする。床は中心より下の最も低い密な層、天井は中心より上の最も高い密な層で、層の高さは層の中の点の高さの中央値。柱の点が 50 未満か密な層が無ければ null |
| 壁 | 縦の面だけで判定し、他は「壁でない」。面から 2 cm 以内で中心から 0.75 m 以内の点を `e1` の軸へ写し、プレートの範囲の外の左と右のそれぞれで、5 cm の区間のうち 3 点以上の区間を足した長さが 0.3 m 以上なら壁の上 |
| 大きさ | `max(w, h)`。円筒は `max(tRange の長さ, ρ × phiRange の幅)` |

- `matchPlace(rules, result)` は規則を順に当て、どれかが合えば合う。null の項目はその条件を通し、`unknown` に名前を残す。
- 置かれた場所の区分 `place`: 円筒の上なら `pipe`、上向きで床からの高さが 0.05 m 以下なら `floor`、下向きか天井からの距離が 1.0 m 以下なら `ceiling`、壁の上なら `wall`、他は `equipment`。面を求められず向きも決まらなければ `unknown`。面も円筒も無い写りは `facing`・`onWall`・`size` を null、区分を `unknown` とし、`unknown` に `plane` を足す。
- グループへの属させ: 候補を推論の確からしさの高い順に当て、最初に合ったグループに属させる。同じ確からしさは選んだグループの順。どれにも合わなければ捨て、`placeMismatch` に数える。

#### 16.5.3. 面の軸・円筒・向き(`shared/plate-frame.ts`)

- 平らな面: `|n_z| < cos 45°` を縦とみなして `e2 = normalize(ẑ − (ẑ·n)n)`。他は、下向きの面(天井、`n_z < 0`)は `e2 = normalize(v − (v·n)n)`(`v` は中心からパノラマへの向き)、上向きの面(床、`n_z > 0`)は `e2 = −normalize(v − (v·n)n)`(パノラマから遠ざかる向き。パノラマの位置から字が正しい向きに読める)。`e1 = e2 × n`(画像の右。パノラマ側から見て鏡にならない)。`v` が `n` と平行(パノラマがプレートの真上・真下)なら `v` の代わりに +x(それも平行なら +y)を使い、床なら同じく符号を反す。`w`・`h` はプレートの点を `e1`・`e2` へ写した外接矩形の幅と高さで、中心は範囲の重心の視線と面の交点。
- 円筒の軸の向き: `|a_z| ≥ 0.7` なら `a_z > 0`、それ以外は `a_x > 0`、`a_x` が 0(|a_x| < 1e-9)なら `a_y > 0`。
- 円筒の中心: 範囲の重心の視線と円筒の手前の面の交点。`n` はその点の外向き、開いた格子の右は `+a`、上は `n × a`(平らな面と同じ規則 `e1 = e2 × n` を `e1 = a` に当てたもの)。`tRange` はプレートの点の軸の上の位置の範囲、`phiRange` は中心の向きからの角の範囲。
- 矢印の 3D の向き `arrowDirection(shape, kind, angleDeg)`: 平らな面は `cos θ · e1 + sin θ · e2`、円筒は中心での `cos θ · a + sin θ · (n × a)`。
- 流れの向き `flowDirection(angleDeg)`: 0° から ±30° 以内は `+a`、180° から ±30° 以内は `−a`、他は `unknown`。`both` は `both`、`none` は `absent`、`unknown` は `unknown`。

#### 16.5.4. 正面向きの切り出し(`plate-crop.ts`)

- 段: `.nvr` の最も深い段(§15.6.3 の段の横の画素が最も大きい段)を使う。その正距円筒の横の画素 `Wf` から 1 画素の角 `α = 2π / Wf`。
- 画素の大きさ: `s = 距離 × α`。格子の幅と高さは `ceil(1.15 × w / s)`・`ceil(1.15 × h / s)`。長辺が 1,600 を超えるなら `s` を長辺が 1,600 になるまで大きくし、その後に短辺が 32 未満なら短辺が 32 になるまで `s` を小さくする(長辺の上限を優先し、細長いプレートは長辺が 1,600 のまま短辺を 32 に引き上げる。このときは縦と横の 1 画素の長さが違う)。
- 格子の点: 平らな面は `c + u·e1 + v·e2`(`u = (i + 0.5 − W/2)s`、`v = (H/2 − j − 0.5)s`)。円筒は `axisPoint + t·a + ρ(cos φ · r₀ + sin φ · (r₀ × a))`(`axisPoint` は中心から軸へ下ろした足で、`t = 0`・`φ = 0` が中心。格子の中心は `tRange` の中央と `ρ × phiRange` の中央に置く。`r₀` は軸から中心への単位の向き、`t` と `ρφ` を `u`・`v` に当てる)。周の向きを `r₀ × a` にとるのは、中心で `r₀ = n` なので `r₀ × a = n × a` となり、§16.5.3 の上 `n × a` と合うため(`a × r₀` にすると画像が上下の鏡になる)。
- 写し: 格子の点の方向 `R(q)⁻¹(X − p)` を §15.6.3 の式で最も細かい段の位置へ写し、双線形で補う。
- 要るタイル: 格子の縁の全部の点と内側の 16 px ごとの点の方向が当たるタイルに、隣り合う 1 タイルを足したものだけを復号する。
- 見かけの画素 `apparentPx = min(w, h) / (距離 × α)`、見る角 `acos(|n · (p − c)| / |p − c|)`。`apparentPx < 16` は `far`、見る角 > 70° は `oblique` とし、格子を作らず画像も置かない。
- 周りの見え: プレートの中心の方向を軸、ロールを 0(画像の上がサイトの上の写し)とする横の視野 60°・640 × 480 の透視の画像。軸が真上・真下を向く(サイトの上と平行な)ときは、サイトの上の代わりに +x を上にとる。輪郭は、平らな面は外接矩形の 4 隅、円筒は範囲の縁の 16 点を写した多角形(画素の整数)。
- 符号化: JPEG(品質 85、4:2:0)。作業の置き場に `<切り出しの ID>-crop.jpg`・`-context.jpg` で置く。符号化か置き場への書き込みに失敗したら、実行を止める(§15.9.2 の `workFile`)。

#### 16.5.5. パノラマの worker thread との受け渡し

§15.6.2 の表に次を足す。

| 向き | 種類 | 中身 |
|---|---|---|
| → | `plateFaces` | 世代、要求 ID、`.nvr` のバイト列(transfer)、細かく探すか |
| ← | `plateFaces` | 要求 ID、面の RGB(6 枚か 24 枚、transfer) |
| → | `plateMerge` | 世代、要求 ID、面ごとのプレートのマスクとグループの候補 |
| ← | `plateMerged` | 要求 ID、写りの列(`extentRle`・`angularBox`・候補・`edgeCut`) |
| → | `plateCrop` | 世代、要求 ID、`{cropId, shape, panoPosition, q}` の列、省略可能な `keep`(真なら済んだ後も `.nvr` を持ち続ける。main は 64 個ずつ分けて送り、最後の塊の前まで `keep` を立てる) |
| ← | `plateCropped` | 要求 ID、切り出しごとの `apparentPx`・見る角・`unreadable`・JPEG 2 枚(transfer) |
| → | `release` | 世代、要求 ID |
| ← | `failure` | 要求 ID、理由。§15.6.2 の `panoCorrupt`・`responseShape` に、`workFile`(切り出しの符号化の失敗。実行を止める)・`notHeld`(持っていない要求 ID への `plateMerge`・`plateCrop`)・`badRequest`(`plateCrop` の列の形の不正)を足す。main は `notHeld`・`badRequest` を `panoCorrupt` としてそのパノラマを飛ばす |

- `.nvr` のバイト列は `plateFaces` から `plateCrop` の済みか `release` まで worker が持つ(切り出しは点の後になるため)。持つのは今と先読みの 2 枚までで、3 枚目の `plateFaces` は前のものを捨ててから受ける。写りが 0 のパノラマは `plateMerged` の後に main が `release` を送る。
- `plateMerged` の `angularBox` は、両端を含む画素の番号(4,096 × 2,048 の基準)で持つ。`edgeCut` は、まとめた物が全部面の縁で切れていたときだけ真。
- まとめで結ぶのは、同じグループの候補を 1 つ以上共にする物どうしとし、まとめた物の候補はグループごとの確からしさの最大をとった和とする。
- 細かく探すときは、`.nvr` の段のうち正距円筒の横が 8,192 以上になる最も浅い段(無ければ段 3 を 8,192 へ広げる)で正距円筒を 8,192 × 4,096 に組む。24 面から 8,192 の正距円筒へ戻した物は 4,096 の基準へ縮めてから(縮めは 2 × 2 の画素のどれかが立てば立つ)、4,096 の基準の 24 面の足跡で結ぶ。`extentRle` は 4,096 の基準で返す。

#### 16.5.6. 細かく探す 24 面(`fineFaceDirection`)

- 面 `k = 4f + 2j + i`(`f` は §15.6.4 のキューブの面、`i`・`j` は 0・1)。中心の方向は `normalize(F + σᵢ t U + σⱼ t V)`(`F`・`U`・`V` は面 `f` の前・横・縦の軸、`σ` は `i`・`j` が 0 なら −1、1 なら +1、`t = tan 22.5°`)。
- 面の軸: 右は `normalize(U − (U·c)c)`、下は `c × 右` の向きを `V` に合わせたもの。画素 `(a, b)` の方向は `normalize(c + (2a/S − 1)·s·右 + (2b/S − 1)·s·下)`、`s = tan 30°`(視野 60°)、`S` = 1,008。
- 逆の `fineFacePosition` は §15.6.4 の `wideFacePosition` と同じく、面の軸の成分が正で `|u|`・`|v|` ≦ `s` のときだけ位置を返す。
- 24 面でキューブの全周を隙間なく覆う。結ぶ組は面の足跡が交わる組とし、worker の生存中に 1 回だけ求める。

### 16.6. 読みの照合

#### 16.6.1. 正規化・鍵・近さ(`shared/plate-text.ts`)

- `normalizeText(lines)`: 行ごとに NFKC → 前後の空白を除く → 連続する空白(`\s` と U+3000)を 1 つの空白に → ASCII の英字を大文字に → 英数字に挟まれたハイフン類(U+2010〜U+2015・U+2212・U+30FC・U+FF70・U+2043・U+FE63)を `-` に。空の行を除き、`\n` でつなぐ。
- `matchKey(normalized)`: 空白・改行・中黒(U+30FB・U+00B7)を除き、取り違えやすい字の表 `CONFUSABLES`(`O`→`0`・`I`→`1`・`S`→`5`・`B`→`8`・`Z`→`2`)を、英数字が 2 字以上続く並びの中でだけ当てる。
- `similarity(a, b)`: コードポイントの列の Levenshtein の距離で `1 − d / max(|a|, |b|)`。どちらも空なら 0 とする(空どうしを一致とみなさない)。行の順の違いに備え、行を辞書順に並べてから作った鍵どうしでも求め、大きいほうをとる。
- 長さ: 鍵は 1,000 コードポイントで切る(距離の計算を有界にするため)。

#### 16.6.2. 照合と確度(`plate-collate.ts`)

- OCR の行: `score < 0.5` の行を捨てる。並びは、縦の行が多い(半数を超える)読みは行の多角形の重心の x の大きい順(右から)、他は重心の y の小さい順、同じ y の帯(行の高さの半分以内)は x の小さい順。`meanScore` は残した行の `score` の平均(行が無ければ 0)。
- `vlm` の文字列は `lines` を `\n` でつないだもの。どちらの読み手も `status` が `ok` でないか、`vlm` が `readable` 偽なら、その読み手を空とみなす。
- 確度は機能設計 §15.6.4 の表に従う。判定の順は「読めない → 高 → 中 → 要確認」で、高と中は続けて項目の確かめを通す。両方の読み手が失敗した(どちらの `status` も `ok` でない)読みは、読めないでなく要確認とし、採る文字列は空とする(§16.12.3 で数に入れずに次の写りを読ませるため。`bothReadersFailed`)。
- 項目の確かめ: 空でない項目の値の鍵が、採った文字列の鍵の部分の列として現れなければ、高・中を要確認へ下げる。採る文字列は下げる前の確度で選んだものを替えない。
- 採る文字列: 高は OCR、他は `meanScore ≥ 0.8` なら OCR、それ未満なら Qwen3-VL。片方だけが空でなければ空でない側。
- 向き: `direction` が `flow` のグループは `flowDirection`、`arrow` は `kind` が `one` のとき `arrowDirection`、`both`・`unknown`・`none` はその区分だけを残す。`vlm` が失敗した(`status` が `ok` でない)読みは、`flow`・`arrow` のグループでは区分を `unknown` とする。3D の向きは切り出しの ID の `shape` から求める(main は `plates:crop` の引数の `shape` を切り出しの ID に控えている)。

### 16.7. まとめ(`shared/plate-cluster.ts`)

#### 16.7.1. 結ぶ対とまとめ

- `linkable(a, b, maxDistance)`: 次を全部満たす。
  - 同じグループ。
  - 中心の距離 ≤ まとめる距離。
  - 両方が平らな面なら法線の角 ≤ 45°、両方が円筒なら軸の角(向きを問わない)≤ 20°。平らな面と円筒は結ばない。
  - 範囲の重なり: 平らな面は、b の範囲の 4 隅を a の面へ写して a の `e1`・`e2` の外接矩形にし、a の範囲との IoU ≥ 0.2、または a・b の一方の中心が他方の範囲(その面の上)の中。円筒は a の軸の上の位置と `ρφ` の 2 つの座標で同じことを行う。
- 対の候補は、中心をまとめる距離の大きさの 3D の格子に入れ、隣り合う 27 の格子の中だけで作る。結んだ対を union-find でたどる。まとめの中の写りは良さの高い順、同じなら画像 ID の昇順。

#### 16.7.2. 読む写り・分け・代表

- 良さ `quality = cos(見る角) × min(1, apparentPx / 64)`、`unreadable` の写りは 0。
- 読む写り: 良さが 0 より大きい写りを順に、読む写りの数だけ読む。読んだ中に高・中が無ければ 1 つずつ足して読み、合わせて 4 つで止める。両方の読み手が失敗した写りは数に入れずに次を読む(§16.12.3)。
- 分け: 確度が中以上の読みを、近さ 0.8 以上で union-find で結んで組にする。2 つの組の読みの対の近さが全部 0.5 以上なら組を合わせる。組が 2 つ以上残ればまとめを組ごとに分け、他の写り(読まなかった・要確認以下)は中心の最も近い組の読みの写りへ入れる。
- 代表: 確度(高 > 中 > 要確認 > 読めない)、良さ、画像 ID の昇順で先頭。
- 確度の上げ: 代表の採った文字列の鍵と同じ鍵(空でない)の読みが、別の写り(画像 ID の違いで数える)に合わせて 2 つ以上あれば 1 段上げる(要確認 → 中 → 高)。読めないは上げない。
- 位置と向き: `fitted` の写りの中心と法線(円筒は軸)を良さで重み付けして平均する。法線は代表の法線との内積が負のものを反転してから足す。`fitted` の写りが無ければ全部の写りの単純な平均とし、記録の `unknown` に `plane` を足す(`planeUnknown`)。形が 1 つも無い(代表と同じ種類の形の写りが無い)ときは原点の仮の面(`fitted` 偽)とし、同じく `planeUnknown`。幅と高さは代表の写りのもの。
- 場所: `ClusterResult` の `place` と `unknown` は代表の写り(代表が無ければ良さの最も高い写り)のもので、`planeUnknown` なら `unknown` に `plane` を足す。
- 向きの確度: 2 つ以上の写り(画像 ID の違いで数える)の読みで同じ区分になり、`one` ではその 3D の向きの角が 30° 以内のときだけ高、他は要確認。
- 読めない記録: 読む写りが無い(全部が `far`・`oblique`)か、読んだ読みが全部 `unreadable` のとき確度を読めないとし(読み手の失敗だけで尽きたまとめは §16.12.3 の `readFailed` で、記録にしない)、実行の対象のパノラマ(飛ばしたものを含む)のうちプレートの中心に近い 3 枚の画像 ID と距離を `nearPanos` に残す。
- 残す読み: 代表と、良さの高い順の他の読みで合わせて 4 つまで。

#### 16.7.3. 既存の記録との合わせ(`plate-merge.ts`)

保存のトランザクションの中で、まとめごとに次を行う。

1. 候補の記録: 同じグループ ID(版は問わない)で、中心の格子(1 m)が隣り合う 27 の格子にある記録(除外を含む)を索引で引き、`linkable` で絞る。記録の範囲と向きは記録の中心・法線・幅と高さ(円筒は軸と半径と範囲)を使う。
2. 当たり: 中心の距離が最も近い 1 件(距離が同じなら記録の ID の小さいほう)。同じ実行の中で、1 件の記録に合わせるまとめは 1 つまでとする。まとめを代表の良さの高い順に処理し、すでに合わせた記録は候補から除いて次に近い記録を見る。
3. 状態ごとの振る舞いは機能設計 §15.7.3 の表に従い、未確認の記録は残した読みと足した読みの和で §16.7.2 の代表・確度・位置を決め直す。決め直した記録はまとめのグループの写しへ移り、場所(`place` と床・天井の値)はまとめの値をとり、`nearPanos` は確度が読めないときだけ残す。
4. 確認済み・人が直したの記録の「新しい読みが食い違う」は、まとめの代表の鍵が、記録の今の文字列(人が直したものを含む)から作った鍵と違うときに立てる。代表の鍵が空なら立てない。立てた印は人が直す・確認済みにするまで残す。
5. 当たらなければ新しい記録(`crypto.randomUUID()`)。

- 読みを足すたびに残す読みを良さの高い順に 4 つへ切り、外した読みの画像も消す。代表の読みは切らない。
- 計画は「新しい記録・直す記録・足す読み・消す読み・数」の 1 つの値で、`plate-db-core.ts` がそれを順に書く(計画を作る間は SQL を読まない形にするため、候補の記録は先に読んで渡す)。
