<!-- detailed-design.md のパーツ(§73 マスクの続き 2。§73.12〜 のプレビューと数え上げ(統合の手順 4b))。節番号(§)は通し番号。§73 の頭と §73.1〜§73.6 は mask.md、§73.7〜§73.11 は mask-export.md。目次: ../detailed-design.md -->

### 73.12. マスクのヘルパー(プレビューと数え上げの土台)

パノラマのプレビュー・重ね表示・点群のプレビュー・写るパノラマの数え上げは、どれも core の `sharp` か `.nvr` の深度を辿るので、Electron のプロセスでは動かせない。書き出し(§73.8)と同じく、main が Electron の外の Node で CLI の `mask-service`(マスクのヘルパー)を子プロセスとして起こして任せる(統合の設計 §5.7。bundle-editor の機能設計 06 §4.17〜§4.24)。bundle-editor では読み取りプロセスが持っていたヘルパーのホスト・数え上げの台帳・順を、SiteVantage では main(`src/main/mask/`)に置く。

- 行の形は core の `mask/service-protocol.ts` のまま(1 行 1 JSON、バイト列は base64)。使う頼みは `overlay`・`preview`・`cloudPreview`・`count` の 4 つ。出力先の確かめ(`checkOutput`)は、ヘルパーを使わず読み取りプロセスで行う(§73.2.4。4a で要るため)。
- 地点は main とレンダラの間では `imageId`(`(データセットの位置 + 1) × 1,000,000 + info.list の番号`)で表し、ヘルパーへ渡すときだけ main が `{ dataset: フォルダ名, index }` に直す。bundle の中の名前はレンダラへ出さない。
- 区画・地点・設定は頼みごとに渡し、ヘルパーは状態を持たない。台帳はホストが持つ(ヘルパーを起こし直しても数え終えた分を失わない)。
- §73.12.1〜§73.12.3 は Electron に依らない土台(鍵・台帳と順・ホスト)。配線(IPC・読み取りプロセスからの地点の一覧)は §73.12.4 から。

| ファイル | 中身 |
|---|---|
| `src/shared/mask-keys.ts`(新規) | `maskShapeKey`・`maskPaintKey`(§73.12.1。純粋) |
| `src/main/mask/hit-ledger.ts`(新規) | `HitLedger`・`HitResult`・`KeyStatus`(§73.12.2。bundle-editor の `reader/hit-ledger.ts` の写し) |
| `src/main/mask/hit-counter.ts`(新規) | `countItems`・`volumeCenter`・`CountPano`・`CountVolume`・`CountItem`(§73.12.2) |
| `src/main/mask/service-host.ts`(新規) | `MaskServiceHost`・`MASK_SERVICE_STOP_MS`(2 秒)・`MASK_SERVICE_MAX_CRASHES`(2)・型 `MaskHostState`・`MaskHostPano`・`MaskHostDeps`・`MaskHostCall`・`MaskHostError`(§73.12.3) |
| `src/shared/be-core.ts` | 値 `resolveExportSettings`・`normalizeVolume`、型 `ProjectExport`・`Mask2d`・`ErrorCode` と、`service-protocol.ts` の行の型(`checkOutput` の分を除く)を足す |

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
| `status(key)` | `{ done, total, found }`。`done` は記した地点の数(読めない地点を含む)、`total` は地点の全数、`found` は `'hit'` の地点(並びの順。UT-9503) |
| `remaining(keys)` | 記していない (地点, 鍵) の組(地点の順、地点の中は渡した鍵の順) |

**数える順(`countItems`)**: 数え直しの要る区画(どれかの地点で台帳に無い鍵)の集合について、各地点の「区画の中心との水平の距離の最小」の昇順に並べ、地点ごとに台帳に無い鍵の組 `{ pano, keys }` を作る。残りの無い地点は出さず、距離の等しい地点は渡した順のまま。同じ鍵の区画は 1 つに数える(UT-9504)。写りそうな地点から先に数えて、行の数が早く埋まるようにする(結果は順に依らない)。

- 区画の中心(`volumeCenter`)は core の `volumeCorners` の隅(サイトの座標)の x・y の平均。矩形は中心、多角形は頂点の平均になる。bundle-editor は `shape` の座標(rect の中心・多角形の外接矩形の中心)を使っていて、垂直・自由の区画では `shape` が面の局所の座標なので順が狂う。ここではサイトの座標で測る(UT-9505)。
- 距離は x・y だけで測る(高さを入れない)。

#### 73.12.3. ヘルパーのホスト(`MaskServiceHost`)

開いた bundle ごとに 1 つ作る(作るのは §73.12.4 の `MaskServiceBackend`)。ヘルパーを 1 つまで持ち、4 つの頼みを中継する。差し替え(同じ種類の新しい頼みが来たら前のものを `ABORTED` にする)はヘルパーが決め、ホストは取り消しと応えを中継するだけ。頼みごとの時間切れは置かない。

```ts
new MaskServiceHost({ locate, spawn, bundlePath, panos, onState, onCounted, env? })
host.overlay({ pano, volumes, occlusion, level, coarse }): MaskHostCall<OverlayValue>
host.preview({ pano, volumes, masks2d, export }): MaskHostCall<readonly { region, mime, bytes }[]>
host.cloudPreview({ volumes: [{ id, volume }] }): MaskHostCall<CloudPreviewValue>
host.count({ volumes, occlusion }): MaskHostCall<null>
host.retry() / host.shutdown() / host.state / host.ledger / host.pid・host.kill()(試験の口)
// MaskHostCall<T> = { id, promise, cancel() }。promise は誤りのとき { code } で reject する
```

**状態と起こし方**

| 状態 | いつ |
|---|---|
| `idle` | 作った直後、`retry()` の後。子を起こしていない |
| `starting` | 最初の頼みで `locate()`(`MaskTools`。§73.7)を確かめている間と、子を起こして `ready` の行を待つ間 |
| `ready` | 子が `{ t: 'ready' }` を書いた(ヘルパーの 2 つの worker が bundle を開けた) |
| `unavailable` | `locate()` が `ok: false`(か reject)。待っている頼みは `MASK_SERVICE_UNAVAILABLE`。次の頼みで `locate()` を確かめ直す(UT-9506) |
| `stopped` | 続けて 2 回落ちた。待っている頼みと以後の頼みは `MASK_SERVICE_UNAVAILABLE` で、子を起こさない(UT-9508) |

- 状態が変わったときだけ `onState` を呼ぶ。
- 起こし方: `spawn(node, [cliEntry, 'mask-service', bundlePath], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'], env })`(`env` は既定で `process.env`。malloc の環境変数は CLI の入口が付ける)。標準出力を `LineSplitter`(§73.8.1)で行に分け、標準エラーは読み捨てる(読まないとパイプが詰まる)。標準入力に `error` の受け手を付ける(子が先に終えたときの EPIPE)。子の終わりは `close` か `error` の早い方で 1 回だけ決める。
- `ready` の前の頼みは溜め、`ready` で受けた順に送る。`ready` の後の頼みはすぐ送る(UT-9507)。

**落ちたとき**

- 止めていない子の終わり(`close`・`error`・`spawn` が投げた)は「落ちた」として数を 1 足す。ヘルパーの `res` か `counted` の行を受けるたびに 0 に戻す(`ready` では戻さない)。bundle-editor は `res` だけで戻していたが、長い数え上げの途中に `counted` を受けながら 2 回落ちて止まらないよう、`counted` も数に入れる(UT-9508)。
- 数が `MASK_SERVICE_MAX_CRASHES`(2)に達したら `stopped`。それ未満なら `starting` にして起こし直し、待っている頼みを新しい子へ送り直す。`count` は送るたびに台帳の残りで組み直し、残りが無ければ送らずに `null` で応える(UT-9510)。
- `retry()`: `stopped` のときだけ、落ちた数を 0 に戻して `idle` にする(子は起こさない。次の頼みで起こす。UT-9509)。ほかの状態では何もしない。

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
- `counted` の行: 子の id から頼みを引き、地点(`フォルダ名/番号`)を `imageId` に直して、送った鍵ごとに台帳へ記す(`hits` にあれば `'hit'`、無ければ `'miss'`、`error` なら `'unreadable'`)。頼みが生きていれば `onCounted(頼みの id, [{ key, status: ledger.status(key), hit }])` を呼ぶ(`hit` は当たったときだけその `imageId`、ほかは null)。知らない地点は捨てる(UT-9514)。
- `cancel()`: まだ送っていなければ捨てる。送っていれば `{ t: 'cancel', id }` を書く。どちらも `ABORTED` で reject する。数え上げは子の id の対を残し、取り消した後に届いた `counted` も台帳に記す(`onCounted` は呼ばない)。応え済みの頼みの `cancel()` は何もしない(UT-9511)。
- JSON でない行・`fatal` の行は捨てる(`fatal` の後の `close` で落ちたと数える)。数十 MB の 1 行(重ね表示)も `LineSplitter` が塊の数 × 行の長さの写しを作らずに 1 行にする(UT-9512)。

**止め方(`shutdown()`)**

- 待っている頼みを `ABORTED` にし、子の標準入力を閉じて `MASK_SERVICE_STOP_MS`(2 秒)待ち、止まらなければ `SIGKILL` してもう 2 秒まで `close` を待つ。止めた後の `close` は落ちたと数えない(UT-9513)。
- `shutdown()` の後は起こさない: 以後の頼みは `ABORTED`。`locate()` を待つ間に止めたら、結果が来ても起こさない。
- bundle を閉じるときは、読み取りプロセスが bundle を閉じる前にホストを止める(ヘルパーの worker も bundle を開いているため。Windows のファイルの錠)。呼ぶのは §73.12.4。
