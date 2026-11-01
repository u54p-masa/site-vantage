<!-- detailed-design.md の分割パーツ(自由の点群マスク。1. ファイル構成 1.32. / 2. データ 2.31. / 4. プログラム 4.71. / 5. 処理フロー 5.54.)。04-05-app.md が上限に近いため分ける。 -->

### 1.32. 自由の点群マスクで変えるファイル

機能設計 §2.30・§3.7・§3.10 を受け持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| core | `project/schema.ts` | `VolumeOrientation` の `free`、`VolumeFreePlane`、面の検査 |
| core | `mask/frame.ts` | `VerticalFrame`・`FreeFrame`、`frameOf`・`toLocal`・`fromLocal`・`dirToLocal` |
| core | `mask/geometry.ts` | `pointInPrism`・`rayEntry` の局所座標への直し方 |
| cli | `commands/export.ts` | 向きの表示 |
| renderer | `edit/free-volume.ts` | 3 点の面と矩形、遷移、下書きの図形 |
| renderer | `edit/vertical-volume.ts` | `volumeFacing` の自由 |
| renderer | `edit/mask-ops.ts` | `finalizeVolume`・`newVolume` の自由の面 |
| renderer | `edit/handles.ts`・`edit/edit-look.ts`・`map/map-volumes.ts` | ハンドル・値の札・地図の凸包 |
| renderer | `services/edit-store.service.ts` | `clickFree`・`moveFree`・道具 `volumeFree` |
| renderer | `services/cloud-preview.service.ts`・`shared/edit-keys.ts` | 鍵の面 |
| renderer | `view/edit-pointer.ts`・`view/view-controller.ts` | 押し方の振り分けと下書き |
| renderer | `app/edit-toolbar.ts`・`app/mask-attributes.ts`・`app/mask-list-panel.ts` | ラベル・ツールチップ・知らせ・向きの文言 |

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
- `finalizeVolume` は `origin` の 3 成分を 0.001 m に丸め、`u`・`w` は丸めない(単位長さと直交を崩さないため)。
- プロジェクトファイルの版は 3 のまま。

### 4.71. 写像と置き方

- `VolumeFrame = VerticalFrame | FreeFrame`。`VerticalFrame` は従来の `{ origin, cos, sin }` のまま(`u` を持たない)で、水平・垂直の式と数値を変えない。`FreeFrame` は `{ origin: Vec3, u, v, w }`。見分けは `frame.u !== undefined`。
- `toLocal`: `FreeFrame` は d = p − origin として (d·u, d·v, d·w)。`fromLocal` は origin + a·u + b·v + c·w。`dirToLocal` は内積だけ。`pointInPrism`・`rayEntry` は同じ式を配列を作らずに書く(frame.ts と geometry.ts の依存の向きは §4.55 のまま)。
- 定数(`edit/free-volume.ts`): `MIN_FREE_OFFSET = 0.05`(P3 と直線の距離)、`FLAT_NORMAL = 0.01`(n の水平成分の長さがこれ未満なら面をほぼ水平とみなす)。幅・奥行き・対角の下限は `MIN_VERTICAL_RISE`。比較の余裕 `EPS` は `vertical-volume.ts` と同じ 1e-9。
- `freePlaneOf(p1, p2, p3, camera): FreePlacement | 'freeCollinear' | 'freeSmall'`: 判定の順は 対角の長さ(`freeSmall`)→ P3 の距離(`freeCollinear`)→ 幅・奥行き(`freeSmall`)。軸と矩形は機能設計 §2.30.2。`zBottom`・`zTop` は `-NEW_VOLUME_BELOW`・`NEW_VOLUME_ABOVE`。
- `FreeDraft`: `{ kind: 'free', points: [P1] | [P1, P2], current }`。
- `clickFreeStep(draft | null, point, camera): FreeStep`: `{ kind: 'draft', draft, reason }`(`draft` は null を含む)か `{ kind: 'placed', placement }`。点が null は `noPoint`、P1 と近すぎる P2 は `freeSmall` で同じ段階に留まる。P3 で `freePlaneOf` が理由を返せば同じ段階に留まる。
- `freeDraftFigure(draft, cursor, camera)`: 機能設計 §2.30.2 の下書き。値の形は `VerticalFigure` と同じ。
- `EditStore`: `moveFree(current)`・`clickFree(point, camera)`。置けたら `addVolume(shape, 0, plane)` で足し、受け付けたら知らせを消し、理由があれば `reject` する。`RejectReason` に `freeCollinear`・`freeSmall` を足す。
- `volumeHandles`: 回転のハンドルは水平の矩形と垂直にだけ出し、自由には出さない。厚みの `axis` は `frame.w`。`faceW` は水平以外で `zTop`。
- `volumeFacing`: 自由は −w。
- `figureOf`(`map-volumes.ts`): 自由は `volumeCorners` の xy の凸包を `outline` で返す。
- `volumeShapeKey` の末尾は `['free', origin の 3 成分, u の 3 成分, w の 3 成分]`、`cloudPaintKey` の面は同じ値の配列。水平・垂直の鍵は変えない。
- 文言は `edit.toolVolumeRect`・`toolVolumeVertical`・`toolVolumeFree`(各 `Hint`)、`edit.rejectFreeCollinear`・`rejectFreeSmall`、`maskAttr.orientationFree`、`maskList.kindVolumeFree`・`kindVolumeFreeHint`、CLI の `export.orientationFree`。

### 5.54. 自由の置き方の流れ

1. 道具が `volumeFree` のとき、`EditPointer` は矩形と同じ `rect` へ振り分ける(Alt は見回し)。P1 の後は `placing` が真なのでハンドルを掴まない。
2. 押す: 下書きは作らず、下書きがあればカーソルの点を追う。動く: `moveFree` で `current` を更新して再描画する。
3. 離す: `#floorPoint` の点とカメラの位置で `clickFree` を呼ぶ。3 回目に受け付けると足して「選ぶ」へ戻る。
4. Esc は `placing` を捨てる(既存の振る舞い)。道具の切り替えと表示の切り替えも既存の `cancelPending`・`toolFitsMode` で捨てる。
