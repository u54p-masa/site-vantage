<!-- detailed-design.md の分割パーツ(8. ディスクキャッシュとサイトの PIN)。目次: ../detailed-design.md -->

## 8. ディスクキャッシュとサイトの PIN

上位は機能設計 §7。方式・状態遷移・画面・口の一覧はそちらが正で、ここには実装の契約と構造だけを書く。「記録」はキャッシュの 1 ファイル、種類は点群(`cloud`)とパノラマ写真(`pano`)。

### 8.1. ファイル構成

新規はメインの `src/main/cache/` にまとめる。純関数・ファイルの I/O・仕事の段取りを分け、I/O は差し替えられる形で受ける(§8.8)。

| ファイル | 責務 |
|---|---|
| `main/cache/cache-key.ts` | キーの文字列とファイル名(§8.2.1) |
| `main/cache/cache-index.ts` | 索引の形の検証・読み書き・PIN の所属の付け外し・起動時の突き合わせの計画(§8.2.2) |
| `main/cache/pin-ledger.ts` | 台帳 `pins.json` の形の検証・読み書き・状態遷移(機能設計 §7.7.4) |
| `main/cache/disk-cache.ts` | `DiskCache`。種類ごとに 1 個。記録の読み・書き・消去・追い出し・インスタンスの削除・使用量。通信を持たない |
| `main/cache/eviction.ts` | 書き込みの受け入れと追い出す記録の選定、上限の検査、推奨値、GB とバイトの換算(§8.5) |
| `main/cache/dataset-version.ts` | 版と全階層のハッシュ(§8.2.3) |
| `main/cache/hierarchy-walk.ts` | 根から proxy を辿って全塊と全ノードの範囲を列挙する。塊の読みは関数で受ける |
| `main/cache/pin-diff.ts` | PIN の控えと IVION の現況の差分と、取り直しの後の見積もり(§8.6.3) |
| `main/cache/pin-job.ts` | 見積もり・取得・差分の確認の 1 件の仕事。通信は `PinSource`(§8.6.2)越しで、トークンと署名付き URL を見ない |
| `main/cache/cache-service.ts` | `CacheService`。2 つの `DiskCache`、台帳、仕事の列、`cache:changed` の送出を束ね、`Backend` の窓口になる |
| `shared/cache-api.ts` | キャッシュの DTO・引数の検証・上限の選択肢 |
| `shared/potree-hierarchy.ts` | `renderer/view/` から移す。メインの走査とレンダラが同じ読み手を使う(機能設計 §7.1) |
| `renderer/services/cache.service.ts`・`renderer/app/cache-panel.ts` | `CacheView` の写しの signal と操作の呼び出し、左パネルのキャッシュの節(左ツールバーの節 `cache`。`left-panel.ts` が置く。2026-11-07 に右パネルから移した)。判断はメインが持つ |

既存のファイルの変更は次のとおり。

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `site-session.ts` | `SiteSessionDeps` | `instanceId` と、点群の `DiskCache` を受ける(無効なら null)。`allowlist` は持ち主つきの形にする |
| | `DatasetRecord` | `version`(求まらなければ null)、層ごとの `firstChunkSize`、まだレンダラへ渡していない根の塊 |
| | `#open` | `metadata.json` を受けたままのバイト列で読み(`#readJsonFile` を読みと JSON の解釈に分ける)、適合の判定の後に両層の根の塊とファイルの `probe` を行って版を求める(§8.2.3)。版が求まったら、そのデータセットの別の版の PIN していない記録を消す |
| | `readHierarchy`・`readNode` | §8.6.1 の順にする |
| | 新設 | `PinSource` の実装(§8.6.2) |
| | `close` | 自分の持ち主の署名付き URL のオリジンだけを外す |
| `node-fetcher.ts` | | `responseEtag`、`Content-Range` の全長の読み、PIN の門の定数を足す。`ReadGate` は変えない |
| `network-guard.ts` | `OriginAllowlist` | `addSigned(owner, origin)`・`clearSigned(owner)`。表示と PIN のセッションが同時に在り、片方を閉じても他方の許可を消さないため |
| `ipc.ts` | `IpcHandlers`・`registerIpc` | §8.4 の口 |
| | `BackendDeps` | `cache: CacheService` |
| | `settingsUpdate` | `cacheLimits` を含む変更は上限の検査(§8.5)を通してから保存し、新しい上限を当てる |
| | `instancesRemove` | `CacheService.removeInstance` |
| | `#connect` の `onSessionLost` | そのインスタンスの仕事を止める(機能設計 §7.7.3) |
| | `sitesList` | サイトの名前を ID と一緒に控える(PIN の表示名。レンダラから名前を受けない) |
| | `siteOpen` | `SiteSession` へ点群の `DiskCache` を渡し、開けたらそのサイトの PIN の自動の確認を頼む |
| `settings-store.ts` | `normalizeSettings`・`patch` | `cacheLimits` |
| `shared/bridge-api.ts` | `CHANNELS`・`AppSettings`・`SETTINGS_LIMITS`・`parseSettingsPatch` | §8.3・§8.4 |
| `shared/result.ts` | `ResultError` | §8.4.2 |
| `preload/preload.ts`・`renderer/services/bridge.service.ts` | | §8.4 の口と `onCacheChanged` |
| `renderer/services/settings.service.ts` | `patch` | `cacheTooSmall` の拒否を呼び手へ返し、値を戻す |
| `renderer/app/app-shell.ts`・`i18n/{ja,en}.json` | | キャッシュの節と文言 |
| `main.ts` | `start` | `join(userData, 'cache')` で `CacheService` を作って `Backend` へ渡し、`before-quit` で仕事を止めて索引を書き切る |
| `test-hooks.ts` | | §8.4.3 |

### 8.2. 保存形式

#### 8.2.1. 置き場・キー・ファイル名

```text
<userData>/cache/
  pins.json
  cloud/index.json   cloud/objects/<ハッシュの先頭 2 桁>/<キーの SHA-256>
  pano/index.json    pano/objects/<ハッシュの先頭 2 桁>/<キーの SHA-256>
```

| 種類 | キーの文字列 |
|---|---|
| 点群 | `cloud\|<instanceId>\|<siteId>\|<datasetId>\|<版>\|<layer>\|<file>\|<offset>\|<size>` |
| パノラマ写真 | `pano\|<instanceId>\|<siteId>\|<datasetId>\|<storage_file_path>\|<ETag か ->\|<大きさ>` |
| 2D マップの画像(点群の側) | `map\|<instanceId>\|<siteId>\|<datasetId>\|<gridmap_filename>\|<ETag か ->\|<大きさ>` |
| API の応答(点群の側) | `api\|<instanceId>\|<siteId>\|<datasetId か ->\|<応答の種類>\|<本文の SHA-256>` |
| POI のアイコン(点群の側) | `icon\|<instanceId>\|<siteId>\|<アイコンの参照>\|<ETag か ->\|<大きさ>` |

- `<layer>` は `cloud`・`visibility`、`<file>` は `hierarchy`・`octree`。点群の記録は IPC の要求 1 つ(根の塊・proxy の塊・ノードの範囲)と 1 対 1 に対応する。パノラマ写真は `.nvr` 1 つ、マップは画像 1 つの全体。
- 応答の種類は `site`(サイトの行)・`datasets`(データセットの一覧)・`affine_ref_sys`(データセットごとの 12 項目)・`metadata`・`visibility-metadata`(データセットごと)・`site_model`・`pois`・`poi_types`・`poi_type_groups`。`site` と `datasets` は表示に要る項目だけに絞った JSON(`storage_prefix` を除く)を本文とし、他は受けたままの本文とする。
- 2D マップ・API の応答・アイコンは点群の側の索引と上限に入る。書くのは PIN の仕事だけで、普段使いには書かない。本文のハッシュか `ETag` と大きさをキーに含め、変わったら別の記録になる。
- 記録のファイルは受け取ったままのバイト列だけで、見出しを持たない。ファイル名がキーのハッシュなので、IVION から届く値でパスを組まない。
- ファイル名のハッシュは、キーの各要素を JSON の配列にしてから SHA-256 をとる(要素に `|` を含む値があっても区切り文字の衝突を起こさない)。キーの文字列は索引の見出しで、要素を `|` でつないだもの。
- 先頭 2 桁で分けるのは、1 つのフォルダに数十万のファイルが並ばないようにするため。

#### 8.2.2. 索引 `index.json` と台帳 `pins.json`

索引は種類ごとに 1 つで、形は `{version: 1, entries}`。`entries` はキーの文字列 → `{length, sha256, lastUsed, pins}`。`pins` はその記録を含む PIN の ID の配列(所属)で、空なら PIN していない記録。

PIN はサイトごとに 1 行で、台帳 `pins.json`(`{version: 1, pins}`)に置く。行は `id`(メインが発番する UUID)・`instanceId`・`siteId`・`includePois`・`state`・`estimateBytes`(`{cloud, pano}`)・`checkedAt`・`reason`・`shortage`(`{cloud?, pano?}`)・`diff` と、控えを持つ。

| 控え | 中身 |
|---|---|
| サイト | 名前(PIN の一覧の表示に使う)と、`site`・`datasets`・`site_model` の応答の SHA-256 |
| データセット | `datasetId`・`version`・`hierarchyDigest`・`affine_ref_sys`・`metadata`・`visibility-metadata` の応答の SHA-256・`gridmap_filename` と画像の `etag`・`size`・`complete` |
| `.nvr` | `imageId`・`datasetId`・`storage_file_path`・`etag`・`size`・`complete` |
| POI(`includePois` のとき) | 3 つの応答の SHA-256、アイコンの参照ごとの `etag`・`size`・`complete` |

- 控えは API の応答の記録を SHA-256 で指すだけで、本文を持たない。本文は点群の側の記録にある。

- 索引と台帳はメインが起動時に読んでメモリに置き、変わったら一時ファイルへ書いて rename で置き換える。書く間隔は、PIN の変化で 1 秒、記録の増減で 5 秒、最後に使った時刻だけの変化で 60 秒までまとめる。アプリの終了で書き切る。

書き込みの原子性は、記録を「一時ファイルへ書き切る → 長さと SHA-256 を確かめる → rename → 索引に載せる」の順で保つ。途中で落ちたときの壊れ方と起動時の扱いは次のとおり。

| 起動時に見つかるもの | 扱い |
|---|---|
| 一時ファイル | 消す |
| 索引に無い記録のファイル | 消す |
| 索引にあってファイルが無い記録 | 索引から外す。その記録を含む PIN を、どの状態でも中断(`reason` は `fileMissing`)にする(オフラインの一覧から外れる) |
| 台帳に無い PIN の ID を持つ記録 | その ID を所属から外す |
| 台帳の PIN の控えにあって索引に無い記録 | その PIN を `fileMissing` で中断にする |
| 読めない・版が新しい索引 | その種類の `objects/` を空にして始め、`CacheView` の `indexReset` を真にする(機能設計 §7.11)。台帳の PIN は上の行で中断になる |
| 読めない・版が新しい台帳 | `pins.json.broken` へ退避し(1 世代)、PIN 無しで始める。記録は所属を外して PIN していない記録として残す |

突き合わせはフォルダの一覧だけで行い、中身は読まない(長さと SHA-256 は読むときに確かめる)。突き合わせの間も読み書きはでき、終わるまで消すのを待つのは索引に無いファイルだけ。

索引と台帳の 1 行だけが型違いなら、その行だけを捨てて読む(捨てた記録のファイルは孤児として突き合わせで消える)。

起動時の状態は、待機中・見積もり中・取得中を中断に、確認中を確認の前の状態に戻す。

#### 8.2.3. 版と全階層のハッシュ

版は `dataset:open` のたびに求め、次を順に「有無の 1 バイト・長さの 8 バイト(リトルエンディアン)・中身」で区切って連ねた SHA-256(16 進 64 桁)とする。

1. 点群と可視性の `metadata.json` の受けたままのバイト列(可視性が無ければ無し)
2. 点群と可視性の `hierarchy.bin` の根の塊
3. 点群と可視性の `hierarchy.bin`・`octree.bin` の `probe`(§8.6.2)の `ETag`(無ければ無し)と大きさ

- `probe` が失敗したら版は null で、そのデータセットはこのセッションでキャッシュを読まず書かない。表示の失敗にはしない。
- 根の塊と `probe` の取得は、キャッシュが無効でも行う。根の塊が読めなければデータセットの失敗(既存の表示と同じ扱い)。`probe`(`HEAD` と `Range: bytes=0-0` の両方)が読めなければ版を null にし、そのセッションではキャッシュを使わず通信で表示する。
- 根の塊はレンダラも必ず読むので、メインが先に読んで 1 回だけその要求へ返し、記録にも書く。
- 全階層のハッシュ(`hierarchyDigest`)は PIN の控えと差分の確認だけに使う。全部の塊を層・offset の順に並べ、各塊を「層・offset・size・中身」で区切って連ねた SHA-256。

### 8.3. 設定

`settings.json`(§2.1)に `cacheLimits: {cloud, pano}` を足す。単位は GB で、1 GB は 10^9 バイト(機能設計 §7.6)。0 は無効。選択肢と既定は機能設計 §7.6 で、`SETTINGS_LIMITS` に持つ。

- 読んだ値が選択肢に無ければ既定にする。`settings:update` で選択肢に無い値は `invalidArgument`、選択肢にあっても、その側の PIN の見積もり(`estimateBytes` の `cloud` か `pano`)の合計より小さければ `cacheTooSmall` で拒む。
- 起動時に上限が PIN の見積もりの合計より小さければ、合計以上で最小の選択肢へ上げて保存する(選択肢の最大でも足りなければ最大)。`CacheService` を作るときに `SettingsStore` へ書く。

### 8.4. IPC と結果

#### 8.4.1. 口

口の一覧と役割は機能設計 §7.12。引数の検証は `shared/cache-api.ts` で、合わなければ `invalidArgument`。

| チャネル | 引数 | 成功の値・拒否 |
|---|---|---|
| `cache:get` | なし | `CacheView` |
| `cache:clear` | `kind` | なし |
| `cache:pin` | `handle`・`includePois`(真偽、既定は偽) | PIN の ID。`handle` が開いているサイトでない・同じサイトの PIN がある・どちらかのキャッシュが無効なら `invalidArgument`、未ログインなら `forbidden` |
| `cache:resume`・`cache:check` | PIN の ID | なし。状態が合わなければ `invalidArgument`、インスタンスが未ログインなら `forbidden` |
| `cache:cancel-pin`・`cache:unpin` | PIN の ID | なし |
| `cache:changed`(M→R) | `CacheView` | 250 ms より短い間隔では送らない |

- 容量不足・空きの不足・取得の失敗は口の戻りで返さず、PIN の行の状態と `reason`・`shortage` で `cache:changed` に載せる(機能設計 §7.7.2)。
- `CacheView` は種類ごとに `limitGb`・`usedBytes`・`pinnedUsedBytes`(PIN を含む記録の大きさ)・`pinnedEstimateBytes`(PIN の見積もりの合計)・`writeFailure`(`diskFull`・`diskError`・null)・`indexReset`、と `pins`。
- PIN の行は台帳の行から控えを除き、サイトの名前、インスタンスの表示名とログイン済みか、進捗(済んだバイトと件数・全体の件数と、側ごとの `cloud`・`pano` の済んだバイト・見積もりのバイト・済んだ件数・全体の件数。件数は点群の側がノードとマスクの数、パノラマ写真の側が `.nvr` の枚数)、`diff`(`added`・`changed`・`removed` の件数と大きさ、`refetchBytes`、`removeBytes`)を足したもの。`shortage` は足りない側ごと(`cloud`・`pano`)に `neededBytes`・`availableBytes`・`recommendedBytes`・`recommendedGb`(推奨値以上で最小の選択肢、無ければ null)。

#### 8.4.2. 結果の種別

§3.3 に次を足す。`ResultError` に数値だけの `detail` を足す(URL・パスを載せない)。

| `kind` | 条件 | 返す場所 |
|---|---|---|
| `cacheTooSmall` | 上限をその側の PIN の見積もりの合計より小さくしようとした。`detail` はその合計 | `settings:update` |
| `diskFull` | `ENOSPC`・`EDQUOT`、または取得の前の空きの検査に落ちた | PIN の `reason`・`writeFailure` |
| `diskError` | 他の書き込みの失敗(`EACCES`・`EPERM`・`EROFS` など)と、起動時に `cache/` を用意できない | PIN の `reason`・`writeFailure` |

#### 8.4.3. テストの差し込み口

§3.4 の口に次を足す(有効の条件は同じ)。

| 口 | 内容 |
|---|---|
| `cacheStats()` | 種類ごとのヒット・取得・書き込み・追い出し・壊れた記録の数と使用量 |
| 環境変数 `SITE_VANTAGE_TEST_CACHE_GB_BYTES` | 正の整数なら 1 GB のバイト数をこの値にする。小さなデータで上限・推奨値・追い出しを E2E で確かめるため |

### 8.5. 上限と追い出し

- 上限・使用量・追い出しは点群の側とパノラマ写真の側で別々に数える。2D マップ・API の応答・アイコンは点群の側。
- 使用量は索引の `length` の合計。普段使いに使えるのは「上限 − PIN の見積もりの合計」で、PIN していない記録の合計をこれ以下に保つ。PIN を含む記録は見積もりの取り置きの中に数える。
- 普段使いの書き込みは、書く前に収まりを確かめ、収まらなければ PIN していない記録を `lastUsed` の古い順に消してから書く。全部消しても収まらなければ書かない。
- 上限の変更・PIN の解除・PIN の見積もりの増加でも同じ追い出しを走らせる。上限 0 なら PIN していない記録を全部消す(PIN があれば上限の検査で拒まれている)。
- 消すのに失敗したファイルは索引から外し、次の起動の突き合わせで消す。読み手が消された記録を開けなければ無いものとして取得する。
- PIN の容量の検査は両側で行い、両方が通ったときだけ取得へ進む: 側ごとに、見積もり ≦ 上限 −(他の PIN のその側の見積もりの合計)。落ちた側ごとに `shortage` を置く。推奨値は今回を含むその側の合計に、点群の側は 10 GB・パノラマ写真の側は 1 GB を足した値。空きの検査は、両側の取得の残り(見積もり − すでにある記録)の和 ≦ `fs.statfs` の空き。
- 見積もりは PIN が含む記録の大きさの和(すでにある記録も数える)を側ごとに求めたもの。

### 8.6. 処理フロー

#### 8.6.1. 表示の読み込み

`readHierarchy`・`readNode` の順序は次のとおり。版が null か、キャッシュが無効・書き込みの停止中なら、該当する段を飛ばす。

1. 読み込みの門(§4.1)を予約する。キャッシュから返す読みもメモリを使うので同じ予約で数える。
2. 根の塊を持っていれば、それを返して手放す。
3. キーで索引を引き、記録を読む。長さと SHA-256 が合えば `lastUsed` を更新して返す(ノードは解凍して)。合わない・開けない・解凍に失敗したら記録を消して 4 へ(PIN の所属があれば、その PIN を §8.10.4 のとおり中断にする)。
4. 取得する(§5.5)。
5. 本文を書き込みの列へ渡し、待たずに返す。列は合計 256 MiB までで、溢れた分と同じキーの重複は書かない。

- SHA-256 は `crypto.subtle.digest` で求め、メインのイベントループを止めない。
- 普段使いの書き込みの失敗は表示を止めない。`diskFull` なら普段使いの書き込みを 5 分止め、`diskError` なら再起動まで止める。どちらも `writeFailure` を立てて `cache:changed` で知らせ、知らせの重ねの抑止は `notice.service.ts` に従う。

#### 8.6.2. PIN の仕事

`CacheService` は仕事(見積もりから取得まで、または差分の確認)をアプリ全体で 1 件ずつ、受けた順に実行する。仕事ごとに専用の `SiteSession` を作る。取り回し番号は表示と同じ連番から取るが `Backend` の開いているサイトにしないので、レンダラの要求は届かない。

`PinSource` は `SiteSession` の新設の口で、仕事の通信をここに絞る。

- データセットの一覧と、表示できるデータセットの `openDataset`(版を得る)。
- 塊の読み(`readHierarchy` と同じ範囲の取得。キャッシュにあればそれを使う)。
- `probe(datasetId, file)`: `HEAD` の `Content-Length` と `ETag`。`HEAD` が 403・405・501 か長さを返さなければ、`Range: bytes=0-0` の GET の 206 の `Content-Range` の全長と `ETag` を使い、本文を読まずに切る。一度落ちたらそのセッションでは `HEAD` を試さない。
- 範囲とファイル全体の取得を、一時ファイルへ流しながら SHA-256 と長さを求める形で行う(`.nvr` は `Range: bytes=0-(大きさ−1)` で、206 だけを受ける §5.5 の契約を保つ)。
- `listImages()`: `GET /api/site/{id}/images` の `id`・`dataset_id`・`storage_file_path`。
- `storage_file_path`・`gridmap_filename`・アイコンの参照は、英数字と `._-` の区間を `/` でつないだ形だけを受け、`.` と `..` だけの区間を拒む。
- `readApi(種類)`: `site_model` と、`includePois` のとき `GET /api/site/{id}/pois`・`/poi_types`・`/poi_type_groups`(どれもサイトの下)の応答の本文(64 MiB まで)。本文が 64 MiB を超えたら書かずに PIN を中断にし、`reason` を `response` にする。`site_model` の 404(`notFound`)だけは止めずに記録を持たず、控えの `siteModelSha` を null にする(階の無いサイト。§12.3.1 の 404 と同じ扱い。差分では控えにあって現況に無い応答として削除に数える)。`authorizedFetch` で読む。`site`・`datasets`・`affine_ref_sys`・`metadata` の本文は、一覧の読みと `openDataset` が読んだものを使う。
- アイコン: `poi_types` の `icon`(`img/poi_navvis/access_steps.png` のようなインスタンスからの相対パス。null・空の種別があれば、その代わりの既定の POI のアイコン `img/poi_navvis/generic_poi.png`。§9.3.1)と、POI の `icon`(null でなければ)が指すアイコンを、インスタンスと同じオリジンの参照だけ `authorizedFetch` の `HEAD` で大きさと `ETag` を得て、全体を読む(他のオリジンは取らずに数える)。`HEAD` が拒まれたときの `GET` の代わりと、アイコン 1 つの拒否・欠け・形の違いを飛ばして数えることは §49.3。POI を含めるかは PIN の行で固定し、変えるときは解除して PIN し直す(機能設計 §7.7.1)。

見積もり・取得の順序は次のとおり。1〜3 で止まったら控えと記録を変えない。

1. 見積もり中にする。現況を集める。
   - 点群: 表示できるデータセットごとに版を得て、両層の塊を根から全部読み(仕事のメモリに持つ)、`hierarchy-walk.ts` でノードの範囲を列挙し、`hierarchyDigest` を求める。取るノードは全ノードの点群と、可視性の層があれば全ノードのマスクとする(サイト全体の解析は非表示の点も含む元のデータを使い、マスクは使う側で当てる)。範囲が安全な整数を超える・塊がファイルの外を指すデータセットは `invalid` として飛ばして数える。
   - 2D マップ: データセットの一覧の行の `gridmap_filename` を、`storage_file_path` と同じ形の検証を通したものだけ `probe` する(無いデータセットは数えない)。
   - API の応答: `site`・`datasets`・データセットごとの `affine_ref_sys`・`metadata`・`visibility-metadata` と、`readApi` の本文を仕事のメモリに持ち、SHA-256 を求める。POI を含めるならアイコンを `HEAD` する。
   - パノラマ写真: 画像の一覧を読み、`dataset_id` がサイトの一覧にあり、`storage_file_path` が英数字と `._-` の区間を `/` でつないだ `.nvr` のものだけを対象にする(他は飛ばして数える)。各 `.nvr` を `probe` する。
   - 塊の合計が PIN の門の予算(下記)を超えたら `unsupported` で中断にする。
2. 控えとの差分(§8.6.3)と、取り直しの後の見積もりを求める。
3. 容量と空きを検査する(§8.5)。落ちたら容量不足にして `shortage` か `reason: diskFull` を置き、終える。
4. 取得中にし、控えを新しい現況へ置き換える(オフライン用の記録を含む)。消えた分と変わった分の古い記録から、この PIN の所属を外し、他の PIN に属さなければ消す。すでにある記録にこの PIN の所属を足す。メモリの塊・API の応答・アイコンを記録として書く。
5. 無い記録だけを取得し、書いてから進捗を足す。`.nvr` とマップの画像は応答の全長と `ETag` が `probe` と違えば `invalid`。
6. 通信の失敗は §5.5 の再試行の後、仕事を止めて中断にし、`reason` を置く(機能設計 §7.7.3)。`forbidden`・`diskFull`・`diskError` も同じ。
7. 全部そろえば完了にして `diff` を消し、`checkedAt` を今にする。

並列度と予算: 仕事の通信は専用の門(実行 4 本、読み込み途中 256 MiB、待ち行列 256 本)を通り、表示の門(§4.1 の 32 本・1 GiB)を使わない。メインが同時に持ちうるのは、表示の 1 GiB、仕事の 256 MiB、書き込みの列の 256 MiB の和まで。

取り消し: `cache:cancel-pin`・`cache:unpin`・インスタンスの削除・ログイン状態の喪失・アプリの終了で、仕事のセッションを閉じる。書き終えた記録は PIN の所属で守られ、`cache:resume` の仕事が 5 で欠けた分だけを取る。

#### 8.6.3. 差分の確認

確認の仕事は §8.6.2 の 1 と 2 だけを行い、`diff`・`checkedAt` を書いて完了か差分ありにする。記録は書かない・消さない。自動の確認は `site:open` の成功から 5 秒後に列へ足す(表示の初めの読み込みを先に通すため)。対象は、そのサイトの PIN が完了か差分ありのとき。

`diffPin(控え, 現況)` の判定は次のとおり。

| 対象 | 追加 | 削除 | 変更 |
|---|---|---|---|
| データセット(点群) | 現況にあって控えに無い | 控えにあって現況に無い・表示できなくなった | 版か `hierarchyDigest` が違う(版に各ファイルの `ETag` と大きさが入っている) |
| `.nvr` | `storage_file_path` が控えに無い | 現況に無い | 両側に `ETag` があれば `ETag`、無ければ大きさが違う |
| 2D マップの画像 | データセットに `gridmap_filename` が現れた | 消えた | `.nvr` と同じ |
| API の応答 | 控えに無い種類 | 現況に無い | 本文の SHA-256 が違う |
| アイコン | 控えに無い参照 | 現況に無い | `.nvr` と同じ |

- 控えで `complete` でないものは差分に数えず、欠けとして取り直しの対象にする。
- 差分の大きさは点群の側とパノラマ写真の側に分けて出し、取り直しの容量の検査も §8.5 のとおり両側で行う。
- 大きさは、追加と変更が現況の走査の見積もり、削除が控えの見積もり。取り直しの後の見積もりは「今 − 削除 − 変更の古い分 + 追加 + 変更の新しい分」。
- `removeBytes` は削除の分だけとし、変更は消す古い分(`changed.oldBytes`)と新しく取る分(`changed.bytes`)を別の項目で持つ。
- 署名付き URL の発行が 403 のデータセットは削除と見なさず、確認を `forbidden` で終える(権限の喪失とデータの削除を取り違えないため)。

#### 8.6.4. インスタンスの削除

`CacheService.removeInstance` はそのインスタンスの仕事を止めて列から外し、両方の索引からそのインスタンスの記録を、台帳からその PIN の行を外し、ファイルを消す。消し残しは次の起動の突き合わせが消す。

### 8.7. なぜその構造か

| 判断 | 採らなかった案と理由 |
|---|---|
| 索引を 1 ファイルにまとめて書き、間隔をまとめる | 記録ごとに書くと書き込みが記録の数だけ増える。まとめた間に落ちても、索引に無い記録を消すだけで整合が戻る |
| 記録に見出しを持たせず、長さとハッシュを索引に置く | 記録が受けたままのバイト列なら、取得を一時ファイルへ流すだけで書ける |
| 点群は要求の単位(塊・ノードの範囲)で持つ | `octree.bin` を丸ごと持つと表示の要求で引けず、止めた PIN を続きから取れない |
| PIN に専用の門とセッションを置く | 表示の門を共有すると PIN が 32 本と 1 GiB を占めて表示が止まる。セッションを共有すると、サイトを切り替えたときに仕事まで切れる |
| 階層の読み手を `shared/` へ移す | メインとレンダラで読みが分かれると、PIN が取った範囲と表示が求める範囲がずれる |
| PIN の行を台帳 `pins.json` に置き、記録の側は所属だけを持つ | サイト単位の 1 つの PIN が両側の索引にまたがるので、行をどちらかの索引に置くと片側の索引を空にしたときに行ごと失う |
| 容量不足を口の戻りでなく行の状態で返す | 仕事は列で待ってから見積もるので、口が返る時点では足りるかが分からない |

### 8.8. 単体試験の分け方と対応関係

- 純関数(`cache-key.ts`・`eviction.ts`・`dataset-version.ts`・`hierarchy-walk.ts`・`pin-diff.ts` と、`cache-index.ts`・`pin-ledger.ts` の形の検証と突き合わせの計画・状態遷移)は入力と出力だけで試す。
- `DiskCache` はファイルの操作の口(`readFile`・`open`・`rename`・`unlink`・`readdir`・`mkdir`・`rm`・`statfs`)と時計を受け、偽の口で `ENOSPC`・`EACCES`・途中で落ちた一時ファイル・壊れた索引を再現する。
- `PinJob` は `PinSource`・`DiskCache`・門を受け、偽の `PinSource` で取り消し・再開・取り直し・`ETag` の有無・`HEAD` の拒否を再現する。`CacheService` の列と状態遷移は偽の `PinJob` で試す。
- `SiteSession` のキャッシュの経路は §1.6 の偽の `fetch` と偽の `DiskCache` で試す。

| 機能設計 § | 実装対象 |
|---|---|
| §7.2・§7.13 | `cache-key.ts`・`cache-index.ts`・`disk-cache.ts`・`settings-store.ts` |
| §7.3・§7.4・§7.5 | `dataset-version.ts`・`site-session.ts`・`disk-cache.ts` |
| §7.6 | `eviction.ts`・`disk-cache.ts`・`cache-service.ts` |
| §7.7・§7.9 | `pin-job.ts`・`hierarchy-walk.ts`・`cache-service.ts`・`eviction.ts` |
| §7.8 | `pin-diff.ts`・`pin-job.ts`・`ipc.ts` |
| §7.10・§7.11 | `cache-panel.ts`・`cache.service.ts`・`settings.service.ts` |
| §7.12 | `shared/cache-api.ts`・`ipc.ts`・`preload.ts`・`bridge.service.ts` |

### 8.9. 既知の制約

- 使用量は記録の大きさの合計で、ファイルシステムの端数と索引のファイルを含まないので、ディスクの実際の消費は上限をわずかに超えうる。
- 索引の書き込みの間に落ちると、その間に書いた記録は次の起動で消え、PIN は中断として続きを取り直す。
- キャッシュから開くときは IVION の権限を確かめないので、この PC の OS のユーザーであれば、ログアウトの後や IVION で権限を外された後も PIN したサイトを描ける。ログインしてオンラインで開くまで見分けられない。

### 8.10. オフライン

振る舞いの正は機能設計 §7.15。ここには判定・記録・流れの契約と、変わる関数を書く。キャッシュから開くとは、IVION に問い合わせず、権限と版を確かめずに、PIN の記録だけでサイトを開くことをいう。

#### 8.10.1. 判定と接続の状態

- `main/offline.ts` に純関数を 2 つ置く。
  - `isUnreachable(error)`: インスタンスのオリジンへの要求(`authorizedFetch`・`plainFetch`・トークンの更新)が `network`(接続・名前解決の失敗と時間切れ)で終わったときだけ真。`tls`・`4xx`・`5xx` と、署名付き URL の先(CDN)の失敗は偽。API は §5.5 の再試行を持たないので、1 回の失敗で判定する。
  - `opensFromCache(auth, connectivity)`: ログインの状態(`AuthView` の `state`)が `loggedIn` でない(`loggedOut`・`awaitingApproval`・`exchanging`・`restoring`)か、`connectivity` が `offline` なら真。理由は前者が `notLoggedIn`、後者が `unreachable`。ログインが無く、かつ接続できないときは `notLoggedIn` を優先する。
- 接続の状態はログインの状態と別に、`IvionClient` が `connectivity`(`online`・`offline`)と `lastOnlineAt` で持つ。`AuthView` と `REFRESH_STATES` は変えない。`restoring` の更新が届かなければ、§5.2 のとおり `loggedIn` の `stalled` へ入り、同時に `offline` になる。
- 届かない失敗で `offline` にし、何らかの応答(状態を問わない)を受けたら `online` に戻す。`Backend` は `onConnectivity` と `onChanged` を受けるたびに `opensFromCache` を求め直し、変わったら `connectivity:changed` を送る。

#### 8.10.2. 切り替わりの時機

- 真になったとき(切断・ログアウト・更新の拒否): 開いているサイトが PIN(完了・差分あり)のサイトでなければ `siteClose` し、`connectivity:changed` に `closedSiteId` を載せる(レンダラが案内を出す)。PIN のサイトなら `SiteSession.goOffline(pin)` で全データセットをキャッシュの読みへ切り替える。今の版が PIN の控えの版と違うデータセットは、`connectivity:changed` の `reopenDatasets` に載せ、レンダラがその表示を捨てて `dataset:open` し直す。ログアウト・更新の拒否で今サイトを閉じる `onSessionLost` は、この判定に置き換える。
- 戻りの試し: `offline` の間、refresh token を持つ `IvionClient` は 30 秒ごとに `ensureFresh` を試す。`sites:list`・`auth:retry`(状態行の「再接続を試す」)・`instances:select` も 1 回試す。ログインが無いインスタンスは試さず、ログインの完了が契機になる。更新の拒否は §5.2 のとおり `loggedOut` へ戻し、タイマーは `#clearTokens` で止める。
- 真の間の `sites:list`・`site:open` は、試しの結果を待たずにキャッシュから返す(届かないときの時間切れで開くのを遅らせないため)。
- 偽になったとき(戻り・ログインの完了): 開いているサイトの `SiteSession.goOnline()` を呼ぶ。これは `listDatasets` をオンラインで読み直してデータセットの接頭辞を得るだけで、データセットごとの切り替えはレンダラの `dataset:open` で行う(§8.10.4)。続けて `CacheService.onOnline(instanceId)` が開いているサイトの PIN の差分の確認を列へ足す。レンダラはサイトの一覧を読み直す。

#### 8.10.3. オフライン用の記録

キャッシュから開くのに使うのは、PIN の記録のうち点群の側の API の応答(`site`・`datasets`・`affine_ref_sys`・`metadata`・`visibility-metadata`。§8.2.1)と、点群と可視性の記録だけ。開いた後の `site:model` は `site_model` の応答、`pois:list`・`poi:icon` は POI を含めた PIN の `pois`・`poi_types`・`poi_type_groups` の応答とアイコンの記録を使う(§8.10.4)。台帳の控えが SHA-256(アイコンは参照・`ETag`・大きさ)でそれらを指す。PIN の仕事の手順 4(§8.6.2)で書いて置き換え、PIN の解除で所属が外れ、インスタンスの削除で消える。ログアウトでは消えない。

- 根の塊とノードは PIN の記録そのもので、PIN の所属で追い出しから守られる。
- `datasets` の本文は `id`・`label`・`streamable`・`reason`・`contentBox`・`reference_system_id` を持つ。
- 版は控えの版だけを使う。差分ありで取り直していない PIN は、取得済みの版のまま開く。
- キャッシュから開くときに読むのは、引いた PIN の所属を持つ記録だけ。普段使いの記録は使わない(機能設計 §7.15.3)。

#### 8.10.4. 流れ

- `sites:list`: `opensFromCache` が真(またはこの要求が `isUnreachable`)なら、IVION へ問い合わせず、そのインスタンスの PIN のうち状態が完了か差分ありの行のサイトを返す。値に `offline`(理由)を足す。返したサイトを直近のサイトの一覧(`#siteIds`)に入れ直す(PIN していないサイトの ID はここで外れる)。無ければ空の一覧。
- `site:open`: 真なら `#checkVersion` を飛ばし、PIN の `datasets` の記録から `SiteSession` を作る(`goOffline` と同じ状態)。`SiteOpened` に `offline` を足す。PIN の自動の確認はしない。
- キャッシュの読みのデータセットの `dataset:open` は、控えの版と、`affine_ref_sys`・`metadata`・`visibility-metadata` の記録(適合の判定は同じ関数)と両層の根の塊で返す。これらの記録が欠けたときも下の `cloud:read-*` と同じ扱いにする。
- `cloud:read-*` はキャッシュだけを引き、取得・再試行・書き込みをしない。記録が無い・壊れていたら記録を消して `invalid` を返し、ノードの失敗にする(§5.7)。消した記録を含む PIN は、控えの該当するものの `complete` を偽にして中断(`reason` は `fileMissing`)にし、オフラインの一覧から外す(`cache:changed` で知らせる)。開いている表示は閉じずに続け、残りの記録は読める。オンラインで再開すれば欠けた分を取り直す。この扱いはオンラインの読み(§8.6.1 の 3)でも同じ。
- `site:model`(`SiteSession.readSiteModel`): キャッシュの読みの間は `OfflineStore.api('site_model')` の本文を `parseSiteModel` で読み、オンラインと同じ `{floors}` で返す。控えの `siteModelSha` が null(404 のサイト)なら `{floors: []}`。記録が無い・壊れていたら `invalid`(`response`)で、PIN は下の `cloud:read-*` と同じく `fileMissing` の中断になる。JSON でない・`parseSiteModel` が null の本文も `invalid`(`response`)。
- `pois:list`(`SiteSession.listPois`): キャッシュの読みの間は `OfflineStore.api` で `pois`・`poi_types`・`poi_type_groups` の本文を読み、§9.2.1 と同じ解釈とアイコンの番号の表(§9.2.4)で `PoiList` を返す。控えの `pois` が null(POI を含めない PIN)なら、3 つとも空で `typesError`・`groupsError` が null の成功にする。`pois` の記録が無い・壊れた・配列でなければ `invalid`(`response`)で返し、`poi_types`・`poi_type_groups` だけなら空の配列とその `ResultError` を添える。記録の欠けは PIN を `fileMissing` の中断にする。
- `poi:icon`(`SiteSession.readPoiIcon`): キャッシュの読みの間は、番号の URL と、`resolveIconUrl(参照, インスタンスの URL)` が同じになる控えのアイコンの参照(`OfflineStore.iconRefs`)を探し、`OfflineStore.icon` で記録を読む。参照が控えに無い・記録が無い・壊れていたら `notFound`(レンダラは取得の失敗として次の候補の絵にする。§9.4.4)。1 MiB を超える・§9.3.1 の形式の判定に外れたら `invalid`(`icon`)。番号の表はオンラインと共通で、オンラインで振った番号もキャッシュの読みへ切り替わった後は PIN から読む。
- オンラインに戻った後にレンダラが `dataset:open` を呼ぶと、オンラインで開き直してキャッシュの読みを外す。`DatasetOpened` に `versionChanged`(キャッシュから開いたときの版と違うか)を足す。偽なら表示を続け、真ならその表示を捨てて読み直し、失敗ならそのデータセットの失敗として扱う。
- `cache:pin`・`cache:resume`・`cache:check` は、ログインが無ければ `forbidden`(§8.4.1)、ログインしていて `offline` なら `offline` で拒む。`cache:unpin`・`cache:clear` は受ける。開いているサイトの PIN を解除したら、真の間はそのサイトを閉じ、`connectivity:changed` の `closedSiteId` で知らせる。進行中の仕事が `isUnreachable` で止まったら中断にする。
- オフラインにした失敗の知らせは帯に出さず、印にまとめる(`notice.service.ts`)。表示の要素は機能設計 §7.15.6 で、トップバーの印のツールチップの時刻は `lastOnlineAt`。

#### 8.10.5. 口と型

| 対象 | 変更 |
|---|---|
| `connectivity:changed`(M→R) | `{instanceId, connectivity, reason, lastOnlineAt, closedSiteId?, reopenDatasets?}`。`reason` は `notLoggedIn`・`unreachable`・null。`instances:list` の `InstanceView` にも `connectivity`・`reason`・`lastOnlineAt` を足す |
| `sites:list` | 値を `{sites, offline}` にする(`offline` はキャッシュから返したときの理由。オンラインなら無し) |
| `SiteOpened`・`DatasetOpened` | `offline`・`versionChanged` |
| `ERROR_KINDS` | `offline`(オフラインで受けない操作) |
| `OfflineStore`(`site-session.ts`) | `api(kind)`: `ApiKind` の本文。控えがその応答を持たなければ null、控えが指す記録が読めなければ `invalid`(`response`)。`iconRefs()`: 控えのアイコンの参照。`icon(ref)`: そのアイコンの記録(控えに無い・読めなければ null)。実装は `CacheService.offlineStore` で、記録は PIN の所属を持つものだけを `getMember` で読む |

#### 8.10.6. 変わる関数

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `main/offline.ts` | 新規 | `isUnreachable`・`opensFromCache` |
| `main/ivion-client.ts` | `IvionClientDeps` | `onConnectivity` |
| | `authorizedFetch`・`plainFetch`・`#doRefresh` | 届く・届かないを `connectivity` へ写す |
| | `#clearTokens` | 戻りの試しのタイマーを止める |
| | 新設 | `connectivity`・`lastOnlineAt` と 30 秒の試し |
| `main/site-session.ts` | `SiteSessionDeps` | PIN の控えから作るときの控え |
| | `DatasetRecord` | キャッシュの読みの印と、そのときの版と PIN の ID |
| | `openDataset`・`readHierarchy`・`readNode` | §8.10.4 |
| | 新設 | `goOffline`・`goOnline` |
| | `readSiteModel`・`listPois`・`readPoiIcon` | キャッシュの読みの間は `OfflineStore` から読む(§8.10.4) |
| `main/cache/pin-job.ts` | 段取りの 4 | 控えにオフライン用の記録を書く |
| | `collect` | `site_model` の 404 は記録を持たずに `siteModelSha` を null にする(§8.6.2) |
| `main/cache/cache-service.ts` | | オフラインで開ける PIN の一覧、`onOnline`、`offline` での拒否 |
| | `offlineStore` | `api`・`iconRefs`・`icon`(§8.10.5) |
| `main/ipc.ts` | `sitesList`・`siteOpen` | 真ならキャッシュへ進む |
| | `instancesSelect`・`authRetry` | 戻りの試し |
| | `#connect` | `onConnectivity`・`onChanged` で §8.10.2 の切り替え。`onSessionLost` の `siteClose` を置き換える |
| | `instancesList` | 接続の状態を載せる |
| | `cacheUnpin` | 真の間に開いているサイトの PIN なら閉じる |
| `shared/bridge-api.ts`・`shared/result.ts`・`preload/preload.ts`・`renderer/services/bridge.service.ts` | | §8.10.5 |
| `renderer/services/instance.service.ts` | | `connectivity:changed` の写し |
| `renderer/services/site.service.ts` | `loadSites`・`openSite` | `offline` の写し、`closedSiteId` での閉じと案内、`reopenDatasets` と戻ったときの `dataset:open` の開き直しと `versionChanged`、戻ったときの一覧の読み直し。「オンラインに戻った」(`backOnline`)は直前の理由が `notLoggedIn` でない offline からの戻りだけで出す(ログインでは出さない。機能設計 §7.15.5) |
| `renderer/app/top-bar.ts`・`status-line.ts`・`site-list.ts`・`login-section.ts`・`cache-panel.ts`・`services/notice.service.ts`・`i18n/{ja,en}.json` | | 機能設計 §7.15.6 |

#### 8.10.7. 単体試験の分け方

- `isUnreachable`・`opensFromCache`(ログインの状態 × 接続の状態)は純関数として試す。
- `IvionClient` の `connectivity` の出入りと 30 秒の試しは、偽の `fetch` と偽のタイマーで試す。
- `Backend` の切り替えは、届かない偽の `fetch` とログアウトで、PIN していないサイトを閉じること、PIN のサイトを `goOffline` で続けること、版の違うデータセットを `reopenDatasets` に載せることを試す。
- `SiteSession` のキャッシュの読みは偽の `DiskCache` で、PIN の所属の無い記録を読まないこと、壊れた記録が `invalid` になること、`goOnline` の後の `versionChanged` を試す。
- キャッシュの読みの `readSiteModel`・`listPois`・`readPoiIcon` は、実物の `CacheService.offlineStore` に控えと記録を置き、通信しないこと、控えに無い応答(`site_model` の 404・POI を含めない PIN・PIN に無いアイコン)の扱い、記録の欠けで PIN が中断になることを試す。`site_model` の 404 の PIN は偽の `PinSource` で試す。
- `sites:list` は、完了・差分ありの PIN だけが出て、中断・取得中・容量不足の PIN が出ないことを試す。壊れた記録を読んだ PIN が中断になって一覧から外れ、開いている表示が続くことを試す。
