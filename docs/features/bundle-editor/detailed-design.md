---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-10-29
---

# 詳細設計書 — NavVis bundle 編集ツール

> V字の下段。上位: [`functional-design.md`](functional-design.md) / 対になる試験仕様: [`test-unit.md`](test-unit.md)(単体試験)。
>
> この文書は地図であり、正はコードとテスト。コードから読めないこと(責務の境界・データと I/F の契約・状態遷移と不変条件・エラー方針・なぜその構造か)だけを書く。

## 1. ファイル構成設計

### 1.1. ワークスペースの構成

リポジトリ最上位の `bundle-editor/` を npm workspaces のルートにする。ng-apps・srv のビルドと配備には含まれない(機能設計 §1.2)。

```
bundle-editor/
  package.json            ワークスペースのルート(private。scripts: build・test・test:coverage・typecheck)
  package-lock.json       コミットする(版の固定)
  tsconfig.base.json      共通のコンパイラ設定(§1.3)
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

- core は CLI を知らない。表示文言を持たず、エラーと警告はコードと引数で返す(文言は CLI の辞書が持つ)。後続の UI(`packages/app`)も同じコードを自前の辞書で引く。
- CLI は core の公開 API だけを使う(`src/` の下を直接 import しない)。

### 1.2. 依存パッケージと版

版は公開から 2 週間以上たった確定版を完全一致で固定する(`^` を付けない)。

| パッケージ | 版 | 置き場 | 用途 |
|---|---|---|---|
| yauzl | 3.4.0 | core | zip の読み |
| zod | 4.6.7 | core | プロジェクトファイルの検査 |
| fast-png | 8.0.0 | core | 深度 png の復号(純 JS・型同梱)と、試験での合成 png の生成 |
| commander | 15.0.0 | cli | 引数とサブコマンド |
| typescript | 6.0.3 | ルート(dev) | ng-apps と同じ 6.0 系 |
| vitest・@vitest/coverage-v8 | 5.0.4 | ルート(dev) | 試験とカバレッジ |
| vite | 8.3.4 | ルート(dev) | vitest の peer 依存 |
| @types/node | 22.20.5 | ルート(dev) | 実行環境 Node 22 に合わせる |
| @types/yauzl | 3.4.0 | ルート(dev) | yauzl の型 |

- jpeg・webp の復号ライブラリは入れない。01 では画像タイルをバイト列のまま扱い、復号はマスクの適用(02)で足す。
- zip の書き・CRC-32(`zlib.crc32`)・Brotli・deflate・SHA-256・worker_threads は Node の標準を使う。
- `engines.node` は `>=22.18.0`(§1.3 の型の除去を既定で使える版。commander 15 の要求 `>=22.12.0` も満たす)。

### 1.3. TypeScript とテストの設定

- ESM(`"type": "module"`)・`module: nodenext`。相対 import は `.ts` の拡張子付きで書き、`rewriteRelativeImportExtensions` でビルド時に `.js` へ書き換える。`erasableSyntaxOnly`・`verbatimModuleSyntax` を有効にし、enum・名前空間・引数プロパティを使わない(定数の集合は `as const` のオブジェクトと文字列リテラルの合併型で書く)。
- なぜ: worker スレッドは vitest の変換を通らない素の Node で起動する。Node の型の除去で `.ts` をそのまま読めれば、試験でも開発時の実行でもビルドを挟まずに worker を起動でき、ビルド後は同じ相対参照が `.js` を指す。`pool.ts` は自分の `import.meta.url` の拡張子に合わせて `worker-entry.ts` か `worker-entry.js` を選ぶ。
- ビルドは `tsc -b`(core → cli のプロジェクト参照)で各パッケージの `dist/` に出す。core の `package.json` の `exports` は `dist/index.js`(型は `dist/index.d.ts`)を指す。
- vitest はルートの設定 1 つで `packages/*/test/**/*.test.ts` を走らせ、`@bundle-editor/core` を `packages/core/src/index.ts` へ alias する(試験の前にビルドを要らなくする。clone 直後に `npm ci && npm test` で通ること。ST-9)。

### 1.4. 既存コードとの結合点

- コードの結合は無い。mmview2 の `PotreeHierarchyReader`・`morton-decoder.ts` は読み方の規則の写し元で、import しない(機能設計 §1.2)。three.js の `Box3` 等を使わず、ノードの境界箱は 01 では計算しない。
- 単体試験仕様の `spec_file` はリポジトリ直下からの形で `bundle-editor/packages/...` と書く。

## 2. データ詳細設計(DB / ファイル)

### 2.1. zip のエントリの識別と写すメタデータ

- エントリの識別は中央ディレクトリ上の番号(0 始まり)。名前は判定と表示に使い、書くときは元の名前のバイト列をそのまま使う。名前の復号は汎用フラグのビット 11 が立っていれば UTF-8、無ければ latin1 とする(判定に使うのは ASCII の範囲だけ)。
- 同じ名前のエントリが複数あるときは、書き出しではそれぞれを写し、構造の読みでは最初のものを使って警告 `DUPLICATE_ENTRY_NAME` を出す。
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
- パノラマの番号 `<n>` は info.list の行の先頭の数字の並び(`00000`)。数値の番号と、元の桁の文字列(ファイル名に使う)の両方を持つ。
- パノラマの nvr は `<フォルダ>/pano/<n>.nvr`。仕分けで nvr として扱うのは、一覧のデータセットのフォルダ直下の `pano/<数字>.nvr` の形のエントリだけ。bundle 直下の `maps/` の地図 nvr やそれ以外の nvr はそのまま写す。
- 食い違いは警告にする: info.list にあるのに nvr が無い(`PANO_NVR_MISSING`)、info.list にあるのに info の JSON が無い(`PANO_INFO_MISSING`。そのパノラマは一覧から外す)、`pano/` に nvr があるのに info.list に無い(`NVR_NOT_LISTED`)、`panorama_visibility.json` が無い・その番号が無い(`VISIBILITY_MISSING`。hidden は null)。
- 次はエラー `STRUCTURE_MISSING`(機能設計 §4.4): `bundle_<serial>.json` が無い・複数ある、一覧のフォルダの下にエントリが 1 つも無い、`dataset.json`・`alignment.json` が無い、`site_transform` が null か 12 個の数が揃わない、`cloud/` の 3 エントリの一部だけがある。info.list が無いデータセットはパノラマ 0 件として扱う。

### 2.3. nvr のバイト配置とエントリの割り当て

- 配置: `NVR\x01`(4 バイト)・本体(エントリのバイト列の連結)・サイズ表(エントリ数 × 4 バイト big-endian)・フッタ 42 バイト(本体の SHA-256 32 バイト・エントリ数 4 バイト big-endian・版 3 バイト・`RVN`)。
- 読むときの検査の順: 長さが 46 バイト以上 → 先頭の印 → 末尾の `RVN` → サイズ表がファイルに収まり、4 + サイズの合計 + 表 + 42 がファイル長と一致 → 型とエントリ数の一致 → SHA-256。前の 3 つと長さの不一致は `NVR_FORMAT`、型は `NVR_TYPE`、SHA-256 は `NVR_HASH`。
- 割り当て(`layout.ts`。番号 k はエントリの並びの 0 始まり):

| 型 | 画像 | 深度 |
|---|---|---|
| 正距円筒(`equirect`。160 件) | k < 128。段 = k ÷ 32 の商、m = k mod 32、行 = m ÷ 8 の商、列 = m mod 8 | k ≥ 128。m = k − 128 で行・列は画像と同じ |
| キューブ(`cubemap`。240 件) | k < 192。段 = k ÷ 48 の商、m = k mod 48、面 = m ÷ 8 の商(0 前・1 後・2 左・3 右・4 上・5 下)、i = m mod 8、列 = i mod 2、行 = i ÷ 2 の商 | k ≥ 192。m = k − 192 で面・行・列は画像と同じ |

- 段は 0 が最も小さい。深度は段を持たない(null)。
- 深度の値: png を復号し、8 ビット・3 チャンネル以外なら `DEPTH_FORMAT`。画素の値は R + G × 256 + B × 65,536(mm)、0 は距離なし。

### 2.4. Potree 2.0 のバイト配置

- `metadata.json` は `JSON.parse` で読み、`encoding`・`attributes`(名前と `size` と並び)・`scale`・`offset`・`hierarchy.firstChunkSize`・`points` だけを使う。`hash` は 64 ビットの整数で double に収まらないため、読んだ値を使わず、書き戻しは元の文字列に対する `points` の数字だけの置換で行う(`metadata-text.ts`。最上位のオブジェクトの `points` キーの値の範囲を字句で特定する。入れ子の同名キーには当てない)。
- `encoding` が `BROTLI` でない、`position` の属性が無い、`hierarchy.firstChunkSize` が 22 の倍数でない・hierarchy.bin を超えるときは `POTREE_FORMAT`。
- `hierarchy.bin` の 1 記録 22 バイト(little-endian): 0 type(下位 4 ビットが種類。0 通常・1 葉・2 プロキシ。上位 4 ビットはそのまま保つ)・1 childMask・2 pointCount(u32)・6 offset(u64)・14 size(u64)。
- チャンクは先頭(0 から `firstChunkSize`)から始まり、記録はチャンクの根から幅優先に並ぶ。子の名前は親の名前 + childMask のビット番号(`r` → `r0`〜`r7`)。プロキシの offset・size は hierarchy.bin の中の別チャンクを指し、そのチャンクの先頭の記録が同じ名前の実ノードになる。チャンクの範囲が hierarchy.bin を超える、同じチャンクを 2 度指すときは `POTREE_FORMAT`。
- 実ノードの offset・size は octree.bin の中の圧縮済みのバイト列の範囲。範囲が octree.bin を超えるノードは `POTREE_NODE`。
- ノードの解凍後の中身は属性ごとの連続配置で、並びは `attributes` の順。1 点の大きさは `position` 16 バイト・`rgb` 8 バイト・その他は `size` バイト。解凍後の長さが pointCount × 1 点の大きさの合計に一致しなければ `POTREE_NODE`。
- 位置の 16 バイト: 先頭 8 バイトが上位語(x・y・z の上位 16 ビットの morton)、後ろ 8 バイトが下位語(下位 16 ビットの morton)で、どちらも u64 little-endian。morton は x のビット i を 3i、y を 3i + 1、z を 3i + 2 に置く 48 ビットで、語の上位 16 ビットは 0。復号した整数座標は u32 で、データセット座標は整数 × `scale` + `offset`。
- 色の 8 バイト: r・g・b(各 16 ビット)を同じ規則で並べた 48 ビットの morton の u64 little-endian。
- 語の上位 16 ビットに 0 でないビットがある入力は、復号で捨てられ、再符号化で元に戻らない。エラーにはせず、roundtrip の不一致として現れる。

### 2.5. PLY

- ヘッダは `ply` から `end_header` の行末(`\n`)までの ASCII。形式の行が `format binary_little_endian 1.0` でなければ `PLY_FORMAT`。
- 要素と性質を順に読み、各要素の 1 記録の大きさを性質の型(char・uchar・short・ushort・int・uint・float・double と、int8〜float64 の別名)から求める。リストの性質を持つ要素があれば `PLY_FORMAT`(大きさが決まらないため。NavVis の PLY は持たない)。
- 頂点の要素は `vertex`。位置は float の `x`・`y`・`z`、色は uchar の `red`・`green`・`blue` を必須とし、それ以外の性質(法線・曲率など)は記録のバイト列のまま持つ。
- ファイル長はヘッダ + Σ(要素の件数 × 記録の大きさ) と一致しなければ `PLY_FORMAT`。
- 書き戻し: ヘッダは `element vertex <件数>` の数字だけを置き換える。元の数字の桁数(NavVis はゼロ詰め 10 桁)に満たなければ左をゼロで詰め、超えるときだけ桁を増やす。頂点より前の要素と後ろの要素(`camera`)のバイト列は元のまま写す。

### 2.6. プロジェクトファイルのスキーマ

UTF-8・BOM なし・2 字下げ・改行 LF・末尾に改行 1 つで書く。読むときは先頭の BOM を許す。どの階層のオブジェクトも zod の loose なオブジェクトにして、知らない項目を保持して書き戻す。

| 項目 | 型 | 制約・意味 |
|---|---|---|
| `version` | 整数 | 1。無い・整数でないときは `PROJECT_VERSION`(版が無い)、2 以上は `PROJECT_VERSION`(新しい版)。他の検査より先に見る |
| `source.fileName` | 文字列 | 元 bundle のファイル名(フォルダを含まない) |
| `source.size` | 整数 ≥ 0 | 元 bundle のバイト数 |
| `source.serial` | 文字列 | `bundle_<serial>.json` の `serial` |
| `volumes[]` | 配列 | 3D ボリューム。`id` は配列の中で重複しない |
| `volumes[].id` | 文字列(空でない) | 識別子(UI が UUID を付ける) |
| `volumes[].name` | 文字列 | 表示名 |
| `volumes[].shape` | `type` で分ける | `polygon`: `points`(サイト座標の `[x, y]` の配列、3 点以上。閉じる点は繰り返さない)/ `rect`: `center`(`[x, y]`)・`width`(> 0)・`depth`(> 0)・`rotationDeg`(+z 軸まわりの反時計回り、度) |
| `volumes[].zBottom`・`zTop` | 数 | サイト座標の z。`zBottom` < `zTop` |
| `volumes[].pointCloud` | `cut` / `blurColor` | 点群への処理(切り取り / 色のぼかし) |
| `volumes[].panorama` | `blur` / `none` | パノラマへの処理(ぼかす / 当てない) |
| `masks2d[]` | 配列 | 2D マスク。`id` は配列の中で重複しない |
| `masks2d[].id` | 文字列(空でない) | 識別子 |
| `masks2d[].target` | オブジェクト | `dataset`(データセットのフォルダ名)・`index`(パノラマの番号。整数 ≥ 0) |
| `masks2d[].shape` | `type` で分ける | `rect`: `latMin` < `latMax`(−90〜90 度)・`lonMin`・`lonMax`(−180〜180 度。`lonMin` > `lonMax` は ±180 をまたぐ範囲)/ `polygon`: `points`(`[lat, lon]` の配列、3 点以上) |
| `export` | オブジェクト | 書き出し設定の枠。01 では項目を定めない(知らない項目として保持する) |

- 検査の違反は `PROJECT_INVALID` にまとめ、zod の issue ごとに項目の位置(`volumes.0.shape.width` の形)と種類を引数に入れる。
- 多角形の自己交差は検査しない(マスクの適用で扱う)。
- 2D マスクの方向の基準軸(経度 0 の向きと緯度の正の向き)は 01 では値を保持するだけで、意味は §7 のとおりマスクの適用で決める。

### 2.7. 一時ファイルと一時作業領域のライフサイクル

| もの | 置き場 | 作る時 | 消す時 |
|---|---|---|---|
| 出力の一時ファイル | 出力先と同じフォルダの `.<出力名>.<pid>-<乱数>.partial`(roundtrip で `-o` が無いときは作業領域の中) | 書き出しの開始 | 成功: 出力先へ改名(`-o` 無しの roundtrip は検証後に削除)/ 失敗・中断: 削除 |
| 一時作業領域 | `--work-dir`(既定は OS の一時フォルダ)の下に `bundle-editor-` で始まる名前で 1 つ作る | 書き出しの開始 | 成功・失敗・中断のどれでも、フォルダごと削除 |
| 解凍した元の octree.bin・詰め直した octree.bin | 作業領域の `cloud-<データセットの番号>/` | 点群のまとまりの最初のエントリの番 | まとまりの 3 エントリを書き終えた時(段 5 で比べるときは比べ終えた時) |
| プロジェクトファイルの一時ファイル | 書き先と同じフォルダの `.<名前>.<pid>-<乱数>.tmp` | `init`・保存の開始 | 改名で消える / 失敗で削除 |

- 不変条件: 出力先の名前のファイルは、完成して `fsync` した一時ファイルの改名でしか現れない。元 bundle は読み取りの記述子でしか開かない。
- 点群のまとまりが zip の中で交差して並ぶ(あるデータセットの 3 エントリの間に別のデータセットのものがある)と、両方の一時ファイルが同時に残る。

## 3. I/F 詳細設計(API / I/F ファイル)

### 3.1. core の公開 API

`index.ts` が export するもの。引数と戻り値の型の正はコード。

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
| `MaskProject.load(path)`・`save(path)`・`createEmpty(source)` | クラス | §2.6 |
| `inspectBundle(path, options)` | 関数 | inspect の結果(§3.6 と同じ形のオブジェクト)を返す |
| `roundtrip(options)`・`exportBundle(options)` | 関数 | 書き出しの流れ(§4.8)。結果の報告を返す |
| `initProject(bundlePath, outPath, options)` | 関数 | 空のプロジェクトファイルを作る |
| `BundleEditorError`・`ERROR_CODES`・`WARNING_CODES` | クラス・定数 | §3.2・§3.3 |
| 進捗・警告の型 | 型 | §3.4 |

- 書き出しの関数の options: `input`・`output`(roundtrip は省略可)・`workDir`・`jobs`・`force`・`signal`(AbortSignal)・`onProgress`・`onWarning`。roundtrip は `recompress`、export は `project`(パス)を足す。`pool: 'inline'` は試験用で、worker を起動せずに同じ仕事を主スレッドで行う。
- 書き出しの関数は、出力先の検査(§4.10)を自分で行う。呼び手(CLI・後続の UI)に任せない(UI が検査を忘れても元 bundle を壊さないため)。

### 3.2. エラー

core が投げる例外は `BundleEditorError` だけで、`code`(下表)・`params`(エントリ名・ノード名・パスなど、表示に差し込む値)を持つ。それ以外の例外(Node の I/O エラーなど)は境界で `INTERNAL` に包み、元の例外を `cause` に残す(入力が無い・書けない等の I/O エラーは下表の該当コードへ変換してから投げる)。

| code | 状況 |
|---|---|
| `INPUT_NOT_FOUND` | 入力の bundle が無い・ファイルでない |
| `OUTPUT_DIR_NOT_FOUND` | 出力先のフォルダが無い |
| `OUTPUT_EXISTS` | 出力先が既にあり `force` が無い |
| `OUTPUT_SAME_AS_INPUT` | 出力先が入力の bundle と同じ(`init` では bundle と同じ) |
| `OUTPUT_SAME_AS_PROJECT` | export の出力先がプロジェクトファイルと同じ |
| `ZIP_CORRUPT` | 中央ディレクトリが読めない・解凍の失敗・CRC-32 の不一致・圧縮済みのバイト列の長さの不一致 |
| `STRUCTURE_MISSING` | §2.2 の構造の欠落 |
| `NVR_FORMAT`・`NVR_TYPE`・`NVR_HASH` | §2.3 |
| `DEPTH_FORMAT` | 深度 png が 8 ビット RGB でない |
| `POTREE_FORMAT`・`POTREE_NODE` | §2.4 |
| `PLY_FORMAT` | §2.5 |
| `PROJECT_NOT_FOUND`・`PROJECT_VERSION`・`PROJECT_INVALID` | プロジェクトファイルが無い・JSON として読めない(`PROJECT_INVALID`)・版・検査違反 |
| `PROJECT_BUNDLE_NOT_FOUND` | export で bundle を省き、プロジェクトファイルの隣に記録のファイル名が無い |
| `PROJECT_SOURCE_MISMATCH` | export で bundle の serial が記録と違う |
| `ABORTED` | `signal` による中断 |
| `INTERNAL` | 上のどれでもない想定外 |

- roundtrip の不一致は例外ではなく報告の値で返す(機能設計 §4.4)。
- worker の中で起きた `BundleEditorError` は `code` と `params` で主スレッドへ運んで作り直す。worker が異常終了したときは `INTERNAL`。
- どの例外でも、書き出しの関数は戻る前に §2.7 の後片付けを終える。

### 3.3. 警告

`onWarning` に `{ code, params }` で渡し、処理は続ける。code は `DUPLICATE_ENTRY_NAME`・`PANO_NVR_MISSING`・`PANO_INFO_MISSING`・`NVR_NOT_LISTED`・`VISIBILITY_MISSING`(§2.2)、`PROJECT_SOURCE_NAME_DIFFERS`・`PROJECT_SOURCE_SIZE_DIFFERS`(export の識別。機能設計 §4.4)。inspect の結果の `warnings` にも同じものが入る。

### 3.4. 進捗イベント

`onProgress` に `{ phase, done, total, entry }` を渡す。`phase` は `open`・`transform`・`write`・`verify`。`transform` の総数は変換の単位(パノラマの nvr・八分木のノード・PLY)の数、`write` と `verify` の総数はエントリ数。`transform` と `write` は交互に来る(書き手は元の順に待つため)。呼ぶ頻度は core で間引かない(表示の間引きは受け手の責務)。

### 3.5. CLI のコマンドと終了コード

コマンドと任意指定は機能設計 §2.1 のとおり。終了コードは次のとおり。

| 終了コード | 条件 |
|---|---|
| 0 | 成功(roundtrip は不一致 0 件、ヘルプの表示) |
| 1 | roundtrip の不一致が 1 件以上(出力は書き終えている) |
| 2 | `BundleEditorError`(`ABORTED` を除く)・引数の誤り |
| 130 | SIGINT による中断(一時ファイルと作業領域を消してから終わる) |

- commander は `exitOverride()` にし、commander の例外は辞書の日本語(`usage.<commander のコード>`)で表示して 2 で終える。commander の既定の終了コード 1 は不一致と衝突するので使わない。ヘルプも見出し・説明を辞書から入れる。
- 標準出力は結果だけ(`--json` のときは JSON 1 つだけ)。進捗・警告・エラーは標準エラー。進捗は標準エラーが端末のときだけ、1 行を上書きして 100 ms に 1 回まで描く。
- `--jobs` は 1 以上の整数(既定は `os.availableParallelism() − 1`、最小 1)。`--work-dir` は在るフォルダ。違えば引数の誤り。
- SIGINT を受けたら AbortController を中断し、後片付けの完了を待って 130 で終える。後片付けの途中で 2 度目の SIGINT を受けたら、消せるものを同期で消して直ちに 130 で終える。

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
| `elapsedMs`・`maxRssBytes` | 所要時間・最大 RSS(`process.resourceUsage().maxRSS` を換算。worker スレッドを含む) |

- `kinds.octree` はノードを単位に数え、`metadata.json`・`hierarchy.bin`・`octree.bin` のファイルとしての不一致も同じ種類に数える。`kinds.copied` は写したエントリの数で、不一致は段 5 で見つかったものを数える。
- `location` の形: nvr は `{ part: "entry", index, type: "image" | "depth", level, face, row, col }` か `{ part: "magic" | "sizeTable" | "footer" }`。八分木のノードは `{ node, byteOffset }`、ファイルは `{ file, byteOffset }`。PLY は `{ part: "header" | "trailer", byteOffset }` か `{ part: "vertex", vertex }`。写したエントリは `{ byteOffset }`(最初に食い違った解凍後のバイト位置)。

export: `command`・`input`・`project`・`output`(`path`・`size`)・`kinds`(`copied` と各種の変換の件数)・`elapsedMs`・`warnings[]`。

### 3.7. 表示文言の辞書

`packages/cli/src/i18n/ja.json` は入れ子の JSON で、コードは `t('<名前空間>.<キー>', params)` で引く(`{name}` の形の差し込み)。名前空間は次のとおり。

| 名前空間 | 中身 |
|---|---|
| `cli` | プログラムとコマンドの説明、任意指定の説明 |
| `help` | ヘルプの見出し(使い方・引数・任意指定・コマンド) |
| `usage` | 引数の誤り。キーは commander のエラーコード(`commander.unknownOption` → `usage.unknownOption` の形) |
| `inspect` | 表の見出し・列名・「なし」・合計・パノラマの型の表示名 |
| `roundtrip` | 種類名・列名・不一致の箇所の書式・検証・所要時間・最大メモリ・一致 / 不一致の結論 |
| `export`・`init` | 完了の表示 |
| `progress` | 段階名と進捗の行 |
| `warning` | `warning.<警告コード>` |
| `error` | `error.<エラーコード>`、`error.interrupted`(SIGINT) |

- 不変条件: `ERROR_CODES`・`WARNING_CODES` の全コードに辞書のキーがあり、`error`・`warning` に余分なキーが無い。コードが `t()` に渡すキーはすべて辞書にある(単体試験で見る)。辞書に無いキーを引いたら例外にする。

## 4. 関数・クラス等プログラムレベル設計

### 4.1. ZipReader

- yauzl を `lazyEntries`・`autoClose: false`・`decodeStrings: false`・`validateEntrySizes: true` で開き、開いた時に中央ディレクトリを全部読んでエントリの一覧を作る(メタデータだけなのでエントリ数が多くても小さい)。`decodeStrings: false` にするのは、名前のバイト列を書き出しにそのまま使い、yauzl の名前の検査で変種の名前を落とさないため。
- 解凍して読む口は、yauzl の解凍ストリームに CRC-32 を数える変換を挟み、終わりで中央ディレクトリの値と比べる(yauzl は CRC を検査しない)。
- 圧縮済みのまま読む口は `decompress: false` で開き、読んだ長さが圧縮後のサイズと違えば `ZIP_CORRUPT`。
- 書き込みの口を持たない(ファイルを開くのは yauzl の読み取りだけ)。

### 4.2. ZipWriter と records

- `records.ts` はローカルヘッダ・中央ディレクトリの記録・ZIP64 の拡張フィールド・ZIP64 の終端とロケータ・終端レコードを、値から Buffer へ組む純関数と ZIP64 の判定(§2.1)を持つ。巨大な値の境界は、データを書かずにこの関数へ大きな値を渡して試験する。
- ZipWriter は書く位置を自分で数え、`FileHandle` へ位置指定で書く(後でヘッダを埋め直すため。書き込みは 1 MiB 程度にまとめる)。書いたエントリごとに中央ディレクトリ用の値を覚え、閉じる時に書く。
- 写す口: 元のメタデータでローカルヘッダを書き、圧縮済みのバイト列を流す。CRC とサイズは元の値。
- deflate の口: 名前・時刻・属性・フラグは元のまま、方式を 8 にし、CRC とサイズは 0 の仮置きでヘッダを書く。中身を `deflateRaw`(既定の圧縮率)に通しながら CRC-32 と大きさを数え、書き終えたら溜めを流してからヘッダの CRC とサイズの位置を書き直す。
- 閉じる口は中央ディレクトリと終端を書き、`sync` してから閉じる。改名は書き出しの流れが行う(ZipWriter は出力先の名前を知らない)。

### 4.3. Bundle と座標変換

- `Bundle.open` は §2.2 の JSON だけを解凍して読む。nvr・octree.bin・PLY の本体は開かない(inspect が GB 級でも速いため)。PLY の頂点数は、解凍ストリームの先頭から `end_header` までだけを読んで得る(64 KiB を読んでも見つからなければ `PLY_FORMAT`)。
- データセットのパノラマの型は `equirect` か `cubemap` に正規化し、それ以外の値は文字列のまま持つ(inspect は表示し、nvr を開く時に `NVR_TYPE`)。
- サイト座標: 位置 p_site = R · p + t。向き q_site = q(R) ⊗ q(左から掛ける)。q(R) は回転行列から四元数を作り(対角和の符号で分ける標準の方法)、正規化する(`site_transform` の行列は厳密な直交からわずかにずれるため)。返す四元数は w ≥ 0 にそろえる。

### 4.4. NvrArchive

- 解析は入力の Buffer を写さず、各エントリをその部分の view として持つ。版の 3 バイトも持ち、梱包でそのまま書く。
- 試験しやすさのため、`layout.ts` の割り当ては k から(種類・段・面・行・列)を返す純関数と、その逆(位置から k)を持つ。

### 4.5. PotreeCloud とノードの符号化

- `hierarchy.ts` は hierarchy.bin を解析して、実ノード(名前・記録の位置・pointCount・offset・size)とプロキシ(名前・記録の位置)の一覧を返す。書き換えは元の Buffer の写しに対して、実ノードの記録の pointCount・offset・size を書き直す。プロキシの offset・size(チャンクの指し)は変えず、プロキシの pointCount は同じ名前の実ノードの新しい値に合わせる(元の bundle ではプロキシと実ノードの pointCount が等しく、その関係を保つため)。type の上位 4 ビットと childMask は触らない。
- 詰め直し(`PotreeCloud.repack`)は、実ノードを元の offset の昇順(同じ offset は記録の位置の順)に並べ、新しい octree.bin へ前から詰めて書く。ノードごとに「元の圧縮済みのバイト列をそのまま」か「新しい圧縮済みのバイト列」かを受け取り、前者は元の octree.bin から範囲を写す。点が 0 のノードは中身 0 バイトで、offset は直前のノードの終わり。書きながら CRC-32 と大きさを数え、新しい hierarchy.bin と metadata.json の文字列を返す。
- `metadata.json` の新しい `points` は 元の `points` + (新しい pointCount の合計 − 元の pointCount の合計)。点数が変わらなければ文字列は元のまま。
- `morton.ts` は BigInt を使わず、8 ビットの値を 24 ビットへ広げる表と、その逆(mmview2 の `dealign24b` と同じ分け方)で、16 ビット × 3 と 48 ビットを相互に変換する。1 語は u32 の 2 つ(下位 32 ビットと上位 16 ビット)で読み書きする。なぜ: 点数が千万級で、1 点ごとに BigInt を作ると roundtrip の目安時間に収まらない。
- `node-codec.ts` の復号結果は、整数座標(u32 の x, y, z の並び)・色(u16 の r, g, b の並び)・その他の属性(属性名とバイト列)。整数のまま持つのは、再符号化で丸めの誤差を生まないため。データセット座標の実数は必要な所で `scale`・`offset` から計算する。
- Brotli の再圧縮は品質 11・入力の大きさの見込みを渡す。品質は中身の正しさに関わらない。

### 4.6. PlyCloud

- 解析はヘッダの文字列・頂点より前のバイト列・頂点の記録(1 つの連続した Buffer と記録の大きさ、x・y・z・red・green・blue の記録内の位置)・頂点より後ろのバイト列を持つ。位置と色は記録から読む口と書く口で扱い、それ以外の性質は記録のバイト列のまま動かす。

### 4.7. MaskProject

- `load` は BOM を除いて JSON として読み、`version` を先に見てから zod で検査する(版の違いを検査違反に埋もれさせないため)。保持するのは zod の出力(知らない項目を含む)。
- `save` は同じフォルダの一時ファイルへ書いて改名する(§2.7)。
- `createEmpty(source)` は `version: 1`・`source`・空の `volumes`・`masks2d`・空の `export` を作る。

### 4.8. 書き出しの流れ(pipeline)

- `plan.ts` はエントリごとの扱いを決める: `copy`・`nvr`(データセットとパノラマの番号)・`cloud`(データセットと役割 `metadata` / `hierarchy` / `octree`)・`ply`(データセット)。roundtrip は §2.2 の規則に当たる全部を変換に、export は計画(01 では空)に当たるものだけを変換にする。
- 変換には 2 つの方式がある: 作り直して元と比べる(roundtrip)と、編集を当てる(02 の export)。01 は前者だけを実装し、仕事の型に編集の指定を足す余地を残す。書き出しの順序・写すか圧縮するかの判断・非破壊の守り方は方式によらず共通。
- 写すか圧縮するかは機能設計 §4.1 の段 4 のとおり。roundtrip の `recompress` のときの点群の octree.bin・hierarchy.bin だけは常に deflate で書く。

### 4.9. worker プール

- `WorkerPool` は「仕事を渡して結果の Promise を得る」「閉じる」の 2 つの口を持ち、実装は `ThreadPool`(worker_threads を `jobs` 本)と `InlinePool`(主スレッドで同じ `tasks.ts` を呼ぶ)。書き出しの流れはどちらでも同じ結果になる(試験は InlinePool で流れを、ThreadPool で受け渡しを確かめる)。
- 仕事の種類: `nvr`(元の nvr のバイト列を渡して所有権を移す。worker が解析・検査・梱包・比較を行い、一致なら一致の印と件数だけ、違えば作り直したバイト列と不一致の箇所を返す)、`octreeNode`(作業領域の octree.bin のパス・範囲・pointCount・属性の並び・`recompress` を渡す。worker が自分で位置を指定して読み、解凍・復号・再符号化・比較を行い、新しい圧縮済みのバイト列が要るときだけ返す)、`ply`(元のバイト列を渡す)。
- 先読みは未完了の仕事を `jobs × 2` までに抑える。主スレッドは元の順に結果を待つ。
- worker の数は `jobs`。worker の起動は書き出しの最初の変換の時まで遅らせる(export で計画が空なら起動しない)。

### 4.10. 非破壊の判定(output-guard)

- 入力は `realpath`、出力先は在れば `realpath`、無ければ親フォルダの `realpath` + 名前で絶対パスにする。win32・darwin では Unicode の正規化(NFC)と小文字化をしてから比べる。出力先が在れば、さらに `stat` の dev と ino(bigint)の一致でも同じと判定する。
- 判定の順: 同じファイル(入力・プロジェクトファイル)→ 親フォルダが無い → 既にある(`force` なし)。同じファイルは `force` があっても止める。
- この判定はファイルを 1 つも作らない段で行う(作業領域も出力の一時ファイルもまだ無い)。

### 4.11. CLI

- `main.ts` は commander でコマンドを組み、各コマンドの関数を呼ぶ。コマンドの関数は core の結果を受けて表示し、終了コードを返す(`process.exit` を呼ぶのは `main.ts` だけ)。試験はコマンドの関数を、標準出力・標準エラーの受け手を差し替えて呼ぶ。
- 表は全角を幅 2 として列をそろえる。
- inspect の警告は結果の表とは別に標準エラーへ出す(表には混ぜない)。

## 5. 主要な処理のプログラムレベル処理フロー

### 5.1. 開くと仕分け(段 1・2)

1. 入力が在るファイルか確かめる(`INPUT_NOT_FOUND`)。export はプロジェクトファイルを読み(§4.7)、bundle を省いていればその隣から探す。
2. 出力先を検査する(§4.10)。ここまでに失敗すればファイルは 1 つも作られていない。
3. `Bundle.open` で構造を読む。export は serial を照合し、違えば `PROJECT_SOURCE_MISMATCH`、ファイル名・大きさだけの違いは警告。
4. 作業領域を作り、出力の一時ファイルを ZipWriter で開く。以降の失敗はすべて §5.5 の後片付けを通る。
5. 仕分け(§4.8)。

### 5.2. 書き出しのループ(段 3・4)

1. エントリを元の順に 1 つずつ書く。先読みの窓の中の nvr・PLY は、解凍して読んだバイト列を仕事として先に配っておく。
2. `copy`: 圧縮済みのまま読んで写す。
3. `nvr`・`ply`: 仕事の結果を待ち、一致なら元の圧縮済みのバイト列を写し、違えば作り直したバイト列を deflate で書いて不一致を記録する。
4. `cloud`: そのまとまりの最初のエントリなら §5.3 を行い、3 つの結果(metadata.json の文字列・hierarchy.bin・詰め直した octree.bin の一時ファイル)を得る。各エントリはその番に、一致なら写し、違えば deflate で書く。3 つを書き終えたらまとまりの一時ファイルを消す(段 5 で要るなら残す)。
5. `signal` が中断されていれば次のエントリへ進まず `ABORTED`。
6. 全部書いたら ZipWriter を閉じ、`-o` があれば一時ファイルを出力先へ改名する(`force` のときは置き換え)。

### 5.3. 点群のまとまり

1. metadata.json と hierarchy.bin を解凍してメモリに読み、octree.bin を作業領域へ解凍して書く(CRC-32 を検査)。
2. hierarchy を解析し(§2.4 の検査)、実ノードごとに `octreeNode` の仕事を配る(先読みの窓に従う)。
3. 結果を元の offset の順に受けて詰め直す(§4.5)。roundtrip ではノードの解凍後の中身の比較結果を記録する。
4. roundtrip(`recompress` なし)は、新しい hierarchy.bin・metadata.json・octree.bin を元とバイト単位で比べ、違えばファイルの不一致として最初のバイト位置を記録する。

### 5.4. 検証(段 5。roundtrip のみ)

1. 出力を ZipReader で開き直し、エントリ数・名前のバイト列・順を元と比べる。
2. 各エントリを解凍しながら CRC-32 と大きさを数え、中央ディレクトリの値と、元のエントリの CRC-32・大きさの両方と比べる。違ったエントリは、元と出力を並べて解凍して最初に食い違ったバイト位置を求める。
3. `recompress` のときの点群の octree.bin・hierarchy.bin は、手順 2 で元とは比べない(再圧縮で必ず変わるため)。代わりにデータセットごとに出力の octree.bin を作業領域へ解凍し、出力の hierarchy.bin のノードごとに解凍後の中身と pointCount を元のものと比べる(元の側は段 3 で作業領域に残した解凍済みの octree.bin を使う)。一致なら一致に数える。
4. 不一致が 1 件でもあれば `result` を `mismatch` にする。

### 5.5. 中断と後片付け

- 書き出しの関数は、作業領域を作った後の本体を 1 つの try/finally で包み、finally で worker を止め、ZipWriter を破棄し(一時ファイルを消す)、作業領域を消す。成功時も作業領域は消す。
- `signal` の中断は worker の結果待ちと各エントリの区切りで見る。中断されたら `ABORTED` を投げ、上の finally を通る。
- 改名の後に失敗することは無い(段 5 は改名の後に行うが、検証の失敗は不一致として報告し、出力は消さない。`-o` が無いときだけ消す)。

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

- 合成データの morton は、本体の `morton.ts` を使わず、BigInt で 1 ビットずつ組む素朴な実装で作る(本体の符号化と復号が同じ誤りを共有しても往復の試験が通ってしまうのを避けるため)。加えて、手で計算した数点のバイト列を固定値として持つ。
- `makeZip` は本体の ZipWriter を使わずに書く(データディスクリプタ付きの入力は本体の書き手が作れないため、また読み手の試験を書き手に依存させないため)。ZIP64 の書きは、ZipWriter の `zip64: 'always'` で書いた小さな zip を ZipReader(yauzl)で読み戻して確かめる。

## 6. 対応関係

| 機能設計 § | 実装対象(ファイル/クラス/関数) | 単体試験(test-unit.yml のケースID) |
|---|---|---|
| §3.1 zip の読み書き | `zip/reader.ts` ZipReader・`zip/writer.ts` ZipWriter・`zip/records.ts`・本書 §2.1・§4.1・§4.2 | (単体試験仕様の作成時に割り当てる) |
| §3.2 サイトの構造 | `bundle/bundle.ts` Bundle・本書 §2.2・§4.3 | (同上) |
| §3.3 座標系 | `bundle/transform.ts` siteTransformOf・toSitePose・本書 §4.3 | (同上) |
| §3.4 パノラマ(nvr) | `nvr/nvr-archive.ts` NvrArchive・`nvr/layout.ts`・`nvr/depth.ts`・本書 §2.3・§4.4 | (同上) |
| §3.5 点群の八分木 | `potree/hierarchy.ts`・`potree/morton.ts`・`potree/node-codec.ts`・`potree/metadata-text.ts`・`potree/potree-cloud.ts` PotreeCloud・本書 §2.4・§4.5 | (同上) |
| §3.6 間引き点群(PLY) | `ply/ply-cloud.ts` PlyCloud・本書 §2.5・§4.6 | (同上) |
| §3.7 プロジェクトファイル | `project/schema.ts`・`project/mask-project.ts` MaskProject・本書 §2.6・§4.7 | (同上) |
| §4.1 書き出しの流れ | `pipeline/plan.ts`・`pipeline/pipeline.ts` roundtrip・exportBundle・`pipeline/cloud-group.ts`・`pipeline/compare.ts`・`pipeline/verify.ts`・本書 §4.8・§5.1〜§5.4 | (同上) |
| §4.2 並列化・メモリ・進捗 | `workers/pool.ts` ThreadPool・InlinePool・`workers/tasks.ts`・`workers/worker-entry.ts`・`pipeline/progress.ts`・本書 §3.4・§4.9 | (同上) |
| §4.3 非破壊の守り方 | `pipeline/output-guard.ts`(本書 §2.7・§4.10・§5.5) | (同上) |
| §4.4 異常系の扱い | `errors.ts` BundleEditorError・本書 §3.2・§3.3 | (同上) |
| §2.1〜§2.4 CLI | `cli/src/main.ts`・`cli/src/commands/*`・`cli/src/output/*`・`cli/src/i18n/*`(本書 §3.5〜§3.7・§4.11・§5.6) | (同上) |
| §4.5 単体試験の持ち方 | `core/test/synth/*`(本書 §5.7) | (同上) |

## 7. 既知の制約

- 詰め直しは octree.bin のノードを隙間なく前から並べる。元の octree.bin にノードの間の隙間やどのノードも指さないバイトがあると、roundtrip はそれを octree.bin・hierarchy.bin の不一致として報告する(IVION の読み方には影響しない)。
- `--recompress` の Brotli は品質 11 で、八分木全体を圧縮し直すため所要時間の目安(機能設計 §4.2)の対象外とする。
- 2D マスクの方向(緯度・経度)の基準軸は 01 では定めず、値を保持するだけにする。cam_head の座標系とパノラマの画像の向きの対応はマスクの適用のタスクで決め、本書 §2.6 に書き足す。
