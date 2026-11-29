<!-- detailed-design.md のパーツ(§73 マスクの続き 3。§73.14〜 のパノラマのプレビュー(統合の手順 4b))。節番号(§)は通し番号。§73.12〜§73.13 は mask-preview.md。目次: ../detailed-design.md -->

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

1. 守り: `imageId` が 0 以上の安全な整数でない・今の bundle の地点(`MaskBundle.panos`)に無い、区画が配列でない・`MASK_MAX_VOLUMES` を越える・`extras(handle)` が null は `invalidArgument`。区画は全部 `checkedVolumeKey`(§73.12.5)を通す(パノラマの方式が「なし」の区画も確かめる)。bundle でなければ `unsupported`、handle 違いは `invalidArgument`。どれもホストを作らない(UT-9551)。
2. 書き出しの間は、ヘルパーへ送らずに `aborted`。覚えはそのまま(今の表示を保つ。統合の計画の Review Focus 2。UT-9554 c)。
3. 前のプレビューの頼みを取り消す(前の頼みは `aborted`。Review Focus 4)。覚えが別の bundle・別の地点のものなら、ここで捨てる(1 地点ぶんだけ覚える。同じ地点なら、新しい応えが届くまで前の覚えを残す。UT-9553)。
4. 送るもの: パノラマの方式が `none` でない区画、`extras.masks2d` のうち `target` がその地点(`{ dataset: フォルダ名, index }`)のもの、`extras.export`。区画も 2D のマスクも無ければヘルパーを起こさず、空の覚えにして `changed: 0`(UT-9552)。
5. `host.preview({ pano: imageId, volumes, masks2d, export })` を頼む。返るのは一番細かい段のタイル `{ region, mime, bytes }`(region は段の中の番号。§73.12.3)。
6. 応え: 取り消した頼み(応えが先に解けていても)・待つ間にホストか bundle が替わった頼みは、覚えずに `aborted`(Review Focus 1。UT-9554)。ほかは `{ region, bytes }` の列を `{ bundle, imageId }` と一緒に覚え、`{ changed: タイルの数 }`。ホストの誤りの写しは数え上げと同じ(`toServiceError`)。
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

- **出す条件**: 数え上げと共通の `previewUsable`(サイトが開いていて機能の口が真・区画「マスク」を開いている・`block` が null・道具の確かめが `ok: true`。重ね表示・点群のプレビューも同じ条件に入切を足して使う)に、入切が入・パノラマの表示(`pano.imageId()` が null でない)を足したもの。区画を開いていなければ、入切が入でもヘルパーを起こさない(bundle を開いてパノラマに入っただけで、ぼかした画像を出さない。UT-9570 a)。app.config は `pano.imageId` に `PanoViewService.kind()` が `pano` の間の `current()?.imageId` を、`refreshImage` に `PanoViewService.refreshImage()` を渡す(UT-9568)。
- **出したい中身**: `{ handle, imageId, volumes }`。volumes は `MaskService.effectiveVolumes` のうち形の読める区画(読めない区画を送ると main が頼み全体を断る。数え上げと同じ)。前と比べ、handle・地点が違うか `sameMaskVolumes` で中身が違えば、頼み直しの印を付けて 400 ms の待ちを始め直す(続けて替わる間、つまりドラッグの間は待ちが始め直されるだけで頼まない。UT-9559 b)。時計が鳴ったときに入力を読み直し、出す条件が崩れた・中身が替わった・書き出し中なら頼まずに印を残す(UT-9563 b)。
- **頼む**: `maskPreview(handle, imageId, volumes)`。待ちの印(`panoPreviewBusy`)を立て、`panoPreviewFailed` を偽にする。応えが今の頼みのものだけを採る。成功は `{ imageId, changed }` を覚え、その地点を見たままなら `refreshImage()`(別の地点へ移っていたら呼ばない。UT-9559 c)。`aborted` は失敗にせず、書き出しの間を経たら頼み直す(同じ入力のまま繰り返さない)。ほかの失敗と reject は `panoPreviewFailed`(UT-9561)。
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
- **頼みの確かめ**(worker の `isRequest`): `replace` は省くか配列で、要素は `region` が 0〜47(`LEVEL_ENTRIES.cubemap` の内)の整数、`bytes` が `Uint8Array`。どれか違えば頼みごと黙って捨てる(ほかの形の違いと同じ。UT-9573)。AI の写り込みの読み取りの worker(同じコードの別の実体)の頼みは `replace` を持たず、動きは変わらない。
- **復号**(`readNvrLevel`): `replace` が空でなければ、`minWidth`(頼まれた横)によらず一番細かい段(段 `LEVEL_COUNT − 1`。ヘルパーの返すタイルはこの段のもの)を選び、`decodeLevel` が名指しの m のエントリの代わりに `bytes` を復号する(同じ region が並べば後のもの)。region が型の段の項目の数の外(正距円筒の `.nvr` に 32 以上が来たとき)・整数でないときは null。差し替えのタイルが読めない・大きさが段と違うと、段ごと null(どちらも worker は `panoCorrupt` を返し、レンダラは前の画像のまま。UT-9574・UT-9576 b)。`replace` が無い・空なら、段の選びも復号するバイト列も今と同じ(UT-9575)。
- **直す**: 差し替えた一番細かい段から `buildEquirect(level, width)` で頼まれた横(粗い 1,024・中くらい 2,048・細かい 4,096)の正距円筒にし、JPEG にする(UT-9576 a)。プレビューを覚えている間は、粗い段・中くらいの段の頼みでも一番細かい段の 48 枚を復号するので、プレビューの無いときより遅い(正距円筒と同じく、どの段にもプレビューを乗せるための引き換え)。
- **確かめ**: E2E の見本(`e2e/fake-ivion`・見本の bundle)にキューブのパノラマが無いので、キューブのプレビューは単体試験(UT-9555 c・UT-9573〜UT-9577)だけで確かめている。実データ(キューブの bundle)での見え方・速さは確かめていない。
