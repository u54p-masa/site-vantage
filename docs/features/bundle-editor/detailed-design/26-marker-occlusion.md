<!-- detailed-design.md の分割パーツ(点群表示のマーカーの遮蔽と高さ。1. ファイル構成 1.29. / 2. データ 2.28. / 4. プログラム 4.68. / 5. 処理フロー 5.51.)。04-05-app.md が上限に近いため分ける。 -->

### 1.29. マーカーの遮蔽と高さで変えるファイル

機能設計 §2.11.4 を受け持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| renderer | `services/cloud-settings.service.ts` | `MARKER_OCCLUSION_MODES`・`MARKER_OCCLUSION_DEFAULT`・`markerOcclusion`・`setMarkerOcclusion` |
| renderer | `view/constants.ts` | `CLOUD_MARKER_LIFT_M` |
| renderer | `view/marker-layer.ts` | `show` の `depthTest` と `liftM` を材質・描く順・位置へ当てる |
| renderer | `view/view-controller.ts` | `#showCloudMarkers`・`refreshMarkerOcclusion`・番号の高さ |
| renderer | `app/viewport.ts`・`i18n/ja.json` | 選び口(`data-testid="cloud-marker-occlusion"`。文言 `cloud.markerOcclusion`・`cloud.markerOccluded`・`cloud.markerUnoccluded`)と、変化で `refreshMarkerOcclusion` を呼ぶ effect |

### 2.28. マーカーの遮蔽と高さの値

- `CloudSettings.markerOcclusion`: `'occluded'`(遮蔽有り)か `'unoccluded'`(遮蔽無し)の signal で、既定は `'occluded'`。`setMarkerOcclusion(mode)` は 2 つのどちらでもない値を無視する。保存せず、起動ごとに既定へ戻す。
- `CLOUD_MARKER_LIFT_M` = 0.05(m)。点群表示で `MarkerLayer` へ渡す高さの正はこの定数だけで、パノラマ表示は渡さない(0)。

### 4.68. MarkerLayer の遮蔽と高さ

`MarkerLayer.show(panoramas, depthTest, colors, liftM = 0)` の値を次のとおり当てる。

| `depthTest` | 使う表示 | 4 つの材質の `depthTest` | 塗り・縁の `renderOrder` | 強調の円盤・輪の `renderOrder` |
|---|---|---|---|---|
| 真 | 点群表示の遮蔽有り | 真 | 0 | 1 |
| 偽 | 点群表示の遮蔽無し・パノラマ表示 | 偽 | 5 | 6 |

- 4 つの材質はどちらでも `depthWrite` 偽なので、編集の層が読む点群の深度を変えない。
- 描く順: three は不透明の組を透明の組より先に、組の中を `renderOrder` の順に描く。点群の点は不透明の組で `renderOrder` は既定の 0 なので、偽のとき縁と強調(不透明)は点の後に、塗り(透明)は不透明の組の後に描かれる。クロップの箱と編集の層は群の `renderOrder` が 20 で、マーカーより後に描かれるのでハンドルを隠さない。
- 後段の描画(§5.38): エッジの強調が OFF なら、点群と同じ描画で描画先へ描き、画面へ写す。ON なら点群の根だけを描いて陰を掛けて写したあと、点群を隠したシーンを重ねる段で描く。どちらも層の前で、深度を比べないので消えない。
- 高さ: `liftM` を塗り・縁のインスタンスの行列と、強調の位置の高さ(`#placeHover`)へ足す。`footprint` の値は書き換えない。
- 当たり: `pick` は塗りの `InstancedMesh` のインスタンスの行列で光線を当てるので、`liftM` を足した高さの円盤に当たる。点群の点とは比べないので、`depthTest` で変わらない。`ViewController` の当たり(クリックと `hoverAt`)は `pick` だけを使う。

`ViewController` の持ち方:

- `#showCloudMarkers()` は `#showMarkers(#cloudMarkerPoints(), markerOcclusion() === 'occluded', CLOUD_MARKER_LIFT_M)` を呼ぶ。点群表示でマーカーを出す所(表示の切り替え・`refreshFloor`・クロップの出し入れと動かす途中と放した時・`refreshMarkerOcclusion`)はすべてこれを通す。パノラマ表示の `#showPanoMarkers` は `#showMarkers(shown, false)` のまま。
- `#showMarkers` は渡した高さを `#markerLiftM` に控え、`#refreshLabels` は番号の位置の高さへ同じ値を足す(番号をマーカーの円盤に合わせるため)。

### 5.51. 遮蔽の切り替えの流れ

1. 選び口の変化で `Viewport.setMarkerOcclusion` が `CloudSettings.setMarkerOcclusion` を呼ぶ。
2. `Viewport` の effect が `ViewController.refreshMarkerOcclusion` を呼ぶ。
3. 点群表示でなければ何もしない。点群表示なら `#showCloudMarkers` で出し直し(ノードは選び直さない)、`#rehover` でカーソルの下の強調を取り直し、`requestRender` で描き直しを求める。描く時機は `FrameScheduler` が決める(§4.23)ので、この要求が無いと止まったまま変わらない。
