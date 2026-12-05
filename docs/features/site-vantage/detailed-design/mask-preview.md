<!-- detailed-design.md のパーツ(§73 マスクの続き 2。§73.12〜 のプレビューと数え上げ(統合の手順 4b))。節番号(§)は通し番号。§73 の頭と §73.1〜§73.6 は mask.md、§73.7〜§73.11 は mask-export.md。目次: ../detailed-design.md -->

### 73.12. マスクのヘルパー(プレビューと数え上げの土台)

パノラマのプレビュー・重ね表示・点群のプレビュー・写るパノラマの数え上げは、どれも core の `sharp` か `.nvr` の深度を辿るので、Electron のプロセスでは動かせない。書き出し(§73.8)と同じく、main が Electron の外の Node で CLI の `mask-service`(マスクのヘルパー)を子プロセスとして起こして任せる(統合の設計 §5.7)。bundle-editor のアプリ(手順 5 で消した)では読み取りプロセスが持っていたヘルパーのホスト・数え上げの台帳・順を、SiteVantage では main(`src/main/mask/`)に置く。

- 行の形は core の `mask/service-protocol.ts` のまま(1 行 1 JSON、バイト列は base64)。使う頼みは `overlay`・`preview`・`cloudPreview`・`count` の 4 つ。出力先の確かめ(`checkOutput`)は、ヘルパーを使わず読み取りプロセスで行う(§73.2.4。4a で要るため)。
- 地点は main とレンダラの間では `imageId`(`(データセットの位置 + 1) × 1,000,000 + info.list の番号`)で表し、ヘルパーへ渡すときだけ main が `{ dataset: フォルダ名, index }` に直す。bundle の中の名前はレンダラへ出さない。
- 区画・地点・設定は頼みごとに渡し、ヘルパーは状態を持たない。台帳はホストが持つ(ヘルパーを起こし直しても数え終えた分を失わない)。
- §73.12.1〜§73.12.3 は Electron に依らない土台(鍵・台帳と順・ホスト)。配線は §73.12.4(要約とプロジェクトから渡すもの)・§73.12.5(`MaskServiceBackend` と IPC)・§73.12.6(止めるときと試験の口)。

| ファイル | 中身 |
|---|---|
| `src/shared/mask-keys.ts`(新規) | `maskShapeKey`・`maskPaintKey`(§73.12.1。純粋) |
| `src/main/mask/hit-ledger.ts`(新規) | `HitLedger`・`HitResult`・`KeyStatus`(§73.12.2。bundle-editor の `reader/hit-ledger.ts` の写し) |
| `src/main/mask/hit-counter.ts`(新規) | `countItems`・`volumeCenter`・`CountPano`・`CountVolume`・`CountItem`(§73.12.2) |
| `src/main/mask/service-host.ts`(新規) | `MaskServiceHost`・`MASK_SERVICE_STOP_MS`(2 秒)・`MASK_SERVICE_MAX_CRASHES`(2)・型 `MaskHostState`・`MaskHostPano`・`MaskHostDeps`・`MaskHostCall`・`MaskHostError`(§73.12.3) |
| `src/shared/be-core.ts` | 値 `resolveExportSettings`・`normalizeVolume`、型 `ProjectExport`・`Mask2d`・`ErrorCode` と、`service-protocol.ts` の行の型(`checkOutput` の分を除く)を足す |
| `src/main/mask/mask-panos.ts`(新規) | `maskPanosOf`(§73.12.4。純粋) |
| `src/main/mask/service-backend.ts`(新規) | `MaskServiceBackend`・`MaskServiceBackendDeps`・`registerMaskServiceIpc`・`toServiceError`・`checkedVolumeKey`(§73.12.5) |
| `src/shared/mask-service-api.ts`(新規) | `MaskServiceState`・`MASK_SERVICE_STATES`・`MaskCountRow`・`MaskServiceEvent`・`MASK_SERVICE_EVENT`・`isMaskServiceEvent`(§73.12.5。純粋) |
| `src/main/bundle/reader-protocol.ts`・`reader/bundle-reader.ts`・`reader/project-ops.ts` | 要約のデータセットに `folder`・`panoramaFormat`、`ReaderProjectState` の `ready`・`none` に `extras`(§73.12.4) |
| `src/main/mask/mask-backend.ts`・`src/main/ipc.ts` | `MaskBundle.panos`・`MaskProjectExtras`・`MaskBackend.extras`(§73.12.4) |
| `src/main/main.ts`・`src/main/test-hooks.ts`・`src/shared/bridge-api.ts`・`src/preload/preload.ts` | 組み立て・止め方・試験の口(§73.12.6)、チャネルと橋の口(§73.12.5) |

#### 73.12.1. 区画の鍵

main(台帳・ヘルパーへ渡す区画の鍵)とレンダラ(数の行・点群の塗りの控え)が同じ関数で作るので、両側の鍵は食い違わない。

| 関数 | 中身 | 含めないもの |
|---|---|---|
| `maskShapeKey(volume, occlusion)` | `JSON.stringify([形, zBottom, zTop, marginPx, toleranceM, 面?])`。形は `['rect', cx, cy, width, depth, rotationDeg]` か `['polygon', x0, y0, x1, y1, …]`。隠れの設定は `resolveExportSettings` で既定を埋めた値。垂直の区画は末尾に `['vertical', 面の点の x, y, headingDeg]`、自由は `['free', origin, u, w の各成分]` を足す(水平は bundle-editor の `volumeShapeKey` と同じ文字列。UT-9500・UT-9501) | 名前・id・処理(点群・パノラマ)・キーの順・知らない項目 |
| `maskPaintKey(volume)` | `JSON.stringify([形, zBottom, zTop, 面か null, 点群の方式, 値])`。値は、ぼかす・モザイクは強さ(cm)、べた塗りは色(小文字。`average` を含む)、切り取りは null。強さと色は `resolveVolumePointCloud` で既定を埋める(UT-9502) | 名前・id・パノラマへの処理・方式が使わない強さと色。向きを省いたものと `horizontal` は同じ鍵 |

- `maskShapeKey` は数え上げの台帳と重ね表示の使い回しの鍵(形が変わった区画だけを求め直す)。`maskPaintKey` は点群のプレビューの塗りの控えの鍵(bundle-editor の `cloudPaintKey` に当たる。形の部分は `maskShapeKey` と同じ並べ方にし、キーの順に依らない)。

#### 73.12.2. 台帳と数える順

**台帳(`HitLedger`)**: (地点の `imageId`, `maskShapeKey`) → `'hit'`(当たる)・`'miss'`(当たらない)・`'unreadable'`(読めない)。ホスト(`MaskServiceHost.ledger`)が 1 つ持ち、bundle を開いている間残る(ヘルパーを起こし直しても残る。ディスクへは書かない)。形・高さ・面・隠れの設定が変われば鍵が変わるので、古い鍵の結果は引かれなくなる(消さない)。

| 口 | 中身 |
|---|---|
| `new HitLedger(panos)` | 数える地点の `imageId` の並び(.nvr を持つ全地点。隠した地点を含む)。並びが `found` の順になる |
| `record(pano, key, result)`・`has(pano, key)` | 記す・あるか |
| `status(key)` | `{ done, total, found, unreadable }`。`done` は記した地点の数(読めない地点を含む)、`total` は地点の全数、`found` は `'hit'` の地点(並びの順)、`unreadable` は `'unreadable'` の地点の数(読めない地点を「当たらない」と区別して見せるため。UT-9503) |
| `remaining(keys)` | 記していない (地点, 鍵) の組(地点の順、地点の中は渡した鍵の順) |

**数える順(`countItems`)**: 数え直しの要る区画(どれかの地点で台帳に無い鍵)の集合について、各地点の「区画の中心との水平の距離の最小」の昇順に並べ、地点ごとに台帳に無い鍵の組 `{ pano, keys }` を作る。残りの無い地点は出さず、距離の等しい地点は渡した順のまま。同じ鍵の区画は 1 つに数える(UT-9504)。写りそうな地点から先に数えて、行の数が早く埋まるようにする(結果は順に依らない)。

- 区画の中心(`volumeCenter`)は core の `volumeCorners` の隅(サイトの座標)の x・y の平均。矩形は中心、多角形は頂点の平均になる。bundle-editor は `shape` の座標(rect の中心・多角形の外接矩形の中心)を使っていて、垂直・自由の区画では `shape` が面の局所の座標なので順が狂う。ここではサイトの座標で測る(UT-9505)。
- 距離は x・y だけで測る(高さを入れない)。

#### 73.12.3. ヘルパーのホスト(`MaskServiceHost`)

開いた bundle ごとに 1 つ作る(作るのは §73.12.5 の `MaskServiceBackend`)。ヘルパーを 1 つまで持ち、4 つの頼みを中継する。差し替え(同じ種類の新しい頼みが来たら前のものを `ABORTED` にする)はヘルパーが決め、ホストは取り消しと応えを中継するだけ。頼みごとの時間切れは置かないが、応えないヘルパーから戻れるよう、起こしてから `ready` までと急ぐ頼みの応えの無い間に時間切れを置く(下の「時間切れ」)。

```ts
new MaskServiceHost({ locate, spawn, bundlePath, panos, onState, onCounted, env? })
host.overlay({ pano, volumes, occlusion, level, coarse }): MaskHostCall<OverlayValue>
host.preview({ pano, volumes, masks2d, export }): MaskHostCall<readonly { region, mime, bytes }[]>
host.cloudPreview({ volumes: [{ id, volume }] }): MaskHostCall<CloudPreviewValue>
host.count({ volumes, occlusion }): MaskHostCall<null>
host.retry() / host.shutdown() / host.state / host.ledger / host.pid・host.kill()(試験の口)
// MaskHostCall<T> = { id, promise, cancel() }。promise は誤りのとき { code } で reject する
```

- 誤りの符号は、ヘルパーの誤りの符号(core の `ErrorCode`)か、`MASK_SERVICE_UNAVAILABLE`・`ABORTED`。
- 呼ぶ側は、頼みの `promise` に必ず拒否の聞き手を付ける(`cancel()` と `shutdown()` は `ABORTED` で reject する)。
- `state` は `shutdown()` の後は替わらない(止めた後の値を「使える」と読まない。止めたかどうかは呼ぶ側が持つ)。

**状態と起こし方**

| 状態 | いつ |
|---|---|
| `idle` | 作った直後、`retry()` の後。子を起こしていない |
| `starting` | 最初の頼みで `locate()`(`MaskTools`。§73.7)を確かめている間と、子を起こして `ready` の行を待つ間 |
| `ready` | 子が `{ t: 'ready' }` を書いた(ヘルパーの 2 つの worker が bundle を開けた) |
| `unavailable` | `locate()` が `ok: false`(か reject)。待っている頼みは `MASK_SERVICE_UNAVAILABLE`。次の頼みで `locate()` を確かめ直す(UT-9506)。`retry()` でも `idle` に戻す(UT-10002) |
| `stopped` | 続けて 2 回落ちた。待っている頼みと以後の頼みは `MASK_SERVICE_UNAVAILABLE` で、子を起こさない(UT-9508) |

- 状態が変わったときだけ `onState` を呼ぶ。`onState`・`onCounted` が投げても握りつぶす(子の `data`・`close` の聞き手の中で呼ぶので、main の捕まえない例外にしない。UT-9516)。
- 今の子でなくなった子(`error` で落ちたと数えて起こし直した後の古い子)の標準出力の行は読まない。古い `ready` で状態を替えず、古い応えを頼みに返さない(UT-9517)。
- 起こし方: `spawn(node, [cliEntry, 'mask-service', bundlePath], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'], env })`(`env` は既定で `process.env`。malloc の環境変数は CLI の入口が付ける)。標準出力を `export-lines.ts` の `LineSplitter`(§73.8.1 のファイルの表)で行に分け、標準エラーは読み捨てる(読まないとパイプが詰まる)。標準入力に `error` の受け手を付ける(子が先に終えたときの EPIPE)。子の終わりは `close` か `error` の早い方で 1 回だけ決める。
- `ready` の前の頼みは溜め、`ready` で受けた順に送る。`ready` の後の頼みはすぐ送る(UT-9507)。

**落ちたとき**

- 止めていない子の終わり(`close`・`error`・`spawn` が投げた)は「落ちた」として数を 1 足す。ヘルパーの `res` か `counted` の行を受けるたびに 0 に戻す(`ready` では戻さない)。bundle-editor は `res` だけで戻していたが、長い数え上げの途中に `counted` を受けながら 2 回落ちて止まらないよう、`counted` も数に入れる(UT-9508)。
- 数が `MASK_SERVICE_MAX_CRASHES`(2)に達したら `stopped`。それ未満なら `starting` にして起こし直し、待っている頼みを新しい子へ送り直す。`count` は送るたびに台帳の残りで組み直し、残りが無ければ送らずに `null` で応える(UT-9510)。
- `retry()`: `stopped` か `unavailable` のときだけ、落ちた数を 0 に戻して `idle` にする(子は起こさない。次の頼みで起こす・`locate()` を確かめ直す。レンダラは `unavailable` の間は頼まないので、「もう一度試す」でここへ戻す。UT-9509・UT-10002)。ほかの状態では何もしない。

**時間切れ**(応えないヘルパーから戻る。統合の残りの直し)

- 起こしてから `ready` まで: `MASK_SERVICE_READY_TIMEOUT_MS`(60 秒)の内に `ready` の行が来なければ、その子を `SIGKILL` する。`close` で落ちたと数え、起こし直す(2 回で `stopped`)。
- 急ぐ頼み(`overlay`・`preview`・`cloudPreview`): 送った急ぐ頼み(取り消していないもの)が残っている間、`res` の行が `MASK_SERVICE_URGENT_TIMEOUT_MS`(60 秒)来なければ、その子を `SIGKILL` する(落ちたと数え、待っている頼みを新しい子へ送り直す)。時計は急ぐ頼みを送ったときに(動いていなければ)始め、`res` の行を受けるたびに測り直し、急ぐ頼みが無くなれば外す。`count` だけを待つ間は測らない(長い数え上げを止めない)。
- 時計は子の終わり・`shutdown()` で外し、プロセスの終わりを引き留めない(`unref`)(UT-10001)。

**頼みと応え**

| 頼み | 子へ送る `args` | 応えの値 |
|---|---|---|
| `overlay` | `pano` を `{ dataset, index }` に直し、区画に `{ id, key: maskShapeKey(volume, occlusion), volume }` を付ける。`occlusion`・`level`・`coarse` はそのまま | ヘルパーの `OverlayValue` のまま(`classes` は base64。戻すのは使う側) |
| `preview` | `overlay` と同じ区画の形(鍵の隠れの設定は `export.occlusion`)、`masks2d`・`export` はそのまま | `tiles[]` を `{ region: index % 段の区画の数, mime, bytes }` に直す(正距円筒は 32、キューブは 48。`bytes` は base64 をちょうどの大きさの `Uint8Array` に戻す。UT-9512) |
| `cloudPreview` | `{ volumes: [{ id, volume }] }` のまま | ヘルパーの `CloudPreviewValue` のまま |
| `count` | 区画を `maskShapeKey` で 1 つにまとめた `{ key, volume }` の並び・`occlusion`・`countItems` の `items`(地点は `{ dataset, index }`) | `null`(結果は台帳と `onCounted` で渡す) |

- 子へ送る id はホストが振る(頼みの id とは別。送り直すたびに新しい id)。応えは子の id で頼みに返す(UT-9511)。ヘルパーの誤りは、その符号を `{ code }` にして reject する(`params` は渡さない)。
- 知らない `imageId` の `overlay`・`preview` は、子を起こさずに `INTERNAL`(UT-9515)。
- 数え終えた区画だけの `count` は、子を起こさず(起こしていても送らず)に `null` で応える(UT-9514)。
- `counted` の行: 子の id から頼みを引き、地点(`フォルダ名/番号`)を `imageId` に直して、送った鍵ごとに台帳へ記す(`hits` にあれば `'hit'`、無ければ `'miss'`、`error` なら `'unreadable'`)。頼みが生きていれば `onCounted(頼みの id, [{ key, status: ledger.status(key), hit, unreadable }])` を呼ぶ(`hit` は当たったときだけその `imageId`、ほかは null。`unreadable` はその地点が `error` の行だったとき真)。知らない地点は捨てる(UT-9514)。
- `cancel()`: まだ送っていなければ捨てる。送っていれば `{ t: 'cancel', id }` を書く。どちらも `ABORTED` で reject する。数え上げは子の id の対を残し、取り消した後に届いた `counted` も台帳に記す(`onCounted` は呼ばない)。応え済みの頼みの `cancel()` は何もしない(UT-9511)。
- JSON でない行・`fatal` の行は捨てる(`fatal` の後の `close` で落ちたと数える)。数十 MB の 1 行(重ね表示)も `LineSplitter` が塊の数 × 行の長さの写しを作らずに 1 行にする(UT-9512)。
- 行の形は使う前に確かめ、合わない行は捨てる(古い `packages/cli/dist` を読んだときなど。統合の手順 4 の設計 §5.10 の「子がおかしくても画面を止めない」): `res` は正の整数の `id`(`ok` が真偽でない行も、`id` があればその頼みを `INTERNAL` で断る。待たせたままにしない。UT-10000)、`counted` は `id` と `{ dataset: 文字列, index: 整数 }` の `pano` と、文字列の並びの `hits` か オブジェクトの `error`。捨てた行は落ちた数も 0 に戻さない。ただし `ok: false` の `res` は、`error.code` が文字列でなくても、その頼みを `INTERNAL` で断る(呼ぶ側を待たせたままにしない)。`overlay` の値は `volumes`・`invalid` が配列のオブジェクト、`cloudPreview` の値は `paints`・`invalid` が配列のオブジェクトでなければ `INTERNAL`(中身は §73.15.1・§73.16.1 が確かめる)。JSON を読んだ後の振り分けは try/catch で包み、確かめの漏れも子の聞き手の外へ出さない(UT-9623)。

**止め方(`shutdown()`)**

- 待っている頼みを `ABORTED` にし、子の標準入力を閉じて `MASK_SERVICE_STOP_MS`(2 秒)待ち、止まらなければ `SIGKILL` してもう 2 秒まで `close` を待つ。止めた後の `close` は落ちたと数えない(UT-9513)。
- `shutdown()` の後は起こさない: 以後の頼みは `ABORTED`。`locate()` を待つ間に止めたら、結果が来ても起こさない。
- ヘルパーの worker も bundle のファイルを開いているので(Windows のファイルの錠)、bundle を閉じるのと同じときに止める。呼ぶのは §73.12.6。

#### 73.12.4. 要約とプロジェクトから渡すもの

ヘルパーは地点を `{ dataset: データセットのフォルダ名, index }` で引き、プレビューと数え上げには区画のほかに 2D のマスクと書き出しの設定が要る。どちらも 4a の読み取りプロセスの応えに無かったので足す。足したものは main の中だけで使い、レンダラへは渡さない。

**要約のデータセット(`BundleSummaryDataset`)に足す項目**

| 項目 | 中身 |
|---|---|
| `folder` | bundle の中のデータセットのフォルダ名(core の `DatasetInfo.folder`。M6 は `<dataset_id>`、VLX は `<uuid>=<dataset_id>`)。`name` が空のときの表示名と同じ値だが、`name` が入っていても別に持つ(UT-9518) |
| `panoramaFormat` | core の正規化した型(`panorama_format` が無ければ `equirect`、`equirectangular` は `equirect`)のうち、`equirect`・`cubemap` はそのまま、ほかの型(core が知らない文字列)は null(UT-9518) |

**ヘルパーの地点(`maskPanosOf(summary)`)**

- 並びはデータセットの位置の順、その中は `info.list` の順。`imageId` は `datasetIdOf(位置) × IMAGE_ID_STRIDE + index`(`bundle-rows.ts` の値を使う)。
- 捨てる地点は表示の一覧(`buildBundleRows` の `images`)と同じ: `.nvr` が無い(`size === null`)、`index` が 0 以上の安全な整数でない・`IMAGE_ID_STRIDE`(1,000,000)以上、同じデータセットで同じ番号の 2 つ目。だから `imageId` の集合は表示の一覧と同じになる(UT-9521)。
- 表示の一覧と違い、点群の無いデータセットの地点も入れる(数える地点は `.nvr` を持つ全地点。隠した地点を含む。統合の設計 §5.7)。
- `panoramaFormat` が null のデータセットの地点も入れる。ヘルパーは読めずに `error` の `counted` を返し、台帳では `'unreadable'` になるので、使う人には「当たらない」と区別して見える。`MaskHostPano.format` はプレビューのタイルの番号を直すためだけに使い、読めない地点では使わないので `equirect` を置く。
- `Backend.#openBundle` が開いたときに 1 度作り、`MaskBundle.panos` に入れる(`maskBundle()` が返す値。§73.3)。

**プロジェクトの区画のほかの中身(`extras`)**

- `ReaderProjectState` の `ready`・`none` に `extras: { masks2d, export }` を足す。`ready` はファイルの `masks2d` と `export` をそのまま(知らない項目を含む。core で検査済み)、`none` は空のプロジェクト(`MaskProject.createEmpty`)のもの(`{ masks2d: [], export: {} }`)。`mismatch`・`invalid` は持たない(UT-9519)。
- `MaskBackend.load` は `extras` を覚え、レンダラへ返す `MaskProjectView` には入れない(UT-9397 の値は 4a のまま)。
- `MaskBackend.extras(handle): MaskProjectExtras | null` は、最後の `load`・`reset` の中身を返す。`reset` の後は空のプロジェクトの中身。`mismatch`・`invalid`・読めなかった `load`・まだ読んでいない・handle が今の bundle でない・`bundleClosed` の後は null。`load` を待つ間に bundle が替わったら覚えない(UT-9520)。`save` は区画だけを替えるので、中身は替わらない。

#### 73.12.5. `MaskServiceBackend` と IPC

`MaskServiceBackend` は開いている bundle ごとに `MaskServiceHost` を 1 つ持ち(最初の頼みで作る)、レンダラの頼みを中継して、状態と数え上げの知らせを `MASK_SERVICE_EVENT`(`mask:service-event`)で送る。台帳はホストが持つので、bundle を閉じるとホストごと捨てる。

```ts
new MaskServiceBackend({ current, extras, createHost, exportBusy, send })
// current: MaskBackend と同じ口(Backend.maskBundle)。extras: MaskBackend.extras。createHost(bundle, { onState, onCounted }): ホストを作る。
// exportBusy: ExportHost.busy。send: レンダラへ MaskServiceEvent を送る
backend.count(handle, request, volumes): Promise<null>
backend.countCancel(): Promise<null>
backend.retry(handle): Promise<null>
backend.bundleClosed(): Promise<void>
backend.probe(): { state, pid } / backend.kill(): boolean   // 試験の口(§73.12.6)
// 後の段で足した口: preview・previewClear・panoPatches(§73.14.1)、overlay(§73.15.1)、cloudPreview(§73.16.1)
```

**チャネルと橋の口**(`registerMaskServiceIpc` が登録する 7 本。handle の形だけをここで見る。UT-9529・UT-9531・UT-9569・UT-9581・UT-9607)

| チャネル | 橋の口 | 中身 |
|---|---|---|
| `mask:count` | `maskCount(handle, request, volumes)` | 数え上げ。`request` はレンダラが付ける番号で、知らせに同じ番号が付く。数え終わったら `null` で応え、途中は知らせ |
| `mask:count-cancel` | `maskCountCancel()` | 今の数え上げを取り消す(数えていなければ何もしない) |
| `mask:service-retry` | `maskServiceRetry(handle)` | あきらめた(`stopped`)か道具の無かった(`unavailable`)ヘルパーを、次の頼みで起こし直せるようにする(`host.retry()`。ホストが無い・どちらでもなければ何もしない) |
| `mask:service-event`(知らせ) | `onMaskService(listener)` | `MaskServiceEvent`。preload が `isMaskServiceEvent` で形を確かめてから渡す(UT-9522) |
| `mask:preview`・`mask:preview-clear` | `maskPreview(handle, imageId, volumes)`・`maskPreviewClear(handle)` | パノラマのプレビュー(§73.14.1) |
| `mask:overlay` | `maskOverlay(handle, imageId, volumes, coarse)` | 当たる範囲の重ね表示(§73.15.1) |
| `mask:cloud-preview` | `maskCloudPreview(handle, volumes)` | 点群のプレビュー(§73.16.1。空の列は取り消し) |

```ts
type MaskServiceState = 'idle' | 'starting' | 'ready' | 'stopped' | 'unavailable';   // ホストの状態と同じ。ホストが無いときは idle
interface MaskCountRow { id; done; total; found: readonly number[]; unreadable: number }   // found は imageId
type MaskServiceEvent =
  | { kind: 'state'; state: MaskServiceState }
  | { kind: 'count'; request: number; full: boolean; rows: readonly MaskCountRow[] };
```

**数え上げ(`count`)**

1. 守り: `request` が 0 以上の安全な整数でない・区画が配列でない・`MASK_MAX_VOLUMES` を越える・区画が `checkedVolumeKey` を通らないは `invalidArgument`。`checkedVolumeKey(volume, occlusion)` はオブジェクトで `id` が文字列かを見て、ホストが使う計算(`maskShapeKey` と数える順の中心 `volumeCenter`)を先に通し、投げたら `invalidArgument`(鍵は作れても中心で投げる区画、たとえば面の無い垂直の区画もここで断る。UT-9532)。プレビュー・重ね表示・点群のプレビューの頼みも、ホストへ渡す前にこれを通す。区画は全部、前の数え上げの取り消しと知らせの前に確かめる(形の読めない頼みで数えている途中の頼みを取り消さない)。bundle でなければ `unsupported`、handle が今の bundle と違えば `invalidArgument`(4a と同じ。§73.3)。`extras(handle)` が null も `invalidArgument`。どれもホストを作らない(UT-9523)。
2. 区画ごとに `maskShapeKey(volume, extras.export.occlusion)` を作り、鍵 → id の並びを覚える(1 つの鍵に id が複数あってよい)。同じ id の区画は最初の 1 つにまとめ、後のものは知らせにもホストへも入れない(同じ id の行を 2 つ載せない。UT-10005)。
3. 前の数え上げを取り消す(前の頼みは `aborted`。UT-9525)。
4. 書き出しの間(`exportBusy()`)は、ヘルパーへ送らずに `aborted`(ホストも作らない。UT-9526)。
5. 今の bundle のホストを引く(無ければ作る)。台帳の今を `full: true` で送る(行は区画の id ごと。鍵が同じ区画は同じ値。UT-9524)。
6. `host.count({ volumes(id でまとめたもの), occlusion: extras.export.occlusion })` を頼む(鍵でまとめて台帳の残りだけを数えるのはホスト。§73.12.3)。
7. `onCounted` のたびに、頼みが今のものなら `full: false` の足しを送る: 行は鍵の id ごとに `{ id, done, total, found: 当たったときだけその imageId, unreadable: その地点が読めなかったとき 1、ほかは 0 }`。取り消した頼み・前のホストの知らせは送らない(UT-9524・UT-9525)。
8. 応え: `null`。`host.count` が同期に投げても(確かめの漏れ)、今の数え上げを残さずに `invalid` で応える(UT-9533)。ホストの誤りは `ABORTED` → `aborted`、`MASK_SERVICE_UNAVAILABLE`(道具が無い・続けて落ちた)→ `unsupported`、ほかのヘルパーの誤り → `invalid`(`toServiceError`。UT-9528)。応えを待つ間にホストが替わった(bundle を閉じた・替えた)ら `aborted`(古い応えを新しい台帳に入れない。統合の計画の Review Focus 1。UT-9527)。

**状態の知らせ**: ホストの `onState` を、そのホストが今のものの間だけ受け、変わったときだけ `{ kind: 'state' }` を送る。bundle を閉じると `idle`(UT-9527・UT-9528)。`send` が投げても数え上げは続ける。

**ホストの作り方**(main.ts): `new MaskServiceHost({ locate: () => maskTools.locate(), spawn: spawnChild, bundlePath: bundle.path, panos: bundle.panos, onState, onCounted })`。`bundleClosed` を経ずに別の bundle の頼みが来たら、前のホストを止めてから作る(UT-9527 b)。

#### 73.12.6. 止めるときと試験の口

- bundle を閉じる・替える: `Backend` の `bundleClosed`(`siteClose` のたびに呼ぶ。§73.8)から、`MaskBackend.bundleClosed()` と並べて `MaskServiceBackend.bundleClosed()` を呼ぶ(待たない)。ヘルパーの worker も bundle のファイルを開いているので、bundle を閉じるのと同じときに止める(Windows のファイルの錠)。
- `bundleClosed()`: 数え上げを取り消し、ホストを外して `idle` を送り、`host.shutdown()`(標準入力を閉じて 2 秒、だめなら SIGKILL。§73.12.3)を待つ。台帳はホストごと捨てる。前に止めたホストの止まりも待つ(終了のときに 2 度呼ばれても、1 度目の止まりを待てる。UT-9527 c)。
- 止め始めるのは、`Backend` が読み取りのセッションを閉じた後(`bundleClosed` の呼び出しの中で、`MaskBackend` と並べて呼ぶ)。読み取りプロセスより先に止めるのではない(統合の設計 §10)。
- アプリを終える(`before-quit`): `backend.closeBundle()` の後、`maskDown` と同じ形で `maskServiceDown = Promise.race([maskService.bundleClosed(), MASK_SERVICE_STOP_MS × 2 + 1 秒])` を作り、終了の `Promise.all` に足す(UT-9530)。
- 試験の口(`test-hooks.ts`。差し込み口が有効なときだけ): `maskService()` は `MaskServiceBackend.probe()`(`{ state, pid }`。ホストが無ければ `{ state: 'idle', pid: null }`)、`maskServiceKill()` は今のヘルパーを SIGKILL する(落ちたものとして数える。動いていなければ偽)。配線していなければ null と偽(UT-9530)。口の数は 32(UT-372)。

### 73.13. 写るパノラマの数え上げ(レンダラ)

§73.12 のヘルパーに数え上げを頼むきっかけと、届いた数の表示(機能設計 §73.8)。プレビュー・重ね表示・点群のプレビュー(後の段)も同じ `MaskPreviewService` に足す。

| ファイル | 中身 |
|---|---|
| `src/renderer/services/mask-preview.service.ts`(新規) | `MaskPreviewService`・`MaskPreviewDeps`・`MASK_COUNT_DEBOUNCE_MS`(500)・型 `MaskCount`・`MaskPreviewBlock`(§73.13.2) |
| `src/renderer/app/mask-count-ui.ts`(新規) | `maskCountText`・`maskCountNotes`・`maskHitRows`・型 `MaskCountText`・`MaskHitRow`(§73.13.3・§73.13.4。純粋) |
| `src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts` | `panels.mask`(§73.13.1) |
| `src/renderer/app.config.ts` | `MaskPreviewService` の工場と配線(§73.13.2) |
| `src/renderer/app/mask-panel.ts`・`mask-attributes.ts` | 行の数・ヘルパーの知らせ(§73.13.3)、当たるパノラマの一覧(§73.13.4) |
| `src/renderer/services/pano-view.service.ts` | `all`(§73.13.4) |
| `src/shared/test-probe.ts`・`src/renderer/app/viewport.ts` | `MaskProbe` の `service`・`counts`(§73.13.5) |

#### 73.13.1. 設定 `panels.mask`

```ts
interface MaskPanelSettings { readonly panoPreview: boolean; readonly overlay: boolean; readonly cloudPreview: boolean }
// DEFAULT_SETTINGS.panels.mask = { panoPreview: true, overlay: false, cloudPreview: false }
```

- `parseMaskPanelPatch(v)`: 3 つの鍵だけを受け、値は真偽だけ。知らない鍵・型違い・オブジェクトでない値は `null`(`parseSettingsPatch` の全体を拒む。panels の鍵の一覧に `mask` を足す。UT-9534)。
- `readMaskPanel(v)`(settings-store): 真偽でない鍵は鍵ごとに既定へ落とし、書き戻さない。`panels.mask` の無い古い設定は既定(UT-9535)。`SettingsStore.patch` とレンダラの `mergeSettings` は鍵ごとに重ねる。
- 入切のボタンと使い方は後の段(パノラマのプレビュー・重ね表示・点群のプレビュー)。操作パネルの置き場は `panels.hideVolume` のまま。

#### 73.13.2. `MaskPreviewService` の数え上げ

```ts
new MaskPreviewService({ bridge, mask, site, settings, pano, schedule? })
// bridge: maskCount・maskCountCancel・maskServiceRetry(プレビューの口は §73.14.4・§73.15.2・§73.16.2)。mask: MaskService の status・volumes・tools・exportState・editing(effectiveVolumes・editingId は §73.14.4・§73.15.2)、
// 省ける toolsFailed・retryTools(道具の確かめの IPC の失敗と確かめ直し)。
// settings: panels.mask の入切(§73.14.4)。pano: 表示しているパノラマと読み直し(§73.14.4)。
// site: { handle(), mask() }(openHandle と capabilities().mask)。schedule(run, ms): 取り消しの関数を返す時計(既定は setTimeout)
serviceState: Signal<MaskServiceState>            // main の知らせのまま(bundle を替えると idle)
block: Signal<MaskPreviewBlock | null>            // 'notReady' | 'stopped' | 'unavailable' | 'nodeNotFound' | 'nodeTooOld' | 'cliNotFound'
counts: Signal<ReadonlyMap<string, MaskCount>>    // 区画の id → 数
countFailed: Signal<boolean>
countRunning: Signal<boolean>                     // 数え上げの頼みの応えか間引きを待っている(§73.13.3)
setSectionOpen(open) / sync() / retry() / serviceEvent(event)
type MaskCount =
  | { kind: 'counting'; done; total; found: readonly number[]; unreadable }
  | { kind: 'done'; total; found: readonly number[]; unreadable };   // found は写る地点の imageId(届いた順)
```

- Angular の effect を持たない素の部品。app.config の工場が作り、`bridge.onMaskService` を `serviceEvent` へつなぎ(解除しない)、`effect(() => preview.sync())` と、右パネルの区画が `mask` で開いているかを `setSectionOpen` へ入れる effect(行のホバーを外す effect と同じ値)を置く。root の始めに作る(`inject(MaskPreviewService)`。UT-9550)。`sync()` は入力の signal(サイト・区画の開閉・`block`・道具・書き出し・区画の列)を読んで頼む・取り消す。何度呼んでもよい。
- **使えない理由(`block`)**: 機能の口が偽か、状態が `ready`・`none` でなければ `notReady`。道具の確かめ(`MaskService.tools`)が `ok: false` ならその理由(無ければ `nodeNotFound`)。道具の確かめの IPC が失敗・reject した(`tools()` が null で `MaskService.toolsFailed` が真)なら `unavailable`(UT-10003)。ヘルパーが `stopped` なら `stopped`。`unavailable`(道具の確かめは通った・まだなのに、main がヘルパーを起こせない)なら `unavailable`(理由が分からないので `nodeNotFound` に寄せず、「マスクのヘルパーを使えないため、…」と出す。UT-9565)。理由は状態の知らせと `tools()` から取り、`maskCount` の誤り(ヘルパーが使えないときも IVION のサイトと同じ `unsupported`)からは決めない(UT-9540)。
- **進める条件**: サイトが開いていて機能の口が真・区画「マスク」を開いているか、マスクの編集のセッションの間(`MaskService.editing`。浮かせた編集の枠で右の枠が別の区画でも続け、セッションが終わって区画を開いていなければ止める。全体のレビューの直し。UT-9633)・`block` が null・道具の確かめが `ok: true`(まだ引けていなければ待つ)・書き出していない(`exportState` が `running` でない)。この「開いている」はプレビュー・重ね表示・点群のプレビュー(§73.14.4・§73.15.2・§73.16.2)にも同じく効く。
- **数える区画**: 保存してある区画(`MaskService.volumes`)のうち、形の読める(`maskShapeOf` が null でない)もの。形の読めない区画はヘルパーも断り、頼みの全体が `invalidArgument` になるので送らない(行に数を出さない)。区画が無ければ頼まない(UT-9536)。
- **数え直しのきっかけ**: 区画の列を見るたびに、前に見た形(id → `MaskShape`)と `sameMaskShape` で比べ、新しい id か形の違う区画があれば数え直しの印を付けて間引きを始め直す。名前・処理だけの変更では頼まない。消えた区画の数は捨て、形の替わった区画の数もすぐ捨てる(数え直しが届くまで、行は前の形の数でなく「数え中…」。UT-9537・UT-9564)。進める条件が揃っていて印があれば、`MASK_COUNT_DEBOUNCE_MS` の後に(時計が鳴ったときに入力を読み直し、進める条件が崩れていれば頼まずに印を残す。入力が替わった直後で effect がまだ流れていないときのため。UT-9563)、その時の区画の全部を新しい番号で `maskCount(handle, request, volumes)` へ送る(数え終えた形の分は main の台帳が `full` で返す)。数えている途中に新しい形が出ても同じく間引きの後に送り直す(前の頼みは main が取り消す)。番号はアプリの間ずっと増やす。
- **知らせ**: `count` は今の頼みの番号のものだけを採り、今の区画にある id の行だけを当てる。`full: true` は置き換え、`full: false` は `done`・`total` を知らせの値にし、`found` を後ろへ足し `unreadable` を足す。`done >= total` で `done` の姿(地点が 0 なら 0 / 0 で `done`。UT-9538)。`state` は `serviceState` に入れ、`sync()` する。
- **止めると続き(統合の計画の Review Focus 2)**: 進める条件が崩れたとき(区画を閉じる・書き出しが始まる・使えなくなる)、間引きの待ちを捨て、応えを待つ頼みがあれば `maskCountCancel()` を送って印を残す(待ちだけなら取り消しは送らない)。条件が戻ると、間引きの後に頼み直す(main の台帳が残りだけを数える)。取り消した頼みの後から届く知らせ・応えは捨て、数は残す(UT-9539)。
- **応え**: 今の頼みの応えだけを採る。成功は何もしない。`aborted` は main が先に取りやめた(書き出しが始まった・bundle が替わった)もので、失敗にせず、進める条件が一度崩れた後に続きを頼む(同じ入力のまま頼み直しを繰り返さない)。ほかの失敗と reject は `countFailed` を真にし、次の新しい形で頼み直す(頼むときに偽へ戻す。UT-9541)。進める条件が崩れた間に `countFailed` が真なら印を付け、次に進められるとき(区画を開き直す・書き出しが終わる)にも試し直す(一時の失敗のまま「数えられません」を残さない。開いたままでは同じ入力で頼み直さない。UT-9634)。
- **bundle を替える(Review Focus 1)**: handle か機能の口が替わったら、待ち・頼み・前に見た形・数・`countFailed` を捨て、`serviceState` を `idle` に戻してから入力を読み直す(前の bundle の `stopped` で止めたままにしない)。前の頼みの取り消しは送らない(main が bundle を閉じるときに止める。機能の口が偽のサイトへ IPC を出さない。UT-9542)。
- **`retry()`**: `block` が `stopped` か `unavailable` で、機能の口が真のサイトを開いているときだけ、印を付け `countFailed` を偽にする。道具の確かめの IPC が失敗していれば `MaskService.retryTools()` で確かめ直す(通れば `block` が外れて頼む)。ほかは `maskServiceRetry(handle)` を送る(応えは待たず、reject は捨てる)。main が起こし直せるようにすると `idle` を知らせ、`block` が外れて頼む(UT-9543・UT-10003)。
- **`MaskService.toolsFailed`・`retryTools()`**: `maskTools` が Result の失敗か reject なら `toolsFailed` を真にする(引き直しは次の `follow` か `retryTools()`)。`retryTools()` は機能の口が真のサイトで、`tools()` が null で `toolsFailed` が真のときだけ引き直す。引き始めに偽へ戻す(UT-10003 c)。
- **`countRunning`**: 数え上げの頼みの応えか間引きを待っている間だけ真(`sync()`・時計・応えのたびに合わせる)。道具の確かめの前・区画を閉じた・数え終えた・main の取りやめの続きを待つ間は偽(UT-10004 b)。

#### 73.13.3. 行の数とヘルパーの知らせ

- `maskCountText(count, block, failed, running = true)`: `block` があれば `mask.count.blocked`(「—」)、`failed` なら `mask.count.failed`(「数えられません」)、数が無ければ、数え上げが動いている(`running`。区画の行と属性の欄は `countRunning()` を渡す)なら `mask.count.waiting`(「数え中…」)、動いていなければ `mask.count.blocked`(「—」。道具の確かめの前・数え上げを進めるものが無い間に「数え中…」を出し続けない。UT-10004 a)、`counting` は `mask.count.counting`(「数え中 {done} / {total}」)、`done` は写る地点が無ければ `mask.count.none`(「写らない」)、あれば `mask.count.found`(「写る {count} 枚」)。
- `maskCountNotes(count, block, failed, panorama)`: 添え書きの列。使えない・失敗でなく、読めなかった地点があれば `mask.count.unreadable`(「(読めないパノラマ {count} 枚)」。写らないと見分ける)、パノラマの方式が `none` なら `mask.count.panoramaNone`(「(パノラマ: なし)」)(UT-9544)。
- 写る地点・読めない地点が 1 つのときは単数の鍵 `mask.count.foundOne`・`mask.count.unreadableOne` を使う(英語の「In 1 panorama」。辞書に複数形のしくみが無いため。UT-9635)。
- 区画の行(`mask-panel.ts`): 2 行目の処理の要約(`mask-summary`)の下に `mask-count`(文言と添え書きを空白でつなぐ)。形の読めない行には出さない。ツールチップは `block` の理由(`mask.count.block.<理由>`。使えるなら無し)。
- `block` が `stopped` か `unavailable` の間、状態の行の下に `mask-service-notice`(`stopped` は `mask.service.stopped`。「マスクのヘルパーが続けて止まったため、数え上げとプレビューを使えません。」、`unavailable` は `mask.service.unavailable`。「マスクのヘルパーを使えないため、数え上げとプレビューを使えません。」)と `mask-service-retry`(`mask.service.retry`。押すと `retry()`)を出す(UT-9546・UT-10009)。

#### 73.13.4. 当たるパノラマの一覧

- `maskHitRows(found, datasets, shown, unknownLabel?)`: `found` の順に `{ imageId, label, index, navigable }`。`imageId` を `データセットの番号 × 1,000,000 + 番号` に分け、ラベルは「データセット名 #番号」(データセットの行が無ければ `unknownLabel(番号)` を名前にする。既定は番号の文字)。`navigable` は `shown`(表示しているパノラマの imageId)にあるときだけ真(UT-9545)。
- 属性編集のモードの部品(`mask-attributes.ts`)の処理の欄の下に `mask-attr-panos`。編集のセッション(`HideVolumeService.session().targetId`)なら、行と同じ数の文言(`mask-attr-panos-count`。添え書きのパノラマの方式は処理の欄の今の値)と、行 `mask-attr-pano`(`data-image-id`)。`shown` は `PanoViewService.panos()` の imageId、データセットは `SiteService.datasets()`、行の無いデータセットは `mask.attr.hits.dataset`(「データセット {id}」)。移れない行は `aria-disabled` で、ツールチップに `mask.attr.hits.hidden`(移れる行は `mask.attr.hits.open`)。押すと移れる行だけ `PanoViewService.open(imageId)`。データセットを表示に戻すと移れる行になる(統合の計画の Review Focus 5)。追加のセッションは `mask-attr-panos-unsaved`(「保存すると数えます」。UT-9547)。
- `PanoViewService.all`: main が送ったパノラマの全部(非表示と、表示していないデータセットのものを含む)を読むだけの signal で出す(点群の無いデータセットの地点は main が送らないので入らない。UT-9548)。今の読み手は無い(移れるかは `panos()` で決め、一覧のラベルは `SiteService.datasets()` から作る)。

#### 73.13.5. 試験の口

`MaskProbe`(§73.6.3)に 2 つの鍵を足す(`parseMaskProbe` は鍵の過不足を断る。UT-9488・UT-9549。後の段で `panoPreview`(§73.14.4)・`overlay`(§73.15.2)・`cloudPreview`(§73.16.2)を足した):

```ts
service: MaskServiceState                       // MaskPreviewService.serviceState
counts: readonly { id; kind: 'counting' | 'done'; done; total; found: readonly number[]; unreadable }[]   // counts の行(done の姿は done = total)
```
