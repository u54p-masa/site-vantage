<!-- detailed-design.md の分割パーツ(パノラマ表示での点群マスクの遮蔽。1. ファイル構成 1.33. / 4. プログラム 4.72. / 5. 処理フロー 5.55.)。04-05-app.md が上限に近いため分ける。 -->

### 1.33. パノラマ表示での点群マスクの遮蔽で変えるファイル

機能設計 §2.31 を受け持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| shared | `protocol.ts` | op `panoDepth`・`PanoDepthImage` |
| reader | `occlusion.ts` | `DepthLookup.image`(タイルを 1 枚の画像へまとめる) |
| reader | `reader-service.ts` | `panoDepth` の応答(読めなければ null) |
| renderer | `view/pano-depth.ts`(新規) | 判定の純関数・同じ式の GLSL(`PANO_HIDE_GLSL`)・uniform・テクスチャ・頂点のシェーダへの差し込み |
| renderer | `view/cloud-depth.ts` | `behindVolume`(`withCloudHide` の捨てる行が見る振り分け)。`FACE_VERTEX_SHADER` の位置の varying |
| renderer | `view/edit-layer.ts` | `setPanoDepth`・`setPanoTolerance`・`refreshDashes` |
| renderer | `view/view-controller.ts` | 求める・捨てる・τ を渡す |

### 4.72. 地点の深度と判定

- `PanoDepthImage`: `{ format, width, height, values: Float32Array }`。`values` は m(0 は深度なし)で、行は上から。
- `DepthLookup.image()`: 全区画(`REGION_COUNT[format]` 枚)の深度タイルを復号し、タイルの幅・高さの最大に合わせて 1 枚へ並べる。大きさの違うタイルは最近傍で広げる。
  - 正距円筒: 区画の格子は 8 × 4。全体は `tileW` × 8・`tileH` × 4。
  - キューブ: タイルの大きさは `tileH = tileW / 2` にそろえ(幅の最大と高さの最大の 2 倍の大きいほうを `tileW` とする)、面の一辺は N = 2 × `tileW`。全体は 6N × N で、面 f の区画は x の起点が f × N。区画の位置は `regionCell`。
- `panoDepth` は `#markers` と同じ `DepthLookup` の控えを使う。nvr が開けない・深度が復号できないときは null を返し、失敗にしない(知らない地点は `INTERNAL`)。
- 純関数(`view/pano-depth.ts`。式の正。GLSL は同じ式を写す):
  - `panoDepthTexel(format, d, width, height)`: 局所の方向 d の画素 [x, y]。正距円筒は `equirectPosition`、キューブは `cubePosition`(N = height)に面の起点を足す。切り捨てて範囲に丸める。
  - `panoDepthAt(image, d)`: その画素の値(m)。
  - `isBehindPano(s, t, tolerance)`: s > 0 かつ s < t − tolerance。
  - `pointBehindPano(image, position, quaternion, p, tolerance)`: v = p − position、t = |v|。t が 0 なら偽。`rotateByQuatInverse` で局所へ移して引く。
- GLSL(`PANO_HIDE_GLSL`): 画素は `texelFetch` で読む(フィルタを通らない)。テクスチャは `RedFormat`・`FloatType`・`NearestFilter`・mipmap なし。キューブの面の選び方の順と等号は `cubePosition` と同じ。
- `vHidePos`(サイト座標の描く位置): 面は `modelMatrix * position`。太い線は `withLineHidePos` が `LineMaterial` の頂点の原文へ差し込む。カメラの近い面で切り詰めたあとの `start`・`end` を `inverse(viewMatrix)` でサイト座標へ戻す(切り詰める前の端の点を使うと、カメラの後ろへ回る辺で位置がずれるため)。差し込む目印が 1 つでなければ投げる。
- `behindVolume()`: `uHideOn` が真なら `behindCloud()`、それ以外は `behindPano()`。`CLOUD_HIDE_GLSL` は変えない。`uPanoOn` が偽なら `behindPano()` は偽。
- `EditLayer`: `setPanoDepth({ image, position, quaternion } | null)` はテクスチャを作って前のものを捨て、`uPano*` を書く。`setPanoTolerance(m)` は `uPanoTolerance` を書く。uniform は辺と面の材質で同じ参照を共有する。`refreshDashes()` は点線の長さを 1 px の長さで換算し直す。パノラマ表示では `setCloudDepth` が呼ばれないので、`beforeEachRender` から呼ぶ。
- τ は `refreshEdit` で `resolveExportSettings(value.export).occlusion.toleranceM`(開いていなければ既定値)を渡す。

### 5.55. 深度を受ける流れ

1. `#afterEnter` で `#loadPanoDepth` が `panoDepth` を優先度 `markers` で求める(信号は今の地点のもの)。
2. 応答が来たら、取り消し・地点・表示が変わっていなければ `{ image, position, quaternion }` を控え、`EditLayer.setPanoDepth` へ渡して描き直す。null や失敗は控えを null のままにする。
3. `#clearMarkers`(地点の切り替え・閉じる)と点群表示へ移る処理で控えを null にする。編集の層は後から作られることがあるので、作ったときに控えを渡す。
