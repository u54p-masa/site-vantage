<!-- detailed-design.md のパーツ(§73 マスクの続き 3。§73.14 のパノラマのプレビュー・§73.15 の当たる範囲の重ね表示・§73.16 の点群のプレビュー(統合の手順 4b))。節番号(§)は通し番号。§73.12〜§73.13 は mask-preview.md、§73.17 は mask-preview-3.md。目次: ../detailed-design.md -->

### 73.14. パノラマのプレビュー(正距円筒・キューブ)

区画の処理(ぼかし・モザイク・べた塗り)を、書き出しと同じ計算で今のパノラマに当てて見せる(統合の設計 §5.7、機能設計 §73.9)。ヘルパーの `preview` が返す一番細かい段のタイル(変わる所だけ)を、main が今の地点の分だけ覚え、`viewer:pano-image` の応えに `patches` として添える。レンダラは貼り合わせた土台の上に、見せている段のタイルの大きさへ縮めて描く(レンダラは貼り合わせた後のタイルを持たないため。統合の計画の決めた値)。キューブの型のパノラマは、main のパノラマの worker が一番細かい段のタイルを差し替えてから正距円筒の JPEG に直す(応えに `patches` は添えない。§73.14.5)。

| ファイル | 中身 |
|---|---|
| `src/main/mask/service-backend.ts` | `preview`・`previewClear`・`panoPatches`、`registerMaskServiceIpc` の 2 本(§73.14.1) |
| `src/shared/mask-service-api.ts`・`bridge-api.ts`・`src/preload/preload.ts` | `MaskPreviewResult`、チャネル `maskPreview`・`maskPreviewClear` と橋の口(§73.14.1) |
| `src/shared/viewer-api.ts`・`src/main/viewer/viewer-service.ts`・`src/main/main.ts` | `ViewPanoPatch`・`ViewPanoImage` の `patches?`、`ViewerServiceDeps.panoPatches`(§73.14.2) |
| `src/main/ai/nvr.ts`・`src/main/ai/pano-protocol.ts`・`src/main/viewer/viewer-service.ts` | `LevelReplacement`・`readNvrLevel` の差し替え・`decodeLevel` の `replace`、`viewPano` の `replace?`、`#cubemapImage`・`#decode`(§73.14.5) |
| `src/renderer/view/pano-patches.ts`(新規)・`src/renderer/app.config.ts` | `drawPanoPatches`・`panoTileMime`、`decodePanoImage` から呼ぶ(§73.14.3) |
| `src/renderer/services/pano-view.service.ts`・`mask.service.ts`・`mask-preview.service.ts` | `refreshImage`、`effectiveVolumes`・`sameMaskVolumes`、プレビューの頼み(§73.14.4) |
| `src/renderer/app/mask-panel.ts`・`src/shared/test-probe.ts`・`src/renderer/app/viewport.ts`・i18n | 入切の行と待ちの印、`MaskProbe.panoPreview`(§73.14.4) |

#### 73.14.1. main の覚え(`MaskServiceBackend.preview`)

```ts
backend.preview(handle, imageId, volumes): Promise<{ changed: number }>   // changed は変わるタイルの数
backend.previewClear(handle): Promise<null>
backend.panoPatches(handle, imageId): readonly ViewPanoPatch[] | null      // ViewerService が読む
// チャネル mask:preview(handle, imageId, volumes)・mask:preview-clear(handle)。橋の口 maskPreview・maskPreviewClear
```

1. 守り: `imageId` が 0 以上の安全な整数でない・今の bundle の地点(`MaskBundle.panos`)に無い、区画が配列でない・`MASK_MAX_VOLUMES` を越える・`extras(handle)` が null は `invalidArgument`。区画は全部 `checkedVolumeKey`(§73.12.5)を通す(パノラマの方式が「なし」の区画も確かめる)。bundle でなければ `unsupported`、handle 違いは `invalidArgument`。どれもホストを作らない(UT-9551)。区画と 2D のマスクの確かめで断ったときは、その地点の前の覚えを捨ててから断る(ヘルパーの失敗と同じく、失敗の印の横に前の結果を残さない。同じ地点の頼みを待っていれば取り消す(後から届く前の結果を覚え直さない)。別の地点の断りでは覚えも待っている頼みも残す。UT-10008 a・c)。`host.preview` が同期に投げても、今の頼みを残さずに `invalid`(UT-10008 b)。
2. 書き出しの間は、ヘルパーへ送らずに `aborted`。覚えはそのまま(今の表示を保つ。統合の計画の Review Focus 2。UT-9554 c)。
3. 前のプレビューの頼みを取り消す(前の頼みは `aborted`。Review Focus 4)。覚えが別の bundle・別の地点のものなら、ここで捨てる(1 地点ぶんだけ覚える。同じ地点なら、新しい応えが届くまで前の覚えを残す。UT-9553)。
4. 送るもの: パノラマの方式が `none` でない区画、`extras.masks2d` のうち `target` がその地点(`{ dataset: フォルダ名, index }`)のもの、`extras.export`。区画も 2D のマスクも無ければヘルパーを起こさず、空の覚えにして `changed: 0`(UT-9552)。
5. `host.preview({ pano: imageId, volumes, masks2d, export })` を頼む。返るのは一番細かい段のタイル `{ region, mime, bytes }`(region は段の中の番号。§73.12.3)。
6. 応え: 取り消した頼み(応えが先に解けていても)・待つ間にホストか bundle が替わった頼みは、覚えずに `aborted`(Review Focus 1。UT-9554)。ほかは `{ region, bytes }` の列を `{ bundle, imageId }` と一緒に覚え、`{ changed: タイルの数 }`。ホストの誤りの写しは数え上げと同じ(`toServiceError`)。ヘルパーの失敗(`aborted` のほか。`unsupported` を含む)は、その地点の前の覚えを捨ててから断る(前の結果を失敗の印の横に残さない。UT-9626)。
- `previewClear`: 頼みを取り消し、覚えを捨てる。`bundleClosed` も同じく捨てる(UT-9553 b)。
- `panoPatches(handle, imageId)`: 覚えが今の bundle で、handle と地点が合うときだけ列を返す(空の列もそのまま)。ほか(IVION のサイトを含む)は null(UT-9552)。

#### 73.14.2. パノラマの画像の応え

```ts
interface ViewPanoPatch { readonly region: number; readonly bytes: Uint8Array }   // region は columns × rows の行優先。一番細かい段のタイル
// ViewPanoImage の tiles の形に readonly patches?: readonly ViewPanoPatch[] を足す
interface ViewerServiceDeps { createWorker; panoPatches?: (handle, imageId) => readonly ViewPanoPatch[] | null }
```

- `ViewerService.panoImage` は、正距円筒の段のタイルを組んだ後に `panoPatches(request.handle, request.imageId)` を引き、空でない列が返れば `patches` として添える。段(粗い・中くらい・細かい)によらず同じ列を添える(縮めて描くのはレンダラ)。null・空の列・deps が無いときは、応えは今と同じで `patches` の鍵を持たない(IVION のサイトの応えは 1 バイトも変わらない。UT-9555 a・b)。
- キューブの型(`#cubemapImage`)の応えには `patches` を添えない(差し替えは worker の中で済ませ、JPEG だけを返す。§73.14.5。UT-9555 c)。
- main.ts は `panoPatches: (handle, imageId) => maskService.panoPatches(handle, imageId)` を渡す(`maskService` は後で作るが、呼ぶのは IPC が届いてから)。

#### 73.14.3. 土台の上に描く(`pano-patches.ts`)

```ts
drawPanoPatches(ctx: PatchCanvas, layout: { columns; rows; tileWidth; tileHeight; patches? }, decode: (bytes, mime) => Promise<ImageBitmap | null>): Promise<number>   // 描いた枚数
panoTileMime(bytes): 'image/jpeg' | 'image/webp'   // FF D8 なら JPEG
```

- `region` が整数でない・`columns × rows` の外のタイルは復号もせずに飛ばす。復号が null(壊れたタイル)は飛ばし、土台のまま。ほかは `tilePlace(region, columns, tileWidth, tileHeight)` の場所へ `tileWidth × tileHeight` で描く(一番細かい段の大きさのタイルを、見せている段の一辺へ縮める)。復号した絵は、描き終えた後(`drawImage` が投げたときも)全部閉じる(UT-9556)。
- `decodePanoImage`(app.config)は、土台の 32 枚を描いた後、`transferToImageBitmap` の前に `await drawPanoPatches(ctx, image, decodeBitmap)` を呼ぶ。土台のタイルの型の判定も `panoTileMime` を使う(UT-9568)。
- 復号したタイルのバイト列は持たない(段の絵ごとに main から読む)。

#### 73.14.4. レンダラの頼み(`MaskPreviewService`)

```ts
export const MASK_PREVIEW_DEBOUNCE_MS = 400;
// deps に足す: settings(SettingsService の settings・patch)、pano: { imageId(), refreshImage() }、mask.effectiveVolumes、bridge.maskPreview・maskPreviewClear
panoPreview: Signal<boolean>            // 設定 panels.mask.panoPreview の値
panoPreviewBusy: Signal<boolean>        // 応えを待っている
panoPreviewFailed: Signal<boolean>      // 直前の頼みが失敗した(取り消し・aborted を除く)
setPanoPreview(on): void                // 設定に書く
probePano(): { on; busy; imageId: number | null; changed: number | null }   // imageId・changed は最後に届いた応え
```

- **出す条件**: 数え上げと共通の `previewUsable`(サイトが開いていて機能の口が真・区画「マスク」を開いているかマスクの編集のセッションの間(§73.13.2)・`block` が null・道具の確かめが `ok: true`。重ね表示・点群のプレビューも同じ条件に入切を足して使う)に、入切が入・パノラマの表示(`pano.imageId()` が null でない)を足したもの。区画を開いていなければ、入切が入でもヘルパーを起こさない(bundle を開いてパノラマに入っただけで、ぼかした画像を出さない。UT-9570 a)。app.config は `pano.imageId` に `PanoViewService.kind()` が `pano` の間の `current()?.imageId` を、`refreshImage` に `PanoViewService.refreshImage()` を渡す(UT-9568)。
- **出したい中身**: `{ handle, imageId, volumes }`。volumes は `MaskService.effectiveVolumes` のうち形の読める区画(読めない区画を送ると main が頼み全体を断る。数え上げと同じ)。前と比べ、handle・地点が違うか `sameMaskVolumes` で中身が違えば、頼み直しの印を付けて 400 ms の待ちを始め直す(続けて替わる間、つまりドラッグの間は待ちが始め直されるだけで頼まない。UT-9559 b)。時計が鳴ったときに入力を読み直し、出す条件が崩れた・中身が替わった・書き出し中なら頼まずに印を残す(UT-9563 b)。
- **頼む**: `maskPreview(handle, imageId, volumes)`。待ちの印(`panoPreviewBusy`)を立て、`panoPreviewFailed` を偽にする。応えが今の頼みのものだけを採る。成功は `{ imageId, changed }` を覚え、その地点を見たままなら `refreshImage()`(別の地点へ移っていたら呼ばない。UT-9559 c)。ただし `changed` が 0 で、その地点に前に出したプレビューが無い・`changed` 0 だったなら、画像は今のままなので読み直さない(入の既定で、当たる区画の無い bundle の地点に入るたびに 400 ms 後に読み直さない。変わるタイルがあった後の 0 は読み直す。UT-9629)。`aborted` は失敗にせず、書き出しの間を経たら頼み直す。書き出しの間でないとき(レンダラがまだ書き出しを知らない・main が別の理由で取りやめた)は、印と 400 ms の待ちを 1 回だけ立てて頼み直す(その頼みも `aborted` なら次の入力の替わりまで待つ。中身が替わる・応えが届くと 1 回の枠を戻す。同じ入力のまま繰り返さない。UT-9615 b)。ほかの失敗と reject は `panoPreviewFailed` を立て、覚えた応えを捨て、その地点を見たままなら `refreshImage()` で元の画像へ戻す(main がその地点の覚えを捨てるため。UT-9561・UT-9630)。
- **地点が替わる**: 前の地点を頼んだことがあれば、待ちの前にすぐ `maskPreviewClear` を送り、待ちの印と覚えを消す(画像は読み直さない)。新しい地点は 400 ms の後に頼む。main が前の地点の覚えを待ちの間ずっと持っていると、新しい地点の細かい段の後の先読みが、前の地点の粗い段をプレビューつきで棚に置き、後で戻ったときに古いプレビューが出るため。同じ地点で区画だけ替わったときは、新しい応えが届くまで前の覚えを残す(UT-9571)。
- **取り消す**(出す条件が崩れた: 入切を切・区画「マスク」を閉じる・パノラマを出る・使えなくなる。Review Focus 3・4): 待ちを捨て、頼んだことがあれば待ちの印と覚えを消して `maskPreviewClear(handle)` を送る(1 回だけ)。そのパノラマを見たまま(入切を切・区画を閉じた・使えなくなった)なら、取り消しの応えの後に `refreshImage()` で元の画像へ戻す。パノラマを出たときは戻さない。区画を閉じても設定の入切は替えず、開き直すと 400 ms の後に頼み直す(UT-9560 a〜c・UT-9570 b)。
- **書き出しの間**: 新しく頼まず(待ちも止める)、今の表示を保つ(取り消さない)。書き出しが終わると、印があれば頼む(Review Focus 2。UT-9561 a)。
- **bundle を替える**: 数え上げと一緒に、待ち・頼み・印・覚えを IPC を出さずに捨てる(main が bundle を閉じるときに覚えを捨てる。Review Focus 1。UT-9560 d)。
- **`MaskService.effectiveVolumes`**: 客が mask のセッションでなければ `volumes` と同じ参照。編集のセッションは、その区画に保存と同じ規則(`#updated`。名前はセッションの値を当てない)で、セッションの形と処理の欄を当てる。追加のセッションは、形を置いた後に `newMaskVolume(MASK_DRAFT_VOLUME_ID, …)` を後ろに足す(id は `sv-mask-draft`)。セッションの間は、中身が前と同じなら前の参照を返す(名前・選んだ頂点だけの変更で読む側を起こさない)。`sameMaskVolumes(a, b)` は要素ごとに同じ参照か同じ JSON かで比べる(UT-9558)。
- **`PanoViewService.refreshImage()`**: パノラマの表示で、今の地点の画像を今の段で読み直して `setImage` する。`open` が段を読み進めている間に頼まれたら、細かい段まで読んだ後に読み直す(頼みより前に出した段の応えで上書きされないため)。続けて頼まれたら最後の読み直しだけを載せる。応えの前に地点・世代・口・サイトが替わったら捨てて閉じる。読めなければ前の画像のまま(UT-9557)。段を読む印は、段の読みが投げた・古い世代で抜けたときも `finally` で外す(UT-9572)。副の画面(`pane-3d.ts`)は読み直さない(次に読むときにプレビューが乗る。統合の計画の決めた値)。先読みの棚も作り直さない。
- **区画の入切の行**(`mask-panel.ts`): コマンドバーの下に `mask-preview-row`。入切は 1 つが 1 行のボタン(`mask-toggle-pano-preview`、`aria-pressed`、文言 `mask.preview.toggle.panoPreview`)で、重ね表示・点群のプレビューを足すときは行と `previewToggles` の表を 1 つずつ足す。`block` が null でなければ `aria-disabled` で、ツールチップは `mask.preview.block.<理由>`(使えるときは `mask.preview.tip.panoPreview`)。押下は `block` があれば捨てる(設定の入は残したまま頼まない)。行の右に、待ちの間は `mask-preview-busy`(「プレビューを作っています…」)、失敗の後は `mask-preview-failed`(「プレビューを作れません」)(UT-9566)。
- **試験の口**: `MaskProbe.panoPreview = MaskPreviewService.probePano()`(`{ on, busy, imageId, changed }`。`parseMaskProbe` は鍵の過不足と型を確かめる。UT-9567)。

#### 73.14.5. キューブの型(worker で差し替えてから直す)

```ts
// src/main/ai/nvr.ts
interface LevelReplacement { readonly region: number; readonly bytes: Uint8Array }   // region は段の中の m(キューブは 面 × 8 + 行 × 2 + 列)
decodeLevel(archive, level, decoder, replace?: ReadonlyMap<number, Uint8Array>): Promise<LevelImage | null>
readNvrLevel(bytes, decoder, minWidth?, replace?: readonly LevelReplacement[]): Promise<LevelImage | null>
// src/main/ai/pano-protocol.ts の PanoRequest
{ type: 'viewPano'; generation; requestId; nvr; width; replace?: readonly LevelReplacement[] }
```

SiteVantage はキューブのパノラマのタイルをレンダラへ渡さず、main のパノラマの worker で 1 枚の正距円筒の JPEG に直して見せている(§21.3.3)。そのためキューブでは、ヘルパーのタイルをレンダラで重ねず、worker が元のタイルと差し替えてから同じ変換を通す(統合の設計 §5.7・統合の計画の決めた値)。

- **main**(`ViewerService.#cubemapImage`): `.nvr` を引いた後に `panoPatches(request.handle, request.imageId)` を引き、空でない列が返れば `#decode` が `replace` として worker の頼みに入れる。段(粗い・中くらい・細かい)によらず同じ列を渡す(正距円筒の §73.14.2 と同じ)。`.nvr` と同じく写し(`bytes.slice()`)を作って transfer する(覚えは後の段の頼みでも使うので、覚えのバッファを手放さない・書き換えない)。null・空の列・deps が無い(IVION のサイト)ときは、頼みに `replace` の鍵を持たず、応えは今と 1 バイトも変わらない(UT-9555 c・UT-9577)。応えは今までどおり `{ kind: 'jpeg', … }` で、`patches` を持たない。
- **頼みの確かめ**(worker の `isRequest`): `replace` は省くか配列で、要素は `region` が 0〜47(`LEVEL_ENTRIES.cubemap` の内)の整数、`bytes` が `Uint8Array`。どれか違えば復号せずに `failure`(`panoCorrupt`)を返す(main の待ちを残さない。`viewPano` の形の崩れ(奇数・0 の横、`nvr` が無いなど)は同じく `failure`。世代か `requestId` が読めない・世代が古い頼みは何も返さない。ほかの種類の頼みの形の違いは今までどおり黙って捨てる。UT-9573・UT-10006)。AI の写り込みの読み取りの worker(同じコードの別の実体)の頼みは `replace` を持たず、動きは変わらない。
- **復号**(`readNvrLevel`): `replace` が空でなければ、`minWidth`(頼まれた横)によらず一番細かい段(段 `LEVEL_COUNT − 1`。ヘルパーの返すタイルはこの段のもの)を選び、`decodeLevel` が名指しの m のエントリの代わりに `bytes` を復号する(同じ region が並べば後のもの)。region が型の段の項目の数の外(正距円筒の `.nvr` に 32 以上が来たとき)・整数でないときは null。差し替えのタイルが読めない・大きさが段と違うと、段ごと null(どちらも worker は `panoCorrupt` を返し、レンダラは前の画像のまま。UT-9574・UT-9576 b)。`replace` が無い・空なら、段の選びも復号するバイト列も今と同じ(UT-9575)。
- **直す**: 差し替えた一番細かい段から `buildEquirect(level, width)` で頼まれた横(粗い 1,024・中くらい 2,048・細かい 4,096)の正距円筒にし、JPEG にする(UT-9576 a)。プレビューを覚えている間は、粗い段・中くらいの段の頼みでも一番細かい段の 48 枚を復号するので、プレビューの無いときより遅い(正距円筒と同じく、どの段にもプレビューを乗せるための引き換え)。
- **確かめ**: E2E の見本(`e2e/fake-ivion`・見本の bundle)にキューブのパノラマが無いので、キューブのプレビューは単体試験(UT-9555 c・UT-9573〜UT-9577)だけで確かめている。正距円筒は FT-5058(§73.17)。実データ(キューブの bundle)での見え方・速さは確かめていない。

### 73.15. 当たる範囲の重ね表示

区画ごとに、今のパノラマの画素のうち区画が当たる所と、当たって見えているか隠れているかを、パノラマの表示の写真の球の内側に重ねた面へ色で出す(統合の設計 §5.7、機能設計 §73.10)。区分はヘルパーの `overlay`(core の `PanoramaMaskSession.overlay`)が求め、塗り方は bundle-editor の `overlay-layer.ts`、頼む時機は `overlay.service.ts` を写す。bundle-editor と違い、SiteVantage はどのパノラマも 1 つの球に正距円筒の画像として見せるので、正距円筒の型は球 1 つにテクスチャ 1 枚、キューブの型はヘルパーが面ごとに返すので面ごとの四角 6 枚にする。2D のマスクは段 4c で足す(この段では描かない)。bundle-editor の「選んだ区画」は「今のマスクの編集のセッションで直している区画」に読み替える。

| ファイル | 中身 |
|---|---|
| `src/main/mask/service-backend.ts` | `overlay`・段の決め方・`registerMaskServiceIpc` の `mask:overlay`(§73.15.1) |
| `src/shared/mask-service-api.ts`・`bridge-api.ts`・`src/preload/preload.ts` | `MaskOverlayRect`・`MaskOverlayValue`、チャネル `maskOverlay` と橋の口(§73.15.1) |
| `src/renderer/services/mask-preview.service.ts`・`mask.service.ts` | 重ね表示の頼み・`overlayLayer`・入切、`MaskService.editingId`(§73.15.2) |
| `src/renderer/view/pano-overlay-pixels.ts`(新規) | `overlayPixels`・`overlayPaints`(§73.15.3) |
| `src/renderer/view/pano-overlay.ts`(新規)・`pano-view-controller.ts`・`src/renderer/app/viewport.ts` | `PanoOverlay`、`PanoViewController.setOverlay`、渡す effect(§73.15.4) |
| `src/renderer/app/mask-panel.ts`・`src/shared/test-probe.ts`・i18n | 入切 `mask-toggle-overlay`、`MaskProbe.overlay`(§73.15.2) |

#### 73.15.1. main の頼み(`MaskServiceBackend.overlay`)

```ts
interface MaskOverlayRect { face; x; y; width; height; classes: Uint8Array }   // 0 当たらない・1 見えている・2 隠れている(width × height の行優先)
interface MaskOverlayValue { imageId; format: 'equirect' | 'cubemap'; width; height; volumes: { id; rects }[]; invalid: string[] }
backend.overlay(handle, imageId, volumes, coarse): Promise<MaskOverlayValue>
// チャネル mask:overlay(handle, imageId, volumes, coarse)。橋の口 maskOverlay
export const MASK_OVERLAY_FINE_LEVEL = 2, MASK_OVERLAY_COARSE_LEVEL = 0;
export const MASK_OVERLAY_MAX_WIDTH = 4096, MASK_OVERLAY_MAX_HEIGHT = 2048, MASK_OVERLAY_MAX_FACE = 1024;
```

1. 守り: 地点・区画はプレビュー(§73.14.1 の 1)と同じ(区画は全部 `checkedVolumeKey` を通す)。`coarse` が真偽でなければ `invalidArgument`。どれもホストを作らない(UT-9578)。
2. 書き出しの間は、ヘルパーへ送らずに `aborted`(レンダラは今の面を保つ。Review Focus 2。UT-9580 b)。
3. 前の重ね表示の頼みを取り消す(前の頼みは `aborted`。Review Focus 4)。
4. 区画は方式が「なし」のものも送る(区分は方式を見ない。レンダラが灰の縁だけで描く。UT-9579 a)。
5. **段**(レンダラは段を名指ししない。統合の計画の決めた値): `coarse` は段 0 と粗い隠れの判定。偽は段 2(覚えた段があればそれ)で頼む。上限は正距円筒が幅 4,096 × 高さ 2,048、キューブが面の一辺 1,024(6 面で正距円筒と同じ角の細かさ。レンダラが面ごとに一辺 × 一辺 × 4 バイトを作るので、4,096 の一辺を許すと 6 面で 400 MB になる)。応えの大きさが上限を越えたら、段を 1 つ下げると幅と高さが半分になることから、収まるまでに下げる段の数を最初の応えで 1 度に求め、その段で 1 回だけ頼み直し、地点のデータセット(フォルダ名)で使う段として覚える(同じデータセットの次の頼みは覚えた段で頼む)。段 0 でも越える(粗い頼みを含む)・頼み直しの応えがまだ越えるなら `invalid`。覚えは bundle ごとで、bundle を替える・閉じると捨てる(UT-9579 b・UT-9625)。
6. 応え: 取り消した頼み(応えが先に解けていても)・待つ間にホストか bundle が替わった頼みは `aborted`(Review Focus 1。UT-9580 a)。ほかは形を確かめる: 方式が正距円筒かキューブ、幅・高さが正の安全な整数、矩形はどれも面の中(正距円筒は面 0 の幅 × 高さ、キューブは面 0〜5 の一辺 × 一辺。`x`・`y` は 0 以上、`width`・`height` は正の整数)、`classes` を base64 から `Uint8Array` に直した長さが `width × height`、区画の `id` と `invalid` は文字列。合わなければ `invalid`(UT-9624)。合えば `imageId` を付けて返す(覚えない)。ホストの誤りの写しは数え上げと同じ(`toServiceError`)。`bundleClosed` は待っている頼みを取り消す。
- `registerMaskServiceIpc` は handle の形だけを見て、地点・区画・`coarse` をそのまま渡す(UT-9529・UT-9581)。preload は 4 つの引数だけを渡す(UT-9582)。

#### 73.15.2. レンダラの頼み(`MaskPreviewService`)

```ts
export const MASK_OVERLAY_DRAG_MS = 100;
// deps に足す: bridge.maskOverlay、mask.editingId
overlay: Signal<boolean>                        // 設定 panels.mask.overlay の値
overlayLayer: Signal<{ value: MaskOverlayValue; editingId: string | null } | null>   // invalid の区画は除いてある
setOverlay(on): void                            // 設定に書く
overlayFailed: Signal<boolean>                  // 直前の頼みが失敗した(取り消し・aborted を除く)
probeOverlay(): { on; imageId: number | null; coarse: boolean | null; volumes: number; failed: boolean }   // 描いている区分。volumes は区分のある区画の数
// MaskService に足す
editingId: Signal<string | null>                // 編集のセッションは session.targetId、追加のセッションは MASK_DRAFT_VOLUME_ID、ほかは null
```

- **出す条件**: `previewUsable`(§73.14.4。区画「マスク」を開いているか編集のセッションの間であることを含む)に、入切が入・パノラマの表示(`pano.imageId()` が null でない)を足したもの。崩れたら(入切を切・区画を閉じる・パノラマを出る・使えなくなる)、待ちを止め、応えを待つ頼みを採らず、面と `overlayFailed` を消す。main への取り消しは送らない(次の頼みが前を取り消す)。区画を閉じても設定は替えず、開き直すと 400 ms の後に頼み直す(UT-9589 a・UT-9592)。
- **出したい中身**: `{ handle, imageId, signature }`。signature は `effectiveVolumes` のうち形の読める区画の `[id, maskShapeKey(v, 既定の隠れ), 方式が「なし」か]` の列(bundle-editor の `signatureOf`。名前・強さ・色・点群の方式では替わらない。隠れの設定はレンダラが持たないので既定で作り、main は本当の設定で求める)。そのため、プロジェクトの隠れの設定(`export.occlusion`)が替わっても、レンダラの鍵は替わらず、重ね表示を求め直さない(次に区画・地点が替わったときに、main が新しい設定で求める)。形の読めない区画は送らない(main が頼み全体を断るため)。中身が替われば落ち着いたときの頼みの印を付けて 400 ms(`MASK_PREVIEW_DEBOUNCE_MS`)の待ちを始め直し、鳴ったら入力を読み直して、中身が同じで出す条件が続いていれば `coarse: false` で頼む(UT-9589 b)。
- **地点が替わる**: 前の地点の面をすぐ消し、待つ頼みの応えを採らない。同じ地点で中身だけ替わったときは、新しい応えが届くまで前の面を残す(UT-9589 b)。
- **セッションの間の粗い追従**: `editingId` が null でない間に、同じ地点で中身が替わったとき、応えを待っておらず、前の粗い頼みから 100 ms(`MASK_OVERLAY_DRAG_MS`。`schedule` の待ち)が過ぎていれば、すぐ `coarse: true` で頼む。間隔の中・応えを待つ間の替わりは飛ばす(最後の形は 400 ms の後の `coarse: false` が拾う。粗い応えを待っていても頼み、前の頼みは main が取り消す)。セッションの外の替わり(保存した区画)は粗く頼まない(UT-9590)。
- **応え**: 今の頼みの応えだけを採る(取って代わられた粗い頼みの応えは捨てる)。応えの `imageId` が今の地点と違えば捨てる。`invalid` の区画を除いて `overlayLayer` に入れる(UT-9591)。`aborted` は書き出しの間を経たら頼み直し、書き出しの間でなければパノラマのプレビューと同じく 1 回だけ頼み直す(UT-9615 c)。ほかの失敗と reject は面を消して `overlayFailed` を立て、同じ入力では頼み直さない(頼むときに偽へ戻す。bundle を替えても偽。UT-9593・UT-9631)。
- **書き出しの間**: 新しく頼まず(待ちも止める)、今の面を保つ(UT-9593)。
- **bundle を替える**: 数え上げ・プレビューと一緒に、待ち・頼み・面を IPC を出さずに捨てる(UT-9592 c)。
- **区画の入切の行**: `mask-toggle-pano-preview` の次の行に `mask-toggle-overlay`(文言 `mask.preview.toggle.overlay`「当たる範囲」、ツールチップ `mask.preview.tip.overlay`、使えないときは §73.14.4 と同じ `mask.preview.block.<理由>`)。`previewToggles` に `overlay` を足す(UT-9595)。行の右に、`overlayFailed` の間は `mask-overlay-failed`(「当たる範囲を出せません」。`mask-preview-failed` と同じ姿で、待ちの印の後に別に出す。UT-9636)。
- **試験の口**: `MaskProbe.overlay = MaskPreviewService.probeOverlay()`(`parseMaskProbe` は鍵の過不足と型を確かめる。UT-9594)。
- `MaskService.editingId`: 客が mask のセッションの間だけ、`HideVolumeService.session().targetId`(追加のセッションは `null` なので `MASK_DRAFT_VOLUME_ID`)。スペースクリアのセッションは null(UT-9596)。

#### 73.15.3. 画素(`pano-overlay-pixels.ts`)

```ts
interface OverlayPaint { id: string; rgb: readonly [number, number, number]; edgeOnly: boolean }
overlayPaints(volumes, editingId): OverlayPaint[]
overlayPixels(value: MaskOverlayValue, paints): Uint8ClampedArray[]   // 面ごと(正距円筒は 1 面 W × H、キューブは 6 面 W × W)の RGBA
```

- 色(統合の計画の決めた値): 編集中の区画 `[255,140,26]`(マスクの輪郭の橙 `MASK_OUTLINE_COLOR`)、ほか `[77,148,255]`、方式「なし」の区画 `[170,170,170]` で縁だけ(編集中でも灰)(UT-9585 b)。
- 濃さ: 見えている所(区分 1)の中 0.35・縁 0.9、隠れている所(区分 2)の中 0.1・縁 0.5、縁だけの区画は縁を 0.8。縁は、上下左右の隣の区分が違う画素(矩形の外は 0 とみなす)。濃さは `round(α × 255)` のバイト(UT-9583・UT-9584 a)。
- 重なった画素は濃い方(同じ濃さなら先に塗った方。bundle-editor と同じ)(UT-9584 b)。塗り方の無い区画・`invalid` の区画は描かない。段の外へはみ出す画素は捨てる。矩形の外は透明(UT-9583 a・UT-9584 c)。キューブは `rect.face` の面に塗る(UT-9585 a)。

#### 73.15.4. 面(`PanoOverlay`)と配線

```ts
export const PANO_OVERLAY_RENDER_ORDER = -9;
equirectSurface(columns = 128, rows = 64): OverlaySurface   // 頂点 = equirectDirection(1, 1, u, v)、UV = (u, v)
cubeFaceSurface(face): OverlaySurface                        // 隅 = cubeDirection(1, face, u, v)、UV = (u, v)
class PanoOverlay { constructor(scene); setPano(quaternion); place(position, radius); update(value | null, paints); get visible(); dispose() }
PanoViewController.setOverlay(value: MaskOverlayValue | null, paints): void
```

- **形**: 頂点はパノラマの局所の向きで置き、群(`group`)をパノラマの向き(局所 → サイト `[w, x, y, z]`)で回す(core の `rotateByQuat` と同じ回転。UT-9587 c)。正距円筒は経度・緯度の格子 128 × 64 の球で、UV (u, v) の頂点は core の `equirectDirection(1, 1, u, v)`。テクスチャは `flipY` を切るので、段の画素 (x, y) の中心は UV ((x + 0.5) / W, (y + 0.5) / H) に出て、その向きは core の `pixelDirection`(ヘルパーが区分を求めた向き)と同じ。写真の球の式(経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°。`ViewPanoImage`)とも同じ(UT-9586 a)。キューブは面ごとに 1 枚の四角で、隅は `cubeDirection(1, face, u, v)`(長さ 1。4 隅が同じ割合なので四角は面の平面のままで、UV は面の上で線形)。面の中の画素 (a, b) の中心は同じ面の (a + 0.5, b + 0.5) に戻る(UT-9586 b)。
- **材質**: `ShaderMaterial`(テクスチャの色をそのまま出す。写真の球と同じく色空間の変換をしない。α が 0 の画素は捨てる)、透明、`depthTest: false`・`depthWrite: false`、両面。`renderOrder` は −9(写真の球の −10 の後)。テクスチャは `DataTexture`(RGBA・`flipY: false`・線形・ミップマップなし)。面の形は使い回し、テクスチャと材質は `update` のたびに作り直す。塗る画素の無い面は置かない(UT-9587 a)。`update(null)` はテクスチャと材質を捨てて見えなくする。`dispose()` は形も捨ててシーンから外す(UT-9587 b)。
- **置き方**: `place(position, radius)` は写真の球と同じ値を受け、0.9 倍の大きさにする(写真の球の内側)。
- **PanoViewController**: 面を 1 つ持つ。`setOverlay(value, paints)` は描きたい値を覚え、`value.imageId` が今のパノラマのときだけ描いて `requestRender()`。`enter` で向きを合わせ、描いている地点と違えば覚えた値で描き直す(先に届いていた新しい地点の区分はここで出る。前の地点の区分は消える)。`beforeEachRender` で写真の球と同じ位置・半径に置く。`exit` で消す。`dispose` で捨てる(UT-9588 a)。
- **Viewport**: 新しい effect を 1 つ足す。`this.controller()` と `MaskPreviewService.overlayLayer()` を読み(controller の作り直しでも当て直す)、`overlayPaints(MaskService.effectiveVolumes(), layer.editingId)` を untracked で作って `setOverlay` に渡す。区画の列は読むだけにする(方式「なし」の替わりは求め直しで新しい区分が届くので、そのとき塗り方も作り直る。形のドラッグのたびに描き直さない)。マスクの輪郭の effect には手を入れない(UT-9588 b)。
- **確かめ**: 正距円筒は FT-5059(§73.17)。手での確かめ(本物のヘルパー・正距円筒の見本の bundle)で、入にすると区画が見える所に色が乗り、パノラマの表示の橙の輪郭と重なり、切で消えることも見た。キューブの面は単体試験(UT-9585 a・UT-9586 b・UT-9587 a)だけで確かめている(E2E の見本にキューブが無い)。

### 73.16. 点群のプレビュー

入の間、点群の表示で、切り取りの区画の中の点を描かず、ほかの区画(べた塗り・平均色・ぼかす・モザイク)の中の点を書き出しと同じ色で描く(統合の設計 §5.7、機能設計 §73.11)。点ごとの判定は core の `CloudPreviewJudge`(書き出しの `cloud-mask.ts` と同じ規則。`be-core.ts` を通して読む)で、頼む時機と塗り方の覚えは bundle-editor の `cloud-preview.service.ts`、ノードへの当て方は `cloud-preview-apply.ts` と `cloud-view.ts` の `setCloudPreview`・`#syncPreview` を写す。bundle-editor と違い、色の属性(ラベルの色の受け手 `CloudView.setPaint`。`LabelService` が持つ)は差し替えず、点の属性 `svMask` を 1 つ足す(統合の計画の決めた値)。

| ファイル | 中身 |
|---|---|
| `src/shared/be-core.ts` | `CloudPreviewJudge`・`localCloudPaint`・`needsCloudCollect`・`CLOUD_PREVIEW_KEEP`・`CLOUD_PREVIEW_CUT`・`toSite` と型 `PlannedVolume`・`SiteTransformValues`・`VolumePaint`・`VoxelGrid`・`VoxelColorTable`(§73.16.3) |
| `src/main/mask/service-backend.ts`・`src/shared/mask-service-api.ts`・`bridge-api.ts`・`src/preload/preload.ts` | `cloudPreview`・`MaskCloudPaint`、チャネル `mask:cloud-preview` と橋の口 `maskCloudPreview`(§73.16.1) |
| `src/renderer/services/mask-preview.service.ts` | 入切・塗り方の覚え・頼む時機・`cloudJudge`(§73.16.2) |
| `src/renderer/view/cloud-mask-preview.ts`(新規) | `cloudMaskAttribute`(純粋)、ノードへの付け外し(§73.16.3) |
| `src/renderer/view/cloud-view.ts`・`cloud-material.ts`・`src/renderer/app/viewport.ts` | `setMaskJudge`・頂点のシェーダの `svMask`・渡す effect(§73.16.4) |
| `src/renderer/app/mask-panel.ts`・`src/shared/test-probe.ts`・i18n | 入切 `mask-toggle-cloud-preview`、`MaskProbe.cloudPreview`(§73.16.2) |

#### 73.16.1. main の頼み(`MaskServiceBackend.cloudPreview`)

```ts
type MaskCloudPaint =
  | { key; kind: 'color'; rgb: [r, g, b] }
  | { key; kind: 'voxel'; grid: VoxelGrid; capacity; keys: Float64Array; colors: Uint32Array };
backend.cloudPreview(handle, volumes: { key: string; volume: Volume }[]): Promise<{ paints: MaskCloudPaint[]; invalid: string[] }>
// チャネル mask:cloud-preview(handle, volumes)。橋の口 maskCloudPreview
```

1. 守り: 列でない・`MASK_MAX_VOLUMES` を越える・要素が `{ key: string(10 万字まで), volume }` でない・区画が `checkedVolumeKey`(§73.12.5)を通らないものは `invalidArgument`。bundle と区画のほかの中身は数え上げと同じ。どれもホストを作らない(UT-9604)。
2. 書き出しの間は、ヘルパーへ送らずに `aborted`。前の点群のプレビューの頼みを取り消す(前の頼みは `aborted`)。区画が無ければホストを起こさずに空で応える(UT-9605 c・UT-9606)。
3. 鍵を `id` にしてヘルパーの `cloudPreview`(core の `collectCloudPreview`。bundle の全部の点群のうち区画の中の点を集める)へ渡す。応えの塗り方は `id` を `key` に戻し、ボクセルの表(`keys`・`colors` の base64)を `Float64Array`・`Uint32Array` に直す。表は、長さが `capacity` で、`capacity` が 2 のべき(`isPowerOfTwo`。32 ビットに切るビット演算は使わない)で、空きの鍵(−1)を 1 つ以上持つものだけを通す(core の `lookupVoxelColor` は開番地法で空きに当たるまで回るので、空きの無い表はレンダラを止める)。型付きの配列は、base64 のバイト列の長さが `capacity` × 要素の大きさと合うのを確かめてから作る(`typedFromBase64`。大きな `capacity` で先に確保しない。UT-10007)。合わない応えは `invalid`。`invalid`(正規化できなかった区画の鍵)はそのまま返す(UT-9605 a・b)。
4. 応え: 取り消した頼み・待つ間にホストか bundle が替わった頼みは `aborted`。ホストの誤りの写しは数え上げと同じ(`toServiceError`)。`bundleClosed` は待っている頼みを取り消す(UT-9606)。覚えない(塗り方の覚えはレンダラが持つ)。
- `registerMaskServiceIpc` は 7 本目に `mask:cloud-preview` を登録し、handle の形だけを見て区画の列をそのまま渡す(UT-9607)。preload は 2 つの引数だけを渡す(UT-9608)。
- 取り消しのチャネルは別に持たない。空の列の `cloudPreview` が前の頼みを取り消し(前は `aborted`)、ホストを作らず起こさずに空で応える(UT-9622)。レンダラは頼みを待つ間に当てる条件が崩れたとき、これを取り消しとして送る(§73.16.2)。ヘルパーは頼みを 1 つずつ処理する(checkOutput → overlay → preview → cloudPreview の順に、種類ごとに最後の 1 つを待たせる)ので、bundle の全部の点を集める頼みを走らせたままにすると、パノラマのプレビューと重ね表示がその終わりまで待たされるため。

#### 73.16.2. レンダラの頼み(`MaskPreviewService`)

```ts
// deps に足す: bridge.maskCloudPreview
cloudPreview: Signal<boolean>                  // 設定 panels.mask.cloudPreview の値(既定は切)
cloudPreviewBusy: Signal<boolean>              // 塗り方の応えを待っている
cloudJudge: Signal<CloudPreviewJudge | null>   // 点群に当てる判定(当てないときは null)
setCloudPreview(on): void                      // 設定に書く
cloudPreviewFailed: Signal<boolean>            // 直前の塗り方の頼みが失敗した(aborted を除く)
probeCloud(): { on; busy; failed }             // 試験の口(applied は viewport が CloudView から足す)
```

- **当てる条件**: `previewUsable`(§73.14.4。区画「マスク」を開いているか編集のセッションの間であることを含む)に入切が入を足したもの(パノラマの表示かどうかは見ない。パノラマの表示では点群を描かないので見えないだけ)。崩れたら(入切を切・区画を閉じる・使えなくなる)、待ちを止め、待つ応えを採らず、`cloudJudge` を null にする(点が元に戻る)。応えを待っていたときは、同じ bundle で機能の口が真なら `maskCloudPreview(handle, [])` を 1 回だけ送って main の頼みを取り消す(この呼び出しは待ちの印・1 回の頼み直しの枠に数えず、応えも元の頼みの `aborted` も捨てる)。待っていないとき・bundle を替えたとき(main がヘルパーを止める)・機能の口が偽になったときは送らない(UT-9621)。入切を切ったときは塗り方の覚えも捨てる。区画を閉じる・使えなくなるときは設定の入切も覚えも残し、開き直す・戻ると 400 ms の後に覚えで当て直す(足りない鍵だけを頼む)。使えない間は、集めの要らない区画だけの判定も作らない(UT-9613 a・b・UT-9616)。
- **判定に使う区画**: `effectiveVolumes`(セッションの形と処理を当てた列)のうち形の読めるもので、`normalizeVolume` が通るもの(自己交差は書き出しでも誤りなので入れない)。区画ごとに塗りの鍵 `maskPaintKey(v)`(§73.12.1。形・高さ・面・点群の方式と強さか色)と、`needsCloudCollect`(平均色のべた塗り・ぼかす・モザイク)を求める。
- **作り直す時機**: `[handle, 塗りの鍵の並び]` が替わったら 400 ms(`MASK_PREVIEW_DEBOUNCE_MS`)の待ちを始め直し、鳴ったら入力を読み直して、同じで当てる条件が続いていれば作る(名前・パノラマへの処理だけの変更では作り直さない。並びは重なりの順位に効くので鍵に入れる)。集めの要らない区画(切り取り・決まった色のべた塗り)も同じ待ちの後に作る(ドラッグの間に点を判定し直さない)(UT-9610)。
- **作る**: 集めの要る区画のうち、覚えに無く、ヘルパーが正規化できなかった鍵でもないものを、同じ鍵は 1 度だけ `maskCloudPreview(handle, [{ key, volume }])` で頼む。無ければ頼まずにすぐ作る(このとき前の頼みが走っていれば、集めが要らなくなった(ぼかしを切り取りに替えた・区画を消した)ので、当てる条件が崩れたときと同じく `maskCloudPreview(handle, [])` を 1 回送って main の頼みを取り消し、その応えと元の頼みの `aborted` を採らない。要らない集めがパノラマのプレビュー・重ね表示を待たせないため。UT-9628)。頼む間は `cloudPreviewBusy` を立て、前の判定はそのまま(全部そろうまで前の見え方を保つ)。届いた塗り方を鍵で覚え(`invalid` の鍵も覚えて頼み直さない)、頼んだ後に中身が替わっていなければ判定を作る(替わっていれば、替わった分の待ちが覚えで作る)。判定は区画の並びの `PlannedVolume` と、集めの要る区画は覚えた塗り方(無ければ undefined。その区画が選ばれた点はそのまま)、ほかは `localCloudPaint`(切り取りは null、決まった色は 1 色)で `new CloudPreviewJudge(…)`。区画が無ければ null。作るたびに、今の区画に無い鍵の覚えを捨てる(UT-9611・UT-9612)。
- **失敗**: `aborted` は、書き出しの間を経たら頼み直す。書き出しの間でなければ 1 回だけ頼み直す(パノラマのプレビューと同じ。UT-9615 a)。ほかの失敗と reject は、集めの要らない区画と覚えた塗り方で判定を作り、残りは塗らず、`cloudPreviewFailed` を立てる(同じ入力では頼み直さない。作り直すとき・入切を切・区画を閉じる・bundle を替えると偽へ戻す。UT-9614 a・UT-9632)。
- **書き出しの間**: 新しく作らず(待ちも止める)、今の判定を保つ。書き出しが終わると、替わっていれば作る(UT-9614 b)。
- **bundle を替える**: 数え上げ・プレビュー・重ね表示と一緒に、IPC を出さずに判定を外して覚えを捨てる(UT-9613 c)。
- **区画の入切の行**: `mask-toggle-overlay` の次の行に `mask-toggle-cloud-preview`(文言 `mask.preview.toggle.cloudPreview`「点群のプレビュー」、ツールチップ `mask.preview.tip.cloudPreview`、使えないときは §73.14.4 と同じ `mask.preview.block.<理由>`)。`previewToggles` に `cloudPreview` を足す。行の右の `mask-preview-busy` は、パノラマのプレビューか点群のプレビューの応えを待つ間に出す(UT-9618・UT-9566)。`cloudPreviewFailed` の間は `mask-cloud-preview-failed`(「点群のプレビューを作れません」。UT-9636)。
- **試験の口**: `MaskProbe.cloudPreview = { ...MaskPreviewService.probeCloud(), applied: CloudView.maskJudgeApplied }`(`parseMaskProbe` は鍵の過不足と型を確かめる。UT-9617)。

#### 73.16.3. ノードの点の印(`cloud-mask-preview.ts`)

```ts
export const CLOUD_MASK_KEEP = 255, CLOUD_MASK_PAINT = 128, CLOUD_MASK_CUT = 0;
export const MASK_SYNC_POINTS_PER_FRAME = 1_000_000;
cloudMaskAttribute(positions, nodeMin: Vec3, matrix: AffineMatrix12, judge: Pick<CloudPreviewJudge, 'judge'>): Uint8Array | null
syncMaskNodes(nodes, generation, perFrame, sync): boolean          // まだ残っていれば真
syncNodeMask(points, judge, generation, place: { box; min; matrix } | null): void
detachNodeMask(points): void;  disposeNodeMask(points): void
```

- `cloudMaskAttribute`(純粋): 点 i のサイト座標 = `matrix`(データセットの `AffineMatrix12`、行優先)×(`positions[i]`(ノードの箱の最小の角からの float32、データセットの座標)+ `nodeMin`)を倍精度で求め(core の `toSite`)、`judge` に渡す。`CLOUD_PREVIEW_CUT` は a = 0、0 以上の詰めた色は rgb = その色・a = 128、`CLOUD_PREVIEW_KEEP` は rgb = 0・a = 255。どの点もそのままなら null(属性を付けない)(UT-9597・UT-9598)。
- `syncNodeMask`: 世代が同じなら何もしない。`place` が無い・ノードのサイトの箱が `judge.intersects` に当たらない・`cloudMaskAttribute` が null なら印を外す。ほかは `svMask`(`BufferAttribute(…, 4, true)`。8 ビット × 4、正規化)を付ける。属性はノードごとに 1 つを `userData` に残して使い直す(長さが同じなら書き直して `needsUpdate`)。three の `deleteAttribute` は GPU の写しを捨てないので、外す・付けるたびに新しい属性を作ると GPU の写しが増え続けるため。`disposeNodeMask` は捨てる前に残した属性を形に戻し、`geometry.dispose()` で一緒に捨てさせる(UT-9602 a)。
- `syncMaskNodes`: 見えているノードのうち世代の済んでいないものを、点の数の和が上限に届くまで判定する(1 つ目は上限を越えても判定する)。

#### 73.16.4. 点群(`CloudView`・頂点のシェーダ)と配線

```ts
CloudView.setMaskJudge(judge: CloudPreviewJudge | null): void
CloudView.maskJudgeApplied: boolean
```

- **`setMaskJudge`**: 判定を置き、世代を進め、全ノードの前の世代の印を外す(属性は `userData` に残して使い直す。ノードの数だけの手間で点は見ない)。見えているノードは次の描画の前(`flushUploads`)から、1 回の描画で `MASK_SYNC_POINTS_PER_FRAME` 点まで判定し(残れば描き直しを求める。判定の済んでいないノードは素のまま)、見えていないノードは見えたときに判定する(選び直しで見えたノードは次の `flushUploads` で、新しく載せたノードは見せる前に。UT-9599・UT-9601)。見えていないノードに前の世代の印を残すと、見えたときに数フレームだけ古い印(前の切り取りの穴)が出るため(UT-9637)。同じ世代のうちは描くたび・選び直すたびに判定し直さない。null も全ノードの印を外す(UT-9602 a)。判定の無い間の `flushUploads` は今と同じ(UT-9602 b)。
- **頂点のシェーダ**: `attribute vec4 svMask;` を宣言し、スペースクリアの除去の後で `svMask.a < 0.25` の点を描かず(クロップの外と同じ置き方)、`svMask.a < 0.75` の点の色を `svMask.rgb` にする(色のモード(データセットの色・単色)より後、作成・編集中の立体のマゼンタより前)。材質の `defaultAttributeValues.svMask` は `[0, 0, 0, 1]`(属性の無いノードは a = 1 でそのまま。ほかの材質が同じ場所に残した既定の値を使わない)。今あるシェーダの文面の試験(UT-252・UT-839・UT-8693 ほか)はそのまま通る(UT-9603・UT-9602 b)。
- **Viewport**: 新しい effect を 1 つ足す。`this.controller()` と `MaskPreviewService.cloudJudge()` を読み(`CloudView` は engine と一緒に作り直すので、controller の作り直しでも当て直す)、`c?.view.setMaskJudge(judge)` と `requestRender()` を untracked で呼ぶ。マスクの輪郭の effect には手を入れない(UT-9619)。
- **範囲の外**: 拾う・隠れの判定(`hiddenAt`、計測の点への吸い付き、断面の走査)は印を見ない。プレビューで描かない点も拾える。副の画面も同じ `CloudView` を描くので、印は副の画面にも出る。
- **`be-core.ts`**: 足した値は core の幾何の入口(`geometry.ts`)から読み、束が `sharp` と `node:` に届かないことを esbuild の metafile で確かめる(UT-9620)。
- **確かめ**: 手での確かめ(作ったアプリ・本物のヘルパー・見本の bundle の赤い壁を包む区画)で、切り取りの区画の中の点が入で消えて(赤の画素 4,535 → 0)切で戻ること、決まった色のべた塗りで中の点がその色になること、平均色・モザイクで中の点の色が替わり頼みが終わる(入れてから当たるまで 1 秒ほど)ことを見た。E2E は切り取りと決まった色のべた塗りを FT-5060(§73.17)で見る。
