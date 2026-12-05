<!-- detailed-design.md の分割パーツ(4. 関数・クラス等プログラムレベル設計 / 5. 主要な処理のプログラムレベル処理フロー)。目次: ../detailed-design.md -->

## 4. 関数・クラス等プログラムレベル設計

### 4.1. ZipReader

- yauzl を `lazyEntries`・`autoClose: false`・`decodeStrings: false`・`validateEntrySizes: true` で開き、開いた時に中央ディレクトリを全部読んでエントリの一覧を作る(メタデータだけなのでエントリ数が多くても小さい)。`decodeStrings: false` にするのは、名前のバイト列を書き出しにそのまま使い、yauzl の名前の検査で変種の名前を落とさないため。
- 解凍して読む口は、yauzl の解凍ストリームに CRC-32 を数える変換を挟み、終わりで中央ディレクトリの値と比べる(yauzl は CRC を検査しない)。
- 圧縮済みのまま読む口は `decompress: false` で開き、読んだ長さが圧縮後のサイズと違えば `ZIP_CORRUPT`。
- 開く時の `ENOENT`・`EISDIR` は `INPUT_NOT_FOUND`(パスを `params.path` に入れる)。それ以外の開けない理由は `ZIP_CORRUPT`。
- 書き込みの口を持たない(ファイルを開くのは yauzl の読み取りだけ)。

### 4.2. ZipWriter と records

- `records.ts` はローカルヘッダ・中央ディレクトリの記録・ZIP64 の拡張フィールド・ZIP64 の終端とロケータ・終端レコードを、値から Buffer へ組む純関数と ZIP64 の判定(§2.1)を持つ。巨大な値の境界は、データを書かずにこの関数へ大きな値を渡して試験する。
- ZipWriter は書く位置を自分で数え、`FileHandle` へ位置指定で書く(後でヘッダを埋め直すため。書き込みは 1 MiB 程度にまとめる)。書いたエントリごとに中央ディレクトリ用の値を覚え、閉じる時に書く。
- 写す口: 元のメタデータでローカルヘッダを書き、圧縮済みのバイト列を流す。CRC とサイズは元の値。
- deflate の口: 名前・時刻・属性・フラグは元のまま、方式を 8 にし、必要版を 20 以上にし、CRC とサイズは 0 の仮置きでヘッダを書く。中身を `deflateRaw`(既定の圧縮率)に通しながら CRC-32 と大きさを数え、書き終えたら溜めを流してからヘッダの CRC とサイズの位置を書き直す。
- ZIP64 の拡張フィールドを予め置くかの判断(§2.1)に使う圧縮前の大きさは、中身が Buffer ならその長さ、Readable なら呼び手が渡す大きさの見込み(省けば元のエントリの圧縮前のサイズ)。詰め直した octree.bin は元と大きさが変わりうるので、書き出しの流れは一時ファイルの大きさを見込みとして渡す。
- ZIP64 の拡張フィールドを予め置いたローカルヘッダ(§2.1)では、32 ビットのサイズ欄(圧縮後・圧縮前)を印の値 0xFFFFFFFF にし、実際の値は拡張フィールドに書く。値が 32 ビットに収まっても同じにする(読み手は印の値を見て拡張フィールドを読むため、欄と拡張フィールドの片方だけに値があると食い違う)。
- 閉じる口は中央ディレクトリと終端を書き、`sync` してから閉じる。改名は書き出しの流れが行う(ZipWriter は出力先の名前を知らない)。

### 4.3. Bundle と座標変換

- `Bundle.open` は §2.2 の JSON だけを解凍して読む。nvr・octree.bin・PLY の本体は開かない(inspect が GB 級でも速いため)。PLY の頂点数は、解凍ストリームの先頭から `end_header` までだけを読んで得る(64 KiB を読んでも見つからなければ `PLY_FORMAT`)。点群の metadata.json は `points` を読むために開く時に検査するので、壊れていれば inspect も `POTREE_FORMAT`(`params.entry` は metadata.json のエントリ名)で止まる。
- データセット・パノラマを指す口(`openPanoramaNvr`・`readPlyVertexCount`・`openCloud`)は、`DatasetInfo`・`PanoramaInfo` か、数(`datasets`・`panoramas` の配列の位置。パノラマの番号ではない)を受ける。位置が範囲外なら `INTERNAL`(呼び手の誤り)、nvr の無いパノラマを開こうとしたら `STRUCTURE_MISSING`(`missing` は nvr のエントリ名)。
- `openCloud` は octree.bin を `workDir/cloud-<データセットの位置>/octree.bin` へ解凍する(§2.7)。
- データセットのパノラマの型は `equirect` か `cubemap` に正規化し、それ以外の値は文字列のまま持つ(inspect は表示し、nvr を開く時に `NVR_TYPE`)。
- サイト座標: 位置 p_site = R · p + t。向き q_site = q(R) ⊗ q(左から掛ける)。q(R) は回転行列から四元数を作り(対角和の符号で分ける標準の方法)、正規化する(`site_transform` の行列は厳密な直交からわずかにずれるため)。返す四元数は w ≥ 0 にそろえる。

### 4.4. NvrArchive

- 解析は入力の Buffer を写さず、各エントリをその部分の view として持つ。版の 3 バイトも持ち、梱包でそのまま書く。
- 試験しやすさのため、`layout.ts` の割り当ては k から(種類・段・面・行・列)を返す純関数と、その逆(位置から k)を持つ。
- マスクの適用は `setEntry` で変えたタイルだけを差し替えて `pack` する(サイズ表・SHA-256・エントリ数は `pack` が計算し直し、版の 3 バイトは元のまま)。

### 4.5. PotreeCloud とノードの符号化

- `hierarchy.ts` は hierarchy.bin を解析して、実ノード(名前・記録の位置・pointCount・offset・size)とプロキシ(名前・記録の位置)の一覧を返す。書き換えは元の Buffer の写しに対して、実ノードの記録の pointCount・offset・size を書き直す。プロキシの offset・size(チャンクの指し)は変えず、プロキシの pointCount は同じ名前の実ノードの新しい値に合わせる(元の bundle ではプロキシと実ノードの pointCount が等しく、その関係を保つため)。type の上位 4 ビットと childMask は触らない。
- 詰め直し(`PotreeCloud.repack`)は、実ノードを元の offset の昇順(同じ offset は記録の位置の順)に並べ、新しい octree.bin へ前から詰めて書く。ノードごとに「元の圧縮済みのバイト列をそのまま」か「新しい圧縮済みのバイト列」かを受け取り、前者は元の octree.bin から範囲を写す。点が 0 のノードは中身 0 バイトで、offset は直前のノードの終わり。書きながら CRC-32 と大きさを数え、新しい hierarchy.bin と metadata.json の文字列を返す。
- `metadata.json` の新しい `points` は、実ノードの新しい pointCount の合計(プロキシは数えない)。元の `points` からの差分では求めない。値が元と同じなら文字列は元のまま。なぜ: 差分で求めると、元の `points` が階層と食い違う bundle でもその値がそのまま書き戻され、roundtrip の照合で検出できない(機能試験 FT-10)。実物の両サンプル(M6 の 8 データセット・VLX の 1 データセット)では、元の `points` と実ノードの pointCount の合計はすべて等しい(2026-10-29 実測)。
- `morton.ts` は BigInt を使わず、8 ビットの値を 24 ビットへ広げる表と、その逆(mmview2 の `dealign24b` と同じ分け方)で、16 ビット × 3 と 48 ビットを相互に変換する。1 語は u32 の 2 つ(下位 32 ビットと上位 16 ビット)で読み書きする。なぜ: 点数が千万級で、1 点ごとに BigInt を作ると roundtrip の目安時間に収まらない。
- `node-codec.ts` の復号結果は、整数座標(u32 の x, y, z の並び)・色(u16 の r, g, b の並び)・その他の属性(属性名とバイト列)。整数のまま持つのは、再符号化で丸めの誤差を生まないため。データセット座標の実数は必要な所で `scale`・`offset` から計算する。
- `PotreeCloud.open` はエントリ名を知らないので、`POTREE_FORMAT`・`POTREE_NODE` の `params.entry` を空で投げる。受けた `Bundle.openCloud` と点群のまとまりの処理(`cloud-group.ts`)が、該当するエントリ名(`<フォルダ>/cloud/hierarchy.bin` など)を `params.entry` に埋めて投げ直す。他の項目と `cause` は保つ。worker のノードの仕事(`tasks.ts` の `runOctreeNodeTask`)は、範囲の不足(§2.4)と node-codec の `POTREE_NODE` を、仕事に添えたエントリ名(octree.bin)を `params.entry` に入れて投げる。
- Brotli の再圧縮は品質 11・入力の大きさの見込みを渡す。品質は中身の正しさに関わらない。

### 4.6. PlyCloud

- 解析はヘッダの文字列・頂点より前のバイト列・頂点の記録(1 つの連続した Buffer と記録の大きさ、x・y・z・red・green・blue の記録内の位置)・頂点より後ろのバイト列を持つ。位置と色は記録から読む口と書く口で扱い、それ以外の性質は記録のバイト列のまま動かす。

### 4.7. MaskProject

- `load` は BOM を除いて JSON として読み、`version` を先に見てから その版の zod のスキーマで検査する(版の違いを検査違反に埋もれさせないため)。保持するのは検査を通った値の写し(知らない項目を含む。版 1 は読み替えた値。§2.6)。
- 版と検査は `validateProject`(§2.6)が行う。版の違いは `PROJECT_VERSION` の `kind`(`missing` / `newer`)で分け、CLI は `newer` のときだけ新しい版のツールで作られた旨を示す。
- `save` は同じフォルダの一時ファイルへ書いて改名する(§2.7)。書き先のフォルダが無ければ `OUTPUT_DIR_NOT_FOUND`(出力先の判定と同じコードに寄せる)、それ以外の失敗は `INTERNAL`(元の例外を `cause` に残す)。どちらでも一時ファイルは消す。
- `createEmpty(source)` は `version: 3`・`source`・空の `volumes`・`masks2d`・空の `export` を作る。

### 4.8. 書き出しの流れ(pipeline)

- `plan.ts` はエントリごとの扱いを決める: `copy`・`nvr`(データセットとパノラマの番号)・`cloud`(データセットと役割 `metadata` / `hierarchy` / `octree`)・`ply`(データセット)。roundtrip は §2.2 の規則に当たる全部を変換に、export はマスクの計画(§4.12)が開くと決めたパノラマ・候補ノードを持つ点群・処理する PLY だけを変換にする。
- 変換には 2 つの方式がある: 作り直して元と比べる(roundtrip)と、編集を当てる(export)。書き出しのループ(§5.2)と点群のまとまり(§5.3)は共通にし、方式ごとに差し替えるのは「仕事の組み立て」と「結果の解釈」だけにする(roundtrip は一致なら写す、export は変えなかったなら写す)。書き出しの順序・写すか圧縮するかの判断・非破壊の守り方は方式によらず共通。
- 写すか圧縮するかは機能設計 §4.1 の段 4 のとおり。roundtrip の `recompress` のときの点群の octree.bin・hierarchy.bin だけは常に deflate で書く。
- 書き手・読み手の I/O 例外は `roundtrip`・`exportBundle` の入口で `INTERNAL` に包む(§3.2)。

### 4.9. worker プール

- `WorkerPool` は「仕事を渡して結果の Promise を得る」「閉じる」の 2 つの口を持ち、実装は `ThreadPool`(worker_threads を `jobs` 本)と `InlinePool`(主スレッドで同じ `tasks.ts` を呼ぶ)。書き出しの流れはどちらでも同じ結果になる(試験は InlinePool で流れを、ThreadPool で受け渡しを確かめる)。
- 仕事の種類: `nvr`(元の nvr のバイト列を渡して所有権を移す。worker が解析・検査・梱包・比較を行い、一致なら一致の印と件数だけ、違えば作り直したバイト列と不一致の箇所を返す)、`octreeNode`(作業領域の octree.bin のパス・範囲・pointCount・属性の並び・`recompress` を渡す。worker が自分で位置を指定して読み、解凍・復号・再符号化・比較を行い、新しい圧縮済みのバイト列が要るときだけ返す)、`ply`(元のバイト列を渡す)。
- 先読みは未完了の仕事を `jobs × 2` 以下に抑える。主スレッドは元の順に結果を待つ。先読みは、まだ処理していない点群のまとまりの最初のエントリの手前で止める(まとまりのノードの仕事が窓を使えるようにし、nvr・PLY の先読みと合わせて窓を超えないため)。
- worker の数は `jobs`。省いたときの既定は `pipeline.ts` の `defaultJobs()`(非公開)が決め、`os.availableParallelism() − 1` と上限 `DEFAULT_JOBS_MAX`(4)の小さいほう、最小 1。上限を置くのは worker 1 本あたり RSS が約 75 MB 増えるためで、既定の並列数で最大 RSS 1 GB 以下(機能設計 §4.2)を多コアの機械でも守る。既定値を持つのはここだけで、CLI は `--jobs` を省けば `jobs` を渡さない。
- プール(と worker)は書き出しの最初の変換の時に作る(export で計画が空なら作らない)。
- `ThreadPool` は worker を公開の `createWorker(entryUrl)` で作る。試験はこれを差し替えて、生成の回数と時機(遅延起動)を観察する。
- `close` は待ち中と実行中の仕事をすべて `INTERNAL` で拒否してから worker を止める。拒否を先にするのは、止めた worker の結果を待つ Promise が決着しないまま残らないようにするため。close の後に渡した仕事も `INTERNAL`。
- マスクの適用の仕事は `nvrMask`・`octreeNodeMask`・`octreeNodeCollect`・`plyMask`(§4.19)。
- 仕事の種類には試験用の `exit` がある(worker が指定の終了コードで自分を終える)。worker の異常終了の扱い(§3.2 の `INTERNAL`)を、実物の worker で起こすために使う。

### 4.10. 非破壊の判定(output-guard)

- 入力は `realpath`、出力先は在れば `realpath`、無ければ親フォルダの `realpath` + 名前で絶対パスにする。win32・darwin では Unicode の正規化(NFC)と小文字化をしてから比べる。出力先が在れば、さらに `stat` の dev と ino(bigint)の一致でも同じと判定する。
- 判定の順(`checkOutput`): 入力が無い・ファイルでない(`INPUT_NOT_FOUND`)→ 同じファイル(入力・プロジェクトファイル)→ 親フォルダが無い → 既にある(`force` なし)。入力を最初に見るのは、入力の `realpath` が取れないと同じファイルの判定ができないため。同じファイルは `force` があっても止める。
- 親がフォルダでなくファイルのときも「親フォルダが無い」(`OUTPUT_DIR_NOT_FOUND`)とする。出力先の在る無しは `lstat` で見るので、壊れたシンボリックリンクは既にあるとみなす(`force` が無ければ `OUTPUT_EXISTS`。リンクの先へ書いてしまわないため)。
- この判定はファイルを 1 つも作らない段で行う(作業領域も出力の一時ファイルもまだ無い)。

### 4.11. CLI

- `main.ts` は commander でコマンドを組み、各コマンドの関数を呼ぶ。コマンドの関数は core の結果を受けて表示し、終了コードを数で返す(`process.exit` を呼ぶのは `main.ts` だけ)。試験はコマンドの関数を、標準出力・標準エラーの受け手を差し替えて呼ぶ。
- 入口の `run` は `main` の終了コードで `process.exit` する前に、標準出力・標準エラーへ書いたものが出し切られるのを待つ(`flushOutput`。各口へ空の文字列を書き、その書き込みの完了の通知 = それより前の書き込みがすべて済んだことを待つ。口が閉じた(読み手が先に終えた `EPIPE` など)ときも待つのをやめて終える)。Linux の Node はパイプへの書き込みを非同期で行い、パイプの容量(64 KiB)を超えた分は書き込みの待ち行列に残るため、待たずに `process.exit` すると残りが捨てられて `export --json | …` が 65,536 バイトで切れる(ファイル・端末への書き込みは同期なので切れない)。後片付けの途中の 2 度目の SIGINT は待たずに直ちに終える(§5.5)。
- 表は全角を幅 2 として列をそろえる。数の 3 桁区切りは `output/table.ts` の `formatNumber`、警告 1 件を 1 行で書くのは `output/json.ts` の `writeWarning` に寄せる(表示の書式は §3.7)。
- inspect の警告は結果の表とは別に標準エラーへ出す(表には混ぜない)。
- 入口(bin)は、Linux で `MALLOC_ENV` の環境変数(`MALLOC_MMAP_THRESHOLD_=262144`)が 1 つも無ければ、それを足した環境で同じ引数のまま自分を `process.execve` し直す(`reexecWithMallocEnv`。pid・標準入出力・SIGINT はそのまま)。glibc は既定で、一度 mmap で取って返した大きさまで mmap に回す閾値を引き上げる(上限 32 MiB)ため、タイル・nvr 級のバイト列がスレッドごとの arena に取られて返した後も RSS に残り、worker・libuv・libvips のスレッドの数だけ育つ。閾値を固定してこれを止める(§4.19)。環境変数は起動時にしか読まれないので execve し直す。既に在れば(利用者が決めた・execve し直した後)・Linux でない・execve が使えない・失敗したら何もしない(結果は変わらず、メモリが増えるだけ)。試験から `main` を呼ぶときは通らない。
- `mask-service` も `export --progress-json` も同じ入口を通るので、`reexecWithMallocEnv` が当たる(起こす側は環境変数を付けない)。
- `--progress-json` の行は `output/progress-json.ts` が書き、`exportCommand` は `ProgressPrinter`・`writeWarning` の代わりにそれを使う(§3.5.1)。`main` の `onSigint` の 1 度目の扱いを関数に分け、標準入力の終わりからも呼ぶ。

#### 4.11.1. mask-service の構成

- `MaskService`(主スレッド)は行の読み書きと振り分けだけを行い、計算をしない(今の地点の要求を数え上げの間も待たせないため)。worker_threads を 2 本(急ぐ・後回し)持ち、起動時に作って各 worker に bundle のパスを渡す。各 worker が core で読み取り専用に開き、両方が開き終えたら `ready` を出す。
- 主スレッドは worker より先に sharp を読み込む(§4.16 と同じく、ネイティブの共有ライブラリを worker より先に載せるため)。worker の V8 の若い世代の上限(16 MB)は core の `WORKER_YOUNG_GENERATION_MB` と同じ値を CLI が定数で持って当てる(core の公開 API に無く、公開の名前の集合を固定する試験があるため足さない)。食い違いは単体試験で core の値と突き合わせて見る。
- `MaskServiceWorker`(worker の中身)は口の抽象を受け worker_threads に依存しない(core の `tasks.ts` と同じ形。単体試験は主スレッドでつなぐ)。worker の URL は自分のモジュールの拡張子で `worker-entry.ts` / `worker-entry.js` を選ぶ(core の `resolveWorkerEntry` と同じ考え方)。
- 地点ごとに `PanoramaMaskSession` を作る。急ぐ worker は今の地点の 1 つだけ持ち、見えの段の結果を鍵と精密 / 粗いで控える。後回しの worker は最近の 16 地点を持つ。
- worker の異常終了・`error` では起こし直さず、`fatal` を出して 2 で終える(起こし直しの判定を呼び手の 1 か所に置くため。SiteVantage の詳細設計 §73.12.3)。
- 主スレッドの行の読み手は、読めない行(JSON でない・`t` を知らない・`id` が整数でない)を捨てて続ける。

## 5. 主要な処理のプログラムレベル処理フロー

### 5.1. 開くと仕分け(段 1・2)

1. 入力が在るファイルか確かめる(`INPUT_NOT_FOUND`。§4.10 の判定の最初に置く)。export はプロジェクトファイルを読み(§4.7)、bundle を省いていればその隣から探す。
2. 出力先を検査する(§4.10)。ここまでに失敗すればファイルは 1 つも作られていない。
3. `Bundle.open` で構造を読む。export は serial を照合し、違えば `PROJECT_SOURCE_MISMATCH`、ファイル名・大きさだけの違いは警告。
4. 作業領域を作り、出力の一時ファイルを ZipWriter で開く。以降の失敗はすべて §5.5 の後片付けを通る。
5. 仕分け(§4.8)。

### 5.2. 書き出しのループ(段 3・4)

1. 書き始める前に、変換の単位の総数を数えて進捗の `transform` を始める(点群は hierarchy.bin を解析してノードを数える。§3.4)。
2. エントリを元の順に 1 つずつ書く。先読みの窓の中の nvr・PLY は、解凍して読んだバイト列を仕事として先に配っておく。先読みはまだ処理していない点群のまとまりの最初のエントリの手前で止める(§4.9)。
3. `copy`: 圧縮済みのまま読んで写す。
4. `nvr`・`ply`: 仕事の結果を待ち、一致なら元の圧縮済みのバイト列を写し、違えば作り直したバイト列を deflate で書いて不一致を記録する。
5. `cloud`: そのまとまりの最初のエントリなら §5.3 を行い、3 つの結果(metadata.json の文字列・hierarchy.bin・詰め直した octree.bin の一時ファイル)を得る。各エントリはその番に、一致なら写し、違えば deflate で書く。3 つを書き終えたらまとまりの一時ファイルを消す(段 5 で要るなら残す)。
6. `signal` が中断されていれば次のエントリへ進まず `ABORTED`。
7. 全部書いたら ZipWriter を閉じる。`-o` があれば一時ファイルを出力先へ改名する(`force` のときは置き換え)。改名は export ではレポートの一時ファイルを書き終えた後(§5.8)、roundtrip では段 5 の検証を終えてから行う(§5.5)。

### 5.3. 点群のまとまり

1. metadata.json と hierarchy.bin を解凍してメモリに読み、octree.bin を作業領域へ解凍して書く(CRC-32 を検査)。
2. hierarchy を解析し(§2.4 の検査。`POTREE_FORMAT`・`POTREE_NODE` は該当のエントリ名を `params.entry` に埋めて投げ直す。§4.5)、実ノードごとに `octreeNode` の仕事を配る(先読みの窓に従う)。
3. 結果を元の offset の順に受けて詰め直す(§4.5)。roundtrip ではノードの解凍後の中身の比較結果を記録する。
4. roundtrip(`recompress` なし)は、新しい hierarchy.bin・metadata.json・octree.bin を元とバイト単位で比べ、違えばファイルの不一致として最初のバイト位置を記録する。

### 5.4. 検証(段 5。roundtrip のみ)

1. 出力を ZipReader で開き直し、エントリ数・名前のバイト列・順を元と比べる。
2. 各エントリを解凍しながら CRC-32 と大きさを数え、中央ディレクトリの値と、元のエントリの CRC-32・大きさの両方と比べる。違ったエントリは、元と出力を並べて解凍して最初に食い違ったバイト位置を求める。
3. `recompress` のときの点群の octree.bin・hierarchy.bin は、手順 2 で元とは比べない(再圧縮で必ず変わるため)。代わりにデータセットごとに出力の octree.bin を作業領域へ解凍し、出力の hierarchy.bin のノードごとに解凍後の中身と pointCount を元のものと比べる(元の側は段 3 で作業領域に残した解凍済みの octree.bin を使う)。一致なら一致に数える。出力の hierarchy.bin が読めない・ノードの集合や pointCount が違う・ノードが解凍できない・中身が違うときは、octree.bin のエントリに `content` の不一致を 1 件にする。
4. 写したエントリ(計画が `copy`)の不一致のうち、食い違いのバイト位置が求まったもの(`size`・`crc`)を `kinds.copied` の不一致に数える(§3.6)。
5. 不一致が 1 件でもあれば `result` を `mismatch` にする。

### 5.5. 中断と後片付け

- 書き出しの関数は、作業領域を作った後の本体を 1 つの try/finally で包み、finally で worker を止め、ZipWriter を破棄し(一時ファイルを消す)、作業領域を消す。成功時も作業領域は消す。
- 作業領域の名前と 2 度目の SIGINT: 作業領域は `mkdtemp` で `bundle-editor-<pid>-<乱数>` に作る。後片付けの途中で 2 度目の SIGINT を受けると CLI は finally の完了を待たないので、CLI が名前で自分の pid の `.partial` と作業領域を選んで同期で消す(§2.7・§3.5)。この経路では worker の停止と ZipWriter の破棄を待たない(プロセスの終了で止まる)。
- `--progress-json` の標準入力の終わりは 1 度目の SIGINT と同じ経路に入る(§3.5.1)。読み手(画面の側)が 10 秒で kill したときは、2 度目の SIGINT の同期の後片付けと同じ規則で読み手が消す(SiteVantage の詳細設計 §73.7〜§73.11)。
- `signal` の中断は worker の結果待ちと各エントリの区切りで見る。中断されたら `ABORTED` を投げ、上の finally を通る。
- export でレポートの改名に失敗したときは、改名した bundle を消して失敗にする(レポートの無い出力を残さない。`force` で置き換えた元のファイルは戻らない)。それ以外に、改名の後に失敗することは無い。roundtrip の段 5 は一時ファイルに対して行い、終えてから改名する(段 5 の途中の中断・読み取りの失敗では一時ファイルを消し、出力先には何も残さない。機能設計 §4.3)。検証の不一致は例外ではなく結果なので、不一致でも改名して出力を残す。`-o` が無いときは改名せずに消す。

### 5.6. init

1. 入力の bundle の在りかを確かめ、書き先を決める(既定は bundle と同じフォルダの `<bundle 名>.mask.json`。`<bundle 名>` は拡張子 `.bundle` を大文字小文字を問わず除いた名前で、他の拡張子は除かない)。
2. 書き先を §4.10 で検査する(bundle と同じファイルなら止める)。
3. `Bundle.open` で serial を読み(構造の欠落はエラー)、ファイル名・大きさと合わせて `createEmpty` し、保存する。

### 5.7. 単体試験の合成データ

`packages/core/test/synth/` に、試験の中で小さなデータを作る関数を置く。生成はディスクに残さず、ファイルが要る試験は試験ごとの一時フォルダに書いて後で消す。

| 関数 | 作るもの | 変種 |
|---|---|---|
| `makeNvr` | 正距円筒(160)・キューブ(240)の nvr。画像タイルは番号を埋めた数バイトの任意のバイト列(復号しないため)、深度は fast-png で作る 2 × 2 の 8 ビット RGB png(既知の mm 値) | 版バイト・エントリ数の過不足・先頭や末尾の印の破損・サイズ表の破損・SHA-256 の破損 |
| `makePotree` | metadata.json の文字列(hash に 2^63 を超える整数を含む)・hierarchy.bin・octree.bin。ノードの木を指定でき、プロキシを 1 つ含められる。属性は位置・色・`normal_oct16`・`intensity` を選べる | ノードの範囲外・解凍できないノード・大きさの合わないノード・BROTLI 以外・点 0 のノード・語の上位ビットに値がある点 |
| `makePly` | 頂点(x, y, z・rgb・法線・曲率)と `camera` 要素を持つ PLY。件数の桁数を指定できる | ascii 形式・リストの性質・長さの不一致 |
| `makeZip` | エントリの列から zip を作る。データディスクリプタ・UTF-8 フラグ・格納(方式 0)・同名のエントリ・拡張フィールドを指定できる | 中央ディレクトリの破損・CRC の不一致 |
| `makeBundle` | 上の部品を組んだ bundle(M6 型と VLX 型のフォルダ名、`site_transform` の指定、PLY の有無、地図 nvr、`metadata-backup/` の同名ファイル) | §2.2 の欠落・食い違いの各種 |
| `makeMaskNvr` | 小さな正距円筒・キューブの nvr で、画像タイルを sharp で本物の jpeg・webp に符号化したもの。タイルの中身は単色・格子・番号の色(面と段と行と列から決まる色)から選ぶ。大きさは最小にする(正距円筒は段 0 のタイル 8 px 角で最上段の W = 512、キューブは段 0 のタイル 8 × 4 で最上段の面 128) | jpeg のプログレッシブ・色の間引き 4:4:4、深度のインデックスカラー、段の大きさの食い違い・壊れた画像タイル |
| `sceneDepth` | `cam_head` の局所座標に置いた平面と箱から、深度タイルの画素ごとに視線の向きの距離(mm)を光線で求めて png にする。深度の大きさと最上段の比は指定できる(正距円筒 8、キューブ 4 など) | 深度 0 の領域、深度タイルの大きさの食い違い |
| `makeMaskPotree` | 点をデータセット座標で指定して、`boundingBox` と根・子 2 段の木に配った八分木。子の番号のビットと箱の対応(§2.4)に従って振り分ける | `rgb` の `max` が 255 以下(8 ビット)・無い、`boundingBox` が無い、点が 1 つのノード |
| `makeMaskBundle` | 上の部品で、`site_transform` が回転を持つ 2 データセット、四元数が回転を持つパノラマ、PLY を組んだ bundle | nvr の無いパノラマ、PLY の無いデータセット |
| `makeMaskProject` | プロジェクトファイルの値(ボリューム・2D マスク・設定)を組む | 自己交差・極を囲む多角形、構造に無い対象 |
| `makeSiteBundle`・`makeSiteModel`・`makeMapYaml`・`makeMapPng`・`makeInfoXml`・`makeSiteMapNvr`・`siteTile`(`synth/site.ts`) | 階・地図・サイト地図の読み手(§1.37・§2.9)の試験の合成データ。`makeSiteModel` は建物と階の木から `site_model.json`、`makeMapYaml` は `maps/map.2cm.yaml`、`makeInfoXml` は `info.xml`、`makeSiteMapNvr` は `siteTile` のタイルを並べた maps-<floor_id>.nvr、`makeSiteBundle` はそれらを組んだ bundle(建物・データセット・地図の素材の有無を指定) | 要素の欠け・数でない値・四分木の桁の過不足・nvr のエントリ数の食い違い(`NvrCorruption`) |
| `makeBundleM`・`makeBundleV` | 単体試験仕様(test-unit/pipeline.yml の冒頭)の合成 bundle M・V | M の既定は同名のエントリを持たず、`makeBundleM({ duplicateEntry: true })` で `extra/dup.txt` を 2 件足す |

- 合成データの morton は、本体の `morton.ts` を使わず、BigInt で 1 ビットずつ組む素朴な実装で作る(本体の符号化と復号が同じ誤りを共有しても往復の試験が通ってしまうのを避けるため)。加えて、手で計算した数点のバイト列を固定値として持つ。
- マスクの適用の方向の試験の期待値は、本体の `projection.ts` を通さず手で決めた値(正距円筒の x = W/4 は経度 +90° で +y、キューブの前の面の中央は +x など)で持つ。合成の深度も本体の柱の判定を使わずに光線と平面・箱の交差で作る(本体と同じ誤りを共有して往復の試験が通るのを避けるため)。
- `makeZip` は本体の ZipWriter を使わずに書く(データディスクリプタ付きの入力は本体の書き手が作れないため、また読み手の試験を書き手に依存させないため)。ZIP64 の書きは、ZipWriter の `zip64: 'always'` で書いた小さな zip を ZipReader(yauzl)で読み戻して確かめる。
