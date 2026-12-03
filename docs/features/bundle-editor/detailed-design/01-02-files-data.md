<!-- detailed-design.md の分割パーツ(1. ファイル構成設計 / 2. データ詳細設計)。目次: ../detailed-design.md -->

## 1. ファイル構成設計

### 1.1. ワークスペースの構成

リポジトリの直下を npm workspaces のルートにする(rvc では最上位の `bundle-editor/` だった。統合の手順 2 で `packages/` を直下へ上げ、アプリを `packages/bundle-editor-app` に改めた。統合の手順 5 でアプリを消し、workspace は core と cli の 2 つになった。SiteVantage の `packages/app` はこの workspace に入れない)。ng-apps・srv のビルドと配備には含まれない(機能設計 §1.2)。

```
bundle-editor/
  package.json            ワークスペースのルート(private。scripts: build・test・test:coverage・typecheck)
  package-lock.json       コミットする(版の固定)
  tsconfig.base.json      共通のコンパイラ設定(§1.3)
  tsconfig.test.json      試験コードの型検査(§1.3)
  vitest.config.ts        全パッケージの試験を 1 つの設定で走らせる
  README.md               導入・ビルド・コマンドの使い方
  .gitignore              node_modules・dist・coverage
  packages/
    core/                 ライブラリ @bundle-editor/core
      src/
        index.ts          公開 API の入口(§3.1 に挙げるものだけを export する)
        errors.ts         BundleEditorError・エラーと警告のコード
        zip/              reader.ts・writer.ts・records.ts
        bundle/           bundle.ts・transform.ts
        nvr/              nvr-archive.ts・layout.ts・depth.ts
        potree/           hierarchy.ts・morton.ts・node-codec.ts・metadata-text.ts・potree-cloud.ts
        ply/              ply-cloud.ts
        project/          schema.ts・mask-project.ts
        mask/             plan.ts・geometry.ts・projection.ts・pano-mask.ts・tile-blur.ts・cloud-mask.ts・report.ts・types.ts(マスクの適用。types.ts は計画・worker・レポートの境目の型。§4.12〜§4.18)
        pipeline/         plan.ts・pipeline.ts・cloud-group.ts・compare.ts・verify.ts・output-guard.ts・progress.ts
        workers/          pool.ts・tasks.ts・worker-entry.ts
      test/
        synth/            合成データの生成(§5.7)
        *.test.ts         単体試験(src のモジュールと 1 対 1 を基本にする)
    cli/                  CLI @bundle-editor/cli(bin: bundle-editor → dist/main.js)
      src/
        main.ts           commander の組み立て・終了コードの決定・SIGINT
        commands/         inspect.ts・roundtrip.ts・export.ts・init.ts
        i18n/             ja.json(辞書。§3.7)・t.ts
        output/           table.ts・progress.ts・json.ts
      test/*.test.ts
```

- core は CLI を知らない。表示文言を持たず、エラーと警告はコードと引数で返す(文言は CLI の辞書が持つ)。画面の側(SiteVantage)も同じコードを自前の辞書で引く。
- CLI は core の公開 API だけを使う(`src/` の下を直接 import しない)。
- `mask/` は公開 API に出さない(外から見えるのは `exportBundle` の options・結果とレポートの型だけ)。`Bundle` を受けるのは `mask/plan.ts` だけで、ほかの `mask/` のモジュールは計画が作った値(正規化したボリューム・姿勢・設定)だけを受ける純粋な計算にする(worker へ構造化複製で渡せる形にするため)。sharp に依存するのは `tile-blur.ts` だけ。

### 1.2. 依存パッケージと版

版は公開から 2 週間以上たった確定版を完全一致で固定する(`^` を付けない)。

| パッケージ | 版 | 置き場 | 用途 |
|---|---|---|---|
| yauzl | 3.4.0 | core | zip の読み |
| zod | 4.6.7 | core | プロジェクトファイルの検査 |
| fast-png | 8.0.0 | core | 深度 png の復号(純 JS・型同梱。インデックスカラーの展開 `convertIndexedToRgb` を含む)と、試験での合成 png の生成 |
| sharp | 0.35.5 | core | 画像タイル(jpeg・webp)の復号・ガウスぼかし・再符号化(型同梱) |
| commander | 15.0.0 | cli | 引数とサブコマンド |
| typescript | 6.0.3 | ルート(dev) | ng-apps と同じ 6.0 系 |
| vitest・@vitest/coverage-v8 | 5.0.4 | ルート(dev) | 試験とカバレッジ |
| vite | 8.3.4 | ルート(dev) | vitest の peer 依存 |
| @types/node | 22.20.5 | ルート(dev) | 実行環境 Node 22 に合わせる |
| @types/yauzl | 3.4.0 | ルート(dev) | yauzl の型 |

- sharp は libvips を同梱したビルド済みのパッケージ(`@img/sharp-<os>-<arch>`)を optional 依存で引く。Windows x64・macOS arm64 / x64・Linux x64 / arm64 の 0.35.5 が配られており、ビルドの道具なしで入る。`package-lock.json` には全プラットフォームの optional 依存を残す(devcontainer で作った lock を Windows で `npm ci` するため)。
- sharp を読み込むのは export でパノラマを開くときだけ(§4.16)。inspect・roundtrip・init はネイティブのモジュールを読まない。
- zip の書き・CRC-32(`zlib.crc32`)・Brotli・deflate・SHA-256・worker_threads は Node の標準を使う。
- `engines.node` は `>=22.18.0`(§1.3 の型の除去を既定で使える版。commander 15 の要求 `>=22.12.0` も満たす)。

### 1.3. TypeScript とテストの設定

- ESM(`"type": "module"`)・`module: nodenext`。相対 import は `.ts` の拡張子付きで書き、`rewriteRelativeImportExtensions` でビルド時に `.js` へ書き換える。`erasableSyntaxOnly`・`verbatimModuleSyntax` を有効にし、enum・名前空間・引数プロパティを使わない(定数の集合は `as const` のオブジェクトと文字列リテラルの合併型で書く)。
- なぜ: worker スレッドは vitest の変換を通らない素の Node で起動する。Node の型の除去で `.ts` をそのまま読めれば、試験でも開発時の実行でもビルドを挟まずに worker を起動でき、ビルド後は同じ相対参照が `.js` を指す。`pool.ts` は自分の `import.meta.url` の拡張子に合わせて `worker-entry.ts` か `worker-entry.js` を選ぶ。
- ビルドは `tsc -b`(core → cli のプロジェクト参照)で各パッケージの `dist/` に出す。core の `package.json` の `exports` は `dist/index.js`(型は `dist/index.d.ts`)を指す。
- 試験コードも型検査の対象にする。ルートの `tsconfig.test.json` が core と CLI の `src` と `test` を出力なし(`noEmit`)で検査し(`@bundle-editor/core` は vitest と同じく `src/index.ts` を指す)、`typecheck` は `tsc -b packages/cli && tsc -p tsconfig.test.json` を流す。なぜ: vitest は型を除くだけで検査しないため、試験コードの型の誤り(公開 API の変更への追随漏れなど)が試験の緑に隠れる。
- vitest はルートの設定 1 つで `packages/*/test/**/*.test.ts` を走らせ、`@bundle-editor/core` を `packages/core/src/index.ts` へ alias する(試験の前にビルドを要らなくする。clone 直後に `npm ci && npm test` で通ること。ST-9)。
- 試験は 2 つの project に分ける。worker スレッドのプール・マスクのサービスの子のプロセス・パノラマの全画素の判定を走らせる重い試験(`vitest.config.ts` の `HEAVY`。UT-W203・UT-W79・UT-310・UT-W91 のファイル)は `heavy` に置き、ほかの `unit` を流し終えた後で 1 ファイルずつ流す(`sequence.groupOrder`・`fileParallelism: false`)。なぜ: ほかと並べて流すと CPU を取り合って、試験ごとの制限の時間を越える。落ちる試験は流すたびに入れ替わり、制限を延ばしても別の試験で同じことが起きる(2026-11-28 に 12 コアで確かめた)。
- カバレッジの計測(`npm run test:coverage`)のときだけ、制限の時間を 3 倍にする。`vitest.config.ts` が引数の `--coverage` を見て、既定の制限(`testTimeout`・`hookTimeout`)を延ばし、同じ倍率を環境変数 `BE_TIMEOUT_SCALE` で試験へ渡す。試験の中で数を書く制限(`vi.setConfig` と試験の第 3 引数)は `packages/core/test/timeout.ts` の `timeout()` を通す。なぜ: 計測で試験が遅くなり、ほかを流さず単独でも制限を越える試験がある(UT-663 は 30 秒の制限に 30.4 秒。2026-11-28)。カバレッジ無しの制限は変えないので、ふだんの試験で遅くなったことには気づける。

### 1.4. 既存コードとの結合点

- コードの結合は無い。mmview2 の `PotreeHierarchyReader`・`morton-decoder.ts` は読み方の規則の写し元で、import しない(機能設計 §1.2)。three.js の `Box3` 等を使わず、ノードの境界箱は 01 では計算しない。
- 単体試験仕様の `spec_file` はリポジトリ直下からの形で `packages/...` と書く。

## 2. データ詳細設計(DB / ファイル)

### 2.1. zip のエントリの識別と写すメタデータ

- エントリの識別は中央ディレクトリ上の番号(0 始まり)。名前は判定と表示に使い、書くときは元の名前のバイト列をそのまま使う。名前の復号は汎用フラグのビット 11 が立っていれば UTF-8、無ければ latin1 とする(判定に使うのは ASCII の範囲だけ)。
- 同じ名前のエントリが複数あるときは、書き出しではそれぞれを写し、構造の読みでは最初のものを使う。警告 `DUPLICATE_ENTRY_NAME` は、構造の読みに使う名前かどうかによらず、重複したどの名前にも 1 件ずつ出す(使わないエントリの重複も、書き出しで両方が写ることを利用者が知る必要があるため)。
- 写すメタデータ: 名前・コメント(バイト列)・作成版・必要版・汎用フラグ(ビット 3 を落とす)・圧縮方式・時刻と日付(DOS 形式の生の値)・CRC-32・圧縮後と圧縮前のサイズ・内部属性・外部属性・拡張フィールド(ID 0x0001 の ZIP64 を除いて元の並びで)。zip 全体のコメントも写す。
- 写したエントリのローカルヘッダの拡張フィールドは、中央ディレクトリのものと同じにする(元のローカルヘッダの拡張フィールドは読まない)。
- ZIP64 の判定(`records.ts`): サイズ・位置の値が 0xFFFFFFFF 以上、エントリ数が 0xFFFF 以上(印の値そのものを含む)のとき、その値を ZIP64 で持つ。中央ディレクトリの位置・大きさ・件数のどれかが ZIP64 になれば、ZIP64 の終端レコードとロケータを書く。ZIP64 を使ったエントリの必要版は 45 以上にする。
- 変えたエントリはローカルヘッダを先に書き、圧縮後に CRC とサイズを埋め直すので、ヘッダの長さを先に決める必要がある。圧縮前の大きさに deflate の最悪の膨張を足して 0xFFFFFFFF 以上になりうるときは、ローカルヘッダに ZIP64 の拡張フィールドを予め置く(値が小さく収まっても置いたままにする。形式上許される)。

### 2.2. bundle の構造の読み方

| 対象 | エントリ名 | 読む値 |
|---|---|---|
| サイト | 最上位で `bundle_<serial>.json` の形に合うもの(ちょうど 1 つ) | `name`・`serial`・`datasets`(フォルダ名の配列) |
| データセット | `<フォルダ>/dataset.json` | `dataset.dataset_id`・`dataset.name`(表示名)・`device.serial`(機種として表示)・`artifacts.panorama_format` |
| 位置合わせ | `<フォルダ>/alignment.json` | `site_transform`(`r11`〜`r33`・`tx`〜`tz` の 12 個の数) |
| パノラマの一覧 | `<フォルダ>/pano/info.list` | 1 行 1 つの `<n>-info.json`(空行は無視) |
| パノラマの姿勢 | `<フォルダ>/info/<n>-info.json` | `cam_head.position`(x, y, z)・`cam_head.quaternion` |
| 表示の可否 | `<フォルダ>/panorama_visibility.json` | 配列の各要素の `id`(= パノラマの番号)と `hidden` |
| 点群 | `<フォルダ>/cloud/metadata.json`・`hierarchy.bin`・`octree.bin` | §2.4 |
| 間引き点群 | `<フォルダ>/pointcloud-pcs.ply` | §2.5 |

- 四元数は bundle のファイルと同じ `[w, x, y, z]` の並びで扱い、API も同じ並びで返す(three.js の `x, y, z, w` へは UI 側で直す)。位置は `[x, y, z]`。
- パノラマの番号 `<n>` は info.list の行の先頭の数字の並び(`00000`)。数値の番号と、元の桁の文字列(ファイル名に使う)の両方を持つ。同じ番号の行の 2 度目以降は捨てる(同じパノラマを 2 度数えないため)。
- 欠けた項目の値: `bundle_<serial>.json` の `name`、`dataset.dataset_id`・`dataset.name` は空文字、`device.serial`・`artifacts.panorama_format` は null。`serial` が無ければファイル名 `bundle_<serial>.json` の `<serial>` を使う(数で書かれていれば文字列にする)。
- パノラマの nvr は `<フォルダ>/pano/<n>.nvr`。仕分けで nvr として扱うのは、一覧のデータセットのフォルダ直下の `pano/<数字>.nvr` の形のエントリだけ。bundle 直下の `maps/` の地図 nvr やそれ以外の nvr はそのまま写す。
- 食い違いは警告にする: info.list にあるのに nvr が無い(`PANO_NVR_MISSING`)、info.list にあるのに info の JSON が無い(`PANO_INFO_MISSING`。そのパノラマは一覧から外す)、`pano/` に nvr があるのに info.list に無い(`NVR_NOT_LISTED`)、`panorama_visibility.json` が無い・その番号が無い(`VISIBILITY_MISSING`。hidden は null)。
- `VISIBILITY_MISSING` は、ファイルが無ければデータセットに 1 件(`panorama` は空文字)、番号が無ければそのパノラマに 1 件出す。ファイルが無い警告はパノラマ 0 件のデータセットでも出す(パノラマの有無によらず、ファイルの欠けそのものを知らせる)。
- 次はエラー `STRUCTURE_MISSING`(機能設計 §4.4): `bundle_<serial>.json` が無い・複数ある、一覧のフォルダの下にエントリが 1 つも無い、`dataset.json`・`alignment.json` が無い、`site_transform` が null か 12 個の数が揃わない、`cloud/` の 3 エントリの一部だけがある。構造の JSON が崩れているときも同じ: JSON として読めない、`datasets` が文字列の配列でない、`cam_head` の `position`(3 個)・`quaternion`(4 個)の数が揃わない、`panorama_visibility.json` が配列でない。info.list が無いデータセットはパノラマ 0 件として扱う。
- `STRUCTURE_MISSING` の `params.missing` は欠けた・崩れたエントリ名(フォルダの下が空ならフォルダ名、`bundle_<serial>.json` が無いなら `bundle_<serial>.json` の文字列そのもの、複数なら候補のエントリ名を中央ディレクトリの順に `, ` でつないだもの、`site_transform` が null か 12 個の数が揃わないなら `<フォルダ>/alignment.json#site_transform`)。

### 2.3. nvr のバイト配置とエントリの割り当て

- 配置: `NVR\x01`(4 バイト)・本体(エントリのバイト列の連結)・サイズ表(エントリ数 × 4 バイト big-endian)・フッタ 42 バイト(本体の SHA-256 32 バイト・エントリ数 4 バイト big-endian・版 3 バイト・`RVN`)。
- 読むときの検査の順: 長さが 46 バイト以上 → 先頭の印 → 末尾の `RVN` → サイズ表がファイルに収まり、4 + サイズの合計 + 表 + 42 がファイル長と一致 → 型とエントリ数の一致 → SHA-256。前の 3 つと長さの不一致は `NVR_FORMAT`、型は `NVR_TYPE`、SHA-256 は `NVR_HASH`。
- 割り当て(`layout.ts`。番号 k はエントリの並びの 0 始まり):

| 型 | 画像 | 深度 |
|---|---|---|
| 正距円筒(`equirect`。160 件) | k < 128。段 = k ÷ 32 の商、m = k mod 32、行 = m ÷ 8 の商、列 = m mod 8 | k ≥ 128。m = k − 128 で行・列は画像と同じ |
| キューブ(`cubemap`。240 件) | k < 192。段 = k ÷ 48 の商、m = k mod 48、面 = m ÷ 8 の商(0 前・1 後・2 左・3 右・4 上・5 下)、i = m mod 8、列 = i mod 2、行 = i ÷ 2 の商 | k ≥ 192。m = k − 192 で面・行・列は画像と同じ |

- 段は 0 が最も小さい。深度は段を持たない(null)。
- 深度の値: png を復号し、8 ビット RGB はそのまま、インデックスカラー(ビット深度 1・2・4・8)はパレットで RGB に展開する(パレットに α があれば捨てる)。png として壊れている・それ以外の色の形式なら `DEPTH_FORMAT`。画素の値は R + G × 256 + B × 65,536(mm)、0 は距離なし。
- インデックスカラーを受けるのは、実物の深度タイルに混じるため(値の種類が 256 以下のタイルは NavVis がパレットで書く。M6 のサンプルで 3,104 枚中 151 枚、VLX で 2,448 枚中 99 枚)。

### 2.4. Potree 2.0 のバイト配置

- `metadata.json` は `JSON.parse` で読み、`encoding`・`attributes`(名前と `size` と並び)・`scale`・`offset`・`hierarchy.firstChunkSize`・`points` だけを使う。`hash` は 64 ビットの整数で double に収まらないため、読んだ値を使わず、書き戻しは元の文字列に対する `points` の数字だけの置換で行う(`metadata-text.ts`。最上位のオブジェクトの `points` キーの値の範囲を字句で特定する。入れ子の同名キーには当てない)。
- `encoding` が `BROTLI` でない、`position` の属性が無い、`hierarchy.firstChunkSize` が 22 の倍数でない・hierarchy.bin を超えるときは `POTREE_FORMAT`。
- `POTREE_FORMAT` の `params.entry` は、エントリ名を知らない `PotreeCloud.open` では空で、受けた側が埋める(§4.5)。
- マスクの適用はさらに `boundingBox`(`min`・`max`)と、`rgb` 属性の `max`(3 個の数)を読む。`boundingBox` はマスクの計画で点群の箱を作るときだけ必須で、無い・数が揃わなければそのときに `POTREE_FORMAT`(`reason` は `boundingBox`。01 の読み方の検査には足さない)。`rgb` の `max` が無ければ 16 ビットの色とみなす(§4.17)。
- ノードの箱: 根は `boundingBox`。子は親の箱を各軸で半分にし、子の番号のビット 2 が x、ビット 1 が y、ビット 0 が z の上半分を表す(mmview2 の `deriveChildBoundingBox` と同じ)。
- `hierarchy.bin` の 1 記録 22 バイト(little-endian): 0 type(下位 4 ビットが種類。0 通常・1 葉・2 プロキシ。上位 4 ビットはそのまま保つ)・1 childMask・2 pointCount(u32)・6 offset(u64)・14 size(u64)。
- チャンクは先頭(0 から `firstChunkSize`)から始まり、記録はチャンクの根から幅優先に並ぶ。子の名前は親の名前 + childMask のビット番号(`r` → `r0`〜`r7`)。プロキシの offset・size は hierarchy.bin の中の別チャンクを指し、そのチャンクの先頭の記録が同じ名前の実ノードになる。次のときは `POTREE_FORMAT`: チャンクの範囲が hierarchy.bin を超える、同じチャンクを 2 度指す、チャンクの根(先頭の記録)がプロキシ、childMask が示す子の記録がチャンクの中に収まらない、type の種類(下位 4 ビット)が 0〜2 以外、プロキシの size が 0。
- 実ノードの offset・size は octree.bin の中の圧縮済みのバイト列の範囲。範囲が octree.bin を超えるノードは `POTREE_NODE`。この検査は worker がノードの範囲を読むときに、読めた長さが size に足りないことで行う(主スレッドは octree.bin の中身を読まないため。§4.9)。
- ノードの解凍後の中身は属性ごとの連続配置で、並びは `attributes` の順。1 点の大きさは `position` 16 バイト・`rgb` 8 バイト・その他は `size` バイト。解凍後の長さが pointCount × 1 点の大きさの合計に一致しなければ `POTREE_NODE`。
- 位置の 16 バイト: 先頭 8 バイトが上位語(x・y・z の上位 16 ビットの morton)、後ろ 8 バイトが下位語(下位 16 ビットの morton)で、どちらも u64 little-endian。morton は x のビット i を 3i、y を 3i + 1、z を 3i + 2 に置く 48 ビットで、語の上位 16 ビットは 0。復号した整数座標は u32 で、データセット座標は整数 × `scale` + `offset`。
- 色の 8 バイト: r・g・b(各 16 ビット)を同じ規則で並べた 48 ビットの morton の u64 little-endian。
- 語の上位 16 ビットに 0 でないビットがある入力は、復号で捨てられ、再符号化で元に戻らない。エラーにはせず、roundtrip の不一致として現れる。

### 2.5. PLY

- ヘッダは `ply` から `end_header` の行末(`\n`)までの ASCII。形式の行が `format binary_little_endian 1.0` でなければ `PLY_FORMAT`。
- 要素と性質を順に読み、各要素の 1 記録の大きさを性質の型(char・uchar・short・ushort・int・uint・float・double と、int8〜float64 の別名)から求める。リストの性質を持つ要素があれば `PLY_FORMAT`(大きさが決まらないため。NavVis の PLY は持たない)。
- 頂点の要素は `vertex`。位置は float の `x`・`y`・`z`、色は uchar の `red`・`green`・`blue` を必須とし、それ以外の性質(法線・曲率など)は記録のバイト列のまま持つ。
- ファイル長はヘッダ + Σ(要素の件数 × 記録の大きさ) と一致しなければ `PLY_FORMAT`。
- `PLY_FORMAT` の `params.reason` は 5 種: `format`(形式の行)・`list`(リストの性質)・`property`(性質の型が未知・`vertex` の要素が無い・必須の性質の欠落や型違い)・`length`(ファイル長の不一致)・`header`(`ply` で始まらない・`end_header` が無い・要素の重複・要素より前の性質など、ヘッダの行として読めない)。
- 書き戻し: ヘッダは `element vertex <件数>` の数字だけを置き換える。元の数字の桁数(NavVis はゼロ詰め 10 桁)に満たなければ左をゼロで詰め、超えるときだけ桁を増やす。頂点より前の要素と後ろの要素(`camera`)のバイト列は元のまま写す。

### 2.6. プロジェクトファイルのスキーマ

UTF-8・BOM なし・2 字下げ・改行 LF・末尾に改行 1 つで書く。読むときは先頭の BOM を許す。どの階層のオブジェクトも zod の loose なオブジェクトにして、知らない項目を保持して書き戻す。

| 項目 | 型 | 制約・意味 |
|---|---|---|
| `version` | 整数 | 3。1・2 は前の版として検査して読み替える(下の項)。無い・整数でない・1 未満は `PROJECT_VERSION`(`kind` が `missing`)、4 以上は `PROJECT_VERSION`(`kind` が `newer`)。他の検査より先に見る |
| `source.fileName` | 文字列 | 元 bundle のファイル名(フォルダを含まない) |
| `source.size` | 整数 ≥ 0 | 元 bundle のバイト数 |
| `source.serial` | 文字列 | `bundle_<serial>.json` の `serial` |
| `volumes[]` | 配列 | 3D ボリューム。`id` は配列の中で重複しない |
| `volumes[].id` | 文字列(空でない) | 識別子(UI が UUID を付ける) |
| `volumes[].name` | 文字列 | 表示名 |
| `volumes[].shape` | `type` で分ける | `polygon`: `points`(サイト座標の `[x, y]` の配列、3 点以上。閉じる点は繰り返さない)/ `rect`: `center`(`[x, y]`)・`width`(> 0)・`depth`(> 0)・`rotationDeg`(+z 軸まわりの反時計回り、度) |
| `volumes[].zBottom`・`zTop` | 数 | サイト座標の z。`zBottom` < `zTop` |
| `volumes[].pointCloud` | オブジェクト | 点群への処理。`method`(`cut` / `blur` / `mosaic` / `fill`。省けない)・`strengthCm`(整数 1〜30。省けば 5)・`fillColor`(`#` と 16 進 6 桁か `average`。省けば `#808080`) |
| `volumes[].panorama` | オブジェクト | パノラマへの処理。`method`(`gaussian` / `mosaic` / `fill` / `none`。省けない)・`strengthDeg`(数 > 0 かつ ≤ 5。省けば方式ごとの既定で、`fill`・`none` は `gaussian` の既定)・`fillColor`(省けば `#808080`) |
| `masks2d[]` | 配列 | 2D マスク。`id` は配列の中で重複しない |
| `masks2d[].id` | 文字列(空でない) | 識別子 |
| `masks2d[].name` | 文字列(省略可) | 名前(アプリの要件 REQ-46 は手順 5 で消した)。省いたマスクは表示で並びの番号を使う |
| `masks2d[].target` | オブジェクト | `dataset`(データセットのフォルダ名)・`index`(パノラマの番号。整数 ≥ 0) |
| `masks2d[].shape` | `type` で分ける | `rect`: `latMin` < `latMax`(−90〜90 度)・`lonMin`・`lonMax`(−180〜180 度。`lonMin` > `lonMax` は ±180 をまたぐ範囲)/ `polygon`: `points`(`[lat, lon]` の配列、3 点以上) |
| `masks2d[].panorama` | オブジェクト | パノラマへの処理。`method`(`gaussian` / `mosaic` / `fill`。省けない。`none` は違反)・`strengthDeg`(数 > 0 かつ ≤ 5。省けば方式ごとの既定で、`fill` は `gaussian` の既定)・`fillColor`(省けば `#808080`) |
| `export` | オブジェクト | 書き出し設定(機能設計 §3.8)。下の項目はどれも省ける。省いた項目は検査では埋めず、書き戻しても現れない(既定値で埋めるのはマスクの計画。§4.12) |
| `export.panorama.method` | `gaussian` / `mosaic` / `fill` | 前の版の読み替えの元(`export.panorama`・`export.pointCloud` はどれも書き出しと新しく置くものの既定に使わない) |
| `export.panorama.strengthDeg` | 数 > 0 かつ ≤ 5 | 強さ(視角の度)。`fill` のときも値があれば検査する |
| `export.panorama.fillColor` | `#` と 16 進 6 桁(大文字・小文字を問わない)か `average` | べた塗りの色。`#rgb`・色の名前・`#` の無い値は違反 |
| `export.pointCloud.strengthCm` | 整数 1〜30 | 点群のぼかしの強さ(ボクセルの一辺の cm) |
| `export.pointCloud.fillColor` | `export.panorama.fillColor` と同じ形 | 点群のべた塗りの色 |
| `export.occlusion.marginPx` | 整数 ≥ 0 | 隠れの余裕(深度の画素の数) |
| `export.occlusion.toleranceM` | 数 ≥ 0 | 隠れの距離の許容(m) |

- 検査の違反は `PROJECT_INVALID` にまとめ、zod の issue ごとに項目の位置(`volumes.0.shape.width` の形)と種類を引数 `issues` に入れる。項目をまたぐ制約の違反は、直す側の項目を位置にする: `id` の重複は 2 つ目の `volumes.<i>.id`(`masks2d` も同じ)、`zBottom` < `zTop` の違反は `zTop`、`latMin` < `latMax` の違反は `latMax`。
- 検査は `validateProject(value, path?)` に置き、`MaskProject.load` は読んだ値をこれに渡す(`path` はエラーの引数に入れるだけ)。後続の UI がファイルを経ずに値を検査するときも同じ関数を使う。
- `export` の下の `panorama`・`pointCloud`・`occlusion` も loose なオブジェクトにする。違反の位置は `export.panorama.strengthDeg` の形。
- 既定値を zod の `default` で入れない。入れると保存のたびに既定値がファイルへ書き込まれ、後で既定を見直しても古いファイルが古い値に固定されるため。
- 多角形の自己交差・極を囲む 2D マスク・2D マスクの対象の在りかは検査しない(bundle が要る判定なので、マスクの計画で扱う。§4.12)。
- 版 1 の形: `volumes[].pointCloud` は `cut` / `blur` / `mosaic` / `fill` / `blurColor`(前の形)の文字列、`volumes[].panorama` は `blur` / `none` の文字列、`export.pointCloud` は `strengthCm` と `color`(`average` / `gray`)を持ち `fillColor` を持たない。版 1 のスキーマ(`projectSchemaV1`)で検査し、違反の位置は版 1 の項目の位置にする。
- 版 2 の形: `volumes[]`・`export` は版 3 と同じで、`masks2d[]` が `panorama` を持たない。版 2 のスキーマ(`projectSchemaV2`)で検査する。
- 前の版の読み替え(機能設計 §3.8.1)は `project/migrate.ts` の純関数 `migrateProject` に置き、版 1 → 2 → 3 の順に当てる。前の版の検査の後に毎回当てる。`validateProject` は読み替えた後の値を返し、`MaskProject`(`load`・`fromValue`)は加えて読み替えの結果 `migration`(`volumes`: 読み替えたボリュームの数で版 2 は 0、`masks2d`: 処理を写した 2D マスクの数。今の版なら null)を持つ。CLI の `export` とアプリが同じ関数を通るので規則は 1 か所にある。
  - 写す元は版 1 の書き出し設定を既定値で埋めた値(`resolveExportSettings`)。`strengthDeg` は版 1 の値、無ければ方式ごとの既定(`fill` は `gaussian` の既定。`defaultStrengthDeg`)。
  - 不変条件: `validateProject`・`MaskProject` が外へ返す値は版 3 の形で、`blurColor`・文字列の処理・`export.pointCloud.color`・処理を持たない 2D マスクは現れない。コードの型は `MaskProjectData`(版 3)と `ReadProjectDataV2`・`ReadProjectDataV1`(前の版)に分け、zod の出力が手書きの型へ代入できることを型で確かめる。
  - 読み替えは検査を通った入力を `structuredClone` した写しにかける(zod の loose なオブジェクトは既知の項目をスキーマの順に並べ直して返すので、検査の出力からはキーの順を保てないため)。今の版も同じく写しを返す。
  - 書き換えは値の置き換えと項目の削除・末尾への追加だけで、ほかの項目のキーの順と知らない項目を保つ(`version`・`volumes[].pointCloud`・`volumes[].panorama` はその位置で値を替える。`export.pointCloud` は `color` を消し、`fillColor` は `export.panorama.fillColor` があり `export.pointCloud.fillColor` が無いときだけ末尾に足す。`export.pointCloud` が無ければ `export` の末尾に作り、空になれば枠ごと消す)。版 2 → 3 は `masks2d[].panorama` だけを足す(知らない項目の `panorama` はその位置で置き換え、無ければ末尾に足す。写す値は `export.panorama` を既定値で埋めた `method`・`fillColor` と、`strengthDeg` の値か無ければ `defaultStrengthDeg`。`export` は変えない)。読み替えた値はアプリが保存すると版 3 で書く。
- 2D マスクの緯度・経度は `cam_head` の局所座標の方向(機能設計 §3.9。経度 0 が +x、経度 +90° が +y、緯度 +90° が +z)。

### 2.7. 一時ファイルと一時作業領域のライフサイクル

| もの | 置き場 | 作る時 | 消す時 |
|---|---|---|---|
| 出力の一時ファイル | 出力先と同じフォルダの `.<出力名>.<pid>-<乱数>.partial`(roundtrip で `-o` が無いときは作業領域の中) | 書き出しの開始 | 成功: 出力先へ改名(roundtrip は検証の後。`-o` 無しの roundtrip は検証後に削除)/ 失敗・中断: 削除 |
| 一時作業領域 | `--work-dir`(既定は OS の一時フォルダ)の下に `mkdtemp` で `bundle-editor-<pid>-<乱数>` の名前で 1 つ作る | 書き出しの開始 | 成功・失敗・中断のどれでも、フォルダごと削除 |
| 解凍した元の octree.bin・詰め直した octree.bin | 作業領域の `cloud-<データセットの番号>/` | 点群のまとまりの最初のエントリの番 | まとまりの 3 エントリを書き終えた時(段 5 で比べるときは比べ終えた時) |
| 書き出しのレポートの一時ファイル | レポートの書き先と同じフォルダの `.<レポート名>.<pid>-<乱数>.partial` | bundle の一時ファイルを閉じた後 | 成功: bundle の改名の直後に改名 / 失敗・中断: 削除(§5.8) |
| プロジェクトファイルの一時ファイル | 書き先と同じフォルダの `.<名前>.<pid>-<乱数>.tmp` | `init`・保存の開始 | 改名で消える / 失敗で削除 |

- 一時ファイルと作業領域の名前に pid を入れるのは、2 度目の SIGINT で CLI が同期で消すときに、同じフォルダを使う別のプロセスのものに触れずに自分のものだけを名前で選ぶため(§3.5・§5.5)。名前の頭 `bundle-editor-` は core が `WORK_DIR_PREFIX` として公開し、CLI はそれを使う(同じ文字列を 2 か所に持たない)。
- 不変条件: 出力先の名前のファイルは、完成して `fsync` した一時ファイルの改名でしか現れない。元 bundle は読み取りの記述子でしか開かない。
- マスクの適用の平均色の集計(§5.10)は作業領域にファイルを作らない(octree.bin を zip から流して候補ノードの範囲だけをメモリに取る)。
- 点群のまとまりが zip の中で交差して並ぶ(あるデータセットの 3 エントリの間に別のデータセットのものがある)と、両方の一時ファイルが同時に残る。
