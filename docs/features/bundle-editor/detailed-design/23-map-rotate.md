<!-- detailed-design.md の分割パーツ(2D 地図の回転。1. ファイル構成 1.26. / 2. データ 2.25. / 4. プログラム 4.64. / 5. 処理フロー 5.48.)。04-05-app.md が上限に近いため分けた。目次: ../detailed-design.md -->

### 1.26. 地図の回転で変えるファイル

機能設計 §2.13.3 を受け持つ。設計の芯は「角度の持ち主は `MapModel` だけで、画面とサイト座標の変換 3 つ(`toScreen`・`toSite`・`viewTransform`)を回すと、それを使う描画・当たり・タイル選びは変えずに付いて回る」こと。

| 層 | ファイル | 役割 |
|---|---|---|
| renderer | `map/map-model.ts` | 角度の値・変換・`pan`・`fit`・`rotationDelta` |
| renderer | `map/map-renderer.ts` | 扇の向きに角度を足す |
| renderer | `app/map-panel.ts` | 右ドラッグ・3 つのボタン・`contextmenu` の抑止 |
| renderer | `i18n/ja.json` | `map.rotateLeft`・`map.rotateRight`・`map.rotateReset` |

`map/site-map-plan.ts`・`map/site-map-layer.ts`・`map/map-volumes.ts` は変えない。`visibleTargets` は `screenCorners` の 4 隅を受けて −orientation だけ回した外接の矩形で交わりを見るので、4 隅が回れば読み落としが無い(§4.24)。

### 2.25. 地図の角度の持ち方

| 名前 | 型 | 値 |
|---|---|---|
| `MapModel.rotationDeg` | number(読み取りだけ) | 0 以上 360 未満。画面の上から見て時計回りが正 |
| `MAP_ROTATE_STEP_DEG` | 定数 | 15(ボタン 1 回の角度) |
| `ROTATE_DEAD_RADIUS_PX` | 定数 | 8(中心からこの距離以内では右ドラッグの角度を読まない) |
| `CLICK_SLOP_PX` | 定数(`map-panel.ts`) | 4(クリックとドラッグの境。移動の合計がこれ以下ならクリック) |

角度はプロジェクトの値にも `EditStore` にも置かない。`MapPanel` が `EditStore` から読むのは `value`・`selection`・`drag` だけで、書く口を呼ばない。

### 4.64. MapModel の回転と MapPanel の操作

角度 θ、`scale` を s、中心を (cx, cy)、dx = x − cx、dy = y − cy とする。`#cos`・`#sin` は角度を変えたときに計算して持つ。

| 口 | 式・振る舞い |
|---|---|
| `toScreen(x, y)` | (w / 2 + s(dx cos θ + dy sin θ), h / 2 + s(dx sin θ − dy cos θ)) |
| `toSite(sx, sy)` | rx = (sx − w / 2) / s、ry = −(sy − h / 2) / s として (cx + rx cos θ − ry sin θ, cy + rx sin θ + ry cos θ) |
| `viewTransform()` | a = s cos θ、b = s sin θ、c = s sin θ、d = −s cos θ、e = w / 2 − a cx − c cy、f = h / 2 − b cx − d cy(`toScreen` と同じ写像) |
| `pan(dx, dy)` | 画面の移動量を `toSite` と同じ回し方でサイトの量にし、中心から引く。地図はカーソルに付いて動く |
| `zoomAt`・`ensureVisible`・`screenCorners`・`screenMarkers` | 式は変えない(`toSite`・`toScreen` を通して回る) |
| `setRotation(deg)` | ((deg mod 360) + 360) mod 360 を持つ |
| `rotateBy(deg)` | `setRotation(rotationDeg + deg)` |
| `setSummary` | 角度を 0 に戻す。`session.summary` が替わるのは bundle を開く・閉じるときだけなので、これで開き直しを受ける |
| `fit()` | 範囲の点(地点・サイト地図の範囲の角・画像の 4 隅)を原点の周りに −θ 回した座標の外接の矩形から `scale` を決め、その矩形の中点を +θ 回して中心にする。余白は `FIT_MARGIN` のまま。θ = 0 では今までと同じ値になる |
| `floorBounds()` | サイト座標の外接の矩形のまま変えない |

- `rotationDelta(cx, cy, fromX, fromY, toX, toY)`(純粋): 中心から見た 2 つのベクトルの符号付きの角(度。(−180, 180]。画面の y が下向きなので時計回りが正)を `atan2(外積, 内積)` で返す。どちらかのベクトルの長さが `ROTATE_DEAD_RADIUS_PX` 以下なら 0。
- `MapRenderer` の扇: 画面の中心の角を (`rotationDeg` − `fan.heading`) 度にする。開き・半径は変えない。円・輪・番号は `toScreen` の位置に画面の形で描くので変えない。ボリュームの帯の太さの `pxPerM` は `hypot(view.a, view.b)` で、角度によらず s になる。
- `MapPanel` のボタン: `data-testid` は `map-rotate-left`・`map-rotate-right`・`map-rotate-reset`。`.body` の右上に絶対位置で置き、`session.summary()` が null の間は出さない。押すと `rotateLeft`・`rotateRight`・`resetRotation` が `rotateBy(∓MAP_ROTATE_STEP_DEG)` か `setRotation(0)` のあと `#redraw` する。`fit` は呼ばない。
- `MapPanel` の `contextmenu`: canvas で `preventDefault` する(`CloudNavigator` と同じ。右ドラッグで既定のメニューを出さない)。

### 5.48. 右ドラッグの流れ

1. `pointerdown`: 押したボタン `button`、位置 (x, y)、移動の合計 `moved` = 0、角度の起点(押した位置)を持ち、ポインタを捕まえる。
2. `pointermove`: `moved` に前の位置からの距離を足す。`button` が 2 でなければ今までどおり `pan` する。
3. `button` が 2 で `moved` が `CLICK_SLOP_PX` 以下なら何もしない(起点は押した位置のまま)。
4. `button` が 2 で `moved` が超えたら、canvas の中央を中心に起点から今の位置までの `rotationDelta` を `rotateBy` し、起点を今の位置へ移して `#redraw` する。中心の近くの 0 の回でも起点は移すので、中心を通っても角度が飛ばない。
5. `pointerup`: `moved` が `CLICK_SLOP_PX` を超えていれば何もしない。以下ならボタンによらず `hitMarker` で当たった地点へ `moveTo` する(今までの右クリックの動きを保つ)。
