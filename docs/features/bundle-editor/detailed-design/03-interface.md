<!-- detailed-design.md の分割パーツ(3. I/F 詳細設計)。目次: ../detailed-design.md -->

## 3. I/F 詳細設計(API / I/F ファイル)

### 3.1. core の公開 API

`index.ts` が値として export するのはこの表の 21 個だけで、表と `index.ts` は一致させる(型の export は自由に足してよい)。引数と戻り値の型の正はコード。

| 名前 | 種類 | 責務 |
|---|---|---|
| `ZipReader.open(path)` | クラス | 元 bundle を読み取り専用で開き、エントリの一覧(§2.1 のメタデータ)を持つ。解凍して読む口(CRC-32 を検査する)・圧縮済みのまま読む口・全体を Buffer で読む口・ファイルへ解凍する口・閉じる口 |
| `ZipWriter.create(path, options)` | クラス | 新しい zip を書く。圧縮済みのバイト列を写す口・deflate して足す口・閉じる口(中央ディレクトリと終端)・破棄する口。`options.zip64` は `auto`(既定)か `always`(試験用) |
| `Bundle.open(path, options)` | クラス | ZipReader を持ち、§2.2 の構造を読む。サイト・データセット・パノラマ(データセット座標とサイト座標の姿勢・hidden)・点群と PLY のエントリを返す。パノラマの nvr を NvrArchive で開く口、PLY のヘッダだけを読む口、点群を作業領域へ取り出して PotreeCloud で開く口 |
| `siteTransformOf`・`toSitePose` | 関数 | `site_transform` から回転と並進を作り、位置と四元数をサイト座標へ移す(§4.3) |
| `NvrArchive.parse(bytes, format)`・`pack()` | クラス | §2.3 の検査と割り当て、梱包。`decodeDepth(entry)` で深度を返す |
| `PotreeCloud.open(metadataText, hierarchyBytes, octreePath)` | クラス | ノードの一覧、ノードの圧縮済み・解凍後の読み出し、詰め直し(§4.5) |
| `decodeNode`・`encodeNode` | 関数 | ノードの解凍後の中身と、点(整数座標・色・その他の属性のバイト列)の相互変換 |
| `PlyCloud.parse(bytes)`・`serialize()` | クラス | §2.5 |
| `MaskProject.load(path)`・`save(path, options?)`・`createEmpty(source)`・`fromValue(value, path?)` | クラス | §2.6・§4.7。`fromValue`・`save` の `options.inputPath` はデスクトップアプリのために足したもの(§3.8) |
| `validateProject(value, path?)` | 関数 | プロジェクトファイルの値の版と検査(§2.6)。ファイルを経ない値にも使う |
| `inspectBundle(path, options)` | 関数 | inspect の結果(§3.6 と同じ形のオブジェクト)を返す |
| `roundtrip(options)`・`exportBundle(options)` | 関数 | 書き出しの流れ(§4.8)。結果の報告を返す |
| `initProject(bundlePath, outPath, options)` | 関数 | 空のプロジェクトファイルを作る |
| `defaultProjectPath(bundlePath)` | 関数 | 隣の `<bundle 名>.mask.json`(§5.6 の既定の書き先。デスクトップアプリのために公開。§3.8) |
| `BundleEditorError`・`ERROR_CODES`・`WARNING_CODES` | クラス・定数 | §3.2・§3.3 |
| `WORK_DIR_PREFIX` | 定数 | 一時作業領域の名前の頭(§2.7)。CLI の 2 度目の SIGINT の後片付けが使う |
| 進捗・警告の型 | 型 | §3.4 |

- 書き出しの関数の options: `input`・`output`(roundtrip は省略可)・`workDir`・`jobs`(省略可。既定は §4.9)・`force`・`signal`(AbortSignal)・`onProgress`・`onWarning`。roundtrip は `recompress`、export は `project`(パス)を足す。`pool` は試験用で、`'inline'` は worker を起動せずに同じ仕事を主スレッドで行い、`WorkerPool` のインスタンスを渡すとそれを使う(worker の異常終了や close の時機を試験から作るため。§4.9)。
- 結果の `input.path`・`output.path` は渡された文字列のまま返す(`realpath` にしない)。
- `exportBundle` の結果は `report`(書き出しのレポート。§3.6)・`reportPath`(書いたレポートのパス)・`maxRssBytes` を持つ。CLI の人向けの表示はこの 3 つから組み、`--json` は `report` だけを出す。options は 01 のまま足さない(書き出し設定はプロジェクトファイルが持つ)。
- 書き出しの関数は、出力先の検査(§4.10)を自分で行う。呼び手(CLI・後続の UI)に任せない(UI が検査を忘れても元 bundle を壊さないため)。

### 3.2. エラー

core が投げる例外は `BundleEditorError` だけで、`code`(下表)・`params`(エントリ名・ノード名・パスなど、表示に差し込む値)を持つ。それ以外の例外(Node の I/O エラーなど)は境界で `INTERNAL` に包み、元の例外を `cause` に残す(入力が無い・書けない等の I/O エラーは下表の該当コードへ変換してから投げる)。

| code | 状況 |
|---|---|
| `INPUT_NOT_FOUND` | 入力の bundle が無い・ファイルでない(`ZipReader.open` の `ENOENT`・`EISDIR` もこれにする) |
| `OUTPUT_DIR_NOT_FOUND` | 出力先のフォルダが無い |
| `OUTPUT_EXISTS` | 出力先が既にあり `force` が無い |
| `OUTPUT_SAME_AS_INPUT` | 出力先が入力の bundle と同じ(`init` では bundle と同じ) |
| `OUTPUT_SAME_AS_PROJECT` | export の出力先がプロジェクトファイルと同じ |
| `ZIP_CORRUPT` | 中央ディレクトリが読めない・解凍の失敗・CRC-32 の不一致・圧縮済みのバイト列の長さの不一致 |
| `STRUCTURE_MISSING` | §2.2 の構造の欠落 |
| `NVR_FORMAT`・`NVR_TYPE`・`NVR_HASH` | §2.3 |
| `DEPTH_FORMAT` | 深度 png が壊れている・8 ビット RGB でもインデックスカラーでもない(§2.3)・深度タイルの大きさが型と合わない(§4.13) |
| `POTREE_FORMAT`・`POTREE_NODE` | §2.4 |
| `PLY_FORMAT` | §2.5 |
| `PROJECT_NOT_FOUND`・`PROJECT_VERSION`・`PROJECT_INVALID` | プロジェクトファイルが無い・JSON として読めない(`PROJECT_INVALID`)・版・検査違反 |
| `PROJECT_BUNDLE_NOT_FOUND` | export で bundle を省き、プロジェクトファイルの隣に記録のファイル名が無い |
| `PROJECT_SOURCE_MISMATCH` | export で bundle の serial が記録と違う |
| `TILE_FORMAT` | 画像タイルを復号できない・jpeg か webp でない・復号した大きさが段と合わない(`entry`・`index`) |
| `VOLUME_SELF_INTERSECT` | ボリュームの底面の多角形が自己交差する(`id`・`name`) |
| `MASK2D_SELF_INTERSECT`・`MASK2D_ENCLOSES_POLE` | 2D マスクの多角形が自己交差する・極を囲む(`id`) |
| `MASK2D_TARGET_NOT_FOUND` | 2D マスクの対象のデータセットのフォルダか、パノラマの番号が構造に無い(`id`・`dataset`・`index`) |
| `ABORTED` | `signal` による中断 |
| `INTERNAL` | 上のどれでもない想定外 |

- `params` の項目は、投げる関数がその値を知らないとき、文字列なら空文字、数なら -1 にする(例: 文脈なしで呼ばれた深度の復号の `DEPTH_FORMAT` は `{ entry: '', index: -1 }`)。項目を省かないのは、辞書の差し込みと `--json` の形をコードごとに固定するため。
- roundtrip の不一致は例外ではなく報告の値で返す(機能設計 §4.4)。
- 深度タイルの大きさが型と合わない(§4.13)ときは既存の `DEPTH_FORMAT`(params は変えない)。点群の `boundingBox` が無いときは既存の `POTREE_FORMAT`(`reason` が `boundingBox`)。
- マスクの計画の誤り(自己交差・極・対象)は、プロジェクトの並びで最初に見つかった 1 件だけを投げる(ボリューム → 2D マスクの順)。
- `INTERNAL` に包む境界は `roundtrip`・`exportBundle` の入口。部品(`ZipWriter` など)は Node の I/O 例外をそのまま上げ、書き出しの流れの境界でまとめて包む。
- worker の中で起きた `BundleEditorError` は `code` と `params` で主スレッドへ運んで作り直す。worker が異常終了したときは `INTERNAL`。
- どの例外でも、書き出しの関数は戻る前に §2.7 の後片付けを終える。

### 3.3. 警告

`onWarning` に `{ code, params }` で渡し、処理は続ける。code は `DUPLICATE_ENTRY_NAME`(重複したどの名前にも出す。§2.1)・`PANO_NVR_MISSING`・`PANO_INFO_MISSING`・`NVR_NOT_LISTED`・`VISIBILITY_MISSING`(§2.2)、`PROJECT_SOURCE_NAME_DIFFERS`・`PROJECT_SOURCE_SIZE_DIFFERS`(export の識別。機能設計 §4.4)。inspect の結果の `warnings` にも同じものが入る。

マスクの適用の警告(機能設計 §4.8)。1 つのボリューム・マスクに、コードごとに 1 件ずつ出す(条件が重なれば両方出す。同じボリュームの中では下の表の順)。

| code | params | 出す時 |
|---|---|---|
| `MASK2D_NVR_MISSING` | `id`・`dataset`・`panorama`(元の桁の文字列)・`entry` | 計画のとき。そのマスクは当てない |
| `VOLUME_NOT_VISIBLE` | `id`・`name` | 書き終えた後。`panorama` が `blur` で、どのパノラマにも対象の画素を持たなかった |
| `VOLUME_NO_POINTS`・`VOLUME_NO_POINTS_GRAY` | `id`・`name` | 書き終えた後。八分木の点が中に 1 つも無かった。`average` の色のぼかしで灰色にしたときは後者 |
| `MASK2D_NOT_VISIBLE` | `id` | 書き終えた後。どの段でも対象の画素を持たなかった |

- 書き終えた後の警告は、ボリューム(プロジェクトの並び)→ 2D マスクの順に出す。真偽の引数を持たせず 2 つのコードに分けたのは、params の値を文字列と数に限る約束(`errors.ts`)と、辞書の文言をコードで引き分けるため。

### 3.4. 進捗イベント

`onProgress` に `{ phase, done, total, entry }` を渡す。`phase` は `open`・`aggregate`・`transform`・`write`・`verify`。`aggregate` は export の平均色の集計(§5.10)で、総数は集計する候補ノードの数、`entry` は octree.bin のエントリ名。集計が要らなければ来ない。`open` は総数 1 で、構造を読み終えた時に `entry` を `bundle_<serial>.json` のエントリ名にして 1 回来る。`transform` の総数は変換の単位(パノラマの nvr・八分木のノード・PLY)の数で(export は開くパノラマ・候補ノード・処理する PLY の数)、八分木のノードの数は書き始める前に各点群の hierarchy.bin を解析して数える(このため hierarchy.bin の `POTREE_FORMAT` は書き出しのループより前に出る)。`write` と `verify` の総数はエントリ数。`transform` と `write` は交互に来る(書き手は元の順に待つため)。呼ぶ頻度は core で間引かない(表示の間引きは受け手の責務)。

### 3.5. CLI のコマンドと終了コード

コマンドと任意指定は機能設計 §2.1 のとおり。終了コードは次のとおり。

| 終了コード | 条件 |
|---|---|
| 0 | 成功(roundtrip は不一致 0 件、ヘルプの表示) |
| 1 | roundtrip の不一致が 1 件以上(出力は書き終えている) |
| 2 | `BundleEditorError`(`ABORTED` を除く)・引数の誤り |
| 130 | SIGINT による中断(一時ファイルと作業領域を消してから終わる) |

- コマンドの関数は終了コードを数で返し、`process.exit` を呼ぶのは `main.ts` だけ(§4.11)。
- commander は `exitOverride()` にし、commander の例外は辞書の日本語(`usage.<commander のコード>`)で表示して 2 で終える。commander の既定の終了コード 1 は不一致と衝突するので使わない。ヘルプも見出し・説明を辞書から入れる。
- 標準出力は結果だけ(`--json` のときは JSON 1 つだけ)。進捗・警告・エラーは標準エラー。進捗は標準エラーが端末のときだけ、1 行を上書きして 100 ms に 1 回まで描く。
- `--jobs` は 1 以上の整数。`--work-dir` は在るフォルダ。違えば引数の誤り。`--jobs` を省いたとき CLI は core へ `jobs` を渡さず(`WriteCommandOptions.jobs` は省略可)、既定の数は core が決める(§4.9。既定値を持つのは core の 1 か所だけ)。
- SIGINT を受けたら AbortController を中断し、後片付けの完了を待って 130 で終える。後片付けの途中で 2 度目の SIGINT を受けたら、CLI が書き出しのコマンドの出力先のフォルダと `--work-dir`(無ければ OS の一時フォルダ)の直下から、自分の pid を名前に持つ `.partial` のファイルと `WORK_DIR_PREFIX` + pid で始まる作業領域だけを同期で消し、直ちに 130 で終える(他のプロセスのものは名前で除く。§2.7)。

### 3.6. --json の形

数値はバイト・件数・ミリ秒。位置は `[x, y, z]`、向きは `[w, x, y, z]`(サイト座標)。

inspect:

| キー | 内容 |
|---|---|
| `command` | `"inspect"` |
| `file` | `path`・`size`・`entries` |
| `site` | `name`・`serial` |
| `datasets[]` | `folder`・`datasetId`・`name`・`device`・`panoramaFormat`(dataset.json の値。無ければ null)・`panoramaCount`・`hiddenCount`・`points`(点群が無ければ null)・`plyVertices`(PLY が無ければ null)・`panoramas[]` |
| `datasets[].panoramas[]` | `index`(数)・`name`(`00000`)・`position`・`orientation`・`hidden`(true / false / null) |
| `totals` | `datasets`・`panoramas`・`points` |
| `warnings[]` | `code`・`params` |

roundtrip:

| キー | 内容 |
|---|---|
| `command` | `"roundtrip"` |
| `input` | `path`・`size`・`entries` |
| `output` | `path`(`-o` が無ければ null)・`size` |
| `recompress` | 真偽 |
| `result` | `"match"` か `"mismatch"`(終了コード 0 / 1 に対応) |
| `kinds` | `nvr`・`octree`・`ply`・`copied` のそれぞれに `total`・`match`・`mismatch` |
| `mismatches[]` | `kind`・`entry`(エントリ名)・`location`(下記) |
| `verify` | `entries`・`match`・`mismatch`・`mismatches[]`(`index`・`entry`・`reason`: `name`・`order`・`size`・`crc`・`missing`・`extra`・`content`) |
| `elapsedMs`・`maxRssBytes` | 所要時間・最大 RSS(`pipeline/pipeline.ts` の `peakRssBytes` が返すバイト数。worker スレッドを含む。下記) |

- 最大 RSS(`maxRssBytes`。roundtrip・export の結果と、CLI の表示の「最大メモリ」)は `peakRssBytes` で読む。Linux では `/proc/self/status` の `VmHWM`(今のアドレス空間の最大常駐量。kB)を 1,024 倍し、Linux でない・読めない・`VmHWM` の行が無いときは `process.resourceUsage().maxRSS`(KiB)を 1,024 倍する。Linux の `maxRSS`(`ru_maxrss`)は exec をまたいで、exec する前のアドレス空間の最大常駐量を引き継ぐ。fork(vfork)して exec すると、起動した親の最大常駐量まで入る。このため、大きなメモリを使ったプロセス(試験のハーネスなど)から起動すると親の値が表示に出る(2026-10-30 の総合試験 ST-6。親の Python の 1.1 GB が、子の実際の最大 0.73 GB の代わりに出た)。`VmHWM` は exec で作り直したアドレス空間の値で、CLI の入口の execve し直し(§4.11)より前の分も含まない。
- `kinds.octree` はノードを単位に数え、`metadata.json`・`hierarchy.bin`・`octree.bin` のファイルとしての不一致も同じ種類に数える。`kinds.copied` は写したエントリの数で、不一致は段 5 で見つかったものを数える。
- `location` の形: nvr は `{ part: "entry", index, type: "image" | "depth", level, face, row, col }` か `{ part: "magic" | "sizeTable" | "footer" }`。八分木のノードは `{ node, byteOffset }`、ファイルは `{ file, byteOffset }`。PLY は `{ part: "header" | "trailer", byteOffset }` か `{ part: "vertex", vertex }`。写したエントリは `{ byteOffset }`(最初に食い違った解凍後のバイト位置)。
- PLY の `header` は頂点の記録より前(ヘッダの文字列と頂点より前の要素)の違いで、`byteOffset` はファイルの先頭からの位置。`trailer` は頂点の記録より後ろの違いで、`byteOffset` は頂点の記録の終わりからの位置。nvr の `index` は元の nvr のサイズ表で区切ったエントリの位置(作り直した側の配置では区切らない)。
- `kinds.copied.mismatch` に数えるのは、計画が `copy` のエントリの段 5 の不一致のうち、食い違いのバイト位置が求まったもの(`reason` が `size`・`crc`)だけ。`name`・`order`・`missing`・`extra` は `verify` にだけ現れる。
- `verify` の `reason`: 同じ番号のエントリの名前が違うとき、両方の名前が相手の側にもあれば `order`、そうでなければ `name`。`recompress` の点群の検査(§5.4 の手順 3)の不一致は、そのデータセットの octree.bin のエントリに `content` で 1 件(hierarchy.bin の側には出さない)。

export: 書き出しのレポート(`<名前>.report.json`)と同じ JSON(機能設計 §2.5・§3.14)。ファイルとは UTF-8・2 字下げ・末尾の改行まで同じバイト列にする。

| キー | 内容 |
|---|---|
| `version` | 1 |
| `source` | `fileName`・`size`・`serial`(開いた bundle の値) |
| `project` | `fileName`(フォルダを含まない)・`sha256`(読んだバイト列の 16 進小文字) |
| `output` | `fileName`・`size` |
| `settings` | 既定値で埋めた `panorama.method`・`panorama.strengthDeg`(`fill` は null)・`pointCloud.color`・`occlusion.marginPx`・`occlusion.toleranceM` |
| `startedAt`・`elapsedMs` | 開始の時刻(ミリ秒までの UTC の ISO 8601)・レポートを組んだ時までの時間 |
| `panoramas[]` | `dataset`(フォルダ名)・`index`(数)・`entry`・`volumes[]`・`masks2d[]`(当たった id。プロジェクトの並び)・`tiles[]`(`index`・`level`・`face`(正距円筒は null)・`row`・`col`。`index` の昇順) |
| `pointClouds[]` | `dataset`・`nodes[]`(`name`・`pointsBefore`・`pointsAfter`・`paintedPoints`・`keptOne`。元の offset の順)・`ply`(`verticesBefore`・`verticesAfter`・`paintedVertices`。PLY が無い・変えなければ null) |
| `volumes[]` | `id`・`name`・`panoramas`(変えたパノラマの数)・`removedPoints`・`paintedPoints`(八分木の点)・`removedPlyVertices`・`paintedPlyVertices`(PLY の頂点)・`color`(8 ビットの `[r, g, b]`。`cut` は null) |
| `warnings[]` | `code`・`params`(export の間に出た全部の警告。01 の警告を含む) |

- 載せるのは変えたものだけ(機能設計 §3.14)。`panoramas[]` は zip の中の nvr の順、`pointClouds[]` はデータセットの並びで、ノードか PLY のどちらかを変えたものだけ。`volumes[]` は全部のボリュームをプロジェクトの並びで載せる。
- 「当たった」は、そのボリューム・マスクが 1 px 広げる前の対象の画素を 1 つ以上持ったこと(§4.15)。`volumes[].panoramas` は当たったパノラマの数。
- 点の数の帰属: 切り取りはその点を含む最初の `cut` のボリューム、塗りはその点を塗った色のボリュームに数える(1 点を 2 度数えない)。`keptOne` で残した 1 点は切り取りに数えない。
- `color` は色のぼかしのボリュームで決めた色で、塗った点が 0 でも入れる(点が無い `average` は灰色)。

### 3.7. 表示文言の辞書

`packages/cli/src/i18n/ja.json` は入れ子の JSON で、コードは `t('<名前空間>.<キー>', params)` で引く(`{name}` の形の差し込み)。名前空間は次のとおり。

| 名前空間 | 中身 |
|---|---|
| `cli` | プログラムとコマンドの説明、任意指定の説明 |
| `help` | ヘルプの見出し(使い方・引数・任意指定・コマンド) |
| `usage` | 引数の誤り。キーは commander のエラーコード(`commander.unknownOption` → `usage.unknownOption` の形)。`usage.missingMandatoryOptionValue` は `{option}` に commander が渡す Option の `flags`(`--project <mask.json>` など)を差し込む(`main.ts` の Command の派生で受けて `UsageError` にする) |
| `inspect` | 表の見出し・列名・「なし」・合計・パノラマの型の表示名 |
| `roundtrip` | 種類名・列名・不一致の箇所の書式・検証・所要時間・最大メモリ・一致 / 不一致の結論 |
| `export` | 書き出しの結果(書いた bundle、変えたパノラマの数、段ごとのタイルの数、変えたノード・切り取り・塗りの点の数、PLY の変えた頂点の数(切り取り + 塗り)、ボリュームの表の見出しと行、レポートのパス、所要時間、最大メモリ)。キーの名前の正は `ja.json` |
| `init` | 完了の表示 |
| `progress` | 段階名(`aggregate` を含む)と進捗の行 |
| `warning` | `warning.<警告コード>` |
| `error` | `error.<エラーコード>`、`error.interrupted`(SIGINT) |

- 人向けの表示の数は 3 桁区切り(`output/table.ts` の `formatNumber`)、所要時間は秒で小数 1 桁、最大メモリは MB(1,048,576 バイト)の整数に丸める。無い値は inspect の表では辞書の `inspect.none`(「なし」)、roundtrip の不一致の箇所の段・面のように型として持たない値は `-`。export の表示で無い値(`cut` のボリュームの色など)も roundtrip と同じく `-`。
- 警告は辞書の `warning.<コード>` で 1 件を 1 行に書く共通の部品(`output/json.ts` の `writeWarning`)を、警告を出すコマンド(inspect・roundtrip・export)が使う。
- 不変条件: `ERROR_CODES`・`WARNING_CODES` の全コードに辞書のキーがあり、`error`・`warning` に余分なキーが無い。コードが `t()` に渡すキーはすべて辞書にある(単体試験で見る)。辞書に無いキーを引いたら例外にする。
