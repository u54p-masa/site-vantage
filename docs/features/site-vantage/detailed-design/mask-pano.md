<!-- detailed-design.md のパーツ(§73 マスクの続き 5。§73.18 パノラマの 2D マスクのデータの通り道(統合の手順 4c))。節番号(§)は通し番号。§73.12〜§73.13 は mask-preview.md、§73.14〜§73.16 は mask-preview-2.md、§73.17 は mask-preview-3.md。目次: ../detailed-design.md -->

### 73.18. パノラマの 2D マスクのデータの通り道

段 4c(統合の手順 4。設計 `docs/integration-step4-design.md` §5.11)のうち、パノラマのマスク(core の `Mask2d`。以下「2D のマスク」)を main とレンダラの間でやり取りする部分。読む・保存する・プレビューに渡す。描く画面と編集のセッションは後のタスクが持つ。

| ファイル | 中身 |
|---|---|
| `src/shared/mask-pano.ts`(新規) | IPC の型(`MaskPanoView`・`MaskPanoSave`・`MaskPanoPreview`)・上限・断りの符号・形の確かめ(`maskPanoProblem`)・処理の確かめ(`isMaskPanoPanorama`)。main とレンダラが同じものを使う |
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
- `checkedPanoMasks` が、配列で `MASK_MAX_MASKS2D` 件まで・`id` が文字列で重ならない・`maskPanoProblem` が `null`・`isMaskPanoPanorama` を確かめ、1 つでも外れれば `invalidArgument`(ホストを起こさない)。通ったものに、地点の `{ dataset, index }` を `target` として付けてヘルパーへ渡す。添えられた `target` は受け取らない(別の地点へ当てられない)。
- 区画(方式「なし」を除く)も 2D のマスクも無ければ、ヘルパーを起こさず `changed: 0`(今までどおり)。
- レンダラ(`MaskPreviewService`)は、`MaskService.masks2d` のうち `imageId` が今のパノラマで、`maskPanoProblem` が `null` のものを `{ id, shape, panorama }` にして添える。頼みの鍵(`PanoKey`)に含め、内容が替われば 400 ms の待ちを始め直す。形と処理(`isMaskPanoPanorama`)の確かめを通らない保存済みのマスクは添えない(main が頼み全体を断るため)。この段階の源は保存済みの値で、編集のセッションの途中の形は後のタスクが足す。

#### 73.18.5. `MaskService`(レンダラ)

- `masks2d: Signal<readonly MaskPanoView[]>`。`mask:load` の `ready` で入り、書き込みの成功で送った列に替わる。`masks2dCount` は `masks2d().length`。区画の下の 2D の件数の行は、後のタスクが替えるまで今の文のまま。
- `savePano(next: readonly MaskPanoSave[], volumes?: readonly Volume[]): Promise<boolean>`。`volumes` を省けば今の保存済みの区画。区画と 2D のマスクを 1 回の `mask:save` で書く(書き込みは今までの待ち行列に並ぶ)。失敗(断られた・書けない)は `notice` に `saveFailed` を入れて偽。成功で `volumes`・`masks2d` を替える(読んだ id の `imageId` は前の値を保つ。main は読んだ `target` を使うため)。書き出しの間は偽。
- 区画だけの保存(追加・編集・削除)は、2D のマスクを書き始めるときの値のまま書き戻す。
- `exportBlock` に `'mask2dTarget'`(`imageId === null` のマスクがある)。「空」「編集中」の次、「実行中」の前。文言の鍵は `mask.export.block.mask2dTarget`。
