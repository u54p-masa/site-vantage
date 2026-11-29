<!-- detailed-design.md の分割パーツ(15. パノラマの物の切り出しと点群のラベル付けのうち 15.6〜15.16。パノラマの幾何・点群への写し・保存・IPC・画面の部品・試験の口)。§15〜§15.5 は ai-label.md、§15.17(推論の口)は ai-label-provider.md。目次: ../detailed-design.md -->

### 15.6. パノラマの切り出し(main)

#### 15.6.1. 画像の一覧と `.nvr` の読み

- 一覧: `GET {instance}/api/site/{siteId}/images` を認証付きで読む。行ごとに `id`・`dataset_id`・`storage_file_path`・`hidden` と位置・向きを読み、型が合わない行・開いたサイトの準備できたデータセットに属さない行・`storage_file_path` の形(§8 の `isPanoPath`)に合わない行は数えて捨てる。位置と向きは `scs_location`(数値 3 つ、サイト座標)と `scs_orientation`(数値 4 つ [w, x, y, z]、局所 → サイト)で(kke の実物で確かめた。§15.16)、読みは `pano-source.ts` の `parseImageRow` の 1 か所に閉じる。
- 姿勢: サイト座標の位置 `p` と、局所 → サイトの回転の四元数 `q`(BE の core の `rotateByQuat` と同じ `[w, x, y, z]` と向き)へそろえて返す。一覧の値がデータセットの座標なら、そのデータセットの `site_transform`(§5.4 の 12 項)を倍精度で当てる。
- `.nvr`: `SiteSession` の `PinSource` の口で読む(一覧は `readApi('images')`、本体は `probe(datasetId, {storagePath})` で長さを求めてから `fetchTo` で全体を §5.5 の 206 の契約で受ける)。署名付き URL への差し込みと、PIN したサイトのキャッシュの記録からの読み(§8)は `SiteSession` の側が持つ。上限 256 MiB(`probe` の長さで先に見る)。キャッシュへは書かない。
- 取得は `AiService` が要求 ID ごとの `AbortController` で切る。読めない・404・上限超え・形の不正は、そのパノラマを理由 `panoNetwork`・`panoNotFound`・`panoCorrupt` で飛ばす。

#### 15.6.2. worker thread との受け渡し

`AiService` が最初の要求で `new Worker(dist/main/pano-worker.mjs)` を 1 本作る。

| 向き | 種類 | 中身 |
|---|---|---|
| → | `faces` | 世代、要求 ID、`.nvr` のバイト列(transfer) |
| ← | `faces` | 要求 ID、面 6 枚の RGB(transfer) |
| → | `merge` | 世代、要求 ID、面ごとの物のマスクと確からしさ(応答の塊のまま transfer) |
| ← | `merged` | 要求 ID、和の格子・縁の格子(4,096 × 2,048 の 1 ビット、各 1 MiB)、物の数 |
| ← | `failure` | 要求 ID、理由(`panoCorrupt`) |

- 世代が今と違う通知は両側で捨てる。worker は段の間で世代を見る。取り消しで 2 秒たっても次の通知が来なければ `terminate` し、次の要求で作り直す。
- 正距円筒と面の画像は worker の中だけで持ち、`faces` を返したら捨てる。`merge` に要るのは面の幾何だけなので、正距円筒を持ち越さない。

#### 15.6.3. 正距円筒の組み立て(`nvr.ts`・`image-decode.ts`・`equirect.ts`)

- 型: エントリの数が 160 なら正距円筒、240 ならキューブ。他と、フッタのハッシュの不一致は `panoCorrupt`(分解は BE の `NvrArchive.parse` の検査を写す)。
- 段: 正距円筒の横の画素は、正距円筒の型で `8 × タイルの幅`、キューブの型で `4 × 面の一辺(2 × タイルの幅)` とする。段 0 から順にタイルの見出し(JPEG の SOF・WebP の VP8/VP8L の見出し)だけを読んで横を求め、4,096 以上になる最も浅い段(無ければ段 3)を選ぶ。選んだ段のタイルだけを復号する。
- 復号: JPEG と WebP を WebAssembly の復号器(libjpeg-turbo・libwebp の wasm 版)で RGB にする。他の形式は `panoCorrupt`。
- 写し: 出力の画素 `(x, y)` の中心の方向 `equirectDirection(4096, 2048, x + 0.5, y + 0.5)` を、正距円筒の型は `equirectPosition`、キューブの型は `cubePosition` で段の位置へ写し、双線形で補う。外へはみ出す近傍は `wrapEquirectPixel`・`wrapCubePixel` で引く。段の横がちょうど 4,096 の正距円筒は写さずに並べる。

#### 15.6.4. 面の切り出し(`cube-faces.ts`)

- 視野を広げた面: 面 `f` の位置 `(a, b)`(面の一辺 `S` = 1,008)から `u = (2a / S − 1) · s`・`v = (2b / S − 1) · s` とし、BE の `cubeDirection` の面ごとの式(前 `(1, −u, −v)` など)に入れて正規化した方向とする。`s = tan 55°`(視野 110°)。これを `wideFaceDirection(S, f, a, b)` として `shared/pano-geometry.ts` に置く。
- 逆 `wideFacePosition(S, f, d)`: 面の軸の成分が正で、`|u|`・`|v|` ≦ `s` のとき `(a, b)` を返し、他は null。
- 面の画像: 画素の中心の方向を `equirectPosition` で正距円筒の位置へ写し、双線形で補う。

#### 15.6.5. 正距円筒への戻しと結合(`face-merge.ts`)

- 面の足跡: 面ごとに、視野に入る正距円筒の画素を行ごとの列の区間で持つ(幾何が一定なので worker の生存中は 1 回だけ求める)。
- 物の戻し: 物の面の上の外接矩形の周を正距円筒へ写した範囲(極の方向を含めば経度の全周)と面の足跡の共通部分の画素だけを走査し、`wideFacePosition` の床の画素のマスクのビットで物の画素を決める。物は正距円筒の行の区間の列(RLE)で持つ。
- 縁で切れた物: 面のマスクの立った画素のうち、面の縁から 2 px 以内(`a < 2`・`a ≥ S − 2`・`b` も同じ)のものがある物。
- 結ぶ対: 視野の重なる面の組(向かい合う 3 組を除く 12 組)の物どうし。
  - 重なり: 2 つの面の足跡の共通部分に限った 2 つの物の IoU が 0.3 以上(共通部分に限った和が 0 なら結ばない)。
  - 接触: どちらかが縁で切れた物で、一方を 2 px(チェビシェフ距離。横は輪、上下の端は `wrapEquirectPixel`)広げたものと他方が交わる。
- まとめ: 結びを union-find でたどり、集合の数を物の数とする。
- 和の格子: 全部の物の画素の和。結びの有無に関わらず同じになり、結びは物の数(重複して数えない)にだけ効く。
- 縁の格子: 5 × 5 の近傍に和の内の画素と外の画素が共にある画素(和の境から 2 px 以内)。

### 15.7. 点群への写し(ラベルの worker)

#### 15.7.1. 読む点と保持

- 読み取り: 体積の計測の全解像度の読み取り(§11.4 の `volume-reader.ts`)を、交わりの判定を受ける形 `full-res-reader.ts` に切り出して共有する(取り込みのときに行う)。ラベルの判定は「ノードの箱を `siteBox` でサイトへ移した外接箱が、パノラマの位置を中心とする半径 r の球と交わる」。可視性のマスク・proxy・`skip`・同時数・予算の返しは §11.4 のとおり。
- 見積もりと r の縮め: 階層の段階(塊だけを読む)で交わるノードの点数を足し、× 16 バイトが点の保持の上限を超えれば r を 0.8 倍して数え直す(機能設計 §14.9.2)。
- 使い回し: `AiRun` は読む前に、交わるノードの名前の列を worker へ送り、worker が持っていないものだけを読む。
- 点の形: `NodeDecoderService.decode` を色を作らずに呼び、位置(ノードの最小の角からの単精度)・`nodeMin`(倍精度)・`indices`(§15.1.4)を worker へ transfer する。worker は `S` を倍精度で当てて、計算の原点 `O`(最初のパノラマの位置を 1 m に丸めた点)からの単精度の位置と元の番号の 16 バイトで持つ。
- 保持: ノードごとに、最後に使ったパノラマの番号で LRU。上限を超えたら古いノードから捨てる。

#### 15.7.2. 奥行きの格子と見えの分類(`depth-grid.ts`)

- 局所の方向: 点 `x` に対し `v = R(q)⁻¹ (x − p)`(`rotateByQuat` に共役の四元数)。距離 `d = |v|`。`d < 0.5 m` か `d > r` の点は写さない。
- 格子の位置: 奥行きは `equirectPosition(2048, 1024, v)`、切り出しは `equirectPosition(4096, 2048, v)` の床。
- 作る段: 点を 1 回なめて格子ごとの `dmin`(mm の整数、Uint16)と点の数(Uint8、255 で頭打ち)を求め、続けて格子ごとに 3 × 3 の近傍(横は輪、上下の端は `wrapEquirectPixel`)から 2 つを求める。
  - `near`: 近傍の `dmin` の最小(Uint16)。
  - `unknown`(1 ビット): 近傍の点の数の和が 3 未満、または近傍の `dmin` の最大 − 最小 > `max(0.3 m, near × 5%)`。
- 分類 `classify(cell, d, inMask, onEdge)`: 機能設計 §14.9.3 の表の順に、`unknown` → 不明、`d > near + max(0.1 m, d × 1%)` → 隠れた、`onEdge` → 不明、`inMask` → 見えて当たった、他 → 見えて当たらない。
- 奥行きの幅の判定は表の `d × 5%` の代わりに `near × 5%` を使う。差が出るのは `d` が `near` より遠い点だけで、その点は不明でなければ隠れたになり、どちらも割合の分母に数えないので、ラベルの結果は同じになる。こうすると判定が格子だけで決まり、作業の置き場に `dmin` と点の数を残さずに済む。
- 1 回目と 2 回目は同じ `classify` を使う。

#### 15.7.3. 合算の 2 回(`label-candidates.ts`・`work-files.ts`)

- 1 回目(パノラマごと): 保持している点を分類し、見えて当たった点を候補に足す。候補はノードごとに、点の数の長さのビット列(重複を除く)と、番号と単精度の位置の列で持つ。続けて作業の置き場へ 1 ファイルを書く。
- 作業のファイル: OPFS(`navigator.storage.getDirectory()`)の `ai-work/<実行 ID>/<順番>.bin` に、worker の `createSyncAccessHandle` で書く。中身は見出し(形式の版・画像 ID・`p`・`q`・r)、和の格子、縁の格子、`near`、`unknown` の順で、1 枚 6.25 MiB と見出し。
- 2 回目(全パノラマの後): 済んだパノラマ(飛ばしたものを除く)を外側の繰り返しにし、そのファイルを 1 回だけ読んで、位置が `p` から 0.5 m 以上 r 以内の候補を分類する。候補ごとの当たりと全体(当たり + 当たらない)を Uint16 で数え、全体が 1 以上で 当たり ÷ 全体 ≧ 割合 の候補をラベルにする。候補は 4 m の格子で束ね、球と交わる束だけを見る。
- 結果: 点の指しをデータセットの ID の昇順・ノードの名前の昇順(文字列の比較)・番号の昇順に並べ、点数と、サイト座標の軸にそろえた範囲(`O` を倍精度で足し戻す)を返す。
- 片付け: 実行の終わり・取り消し・失敗で `ai-work/<実行 ID>/` を消し始め、終わりを待たない。アプリの起動のとき、renderer が `ai-work/` の下を全部消す(アプリは同時に 1 つしか起動しない)。

#### 15.7.4. worker との受け渡し(`label-protocol.ts`)

| 向き | 種類 | 中身 |
|---|---|---|
| → | `begin` | 世代、`O`、データセットごとの行列 12 項、条件(割合)、上限(保持・候補・格子) |
| → | `need` | 世代、ノードの列(データセット・名前)。← `missing` で持っていないものを返す |
| → | `node` | 世代、データセット、名前、`nodeMin`、位置、`indices`(transfer) |
| → | `pano` | 世代、順番、画像 ID、`p`・`q`・r、和の格子・縁の格子(transfer) |
| ← | `panoDone` | 順番、分類ごとの点の数、候補の数 |
| → | `finish` | 世代 |
| ← | `result` | 点の指し(§15.8.2 の符号化の前の、ノードごとの番号の列。transfer)、点数、範囲 |
| ← | `failure` | 理由(`memory`・`tooBroad`・`workFile`) |

- 上限: 点の保持 1.2 GiB・候補 2,000 万点・格子と作業 0.4 GiB(機能設計 §14.9.2 の仮置きの値)。worker が持つバイト数を数え、候補が上限を超えたら `tooBroad`、他が超えたら `memory` を返して持つものを捨てる。
- worker の例外・`error` イベントは実行の失敗とし、`AiRun` が `terminate` して次の実行で作り直す。

### 15.8. ラベルの保存の形式と版

#### 15.8.1. 記録

保存先の口(機能設計 §13.3)に置き場「ラベル」を足し、範囲(インスタンスの URL とサイト ID)ごとの記録とファイルを、配置と同じ操作(一覧・取得・保存・削除・ファイルの書く・読む)で扱う。`label-repository.ts` はこの操作だけに依り、保存先の種類を知らない。取り込みの前の単体試験は、同じ操作を持つメモリの実装で行う。

記録の中身(JSON、`schemaVersion: 1`):

| キー | 中身 |
|---|---|
| `name`・`color`・`createdAt` | 名前(64 字まで)・色の番号(0〜11)・ISO 8601 |
| `method`・`prompt`・`samPrompt` | 方式・指示・SAM に渡した語 |
| `models`・`tier`・`precision`・`form` | 使ったモデルの ID と revision・段・精度・形 |
| `conditions` | `{radius, ratio, threshold}` |
| `panoramas` | 使ったパノラマの `{imageId, radius}` |
| `skipped` | 理由のコード → 枚数 |
| `datasets` | データセットの ID → 点群の版(§15.8.3) |
| `pointCount`・`bounds` | 点数・範囲(`{min, max}`、サイト座標) |
| `pointsFile` | 点の指しのファイルの名前(`points.svl`)・大きさ・SHA-256 |
| `superseded` | 置き換え済みの印(§15.8.4)。通常は無い |

#### 15.8.2. 点の指しのファイル `points.svl`

| 部分 | 形 |
|---|---|
| 見出し | 印 `SVL1`(4 バイト)、データセットの数(u32 LE) |
| データセットごと | データセットの ID(u32 LE)、ノードの数(u32 LE) |
| ノードごと | 名前の長さ(u8、1〜32)、名前(ASCII の `r` と `0`〜`7`)、点数(u32 LE)、本体の長さ(u32 LE)、本体 |
| 本体 | 昇順の番号の差の LEB128(先頭は番号そのもの)を `deflate-raw` で圧縮したもの |

- 符号化と復号は `shared/label-codec.ts` の 1 か所。renderer は `CompressionStream`・`DecompressionStream`、main は `zlib` の同じ形式を使う。
- 読みの検証: 印・長さ・名前の形・番号が昇順で重複しないこと・点数の合計が記録の `pointCount` と一致すること。外れたら「記録を読めない」とする。
- 上限: 点数 2,000 万、ファイル 128 MiB。`labels:save` は main で同じ検証を通してから書く。

#### 15.8.3. 点群の版(`cloud-version.ts`)

- データセットごとに `{metadataSha256, hierarchySha256, octreeLength}`。`hierarchy.bin` の全体は Range で 64 MiB ずつ読みながら SHA-256 を求め、`octree.bin` の長さは §8 の `probe` と同じく `Content-Range` の全長で読む。
- 覚え: `userData/ai/cloud-versions.json` に、データセットごとのファイルの `{etag, length}` と求めた版を置く。3 つのファイルの ETag と長さが覚えと同じなら求め直さない。ETag が無いファイルがあれば毎回求める。
- 求められない(読めない・取り消し)データセットは「確かめられない」として返し、覚えを書かない。PIN したサイトはキャッシュの記録から求める(取り込みのときにつなぐ)。

#### 15.8.4. 置き換えと読めない記録

- 置き換えの順: 新しい記録の点の指しのファイルを書く → 新しい記録を書く → 古い記録を消す。新しい側のどこかで失敗したら、書いた分を消して古い記録に触れない。古い記録を消せなければ、古い記録に `superseded: true` を書いて一覧から外す。
- 一覧のときの片付け: `superseded` の記録を消す。印も書けず同じ名前の記録が 2 つ残ったときは、`createdAt` の新しいほうを採り、古いほうを消す。
- `schemaVersion` が新しい・形が違う・点の指しのファイルが無い記録は、一覧に「読めない」として出し、削除だけを受ける。
- インスタンスの削除(`instancesRemove`)で、そのインスタンスの範囲のラベルを全部消す。

### 15.9. IPC

#### 15.9.1. 口の値の形と検証

口の一覧と役割の正は機能設計 §14.4。送り手の検査と `Result` は §3.2・§3.3 のとおり。ここには機能設計に無い値の形と検証だけを書く。

| チャネル | 引数の検証 | 成功の値 |
|---|---|---|
| `ai:status`・`ai:changed` | なし | `AiStatus`: `provider`(推論の口の種類。§15.17.2)・`installed`・`version`・`judgement`(`usable`・`unusable`・`probing`・`notInstalled`)・`reasons`・`modes`・`tiers`(選べる段)・`autoTier`・`tier`・`tierFallback`・`process`(推論の口の `ProviderState`。local は §15.17.4 の写し)・`form`・`precision`・`gpu`(`{name, totalMiB, freeMiB}`。`freeMiB` は調べのときの実際の空き)・`models`(`{id, licenseName}`)・`tokenSaved`・`job`(進行中の操作か null)・`notices`(知らせの理由のコード。今は `samSlow` だけ)・`running`(推論の錠の持ち主。§16.9.1)・`plates`(§16.9.1)・`bundledVersion`(同梱の版か null。§15.5.6) |
| `ai:install` | 操作が `install`・`update`・`rollback`・`remove`・`continueWsl`・`continueCpu`・`continueOlder` のどれか。源は省くか `file`・`bundled` | なし。ファイルの選択を取りやめたら `aborted`。源が `bundled` で同梱の配布物が無い・`continueCpu` で CPU のみの形の申し出を待っていない(§17.7.12)・`continueOlder` で古さの問いを待っていないときは `invalidArgument` |
| `ai:open-guide` | なし | `{opened: 'file' \| 'folder'}`。ガイドのファイルが無ければ `notFound`(§15.5.6) |
| `ai:open-install-log` | なし | なし。導入のログを OS のファイルの管理で選んで出す。ログが無ければ `notFound`、口が無ければ `unsupported`。パスは renderer へ返さない(ai-label.md §15.5.8) |
| `ai:install-consent` | モデルの ID が `manifest.json` の `models` にあり重複しない、64 件まで。同意は真偽 | なし |
| `ai:token-set` | 文字列で 8〜256 字、`[A-Za-z0-9_-]` だけ | なし |
| `ai:panoramas` | 取り回し番号 | `{imageId, datasetId, position, hidden}` の列(`position` はサイト座標の 3 つの数値) |
| `ai:prepare` | 取り回し番号、方式、指示(語は 1〜64 字、文は 1〜500 字。制御文字なし)、枚数(1〜100,000) | `{samPrompt}` |
| `ai:segment-pano` | 取り回し番号、画像 ID(一覧にあるもの)、方式、指示、しきい値(0.1〜0.9 の 0.05 刻み)、要求 ID(正の安全な整数で未完了と重ならない) | `{union, edge, objects, pose: {position, quaternion}}`(`union`・`edge` は 1 MiB の Uint8Array) |
| `ai:cancel` | 要求 ID | なし。main の新しい処理が止まった時点で返す(推論の部品の停止を待たない) |
| `ai:cloud-version` | 取り回し番号、データセットの ID の列(64 件まで、開いたサイトのもの) | データセットの ID → 版か null |
| `labels:list` | 取り回し番号 | `{id, name, color, pointCount, bounds, datasets, readable, reason}` の列 |
| `labels:load` | 取り回し番号、ラベル ID(文字列 128 字まで) | 点の指しのファイルのバイト列(renderer が復号する) |
| `labels:save` | 取り回し番号、記録の中身(§15.8.1 のキーと型・上限)、点の指し(§15.8.2 の検証)、置き換える ID か null | `{id}`。同じ名前があり置き換える ID が無ければ `duplicate` |
| `labels:rename` | 取り回し番号、ラベル ID、名前(1〜64 字、前後の空白を除いて空でない) | なし。同じ名前は `duplicate` |
| `labels:delete` | 取り回し番号、ラベル ID | なし |

- `ai:install-progress` は M→R のイベントで、§15.5.3 の段の名前・進み・点検の結果・同意を求めるモデルの表・古さの問いの版(`versions: {picked, bundled}`)・失敗の理由のコード・段の中の細かい進み(`detail` の種別と引数。ai-label.md §15.5.8)を運ぶ。スクリプトの出力の原文・パスを載せない。
- `ai:segment-pano` と `ai:prepare` は、取り回し番号がその時点の開いたサイトでなければ `aborted`。
- 不変条件: どの戻りにも、鍵・ポート・pid・導入先のパス・token・パノラマの画像・署名付き URL を載せない。

#### 15.9.2. 理由のコード

`Result` の失敗の種別 `inference`(実行を止める)と `skipped`(そのパノラマを飛ばす)の `reason`、判定の `reasons`、導入の失敗は、`shared/ai-api.ts` の次のコードに限る。文言は辞書の `aiLabel` にだけ置く。

| 区分 | コード |
|---|---|
| 判定 | `notInstalled`・`noGpu`・`oldDriver`・`noSamWeights`・`lowMemory`・`recordBroken`・`apiMismatch`・`probeTimeout`・`probeFailed`・`noTier`(文の指示だけ)・`providerLimits`(推論の口の上限が面の一辺に足りない) |
| 段の戻し | `modelMissing`・`gpuMemory`・`hostMemory`(PC のメモリ不足。理由が重なるときは全部を並べる) |
| 飛ばす | `panoNetwork`・`panoNotFound`・`panoCorrupt`・`faceFormat`・`faceTimeout`・`faceModel`・`responseShape` |
| 止める | `inferenceDown`・`inferenceResponse`・`startFailed`・`wslNetwork`・`portConflict`・`gpuMemory`・`cloudUnreadable`・`memory`・`disk`・`tooBroad`・`workFile`・`translateFailed`・`providerAuth`・`providerRateLimit`・`providerQuota`・`providerUnavailable`(最後の 4 つは推論の口の remote の種別。§15.17.3) |
| 知らせ | `samSlow`(使えるが SAM が遅い GPU。§15.5.5) |
| 導入 | `unsupportedOs`・`noGpu`・`oldDriver`・`lowMemory`・`noDisk`・`noWsl`・`wslNoGpu`・`noUv`(使う uv が無い・動かない。§66.4)・`packageHash`・`manifest`・`envFailed`・`verifyFailed`・`gated`・`fetchFailed`・`cancelled`・`verifyTorch`・`verifyCuda`・`verifySam`・`verifyLlamaMissing`・`verifyLlamaTag`・`verifyLlamaCuda`・`verifyOpen3d`(形の確かめ `verify env` の通らなかった理由。§15.5.9) |

#### 15.9.3. 設定

`settings.json` に `aiLabel: {method, radius, ratio, threshold, tier, provider}` を足す(既定と範囲は機能設計 §14.12。`tier` は `'auto'` か段の番号、`provider` は `PROVIDERS` にある種類で、今は `'local'` だけ)。キーが無い・値が範囲の外・表に無い種類なら既定にする。`settings:update` の `aiLabel` は 6 つの部分ごとに受け、範囲の外は `invalidArgument`。`provider` の変更は次のアプリの起動から効く。保存した段が選べないときの自動への戻しは `ai-judge.ts` が判定の時に行い、設定の値は書き換えない(GPU を戻せば元の段に戻るため)。

### 15.10. サービスと画面の部品

#### 15.10.1. 状態の持ち方

| 状態 | 持ち主 | 備考 |
|---|---|---|
| 導入・判定・推論の部品の状態 | main の `AiService`。renderer は `ai-status.service.ts` の写し | `ai:changed` を唯一の入力にする |
| 導入の進みと段の始まりの時刻 | renderer の `ai-status.service.ts`(`installProgress`・`stageSince`) | `ai:install-progress` の写しと、段の変わった進みを受けた時刻(経過の表示。ai-label.md §15.5.8) |
| 節の状態(機能設計 §14.5.6) | `ai-label.service.ts` | 導入の状態と実行の状態から算出する `computed` |
| 条件・方式・段 | `settings.service.ts` の写し | 変えた時点で `settings:update` |
| 対象の選び | `ai-label.service.ts` | サイトの世代ごと。閉じると捨てる |
| 実行 | `AiRun` の 1 個 | 世代・`AbortController`・進捗。終われば捨てる |
| ラベルの一覧・表示の入切・点の指し | `label.service.ts` | サイトごと。表示の入切は保存しない |

#### 15.10.2. 実行の段取り(`AiRun`)

1. `ai:prepare` → `ai:cloud-version`(準備できたデータセット)→ 版が求まったデータセットだけを使う(求まらないものは記録に「確かめられない」として残す)。
2. 対象を `pano-order.ts` で並べる(対象の列の先頭から始め、済んでいない最も近いものを次にする)。
3. パノラマ i について、`ai:segment-pano` を出す。返ったら、i + 1 の `ai:segment-pano` を出してから i の写し(見積もり → `need` → 読み込み → `node` → `pano`)を行う(先読みは 1 枚。main は同時に 1 つしか受けないので、i + 1 の要求は i の応答の後に出す)。
4. 全部の後に `finish` → `result` → 点の指しを符号化 → `labels:save`。
5. 保存の失敗は結果をメモリに残し、「保存し直す」で 4 の保存だけをやり直す。サイトを閉じると捨てる。

- 取り消し: 世代を進め、`AbortController` を切り(点の読み込みは `cloud:cancel`、切り出しは `ai:cancel`)、ラベルの worker に 2 秒の猶予で `terminate`、作業の置き場を消し始める。`ai:cancel` の戻りと worker の終わりがそろったら「使える」へ戻す(機能設計 §14.11 の 10 秒の終点)。
- 破棄: `site.service.ts` のサイトの世代が変わったら取り消す。ログアウト・更新の拒否は `auth:changed` で同じく取り消す。
- 止める失敗(§15.9.2 の「止める」)は取り消しと同じ片付けをして、結果の行に理由を出す。`gpuMemory` のときは選べる段に下の段があればそれを案内に添える。

#### 15.10.3. 色の置き換え(`label-paint.ts`・`label.service.ts`)

- `label.service.ts` は、表示中で版の合うラベルについて、(データセット・ノードの名前)→ ラベルの番号と点の番号の列を持ち、一覧の上のラベルが先に来る順に並べる。
- `CloudView.setPaint(paint)` で受け手を渡す。ノードを GPU へ載せるとき `paint(dataset, name, indices, colors)` が、元の色の写しにラベルの色を当てた配列を返す。`indices` が null なら点の並びの番号をそのまま元の番号とする。番号の列どうしは昇順なので、突き合わせは列の和の長さで済む。
- 表示の入切・削除・追加では、載っているノードの元の色の配列から塗り直し、`BufferAttribute` の `needsUpdate` を立てる。点を読み直さない。
- 色の割り当ては `label-colors.ts` の 12 色の並びで、サイトの記録の `color` が使っていない番号を先頭から選び、全部使っていれば作った数の剰余とする。

#### 15.10.4. パノラマの印(`pano-markers.ts`・`pano-pick.ts`)

- 印は `Points` の 1 つ(画面の直径 14 px の輪のスプライト。見た目は §21.4.10)で、状態の属性で通常・選択・今のパノラマ・済みを分ける。位置はサイト座標を §5.6 と同じく描画の原点からの相対で置く。
- 押した印の判定 `pickMarker(印の画面の位置の列, 押した位置, 深さ)` は、押した位置から 7 px 以内の印のうち最も手前のもの。押してから離すまでの移動が 3 px 以内のときだけ選びを変える(`cloud-gesture.ts` の右ドラッグの閾値と同じ値)。
- 印の位置の列は `ai:panoramas` を表示中のデータセットで絞ったもので、データセットの表示の切り替えで作り直し、外れたパノラマを選びから外す。

### 15.11. 試験の読み取りの口と偽の推論の部品

§3.4 の有効の条件に従い、口を足す。

| 口 | 内容 |
|---|---|
| `ai()` | 推論の部品の状態・形・pid・ポート・要求のパスごとの回数・拒否の種別ごとの回数(main が受けた署名の無い応答の数)・ジョブの段。ポートと pid は外からの拒否の試験(要件 AC-345〜351)と強制終了の試験のために返す。鍵は返さない |
| `secretProbe` の種類 `inferenceKey` | 鍵を生の 32 バイト・16 進・Base64 の 3 つの形で控え、照合の対象に加える |
| `aiRun()`(renderer の口を `memoryBudget()` と同じ形で読む) | 実行の状態・済んだ枚数・全数・理由ごとの飛ばした枚数・縮めた枚数・候補の数・結果の点数と点の指しの SHA-256・worker が持つバイト数の最大 |
| `frameTimes()`(同上) | 3D 表示のフレームの時間の列(要件 AC-341 の 95 パーセンタイル) |
| `aiWorkFiles()`(同上) | `ai-work/` の下のファイルの数と合計の大きさ |
| 環境変数 `SITE_VANTAGE_TEST_INFERENCE_ROOT` | 導入先の置き場 |
| 環境変数 `SITE_VANTAGE_TEST_INFERENCE_BUNDLE` | 同梱の配布物の置き場(§15.5.6)。ガイドを開く口は、有効なときは開かずに試験の記録(`ipcLog` の `ai:open-guide` の事象)に残す |
| 環境変数 `SITE_VANTAGE_TEST_INFERENCE_COMMAND` | JSON の文字列の配列。`python -m sv_inference` の代わりに使う命令(偽の推論の部品)。`serve`・`probe`・`verify`・`fetch` の下位のコマンドはそのまま後ろに付く |

偽の推論の部品は `e2e/fake-inference/` の Node のスクリプトで、製品のコードを読み込まない(HMAC と本文の形は試験ベクトルで本物とそろえる)。

- 切り出しは色で決める: 筋書きのファイルが語・文 → RGB と許す差を持ち、面の画像のその色の画素の連結成分を物、外接矩形を文の指示の箱として返す。偽の IVION のパノラマ(§8 の `.nvr` の配信を広げ、点群の色と同じ色の物を描いた正距円筒)と組み、写しの幾何を実際の推論なしで確かめる。
- 筋書きで、応答の遅れ・N 要求目でのプロセスの終わり・署名の誤り・面の `badFormat`・`gpuMemory`・`fetch` の 403・`verifyEnv` の不通過を起こせる。
- E2E では導入の記録を試験の置き場に置き、Windows で直接の形として起動させる。WSL2 の形と実モデルは GPU の PC での利用者の手作業とする(タスクの決定事項)。

アプリの側の単体試験は、推論の口を `InferenceProvider` を満たす偽の実装(`test/main/ai/fake-provider.ts`。能力・状態・ジョブの結果と失敗の種別を筋書きで返す)に替えて行い、子プロセスと HTTP を起こさない。local の部品の試験は §15.14 のとおり偽の spawn と偽の HTTP の相手で行う。

推論の部品の Python の試験(pytest)は、モデルの部品を偽の実装に替えて `server.py`・`auth.py`・`frames.py`・`boxes.py`・`segment.py`・`residency.py`・`llama_server.py` の段取りを確かめる。`llama_server.py` は、引数と環境を控えて決めたポートで待ち受ける偽の実行ファイルで確かめる。偽の実装は `tests/` に置き、パッケージに入れない。

### 15.12. 定数

機能設計で決めた値(距離・割合・格子の大きさ・時間の上限・予算)は機能設計 §14 が正で、置き場だけを示す。

| 定数 | 値 | 置き場 |
|---|---|---|
| 面の一辺・視野・正距円筒・奥行きの格子 | 1,008 px・110°・4,096 × 2,048・2,048 × 1,024 | `shared/pano-geometry.ts` |
| 結びの IoU・接触・縁 | 0.3・2 px・2 px | `face-merge.ts` |
| 1 面の物の上限・応答の上限・`.nvr` の上限 | 64・64 MiB・256 MiB | `shared/ai-api.ts`・`inference-client.ts`・`pano-source.ts` |
| 見えの分類 | 点の数 3・奥行きの幅 max(0.3 m, 5%)・隠れ max(0.1 m, 1%)・近すぎ 0.5 m(仮置き) | `depth-grid.ts` |
| 縮めの倍率・下限 | 0.8・5 m | `ai-run.ts` |
| 時間 | 準備の行 30 秒・読み込み 5 分・無操作 10 分・取り消し 10 秒・停止 5 秒・健康確認 1 秒(読み込み中)と 5 秒(実行中)・調べ 60 秒・worker の猶予 2 秒 | `inference-process.ts`・`ai-service.ts`・`ai-run.ts` |
| HMAC | 時刻のずれ 30 秒・使い捨ての控え 60 秒・失敗 10 秒に 5 回で 60 秒の拒否・本文 64 MiB | `inference/src/sv_inference/auth.py`・`server.py` |
| WSL2 | 外の待ち受けの読み直し 0.5 秒ごと 5 秒・ポートの競合のやり直し 3 回 | `wsl.ts` |
| llama-server | 文脈 4,096・画像のトークンの下限 1,024・準備の確かめ 0.5 秒ごと・ポートのやり直し 3 回・1 回の問いの時間切れ 300 秒(`SV_QWEN_TIMEOUT_SEC` で 30〜1,800 秒)・2B の繰り返しの抑制の値(機能設計 §14.2.4 の照合で決める) | `inference/src/sv_inference/llama_server.py`・`models/qwen.py` |

### 15.13. なぜその構造か

方式の選択と理由は機能設計 §14.1。ここにはプログラムの構造の判断だけを書く。

| 判断 | 採らなかった案と理由 |
|---|---|
| 方向と画素の式(`rotateByQuat`・`equirectDirection`・`equirectPosition`・`cubeDirection`・`cubePosition`・`wrapEquirectPixel`・`wrapCubePixel`・`FACE`)と .nvr の定数(`NVR_ENTRY_COUNT`・`LEVEL_COUNT`・型 `NvrFormat`)は、BE の core の幾何の入口(`packages/core/src/geometry.ts`。Node に依らない)のものを使う。読む口は `shared/be-core.ts` の 1 ファイルで、相対パスで読む(`shared/pano-geometry.ts` と `main/ai/nvr.ts` はそこから再 export する) | 式を `shared/pano-geometry.ts` へ写す(統合の手順 2 までの形。同じリポジトリの `packages/` に並んだので、二重に持つ理由が無くなった)。`@bundle-editor/core` の公開 API の入口を読む(`sharp` など Node の native を引く)。別名(alias)で読む(ビルドのスクリプトと E2E は `src` を Node でそのまま読むので、別名を解決できない)。.nvr の分解(`parseNvr`)と段の中の順の割り当ては形が違うので、core と同じ式の写しのまま持つ |
| タイルの復号を wasm の復号器で main の worker thread で行う | `sharp`(native なので esbuild で束ねられず、配布物に `node_modules` が要る)、renderer の `createImageBitmap`(画像が renderer へ出る。機能設計 §14.4 の不変条件に反する)、純 JS の復号器(WebP を持たず遅い) |
| 作業の置き場を renderer の worker の OPFS に置く | main へ IPC で送って書く(1 枚 6 MiB の往復と、作業のファイルのための口とパスの扱いが増える)。OPFS はユーザーデータの下にあり、worker から同期の書き込みができる |
| 2 回目はパノラマを外側に回す | 候補を外側にすると、作業のファイルを候補の数だけ読み直すか全部をメモリに置くことになる |
| 本文を独自の枠の形にする | JSON に Base64 で載せる(大きさが 4/3 倍になり、両側で文字列の変換が要る)、multipart(境界の扱いと検証の面が広い) |
| `hello` だけ時刻のずれを見ず、差を補正する | 時刻を確かめずに使い捨ての値だけで守る(控えが際限なく要る)、通し番号(取り消しと健康確認が別の接続で並ぶので順が保てない) |
| 推論の部品の HTTP を標準ライブラリの `http.server` で作る | FastAPI と uvicorn(依存が増え、本文を読む前の拒否の順とアクセスログの抑止を枠組みの外で作り直すことになる) |
| 推論の口を型だけの境界にし、local の部品をその後ろに置く(§15.17) | `AiService` が `InferenceProcess` と `InferenceClient` を直接持つ(remote を足すときに `AiService` と実行の段取りの試験を書き直すことになる)、口を HTTP の形のまま remote へ流用する(ループバックの HMAC と鍵の受け渡しはサーバの TLS と認証に合わない) |
| local の中のジョブを main の控えで作り、推論の部品の HTTP は 1 要求のままにする | 推論の部品の HTTP をジョブの形に替える(ループバックでは接続が切れず、今の HMAC・拒否の条件・試験ベクトルを作り直すことになる) |
| 推論の部品のパッケージは版の環境の `src` に置き、子へ `PYTHONPATH` で指す | 版の環境の Python へ `sv_inference` を editable でない形で入れる(`__main__.py` が自分の位置から版の環境(`manifest.json`・`llama/`・`samples/`)を求めるので、`site-packages` へ写ると置き場を見失う。入れ直しのたびに作り直しも要る) |
| 偽の推論の部品を Node で作る | Python の偽のモード(製品のパッケージに試験の分岐が入り、devcontainer に Python 3.12 と依存が要る) |
| 待ち受けの表を PowerShell の `Get-NetTCPConnection` で読む | `netstat`(状態の文字列が OS の言語で変わる)、native の `GetExtendedTcpTable`(native のモジュールが要る) |

### 15.14. 単体試験の対象とカバレッジの除外

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| 幾何 | `shared/pano-geometry.ts`・`equirect.ts`・`cube-faces.ts`・`face-merge.ts`・`shared/bit-grid.ts` | 方向と画素の往復、BE の `projection.ts` の試験と同じ値。面の境・真上・真下にかかる合成のマスクで、物の数と和を見る |
| `.nvr` と復号 | `nvr.ts`・`image-decode.ts` | 小さな `.nvr` と JPEG・WebP のタイルを試験の中で作る。壊れた見出し・ハッシュの不一致・段の選び |
| 写しと合算 | `depth-grid.ts`・`label-candidates.ts`・`label-core.ts`・`label-protocol.ts` | 点の配列と格子を直接渡す。隠れ・不明の 3 種・当たり・当たらない、2 回目の分母、割合の境、上限 |
| 作業の置き場 | `work-files.ts` | OPFS の同期の口の偽 |
| 点の指し | `shared/label-codec.ts`・`label-repository.ts`・`cloud-version.ts` | 符号化の往復・壊れた入力・置き換えの各段の失敗(メモリの保存先の偽)・ETag の覚え |
| 口と HMAC | `hmac.ts`・`frames.ts`・`inference-client.ts` | 試験ベクトル。偽の HTTP の相手で、署名の誤り・本文の上限・時間切れ・状態のコード |
| 状態機械 | `inference-process.ts`・`listen-check.ts`・`wsl.ts` | 偽の spawn・時計・待ち受けの表の出力。§15.3.1 の各状態の時計と `exit` |
| 導入 | `install-job.ts`・`install-check.ts`・`inference-record.ts`・`manifest.ts`・`hf-token-store.ts`・`bundled-package.ts` | 一時のフォルダと偽の子プロセス。各段での失敗と中止の後の片付け。同梱の配布物は一時のフォルダに置いた zip |
| 組み立て | `scripts/package/inference-bundle.ts`・`verify.ts` の `verifyInferenceBundle` | 一時のフォルダに作った配布物。中身の差し替え・余分なファイル・重みの混入 |
| インストールスクリプト | `inference/install/*.sh`・`*.ps1` | bash の試験(§15.5.7)。偽の配布物と偽の Python |
| 判定と窓口 | `ai-judge.ts`・`ai-service.ts`・`shared/ai-api.ts`・`ipc.ts` | 調べの結果と記録の組み合わせ。引数の検証の境 |
| 推論の口 | `provider/inference-provider.ts`・`provider-registry.ts`・`local-provider.ts`、`ai-service.ts` の口の使い方 | 偽の実装(§15.11)で `AiService` を回す。`LocalProvider` は偽の `InferenceProcess`・`InferenceClient`。依存の向きは原文の import を読む |
| renderer | `ai-run.ts`・`pano-order.ts`・`label-paint.ts`・`label-colors.ts`・`pano-markers.ts` の `pickMarker`・3 つのサービス・`node-decode.ts` の `indices` | 偽の bridge・worker・`NodeLoader`。取り消しの各段、世代の破棄、先読みの順 |
| 推論の部品(pytest) | `sv_inference` の `models/` 以外 | §15.11 の偽のモデル |

数えないもの(`vitest.config.ts` の除外に足す): `src/main/ai/pano-worker.ts`・`src/renderer/ai/label.worker.ts`(worker の入口。中身は `handlePanoMessage`・`label-core.ts` で数える)、`src/renderer/view/pano-markers.ts` のうち three のオブジェクトを作る部分(`pickMarker` は別のファイル `pano-pick.ts` に分けて数える)。推論の部品の `models/sam.py`・`models/qwen.py` と `__main__.py` は pytest のカバレッジから除き、GPU の PC の確かめ(機能設計 §14.2.4)で見る。

### 15.15. 対応関係

| 機能設計 § | 実装対象 | 本章 |
|---|---|---|
| §14.1 | 全体の分け方 | §15.1 |
| §14.2.1〜§14.2.6 | `install-job.ts`・`install-check.ts`・`inference-record.ts`・`manifest.ts`・`hf-token-store.ts`・`bundled-package.ts`・`wsl.ts`・`inference/` | §15.4・§15.5 |
| §14.2.8 | `inference/SETUP.md`・`inference/install/`・`bundled-package.ts` の `openGuide` | §15.5.6・§15.5.7 |
| §14.2.7 | `ai-judge.ts`・`probe.py` | §15.5.5 |
| §14.3 | `inference-process.ts`・`inference-client.ts`・`hmac.ts`・`frames.ts`・`listen-check.ts`・`server.py`・`auth.py` | §15.2・§15.3 |
| §14.4・§14.12 | `shared/ai-api.ts`・`ipc.ts`・`settings-store.ts` | §15.9 |
| §14.16 | `provider/inference-provider.ts`・`provider-registry.ts`・`local-provider.ts`・`ai-service.ts` | §15.17 |
| §14.5 | `ai-label-section.ts`・`ai-label-list.ts`・`inference-dialog.ts`・`pano-markers.ts`・3 つのサービス | §15.10 |
| §14.6・§14.11 | `ai-run.ts`・`ai-service.ts` | §15.10.2 |
| §14.7 | `segment.py`・`boxes.py`・`translate.py`・`models/qwen.py`・`llama_server.py` | §15.1.3・§15.2.1 |
| §14.8 | `pano-source.ts`・`nvr.ts`・`image-decode.ts`・`equirect.ts`・`cube-faces.ts`・`face-merge.ts` | §15.6 |
| §14.9 | `full-res-reader.ts`・`depth-grid.ts`・`label-candidates.ts`・`label-core.ts`・`work-files.ts` | §15.7 |
| §14.10 | `label-repository.ts`・`label-codec.ts`・`cloud-version.ts`・`label.service.ts`・`label-paint.ts` | §15.8・§15.10.3 |

### 15.16. 既知の制約と未決

- main の時間の上限(訳 60 秒・切り出し 5 分・プレートの `read-text` の `vlm` 60 秒・`plate-detect` 5 分)は、推論の部品の中の Qwen3-VL の 1 回の問いの時間切れ(既定 300 秒)以下で、切り出しは 1 要求に最大 6 面の問いを持つ。main が先に諦めることがあり、そのときは面ごとの `timeout` でなくクライアントの時間切れ(全部の面を `timeout`)になる。main は諦めた要求に `/v1/cancel` を送るので、推論の部品が通り道を持ち続けて次の要求が混雑になることはない。
- 配布物のハッシュの一覧は中身の壊れを見るだけで、出所を保証しない。配布物は配る側の経路(社内の配布の場所)を信じて選ぶ前提とする。
- 視野の外の物: 和の格子は面の視野の和で正距円筒の全体を覆うが、物の切り出しの品質は面の縁の近くで落ちうる。いずれかの面に縁から離れて収まることを保証するのは見かけの直径 16° 以内の物だけで、それより大きい物は面の間のまとめ(§15.6.4・機能設計 §14.8)で扱い、欠けうる(機能設計 §14.8 の保証する範囲)。
- SAM 3.1 のコード `sam3` は lock に公式のリポジトリのコミット f1647e8 のアーカイブ(SHA-256 付き)で入れる。`sam3` は `numpy<2` を宣言するが、`uv pip sync` は依存を解かないので numpy 2.5.4 のまま入る。GPU の PC の `verify env`・`verify sample` で確かめる。
- 未決(実装の前に実物で決める):
  - 画像の一覧の位置と向きの項目の名前・座標系(サイトかデータセットか)・位置がカメラの中心を指すか・四元数の向きが BE の `cam_head` と同じか。kke の実物の応答を読み、点群を写したときに既知の物の縁がそろうことで決める。
  - app:// の OPFS が使えるか(`standard`・`secure` の特権を持つので使える見込み)。使えなければ作業の置き場を main へ移す口を足す。
  - 段の閾値と予算の値(SAM 3.1 と基準の PC の実測待ち。値は配布物の `manifest.json` と機能設計 §14.9.2 で差し替える)。
  - 1 つずつ載せる段の Qwen3-VL の載せ替え(llama-server を止めて起動し直すか、GPU のメモリを空けさせるか)。実装の段で時間とメモリを測って決め、`residency.py` の中で閉じる(機能設計 §14.2.3)。
  - WSL2 の形の llama-server の取得先(`manifest.json` の `llama.wsl`)と、Qwen3-VL-30B-A3B の公式の GGUF の有無(機能設計 §14.15)。
  - libjpeg-turbo・libwebp の wasm 版の具体の部品と版、その配布物への載せ方。

#### 15.16.1. 実装で決めたこと(2026-11-03)

実装の段で設計に無かった・足りなかった点を次のとおり決めた。各 § の本文へは、取り込みの前の見直しで書き戻す。

- 画像の一覧の位置と向き(上の未決の 1 つ目): kke の実物の images の行(2026-11-04 に確かめた)の `scs_location`(数値 3 つの配列。サイト座標のカメラの中心、m)と `scs_orientation`(数値 4 つの配列 [w, x, y, z]。サイト座標の局所 → サイトの回転。BE の `cam_head` をサイトへ移した向きと同じ)を `parseImageRow` がそのまま読み、型の合わない行は捨てて数える。どちらも `site_transform` を当て済みの値なので当てない(`dataset_location`・`dataset_orientation` は読まない)。以前は偽 IVION の形 `location {x, y, z}`・`orientation {x, y, z, w}` を読んでいて、kke では全行を捨てていた。PIN の控えは images の本文を持たないので、画像の一覧は接続中だけ読める。
- `.nvr` のタイルの復号器: `@jsquash/jpeg` 1.6.0(mozjpeg)と `@jsquash/webp` 1.5.0(libwebp)。wasm は `dist/main/wasm/` へ写し、`image-decode.ts` の `DECODER_WASM_FILES` が名前を持つ。
- §15.6.2 の受け渡しに `→ cancel {generation}`(返事なし)を足し、`failure` の理由に `responseShape`(merge のマスクの長さ・形の不正)を足した。worker の `error`・`exit` は待っている要求を `panoCorrupt` で飛ばし、次の要求で作り直す。
- §15.7.4 の受け渡し: `begin` に `runId`(作業の置き場の名前)、`need` にパノラマの `order`(LRU の番号)を足し、どの応答にも `generation`、`panoDone` に `heldBytes` を足した。`matrices` の鍵はデータセットの ID の 10 進の文字列。作業のファイルの見出しの `p` は `O` からの相対の倍精度。dmin の mm への丸めは `Math.round`。
- 全解像度の読み取りの共有は `src/renderer/volume/full-res-reader.ts`(`FullResReader`・`sphereFilter`)に置き、`volume-reader.ts` はその上の薄い形にした。
- §15.8.1 の保存先の口に足した操作: `listLabels`・`getLabel`・`newLabelId`(ファイル → 記録の順を守るため記録の前に ID を決める)・`putLabel`・`removeLabel`・`writeLabelFile`・`readLabelFile`・`removeLabelInstance`。ローカルの置き場は `labels/<インスタンスの鍵>/records/<site>/<id>.json` と `files/<site>/<id>/<名前>`。置き換える ID が一覧に無ければ `notFound`、load でファイルの大きさと SHA-256 が記録と違えば `corrupt`。
- 推論の部品の口: 健康確認の `tier`・`precision`・`gpuMemoryUsedMiB` は読み込み中に null を許す。切り出しの要求の見出しの `faces` の要素は `{face, blob}`(1〜6 個、塊の数は面の数と同じ)。1 面 64 個を超えた物は捨てるだけで数を返さない。訳の 503 `modelFailed`・時間切れは `{failure: 'unavailable', reason: 'translateFailed'}`。形 `form` は推論の部品が `sys.platform` で決める(win32 は `native`、他は `wsl`)。確かめの下位のコマンドは `verify env` と `verify sample --tier <n>`(位置引数)。
- 子プロセスの終わりの理由: `starting`・`hello`・`loading` での終わりは `startFailed`、`idle`・`busy`・`cancelling` での終わりは `inferenceDown`。
- llama-server: Qwen3-VL の載せ替えは「止めて起動し直す」で始めた(止めている間の置き場は `none`)。Linux の `PR_SET_PDEATHSIG` は起動したスレッドの終わりで子を殺すので、子は推論の部品の終わりまで生きるスレッドで起動する。公式の CUDA の配布物は本体と cudart の 2 つに分かれるので、`setup-user.sh` は URL と SHA-256 の組をいくつでも受ける(`manifest.json` の `llama.<形>` を列にするのは次の見直しで決める)。
- `manifest.json`: SAM の重みはどの段の `qwen` にも使われないモデルとして見分ける(`role` のキーを足すのは次の見直しで決める)。`compat` は `{table, minDriverCuda}`、`disk` は `{env, temp}` のバイト数。配布物の版はファイル名 `site-vantage-inference-<版>.zip` から取り、展開の後に `manifest.json` の `version` と照らす。
- `ai:prepare` は訳が要るときだけ推論の部品を起動し、他は最初の `ai:segment-pano` で起動する。一時ディスクの不足は `{kind: 'inference', reason: 'disk', detail: 要る空きのバイト数}` で返す(最大の枚数は `AI_WORK_BUDGET` から求まる)。
- 5 m に縮めても保持の上限を超えるときの理由は、機能設計 §14.9.2 と UT-1782 のとおり `memory` とした(タスク §4.2 の 5 の `tooBroad` とは違う)。
- 記録の `models` の revision: `AiStatus.models` が revision を持たないので、renderer は `'unknown'` を入れて送る(`AiStatus.models` に revision を足すかは次の見直しで決める)。
- 右パネルの節は、今のコードの右パネルの中身が `app/model3d/right-tabs.ts` にあるので、そこへ置いた(§15.1.4 の `app-shell.ts` の行)。
- 開いたサイトのデータセットの一覧: AI の口(`ai:panoramas`・`ai:cloud-version`)は `SiteSession.listDatasets` を呼ばない(記録を作り直して、開いたデータセットとキャッシュから開いた状態を失わせるため)。`SiteSession` に通信しない読み取りだけの `datasetViews()` を足し、`pano-source.ts` と `AiService` はそれを使う(§15.6.1 の `PinSource` の口に加える)。
- 試験の口 `ai()` の要求と拒否の数は `node:http` の診断の口(`http.client.request.start`・`response.finish`)で数え、鍵は `spawn` の包みで標準入力への書き込みから控える。E2E は Linux で流すので、記録の形を `native` にし、Linux の待ち受けの確かめで通す。
- 機能設計 §14.8 の保証する範囲(見かけ 20° 以内の物はいずれかの面に収まる)は、視野 110° では面の境の辺と隅の近くで成り立たない(縦横 20° の正方形は 236 か所で収まらない。直径 16° の円なら全部で収まる)。決定済み(2026-11-03): 保証の範囲を「見かけの直径 16° 以内の物」に改め、面の視野 110° は変えない。それより大きい物は面の間のまとめで扱う。機能設計 §14.8・要件 REQ-147 と UT-1719 を直した。

