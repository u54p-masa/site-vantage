<!-- detailed-design.md のパーツ(§73 マスクの続き 5。§73.18〜§73.23 パノラマの 2D マスク(統合の手順 4c))。節番号(§)は通し番号。§73.12〜§73.13 は mask-preview.md、§73.14〜§73.16 は mask-preview-2.md、§73.17 は mask-preview-3.md。目次: ../detailed-design.md -->

### 73.18. パノラマの 2D マスクのデータの通り道

段 4c(統合の手順 4。設計 `docs/integration-step4-design.md` §5.11)のうち、パノラマのマスク(core の `Mask2d`。以下「2D のマスク」)を main とレンダラの間でやり取りする部分。読む・保存する・プレビューに渡す。描く画面と編集のセッションは後のタスクが持つ。

| ファイル | 中身 |
|---|---|
| `src/shared/mask-pano.ts`(新規) | IPC の型(`MaskPanoView`・`MaskPanoSave`・`MaskPanoPreview`)・上限・断りの符号・形の確かめ(`maskPanoProblem`)・プレビューに出せる形か(`maskPanoReadable`。§73.18.2)・処理の確かめ(`isMaskPanoPanorama`)。main とレンダラが同じものを使う |
| `src/shared/be-core.ts` | 幾何の値(`latLonOf`・`normalizeMask2dShape`・`mask2dContains`・`unwrapLongitudes`・`enclosesPole`・`isSelfIntersecting`・`newMaskPanorama`)と型(`Mask2dShape`・`Mask2dPanorama`・`Point2`)を足す |
| `src/main/mask/mask-backend.ts` | 読むとき `target` を `imageId` へ引く。保存で `MaskPanoSave` を確かめて `Mask2d` に直す(`buildMasks2d`)。`MaskPanoRefusal` |
| `src/main/bundle/reader/project-ops.ts` ほか | `ProjectFile.save(volumes, masks2d?)`。読み取りプロセスの通信(`projectSave`)に `masks2d` を足す |
| `src/main/mask/service-backend.ts` | プレビューに添えた 2D のマスクを確かめ(`checkedPanoMasks`)、地点の `target` を付けてヘルパーへ渡す |
| `src/renderer/services/mask.service.ts` | `masks2d`・`savePano`・`masks2dCount`(`masks2d().length` から)・書き出しの理由 `mask2dTarget` |
| `src/renderer/services/mask-preview.service.ts` | 今のパノラマの保存済みマスクを `maskPreview` に添える |

#### 73.18.1. レンダラへ渡す形

```ts
type MaskPanoValue = { id; name?; shape; panorama; [知らない項目]: unknown }   // Mask2d から target を除いたもの
interface MaskPanoView { id: string; mask: MaskPanoValue; imageId: number | null }
interface MaskPanoSave { id: string; mask: MaskPanoValue; imageId: number | null }
```

- `MaskProjectView` の `ready` は `masks2d: readonly MaskPanoView[]` を持つ(`masks2dCount` は除く)。
- `imageId` は main が `target`(`{ dataset: フォルダ名, index }`)を `MaskBundle.panos`(`mask-panos.ts` の一覧。§73.12.4)で引く。引けなければ `null`(描いたパノラマが bundle に無い・bundle-editor が作った)。
- レンダラへフォルダ名と `target` は渡さない(`'target' in mask` は偽)。知らない項目(`x-` など)は `mask` に残す。
- `MaskPanoValue` は `Omit<Mask2d, 'target'>` と同じ意味だが、`Mask2d` の索引署名(知らない項目)のせいで `Omit` は既知の項目まで消すので、既知の項目を書き下す。

#### 73.18.2. 形の確かめ(`maskPanoProblem`)

`maskPanoProblem(shape): MaskPanoProblem | null`。core の `normalizeMask2dShape` が投げる符号(`MASK2D_ENCLOSES_POLE`→`pole`、`MASK2D_SELF_INTERSECT`→`selfIntersect`。知らない誤りも `selfIntersect`)に、core が見ない次の決まり(bundle-editor の画面だけの決まり)を足す。

| 問題 | 条件 |
|---|---|
| `tooFew` | 多角形の頂点が 3 未満・点が [緯度, 経度] の有限数でない |
| `limit` | 多角形の頂点が 64 を越える(`MASK_PANO_MAX_POINTS`) |
| `tooSmall` | 矩形の緯度の幅か経度の幅が 0.2° 未満(`MASK_PANO_MIN_SPAN_DEG`。丸めで 0.2° ちょうどを落とさない)・値が有限でない・緯度が ±90° の外 |
| `lonSpan` | 矩形の経度の幅が 360° 以上(`lonMin > lonMax` は ±180° を跨ぐので、幅は `lonMax - lonMin + 360`) |

`maskPanoReadable(shape): boolean` は書き出しが当てる形かを返す: ファイルの決まり(緯度 ±90°・経度 ±180° の有限数、矩形は `latMin < latMax`、多角形は 3 点以上)と core の確かめ(自己交差・極)だけを見て、上の表の 64 点・幅 0.2°・経度の幅 < 360° は見ない。

- 使うのはプレビューの確かめだけ(§73.18.4): main の `checkedPanoMasks`(プレビューの頼みに添えられたマスクを受けるか)と、レンダラの `MaskPreviewService`(保存済みのマスクのうち、どれをプレビューに添えるか)。`mask.json` を読むとき・書くとき(保存の確かめは §73.18.3 のまま)には使わない。
- 外れたマスクをメモリからもファイルからも落とさない。プレビューに添えないだけで、一覧・書き出しには前のとおり残る。
- 前のプレビューの確かめ(`maskPanoProblem === null`)より緩い(見た目の変わり): 幅 0.2° 未満の矩形、64 点を越える多角形、経度の幅が 360° の矩形も、書き出しが当てるのと同じくプレビューに当てる(bundle-editor が作った古いマスクを含む)。置き方・保存の確かめ(`maskPanoProblem`)は替えない。

`isMaskPanoPanorama(v)` は処理の値(方式が gaussian・mosaic・fill、強さが 0 < s ≤ `STRENGTH_DEG_MAX`、色が `#rrggbb`・`average`・`secret`。core の `panoFillColor` と同じ)を確かめる。core の `resolveVolumePanorama` は値を検査しないので、main が自分で見る。

#### 73.18.3. 保存(`mask:save`)

`mask:save(handle, volumes, masks2d: readonly MaskPanoSave[])`。`MaskBackend.save` は何も信じず次を確かめ、通ったものだけを読み取りプロセスの `projectSave(volumes, masks2d)` へ渡す。

1. 区画は §73.3 のとおり(配列・`MASK_MAX_VOLUMES` 件まで)。`masks2d` が配列でない・`MASK_MAX_MASKS2D`(10,000)件を越えれば `invalidArgument`。
2. 各要素: `id` が文字列・`mask` がオブジェクトで `mask.id === id`・`mask.target` を持たない・`shape` と `panorama` がオブジェクト・`imageId` が `null` か 0 以上の安全な整数。外れたら `MASK_PANO_INVALID`。`id` の重なりは `MASK_PANO_DUPLICATE`。
3. `target`: 読んだ(最後に `load` した、または保存に成功した)マスクに同じ `id` があればその `target`(知らない項目を含む。`imageId` は見ない)。無ければ `imageId` を `MaskBundle.panos` で引いて `{ dataset, index }` を作る。どちらも引けなければ `MASK_PANO_TARGET`。
4. 形: `maskPanoProblem` が `null`。ただし、`shape` が読んだ値のままのマスクは見ない(名前・処理だけの変更は通す)(ほかの道具が作った形を、触っていないのに断って保存を止めない)。
5. 型の検査は core(`MaskProject.fromValue`。読み取りプロセス)。通らなければ `PROJECT_INVALID` でファイルに触らない。

断りは `MaskPanoRefusal`(`IvionError('invalidArgument')` の子で、`code` に上の符号を持つ。レンダラへは `invalidArgument` として返り、符号は main の試験と記録が読む)。ファイルには、読んだマスクのキーの順を保った `Mask2d` の列を書く(触っていないマスクは読んだときと同じになる)。書けたら main の覚え(`#extras.masks2d`)を書いた列へ替える(次の保存が、今足したマスクの `target` を引ける)。書けなかったら替えない。

読み取りプロセスの `ProjectFile.save(volumes, masks2d?)` は土台の `volumes` と(渡されたときの)`masks2d` を替えて書く。`export` と知らない項目は土台のまま。

#### 73.18.4. プレビューに添える 2D のマスク

`mask:preview(handle, imageId, volumes, masks2d: readonly MaskPanoPreview[])`。`MaskPanoPreview` は `{ id, shape, panorama }`(今のパノラマの分)。

- main の覚えた `#extras.masks2d` はプレビューに使わない(書き出しの設定 `#extras.export` は今までどおり使う)。
- `checkedPanoMasks` が、配列で `MASK_MAX_MASKS2D` 件まで・`id` が文字列で重ならない・`maskPanoReadable` が真(書き出しが当てる形。64 点・0.2° の決まりに外れる古い形も受ける)・`isMaskPanoPanorama` を確かめ、1 つでも外れれば `invalidArgument`(ホストを起こさない)。通ったものに、地点の `{ dataset, index }` を `target` として付けてヘルパーへ渡す。添えられた `target` は受け取らない(別の地点へ当てられない)。
- 区画(方式「なし」を除く)も 2D のマスクも無ければ、ヘルパーを起こさず `changed: 0`(今までどおり)。
- レンダラ(`MaskPreviewService`)は、`MaskService.masks2d` のうち `imageId` が今のパノラマで、`maskPanoReadable` が真のものを `{ id, shape, panorama }` にして添える。頼みの鍵(`PanoKey`)に含め、内容が替われば 400 ms の待ちを始め直す。形と処理(`isMaskPanoPanorama`)の確かめを通らない保存済みのマスクは添えない(main が頼み全体を断るため)。この段階の源は保存済みの値で、編集のセッションの途中の形は後のタスクが足す。

#### 73.18.5. `MaskService`(レンダラ)

- `masks2d: Signal<readonly MaskPanoView[]>`。`mask:load` の `ready` で入り、書き込みの成功で送った列に替わる。`masks2dCount` は `masks2d().length`。区画の下の 2D の件数の行は、§73.24 でパノラマのマスクの一覧に置き換えた。
- `savePano(next, volumes?): Promise<boolean>`。`next` は `MaskPanoSave` の列か、書き始めるときの保存した 2D のマスクの列から作る関数(`null` を返せば書かずに偽で `notice` に `saveFailed`)。`volumes` は区画の列か、書き始めるときの保存した区画から作る関数で、省けば今の保存済みの区画。関数で渡すと、待ち行列で前の書き込みの結果に重ねる(パノラマのマスクのセッションの保存とまとめての削除は関数で渡す。削除の書き込みを待つ間に[保存]を押しても、消したマスクを戻さない)。区画と 2D のマスクを 1 回の `mask:save` で書く(書き込みは今までの待ち行列に並ぶ)。失敗(断られた・書けない)は `notice` に `saveFailed` を入れて偽。成功で `volumes`・`masks2d` を替える(読んだ id の `imageId` は前の値を保つ。main は読んだ `target` を使うため)。書き出しの間は偽。
- 区画だけの保存(追加・編集)は、2D のマスクを書き始めるときの値のまま書き戻す。まとめての削除は `savePano` に両方の列を関数で渡し、書き始めるときの値から消した列を同じ 1 回で書く(§73.24.3)。
- `exportBlock` に `'mask2dTarget'`(`imageId === null` のマスクがある)。「空」「編集中」の次、「実行中」の前。文言の鍵は `mask.export.block.mask2dTarget`。

### 73.19. パノラマの 2D マスクの形の操作と、画面 ↔ 緯度・経度

段 4c の編集の画面が使う、形の操作と投影(純粋な関数。画面にも main にも依らない)。値は `[緯度, 経度]`(度)で、lat/lon の決まりは core の `Mask2d` と同じ(パノラマの局所で d = (cos lat cos lon, cos lat sin lon, sin lat)、正距円筒の経度 = 180 − x/W·360)。式は bundle-editor の `placement.ts`・`handles.ts`・`mask-ops.ts`・`pano-mask-raster.ts`・`mask-list.ts` から写し(import はしない)、次の 3 点だけ変える: 経度をドラッグの間ずっと連続の値で読む、矩形の隅・辺は反対側から 0.2° で止まる(反転しない)、中点の追加は 64 点を守る。

| ファイル | 中身 |
|---|---|
| `src/shared/mask-pano-shape.ts`(新規) | 形の操作(§73.19.1〜§73.19.3) |
| `src/renderer/view/pano-mask-project.ts`(新規) | 画面の px ↔ 緯度・経度(§73.19.4) |

#### 73.19.1. 矩形の作成とハンドル

- `lonDelta(from, to)`: 経度の差を短い弧で (−180°, 180°] に返す。ちょうど反対の向き(差が ±180°)は core の `wrapDelta` と同じく東(+180°)に取る(輪郭・中点・中心が、core の書き出しと同じ側を通る)。
- `rectFromCorners(a, b)`: 経度は a から b への短い弧(`lonDelta`)で読み、西の端を `lonMin`、東の端を `lonMax` にする(どちらも (−180, 180] に畳む)。±180° を跨げば `lonMin > lonMax`。緯度か経度の幅が 0.2° 未満(1e-9 の余裕を見る)なら `null`。
- `maskPanoHandles(shape)`: 矩形は隅 0..3 = (latMin,lonMin)・(latMin,lonMax)・(latMax,lonMax)・(latMax,lonMin)、続けて辺 0..3(辺 i は隅 i と i+1 の間)。多角形は頂点 0..n−1、続けて中点 0..n−1(中点 i は頂点 i と i+1 の間。i = n−1 は閉じる辺)。位置の経度は (−180, 180] に畳み、中点の経度は 2 つの頂点の短い弧の真ん中。

#### 73.19.2. ドラッグ

`dragMaskPano(start, handle, from, to)`。`start` は押した時点の形、`from` は押した位置、`to` は今の位置。**`to` の経度は `from` から連続の値**で、呼ぶ側が短い弧の差を足し続けて渡す(継ぎ目を越えても 360° 飛ばない)。差は `(to − from)` で読み、結果の経度は (−180, 180] に畳む。

- 矩形の隅・辺: `lonMin` から東へ続けた連続の経度で動かす。動く側が反対側から 0.2° 未満になる位置では 0.2° で止まる(緯度・経度とも。反転しない)。緯度は ±90° で止まる。連続の幅が 360° に届けば `{ rejected: 'lonSpan' }`。
- 矩形の `body`: 緯度は ±90° に収まる所で止め、経度は連続の差を足して畳む。
- 多角形の頂点: 押した位置の頂点に差を足す(緯度は ±90° で止める)。連続の経度で、隣り合う頂点(押した位置に最も近い 360° の倍数の写し)との差が 180° に届けば `lonSpan`。
- 多角形の中点: 頂点を足し(`inserted` = 足した頂点の番号 = 中点の番号 + 1)、足した頂点を頂点と同じに動かす。頂点が既に 64 なら `limit`。`lonSpan` は 2 つの隣との差で見る。
- 多角形の `body`: 緯度を ±90° に収まる所で止め、経度を畳む。
- 結果の形は `maskPanoProblem`(§73.18.2)で確かめ、問題があれば `{ rejected: 問題の符号 }`(蝶の形は `selfIntersect`、極を囲めば `pole`)。経度の巻きを変えない緯度の移動は極を囲む・囲まないを変えないので、`body` の `pole` は、動かす前から極を囲む形でだけ起きる。

#### 73.19.3. 頂点の除去・変換・輪郭・中心・名前

- `removeVertex(shape, index)`: 多角形の頂点を除く。3 点なら `{ rejected: 'tooFew' }`。矩形と、頂点の番号に無い `index`(範囲の外・整数でない)は形をそのまま返す。除いた形の確かめは呼ぶ側が `maskPanoProblem` で行い、問題(自己交差など)があれば除くのを断る(§73.21.3 の `removeSelected`)。
- `rectToPolygon(shape)`: 矩形を多角形にする。隅 0 を始めに隅 0..3 の順で並べ、core が多角形の辺を短い弧で読む(幅 180° 以上の矩形が補集合になる)のを避けるため、緯度の辺(隅 0→1、隅 2→3)を ceil(幅 ÷ 90°) 個に等分して途中の点を足し、どの辺も経度の差を 180° 未満にする(幅 90° 以下は 4 点のまま)。
- `outlineOf(shape)`: 閉じた線(始めの点で終わる)。1° ごとに折る(多角形の辺は短い弧、矩形は連続の経度で、経度の辺は `lonMin` から東へ)。
- `centerOf(shape)`: 矩形は緯度の真ん中と経度の真ん中(±180° を跨げば継ぎ目の側)、多角形は経度を core の `unwrapLongitudes` でほどいた平均(ちょうど 180° の差の向きも core と同じ)。
- `maskPanoDisplayName(index, name, t)`: 名前があればそれ、無ければ `t('mask.pano.defaultName', { n: index + 1 })`(ja 「パノラマのマスク {n}」・en 「Panorama mask {n}」)。
- `nextMaskPanoNumber(names, prefix)`: 前後の空白を除いた名前のどれとも `prefix + N` が重ならない最小の正の整数 N(スペースクリアの `nextHideName`(§62.28)と同じ規則。`shared` から `renderer` を読まないため、同じ 3 行をここに持つ)。

#### 73.19.4. 画面 ↔ 緯度・経度

- `screenToLatLon(cam, pano, x, y, w, h)`: `screenRayDir` のサイトの視線を、`pano.quaternion`(局所 → サイト、[w,x,y,z])の共役で局所へ回し、`latLonOf` で緯度・経度にする(`pano-surface.ts` と同じ共役)。
- `latLonToScreen(cam, pano, p, w, h)`: 緯度・経度の局所の方向を `quaternion` でサイトへ回し、視点から単位の距離の点を `projectToScreen` で写す(方向だけを使う)。奥行きが 1e-3 以下(カメラの後ろと、カメラの面に近い向き。px が桁外れに大きくなる)なら `null`。平行投影のカメラ(`orthoMpp` あり。方向だけでは位置が決まらない)も `null`。

### 73.20. パノラマの 2D マスクの置き方(状態機械)

新規 `src/renderer/view/pano-mask-tool.ts`。計測の `step()`(§13.9.1)と同じく、事象を受けて次の下書きと結果を返す純粋な関数 `stepPanoMaskTool(draft, event, last)`。時計も画面も読まない。

- 下書き `PanoMaskDraft`: 矩形は `before`(まだ置かない)・`corner`(1 つ目の隅 `first` を置いた)、多角形は置いた点の並び(0 点が始める前)。
- 事象 `PanoMaskToolEvent`: `click`(`at` は緯度・経度、`onFirst` は呼び手が画面の距離 `PANO_MASK_CLOSE_PX = 8` px 以内で決める、`time`・`x`・`y` はダブルクリックの判定)・`dblclick`・`key`(Enter・Backspace・Escape)・`panoChanged`。
- 結果: `{ draft, placed?, rejected?, quit?, discarded? }`。`rejected` のときは下書きを変えない。置き終えたら下書きは始めに戻る。
- 置く点の経度は (−180, 180] に畳む。多角形の辺は短い弧(core の規約)なので、置く途中に経度の幅は見ない。

#### 73.20.1. 矩形

1 回目のクリックで `corner`。2 回目で `rectFromCorners`(§73.19.1)の形を `placed` にする。幅が 0.2° 未満なら `rejected: 'tooSmall'` で `corner` のまま。Backspace は `before` へ戻す。

#### 73.20.2. 多角形

- クリックは点を足す。最後の点と同じ位置(ダブルクリックの 2 回目)は足さない。65 点目は `rejected: 'limit'`。足した並びが自己交差(経度をほどいて見る)なら `rejected: 'selfIntersect'`。極を囲む並びは足す途中では問わず、閉じる時に見る。
- 閉じるのは、3 点以上での `onFirst` のクリック・ダブルクリックの 2 回目(`last` から `DOUBLE_CLICK_MS`・`DOUBLE_CLICK_PX`(`measure-tool.ts` のもの)以内)・`dblclick`・Enter。3 点に満たなければ何もしない(点も足さない)。閉じる時に `maskPanoProblem`(§73.18.2)で確かめ、極を囲めば `rejected: 'pole'` で閉じない。
- Backspace は最後の点を消し、0 点で始める前に戻る。

#### 73.20.3. Esc・パノラマの切り替え

Esc は下書きを捨てて `quit`(道具を外す)。`panoChanged` は点があれば下書きを捨てて `discarded`、点が無ければ何も起きない。

### 73.21. パノラマの 2D マスクのセッション

新規 `src/renderer/services/mask-pano-session.ts`(`MaskPanoSession`)と、`MaskService` の入口。セッションの状態は signal で持ち、スペースクリアの「よそのセッション」(§62.28.7)を満たすので、スペースクリア・マスクの 3D の区画のセッションと同時に 1 つで、§62.4.9 の終わる契機(計測を始める・道具を選ぶ・サイトの切り替え・閉じる・インスタンスの切り替え)で保存せずに終わる。操作パネルの中身(`body`)は `MaskServiceDeps.panoBody` で渡す(無ければ null で宿は何も置かない)。

| 名前 | 中身 |
|---|---|
| `kind` | `'create'`・`'edit'`。題は `mask.pano.titleCreate`・`mask.pano.titleEdit` |
| `start: MaskPanoStart` | 始めたときの値(`id`・`tool`・`name`・`shape`・`panorama`・`imageId`)。保存で「触っていない」を見分ける |
| `imageId` | 描く先。追加は null で、1 つ目の点を受けたときに今のパノラマで決め、点が無くなれば null に戻す。編集は読んだパノラマ |
| `draft: PanoMaskDraft` | 置いている途中の下書き(§73.20) |
| `shape: Mask2dShape \| null` | 置いた形(置く前は null) |
| `mode` | `'move'`・`'shape'`(既定)・`'attributes'`。置いた後だけ替わる。替えると選んだ頂点を外す |
| `name`・`panorama`・`selected` | 名前の欄・処理の欄・選んだ頂点 |
| `notice` | `MaskPanoProblem`・`'panoChanged'`・`'saveFailed'`・null |
| `away` | computed: 置いた後で、今のパノラマ(パノラマの表示でなければ null)が `imageId` でない |
| `saveBlock` | `'notPlaced'`(形が無い)・`'invalid'`(形が `start.shape` と別の物で `maskPanoProblem` が問題を返す。読んだ形のままなら見ない。§73.18.3)・`nameIssue`(スペースクリアと同じ、前後の空白を除いて 1〜100 文字)・null |

#### 73.21.1. 始め方(`MaskService`)

- `startPanoCreate(kind: 'rect' | 'polygon'): boolean`: `canEdit()` が偽か、パノラマの表示でない(`pano.kind() !== 'pano'` か `current()` が null)なら偽。名前は `mask.pano.defaultName` の N に `nextMaskPanoNumber`(§73.19.3)を当てた値。並べる名前は各マスクの表示の名前(`maskPanoDisplayName`。名前の無いマスクは一覧の順の「パノラマのマスク N」)で、接頭は N を空にした文。処理は core の `newMaskPanorama()`。
- `startPanoEdit(id): Promise<boolean>`: 見つからない・`imageId` が null・`canEdit()` が偽なら偽。描く先が今のパノラマでなければ、`PanoViewService.open(imageId, { target })` で移って形の中心(`centerOf`)を向く(`target` は `latLonTarget(pano, center)`: 撮影位置から局所の方向へ 1 m の点)。開けなければ偽。開く間に読み直した・マスクが替わった・始められなくなったら偽。名前の欄は表示の名前。
- どちらも `hide.startForeign(session)` が真のときだけ `panoSession` に入れる。
- `canEdit()` は `hide.canStart()` を読むので、よそのセッションの間はマスクの 3D の「追加」・行の編集も押せない。`exportBlock` はよそのセッションの間も `'editing'`。`reload()`・`reset()` はよそのセッションの間はしない。`follow()` はセッションを `cancel()` で終える。

#### 73.21.2. 置き方とパノラマの移り

- `input(event)`: 置く前・置いている途中だけ受ける(置いた後・保存を待つ間は捨てる)。パノラマの表示でないときのクリックは捨てる。描く先と違うパノラマのクリックは、先に `panoChanged()` を当ててから受ける(移りの effect より先にクリックが届いたとき)。そのクリックで新しい 1 点目を置いても、`panoChanged()` が出した `'panoChanged'` の知らせは下ろさない(effect が先に届いたときと同じく、次の操作で下ろす)。`stepPanoMaskTool`(§73.20)へ渡す `last` はセッションが持ち、受けたクリックで入れ、受けなかったクリック・キー・置き終えた後は消す。
- 結果: `quit`(Esc)は `cancel()`。`rejected` は `notice` にその理由(下書きは変えない)。`placed` は `shape` に入れてモードを `'shape'`、知らせを消す。下書きが替われば知らせを消し、描く先を決める・外す。
- `panoChanged()`(`MaskService.panoMoved()` から。app.config.ts の effect が `PanoViewService.kind`・`current` の替わりで呼ぶ): 置いている途中で今のパノラマが描く先でなければ、`panoChanged` の事象で点を捨て、描く先を null にし、捨てた点があれば `notice` を `'panoChanged'` にする。同じパノラマのままなら何もしない。置いた後は何もしない(`away` が追随する)。
- `view()`(題のダブルクリック・「そのパノラマへ戻る」): 置いた後なら、描く先のパノラマへ移って形の中心を向く。

#### 73.21.3. 整える・保存・終わり方

- `setShape(shape, notice?)`(持ち手が `dragMaskPano` で受け付けた形。置く前は受けない)・`reject(problem)`・`selectVertex`・`removeSelected()`(多角形の形状編集で選んだ頂点。`removeVertex` が `tooFew` なら知らせだけ。除いた形が `maskPanoProblem` に掛かる(凹んだ多角形で自己交差になるなど)なら除くのを断り、その問題を `notice` にして形と選んだ頂点をそのままにする)・`toPolygon()`(矩形を `rectToPolygon`)・`setName`・`setPanorama(patch)`(`patchMaskPanorama` の規則。§73.4.4)。
- `save()`: `saveBlock` が null のときだけ `MaskService` の保存を呼び、応えを待つ間の 2 度目と操作は捨てる。真なら終える。偽・失敗(reject は `console.error` に `maskPanoSaveFailed`)なら `notice` を `'saveFailed'` にしてセッションを続ける(もう一度押せる)。
- 保存の中身(`MaskService`): 追加は `newId()` の id で `{ id, name: 名前の前後の空白を除いた値, shape, panorama }` を描く先の `imageId` と一緒に末尾へ足す。編集は同じ id の行を、読んだ値(知らない項目を含む)に変えた項目だけを当てて置き換える。名前は欄が始めの値(表示の名前)と、前後の空白を除いて違うときだけ書く(名前の無いマスクに、触らずに、または空白だけを足して名前を書かない)。形は `start.shape` と別の物のときだけ当てる。処理は始めの値から変わった項目だけを読んだ値へ当てる(`patchChanged`)。`imageId` は読んだ値。列は書き始めるときの保存した値から作る(`savePano` に関数で渡す。§73.18.5)。その時に対象が消えていれば書かずに `MaskService.notice` を `saveFailed` にして偽。
- `cancel()`: 保存せずに終える。終えると `panoSession` を null にし、`hide.endForeign` を呼ぶ。

#### 73.21.4. `effectiveMasks2d`

保存した `masks2d` に、セッションの置いた後の形と処理を当てた列。追加は `MASK_PANO_DRAFT_ID`(`'sv-mask-pano-draft'`)の行を描く先の `imageId` で末尾に足し、編集は同じ id の行の形・処理を替える(名前は当てない)。セッションが無い・置く前なら `masks2d` と同じ参照。パノラマのプレビュー(`mask-preview.service.ts`。§73.18.4)はこの列から今のパノラマの分を添える(400 ms 静かになったら出し直すのは今のまま)。プレビューを頼む条件の「区画を開いている、または編集のセッションの間」(§73.14.4)の後者に `panoSession() !== null` を足す(`MaskService.editing` は 3D の区画の客のままにして、ほかの読み手を変えない)。塗りの層も後のタスクがこの列を読む。

#### 73.21.5. 宿

`HideForeignSession` の `section` は `'mask'`。マスクの区画(`mask-panel.ts`)は、埋め込みの姿で `foreign()?.section === 'mask'` のとき埋め込みの枠を出し、題を `title()` にする。浮いた窓・中身の置き方は §62.28.7。

#### 73.21.6. 単体試験

test-unit/mask-7.yml の UT-9661〜UT-9676。

| ID | 対象 | 方法 |
|---|---|---|
| UT-9661・UT-9662 | `HideVolumeService` のよそのセッションの枠と終わる契機(§62.28.7) | 実物の `HideVolumeService` |
| UT-9663〜UT-9670 | 始め方・排他・置き方・パノラマの移り・`saveBlock`・保存・`effectiveMasks2d`・`startPanoEdit`・形状編集(§73.21.1〜§73.21.4) | 実物の `HideVolumeService` と `MaskService`、作り物の bridge とパノラマの表示 |
| UT-9671〜UT-9673 | 宿(§73.21.5・§62.28.7) | 部品を偽の注入で作る・原文の照合 |
| UT-9674 | プレビューの読む列(§73.21.4) | 原文の照合 |
| UT-9675 | プレビューを頼む条件にパノラマのマスクのセッション(§73.21.4) | 作り物の MaskService の上の `MaskPreviewService` |
| UT-9676 | `busySession` と、それを読む「描画を編集」・パノラマの右クリックのメニュー(§62.28.7) | 実物の `HideVolumeService` と原文の照合 |

### 73.22. パノラマの 2D マスクの操作パネル

新規 `src/renderer/app/mask-pano-ops.ts`(`MaskPanoOps`、セレクタ `sv-mask-pano-ops`)。`HideForeignSession.body`(§73.21.5)として宿の `sv-hide-foreign-body` が置き、`app.config.ts` が `MaskService` の `panoBody` に渡す。状態は `MaskService.panoSession()` を読み、操作は `MaskPanoSession` の口を呼ぶ。見た目の class と値はスペースクリアの操作パネル(§62.20)と同じで、新しい色・大きさを足さない(`hide-volume-ops-panel.ts` が `HIDE_OPS_PANEL_CSS` として出す CSS をそのまま使う)。

上から次を並べる。並び(モードの欄・案内文・形の欄・知らせの行・[キャンセル][保存])はスペースクリアの操作パネルの並び(機能設計 §62.4.2)に従う。属性の欄はモードの欄の直下、away は形の欄の直下に置く。

| 欄 | 中身 |
|---|---|
| モードの欄 | `HIDE_MODE_SHORTCUTS`(移動・回転・再配置・形状編集・属性編集)・`HIDE_MODE_ICONS`・`HIDE_MODE_LABEL_KEYS` をそのまま使う。欄は 3D モデル・スペースクリアと共有の部品 `sv-mode-shortcuts`(§14.14.7。▲▼・すべて表示・ホイール)に `shortcuts()`(`ModeShortcutItem` の並び)と欄の覚え `shortcutMemory`(`ModeShortcutsMemory`。すべて表示・見せる行)を渡す(`testIdPrefix="mask-pano-mode"`)。置く前は 5 つとも押せず、理由「形を置くと選べます」(`hideVolume.editor.reason.notPlaced`)。置いた後は回転・再配置(`MASK_PANO_UNUSABLE_MODES`)だけが押せず、理由「パノラマのマスクでは使えません」(`mask.pano.modeUnusable`)。押せないボタンは `aria-disabled` で描き、理由は各ボタンのツールチップ。押下(部品の `pick`)は押せるときだけ `setMode` へ渡す |
| 属性の欄(属性編集のときだけ) | 名前(`hideVolume.editor.nameLabel`。空・100 字超の誤りは `nameIssue` の文言を欄の下に出す)と、パノラマの処理(共有の `sv-mask-panorama-process`)。方式は `MASK_PANO_METHODS`(ぼかす・モザイク・べた塗り。なし を出さない)。点群の処理と「写るパノラマ」の一覧は持たない。変えた項目は `session.setPanorama` へ渡す |
| 案内文 | `maskPanoGuideKey(placed, draft().kind)`: 置く前の矩形 `mask.pano.guide.rect`・置く前の多角形 `mask.pano.guide.polygon`・置いた後 `mask.pano.guide.placed` |
| 形の欄 | 矩形で形状編集のとき「領域をポリゴンにする」(`toPolygon`。押すと 4 点の多角形)。多角形で形状編集のとき「選んだ点を削除」(`removeSelected`)。押せない理由は `deletePointReasonKey(選んだ点, 頂点の数)`(点を選ぶ・3 点) |
| away | `session.away()` が真のとき、「このマスクは別のパノラマにあります」と[そのパノラマへ戻る](`session.view()`。描く先のパノラマを開く) |
| 知らせの行 | `session.notice()` を `MASK_PANO_NOTICE_KEYS`(`mask.pano.notice.*`。`selfIntersect`・`pole`・`limit`・`tooFew`・`tooSmall`・`lonSpan`・`panoChanged`・`saveFailed`)の文言にして出す |
| [キャンセル][保存] | スペースクリアの `.save-row` と同じ。[保存]は `saveBlock` が null でないとき `aria-disabled` で、理由(`MASK_PANO_SAVE_BLOCK_KEYS`)を `svTooltip` と `aria-describedby` に出す。理由の順は置く前 → 形(`hideVolume.editor.reason.invalidShape`)→ 名前(§73.21.3 の `saveBlock` の順) |

押せない操作のハンドラは先頭で捨てる(`aria-disabled` は押下を止めない)。モードの欄の 1 行の数は、共有の部品が並べる箱の幅を `ResizeObserver` で測って決める(宿の幅はこの部品の要素 `hostEl` を `panel` に渡す)。

パノラマの処理の欄の共有(`src/renderer/app/mask-panorama-process.ts`、`MaskPanoramaProcess`、セレクタ `sv-mask-panorama-process`): 3D のマスクの属性の欄(`mask-attributes.ts`。§73.5.4)にあった パノラマの方式のボタン・強さのスライダー(ぼかす・モザイク)・色の見本と任意の色(べた塗り)を切り出した部品。入力は `value`(`VolumePanorama`)と `methods`(出す方式。既定は `MASK_PANORAMA_METHODS` の 4 つ)、出力は `patch`(変えた項目だけ)。`data-testid`・class・見た目は切り出す前と同じで、CSS は `MASK_PROCESS_CSS` を 3D の属性の欄(点群の処理の欄が使う)と共有する。文字は `.process` が 12 px に決める(3D の属性の欄 `.mask-attributes` と同じ。パノラマのマスクの操作パネルの 13 px の中に置いても 3D と同じ大きさ)。3D の属性の欄は `[value]="d.panorama" [methods]="panoramaMethods" (patch)="mask.setPanorama($event)"` で使う。

#### 73.22.1. 単体試験

test-unit/mask-7.yml の UT-9677〜UT-9682。`test/renderer/app/mask-pano-ops.test.ts`(本物の `MaskPanoSession` と作り物の `MaskService`・`I18nService` の上で、部品を TestBed なしで作る。テンプレートと CSS は原文で見る)。切り出しに伴い、`test/renderer/app/mask-attributes.test.ts` の UT-9431・UT-9432(パノラマの処理の欄の試験)は、共有の部品を読む形に書き直した(値の入力を作り物の signal に替える派生で読む)。

| ID | 対象 |
|---|---|
| UT-9677 | モードの欄(並び・押せない理由・押下)と、`app.config.ts` の `panoBody` |
| UT-9678 | 案内文の鍵・知らせの文言(日・英) |
| UT-9679 | 形の欄(領域をポリゴンにする・選んだ点を削除) |
| UT-9680 | 属性編集(名前・方式 3 つ・共有の部品の結び付け) |
| UT-9681 | away の表示と[そのパノラマへ戻る] |
| UT-9682 | [保存]の押せない理由の順・[キャンセル][保存]の行・CSS をスペースクリアと共有すること |

### 73.23. 写真の上の見せ方と入力

パノラマの表示の上に、今のパノラマに付いたマスクの輪郭・置いている途中の線・ハンドル・塗りを出し、ポインタとキーをセッション(§73.21)へ渡す。設計 §5.11 の「置き方」「整える」「画面での見せ方」の画面の側。

| ファイル | 中身 |
|---|---|
| `src/renderer/view/pano-mask-input.ts`(新規) | `PanoMaskInput`(`PointerClaim & { active() }`)と層へ渡す状態の組み立て(`layerState`)・`maskPanoContains` |
| `src/renderer/view/pano-mask-layer.ts`(新規) | `PanoMaskLayer`(three の層)・`panoMaskLines`・`panoMaskFillPixels` |
| `src/renderer/view/site-view-controller.ts` | `usePanoMask(input)`・`panoMask`(口だけ) |
| `src/renderer/view/pano-view-controller.ts` | 層の置き場(`maskLayer`)・拡大鏡を出す条件(`#toolCursor`)・置いている間のクリック・ダブルクリック・Escape・Enter の振り分け(配線だけ) |
| `src/renderer/services/mask-preview.service.ts` | `panoMaskFill`(塗りを出す条件) |
| `src/renderer/app/viewport.ts` | `#startPanoMask`(持ち手と層を載せる配線) |
| `src/shared/mask-pano-shape.ts` | `lonDelta`・`splitEdge` を外へ出す(持ち手と層が使う。中身は変えない) |
| `src/renderer/view/pano-overlay.ts` | 面のシェーダ・`geometryOf`・`textureOf` を外へ出す(層の塗りが使う。4b の重ね表示の動きは変えない) |

#### 73.23.1. 載せ方(`Viewport.#startPanoMask`)

- `#startMeasureGizmo` の後に呼ぶ。`PanoMaskInput` を作り、`controller.usePanoMask(input)` で載せる(後から載せるので、パノラマの表示の持ち手の列の先頭。計測のギズモ・スペースクリアより先に問う)。
- 持ち手の deps: `session` は `MaskService.panoSession()`、`pano` は `PanoViewController.current`、`camera` は `controller.navigator.camera`、`size` は `controller.viewSize()`。
- `engine.beforeEachRender` で、`input.frame()`(溜めたドラッグを当てる)の後に `pano.maskLayer.update(input.layerState({ masks: effectiveMasks2d(), outlined, hoverId, fill: panoMaskFill() }))` を呼ぶ。`PanoViewController` の `beforeEachRender`(層を置く)はこれより先に載っているので、置いてから中身を渡す。
- セッションの `draft`・`shape`・`mode`・`selected`・`away`、`effectiveMasks2d`・`outlined`・`hoverId`・`panoMaskFill` の替わりで描き直しを頼む(effect)。外すときに effect も捨てる。

#### 73.23.2. 置く前と置いている間

- `active()`: セッションがあり、置く前・置いている間(`shape()` が null)で、パノラマの表示の間。`SiteViewController.panoMask` がこれを返し、`PanoViewController` が次に使う:
  - 押下は取らない(`down` は偽。押した位置を覚える)。見回しはそのまま。
  - 3 px 以内(`CLICK_MOVE_PX`)で離した左の素の押下は、計測・印・3D モデル・面・POI のクリックより先に `panoMask.click` へ渡す(印の上でも点を置く。計測の道具と同じ扱い)。`click` は押した位置から 3 px を越えて離れた位置の知らせを捨て、`MaskPanoSession.input({ type: 'click', at, onFirst, time, x, y })` を渡す。`at` は `screenToLatLon`、`onFirst` は多角形の最初の点の画面の位置(`latLonToScreen`)から `PANO_MASK_CLOSE_PX`(8 px)以内。ダブルクリックの判定はセッションの `#last`(§73.21.2)。
  - dblclick は `PanoViewController` が持ち手の列より先に `panoMask.dblclick` を問い、真なら POI へ移らない。置く前・置いている間は `{ type: 'dblclick' }` を渡して真。クリックで置き終えた(ダブルクリックの 2 回目・最初の点)直後の dblclick も 1 回だけ真で捨てる(置き終えると `active()` が偽になり、POI へ移ってしまうため。次の押下で忘れる)。
  - Escape(ほかの持ち手が取った押下が無いとき、ドラッグの取り消し・メニュー・計測より先。置いている間はメニューを開けない。§62.28.7)・Enter(計測の前)・Backspace(持ち手の列)は `{ type: 'key' }` で渡して真を返す(Escape はセッションを閉じる。§73.20)。Delete は受けない。
  - 拡大鏡を出す(`#toolCursor()` = 計測の道具を選んでいる、または `panoMask.active()`)。印のホバーは今のまま(計測の道具の間だけ抑える)。
- `hover` でカーソルの画面の位置を覚え、置いている間は描き直しを頼む。

#### 73.23.3. 置いた後(整える)

- `away` の間・パノラマの表示でないとき・左の素の押下でないときは取らない。
- 形状編集のモード: `maskPanoHandles` の画面の位置で、頂点・隅 → 辺の中点 の順に `PANO_MASK_HIT_PX`(12 px。`HIDE_HANDLE_HIT_PX` と同じ)以内の最も近いハンドルを取る。頂点の押下はその頂点を選ぶ。
- 移動のモード: 押した位置の緯度・経度が形の中(core の `mask2dContains`。`maskPanoContains`)なら `body` を取る。属性編集のモードは取らない。
- 当たらない押下は取らない(見回し・印のクリックのまま)。
- ドラッグ: 押した時点の形(`start`)と位置(`from`)を持つ。移動ごとに `to` の経度へ前の位置からの短い弧の差(`lonDelta`)を足し続け、描き直しを頼む。`frame()` が溜まった移動を 1 回だけ `dragMaskPano(start, handle, from, to)` で当てる(描画のフレームごとに高々 1 回)。受けた形は `setShape`、断られたら `reject(理由)`(形は最後に受けたまま)。離すときは残りを当て、中点のドラッグで足した頂点を選ぶ。
- 取り消し: ドラッグ中の Escape(`key('Escape')` が真。`PanoViewController` は `dragging` の持ち手の `cancel` を先に呼ぶ)と pointercancel(`cancel`)は、押した時点の形へ戻す(`setShape(start)`。読んだ形の参照に戻るので「触っていない」も戻る)。
- Delete / Backspace: 形状編集の多角形で頂点を選んでいるとき `removeSelected()` で真。ほかは偽。ドラッグの間は偽(ドラッグは押した時点の形へ当て直すので、消した頂点が黙って戻るため)。
- ドラッグは押した時のセッションを持ち、`frame`・`up`・`cancel`・`dragging` で今のセッション(`deps.session()`)がそれでなければ(閉じた・替わった)、何も当てずにドラッグを捨てる。

#### 73.23.4. 層へ渡す状態(`layerState`)

```ts
interface PanoMaskLayerState {
  pano: ViewPano | null;
  masks: readonly { id; shape: Mask2dShape; editing; outlined; hover }[];
  draft: { kind: 'rect' | 'polygon'; points: readonly Point2[]; cursor: Point2 | null; invalid: boolean; closable: boolean } | null;
  handles: readonly { at: Point2; selected: boolean; kind: MaskPanoHandle['kind'] }[];
  fill: boolean;
}
```

- パノラマの表示でなければ全部空(`pano: null`)。
- `masks`: `effectiveMasks2d` のうち `imageId` が今のパノラマのもの。`editing` はセッションの置いた後(away でない)のマスク(編集は `start.id`、追加は `MASK_PANO_DRAFT_ID`)。`outlined`・`hover` は `MaskService.outlined`・`hoverId`(3D の区画と同じ集合。§73.6.1)。
- `draft`(置いている途中で、描く先が無いか今のパノラマのとき): 矩形の 1 つ目の隅の後は `kind: 'rect'`・`points: [隅]`、多角形は置いた点。`cursor` はカーソルの緯度・経度(canvas の外は null)。`closable` は多角形の 3 点以上でカーソルが最初の点の 8 px 以内。`invalid` はカーソルの位置でクリックしたら断られるか(`stepPanoMaskTool` を前のクリック無しで試す)。点が無ければ null。
- `handles`: 置いている間は置いた点(最初の点は `closable` のとき選んだ見た目)。置いた後の形状編集は `maskPanoHandles`(選んだ頂点は `selected`)。移動・属性編集・away は空。計画(Task 6)の型に、`draft.kind`(矩形の破線を描く)と `draft.closable`(最初の点を大きく出す)を足した。

#### 73.23.5. 層(`PanoMaskLayer`)

- 置き方は `PanoOverlay`(§73.15.4)と同じ: 群 `sv-mask-pano-layer` をパノラマの向き(`setPano`、`update` が `state.pano.quaternion` の替わりで当てる)で回し、`PanoViewController` が描くたびに `place(視点, (near + far) / 2)` で写真の球の半径の 0.9 倍に置く。線と塗りは群の子で、局所の方向 d = (cos lat cos lon, cos lat sin lon, sin lat) の単位球の上。奥行きと比べず書かない(写真そのものに付く)。
- 輪郭(`panoMaskLines`): `outlined`・`hover`・`editing` のどれかのマスクだけ(行の目が切のマスクは出さない。編集中は出す)。線は `outlineOf`(1° の折り)。見た目は 3D の区画の輪郭の層と同じ: ほかは橙 `MASK_OUTLINE_COLOR`(`0xff8c1a`。`view/hide-volume.ts` の 1 つの定数を viewport.ts の 3D の区画の輪郭の層と共有する)で `HIDE_OUTLINE_PX`(1.5 px)、ホバーはマゼンタ `HIDE_OUTLINE_HOVER_COLOR` で最後に描く、編集中は橙で `HIDE_PREVIEW_PX.bottom`(4 px)。
- 置いている線: 多角形の置いた辺を橙の 4 px の実線(`draft`)、最後の点 → カーソル と(2 点以上で)カーソル → 最初の点 を 1.5 px の破線(`draft-cursor`)。矩形は 1 つ目の隅とカーソルを対角とする 4 辺の破線(経度は短い方の弧)。辺は `splitEdge` で 1° ごとに折る。`invalid` なら破線を赤 `PANO_MASK_INVALID_COLOR`(`0xff0000`)にする。破線の刻みは局所の単位球で 0.02・0.015(`PANO_MASK_DASH`)。線は `LineSegments2`(画面 px の太さ。`resolution` は描く面の大きさ)で、描く順は塗りの後の −8。
- 線は中身(線の列の JSON)が前と同じなら作り直さない。
- ハンドル: スペースクリアのハンドルの層(`HideHandleLayer`。§62.19)をそのまま使い、群の名前だけ `sv-mask-pano-handles` に替える(スペースクリアの試験の口と取り違えない)。頂点・隅は `vertex`・`corner`、辺の中点は `mid` で、色・大きさ(16 px・中点は薄く・選んだものは 24 px の白の縁と赤)はスペースクリアと同じ。位置は群の局所の方向をサイトの座標へ写した点(写真の球の内側)。垂直変形・回転の取っ手と頂点の印は出さない。

#### 73.23.6. 塗り

- 出す条件は `MaskPreviewService.panoMaskFill`: 4b の重ね表示の入切(設定 `panels.mask.overlay`)と同じ条件(`overlayActive`: ヘルパーに頼めて、入切が入、パノラマの表示)。
- `panoMaskFillPixels(masks, 1024, 512)`: 正距円筒の画素の中心(core の `equirectPixelLatLon` と同じ式)が core の `mask2dContains`(`normalizeMask2dShape` で正規化した形。読めない形は塗らない)で中なら塗る。編集中は `MASK_OVERLAY_EDITING_RGB`(橙)、ほかは `MASK_OVERLAY_OTHER_RGB`(青)、濃さ `MASK_OVERLAY_ALPHA.visible`(0.35)。重なった所は先に塗った方で、編集中を先に塗る。形の外接の範囲(経度は −360°・0・+360° の写しで見る)の外の画素は確かめない。輪郭の目が切のマスクも塗る(当たる範囲は全部)。
- 面は `equirectSurface()`(§73.15.4)の球に貼り、`pano-overlay.ts` が出す `geometryOf`・`textureOf`・`PANO_OVERLAY_VERTEX`・`PANO_OVERLAY_FRAGMENT`(4b の重ね表示と同じ物。色空間を変えない)・`PANO_OVERLAY_RENDER_ORDER`(−9)・深度を比べず書かない。マスクの id・形・編集中が前と同じなら作り直さない(ドラッグの間は描くたびに高々 1 回)。

#### 73.23.7. 単体試験

test-unit/mask-8.yml の UT-9683〜UT-9697。

| ID | 対象 | 方法 |
|---|---|---|
| UT-9683〜UT-9690・UT-9697 | `PanoMaskInput`(§73.23.2〜§73.23.4) | 本物の `MaskPanoSession`(作り物の deps)。画面の px は `latLonToScreen` |
| UT-9691〜UT-9693 | `PanoMaskLayer`・`panoMaskFillPixels`(§73.23.5・§73.23.6) | WebGL を持たない `Scene`。輪郭は `outlineOf` を四元数で回した点、塗りは core の `mask2dContains` |
| UT-9694 | `SiteViewController.usePanoMask`(§73.23.2) | 作り物の持ち手 |
| UT-9695 | `MaskPreviewService.panoMaskFill`(§73.23.6) | 作り物の MaskService の上の `MaskPreviewService` |
| UT-9696 | `PanoViewController`・`Viewport` の配線(§73.23.1・§73.23.2) | 原文の照合 |
