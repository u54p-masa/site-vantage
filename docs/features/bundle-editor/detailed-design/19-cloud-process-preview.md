<!-- detailed-design.md の分割パーツ(点群の処理の切り替えとプレビュー。1. ファイル構成 1.22. / 4. プログラム 4.50.〜4.54. / 5. 処理フロー 5.43.)。目次: ../detailed-design.md -->

### 1.22. 点群のプレビューで足す・変えるファイル

機能設計 §2.21.2(点群の処理の切り替えとプレビュー)を受け持つ。点の判定と色の決め方は書き出し(機能設計 §3.13)と同じ core の関数を使い、アプリは判定を描いている点に当てるだけにする。判定・状態・ノードへの当て方は DOM・WebGL を持たない形に置き、vitest で試す(§1.5 の規則)。

足すファイル:

| ファイル | 中身 |
|---|---|
| core `src/mask/cloud-preview.ts` | 書き出しと共有する点の判定 `judgeCloudPoint`・重なりの順位 `cloudRanks`・塗る色 `paintPacked`、点 1 つの判定 `CloudPreviewJudge`・`CLOUD_PREVIEW_CUT`・`CLOUD_PREVIEW_KEEP`・集計の要否 `needsCloudCollect`・点を見ずに決まる塗り方 `localCloudPaint`(§4.50)。幾何の入口から出す |
| core `src/pipeline/cloud-preview-collect.ts` | 全部の点が要る塗り方の集計 `collectCloudPreview`(§4.51)。公開 API から出す(呼ぶのは CLI の `mask-service` だけ) |
| app `renderer/services/cloud-preview.service.ts` | CloudPreviewService(状態・塗り方の控え・作り直し。§4.52) |
| app `renderer/view/cloud-preview-apply.ts` | ノードの点への当て方 `previewNodeColors`・印 `PREVIEW_MARK`(§4.53) |
| app `renderer/app/cloud-process-settings.ts` | 道具の行の点群への処理 CloudProcessSettings(`be-cloud-process-settings`。§4.54) |

変えるファイル:

| ファイル | 変えること |
|---|---|
| core `src/mask/cloud-mask.ts` | 点の判定と塗る色を `cloud-preview.ts` の `judgeCloudPoint`・`cloudRanks`・`paintPacked` で行う(`cloudRanks` はここからも出す。§4.50) |
| core `src/mask/voxel.ts` | 冒頭の注記を、幾何の入口から `cloud-preview.ts` を通して値で辿る今の形に合わせる(§4.50) |
| core `src/geometry.ts`・`src/index.ts` | §4.50 の 5 つの値と型 `VolumePaint`・`VoxelGrid`・`VoxelColorTable` を幾何の入口から、`collectCloudPreview` を公開 API から出す |
| core `src/mask/service-protocol.ts` | op `cloudPreview` の行の型 `CloudPreviewArgs`・`CloudPreviewPaintLine`・`CloudPreviewValue`(§4.51) |
| cli `src/mask-service/worker.ts`・`service.ts` | op `cloudPreview` を急ぐ worker で受ける。行の形への変換 `cloudPaintLine`(§4.51) |
| app `shared/protocol.ts`・`reader/reader-service.ts`・`reader/mask-service-host.ts` | 読み取りプロセスの op `maskCloudPreview` と、行の base64 を配列へ戻す `cloudPreviewValue`(§4.51) |
| app `renderer/services/edit-ports.ts` | `MaskRequests.cloudPreview`(§4.52) |
| app `renderer/view/cloud-material.ts` | 点ごとの印の属性 `aPreview` と既定の値 0、頂点のシェーダの読み方(§4.53) |
| app `renderer/view/cloud-view.ts` | `setCloudPreview` と、ノードを描くときの当て直し・強調の止め方(§4.53) |
| app `renderer/view/view-controller.ts` | `cloudPreviewSink`、`EditViewDeps.cloudPreview` とドラッグの知らせ(§5.43) |
| app `renderer/app/edit-toolbar.ts` | 点群表示の枝に「点群のプレビュー」の切り替え・作っている間の回る印・CloudProcessSettings(§4.54) |
| app `renderer/app/viewport.ts`・`app-shell.ts`・`app.config.ts` | 作成中の札・誤りの文言・強調の止め方・口の配線(§5.43) |
| app `renderer/i18n/ja.json` | `edit.cloudPreview`・`edit.cloudPreviewBusy`・`edit.cloudPreviewFailed`・`edit.cloudProcessHint` |

- `plan.ts`・`cloud-group.ts`(書き出しの計画と集計)・LodSelector・NodeCache・PreviewService(パノラマのプレビュー)は変えない。

### 4.50. 点の判定(core の cloud-preview.ts)

描いている点 1 つ(サイト座標)を、書き出しの点の判定(機能設計 §3.13)と同じ関数で 3 つに分ける。判定の本体はこのファイルの 1 か所に置き、書き出し(`cloud-mask.ts` の `maskOctreeNode`・`maskPly`)もこれを呼ぶ。

| 結果 | 値 |
|---|---|
| 落とす | `CLOUD_PREVIEW_CUT`(−2) |
| 塗る | 0 以上の詰めた色 (r << 16) \| (g << 8) \| b(8 ビット) |
| そのまま | `CLOUD_PREVIEW_KEEP`(−1) |

- `cloudRanks(volumes)`: 重なりの規則の順位(`overlapRanks(compareCloudProcess)`。大きいほど優先)。
- `judgeCloudPoint(volumes, ranks, p, out, counts)`: `pointInPrism` で中に含むボリュームを並びの順に見て、最初の切り取りのボリューム(`out.cut`)と、中に含む塗るボリュームのうち順位の最も大きいもの(`out.paint`)を決める。`counts` を渡せば中の点の数をボリュームごとに足す(書き出しのレポートの数)。垂直のボリュームの内外は `pointInPrism` が柱の写像で局所座標へ直して判定する(§4.55)ので、ここは向きを知らない。
- `paintPacked(paint, p)`: 塗る色の詰めた値。べた塗りはその 1 色、ぼかす・モザイクは `lookupVoxelColor(table, voxelKey(grid, p))`(表に鍵が無ければ −1。書き出しは誤り、プレビューはそのまま)。
- `CloudPreviewJudge(volumes, paints)`: `volumes` は正規化したボリューム(プロジェクトの並び)、`paints` は同じ並びの塗り方(`VolumePaint`。切り取りは null、べた塗りは 1 色、ぼかす・モザイクはボクセルの格子と色の表)。
- `judge(p)`: `judgeCloudPoint` で、切り取りのボリュームの中なら落とす。そうでなければ選んだ塗るボリュームの `paintPacked` の色を返す。
- 元の色のままにする場合: 中に含むボリュームが無い。選んだボリュームの塗り方が null・undefined(求めていない)。表に鍵が無い(描いている点は float32 の位置なので、書き出しの整数座標と丸めが違い、点の無いボクセルに入りうる。書き出しでは起きないので誤りにしない)。弱いボリュームの色で代わりに塗らない(選ぶ規則が書き出しと違ってしまうため)。
- `intersects(box)`: サイト座標の箱がどれかのボリュームの外接箱(サイト座標の `box`。垂直のボリュームは柱の頂点をサイト座標へ戻した箱。§4.55)と交わるか(境界で接するのも交わる)。ノードを丸ごと飛ばす前の判定に使う。
- `needsCloudCollect(pointCloud)`: 全部の点が要るか。ぼかす・モザイクと、色が `average` のべた塗り(書き出しの色の集計の対象 `isCollectVolume` と同じ集合)。
- `localCloudPaint(volume)`: 点を見ずに決まる塗り方。切り取りは null、色を決めたべた塗りは `fillColorRgb` の 1 色、集計の要るものは undefined。
- 書き出しとプレビューが同じ結果になることは、合成 bundle の全候補ノードで `maskOctreeNode` の結果と点ごとに突き合わせて固定する(UT-1063。水平のボリュームと、向きが 90° の倍数でないものを含む垂直のボリュームの 2 組)。
- 幾何の入口から出す: 値で辿るのは `mask/geometry.ts`・`mask/settings.ts`・`mask/voxel.ts` で、どれも Node の API を値で読まない(§1.9 の不変条件)。`voxel.ts` は `lookupVoxelColor`・`voxelKey` を使うために辿る。同じモジュールの `buildVoxelColorTable` は `SharedArrayBuffer` を作るが、レンダラは呼ばない(引くだけの `lookupVoxelColor` は普通の `ArrayBuffer` の配列でも動く)。

### 4.51. 塗り方の集計(core の collectCloudPreview・mask-service の cloudPreview・読み取りプロセスの maskCloudPreview)

`collectCloudPreview(bundle, volumes, options)`: 渡したボリューム(プロジェクトの形)のうち集計の要るものの塗り方を、書き出しと同じ求め方で返す(`[{ id, paint }]`。渡した並び)。

1. 書き出しと同じ計画 `planMask` を作る。パノラマへの処理はすべて `none` に替え、2D マスクを入れない(パノラマの計画を作らないため)。
2. 集計の要るボリュームが無ければ、集計をせずに空を返す。
3. 書き出しと同じ `aggregateCloudColors` で塗り方を求める。集計は今のスレッドで行う(`InlinePool`。呼び手のヘルパーの worker がすでに別スレッドのため)。窓は 2。
4. 誤りは書き出しと同じ: 自己交差は `VOLUME_SELF_INTERSECT`、鍵の数の上限は `VOXEL_LIMIT`、中断は `ABORTED`。

mask-service の op(§3.5.2 の表に足す):

| op | args → value | worker |
|---|---|---|
| `cloudPreview` | `volumes`(`[{ id, volume }]`。プロジェクトの形)→ `paints`(`[{ id, kind: 'color', rgb }]` か `[{ id, kind: 'voxel', grid, capacity, keys, colors }]`)・`invalid`(正規化できなかった id) | 急ぐ |

- 正規化できないボリュームを除いてから `collectCloudPreview` に通す。切り取り(塗り方 null)は行に出さない。
- 色の表は `keys`(Float64Array)と `colors`(Uint32Array)のバイト列をそのまま base64 にする。`capacity` は表の大きさ(開番地法の升の数)。
- 着手の順は `checkOutput` → `overlay` → `preview` → `cloudPreview`。点群のプレビューは点群表示で、重ね表示とパノラマのプレビューはパノラマ表示で使うので、急ぐ worker で取り合わない。
- 読み取りプロセスの op `maskCloudPreview`(args `{ volumes }` → `{ paints: [{ id, paint }], invalid }`)は子へ `cloudPreview` として送り、応答の base64 を新しい `ArrayBuffer` の `Float64Array`・`Uint32Array` に戻す(`cloudPreviewValue`。先頭から並ぶので型の境界に揃う)。表の長さが `capacity` と違えば `INTERNAL`。ヘルパーの異常終了のときは `maskOverlay`・`maskPreview` と同じく新しい子へ送り直す(§4.28)。

### 4.52. 点群のプレビューの状態(CloudPreviewService)

| 持つもの | 内容 |
|---|---|
| `enabled`(signal) | 「点群のプレビュー」の ON / OFF。既定は OFF。保存しない |
| `busy`(signal) | 塗り方を求めている間 |
| `error`(signal) | 求められなかった誤り(`ProtocolError`) |
| 塗り方の控え | 鍵 → `VolumePaint`。集計した塗り方だけを持つ |

- 鍵(`cloudPaintKey`): 形・底面と上面の高さ・方式と、その方式が使う値(ぼかす・モザイクは `strengthCm`、べた塗りは `fillColor`)を JSON にしたもの。名前・パノラマへの処理・使わない強さと色を変えても求め直さない。
- `refresh()`: OFF・ドラッグの間・値が無いときは何もしない。今のボリュームを正規化し(できないものは判定に入れない)、集計の要るもののうち控えに無い鍵だけを求める(同じ鍵は 1 度だけ。要求のボリュームの id は鍵にする)。
  - 足りない鍵が無ければ、走っている要求を取り消し、誤りを消し、すぐ判定を組んで当てる。
  - 足りない鍵があれば、ヘルパーが `ready` のときだけ、前の要求を取り消してから `MaskRequests.cloudPreview` で求め、`busy` を立てる。ready でなければ求めない(ready に戻ったら作り直す)。求めている間は前の見え方を残す。
  - 届いたら控えに足して判定を組んで当てる。古い世代の応答は捨てる。
- 判定を組む: 今のボリュームの並びで、集計の要るものは控えの塗り方、ほかは `localCloudPaint`。当てるたびに、今のボリュームに無い鍵を控えから捨てる。
- 誤り: `ABORTED`・`MASK_SERVICE_UNAVAILABLE` は前の見え方を残して黙る。ほかは `error` に入れる(ビューに出す。§5.43)。
- `setEnabled(false)`: 要求を取り消し、誤りを消し、判定を当てる口へ null を渡す(元の色と点へ戻す)。同じ値への切り替えは何もしない。
- `reset()`(bundle が替わる): OFF にして控えを捨てる。控えは bundle の点から作るので持ち越さない。
- 判定を当てる口 `CloudPreviewSink.apply(judge | null)` は ViewController の `cloudPreviewSink`(`CloudView.setCloudPreview` と描き直しの要求)。ビューができる前は null で、ビューができたら Viewport が入れて `refresh` を呼ぶ。
- 状態は `ProjectStore`・`EditHistory`・書き出しに渡さない(ファイルに書かない)。

### 4.53. ノードへの当て方(cloud-preview-apply.ts・CloudView・cloud-material.ts)

`previewNodeColors(positions, min, transform, original, scale, judge)`:

- ノードの点を、箱の最小の角を足して `toSite` でサイト座標へ移し(点の強調の `insideFlags` と同じ写し方)、`judge` で判定する。
- 落とす点も塗る点も無ければ null(差し替えない)。あれば、元の色の配列を `scale` で割った写し(各成分 0〜1)の塗る点だけを塗る色に替えた `colors` と、点ごとの印 `marks`(`PREVIEW_MARK`: そのまま 0・塗る 1・落とす 2)を返す。元の配列は書き換えない。

材質(`cloud-material.ts`):

- 点ごとの属性 `aPreview` を頂点のシェーダで受ける。属性の無いノードは 0 として読ませる(`defaultAttributeValues` に `aPreview: [0]`。`aHighlight` と同じ形)。
- `aPreview` が 2(> 1.5)の点は、階の切り取り・クロップの外と同じく切り取りの空間の外へ置いて描かない。
- `aPreview` が 1 以上(> 0.5)の点は、データセットの色で描くとき(§4.48)も頂点の色(塗る色)で描く。

`CloudView`:

- `setCloudPreview(judge)`: 判定を当てるときは先に強調を外し(`highlight(null)`)、判定と世代を替えて、描いているノード(`visible`)にすぐ当てる。null のときは全ノードを元へ戻し、当てた世代の印を消す。どちらも描き直しを求める。
- ノードへの当て方(`#syncPreview`): ノードに当てた世代(`userData` の `previewGeneration`)が今の世代と同じなら何もしない。ノードの箱を site_transform でサイト座標へ写した箱が判定のどのボリュームとも交わらなければ、点を見ずに元へ戻す。交われば `previewNodeColors` を元の色の配列(`userData` の `previewOriginalColor`、無ければ今の `color`)から作り、`color` を差し替え用の配列に、`aPreview` を印に替える。元の配列は `previewOriginalColor` に残す。ノードを読み直さず、元の配列も書き換えない。
- 描いていないノード(選ばれていない・描ける印の前・消したデータセット)には当てず、`visible` を真にした時点(`update` の選び直し・`flushUploads`)で当てる。新しく読み込んだノードもここで当たる。
- 元へ戻す: `color` を `previewOriginalColor` へ戻し、`aPreview` を外す。
- 点の強調: 判定が当たっている間に来た強調の要求は null として扱う(強調の判定を worker へ送らない)。強調の差し替えは `originalColor`、プレビューは `previewOriginalColor` と別の置き場に元の配列を持つので、片方を戻しても他方の元の配列を壊さない。
- `reset`(要約が替わる)は判定を捨てる。
- 床の点(`pickNodes`)・点数(`stats`)は変えない(落とす点も位置の配列には残るため)。

### 4.54. 道具の行(EditToolbar・CloudProcessSettings)

- 点群表示の枝に、「ボリュームの中の点を強調」の右へ、「点群のプレビュー」のチェックボックス(`data-testid` の `toggle-cloud-preview`。押すと `CloudPreviewService.setEnabled` を反転)と、作っている間の回る印(`cloud-preview-busy-spin`)を置き、その右に `be-cloud-process-settings` を置く。チェックボックスはパノラマ表示の「ぼかしのプレビュー」と同じ条件(Node が使えない・ヘルパーが ready でない)で押せなくし、title に同じ理由を出す。
- `CloudProcessSettings`: 選択中のマスクがボリュームのときだけ出す。値はそのボリュームの `pointCloud` を `resolveVolumePointCloud` で埋めたもの(属性の欄 §2.23 と同じ値)。

| 要素 | 試験の口 | 操作 |
|---|---|---|
| 方式の 4 つのボタン(切り取り・ぼかす・モザイク・べた塗り。表示名は `maskList.pointCloud.<方式>`) | `cloud-process-<方式>` | 押した時点で `EditStore.setAttrs(id, { pointCloud: { method } })`。`aria-pressed` は選んでいる 1 つだけ真 |
| 強さ(ぼかす・モザイクのとき) | `be-strength-input` の `cloud-process-strength` | cm・1 刻み・`parseStrengthCm`。確定した値で `{ strengthCm }` を書く |
| 色の見本(べた塗りのとき) | `cloud-process-fill-color`・枠 `cloud-process-fill` | 色を選ぶ枠(§4.41 の ColorSwatchPicker)を上に開く。選んだ色、「既定に戻す」は `#808080` を `{ fillColor }` で書く |

- どの書き込みも属性の変更として 1 操作で履歴に入る(`setAttrs` が値の変化を見て、変わらなければ何もしない)。書き出し中は要素を押せなくし、書かない。
- スライダーは、パノラマ表示の道具の行と同じしきい値(`sliderVisible`。ビューの幅)を下回れば隠し、数値の入力だけを残す。

### 5.43. 点群のプレビューの流れ

1. ON にした: `CloudPreviewService.setEnabled(true)` → `refresh`(§4.52)。集計の要らないボリュームだけならすぐ当てる。要るものがあれば求め、`busy` の間 Viewport は点群表示の上端の中央に札「点群のプレビューを作成中… n 秒」(`cloud-preview-busy`。パノラマのプレビューの札と同じ形で、経過の秒は BusyClock を別に持って数える)を出し、道具の行に回る印を出す。
2. 作り直す: `AppShell` の値の effect が `refresh` を呼ぶ(ボリュームの形・高さ・点群への処理の変化。控えの鍵が同じなら求め直さずに当て直す)。ヘルパーの状態の effect が `setServiceState` を呼ぶ。ノードの読み込みでは求め直さず、描くときに今の判定を当てる(§4.53)。
3. ドラッグ: ViewController はハンドルを押した時に `setDragging(true)`、離した時・捨てた時に `setDragging(false)` を、ぼかしのプレビューと同じ所で知らせる。ドラッグの間は値が替わらないので作り直さず、離して値が確定した時に 2 の effect で作り直す。
4. 強調を止める: Viewport の強調の effect は、`cloudPreview.enabled()` が真の間は強調を求めない(null を渡す)。`CloudView.setCloudPreview` も当てる前に強調を外し、当てている間の強調の要求を null として扱う(effect の順に依らないため)。OFF にすると元の色と点に戻り、強調の effect が強調を求め直す。
5. 誤り: Viewport のビューの文言は、点群表示で `cloudPreview.error()` があれば `edit.cloudPreviewFailed`(core の文言を添える)を出す。
6. bundle が替わる: `AppShell` の要約の effect が `reset` を呼ぶ(OFF・控えを捨てる)。
7. 重ね方: データセットごとの点群の表示(§4.45)・クロップ(§4.34)・フロアの高さの範囲(§4.23)は今までどおり当て、プレビューはそれと別に印と色で当てる。判定は描いている全部の点に対して書き出しと同じ規則で行い、表示の範囲では変えない(色はヘルパーが全部の点から求めるので、表示の範囲に依らない)。消したデータセットのノードは描かないので当てず、出し直した選び直しで当てる。
8. 変えないもの: パノラマのプレビュー(PreviewService)・重ね表示・プロジェクトファイル・未保存の印・書き出し。プレビューの切り替えは履歴に入らない(処理の切り替えは属性の変更として入る)。
