<!-- detailed-design.md のパーツ(§73 マスク)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 73. マスク

上位は統合の手順 4 の設計(`docs/integration-step4-design.md`)の §5、実装の計画は `docs/integration-step4a-plan.md`。bundle-editor のマスクの編集(区画)と書き出しを SiteVantage へ移す。データは bundle-editor のプロジェクトのファイル `<bundle>.mask.json`(core の `MaskProjectData`、版 3)のまま持ち、区画の編集はスペースクリアの編集のセッション(§62.28 の客)を借りる。

### 73.1. 区画の形の換算

core の区画(`Volume`)と、スペースクリアと同じ編集の形(姿勢と局所の多角形)を行き来する純関数。

#### 73.1.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/shared/mask-volume.ts`(新規) | 型 `MaskShape` と `maskShapeOf`・`applyMaskShape`・`sameMaskShape`・`newMaskVolume`・`maskEditTarget`。three・DOM・Node に触らない |
| `src/shared/be-core.ts` | core の幾何の入口から `frameOf`・`fromLocal`・`volumeCorners`・`volumeOrientation`・`newVolumeProcesses`・`rectPolygon` と、型 `Volume`・`VolumeShape`・`VolumePanorama`・`VolumePointCloud`・`MaskProjectData` を足して出す(§15.13)。§73.4 のために `resolveVolumePanorama`・`resolveVolumePointCloud` と型 `CloudProcess`・`VolumePanoramaMethod` も出す |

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

- 矩形は `kind` が `rect` で、頂点が局所の軸に沿う矩形(`isHideLocalRect`)のときだけ `rect` で書く。ほかは `polygon`(UT-9379)。`kind` が `rect` でも局所で回った矩形は、回りを落とさないよう `polygon` で書く(UT-9417)。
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
| `none` | ファイルが無い(`lstat` が `ENOENT` で失敗する) |
| `ready`(`data`・`migrated`) | core の `MaskProject.load` で読め、同一性の 3 つが合う。`data` は core の `MaskProjectData`(版 1・2 は読み替えた後の値)。`migrated` は読み替えたとき真 |
| `mismatch`(`fields`) | 読めたが、どれかが合わない。`fields` は合わなかった項目(`fileName`・`size`・`serial` の順) |
| `invalid`(`code`) | 読めない・形が違う。`code` は core の誤りの符号(`PROJECT_INVALID`・`PROJECT_VERSION` など。core の誤りでなければ `INTERNAL`) |

#### 73.2.3. `ProjectFile` の動き

`ProjectFile` は、最後に読んだ・書いた `MaskProjectData` を土台に持つ(読む前は無し、`none` は空、`mismatch`・`invalid` は「読めなかった」)。

- **読む**(`projectLoad`): 上の表の状態を返し、土台を替える。応答の `path` は表示のためのパス。投げるのは、在るかの確かめ(`lstat`)が `ENOENT` のほかで失敗したときだけで、`EACCES`・`EPERM` は `failed`(`denied`)、ほかは `failed`(`internal`)。「無い」にしない(在るのに調べられないファイルを、最初の保存で空のプロジェクトで上書きしないため。UT-9418)。土台は替えない。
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
| `checkOutput(output)` | `ReaderOutputCheck`、または `{ rejected: 符号 }` |

`failed` は `readerFailure` で `IvionError` にする。`denied` は `forbidden`(レンダラの保存の失敗の「書けない」に当てる。統合の手順 4a のタスク 3)。

`checkOutput` だけは、core が断った出力先(`failed` の `invalid` で `code` を持つもの: `OUTPUT_SAME_AS_INPUT`・`OUTPUT_SAME_AS_PROJECT`・`OUTPUT_DIR_NOT_FOUND`)を投げずに `{ rejected: code }` で返す。レンダラが断った理由を出すため(§73.8.2)。`code` の無い `invalid` とほかの種類の `failed` は、ほかの口と同じく `readerFailure` で投げる。待ちの控え(`Pending`)の `acceptFailed` が真の要求だけ、`failed` の応答を `resolve` へ渡す(UT-9462)。

### 73.3. 機能の口と IPC

#### 73.3.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/shared/bridge-api.ts` | `SiteCapabilities.mask`(`IVION_CAPABILITIES` は偽、`BUNDLE_CAPABILITIES` は真。§72.1.3)。`CHANNELS.maskLoad`・`maskSave`・`maskReset`(`mask:load`・`mask:save`・`mask:reset`)と `SiteVantageBridge` の同じ名前の 3 つの関数 |
| `src/shared/mask-api.ts`(新規) | 型 `MaskProjectView` と `MASK_MAX_VOLUMES`(10 000) |
| `src/main/mask/mask-backend.ts`(新規) | 型 `MaskBundle`・`MaskBackendDeps`、`MaskBackend`(`load`・`save`・`reset`)、受け口の登録 `registerMaskIpc` |
| `src/main/ipc.ts` | `Backend.#maskBundle`(開いている bundle の `{ handle, path, reader }`)と `maskBundle()` |
| `src/main/main.ts` | `MaskBackend` を作って `registerMaskIpc(…, mask, record)`(書き出しの依存は §73.8.1) |
| `src/preload/preload.ts` | 3 つの関数。`handle` と区画の列だけを渡す |

#### 73.3.2. 開いている bundle の控え

- `Backend` は bundle を開き終えたとき(`#openBundle` で `#bundle` を置くのと同時)に、`#maskBundle` = { 取り回し番号, 行のパス(bundle のパス), 読み取りプロセスの口 } を置き、`siteClose` で `#bundle` と一緒に消す。IVION のサイト・開いている途中・閉じている間は null。
- bundle のパスは main の中だけで使う(書き出し。統合の手順 4a のタスク 5)。レンダラへは、読み取りプロセスが返すプロジェクトのファイルのパスを、表示の文字列としてだけ渡す。

#### 73.3.3. 受け口

| チャネル | 引数 | 値 | 中身 |
|---|---|---|---|
| `mask:load` | `handle` | `MaskProjectView` | `reader.projectLoad()` の状態を写す。`ready` は `volumes`(core の `MaskProjectData.volumes` そのまま)・`masks2dCount`(`masks2d` の件数)・`migrated`。どれも `path` を持つ |
| `mask:save` | `handle`、区画の列 | `null` | 配列で `MASK_MAX_VOLUMES` 件まで。`reader.projectSave(列)` |
| `mask:reset` | `handle` | `null` | `reader.projectReset()` |

- `handle` は `isIntId` でなければ `invalidArgument`。`MaskBackend` は `current()` が null(IVION のサイト・閉じている間)なら `unsupported`、`handle` が今の bundle の番号でなければ `invalidArgument` で、どちらも読み取りプロセスを呼ばない(UT-9398・UT-9401)。
- `mask:save` の守りは配列と件数だけで、区画の中身の検査は読み取りプロセス(core の `MaskProject.fromValue`。§73.2.3)が行う(UT-9399)。
- 誤りは手順 3 の bundle の IPC と同じ道(`IvionError` の種類。`readerFailure` §72.5.1)で返す。読み取りプロセスの `denied` は `forbidden`、`internal` は `invalid`。読み取りプロセスが落ちていれば、`BundleReaderClient` の待ちが失敗して返る(UT-9400)。
- 機能の口が偽のサイト(IVION)では、レンダラの `MaskService` が 3 つのどれも呼ばない(§73.4.2)。main の側の `unsupported` はその守りが漏れたときの備え。

### 73.4. `MaskService`(レンダラ)

#### 73.4.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/renderer/services/mask.service.ts`(新規) | 型 `MaskStatus`・`MaskRow`・`MaskNotice`・`MaskDraft`・`MaskServiceDeps`、`MASK_TEXT_KEYS`、`MaskService` |
| `src/renderer/app.config.ts` | `MaskService` の組み立て(`HideVolumeService` の隣)。サイトの切り替えの effect、確認の 2 つ(`ConfirmRequests`、文言は `mask.dialog.*`)、既定の名前(`mask.defaultName`) |
| `src/renderer/i18n/ja.json`・`en.json` | `mask.defaultName`・`mask.editor.*`(客の 5 つの鍵)・`mask.dialog.*` |

`MaskServiceDeps.hide` で使うのは `HideVolumeService` の `canStart`・`startGuest`・`guest`・`session`・`viewShape` だけ。`busy` は足さない(マスクはスペースクリアと同じセッションを使うので、`canStart` がそのまま排他になる)。

#### 73.4.2. 読み込みと状態

| `status` | とき | 持つ値 |
|---|---|---|
| `off` | サイトが無い、または `mask` が偽 | 全部空 |
| `loading` | `mask:load` の応えを待つ間 | 全部空 |
| `none` | ファイルが無い | `path` |
| `ready` | 読めた | `path`・`volumes`・`masks2dCount` |
| `mismatch` | 別の bundle のプロジェクト | `path`・`mismatch`(合わなかった項目) |
| `invalid` | 読めない・形が違う | `path`・`invalidCode` |
| `error` | `mask:load` が失敗した(失敗の `Result` も、約束の reject も。UT-9438) | 全部空 |

- `follow(site)`: `app.config.ts` の effect が、`SiteService.openHandle()` と `capabilities().mask` から `{ handle, mask }`(`handle` が null なら null)を渡す。前と同じ `handle`・`mask` なら何もしない。変わったら世代を進め、値を消し、輪郭とホバーを外す。`mask` が偽か null なら `off` にして IPC を出さない(UT-9402)。真なら `loading` にして `mask:load` を呼ぶ。応えが届く前に別の `follow`(・`reset` の読み直し)が走っていたら捨てる(UT-9404)。
- `notice`: 読めない形の行があれば `{ unreadable, count }`、無くて読み替えたなら `migrated`(読めない形の方を先に知らせる。編集を押せない行があるため)。保存の失敗は `{ saveFailed, reason }`(`forbidden` は `denied`、ほかは `other`)。保存に成功したら `saveFailed` だけを消す。
- `rows`: `volumes` の順に `{ id, name, shape: maskShapeOf(v), panorama: v.panorama.method, pointCloud: v.pointCloud.method }`。`shape` が null(§73.1.3 の読めない形)の行も出す(UT-9412)。
- `canEdit`: `status` が `none` か `ready`、`hide.canStart()` が真、`locked` が偽(UT-9405)。`locked` は書き出しの間の錠(`exportState` が `running` の間だけ真。§73.9.1)。

#### 73.4.3. 一覧の操作

- `removeMany(ids)`: 編集中の区画を外した対象が無ければ偽。`confirmRemoveMany(件数)` が真なら、残りの列を `mask:save` し、成功で真(UT-9413)。確認を待つ間に読み直したら何もしない。
- `reset()`: 編集中・`locked` の間はしない。`confirmReset()` が真なら `mask:reset` を呼び、成功したら `follow` と同じ読み直しをする(UT-9414)。失敗は `saveFailed`。
- `setOutlined`・`setOutlinedMany`・`setHover`: 一覧に無い ID は受けない(保存しない)。保存で消えた区画の輪郭とホバーは外す。
- `viewVolume(id)`: 編集中の区画ならセッションの形、ほかは行の `shape` で `hide.viewShape`。`shape` が null なら何もしない。

#### 73.4.4. 客のセッションと保存

- `startCreate(at, normal)`: `canEdit()` が真なら、`hide.startGuest(客, startCreateSession(名前, at, normal))`。名前は `nextHideName`(スペースクリアと同じ決まり)で `nameFor(n)` の今の名前に無い最小の n(UT-9406)。`draft` は core の `newVolumeProcesses()`。
- `startEdit(id)`: `shape` が null でなく `canEdit()` が真なら、`hide.startGuest(客, startEditSession(maskEditTarget(id, name, shape)))`。`draft` は区画の `panorama`・`pointCloud` を core の `resolveVolumePanorama`・`resolveVolumePointCloud` で埋めた値。始めたときの形と `draft` を控える。
- `setPanorama(patch)`・`setPointCloud(patch)`: `draft` の項目を替える(客のセッションの間だけ)。規則は bundle-editor の `patchPanorama`・`patchPointCloud`(`edit/mask-ops.ts`)と同じで、`patchMaskPanorama`・`patchMaskPointCloud` が持つ: 色は小文字にそろえる。パノラマの方式を替えたとき、同じ patch で強さを渡さず、強さが前の方式の既定(core の `defaultStrengthDeg`)のままなら、新しい方式の既定に替える(UT-9436)。
- `reload()`: 区画の `error` の行の「読み直す」(§73.5.3)。`mask` が真のサイトを開いていて、編集中・`locked` の間でなければ、`follow` と同じく読み直す(UT-9438)。
- 客の `save(session)`(名前は直したときだけ前後の空白を除いて当てる。セッションの名前が始めたときの名前のままなら、元の名前を残す。前後の空白を持つ名前を、触っていないのに書き換えない。UT-9437):
  - 追加: `newMaskVolume(newId(), 名前, 形, draft)` を末尾に足す(UT-9407)。
  - 編集: 名前は変わったときだけ当てる。形は、セッションの形が始めたときの形と `sameMaskShape` で同じなら形の項目に触らず、違えば `applyMaskShape`(UT-9408・UT-9409)。処理は、`draft` の項目のうち始めたときと変わった項目だけを元の `panorama`・`pointCloud` に当てる(省いてあった強さと色を、触っていないのに書き足さない。変わらなければ元の物のまま。UT-9410)。ほかの区画は元の物のまま。
  - `mask:save` が成功したら `volumes` を替えて真(`none` からなら `ready` にする)。失敗したら `notice` に `saveFailed` を入れて偽で、`volumes` は変えずセッションは閉じない(UT-9411)。待つ間に読み直しが走ったら偽。`status` が `none`・`ready` でないとき、直す区画が無くなっていたときも `saveFailed`(`other`)で偽。
- 書き込み(`mask:save`・`mask:reset`)は 1 つずつ順に流す(`#queue`)。次の書き込みは前の応えを待ってから始め、列はそのときの `volumes` から作る(保存を待つ間に確定した削除は、保存の後に、直した区画を含む列で書く。UT-9419)。前の書き込みの失敗は次を止めない(UT-9420)。書き始める前・待つ間に読み直し(`follow`・`reset`)が走ったら、その書き込みは捨てて偽。
- 客の `ended`: `draft` と控えを消す。
- 客の定数: `key: 'mask'`、`section: 'mask'`、`textKeys` は `MASK_TEXT_KEYS`(`mask.editor.titleCreate`・`titleEdit`・`guide.beforePlace`・`pointDisplay.insideOnly`・`pointDisplay.highlight`)、`attributes` は `MaskServiceDeps.attributes`(無ければ null。`app.config.ts` が `MaskAttributes` を渡す。§73.5.4)。`'mask'` は `RIGHT_SECTIONS` の区画(§73.5.1)。

#### 73.4.5. 単体試験の区分

| 範囲 | 中身 | 組み立て |
|---|---|---|
| UT-9397〜UT-9400 | `MaskBackend`(§73.3.3) | 作り物の読み取りプロセスの口 |
| UT-9401 | 開いた bundle にだけ通る IPC と `capabilities.mask`(§73.3.2・§73.3.3) | `backend-bundle.test.ts` の本物の `BundleReader` |
| UT-9402〜UT-9414 | `MaskService`(§73.4.2〜§73.4.4) | 作り物の bridge と、本物の `HideVolumeService` |
| UT-9419・UT-9420 | 書き込みの順(§73.4.4) | 同上 |
| UT-9436〜UT-9438 | 処理の欄の patch の規則・名前の空白・`mask:load` の reject と `reload`(§73.4.2・§73.4.4) | 同上(UT-9436 は `defaultStrengthDeg` を方式ごとに違う値へ差し替える) |
| UT-9417 | 局所で回った矩形の書き方(§73.1.4) | `mask-volume.test.ts` |
| UT-9418 | 在るかの確かめの失敗(§73.2.3) | `project-ops.test.ts` |

### 73.5. 区画「マスク」と属性の欄(レンダラ)

統合の手順 4 の設計 §5.5 の画面のうち、書き出し(§73.9)を除いたもの。作りはスペースクリアの区画(§62.10・§62.21.3)に合わせ、編集のセッションと操作パネルはスペースクリアのもの(§62.28 の客)をそのまま使う。

#### 73.5.1. ファイル構成と区画の登録

| ファイル | 中身 |
|---|---|
| `src/shared/right-sections.ts` | `RIGHT_SECTIONS` に `'mask'` を、`'hideVolume'` のすぐ後ろに足す |
| `src/renderer/app/right-toolbar-layout.ts` | 上段のまとまり `[models, library, hideVolume, mask, viewPreset]`、名前の鍵 `rightToolbar.section.mask`、絵柄(点の入った箱に 2 × 2 の升目)。`disabledRightSections` は `capabilities.mask` が偽なら `'mask'` を含める(IVION のサイトとサイトを開いていない間)。`RIGHT_SECTION_UNSUPPORTED_KEYS`(押せないときの title の鍵。`mask` は `mask.unsupported` =「{name} — bundle を開くと使えます」、ほかは今の `bundle.unsupported`) |
| `src/renderer/app/right-toolbar.ts` | `title(id)` が `RIGHT_SECTION_UNSUPPORTED_KEYS` を先に見る |
| `src/renderer/app/right-panel.ts` | `<div class="section fill" data-testid="right-section-mask">` に `<sv-mask-panel class="grow" />`(ほかの区画と同じく置いたまま隠す) |
| `src/renderer/app/mask-ui.ts`(新規) | 純関数と表: `maskRowSummary`・`clampStrengthDeg`・`clampStrengthCm`・`MASK_SWATCHES`・`maskSwatches`・`maskOutlineState`・`maskMenuShown` ほか |
| `src/renderer/app/mask-panel.ts`(新規) | 区画の部品 `sv-mask-panel`(入力なし。`MaskService`・`HideVolumeService`・`SettingsService` を inject) |
| `src/renderer/app/hide-volume-embed.ts`(新規) | 区画に埋め込む操作パネルの枠 `sv-hide-volume-embed`(スペースクリアとマスクで共有。§62.21.3) |
| `src/renderer/app/mask-attributes.ts`(新規) | 処理の欄の部品 `sv-mask-attributes`(入力なし。`MaskService` を inject)。`app.config.ts` が `MaskServiceDeps.attributes` に渡す |
| `src/renderer/app.config.ts` | `attributes: MaskAttributes`。右パネルが閉じる・区画が `mask` でなくなったら `mask.setHover(null)`(スペースクリアと同じ) |
| `src/renderer/i18n/ja.json`・`en.json` | `rightToolbar.section.mask`、`mask.unsupported`・`mask.menu.*`・`mask.method.*`・`mask.cloud.*`・`mask.panel.*`・`mask.field.*`・`mask.command.*`・`mask.row.*`・`mask.notice.*`・`mask.attr.*`・`mask.fill.*` |

- bundle を開いている途中は、`capabilities.mask` が既に真でも開いている番号がまだ null のことがある(UT-9344 の今の動き)。そのとき `MaskService.status` は `off`(番号が入ると `loading`)なので `canEdit()` は偽で、区画の「追加」は押せず一覧も出さない。右ツールバーのボタンは押せてよい。

#### 73.5.2. 区画の並び

- 見出し: 題(`rightToolbar.section.mask`)と名前の絞り込みの欄。
- コマンドバー: 全選択・選択解除・並べ替え(左寄せ)、選択した輪郭を表示・非表示、選択したマスクを削除(行があるときだけ。書き出しの間は押せない)、追加(右寄せ)。スペースクリアの除去の入切と塗りのトグルは持たない(塗る範囲はスペースクリアの設定を共有する)。
- 「追加」は `canEdit()` が偽なら押せない。押すと `mask.startCreate(null)`(置く前のセッション。次のクリックで置く道はスペースクリアと同じ)。
- 一覧(`status` が `none`・`ready` のときだけ): 行は `rows` を名前の絞り込みと並べ替え(`visibleHideVolumes`。`hide-volume-ui.ts` の関数は `{ id, name }` を持つ行なら受ける形にした)を通した順。行はチェック、名前、処理の要約(`maskRowSummary` の 2 つの鍵の文を「 / 」でつなぐ)、輪郭の目(`setOutlined`)、編集のボタン。編集は `canEdit()` が偽・`shape` が null・直している行なら押せない。押すと `startEdit(id)`。行のダブルクリックで `viewVolume`(チェックボックス・ボタンの上は除く)、載せると `setHover(id)`、離れると `setHover(null)`。
- まとめての削除: 見せている行のうちチェックした行で、直している行を除いたもの(`bulkDeleteTargets`)を `removeMany(ids)`。真が返れば消した ID のチェックを外す。確認は `MaskService` の `confirmRemoveMany`。
- 一覧の下: `masks2dCount() > 0` のとき「パノラマに描いたマスク N 件(書き出しには当たります)」を 1 行。
- 埋め込みの操作パネル: `hide.session()` があり、`hide.guest()?.key === 'mask'` で、`panels.hideVolume.dock` が `'embed'` のとき、一覧の下にスペースクリアの区画と共有の枠 `<sv-hide-volume-embed [heading] [bodyHeight] />`(§62.21.3)を置く。分割ハンドル・箱・見出し・本体(`<sv-hide-volume-ops-panel />`)・ドラッグ・`panels.hideVolume.embedHeight`・`dock` の読み書きは枠が持ち、`data-testid` もスペースクリアと同じ(`hide-volume-embed` ほか。セッションは 1 つなので、2 つの区画が同時に枠を出すことは無い)。見出しの題は `hide.textKey('titleCreate' | 'titleEdit')`。浮かせる窓は今の `<sv-hide-volume-floating />` が客のセッションでもそのまま出す。

#### 73.5.3. 状態の行と知らせの行

| `status` | 出すもの |
|---|---|
| `loading` | 「プロジェクトのファイルを読み込んでいます…」の行 |
| `mismatch` | 「別の bundle のプロジェクトです(合わない項目: …)」と、プロジェクトのファイルのパス、「新しく始める」(`reset()`) |
| `invalid` | 「プロジェクトのファイルを読めません(符号)」と、パス、「新しく始める」 |
| `error` | 「プロジェクトのファイルを読み込めませんでした」と、「読み直す」(`reload()`)・「新しく始める」 |

これらの間は一覧を出さず、「追加」は押せない(`canEdit()` が偽)。知らせの行(区画の最下段): `migrated` は「古い版のプロジェクトを読み替えました。次の保存で新しい版になります」、`saveFailed` は `denied` なら「保存できませんでした。bundle のあるフォルダに書けません」・ほかは「保存できませんでした」、`unreadable` は「形を読めないマスクが N 件あります(編集できません)」。

#### 73.5.4. 属性の欄(`sv-mask-attributes`)

属性編集のモードの名前の欄の下に、客の `attributes` として置かれる(§62.28.2)。`MaskService.draft()` が null なら何も出さない。

| 欄 | 中身 |
|---|---|
| パノラマの方式 | ぼかす(`gaussian`)/ モザイク / べた塗り / なし のボタン。押すと `setPanorama({ method })` |
| 点群の方式 | 切り取り / ぼかす / モザイク / べた塗り のボタン。押すと `setPointCloud({ method })` |
| 強さ | 方式がぼかす・モザイクのとき。スライダーと値の文字(パノラマは 0.1〜5.0°・0.1 刻み、点群は 1〜30 cm・整数)。動かすと `clampStrengthDeg`・`clampStrengthCm` で寄せた値を `setPanorama({ strengthDeg })`・`setPointCloud({ strengthCm })` |
| 色 | 方式がべた塗りのとき。見本 `MASK_SWATCHES`(bundle-editor の `pano-blur-settings.ts` の並び: 10 色(「平均の色」= `'average'` を含む)と、後ろに「㊙ の模様」= `'secret'`)と、任意の色(`<input type="color">`)。点群は ㊙ の模様を出さず、受けない。押すと `setPanorama({ fillColor })`・`setPointCloud({ fillColor })` |

- 「なし」と「切り取り」では強さも色も出さない。使わない強さと色は `draft` に持ち続ける(core の決まり)。
- 数値の欄は持たない(持ち込まない操作。統合の手順 4 の設計 §2.2)。強さの値はスライダーの横に文字で出す。
- `clampStrengthDeg(v)`: 数でなければ gaussian の既定(1.0)、ほかは [0.1, 5.0] に挟んで 0.1 に丸める。`clampStrengthCm(v)`: 数でなければ core の既定(5)、ほかは [1, 30] に挟んで整数に丸める。
- ㊙ の模様の値は core の `FILL_SECRET` と同じ `'secret'`。幾何の入口(`be-core.ts`)が `FILL_SECRET` を出さないので、bundle-editor の `blur-settings.ts` と同じく `mask-ui.ts` に `MASK_FILL_SECRET` として写す。強さの範囲の `STRENGTH_DEG_MAX`・`STRENGTH_CM_MIN`・`STRENGTH_CM_MAX` と `defaultStrengthDeg` は `be-core.ts` から読む。

### 73.6. 輪郭とメニュー(3D 表示)

#### 73.6.1. 輪郭の層

- viewport は `HideVolumeLayer` をもう 1 つ持つ: `groupName: MASK_OUTLINE_GROUP_NAME`(`'sv-mask-outline'`)、`fillGroupName: MASK_FILL_GROUP_NAME`(`'sv-mask-fill'`)、`color: MASK_OUTLINE_COLOR`(橙 `0xff8c1a`。スペースクリアの水色・マゼンタ・黄と見分けがつく色)。
- 渡す状態は `maskOutlineState(rows, outlined, hoverId, session, guestKey, fill)`: `volumes` は `rows` のうち `shape` が null でない行(一覧の順。`{ id, 姿勢, vertices, bottom, top }`)、`outlined`・`hoverId` は `MaskService` の値、`session` は客が `'mask'` のときだけ `hideOutlineSession(session, false)`(置いた後の形。置く前・客が別・客がいないなら null)、`fill` はスペースクリアと同じ設定 `panels.hideVolume.fill`。viewport の effect が、これらの signal の変化で `update` して描き直す。
- 描く直前の `setView`(プライマリの切り取りと線の解像度)と `setTopFill`(高さのドラッグ中の上面)は、スペースクリアの層と同じ値を、別の `beforeEachRender` で当てる。
- サブの 3D ペイン(`pane-3d.ts`): `Pane3dHost.maskOutline()` を足し、スペースクリアの層と同じく、描く物(`only`)に群を足して `before` で `pushView`、`after` で `popView` する。
- 消すときは `dispose()`。

#### 73.6.2. 右クリックのメニュー

- `ViewMenuItem` に `'mask'`、`ViewMenu` に入力 `addMask = input(false)`。項目「マスクを追加」(`mask.menu.add`)を「スペースクリアを追加」の下、「現在のビューを保存」の上に出す。
- 出す条件は `maskMenuShown(m.clear, mask.canEdit())`: スペースクリアの項目と同じ当たり(`clear`。点群の表示は点群の源の当たり、パノラマの表示は奥行きの面の当たり)があり、`canEdit()` が真のとき。メニューの状態(`MenuState`)は今のままで、テンプレートが開いている間の `canEdit()` で決める。
- 選ぶと `mask.startCreate(当たりの点, 法線)`。始まって(`editing()` が真)操作パネルが埋め込みの姿なら、右パネルを開いて区画 `mask` を出す。

#### 73.6.3. 試験の口

renderer の口 `mask()`(`shared/test-probe.ts` の `MaskRendererProbe`。式は `RENDERER_MASK_EXPRESSION`)。3D 表示ができる前は null。値は `status`、`rows`(`{ id, name, summary: maskRowSummary の鍵の組, readable, outlined }` を `rows` の順)、`masks2dCount`、`editing`、`hoverId`、`outlines`・`preview`(マスクの輪郭の層の `probe()`・`probePreview()`。スペースクリアの口と同じ形)。E2E(統合の手順 4a のタスク 8)が使う。

#### 73.6.4. 単体試験の区分

| 範囲 | 中身 | 組み立て |
|---|---|---|
| UT-9421・UT-9422 | `maskRowSummary`・強さの欄の値・色の見本(§73.5.2・§73.5.4) | 純関数と辞書 |
| UT-9423 | 区画の登録と押せない区画(§73.5.1) | `right-toolbar-layout.test.ts` |
| UT-9424〜UT-9430 | 区画の部品(§73.5.2・§73.5.3) | `MaskService`・`HideVolumeService` の作り物で部品を作り、原文で出す条件を見る |
| UT-9431〜UT-9433 | 属性の欄(§73.5.4) | `MaskService` の作り物 |
| UT-9439〜UT-9441 | 共有の埋め込みの枠 `sv-hide-volume-embed`(§62.21.3・§73.5.2) | 偽の注入で部品を作り、入力は試験の値を返す関数に置き換える |
| UT-9434・UT-9435 | 輪郭の層へ渡す状態とメニューの条件、viewport・pane-3d・メニューの配線(§73.6) | 純関数と原文 |

### 73.7. 書き出しの道具の見つけ方

書き出しは core の `sharp`(native)を使うので、Electron のプロセスでは動かせない。bundle-editor のアプリと同じく、CLI(`packages/cli`)を Electron の外の Node の子プロセスで起こす(統合の設計 §5.4。bundle-editor の機能設計 06 §4.17・§4.22)。その Node と CLI の入口を `MaskTools` が見つける。中身は bundle-editor の `node-locator.ts` を移し、見つけ方の段と結果の形だけを変えた。

#### 73.7.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/mask/mask-tools.ts`(新規) | `MASK_NODE_ENV`(`SITE_VANTAGE_NODE`)・`MASK_NODE_MIN_VERSION`(22.18)・`MASK_TOOLS_DIR`(`bundle-tools`)・`VERSION_TIMEOUT_MS`(5 秒)、子の口 `ChildLike`・`SpawnLike`・`spawnChild`(`node:child_process` の `spawn` を包む)、型 `MaskToolsLocation`・`MaskToolsDeps`、`MaskTools` |
| `src/shared/mask-api.ts` | `MaskToolsStatus`(`{ ok, reason? }`) |
| `scripts/build.ts` | esbuild の前に `npx tsc -b ../cli` を流す(CLI の `dist` と、参照で core の `dist`)。失敗したらビルドを止める(UT-9464) |

#### 73.7.2. 見つけ方

| 起こし方 | Node | CLI の入口 |
|---|---|---|
| `SITE_VANTAGE_NODE` がある(空でない) | そのファイルだけ(無ければ `nodeNotFound`。PATH も同梱も見ない) | 下の 2 行のとおり |
| 配布物(`app.isPackaged`) | `<resourcesPath>/bundle-tools/node/node`(win32 は `node.exe`)だけ。PATH は見ない | `<resourcesPath>/bundle-tools/cli/dist/main.js` |
| ソースから | PATH を順に(win32 は `PATHEXT` の拡張子を付ける。既定は `.COM;.EXE;.BAT;.CMD`)。シェルの `which`・`where` は使わない | `<appRoot>/../cli/dist/main.js`(`appRoot` は `main.ts` の `APP_ROOT`) |

- 見つけた Node を `--version`(`shell: false`、標準出力だけ)で起こし、版が 22.18 以上なら使う。22.18 未満は `nodeTooOld`。起こせない・読めない・5 秒で返らない(子を kill する)は `nodeNotFound`(UT-9442・UT-9443)。
- CLI の入口のファイルが無ければ `cliNotFound`(UT-9444)。
- 結果 `MaskToolsLocation` は `{ ok: true, node, cliEntry }` か `{ ok: false, reason }`。`locate()` は成功だけを覚える(確かめの途中の呼び出しは同じ結果を待つ)。失敗は覚えず、次の `locate()` で確かめ直す(Node や CLI を入れた後に、アプリを起こし直さずに通る)。
- レンダラへは `mask:tools` で `{ ok }` と `reason` だけを渡し、パスは渡さない(§73.8.2)。

### 73.8. 書き出し

#### 73.8.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/mask/export-host.ts`(新規) | `ExportHost`(bundle-editor の `export-host.ts` を移したもの)。`EXPORT_ABORT_TIMEOUT_MS`(10 秒)・`EXPORT_PROCESS_EXITED`、main の中の出来事の型 `ExportEvent`(パスと `params` を含む)・`ExportStartArgs`・`ExportStartResult` |
| `src/main/mask/export-cleanup.ts`(新規) | kill・異常終了の後片付け `cleanupExport`(bundle-editor のものを移した。規則は CLI の `removeLeftoversSync` と同じ)。規則の値 `CLI_WORK_DIR_PREFIX`・`PARTIAL_NAME` |
| `src/main/mask/export-lines.ts`(新規) | `--progress-json` の行の読み手 `parseExportLine`・`LineSplitter`(bundle-editor の `shared/export-lines.ts` を移した) |
| `src/main/mask/progress-throttle.ts`(新規) | 進捗の間引き `ProgressThrottle`(100 ms に 1 回) |
| `src/main/mask/mask-backend.ts` | `MaskBackend` に書き出しの口(下)と `exportEvent`・`bundleClosed`、写しの関数 `toMaskExportEvent`。`registerMaskIpc` に 6 本 |
| `src/shared/mask-api.ts` | `MaskExportTarget`・`MaskExportRejected`・`MaskExportPhase`・`MaskExportEvent`・`MASK_EXPORT_EVENT`(`mask:export-event`)・`isMaskExportEvent` |
| `src/shared/bridge-api.ts` | `CHANNELS` の `maskTools`・`maskExportPick`・`maskExportStart`・`maskExportAbort`・`maskExportReveal`・`maskExportOpen` と、`SiteVantageBridge` の同じ名前の 6 つの関数と `onMaskExport` |
| `src/preload/preload.ts` | 6 つの関数は `handle` と `force` だけを渡す。`onMaskExport` は `isMaskExportEvent` で形を見て、`sender` を渡さない |
| `src/main/ipc.ts` | `Backend.bundleAddPath(path)`(`bundlesAdd` の「パスを決めた後」を出したもの)。`BackendDeps.bundleClosed` を `siteClose` のたびに呼ぶ(待たない) |
| `src/main/main.ts` | `MaskTools`(`appRoot: APP_ROOT`・`spawn: spawnChild`)・`ExportHost`(`send` を `mask.exportEvent` へ、`cleanup: cleanupExport`・`tmpDir: os.tmpdir()`)・`MaskBackend` を作り、`Backend` の `bundleClosed` と `before-quit` へつなぐ |
| `src/main/test-hooks.ts` | `TEST_MASK_OUTPUT_ENV`(`SITE_VANTAGE_TEST_MASK_OUTPUT`) |

`MaskBackendDeps` に足した依存: `tools`(`MaskTools.locate`)、`exportHost`(`start`・`abort`・`busy`・`whenIdle`)、`pickSave(defaultPath)`(`dialog.showSaveDialog`。絞り込みは `.bundle`、`properties: ['showOverwriteConfirmation']`。取りやめは null)、`reveal(path)`(`shell.showItemInFolder`)、`addBundle(path)`(`Backend.bundleAddPath`)、`send(event)`(`MASK_EXPORT_EVENT` でレンダラへ)。

#### 73.8.2. 受け口

| チャネル | 引数 | 値 | 中身 |
|---|---|---|---|
| `mask:tools` | なし | `MaskToolsStatus` | `tools.locate()` の `ok` と `reason`(UT-9455) |
| `mask:export-pick` | `handle` | `MaskExportTarget`・`{ rejected }`・`null` | 保存のダイアログの既定は bundle と同じフォルダの `<bundle の名前(拡張子を除く)>_masked.bundle`。取りやめは null。選ばれたら `reader.checkOutput` を通し、通れば `{ handle, output, existing }` を覚えて `{ output, report, existing }`(表示の値)を返す。断られたら覚えずに `{ rejected: 符号 }`(パスを含まない。§73.2.4)。取りやめ・断られたときは前に選んだ出力先を残す。ダイアログの間に bundle が替わったら `aborted`(UT-9456) |
| `mask:export-start` | `handle`、`force`(真偽) | `'started'`・`'busy'`・`'unavailable'` | 覚えた出力先が無い(または別の `handle` のもの)・`existing` が空でないのに `force` が偽は `invalidArgument`。書き出し中は `'busy'`。`tools.locate()` が失敗なら `'unavailable'` で子を起こさない。プロジェクトは `reader.projectLoad()` が返す `path`。`exportHost.start({ input: bundle のパス, project, output, force })`(UT-9457) |
| `mask:export-abort` | なし | `null` | `exportHost.abort()`(書き出し中でなければ何もしない) |
| `mask:export-reveal` | なし | `null` | 最後に `done` になった書き出しの出力を `reveal`。無ければ何もしない(UT-9460) |
| `mask:export-open` | なし | `InstanceView`・`null` | 最後に `done` になった書き出しの出力で `addBundle`(入口の一覧に足す)。無ければ null(UT-9460) |

- `handle` は `isIntId`、`force` は真偽でなければ `invalidArgument`(UT-9461)。`handle` の守り(`unsupported`・`invalidArgument`)は §73.3.3 と同じ。
- 最後の出力は、`exportStart` が `'started'` を返したときに忘れ、その書き出しの `done` の `output`(CLI が改名の後に知らせたパス)で覚える。

#### 73.8.3. 子プロセス

- 引数は bundle-editor と同じ配列: `[cliEntry, 'export', bundle, '--project', project, '-o', output, '--json', '--progress-json']`、上書きなら末尾に `'--force'`。`shell: false`・`windowsHide: true`・標準入出力は 3 つとも pipe。同時に動く書き出しは 1 つ(UT-9445)。
- 終わりは `close` で決める(`exit` の後に届く残りの行も読む)。終了コード 0 は `done`、2 は標準エラーの `error` の行の符号の `failed`(行が無ければ `EXPORT_PROCESS_EXITED`)、130 は `aborted`。ほかのコード・シグナル・起こせないは、後片付けの後に、中止中なら `aborted`、それ以外は `failed`(`EXPORT_PROCESS_EXITED`)(UT-9446・UT-9448)。
- 中止は子の標準入力を閉じる(CLI は標準入力の終わりを 1 度目の SIGINT と同じ中断として扱う)。10 秒(`EXPORT_ABORT_TIMEOUT_MS`)で終わらなければ `SIGKILL` し、出力のフォルダと OS の一時フォルダから、その pid の `.partial` と `bundle-editor-<pid>-` の作業フォルダ、`renamed` で知らされたパスを消す(UT-9447・UT-9449・UT-9450)。
- 標準エラーの行は 1 行 1 JSON(`progress`・`warning`・`renamed`・`error`・`result`)。JSON でない行・形の違う行は捨てる。読み手は CLI の書き手 `ProgressJsonWriter` の出力で突き合わせる(UT-9452〜UT-9454)。

#### 73.8.4. 出来事の写し

`ExportHost` の出来事(main の中の形)を `MaskBackend.exportEvent` が受け、`toMaskExportEvent` でレンダラの形 `MaskExportEvent` に写して `mask:export-event` で送る(UT-9458)。

| main の中 | レンダラへ |
|---|---|
| `progress`(`phase`・`done`・`total`・`entry`) | `{ kind: 'progress', phase, done, total }`。100 ms に 1 回に間引く(`ProgressThrottle`。終わりの前に保留中の最後のものを送る。UT-9451)。`entry`(bundle の中のパス)は渡さない。段が `open`・`aggregate`・`transform`・`write`・`verify` のどれでもなければ捨てる |
| `warning`(`code`・`params`) | `{ kind: 'warning', code }` |
| `done`(`output`・`report`・`elapsedMs`) | `{ kind: 'done', outputName: 出力のファイル名(フォルダを含まない), elapsedMs }` |
| `aborted` | `{ kind: 'aborted' }` |
| `failed`(`code`・`params`) | `{ kind: 'failed', code }` |

- `params` はパスを含みうるので、レンダラへも記録(試験の口の IPC の記録)へも出さない。preload は `isMaskExportEvent` で形を見て、違うものを落とす(UT-9463)。

#### 73.8.5. 閉じるとき・終えるとき

- `MaskBackend.bundleClosed()`: 選んだ出力先・最後の出力を忘れ、閉じた後に届く `done` を覚えないようにしてから、`exportHost.abort()` し、`whenIdle()` で止まるまで待つ(UT-9459)。
- `Backend.siteClose` が毎回 `BackendDeps.bundleClosed` を呼ぶ(待たない)。入口の選び替え(`instancesSelect`)・行の削除(`instancesRemove`)・別のサイトを開く(`siteOpen`)は `siteClose` を通る(UT-9465)。
- アプリを終えるとき(`before-quit`)は、ほかの仕事と同じ `Promise.all` に `bundleClosed()` を入れ、最長で `EXPORT_ABORT_TIMEOUT_MS` + 2 秒だけ待つ。

#### 73.8.6. 試験の口

`SITE_VANTAGE_TEST_MASK_OUTPUT`: 試験の口つきのビルドで試験の口が有効なときだけ、値があれば `pickSave` はダイアログを出さずにその値を返す(`SITE_VANTAGE_TEST_BUNDLE_PICK` と同じ作り。偽のビルドでは分岐ごと落ちる)。試験の口が有効なとき、`reveal` は OS のフォルダを開かず、`mask:export-reveal` の出来事(`{ revealed: true }`。パスを含まない)を記録に残す。

#### 73.8.7. 単体試験の区分

| 範囲 | 中身 | 組み立て |
|---|---|---|
| UT-9442〜UT-9444 | `MaskTools`(§73.7) | 環境変数・在るファイルの集合・platform を差し替え、`--version` は偽の子 |
| UT-9445〜UT-9449 | `ExportHost`(§73.8.3) | 偽の `spawn`(pid 700。標準入力の `end`・`kill` を記録し、行を流す) |
| UT-9450 | `cleanupExport` と CLI の `removeLeftoversSync`(§73.8.3) | 一時フォルダに同じ配置を 2 つ作り、app の規則と、CLI の原文から読んだ値(core の `WORK_DIR_PREFIX`・CLI の `PARTIAL_NAME`)で組んだ CLI の規則を当てる。判定の行が CLI の原文と同じことも見る。`.partial` は core の `tempSiblingPath` で作る。CLI の入口(`@bundle-editor/core` を `dist` から読む)は import しない |
| UT-9451 | `ProgressThrottle`(§73.8.4) | 偽の時計 |
| UT-9452〜UT-9454 | 行の読み手と CLI の書き手(§73.8.3) | CLI の `ProgressJsonWriter` の原文を型を辿らせずに読む |
| UT-9455〜UT-9461 | `MaskBackend` の書き出しの口と `registerMaskIpc`(§73.8.2・§73.8.4・§73.8.5) | 作り物の読み取りプロセス・道具・`ExportHost`・ダイアログ |
| UT-9462 | `BundleReaderClient.checkOutput` の `rejected`(§73.2.4) | 手で応える偽の子 |
| UT-9463 | preload の 6 つの関数と `onMaskExport`(§73.8.1・§73.8.4) | 偽の `ipcRenderer` |
| UT-9464 | `scripts/build.ts` の CLI のビルド(§73.7.1) | `spawnSync` を偽物にする |
| UT-9465 | `Backend` の `bundleClosed`・`bundleAddPath` と、本物の読み取りプロセスの出力先の確かめ(§73.8.2・§73.8.5) | `backend-bundle.test.ts` の本物の BundleReader |

### 73.9. 書き出しの画面(レンダラ)

統合の手順 4 の設計 §5.5 の「書き出し」。区画「マスク」に「書き出し…」・進み具合の行・結果の行を足し、§73.8 の口を `MaskService` から呼ぶ。進み具合の行の作り(段の名前・棒・取り消し)は AI のラベル付けの区画(機能設計 §14.5.2)に合わせる。

#### 73.9.1. ファイル構成と状態

| ファイル | 中身 |
|---|---|
| `src/renderer/services/mask.service.ts` | 型 `MaskExportState`・`MaskExportBlock`。`MaskService` の `tools`・`exportState`・`exportBlock`・`exportRun`・`exportAbort`・`exportReveal`・`exportOpen`・`exportDismiss`・`exportEvent`。`MaskServiceDeps` の `confirmOverwriteReport(report)`・`openInstance(row)` と、`bridge` の `maskTools`・`maskExport*` |
| `src/renderer/services/instance.service.ts` | `openBundleRow(row)`(`addBundle` の「行が返った後」を出したもの: 一覧に足して(同じ行なら置き換えて)`select`) |
| `src/renderer/app.config.ts` | `confirmOverwriteReport`(`ConfirmRequests`。文言は `mask.export.overwrite.*`、本文の下にレポートのパス)、`openInstance: (row) => instances.openBundleRow(row)`、`bridge.onMaskExport((event) => mask.exportEvent(event))` |
| `src/renderer/app/mask-ui.ts` | `MASK_EXPORT_ERROR_CODES`・`MASK_EXPORT_WARNING_CODES`・`maskExportErrorKey`・`maskExportWarningKey`・`elapsedParts`・`MASK_EXPORT_PHASE_KEYS` |
| `src/renderer/app/mask-panel.ts` | 「書き出し…」・進み具合の行・結果の行(§73.9.3) |
| `src/renderer/i18n/ja.json`・`en.json` | `mask.export.*` |

`exportState`:

| `kind` | とき | 持つ値 |
|---|---|---|
| `idle` | 始める前・× で消した後・サイトが替わった後 | なし |
| `running` | `maskExportStart` を呼ぶ直前から、`done`・`aborted`・`failed` が届くまで | `phase`(届くまで null)・`done`・`total`・`aborting` |
| `done` | `done` の出来事 | `outputName`・`elapsedMs`・`warnings` |
| `aborted` | `aborted` の出来事 | なし |
| `failed` | `failed` の出来事、出力先を断られた(`rejected`)、`maskExportStart` が `'busy'`・`'unavailable'`・失敗 | `code`・`warnings` |

- `locked` は `running` の間だけ真(追加・編集・削除・読み直し・新しく始めるを受けない。§73.4.3・§73.4.4)。`done`・`aborted`・`failed`・`idle` で偽。
- `warnings` は `running` の間に届いた `warning` の符号を、届いた順に持つ(次の `running` で空にする)。
- `tools`: `follow` が `mask` が真のサイトを受けたとき、`mask:tools` を 1 度だけ引く。失敗(Result の失敗・reject)なら null のままにし、次の `follow` で引き直す。null の間は押せない理由にしない(道具が無ければ `maskExportStart` が `'unavailable'` を返す)。
- `exportBlock`(押せない理由。押せれば null。理由の文はボタンのツールチップに出す): `status` が `none`・`ready` 以外は `notReady`、区画が 0 件で `masks2dCount` も 0 なら `empty`、編集のセッションの間は `editing`、`exportRun` の途中か `running` なら `running`、`tools` が `ok: false` ならその `reason`(`nodeNotFound`・`nodeTooOld`・`cliNotFound`)。この順に見る。

#### 73.9.2. 操作

- `exportRun()`: `exportBlock` が null のときだけ。毎回 `mask:export-pick` から始める(`done` の後は main が覚えた出力先の `existing` が古いので、選び直さずに `mask:export-start` を呼ばない)。
  1. `maskExportPick(handle)`。null(取りやめ)なら何もしない。`{ rejected }` なら始めず、`failed`(`code` はその符号)。Result の失敗は、`aborted`(ダイアログの間に bundle が替わった)なら何もせず、ほかは `failed`(`code` は失敗の種別)。
  2. `existing` が `'bundle'` を含まず `'report'` を含むときだけ、`confirmOverwriteReport(report)` で確かめる(偽なら何もしない)。`'bundle'` を含むときは保存のダイアログ(`showOverwriteConfirmation`)が既に確かめたので、重ねて聞かない。
  3. `running`(`phase` null)にしてから `maskExportStart(handle, existing が空でない)`。応えが `'busy'`・`'unavailable'`・失敗なら `failed`(`code` は `'busy'`・`'unavailable'`・失敗の種別)。
  - どの待ちの後も、待つ間に `follow` が走った(世代が進んだ)なら、応えを捨てて何もしない。
- `exportEvent(event)`: `running` でなければ捨てる(サイトの切り替えで main が止めた書き出しの `aborted` が、`idle` に戻した後に届くため)。`progress` は `phase`・`done`・`total` を写し(`aborting` は残す)、`warning` は控え、`done`・`aborted`・`failed` でその状態にする。
- `exportAbort()`: `running` で `aborting` が偽なら、`aborting` を真にして `maskExportAbort()` を 1 回呼ぶ。
- `exportReveal()`: `done` のときだけ `maskExportReveal()`。
- `exportOpen()`: `done` のときだけ `maskExportOpen()`。行が返れば `openInstance(row)`(「bundle を開く」と同じ道。入口を選び替えるので、未保存の確認を通ってサイトを閉じ、書き出した bundle を開く)で開いて、その行を返す。返らなければ null。
- `exportDismiss()`: 結果の行の ×。`running` でなければ `idle` に戻す。
- `follow` でサイトが替わったら `idle` に戻し、錠を外す(main はその前に `bundleClosed` で書き出しを止めている。§73.8.5)。

#### 73.9.3. 区画の行と文言

- 「書き出し…」: コマンドバーの右端(追加の後ろ)の文字のボタン。`exportBlock()` が null でなければ `aria-disabled` で淡く描き、ツールチップに `mask.export.block.<理由>` を出し、押下を捨てる。押すと `exportRun()`。
- 進み具合の行(コマンドバーの下。`running` のとき): 「書き出し中 — <段>」(段が届く前は「書き出し中」)、棒(`done / total`。`total` が 0 なら不定の棒)、`total` が 0 でなければ「done / total」、[取り消し](`aborting` の間は押せない)。段の名前は `open` 開く・`aggregate` 色の集計・`transform` 変換・`write` 書き込み・`verify` 確かめ。
- 結果の行(`done`・`aborted`・`failed` のとき。× で消せる):
  - `done`: 「書き出しました: <ファイル名>(m 分 s 秒)」(`elapsedParts`。秒は切り捨て)と、[フォルダを開く](`exportReveal`)・[この bundle を開く](`exportOpen`)。
  - `aborted`: 「書き出しを取りやめました」。
  - `failed`: `maskExportErrorKey(code)` の文(知らない符号は「書き出しに失敗しました(<符号>)」)。
  - 注意があれば(`done`・`failed`)、たたんだ「注意 N 件」の下に、1 件ずつ `maskExportWarningKey(code)` の文(知らない符号は「注意(<符号>)」)。
- 誤りの文を持つ符号(`MASK_EXPORT_ERROR_CODES`): core の `ERROR_CODES` のうち書き出しで出るもの(`OUTPUT_SAME_AS_INPUT`・`OUTPUT_SAME_AS_PROJECT`・`OUTPUT_DIR_NOT_FOUND`・`OUTPUT_EXISTS`・`PROJECT_SOURCE_MISMATCH`・`PROJECT_BUNDLE_NOT_FOUND`・`PROJECT_NOT_FOUND`・`PROJECT_VERSION`・`PROJECT_INVALID`、読めないエントリの `ZIP_CORRUPT`・`NVR_FORMAT`・`NVR_HASH`・`TILE_FORMAT`・`POTREE_FORMAT`・`POTREE_NODE`、`VOLUME_SELF_INTERSECT`・`VOXEL_LIMIT`、`INTERNAL`)と、アプリの `EXPORT_PROCESS_EXITED`・`busy`・`unavailable`。空きの不足は core に符号が無く、CLI は `INTERNAL` で知らせるので、`INTERNAL` の文で空きの不足に触れる。
- 注意の文を持つ符号(`MASK_EXPORT_WARNING_CODES`): core の `WARNING_CODES` のうち書き出しで出るもの(`PROJECT_SOURCE_NAME_DIFFERS`・`PROJECT_SOURCE_SIZE_DIFFERS`・`PROJECT_LEGACY_MIGRATED`・`DUPLICATE_ENTRY_NAME`・`PANO_NVR_MISSING`・`PANO_INFO_MISSING`・`NVR_NOT_LISTED`・`VISIBILITY_MISSING`・`MASK2D_NVR_MISSING`・`MASK2D_NOT_VISIBLE`・`VOLUME_NOT_VISIBLE`・`VOLUME_NO_POINTS`・`VOLUME_NO_POINTS_GRAY`)。レンダラには `params` が届かないので(§73.8.4)、文は差し込みを持たない。文は bundle-editor・CLI の辞書を元に、SiteVantage の言い方(「点群マスク」は「マスク」、「Panoマスク」は「パノラマに描いたマスク」)にした。

#### 73.9.4. 単体試験の区分

| 範囲 | 中身 | 組み立て |
|---|---|---|
| UT-9466〜UT-9473 | `MaskService` の書き出し(§73.9.1・§73.9.2) | `mask.service.test.ts` の作り物の bridge(pick と start は試験が応える)と本物の `HideVolumeService` |
| UT-9474・UT-9475 | 符号の鍵・辞書・`elapsedParts`(§73.9.3) | 純関数と辞書、core の `errors.ts` の原文 |
| UT-9476・UT-9477 | 区画のボタン・進み具合の行・結果の行(§73.9.3) | `mask-panel.test.ts` の作り物で部品を作り、原文で出す条件を見る |
| UT-9478 | `app.config.ts` の配線と `openBundleRow`(§73.9.1) | 原文 |

### 73.10. 配布物(書き出しの道具の同梱)

配布物(Windows の exe と Ubuntu の AppImage・.deb)は、§73.7 の見つけ方が配布物で探す Node と CLI と、その依存を `resources/bundle-tools/` に同梱する(統合の設計 §5.4)。`sharp` はここにだけ置き、Electron のプロセス(main・レンダラ・読み取りプロセス)の束には入れない。Electron のプロセスは子プロセスの引数にパスを渡すだけで、`bundle-tools` の中を読まない。

```
resources/bundle-tools/
  node/          node(Windows は node.exe)、LICENSE
  cli/           package.json、dist/
  node_modules/  @bundle-editor/core(package.json と dist/)、sharp、@img/sharp-<その OS>、ほかの依存
```

CLI は `cli/dist/main.js` から親へ辿って `bundle-tools/node_modules` の依存を読む。`cli/node_modules` は作らない。

#### 73.10.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `scripts/package/fetch-node.ts`(新規) | `BUNDLED_NODE_VERSION`(`22.23.4`。bundle-editor の配布物と同じ)・`ToolsTarget`(`'win32'`・`'linux'`)・`nodeArtifact`・`nodeCacheDir`(`.package/cache/node/v<版>`)・`readTarGzEntries`・`archiveNodeSha256`・`ensureNode` |
| `scripts/package/bundle-tools.ts`(新規) | `BUNDLE_TOOLS_DIR`(`bundle-tools`。`MASK_TOOLS_DIR` と同じ)・`BUNDLE_TOOLS_NPM_CI_ARGS`・`ALLOWED_SHARP_NATIVE`・`expectedToolPackages`・`stageBundleTools`・`verifyBundleTools` |
| `scripts/package/fetch.ts` | `findShasum`(SHASUMS256 の行から値を引き、無ければ null)を足し、`parseShasums` はそれの無ければ止める形にした |
| `scripts/package/stage.ts` | `copyTree` に写さない相対パスの集合 `skip` を足す。`createBuildInfo` の汚れの確かめに `packages/cli` と直下の `package-lock.json` を足す |
| `scripts/package/builder-config.ts` | `extraResources` に `bundle-tools` と `bundle-tools/node_modules` の 2 項目を足す(Linux の設定も引き継ぐ)。electron-builder は写し元の直下の `node_modules` を `filter` に関わらず落とすので、`node_modules` はそれ自体を写し元にした項目で写す |
| `scripts/package/verify.ts` | 項目「書き出しの道具」を足す。`verifyUnpacked` の「依存」の決まりを §73.10.4 のとおりに変える |
| `scripts/package-win.ts`・`scripts/package-linux.ts` | 配置の段で `stageBundleTools`、確かめの段で `verifyBundleTools` の違反を項目「書き出しの道具」で集める |

#### 73.10.2. Node の取得(`fetch-node.ts`)

- `nodeArtifact(target, version?)`: 取得元は `https://nodejs.org/dist/v<版>/`。win32 は `node-v<版>-win-x64.zip`(中の `node-v<版>-win-x64/node.exe` と `LICENSE`)、linux は `node-v<版>-linux-x64.tar.gz`(中の `node-v<版>-linux-x64/bin/node` と `LICENSE`)。照合の元は同じフォルダの `SHASUMS256.txt`。
- `ensureNode(target, dest, options?)`: Electron と同じ `ensureVerified`(§1.6)で書庫を `.package/cache/node/v<版>/` に取り(在ればそれを)、sha256 を `SHASUMS256.txt` と比べる。合わないキャッシュは取り直さずに止める。合えば `node`(か `node.exe`)と `LICENSE` だけを `dest` へ出す。win32 は出した `node.exe` を `SHASUMS256.txt` の `win-x64/node.exe` の行とも比べる。linux は実行の印(0755)を付ける。返すのは 2 つのパスと node の sha256。`options` は試験の口(`cacheDir`・`fetchFn`・`version`・`log`)。
- tar.gz は子プロセスを使わず `readTarGzEntries` で読む(gunzip して ustar の見出しを辿る。GNU の長い名前 `L` と pax の `path` を読む)。確かめも同じ読み方を使う。

#### 73.10.3. 依存の入れ方と置き方(`bundle-tools.ts` の `stageBundleTools`)

1. `<resources>/bundle-tools` を作り直し、`ensureNode` で `node/` を置く。
2. 作業フォルダ(`<work>/bundle-tools-deps`)に、直下の `package-lock.json` と `package.json`、`packages/core`・`packages/cli` の `package.json` だけを写し、`npm ci --workspace=@bundle-editor/cli --omit=dev --os=<win32|linux> --cpu=x64 --ignore-scripts --no-audit --no-fund` を流す(linux は `--libc=glibc` を足す)。0 以外で止める。
3. `expectedToolPackages` の集合のパッケージだけを作業フォルダから `bundle-tools/node_modules/<置き場>` へ写す(パッケージの中の入れ子の `node_modules` は集合の別の項目として写す)。`@bundle-editor/core` は作業フォルダのリンクを写さず、リポジトリの `packages/core` の `package.json` と `dist/` を写す。集合の外で入ったもの(今は `tslib`)は写さず、名前を出す。
4. `cli/` へ `packages/cli` の `package.json` と `dist/` を写す。
- 写すときは `.map`・`.d.ts`・`.tsbuildinfo` を外し(`isExcludedFile`)、シンボリックリンクがあれば止める。集合のパッケージを npm ci が入れていなければ止める。

`expectedToolPackages(lockfile, target)`: lockfile の `packages` の `packages/cli` から `dependencies` と `optionalDependencies` を Node の解決と同じく親へ辿り、`dev` を除き、`os`・`cpu`・`libc`(否定の `!` を含む)が対象(x64。linux は glibc。win32 は `libc` の指定があれば外す)に合うものだけを集める。ワークスペースのリンクは先を辿る。置き場は `bundle-tools/node_modules` からの相対パス(`node_modules/x` は `x`、`packages/core` は `@bundle-editor/core`、`packages/core/node_modules/x` は `@bundle-editor/core/node_modules/x`)。`packages/cli/node_modules/x` は置けないので止める。lockfile に無い必須の依存も止める。並べて返す。

#### 73.10.4. 確かめ

`verifyUnpacked`(項目「依存」):

- `resources/` の下の `node_modules` は `resources/bundle-tools/node_modules`(とその中の入れ子)だけを許す。ほかの場所(`resources/app/node_modules`・`resources/bundle-tools/cli/node_modules` など)は今までどおり外れ。
- `resources/app/dist/main/*.mjs` に `bundle-tools/node_modules` の文字列があれば外れ(パスの組み立ての `'bundle-tools'` は在ってよい)。
- 今ある native の決まり(win32 は ELF・Mach-O・リンク、linux は PE・Mach-O・リンクを置かない)と `.map`・`.d.ts` の決まりは `resources/` の全体に掛かるので、`bundle-tools` にもそのまま掛かる。

`verifyBundleTools({ target, resourcesDir, repoRoot, nodeCacheDir? })`(項目「書き出しの道具」。違反の文の配列を返し、投げない):

- `bundle-tools/` の直下は `node`・`cli`・`node_modules` だけで、3 つとも在る。
- `node/` は実行ファイルと `LICENSE` だけ。実行ファイルは対象の OS の x64(win32 は PE、linux は ELF)で、linux は実行の印が付いている。sha256 が照合の元と同じ: win32 は `SHASUMS256.txt` の `win-x64/node.exe` の値、linux は `SHASUMS256.txt` の値と合う書庫の中の `bin/node` の値(linux の `SHASUMS256.txt` は `bin/node` だけの行を持たない)。照合の元はキャッシュの `SHASUMS256.txt` と書庫で、無い・合わないも違反。
- `cli/` は `package.json` と `dist/` だけで、`cli/dist/main.js` が在る。
- `node_modules/` のパッケージの集合が `expectedToolPackages` とちょうど同じ。`@img/sharp-*` は対象の OS のものだけ(win32 は `sharp-win32-x64`、linux は `sharp-linux-x64` と `sharp-libvips-linux-x64`。別の OS のものは「集合に無い」でなくこの違反 1 件にする)。
- `bundle-tools` の下にシンボリックリンク・`.map`・`.d.ts` が無い。

AppImage と .deb の中身が展開済みのフォルダと同じ、という確かめ(§29.6)はそのまま `bundle-tools` を含めて当たる。

#### 73.10.5. 大きさ

展開済みのフォルダは Node の実行ファイルと sharp の native(libvips)の分だけ増える。上限の既定(250 MiB。§1.6 の `SITE_VANTAGE_PACKAGE_MAX_MB`)は変えない。2026-11-29 の実測:

| 配布物 | `bundle-tools` の全体(うち `node/`・`node_modules/`) | 展開済みのフォルダ(前 → 後) | 外側の成果物 |
|---|---|---|---|
| Windows | 110.1 MiB(83.1・26.9) | 417.3 → 527.4 MiB | exe 141.7 MiB |
| Linux | 145.6 MiB(119.3・26.2) | 338.3 → 483.8 MiB | AppImage 180.9 MiB |

#### 73.10.6. 単体試験の区分

| 範囲 | 中身 | 組み立て |
|---|---|---|
| UT-9479〜UT-9481 | `nodeArtifact`・`findShasum`・`ensureNode`・`readTarGzEntries`(§73.10.2) | 偽の `fetch`・一時フォルダのキャッシュに合成の zip と tar.gz |
| UT-9482 | `expectedToolPackages`(§73.10.3) | 本物の直下の `package-lock.json` と、合成の lockfile |
| UT-9483 | `verifyUnpacked` の「依存」の決まり(§73.10.4) | `verify.test.ts` の合成の展開済みフォルダ |
| UT-9484・UT-9485 | `verifyBundleTools`(§73.10.4) | 一時フォルダに合成した置き場の木(集合は本物の lockfile から)と Node のキャッシュ |
| UT-9486 | `stageBundleTools`(§73.10.3) | 偽の `run`(npm ci の代わりにパッケージ・余分・リンクを作る)とキャッシュの合成の書庫 |
| UT-9487 | `builderConfig`・`linuxBuilderConfig` の `extraResources`(§73.10.1) | 設定の値 |
