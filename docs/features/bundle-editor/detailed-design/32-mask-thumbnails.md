<!-- detailed-design.md の分割パーツ(マスクのサムネイル・Panoマスクの名前・全周の見えている範囲。1. ファイル構成 1.35. / 2. データ 2.33. / 4. プログラム 4.74. / 5. 処理フロー 5.57.)。04-05-app.md が上限に近いため分ける。 -->

### 1.35. マスクのサムネイルなどで変えるファイル

機能設計 §2.33・§2.6.1(全周の枠の見えている範囲)と REQ-46 を受け持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| core | `project/schema.ts`・`mask/normalize.ts`・`mask/report.ts`・`mask/types.ts` | `Mask2d.name`(省略可)とレポートの名前 |
| shared | `protocol.ts` | op `thumbsRead`・`thumbsSave` と `ThumbEntry` |
| reader | `thumbs-cache.ts`(新規) | `.thumbs.bin` の符号化と復号・名前・読み書き |
| reader | `reader-service.ts` | op の受け口 |
| renderer | `edit/mask-thumb.ts`(新規) | 形の鍵・切り出しの範囲と画素の対応(純関数) |
| renderer | `edit/mask-ops.ts`・`services/edit-store.service.ts`・`edit/mask-list.ts`・`app/mask-attributes.ts` | Panoマスクの名前 |
| renderer | `services/mask-thumb.service.ts`(新規) | 作る順番・鍵の照合・読み込みと保存 |
| renderer | `view/cloud-view.ts`・`view/view-controller.ts` | 点群マスクの画像を 1 回描く |
| renderer | `app/mask-list-panel.ts` | 枠の表示とサービスを動かす |
| renderer | `view/equirect-thumb.ts`・`app/pano-thumb.ts`・`services/navigation.service.ts` | 全周の枠の見えている範囲 |

### 2.33. サムネイルのデータ

- `ThumbEntry`: `{ id, key, bytes }`。`bytes` は JPEG。`key` は形の鍵。
- 形の鍵: 点群マスクは `volumeShapeKey(volume, undefined)`(形・高さ・面。遮蔽の設定は既定で固定する)、Panoマスクは対象(データセットと番号)と形を並べた JSON。名前と処理は含めない。
- `.thumbs.bin`: 先頭の 8 バイトの印 `BETHUMB\n`、uint32 LE のヘッダの長さ、JSON のヘッダ、JPEG を順に。`.overlap.bin`(§2.32)と同じ作り。
  - ヘッダ: `{ version: 1, source: { fileName, size, serial }, entries: [{ id, key, bytes, crc32 }] }`。`bytes` は JPEG のバイト数。
- 画像は 96 × 96 px(枠の 2 倍)で、JPEG の品質は 0.8。

### 4.74. プログラム

#### 4.74.1. 切り出しの範囲(`edit/mask-thumb.ts`)

- `mask2dBounds(mask)`: 矩形は `lonMin > lonMax` のとき `lonMax + 360` にする。多角形は隣の点との差を短い弧へほどく(`mask2dCenter` と同じ)。`lonMin < lonMax` の外接の範囲を返す。
- `thumbCropRange(bounds)`: 長い方の辺 × (1 + 2 × 0.15)、最小 10° を正方形の辺とし、中心のまわりに取る。緯度の幅は 180° まで、経度の幅は 360° までに切る。緯度は中心をずらして −90°〜90° に収める。極に近く緯度の幅が切られた所だけ画素の縦横の度が揃わない。
- `cropPixelLatLon(range, size, x, y)`: 画素の中点の方向。経度は `lonMax` から左 → 右へ減らす(正距円筒の x = (180 − 経度) ÷ 360 × 幅に合わせる)。
- `tileSampleAt(format, lat, lon, tileWidth)`: 方向 → 区画と区画の中の画素。正距円筒は段の画像 8W × 4W の `equirectPosition`、キューブは面の一辺 2W の `cubePosition` で、区画は `regionCell` の逆(面 × 8 + 行 × 2 + 列)。
- `cropRegions(format, range, size)`: 切り出しに要る区画(昇順)。`composeCrop(format, range, size, tileWidth, read)`: 1 画素を 2 × 2 の方向の平均で作った RGBA。段は `THUMB_TILE_LEVEL` = 1(最上段は読まない)。

#### 4.74.2. サービス(`services/mask-thumb.service.ts`)

- `sync()`: 今の値の各マスクの鍵を求め、持っている画像の鍵と合わないものを待ち行列へ入れ、値に無いマスクの画像を捨てる。`thumbs` は鍵が合う画像だけを返す signal。`edit.value` はドラッグの確定で初めて変わるので、ドラッグの間は作らない。
- 待ち行列は最後の `sync` から 400 ms 後に動き出し、1 件ごとに 100 ms 空ける。点群マスクは点群表示でないときは飛ばして残し、描けない間(`null`)は 1 秒後に見直す。Panoマスクの読み取りの失敗はその鍵について諦める。
- `load(path)`: `thumbsRead` の結果から `usableThumbs` で今の鍵に合うものだけ入れる。読み終えるまで待ち行列を動かさない。
- 保存は `ProjectStore.onSaved` で `thumbsSave` を送り、失敗を外へ投げない。今の鍵に合う画像だけを送る。

#### 4.74.3. 点群マスクの描画

- `ViewController.renderVolumeThumb(volume, size)`: 点群表示でない・`CloudView.settled` でない・点群のプレビューの間は `null`。カメラは `volumeCamera(volume, volumeFacing(volume) ?? thumbDirection(cam.yaw), cam.fov, 1)` の別の `PerspectiveCamera`。一覧から移るときの今の向きをそのまま使うと、見上げている間の画像が裏側からになるので、水平は今の方位から 45° 見下ろす向きに固定する。近い面は `thumbNear`(外接球の手前、半径の 1.2 倍)で、手前の天井や壁を描かない。
- `CloudView.withPlainNodes(draw)`: 読み込んで描ける印の付いたノードを(消しているデータセットを除いて)見える状態にし、強調の色を元に戻して `draw` を呼び、終わったら戻す。
- `syncView` を画像の大きさで呼んで描き、描いた後にビューの値で呼び直す。画素は上下を返して RGBA で返す。描画先と画面の中身は描き直さない。

#### 4.74.4. Panoマスクの名前

`nextMask2dName(masks, label)` は、名前の無いマスクを並びの番号で数えて `nextVolumeName` に渡す。`mask2dDisplayName(mask, index, t)` が一覧と属性の表示名を返す。`EditStore.setMask2dName` は空(空白だけを含む)を拒み、変わらなければ偽を返す。名前は `normalizeMask2d` を通してレポートへ届く。

#### 4.74.5. 全周の見えている範囲

- `thumbViewFrame(input, width, height)`(`view/equirect-thumb.ts`): `normalViewFrame` と `continuousPolylineToPlane` の結果を `COPY_SHIFTS` の写しごとに枠の px へ写し(x = (X + 180) ÷ 360 × 幅、y = (90 − Y) ÷ 180 × 高さ)、枠に掛からない写しを除く。新しい式を置かない。
- `thumbFrameVisible(mode, panoView, key)`: `pano` かつ `normal` かつ地点ありのときだけ真。
- `PanoThumb` は透明な 2D の canvas を重ね、`nav` の `yaw`・`pitch`・`fovY`・`aspect`・`current`・`mode`・`panoView` と枠の大きさを読む effect で線だけを描き直す。`pitch` は `#lookAt` で出す signal を足す。`aspect` はビューの大きさの変化でも直るよう、描く前の関数で写す。

### 5.57. 処理フロー

1. プロジェクトの値・対象の地点・表示の変化で `MaskListPanel` の effect が `sync` を呼ぶ。
2. 待ち行列の先頭が Panoマスクなら、`cropRegions` の区画を `panoLevel` で読み(優先度 `map`)、`composeCrop` し、JPEG にする。点群マスクなら `renderVolumeThumb` の RGBA を JPEG にする。
3. 作り終えたときに今の鍵と同じなら `thumbs` へ入れる。違えば捨てて次の `sync` に任せる。
4. 保存の成功の後に `thumbsSave`、開いた後に `thumbsRead`。読み取りプロセスが `.thumbs.bin` を一時ファイルへ書いて名前を替える。
