<!-- detailed-design.md の分割パーツ(左右の列の大きさとパノラマの全周。1. ファイル構成 1.31. / 2. データ 2.30. / 4. プログラム 4.70. / 5. 処理フロー 5.53.)。04-05-app.md が上限に近いため分ける。 -->

### 1.31. 列の大きさと全周で変えるファイル

機能設計 §2.6.1 を受け持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| renderer | `app/split-ratio.ts` | 比率・幅の読み書きと挟み方の純関数、`trackSplitDrag` |
| renderer | `app/app-shell.ts` | 列の幅の signal、左右の境目、全周の枠の境目、今の地点を `PreviewService.setSelected` へ渡す effect |
| renderer | `app/mask-panel.ts` | 一覧と属性の境目 |
| renderer | `app/status-panel.ts` | 行の整理と、欄ごと隠す `empty` |
| renderer | `app/pano-thumb.ts` | `PanoThumb`(段の読み込みと `PreviewThumbSink` の実装) |
| renderer | `view/equirect-thumb.ts` | `EquirectThumb`(別の描画面への描画)と純関数 |
| renderer | `services/preview.service.ts` | 全周の地点と差し替え口 |
| renderer | `app/view-bar.ts`・`app/viewport.ts`・`app/top-bar.ts` | ビューの上端の行。`ViewBar` を常に置き、3 列の格子(左・中央・右。左右は `minmax(min-content, 1fr)`)の左に表示の切り替え・`Viewport` から射影したパノラマの見出し・クロップと投影、中央にフロアセレクタ、右に向きを置く。その下に札と読み値を射影して流す。切り替えとセレクタは `TopBar` から移した |

### 2.30. 覚える値

localStorage のキーは `bundle-editor.leftWidth`・`rightWidth`(px)、`thumbRatio`・`maskListRatio`(比率)。読めない値は既定にする。

### 4.70. 全周とプレビューの口

- `EquirectThumb`: `planeGeometries`・`createPlaneMaterial` をビューと同じ式で使い、WebGL の文脈が別なのでテクスチャは共有しない。区画ごとに元の段(`#base`)と差し替え(`#preview`)を持ち、差し替えを外すと読み直さずに元へ戻す。
- `thumbLevel(widthPx, bottomTile, levelCount)`: `bottomTile × 2^level × 8 ≥ widthPx` の最も浅い段。上限は最上段の 1 つ手前。
- `previewRegion(format, index, levelCount)`: 通し番号 → 区画(`index − (levelCount − 1) × 区画数`)。範囲外は −1。
- `PreviewService`: 求める地点は `#pano ?? #selected`。`#pano` があるときだけ `deps.sink` へ当て、`PreviewThumbSink` には常に渡す。1 回の結果をビュー用と全周用に別々に復号する(`ImageBitmap` は `close` で別々に手放すため)。全周は復号のときに段のタイルの大きさへ縮める。
- `fitColumns`・`dragColumnWidth`: 機能設計 §2.6.1 の順で列の幅を挟む純関数。
- 全周の読み込みは優先度 `map` で行う(ビューの読み込みを妨げないため)。

### 5.53. 全周の流れ

1. 今の地点が変わる: 読み込みを中断し、型を要約から決めて空にする。
2. 最下段から `thumbLevel` の段まで 1 段ずつ読んで貼る。`ResizeObserver` で幅が広がったら続きを読む。
3. 地点の移動中は `setSelected(null)` で求めるのをやめる。全周の差し替えはこの時点では外さない(枠はまだ前の地点を出している)。着いた地点が差し替えの地点と違うときに外し、同じ地点なら求め直す結果が届くまで前の結果を出し続ける。作り直しには数十秒かかることがあるため(FT-218)。外すのは OFF・bundle を閉じる時と、この別の地点に替わった時だけ。
4. パノラマ表示から点群表示へ移る: `setPano(null)` がビューの差し替えを戻し、`#selected` について求め直す。全周は届くまで前の結果のまま。
