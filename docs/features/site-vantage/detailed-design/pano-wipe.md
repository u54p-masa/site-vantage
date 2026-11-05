<!-- detailed-design.md のパーツ(§31 パノラマの切り替わりの演出)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 31. パノラマの切り替わりの演出

機能設計 §31 を実装の単位へ落とす。要件は §3.31(REQ-520〜REQ-524)。

### 31.1. ファイル構成

- `src/renderer/view/pano-wipe.ts`(新規): 所要・ぼかしの幅の定数と、イージング・割合・円の純関数。
- `src/renderer/view/pano-sphere.ts`: 前の写真と向き、円の uniform、`beginWipe`・`setWipe`・`endWipe`・`wiping` を足す。
- `src/renderer/view/pano-view-controller.ts`: `enter` で演出を始め、`engine.onBeforeRender` で毎フレーム円を進める。`wipeMs`・`wipe` を足す。
- `src/shared/test-probe.ts`・`src/renderer/app/viewport.ts`: 口 V の `wipe`・`wipeMs` と `setPanoWipeMs`。

### 31.2. 定数

| 名前 | 値 | 場所 |
|---|---|---|
| `PANO_WIPE_MS` | 1,000(ms) | pano-wipe.ts |
| `PANO_WIPE_FEATHER_PX` | 24(CSS px) | pano-wipe.ts |

### 31.3. renderer

#### 31.3.1. `pano-wipe.ts`(純関数)

- `easeInOutCubic(t)`: t ≤ 0・NaN は 0、t ≥ 1 は 1、t < 0.5 は 4t³、他は 1 − (−2t + 2)³ / 2。
- `wipeProgress(elapsedMs, durationMs)`: 所要が 0 以下・NaN なら 1、経過が 0 以下・NaN なら 0、他は min(1, 経過 / 所要)。
- `wipeCircle(progress, width, height, pixelRatio, featherPx = 24)`: 画素比(0 以下は 1)を掛けた描画の画素で、中心 (w / 2, h / 2)、ぼかし featherPx × 画素比、半径 easeInOutCubic(progress) × (hypot(w, h) / 2 + ぼかし)。幅・高さ・ぼかしの負は 0。

#### 31.3.2. `PanoSphere` に足すもの

- uniform: `uPrevTex`(前の写真)・`uPrevQuatInv`(前の撮影の向きの逆)・`uWiping`(0 / 1)・`uWipe`(中心 x・中心 y・半径・ぼかし。描画の画素)。
- 断片: 正距円筒の uv を向きの逆ごとに求める関数にまとめ、今の写真の色を取る。`uWiping` が 1 なら `outside = smoothstep(半径 − ぼかし, 半径, distance(gl_FragCoord.xy, 中心))` で前の写真の色へ `mix` する。
- `beginWipe()`: 途中なら先に `endWipe()`。今の写真が無ければ偽。今の写真と向きを前の側へ移し(今の写真の欄は空にして、次の `setImage` が前の写真を dispose しない)、`uWiping = 1`・円を 0 にして真。
- `setWipe(cx, cy, radius, feather)`・`get wiping`・`endWipe()`(`uWiping = 0`、前の写真を dispose)。`dispose()` は前の写真も捨てる。

#### 31.3.3. `PanoViewController` に足すもの

- `PanoViewDeps.engine` に `onBeforeRender` を足す。公開の `wipeMs = PANO_WIPE_MS`(試験の口が替える)と `get wipe(): number | null`(途中の割合)。
- `enter`: 今のパノラマがあり `wipeMs > 0` なら `sphere.beginWipe()`(途中の演出は球の側で終わる)。始めないときは途中の演出を終わらせる。写真と向きを当てた後、始めたなら `#startWipe()`。
- `#startWipe()`: `{ start: performance.now() }` を今の演出として持ち、円を割合 0 で当て、`engine.onBeforeRender((now) => …)` を足す。関数は、今の演出が自分でなければ偽(後の演出に替わった)、`wipeProgress(now − start, wipeMs)` が 1 なら `#endWipe()` して偽、他は割合を持って `wipeCircle(t, width, height, pixelRatio)` を球へ当てて真(次のフレームも描く)。
- `exit`: `#endWipe()` してから球を隠す。
- 細かい写真の `setImage` は今までどおり今の写真だけを差し替える。

### 31.4. 単体試験の方針

- `pano-wipe.ts` の式は値を直接渡して分岐 100%(`test/renderer/view/pano-wipe.test.ts`、UT-4100〜)。
- `PanoSphere`・`PanoViewController` の WebGL と時刻の配線はカバレッジに数えず、E2E で見る。

### 31.5. E2E の見本

- `e2e/pano-wipe.spec.ts`(1 本。地図棟 `e2e/fake-ivion/pano-map-site.ts` を使う): 点群の表示から入ると `wipe` が null のまま、隣の印で演出が始まって約 1 秒で終わる、所要 8 秒にして割合 0.45 を過ぎた画を撮ると前後で色の違う画素のうち円の内側は後・外側は前の色、途中の押下で演出が始まり直す、所要 0 で演出しない、を見る。
