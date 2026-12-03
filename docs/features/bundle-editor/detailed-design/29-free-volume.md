<!-- detailed-design.md の分割パーツ(自由の点群マスク。1. ファイル構成 1.32. / 2. データ 2.31. / 4. プログラム 4.71.。アプリの置き方(4.71. のアプリの所と 5.54.)は手順 5 で消した)。目次: ../detailed-design.md -->

### 1.32. 自由の点群マスクで変えるファイル

機能設計 §3.7・§3.10 の自由の向きの core と CLI の側を受け持つ。置き方の画面は SiteVantage が持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| core | `project/schema.ts` | `VolumeOrientation` の `free`、`VolumeFreePlane`、面の検査 |
| core | `mask/frame.ts` | `VerticalFrame`・`FreeFrame`、`frameOf`・`toLocal`・`fromLocal`・`dirToLocal` |
| core | `mask/geometry.ts` | `pointInPrism`・`rayEntry` の局所座標への直し方 |
| cli | `commands/export.ts` | 向きの表示 |

### 2.31. 自由の面のデータ

`Volume.orientation` は `horizontal`・`vertical`・`free`。`free` の `plane` は `VolumeFreePlane`。

| 項目 | 型 | 内容 |
|---|---|---|
| `origin` | `[x, y, z]` | 面の上の点(サイト座標。m) |
| `u` | `[x, y, z]` | 局所座標の u 軸(サイト座標の単位ベクトル) |
| `w` | `[x, y, z]` | 法線(サイト座標の単位ベクトル。`u` と直交) |

- v 軸は持たず、`frameOf` が w × u で求める。形・`zBottom`・`zTop` の意味は垂直と同じ。
- 検査: `plane` の形は値で選ぶ。`headingDeg` を持つか `u`・`w` のどちらも持たなければ垂直の形、それ以外は自由の形で見る。自由の形は `origin`・`u`・`w` が 3 要素で、`u`・`w` の長さと 1 の差、内積の絶対値がともに 1e-6 以下(`kind` は `unit`・`orthogonal`)。
- 向きとの組: `vertical` は `headingDeg` のある面、`free` は `u` のある面が要る(無ければ `plane` に `required`)。`horizontal` は従来どおり受け付けて使わない。
- プロジェクトファイルの版は 3 のまま。

### 4.71. 写像

- `VolumeFrame = VerticalFrame | FreeFrame`。`VerticalFrame` は従来の `{ origin, cos, sin }` のまま(`u` を持たない)で、水平・垂直の式と数値を変えない。`FreeFrame` は `{ origin: Vec3, u, v, w }`。見分けは `frame.u !== undefined`。
- `toLocal`: `FreeFrame` は d = p − origin として (d·u, d·v, d·w)。`fromLocal` は origin + a·u + b·v + c·w。`dirToLocal` は内積だけ。`pointInPrism`・`rayEntry` は同じ式を配列を作らずに書く(frame.ts と geometry.ts の依存の向きは §4.55 のまま)。
- 自由の面の作り方(3 点から面と矩形を決める置き方)は使い手の画面の側にあり、core は `plane` の値を受けて写すだけにする。
