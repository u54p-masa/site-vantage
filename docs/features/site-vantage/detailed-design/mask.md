<!-- detailed-design.md のパーツ(§73 マスク)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 73. マスク

上位は統合の手順 4 の設計(`docs/integration-step4-design.md`)の §5、実装の計画は `docs/integration-step4a-plan.md`。bundle-editor のマスクの編集(区画)と書き出しを SiteVantage へ移す。データは bundle-editor のプロジェクトのファイル `<bundle>.mask.json`(core の `MaskProjectData`、版 3)のまま持ち、区画の編集はスペースクリアの編集のセッション(§62.28 の客)を借りる。

### 73.1. 区画の形の換算

core の区画(`Volume`)と、スペースクリアと同じ編集の形(姿勢と局所の多角形)を行き来する純関数。

#### 73.1.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/shared/mask-volume.ts`(新規) | 型 `MaskShape` と `maskShapeOf`・`applyMaskShape`・`sameMaskShape`・`newMaskVolume`・`maskEditTarget`。three・DOM・Node に触らない |
| `src/shared/be-core.ts` | core の幾何の入口から `frameOf`・`fromLocal`・`volumeCorners`・`volumeOrientation`・`newVolumeProcesses`・`rectPolygon` と、型 `Volume`・`VolumeShape`・`VolumePanorama`・`VolumePointCloud`・`MaskProjectData` を足して出す(§15.13) |

core は `be-core.ts` だけを通して読む。スペースクリアの側は `shared/hide-volume.ts`(`hidePolygonCentroid`・`hideRectFrame`・`isHideLocalRect`)と `shared/hide-volume-pose.ts`(§62.25.2)を使う。

#### 73.1.2. 型と関数

| 名前 | 中身 |
|---|---|
| `MaskShape` | `HidePose`(`origin`・`orientationDeg`)と `kind`(`rect`・`polygon`)・`vertices`(局所の x・y)・`bottom`・`top`。`HideSessionShape` と同じ並び |
| `maskShapeOf(volume)` | core の区画 → 編集の形(§73.1.3)。向きに合う `plane` が無いなど読めなければ null(投げない) |
| `applyMaskShape(volume, shape)` | 形の項目(`orientation`・`plane`・`shape`・`zBottom`・`zTop`)だけを置き換えた区画(§73.1.4)。ほかの項目は元の物をそのまま持つ |
| `sameMaskShape(a, b)` | 2 つの形が同じか(数値は `===`)。保存で「形を触っていない」を見分ける |
| `newMaskVolume(id, name, shape, processes?)` | 新しい区画。処理は core の `newVolumeProcesses()`(パノラマはぼかす 1.0°、点群は切り取り 5 cm)を既定に、渡した `panorama`・`pointCloud` で丸ごと上書きする |
| `maskEditTarget(id, name, shape)` | 編集のセッションを始めるための立体(`startEditSession` へ渡す)。`version` は 2、`enabled` は偽 |

#### 73.1.3. 読むとき(`maskShapeOf`)

core の局所 (a, b, w)(水平はサイト座標)は、どの向きも「面の点 F + R (a, b, w)」と書ける(R は姿勢の行列)。基準の点 O は下の表の点を `roundHideOrigin` で丸めた点、向きは `canonicalHideOrientation` で寄せた角。局所の形は、F と O の差 d = Rᵀ (F − O) だけずらす: 頂点 = (a + d_x, b + d_y)、`bottom` = `zBottom` + d_z、`top` = `zTop` + d_z。

| core の向き | 姿勢(`orientationDeg`) | 基準の点 | F と局所の形 |
|---|---|---|---|
| 水平の矩形 | `[0, 0, rotationDeg]` | (`center`, `zBottom`) | F = (`center`, 0)。頂点は `rectPolygon([0, 0], width, depth, 0)` |
| 水平の多角形 | `[0, 0, 0]` | (面積の重心, `zBottom`) | F = 原点。頂点は `points` |
| 垂直 | `[90, 0, headingDeg]` | (`plane.origin`, 形の v の最小) | F = (`plane.origin`, 0)。局所の x = u、y = v − 基準の点の z、押し出し = `zBottom`・`zTop` |
| 自由 | 列が `u`・`w × u`・`w` の行列を寄せた角 | `plane.origin` | F = `plane.origin`。局所の x = u、y = v |

- 水平の `bottom` は `zBottom` − O_z(`zBottom` が 1e-6 m の格子の上なら 0)、`top` は `zTop` − O_z。基準の点を丸めた分を局所の形で戻すので、隅は core の `volumeCorners` と 1e-6 m 以内で合う(UT-9373)。
- 姿勢 [90, 0, h] の行列の列は (cos h, sin h, 0)・(0, 0, 1)・(sin h, −cos h, 0) で、core の垂直の写像(§4.55 の `fromLocal`)の u・v・w の軸と同じ。
- `kind`: core の `rect` で、ずらした頂点が `isHideLocalRect` なら `rect`、ほかは `polygon`。垂直・自由で `rotationDeg` が 0 でない矩形は、局所の軸に沿わないので `polygon` で編集する(書くと `polygon` になる)。
- 向きを 1e-4° に丸めるので、角が格子の上に無い区画(bundle-editor で斜めに置いた自由の区画など)は、隅が基準の点から 1 m あたり最大 約 0.9 µm ずれる。触っていない区画は `sameMaskShape` で見分けて書き換えないので、ずれは形を編集した区画にだけ出る。
- null: 垂直で `plane.headingDeg`・`plane.origin` の x・y が数でない、自由で `plane.origin`・`u`・`w` が 3 つの数でない(UT-9383)。

#### 73.1.4. 書くとき(`applyMaskShape`)

向きは姿勢の角で選ぶ。角は `canonicalHideOrientation` の値(1e-4° に丸めてある)を `===` で比べる。

| 姿勢 | 向き | 書くもの |
|---|---|---|
| X・Y の角がどちらも 0 | 水平 | 矩形は `rect`(中心 = 局所の矩形の中心をサイトへ写した x・y、`rotationDeg` = Z の角)、多角形は `polygon`(頂点をサイトへ写した x・y)。`zBottom`・`zTop` = O_z + `bottom`・`top`。`plane` は消し、`orientation` は元が持っていたときだけ `horizontal` |
| X の角が 90 で Y の角が 0 | 垂直 | `plane` = { `origin`: O の x・y, `headingDeg`: Z の角 }。形の (u, v) = (x, y + O_z)、矩形は局所の中心と大きさで `rotationDeg` は 0。`zBottom`・`zTop` = `bottom`・`top` |
| ほか | 自由 | `plane` = { `origin`: O, `u`: 姿勢の行列の 1 列目, `w`: 3 列目 }。形の (u, v) = (x, y)、矩形は局所の中心と大きさで `rotationDeg` は 0。`zBottom`・`zTop` = `bottom`・`top` |

- 矩形は `kind` が `rect` で `hideRectFrame` が分解できるときだけ `rect` で書く。ほかは `polygon`(UT-9379)。
- `shape`・`plane` の知らない項目(既知の `type`・`points`・`center`・`width`・`depth`・`rotationDeg`、`origin`・`headingDeg`・`u`・`w` のほか)は残す。区画のほかの項目(`id`・`name`・`panorama`・`pointCloud`・知らない項目)は元の物を同じ参照で持つ(UT-9377)。

### 73.2. 読み取りプロセスのプロジェクトの口

プロジェクトのファイルは、bundle を開いている読み取りプロセス(§72.3)が読み書きする。main とレンダラはパスを渡さない(パスは bundle のパスから決まる)。

#### 73.2.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/bundle/reader/be-project.ts`(新規) | core を読む口。`packages/core/src/project/mask-project.ts` の `MaskProject`・`defaultProjectPath`、`pipeline/output-guard.ts` の `checkExportOutput` と、型 `ExportOutputCheck`・`MaskProjectData` を相対パスで出す。値の import で辿れるモジュールは sharp を import しない(UT-9395。§72.2 と同じやり方) |
| `src/main/bundle/reader/project-ops.ts`(新規) | `ProjectFile`(bundle ごとのプロジェクトのファイル)・`ProjectFailure`・`PROJECT_NOT_LOADED`・型 `BundleIdentity`。移植元は bundle-editor の `reader/project-ops.ts` |
| `src/main/bundle/reader-protocol.ts` | 型 `ReaderProjectState`・`ReaderOutputCheck`、要求と応答の 4 組(§72.3.2)、`ReaderErrorKind` の `denied` |
| `src/main/bundle/reader/bundle-reader.ts` | 開いたときに `ProjectFile` を作って持ち、4 つの要求を渡す |
| `src/main/bundle/reader-client.ts` | `BundleReaderClient` の `projectLoad`・`projectSave`・`projectReset`・`checkOutput` |

読み取りプロセスの束(`dist/main/bundle-reader.mjs`)に core の zod が入る。zod は直下の `node_modules` から解決する。

#### 73.2.2. 状態と同一性

- パスは core の `defaultProjectPath(bundle のパス)`(bundle の隣の `<名前>.mask.json`)。
- bundle の同一性は、ファイル名(`basename`)・開いたときの大きさ(`stat.size`)・`summary.serial`。

| `ReaderProjectState` | とき |
|---|---|
| `none` | ファイルが無い(`lstat` が失敗する) |
| `ready`(`data`・`migrated`) | core の `MaskProject.load` で読め、同一性の 3 つが合う。`data` は core の `MaskProjectData`(版 1・2 は読み替えた後の値)。`migrated` は読み替えたとき真 |
| `mismatch`(`fields`) | 読めたが、どれかが合わない。`fields` は合わなかった項目(`fileName`・`size`・`serial` の順) |
| `invalid`(`code`) | 読めない・形が違う。`code` は core の誤りの符号(`PROJECT_INVALID`・`PROJECT_VERSION` など。core の誤りでなければ `INTERNAL`) |

#### 73.2.3. `ProjectFile` の動き

`ProjectFile` は、最後に読んだ・書いた `MaskProjectData` を土台に持つ(読む前は無し、`none` は空、`mismatch`・`invalid` は「読めなかった」)。

- **読む**(`projectLoad`): 上の表の状態を返し、土台を替える。投げない。応答の `path` は表示のためのパス。
- **保存**(`projectSave`): まだ読んでいなければ先に読む。土台が「読めなかった」なら書かずに `failed`(`invalid`、`code: 'PROJECT_NOT_LOADED'`)。土台(無ければ `MaskProject.createEmpty(同一性).data`)の `volumes` だけを渡された値に替え、`MaskProject.fromValue` で検査してから `save(path, { inputPath: bundle のパス })` で書く。2D のマスク・書き出しの設定・知らない項目は土台のまま。検査を通らなければ core の `PROJECT_INVALID` で、ファイルに触らない。書けたら土台を書いた値に替える。
- **置き換え**(`projectReset`): 状態によらず、`MaskProject.createEmpty(同一性)` で置き換えて書き、土台にする。
- **出力先の確かめ**(`checkOutput`): core の `checkExportOutput({ input: bundle のパス, project: プロジェクトのパス, output })`。出力とレポートの絶対パスと、既にあるもの(`bundle`・`report` の順)を返す。入力と同じ・プロジェクトと同じ・フォルダが無いは core の誤り(`OUTPUT_SAME_AS_INPUT`・`OUTPUT_SAME_AS_PROJECT`・`OUTPUT_DIR_NOT_FOUND`)で `failed`(`invalid`)。空の文字列は `invalid`。ファイルは作らない。
- **書けない**: core の `save` が `EACCES`・`EPERM`・`EROFS`(core の誤りの `cause` を含む)で失敗したら `failed`(`denied`)。書きかけ(`.tmp`)は core の `save` が消す。ほかの誤りは §72.3.3 の決まり(core の誤りは `invalid`)。
- bundle を開いていない(開く前・閉じた後)ときの 4 つの要求は `failed`(`invalid`)。

#### 73.2.4. main の側の口

`BundleReaderClient` の 4 つの関数は、§72.5.1 の要求と同じく番号を付けて送り、同じ番号の応答で終わる(切る `signal` は持たない)。

| 関数 | 応答 |
|---|---|
| `projectLoad()` | `{ path, state }` |
| `projectSave(volumes)` | `saved` で終わる(`void`) |
| `projectReset()` | `saved` で終わる(`void`) |
| `checkOutput(output)` | `ReaderOutputCheck` |

`failed` は `readerFailure` で `IvionError` にする。`denied` は `forbidden`(レンダラの保存の失敗の「書けない」に当てる。統合の手順 4a のタスク 3)。
