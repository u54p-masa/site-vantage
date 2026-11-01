<!-- detailed-design.md の分割パーツ(点群表示と 2D 地図の背景色。1. ファイル構成 1.30. / 2. データ 2.29. / 4. プログラム 4.69. / 5. 処理フロー 5.52.)。04-05-app.md が上限に近いため分ける。 -->

### 1.30. 背景色で変えるファイル

機能設計 §2.13.4 を受け持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| renderer | `services/view-background.ts` | 既定の色・見本・色の数値への換算・覚える文字列の読み書き(純関数) |
| renderer | `services/view-background.service.ts` | `ViewBackgroundService`(2 つの signal と localStorage の読み書き) |
| renderer | `app/background-color-button.ts` | `BackgroundColorButton`(見本のボタンと `ColorSwatchPicker` の開閉) |
| renderer | `app/viewport.ts` | 点群の欄のボタンと、変化で `refreshCloudBackground` を呼ぶ effect |
| renderer | `app/map-panel.ts` | 地図の隅のボタンと、変化で描き直す effect |
| renderer | `view/view-controller.ts` | クリアの色の当て方(`refreshCloudBackground`・`setMode`・`#setCurrent`・`setSummary`) |
| renderer | `map/map-renderer.ts` | `MapDrawState.background` で全面を塗る |
| renderer | `app.config.ts`・`i18n/ja.json` | `ViewBackgroundService` の提供と文言 `background.*` |

`view/cloud-depth.ts` は変えない。

### 2.29. 背景色の値

| 名前 | 値 | 意味 |
|---|---|---|
| `CLOUD_BACKGROUND_DEFAULT` | `#202124` | 点群表示の既定 |
| `MAP_BACKGROUND_DEFAULT` | `#16171a` | 2D 地図の既定 |
| `PANO_CLEAR_COLOR` | `0x202124` | パノラマ表示へ戻すクリアの色(選択の対象外) |
| `BACKGROUND_STORAGE_KEY` | `bundle-editor:view-background` | localStorage のキー |

- 覚える形: `{"version":1,"cloud":"#rrggbb","map":"#rrggbb"}`。既定と同じ項は書かず、両方とも既定ならキーを消す。
- 読み方(`parseStoredBackgrounds`): 無い・JSON でない・オブジェクトでない・`version` が 1 でないときは両方既定。`cloud`・`map` のうち `normalizeColor`(`#` と 16 進 6 桁。小文字にする)を通らない項はその項だけ既定。
- `ViewBackgroundService`: `cloud`・`map` は読み取り専用の signal。読むのは作るときの 1 回だけで、以後はメモリの値を正にする。`setCloud(color)`・`setMap(color)` は null で既定に戻し、正規化できない値と今と同じ値は無視する。値が変わったときだけ書く。`getItem` が投げたら既定で始め、`setItem`・`removeItem` が投げたら無視する。

### 4.69. 背景の描き方

点群表示:

- 背景はクリアの色で出す。`setMode` が点群表示へ入るときに `scene.background` を null にして(今までどおり)、`#applyCloudBackground` が `renderer.setClearColor(colorNumber(background.cloud()))` を呼ぶ。
- `CloudDepthPass`(§5.38)はクリアの色に触らない。エッジの強調の OFF も ON も最初の段が `autoClear` 真で描画先をクリアの色に塗り、写す段がその色を画面へ出す。後の段は `autoClear` 偽で塗り直さない。色の管理を切っていて(§4.23)描画先と画面でクリアの色の換算が同じなので、両方の経路で同じ色になる。
- エッジの強調が点の有無を見るのは深度だけ(`zc < 1.0`・`zn >= 1.0`)で、色は陰を掛ける掛け算にしか入らない。近くに点の無い背景の画素は陰が 1 で背景の色のまま。点に接する背景の画素は `EDL_NO_POINT` の分だけ暗くなる(点の輪郭)。これは今までと同じで、背景の色によらない。
- パノラマ表示は対象外: `#setCurrent`(地点へ入るとき。点群表示から戻るときも通る)と `setSummary`(閉じる・開き直す。モードがパノラマ表示へ戻る)でクリアの色を `PANO_CLEAR_COLOR` へ戻す。一度も点群表示へ入っていない間は `scene.background` の `0x2b2d31` が優先される(今までどおり)。正距円筒の表示は自分の `PLANE_BACKGROUND` を使い、描いた後にクリアの色を戻す。

2D 地図:

- `MapDrawState.background` を `MapRenderer` が `source-over` の全面の塗りに使い、その後に素材を描く。タイルは `source-over`、占有図は `lighten` のまま(§4.62)。
- `MapPanel` は `background: this.background.map()` を描く値へ渡す。

ボタン:

- `BackgroundColorButton` の入力は `testId`・`color`・`defaultColor`、出力は `changed`(色か null)。枠は `ColorSwatchPicker`(§4.41)で `direction="up"`(上に収まらなければ部品が下に開く)。`[testId]` はボタンと同じ値を渡すので、枠の `data-testid` は `cloud-background-picker`・`cloud-background-swatch-0`・`cloud-background-other`・`cloud-background-reset` のようになる(地図は `map-background-…`)。部品が消えるときは開いた枠を閉じる(点群表示を出ると欄ごと消える)。
- 見本(`backgroundSwatches(defaultColor, t)`)は `[既定, #000000, #404040, #808080, #ffffff]`。文言は `background.label`・`background.default`・`background.black`・`background.darkGray`・`background.gray`・`background.white`・`background.other`・`background.reset`。

### 5.52. 背景色を選ぶ流れ

1. 枠で選ぶと `BackgroundColorButton.choose` が `changed` を出して枠を閉じる。受けた `Viewport`・`MapPanel` が `ViewBackgroundService.setCloud`・`setMap` を呼び、値が変われば signal を替えて localStorage へ書く。
2. 点群: `Viewport` の effect が `ViewController.refreshCloudBackground` を呼ぶ。点群表示でなければ何もしない。点群表示ならクリアの色を替えて `requestRender` を呼ぶ。描く時機は `FrameScheduler` が決める(§4.23)ので、この要求が無いと止まったまま変わらない。ノードは選び直さない。
3. 地図: `MapPanel` の effect が `#redraw` を呼ぶ。`MapRenderer.request` が次のアニメーションフレームで描く値を読み、全面を塗り直す。
