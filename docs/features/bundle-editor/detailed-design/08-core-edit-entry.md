<!-- detailed-design.md の分割パーツ(編集から使う core と CLI の口。1. ファイル構成 1.9.・1.37.(core の読むだけの入口)/ 2. データ 2.12. / 3. I/F 3.12. / 5. 処理フロー 5.27.)。アプリの所(1.8.・1.10.・2.11.・3.13.〜3.16.・4.26.〜4.29.・5.19.〜5.26.)は手順 5 で消した。ファイルの名前は中身に合わせて手順 5 の後に替えた(もとは app の名前)。目次: ../detailed-design.md -->

### 1.9. core の幾何の入口

`packages/core/src/geometry.ts` を入口にし、`package.json` の `exports` に `"./geometry"` を足す(公開 API の `"."` は変えない)。機能設計 §3.15 の 4 つの口(方向と画素・ボリュームの判定・2D マスクの形・座標の変換)に、画面の側が 2 か所目を持たずに済むよう書き出し設定の既定値とレポートの置き場の名前を足して出す。出す値の集合の正は `geometry.ts` で、単体試験が完全一致で固定する(足すときは設計とあわせて直す)。

- 型は `export type` で出す。`project/schema.ts` は zod を値で読むので、型だけを辿らせる。
- 不変条件: 入口から値の import(`import type`・`export type` を除く)で辿れるモジュールは `node:` で始まる指定子・`sharp`・`yauzl`・`zod`・`fast-png` を import しない。単体試験は入口から import の指定子を辿って確かめる(ビルドの成否に頼らない。束ねる側が差し替えて通ってしまうため)。
- 解決の設定: 試験はルートの `vitest.config.ts` の `alias` で `packages/core/src/geometry.ts` へ向ける(アプリのレンダラの `paths` と読み取りプロセスの esbuild の `alias` はアプリと一緒に手順 5 で消した)。既存の `@bundle-editor/core` の別名は前方一致で部分パスまで掴み `index.ts/geometry` に化けるので、`@bundle-editor/core/geometry` の別名を先に(vitest は配列の先頭に)置き、完全一致で引く。
- 移す関数は移す前と同じ値を返す(移した先を元のモジュールが import する)。
- SiteVantage(`packages/app`)もこの入口を使う(統合の手順 2。2026-11-29)。写して持っていた式をやめるために、面の番号 `FACE`・画素の折り返し `wrapEquirectPixel`・`wrapCubePixel`(`mask/projection.ts`)と、.nvr の型ごとのエントリ数 `NVR_ENTRY_COUNT`(`nvr/layout.ts`)を入口に足した。SiteVantage は別名ではなく相対パスで読み、読む口を `packages/app/src/shared/be-core.ts` の 1 ファイルにまとめる(SiteVantage の詳細設計 §15.13)。
- サイト地図の四分木 `parseQuadtree`(型 `QuadNode`・`SiteMapInfo`)を入口に足した(統合の手順 3。2026-11-29)。本体を `packages/bundle-editor-app/src/shared/site-map.ts` から core の `site/quadtree.ts`(何も import しない純粋なファイル)へ移し、入口はそこからだけ出す(`site/site-map.ts` を経由しない。§1.37)。(アプリの `shared/site-map.ts` はこの入口の再 export だったが、アプリと一緒に手順 5 で消した。)

### 1.37. core の読むだけの入口

`packages/core/src/read.ts` を入口にし、`package.json` の `exports` に `"./read"` を足す(統合の手順 3。2026-11-29)。bundle を読むだけの呼び手(SiteVantage の読み取りプロセス)のための口で、`"."` の一覧は変えない。出す値の集合の正は `read.ts` で、UT-2081 が下の表と完全一致で固定する。型は `export type` で自由に出す。

| 値 | 元のモジュール |
|---|---|
| `Bundle`・`ZipReader`・`NvrArchive`・`PotreeCloud` | `bundle/bundle.ts`・`zip/reader.ts`・`nvr/nvr-archive.ts`・`potree/potree-cloud.ts` |
| `siteTransformOf`・`toSitePose` | `bundle/transform.ts` |
| `BundleEditorError`・`ERROR_CODES`・`WARNING_CODES` | `errors.ts` |
| `parseQuadtree` | `site/quadtree.ts`(何も import しない。§1.9 の入口からも出す) |
| `parseSiteModelFloors`・`readSiteModel` | `site/site-model.ts` |
| `parseInfoXml`・`matchInfoFloor`・`matchInfoFloors`・`readSiteMaps` | `site/site-map.ts`(`NvrArchive` を使わない) |
| `parseMapYaml`・`mapEntries` | `site/map-assets.ts` |

- 不変条件: 入口から値の import で辿れるモジュールは `sharp` を import しない(書き出し・マスクの適用を辿らない)。§1.9 と同じ辿る関数(`test/trace-imports.ts`)で確かめる(UT-2079)。
- 解決の設定は §1.9 と同じ仕組みで、ルートの `tsconfig.test.json`・`vitest.config.ts` に足す。
- `site/` はアプリの `reader/site-model.ts`・`site-map.ts`・`map-assets.ts` と `shared/site-map.ts` の本体を移したもので、読み方(§2.9)は変えない。`SiteModelFloor.buildingName` だけを足した: 親の `BUILDING` の名前で、建物が 1 つでも持つ(`floor.building` は今のまま、2 つ以上のときだけ)。SiteVantage が階の親の建物を出すのに使う。
- core は呼び手の警告の型を返さず、読めなかったエントリ名を `readSiteModel` は `unreadable`(null か 1 つ)、`readSiteMaps` は `unreadable[]` で返す。警告のコードに替えるのは呼び手。nvr の解凍と控えは呼び手が持つ。
- 試験: アプリの試験のうち core の決まりを見る所は、統合の手順 5 で core の `test/site-model.test.ts`・`site-map.test.ts`・`map-assets.test.ts` へ移した(合成データは `test/synth/site.ts`)。アプリの包みを見る所はアプリと一緒に消した。
- SiteVantage は相対パスで読み、口を `packages/app/src/main/bundle/reader/be-read.ts` の 1 ファイルにまとめる(SiteVantage の詳細設計 §72.2)。

### 2.12. 結果の持ち方(マスクのヘルパー)

| もの | 持つ所 | 鍵 | 捨てる時 |
|---|---|---|---|
| 深度と段の大きさ(`PanoramaMaskSession`) | マスクのヘルパーの worker ごと | 地点の鍵 | 急ぐ worker は今の地点だけ、後回しの worker は最近の 16 地点 |
| 見えの段の結果 | 急ぐ worker のセッションの中 | `volumeShapeKey` + 精密 / 粗い | 地点を替えた時 |

- `volumeShapeKey` は呼び手が付けた形の鍵で、ヘルパーは作らずにそのまま使う。
- どれもメモリの中だけに持ち、ファイルに書かない。ヘルパーの中の表(深度・見え)は起こし直すと空から作り直す。
- 当たりの台帳(数え終えた分)はヘルパーの外の呼び手が持つ。ヘルパーを起こし直しても数え終えた分を失わないため。SiteVantage の持ち方は SiteVantage の詳細設計 §73.12。

### 3.12. core の公開 API に足すもの(編集)

| 名前 | 責務 |
|---|---|
| `PanoramaMaskSession.open(bytes, format, entry, pose)` | §5.9 の手順 1 と §4.13 の仮定まで。`pose` は地点のサイト座標の姿勢(`sitePosition`・`siteQuaternion`。書き出しの仕事と同じ値)で、当たりと見えを求めるのに使う。失敗は書き出しと同じコード |
| `session.overlay(volumes, occlusion, { level, coarse })` | 機能設計 §3.16 の重ね表示の口。ボリュームごとに、指定の段の画素の区分(0 当たらない・1 当たって見えている・2 当たって隠れる)を当たる範囲を囲む矩形の中だけ返す |
| `session.hits(volumes, occlusion)` | 当たりの数え上げの口。当たったボリュームの id と、診断として調べたタイルの数(`examinedTiles`)を返す |
| `session.preview(volumes, masks2d, settings, { signal })` | プレビューの口。最上段の変わったタイルを返す |
| `checkExportOutput({ input, project, output })` | 書き出しの前の出力先の検査。`checkOutput` を上書きの指定ありで呼び、同じファイル・親フォルダが無いは書き出しと同じコードで投げる。返すのは出力とレポートのパスと、既にあるもの(`bundle` / `report`) |
| `exportBundle` の `onCommitted` | 出力の bundle・レポートを一時ファイルから改名した直後に `{ kind: 'bundle' \| 'report', path }` で呼ぶ(任意。CLI の `renamed` の行の出どころ。§3.5.1) |

- これらの口(`onCommitted` を除く)を呼ぶのは CLI の `mask-service` だけ。sharp を辿るので Electron の中では呼ばない(Linux で GLib が衝突して落ちるため。機能設計 §3.16)。
- `volumes`・`masks2d` は正規化済み(`normalizeVolume`・`normalizeMask2d`。形だけが要る所は `normalizeMask2dShape`)で受ける。重ね表示・数え上げは処理を見ず、プレビューは各々の処理で当て「無し」を除く(機能設計 §3.16)。
- 3 段の分け方: `pano-mask.ts` の本体を見え・対象・ぼかしの 3 つの関数に切り出し、`maskPanoramaWith` はそれを続けて呼ぶ。書き出しの出力は変えない(既存の `nvrMask` の単体試験とバイト一致の試験が番人)。
- `overlay` の `coarse` は見えの段だけを最下段の画素で求める(区分を出す段は `level` で別に決める)。区分は対象の段と同じ判定(画素の中心の視線と、余裕で広げた後の見えの印)で、1 px の広げは入れない。正距円筒で ±180° をまたぐ範囲は継ぎ目で 2 つの矩形に分け、キューブは面ごとに矩形を返す。
- `hits` は対象の段の判定をタイルの順(書き出しと同じ)に行い、全ボリュームが当たった時点で打ち切る。`examinedTiles` は打ち切りを試験で観測するためだけに返す。対象を持った最初のタイルだけは書き出しと同じく復号して段の大きさの仮定を確かめるので、当たりはレポートの `panoramas[].volumes` と同じになる。
- `preview` は最上段のタイルだけを書き出しと同じ順と処理で作り、符号化し直して元と同じバイト列のタイルは返さない(§4.15)。返すタイルは書き出しの同じ番号のタイルとバイト一致する(ぼかしの縁はいつも元のタイルから引くので、下の段を処理しなくても変わらない)。`signal` はタイルの区切りごとに見て、中断なら `ABORTED`。

### 5.27. 単体試験の合成データと試験用の口(編集)

- core: `PanoramaMaskSession` は §5.7 の合成 nvr(正距円筒・キューブ)と壁の深度を持つ `sceneDepth` で試し、当たり・タイル・区分が書き出し(`maskPanorama`)の結果と一致することと、打ち切りが効くことを見る。
- CLI: `--progress-json` と `mask-service` は、合成の bundle を使い、CLI の関数を標準入出力の受け手を差し替えて呼ぶ(§3.5.1・§3.5.2)。標準入力の終わりは差し替えた入力の口を閉じて起こす。
- CLI を起こす側(SiteVantage)の試験は SiteVantage の設計書が持つ。
