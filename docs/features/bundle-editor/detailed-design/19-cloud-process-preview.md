<!-- detailed-design.md の分割パーツ(点群の処理の切り替えとプレビュー。1. ファイル構成 1.22. / 4. プログラム 4.50.〜4.51.。アプリの 4.52.〜4.54.・5.43. は手順 5 で消した)。目次: ../detailed-design.md -->

### 1.22. 点群のプレビューで足す・変えるファイル

点群の処理のプレビューの core と CLI の側を受け持つ。点の判定と色の決め方は書き出し(機能設計 §3.13)と同じ core の関数を使い、使い手(SiteVantage。SiteVantage の詳細設計 §73.16)は判定を描いている点に当てるだけにする。

足すファイル:

| ファイル | 中身 |
|---|---|
| core `src/mask/cloud-preview.ts` | 書き出しと共有する点の判定 `judgeCloudPoint`・重なりの順位 `cloudRanks`・塗る色 `paintPacked`、点 1 つの判定 `CloudPreviewJudge`・`CLOUD_PREVIEW_CUT`・`CLOUD_PREVIEW_KEEP`・集計の要否 `needsCloudCollect`・点を見ずに決まる塗り方 `localCloudPaint`(§4.50)。幾何の入口から出す |
| core `src/pipeline/cloud-preview-collect.ts` | 全部の点が要る塗り方の集計 `collectCloudPreview`(§4.51)。公開 API から出す(呼ぶのは CLI の `mask-service` だけ) |

変えるファイル:

| ファイル | 変えること |
|---|---|
| core `src/mask/cloud-mask.ts` | 点の判定と塗る色を `cloud-preview.ts` の `judgeCloudPoint`・`cloudRanks`・`paintPacked` で行う(`cloudRanks` はここからも出す。§4.50) |
| core `src/mask/voxel.ts` | 冒頭の注記を、幾何の入口から `cloud-preview.ts` を通して値で辿る今の形に合わせる(§4.50) |
| core `src/geometry.ts`・`src/index.ts` | §4.50 の 5 つの値と型 `VolumePaint`・`VoxelGrid`・`VoxelColorTable` を幾何の入口から、`collectCloudPreview` を公開 API から出す |
| core `src/mask/service-protocol.ts` | op `cloudPreview` の行の型 `CloudPreviewArgs`・`CloudPreviewPaintLine`・`CloudPreviewValue`(§4.51) |
| cli `src/mask-service/worker.ts`・`service.ts` | op `cloudPreview` を急ぐ worker で受ける。行の形への変換 `cloudPaintLine`(§4.51) |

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

### 4.51. 塗り方の集計(core の collectCloudPreview・mask-service の cloudPreview)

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
- 受け手は応答の base64 を新しい `ArrayBuffer` の `Float64Array`・`Uint32Array` に戻す(先頭から並ぶので型の境界に揃う)。SiteVantage の受け方は SiteVantage の詳細設計 §73.16.1。
