<!-- detailed-design.md の分割パーツ(デスクトップアプリの編集。1. ファイル構成 1.8.〜1.10.・1.37.(core の読むだけの入口)/ 2. データ 2.11.〜2.12. / 3. I/F 3.12.〜3.16. / 4. プログラム 4.26.〜4.29. / 5. 処理フロー 5.19.〜5.27.)。目次: ../detailed-design.md -->

### 1.8. 編集で足すファイル

閲覧の構成(§1.5)に、レンダラの編集の判定 `renderer/edit/` と、Electron の外の Node のプロセス(書き出しの CLI・マスクのヘルパー)を起こして話す口を足す。sharp を辿る処理(重ね表示・数え上げ・プレビュー・書き出し・出力先の検査)はアプリのプロセスでは動かさず、CLI 側(`packages/cli`)に置く(機能設計 §4.17)。

```
packages/core/src/
  geometry.ts            Node に依存しない入口(§1.9)
  mask/normalize.ts      ボリュームと 2D マスクの正規化(plan.ts の planVolume・planMask2d を移す)
  mask/settings.ts       EXPORT_DEFAULTS・resolveExportSettings・STRENGTH_DEG_MAX(plan.ts・schema.ts から移す)
  mask/pano-session.ts   PanoramaMaskSession(§3.12)
  mask/service-protocol.ts  mask-service の行の型(型だけ。§3.5.2)
packages/cli/src/
  mask-service/  service.ts(MaskService。行の読み書きと振り分け)・worker.ts(MaskServiceWorker)・worker-entry.ts(§4.11.1)
  output/        progress-json.ts(--progress-json の行の書き手。§3.5.1)
packages/bundle-editor-app/src/
  shared/    edit-keys.ts(volumeShapeKey・2D マスクの対象と地点の鍵の対応)・export-lines.ts(--progress-json の行の読み手)
  main/      node-locator.ts(NodeLocator)・export-host.ts(ExportHost)・export-cleanup.ts・progress-throttle.ts
  reader/    mask-service-host.ts(MaskServiceHost)・hit-ledger.ts(HitLedger)・hit-counter.ts
  renderer/edit/      mask-ops.ts・edit-history.ts・placement.ts・handles.ts・edit-look.ts・mask-list.ts・export-form.ts・pano-mask-raster.ts
  renderer/services/  edit-store.service.ts・overlay.service.ts・hit-count.service.ts・preview.service.ts・export-session.service.ts・edit-ports.ts
  renderer/view/      edit-layer.ts・edit-icons.ts・overlay-layer.ts・edit-pointer.ts・point-pick.ts・highlight.worker.ts・highlight-core.ts
  renderer/app/       edit-toolbar.ts・mask-list-panel.ts・mask-attributes.ts・export-dialog.ts・edit-view-ref.ts
```

- 依存の向き(§1.5 を改める): core の公開 API(`@bundle-editor/core`)と読むだけの入口(`@bundle-editor/core/read`。§1.37)を import するのは `reader/` だけ。幾何の入口(`@bundle-editor/core/geometry`)は `shared/`・`renderer/`・`reader/` が import してよい。`main/` はどちらも import しない(`import type` も含めて)。アプリは CLI のコードを import しない(CLI はプロセスとして起こすだけ)。
- 不変条件: `reader/` は公開 API のうち sharp を辿る口(`PanoramaMaskSession`・`checkExportOutput`・`exportBundle`)を呼ばない。Electron の中で sharp を読み込むと Linux で落ちるため(機能設計 §1.5)。
- `--progress-json` の行の型は CLI の書き手とアプリの読み手(`shared/export-lines.ts`)に 1 つずつ持つ(メインが core を import しないため)。食い違いは単体試験で書き手の出力を読み手に通して見る。mask-service の行の型は core の 1 か所に置く(読み取りプロセスは core を import できる)。
- `renderer/edit/` は Angular・DOM・three に依存しない純粋な判定と値の操作だけを置き、vitest で試す。three の数学のクラスを要る判定(当たり・カメラ)は `view/` の純粋なクラスに置く(§1.5 と同じ規則)。
- ビルド(`scripts/build.ts`)は esbuild の前に CLI を `tsc -b` でビルドし、アプリは `packages/cli/dist/main.js` を起こす(束を足さない。worker は `dist` の隣のファイルを開くので tsc の出力のまま動く)。
- `renderer/services/edit-ports.ts` は編集のサービスがプロセスの外と話す口(マスクの op の要求・書き出しの口)を 1 つにまとめる。本物は `ReaderClient` と preload へつなぎ、「使えない」を返す口も残して試験と口の無い間の既定に使う(サービスが `ReaderClient`・`window` を直に触らず、試験で差し替えられるため)。
- `renderer/app/edit-view-ref.ts` は部品(一覧・属性・道具の列)からビューの制御(`Viewport` が作った `ViewController`)へ届く口。部品はビューを直に持たない。
- ハンドルの式は mmview2 の `pc-hide-volume/` から `renderer/edit/handles.ts` に写す。自己交差の判定だけは写さず core の `isSelfIntersecting` を使う(書き出しと同じ判定にするため)。

### 1.9. core の幾何の入口

`packages/core/src/geometry.ts` を入口にし、`package.json` の `exports` に `"./geometry"` を足す(公開 API の `"."` は変えない)。機能設計 §3.15 の 4 つの口(方向と画素・ボリュームの判定・2D マスクの形・座標の変換)に、レンダラが 2 か所目を持たずに済むよう書き出し設定の既定値とレポートの置き場の名前を足して出す。出す値の集合の正は `geometry.ts` で、単体試験が完全一致で固定する(足すときは設計とあわせて直す)。

- 型は `export type` で出す。`project/schema.ts` は zod を値で読むので、型だけを辿らせる。
- 不変条件: 入口から値の import(`import type`・`export type` を除く)で辿れるモジュールは `node:` で始まる指定子・`sharp`・`yauzl`・`zod`・`fast-png` を import しない。単体試験は入口から import の指定子を辿って確かめる(ビルドの成否に頼らない。束ねる側が差し替えて通ってしまうため)。
- 解決の設定: レンダラは `tsconfig.renderer.json` の `paths` で、`reader` は esbuild の `alias` で、試験はルートの `vitest.config.ts` の `alias` で、どれも `packages/core/src/geometry.ts` へ向ける。既存の `@bundle-editor/core` の別名は前方一致で部分パスまで掴み `index.ts/geometry` に化けるので、`@bundle-editor/core/geometry` の別名を先に(vitest は配列の先頭に)置き、完全一致で引く。
- 移す関数は移す前と同じ値を返す(移した先を元のモジュールが import する)。
- SiteVantage(`packages/app`)もこの入口を使う(統合の手順 2。2026-11-29)。写して持っていた式をやめるために、面の番号 `FACE`・画素の折り返し `wrapEquirectPixel`・`wrapCubePixel`(`mask/projection.ts`)と、.nvr の型ごとのエントリ数 `NVR_ENTRY_COUNT`(`nvr/layout.ts`)を入口に足した。SiteVantage は別名ではなく相対パスで読み、読む口を `packages/app/src/shared/be-core.ts` の 1 ファイルにまとめる(SiteVantage の詳細設計 §15.13)。
- サイト地図の四分木 `parseQuadtree`(型 `QuadNode`・`SiteMapInfo`)を入口に足した(統合の手順 3。2026-11-29)。本体を `packages/bundle-editor-app/src/shared/site-map.ts` から core の `site/quadtree.ts`(何も import しない純粋なファイル)へ移し、入口はそこからだけ出す(`site/site-map.ts` を経由しない。§1.37)。アプリの `shared/site-map.ts` はこの入口の再 export になる。

### 1.10. `shared/pano-geometry.ts` の置き換え

閲覧(03)で `shared/pano-geometry.ts` に持った機能設計 §3.9 の式を、§1.9 の入口の再 export に替える。ファイルと関数名は残し、閲覧のコードの import は書き換えない。

- 再 export に替えるのは §3.9 の式(方向と画素の往復・四元数の回転・段の数)。残すのは区画の割り当てと視野の区画・深度を引く位置・ベクトルの補助で、これらはアプリの表示の都合だけを持つ(逆回転は core の `rotateByQuat` に共役を渡す)。
- 依存の検査の規則は §1.8 の向き: `shared/` は `./` と `@bundle-editor/core/geometry` だけ、`@bundle-editor/core` は `reader` だけ、`main` は core のどちらの入口も指さない。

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
- 解決の設定は §1.9 と同じ仕組みで、アプリの `tsconfig.node.json`・`tsconfig.test.json`、ルートの `tsconfig.test.json`、`vitest.config.ts`、`scripts/build.ts` に足す。レンダラ(`tsconfig.renderer.json`)には足さない(Node に依る口を読まない)。
- `site/` は `reader/site-model.ts`・`site-map.ts`・`map-assets.ts` と `shared/site-map.ts` の本体を移したもので、読み方(§2.9)は変えない。`SiteModelFloor.buildingName` だけを足した: 親の `BUILDING` の名前で、建物が 1 つでも持つ(`floor.building` は今のまま、2 つ以上のときだけ)。SiteVantage が階の親の建物を出すのに使う。
- core はアプリの警告の型を返さず、読めなかったエントリ名を `readSiteModel` は `unreadable`(null か 1 つ)、`readSiteMaps` は `unreadable[]` で返す。アプリの 3 ファイルは `@bundle-editor/core/read` を包み、今の名前と戻りの型(`SummaryFloor`・`ProtocolError`)を保つ。アプリの型と誤りのコードに依る `SiteMapStore`・`siteMapCacheSize`・`loadSiteMapEntries`・`readMapYaml`・`readMapAssets` はアプリに残す。
- アプリの試験(`test/reader/site-model.test.ts`・`site-map.test.ts`・`map-assets.test.ts`・`test/shared/site-map.test.ts`)は書き換えずに通す。core へ移すのは統合の手順 5。
- SiteVantage は相対パスで読み、口を `packages/app/src/main/bundle/reader/be-read.ts` の 1 ファイルにまとめる(SiteVantage の詳細設計 §72.2)。

### 2.11. 編集の状態

正はプロジェクトの値で、閲覧の `ProjectStore.value` がそのまま持つ(機能設計 §4.18)。編集の状態はその外に `EditStore` が持つ。

| 持ち主 | 値 | 保存 |
|---|---|---|
| `ProjectStore` | プロジェクトの値(`.mask.json` と同じ形)・保存した時点の文字列・未保存の印 | する(値) |
| `EditStore` | 道具・選択(マスクの id と多角形の頂点の番号)・下書き(置いている途中の頂点、ドラッグ中の形)・知らせの行・強調とプレビューの ON / OFF | しない |
| `EditHistory` | 操作ごとの前後の `{ volumes, masks2d }`・今の位置 | しない |

- 値の操作(`renderer/edit/mask-ops.ts`)は値を書き換えず新しい値を返す。変わらないマスクと `source`・`export` は同じ参照のまま渡し、オブジェクトのキーの順と知らない項目を保つ。未保存の印は文字列の比較(§4.22)なので、キーの順が変わると中身が同じでも印が立つため。
- 履歴の前後は `volumes`・`masks2d` の配列の参照で持つ(写さない。値を書き換えないので参照で足りる)。取り消しは `{ ...value, volumes: before.volumes, masks2d: before.masks2d }` を入れる。これで保存した時点に戻ると文字列が一致して印が下りる。
- 丸め(座標と高さ 0.001 m、角度 1° / 15°)と下限は、確定の時点(離した・属性の確定)で `mask-ops.ts` が当てる。ドラッグ中の下書きにも同じ関数を当てて描く(離した時に形が跳ねないため)。
- 書き出し設定(`export`)は履歴の外で、アプリは書かない(開いた値をそのまま書き戻す)。

置いている途中(`EditStore.placing`)の型は `placement.ts` に置く。矩形は段階 `pressed`(押している)と `armed`(1 つ目の角を置き 2 回目を待つ)を持つ。

```mermaid
stateDiagram-v2
  [*] --> pressed: 押す
  pressed --> 置いた: ドラッグで離す(小さすぎない)
  pressed --> armed: クリックか小さすぎる
  armed --> armed: 小さすぎる・交わらない位置で離す
  armed --> 置いた: 離す(小さすぎない)
  pressed --> [*]: Esc・切り替え
  armed --> [*]: Esc・切り替え
```

- クリックの閾値 5 px は `placement.ts` の 1 つの定数を全道具で共有し、小さすぎるかは置き終えた形の下限(`rectVolumeShape`・`rectMask2dShape` が `null`)で見る。
- 置いている途中の見え方は状態に持たず、下書きとカーソルから毎回作る(§4.26)。

ボリュームの形の鍵 `volumeShapeKey`(`shared/edit-keys.ts`): 形(`shape` の型と数値)・`zBottom`・`zTop` と、解決した隠れの設定(`marginPx`・`toleranceM`)を決まった順で並べた文字列。名前・処理は含めない。数え上げの結果と見えの段の結果は、この鍵で引く(機能設計 §4.19・§4.20 の「形が変わったものだけを求め直す」)。両側が同じ関数で作る。マスクのヘルパーは鍵を作らず、読み取りプロセスが付けた鍵をそのまま使う。

### 2.12. 結果の持ち方(重ね表示・数え上げ・プレビュー)

| もの | 持つ所 | 鍵 | 捨てる時 |
|---|---|---|---|
| 深度と段の大きさ(`PanoramaMaskSession`) | マスクのヘルパーの worker ごと | 地点の鍵 | 急ぐ worker は今の地点だけ、後回しの worker は最近の 16 地点 |
| 見えの段の結果 | 急ぐ worker のセッションの中 | `volumeShapeKey` + 精密 / 粗い | 地点を替えた時 |
| 当たり(数え上げ) | 読み取りプロセスの `HitLedger` | (地点の鍵, `volumeShapeKey`) → 当たった / 当たらない / 読めない | 読み取りプロセスを替えた時(bundle を開き直す) |
| 数えた結果の表示 | `HitCountService` | `volumeShapeKey` → 数えた数・全数・写る地点の集合 | 鍵がどのボリュームにも使われなくなった時 |
| 重ね表示の区分 | `OverlayService` | 地点・世代 | 地点を替えた時・新しい世代が届いた時 |
| プレビューのタイル | `PreviewService` | 地点・世代 | OFF・地点の移動・bundle を閉じた時 |

- どれもメモリの中だけに持ち、ファイルに書かない(機能設計 §4.25)。
- 当たりを読み取りプロセスに持つのは、ヘルパーを起こし直しても数え終えた分を失わないため(機能設計 §4.20)。ヘルパーの中の表(深度・見え)は起こし直すと空から作り直す。
- 数え上げを止めて(書き出し中・要求の差し替え・ヘルパーの起こし直し)もう一度頼むと、`HitLedger` に無い組だけを数えるので、変わらないボリュームは数え終えた所から続く。

### 3.12. core の公開 API に足すもの(編集)

| 名前 | 責務 |
|---|---|
| `PanoramaMaskSession.open(bytes, format, entry, pose)` | §5.9 の手順 1 と §4.13 の仮定まで。`pose` は地点のサイト座標の姿勢(`sitePosition`・`siteQuaternion`。書き出しの仕事と同じ値)で、当たりと見えを求めるのに使う。失敗は書き出しと同じコード |
| `session.overlay(volumes, occlusion, { level, coarse })` | 機能設計 §3.16 の重ね表示の口。ボリュームごとに、指定の段の画素の区分(0 当たらない・1 当たって見えている・2 当たって隠れる)を当たる範囲を囲む矩形の中だけ返す |
| `session.hits(volumes, occlusion)` | 当たりの数え上げの口。当たったボリュームの id と、診断として調べたタイルの数(`examinedTiles`)を返す |
| `session.preview(volumes, masks2d, settings, { signal })` | プレビューの口。最上段の変わったタイルを返す |
| `checkExportOutput({ input, project, output })` | 書き出しの前の出力先の検査。`checkOutput` を上書きの指定ありで呼び、同じファイル・親フォルダが無いは書き出しと同じコードで投げる。返すのは出力とレポートのパスと、既にあるもの(`bundle` / `report`) |
| `exportBundle` の `onCommitted` | 出力の bundle・レポートを一時ファイルから改名した直後に `{ kind: 'bundle' \| 'report', path }` で呼ぶ(任意。CLI の `renamed` の行の出どころ。§3.5.1) |

- これらの口(`onCommitted` を除く)を呼ぶのは CLI の `mask-service` だけ(§1.8 の不変条件)。
- `volumes`・`masks2d` は正規化済み(`normalizeVolume`・`normalizeMask2d`。形だけが要る所は `normalizeMask2dShape`)で受ける。重ね表示・数え上げは処理を見ず、プレビューは各々の処理で当て「無し」を除く(§3.16)。
- 3 段の分け方: `pano-mask.ts` の本体を見え・対象・ぼかしの 3 つの関数に切り出し、`maskPanoramaWith` はそれを続けて呼ぶ。書き出しの出力は変えない(既存の `nvrMask` の単体試験とバイト一致の試験が番人)。
- `overlay` の `coarse` は見えの段だけを最下段の画素で求める(区分を出す段は `level` で別に決める)。区分は対象の段と同じ判定(画素の中心の視線と、余裕で広げた後の見えの印)で、1 px の広げは入れない。正距円筒で ±180° をまたぐ範囲は継ぎ目で 2 つの矩形に分け、キューブは面ごとに矩形を返す。
- `hits` は対象の段の判定をタイルの順(書き出しと同じ)に行い、全ボリュームが当たった時点で打ち切る。`examinedTiles` は打ち切りを試験で観測するためだけに返す。対象を持った最初のタイルだけは書き出しと同じく復号して段の大きさの仮定を確かめるので、当たりはレポートの `panoramas[].volumes` と同じになる。
- `preview` は最上段のタイルだけを書き出しと同じ順と処理で作り、符号化し直して元と同じバイト列のタイルは返さない(§4.15)。返すタイルは書き出しの同じ番号のタイルとバイト一致する(ぼかしの縁はいつも元のタイルから引くので、下の段を処理しなくても変わらない)。`signal` はタイルの区切りごとに見て、中断なら `ABORTED`。

### 3.13. 読み取りプロセスの口に足すもの

型の正は `shared/protocol.ts`。マスクの op は `Scheduler` の列に入れず、`MaskServiceHost`(§4.28)へ回す(`priority` は `current` を付けるが使わない)。

| op | args → value |
|---|---|
| `maskOverlay` | 地点・ボリューム(プロジェクトの形)・隠れの設定(`export.occlusion`)・段・粗いか → 型・段の大きさ・ボリュームごとの矩形と区分(`Uint8Array`)・正規化できなかったボリュームの id |
| `maskPreview` | 地点・「無し」以外のボリューム・その地点の 2D マスク(どちらも処理の値を持つ)・書き出し設定(隠れ)→ 最上段の区画の番号・MIME・バイト列の配列 |
| `maskCount` | 全ボリューム・隠れの設定 → 値なし(数え終えたら応答) |
| `maskCheckOutput` | bundle・プロジェクトファイル・出力のパス → `checkExportOutput` の結果。使えないときは core のコードで失敗 |

- 差し替え: 着手前の前の `maskOverlay`・`maskPreview` はヘルパーが `ABORTED` で応答して捨て、走っている `maskPreview` は中断する。`maskCount` は新しいものが来たら前のものを `ABORTED` にする。読み取りプロセスは差し替えを判定せず、取り消しと応答を中継するだけ(判定を 1 か所に置くため)。
- 数え上げの進み具合は `{ t: 'countProgress', id, volumes: [{ key, done, total, found }] }` で送る(`key` は `volumeShapeKey`、`found` は新たに写ると分かった地点の鍵)。要求の最初の 1 通は `HitLedger` にある分を含む今の状態の全部、以後は地点を 1 つ数えるごとの差分。
- ヘルパーの状態は `{ t: 'maskService', state }` で送る。`state` は `unavailable`(Node が使えない。理由はメインから別に届く)・`starting`(起動中・起こし直し中)・`ready`・`stopped`(続けて止まって起こし直しをやめた)。レンダラは `ready` 以外の間は重ね表示・プレビューを求めず、`ready` に戻ったら今の地点の重ね表示を求め直す。
- 隠れの設定はレンダラが解決せずに渡し、ヘルパーの worker が `resolveExportSettings` で既定値を埋める(書き出しと同じ場所で埋める)。
- アプリのエラーコードに `MASK_SERVICE_UNAVAILABLE`(Node が使えない・`stopped` の後の要求)・`MASK_SERVICE_EXITED`(`maskCheckOutput` の途中でヘルパーが止まった。送り直さない。§4.28)を、警告コードに `MASK_PANO_UNREADABLE`(`pano` と原因の `code`。数え上げで読めなかった地点。1 地点 1 回)を足す。
- `maskOverlay`・`maskPreview` で地点の nvr が読めないときは、その要求を core のエラーのコードで失敗させる(レンダラはビューにその旨を出す。機能設計 §4.24)。
- メインと読み取りプロセスの間(`HostToReader`)は、`init` に `maskService` を足し(§3.15)、試験用の口(§5.27)としてヘルパーの pid を問う `maskServicePid`(応答も同じ `t`)と `killMaskService` を足す。`init` の `maskService` を省いたときは null と同じに扱う(マスクの op は `MASK_SERVICE_UNAVAILABLE`)。

### 3.14. preload の口に足すもの

型とチャネル名の正は `shared/bridge-api.ts`(チャネルは `be:export:` と `be:node:` で始める)。

| 口 | 向き | 内容 |
|---|---|---|
| `nodeStatus()` | invoke | `{ ok: true }` か `{ ok: false, reason: 'notFound' \| 'tooOld' \| 'unlaunchable', version?, path? }`。起動時の確かめ(§4.29)が済むまで待って返す |
| `exportOutputDialog(defaultPath)` | invoke | 保存のファイルダイアログ。パスか null |
| `exportConfirmOverwrite({ bundle, report })` | invoke | 既にあるファイルのパスを渡し、上書きの確認を出す。`true` / `false` |
| `exportStart({ input, project, output, force })` | invoke | `started` / `busy`(書き出し中)/ `unavailable`(Node が使えない) |
| `exportAbort()` | invoke | 中止を始める。書き出し中でなければ何もしない |
| `onExportEvent(listener)` | メイン → レンダラ | `progress`(段階・件数・エントリ名)・`warning`・`done`(出力とレポートのパス・所要時間)・`aborted`・`failed`(`{ code, params }`)。解除の関数を返す |

- 「書き出した bundle を開く」の未保存の確かめは、既存の `confirmUnsaved('openBundle')` を使う(種類を足さない)。
- 上書きの確認と「書き出しを中止して閉じますか」はメインが出す(文言はメインが辞書から引く。§3.9 と同じ)。出力先の検査はレンダラが読み取りプロセス経由で行い(§3.13)、メインは検査しない(core を import しないため)。
- `exportStart` の `input`・`project`・`output` はメインが絶対パスであることだけを確かめる。中身の検査は CLI が始めに行う(§5.25)。

### 3.15. メインと外の Node の口

メインと書き出しの CLI、読み取りプロセスとマスクのヘルパーは、どちらも子プロセスの標準入出力で話す(Electron の中の口は使わない)。行の形は CLI の側に書く。

| 組 | 起こす形 | 行の形 |
|---|---|---|
| メイン → 書き出しの CLI | `<node> <CLI の入口> export <bundle> --project <保存したプロジェクトファイル> -o <出力> --json --progress-json`、上書きを確認したときだけ `--force`。`--jobs`・`--work-dir` は渡さない | 標準エラーの行は §3.5.1、標準出力はレポートと同じ JSON(§3.6)、終了コードは §3.5 |
| 読み取りプロセス → マスクのヘルパー | `<node> <CLI の入口> mask-service <bundle>` | 標準入出力の行は §3.5.2 |

- `<node>` と `<CLI の入口>` はメインが起動時に決め(§4.29)、読み取りプロセスへは `init` の `maskService: { node, cliEntry } | null`(null は Node が使えない)で渡す。
- どちらも `child_process.spawn` で、シェルを通さず、`windowsHide: true`、標準入出力は 3 本ともパイプにする。環境変数は起こす側の `process.env` のままにし、malloc の環境変数は付けない(CLI の入口が付ける。機能設計 §4.22)。
- 終わりの判定は `close`(標準入出力が閉じ切った後)で行い、`exit` では行わない。`exit` の後にもパイプに読み残しがあり、標準出力の JSON と最後の行を取りこぼすため。
- 標準出力・標準エラーの行のうち JSON として読めないもの(Node 自身の警告など)は捨てる。1 行の長さに上限は置かない(重ね表示の区分は数 MB の行になる。§7)。
- 行の分け方(`shared/export-lines.ts` の `LineSplitter`): 改行を含まない塊は溜めるだけにし、改行を含む塊が来たときに溜めた分とつないで分ける。溜めた全体を塊ごとにつないで分け直さない(精密な重ね表示の応答は数十 MB の 1 行になり、分け直しの費用が塊の数に比例して膨らむため)。返す行は分け直す形と同じ。

### 3.16. 辞書に足すもの

- 名前空間 `edit`・`maskList`・`maskAttr`・`export` を足し、`confirm`・`appError`(`MASK_SERVICE_UNAVAILABLE`・`MASK_SERVICE_EXITED`・`EXPORT_PROCESS_EXITED`)・`appWarning`(`MASK_PANO_UNREADABLE`)に足す。書き出しの失敗は core のエラーの文言を使う(機能設計 §2.26)。
- Node が使えないときとヘルパーを止めたときの知らせ(機能設計 §2.27)は `edit` の中に置く(名前空間を足さない)。
- `EXPORT_PROCESS_EXITED` は `shared/protocol.ts` の appError のコードの集合(`APP_ERROR_KEYS`)に含め、読み取りプロセスが応答に使うコード(`APP_ERROR_CODES`)には含めない(読み取りプロセスは使わないため)。
- 「ボリューム N」は置いた時点の辞書の文言で値に書く(言語は ja 固定)。
- 足すのは `ja.json` だけ(アプリは ja 固定で、閲覧の辞書も ja だけ)。
- 値の札(機能設計 §2.19)の文言は `edit` に `dragHeight`・`dragRotation` を足す。数値は桁を整えた文字列で差し込む。

### 4.26. 編集の判定とサービス(renderer/edit・services)

| 名前 | 受け持ち |
|---|---|
| `mask-ops.ts` | 値の操作(足す・消す・形の置き換え・属性・多角形にする)、丸めと下限、次の既定の名前。§2.11 の不変条件はここだけが守る |
| `EditHistory` | 前後の組の列と位置(200 を超えたら古いものを捨てる) |
| `placement.ts` | 置く道具の状態(§2.11)。矩形の離した時の遷移、多角形の頂点の受け付けと拒む理由(自己交差・極・上限・小さすぎ)、置いている途中の図形 |
| `handles.ts` | ハンドルの並び・当たり(選択中のマスクだけ、頂点 → 中点 → 角 → 辺 → 回転 → 高さ → 本体の順。半径は回転だけ 18 px、ほかは 12 px)・ドラッグの式 |
| `edit-look.ts` | 機能設計 §2.19 の見た目の表(色・ハンドルの形と大きさ)と値の札。ビューの色と形はここからだけ引く |
| `mask-list.ts` | 一覧の項目・左の一覧の「● N」・移り方(ボリュームへのカメラの位置、2D マスクの中心の方向) |
| `export-form.ts` | ダイアログの初期値・強さの既定の切り替え・設定の書き込み・既定の出力先・進捗のエントリ名から表示名と番号を引く |
| `pano-mask-raster.ts` | 2D マスクの塗りの画素(core の `mask2dContains`)と輪郭の分割(緯度経度の直線を細かく分けた方向の列) |
| `EditStore` | §2.11 の編集の状態。操作を `mask-ops` で値にして `ProjectStore.setValue` と `EditHistory.push` を 1 か所で行う。書き出し中は操作を受けない(`readOnly`) |
| `OverlayService`・`HitCountService`・`PreviewService` | 重ね表示・数え上げ・プレビューの要求と結果(§5.22〜§5.24) |
| `ExportSession` | ダイアログの開閉・書き出しの状態(§4.29 の図)と状態の欄の行・Node とヘルパーの状態から書き出しを押せるか(§5.25) |

- ボリュームへ移るカメラの位置(機能設計 §2.22 の「画面の 6 割」): ボリュームの外接球(中心は柱の箱の中心、半径はその対角の半分)が、画面の縦と横のうち短い方の 6 割に収まる距離に置く。向きは今のカメラの向き(水平の向きと俯角)のまま、視線が球の中心を通る位置にする。
- 置いている途中の図形(`placement.ts`): 下書き・カーソルの平面の座標・最初の頂点までの画面の距離から、機能設計 §2.17 の見え方の表の行(点・閉じられる印・実線・破線・受け付けない位置)を平面の座標で返す。受け付けない位置は頂点を足す・閉じる時と同じ `polygonProblem` で見る。3D への持ち上げと 2D の辺の細分はビューが行う。
- 値の札(`edit-look.ts`): 高さのドラッグは底面・上面を、回転は `rotationDeg` を −180〜180 に畳んだ角度を、桁を整えた文字列で返し、ほかは無しを返す。

- 多角形の 2D マスクは、頂点を足す途中では自己交差だけを見て、極を囲むかは閉じる時点で拒む(core の検査は極を先に見るので、極を囲む並びの自己交差は途中では問わない)。
- `EditStore` の操作は、選択中のマスクが値から消えていれば(取り消しで消えた)選択を外す。選択は id で引くので、取り消しで戻ったマスクはまた選べる。
- キーは `AppShell` が受けて `EditStore` へ渡す(文字の入力欄(`textEntryFocused`。チェックボックス等は除く)にフォーカスがあるとき・書き出し中は渡さない)。
- 表示を切り替えたとき `AppShell` が道具を「選ぶ」へ戻すのは、切り替え後の表示の道具の列に無い道具(`toolFitsMode` が偽)だけとする。表示の変化を見る effect は「+ ボリューム」「+ 2D マスク」が道具を選んだ後に走るため、無条件に戻すと選んだ道具を打ち消す。

### 4.27. 編集のビュー(renderer/view)

- `EditLayer`: ボリュームの辺・面・ハンドル、2D マスクの輪郭、置いている途中の図形、回転の案内の円。点群の裏の判定は §4.43。
- 置いている途中の図形・ハンドル・案内の円は `transparent: true`・`depthTest: false` で描く。three は不透明の組を透明の組より先に描き(`renderOrder` は組の中の順だけ)、パノラマの面(`PanoNode`)は透明の組なので、不透明の線は上から塗られて消える。
- 辺と案内の円は examples の `LineSegments2` + `LineMaterial`(太さは px、破線は `dashed`)で描く。`resolution` は `beforeEachRender` で合わせ、破線の長さ(ワールドの単位)は作り直す時に 1 px あたりの長さで換算する。
- ハンドルと点は形ごとに 1 つの `Points` + `PointsMaterial`(`sizeAttenuation: false`、`size` は `iconSidePx`、`map` は `edit-icons.ts` の `NoColorSpace` の形)で描く。`Sprite` は px で一定に保つのに大きさを毎回求め直す必要があるので採らない。
- カーソルは `ViewController` の 1 か所で、回転のハンドル > マーカー > 既定の順に決める(別々に書くと互いに消し合う)。
- 値の札は `Viewport` が canvas に重ねた DOM に出し、`ViewController` が `EditViewDeps` の口で中身と位置を渡す(three で文字を描くと値ごとにテクスチャを作り直すため)。
- `OverlayLayer`: 区画と同じ割り当ての `CanvasTexture` を背景の球・立方体の内側に重ね、区分の矩形を塗り、区分の境目の画素を輪郭にする。2D マスクの塗りもこの層に描く(重ね表示と 2D マスクの塗りを書き出しと同じ画素の判定から作るため、three の図形では描かない)。層の位置は、描くたびにその直前にカメラの位置へ置く(04-05 §4.23 の `beforeEachRender`。次のフレームは求めないので、止まっている間は描かない)。
- `EditPointer`: ポインタの振り分けはハンドル → 置く道具 → 見回しの順。置く道具に回すのは左ボタンだけで、ほかのボタンは見回しへ回すが、既存の見回しが左ボタンだけを受けるので、矩形の道具の間に右ドラッグで見回すことはできない(見回しを広げない)。
  - 置いている途中(矩形の `armed`・多角形の 2 点目以降)はハンドルを見ずに置く道具へ回す(機能設計 §2.19 の振り分けは置き始めの規則)。矩形の離しにはクリックだったかを添える。
  - 押していない間の動きは `ViewController` がカーソルとして持ち、図形と載っているハンドルを作り直す。
- `point-pick.ts`: 床の点は今描いているノードだけから選ぶ(ノードの箱が押した画素の視線の円錐に交わるもの)。
- 点の強調: `highlight.worker.ts`(Angular の module worker。同じオリジンなので CSP の `script-src 'self'` で読める)が `highlight-core.ts` の判定を走らせる。返す点ごとの中かの印で、`CloudView` が色の属性を差し替える(元の色の配列は持ったまま戻す)。ノードは worker に持たせない(ノードの破棄と同期を取らずに済むため)。強調は Node を要らないので、Node が使えないときも動く。
- 強調の作り直しは、選択中のノードの中から描いている順に送り、古い世代の結果は捨てる。ドラッグの間は 200 ms おき(機能設計 §2.19)。

### 4.28. マスクのヘルパーの持ち方(reader)

`MaskServiceHost` が読み取りプロセスの中でマスクのヘルパー(CLI の `mask-service`)を 1 つまで持ち、次の状態で動く。

```mermaid
stateDiagram-v2
  [*] --> 使えない: init の maskService が null
  [*] --> 起動中: open が成功した
  起動中 --> 動作中: ready の行
  動作中 --> 起動中: 異常終了(続けて止まった回数が 2 未満)
  起動中 --> 起動中: 異常終了(続けて止まった回数が 2 未満)
  起動中 --> 止めた: 異常終了(続けて止まった回数が 2)
  動作中 --> 止めた: 異常終了(続けて止まった回数が 2)
  動作中 --> 終わり: shutdown
  起動中 --> 終わり: shutdown
```

- 起こす時機: `open` が成功した直後(閲覧の最初の表示と並べる。機能設計 §4.23 の 3 秒)。`ready` までに来た要求は控えて、`ready` で送る。
- 続けて止まった回数: 異常終了のたびに 1 足し、ヘルパーが要求に応答する(成功・失敗を問わない)たびに 0 に戻す。`ready` では戻さない。同じ要求で落ち続ける(起動はできるが特定の地点で落ちる)場合も 2 度で止めるため。
- 異常終了: 止める指示をしていない `close`。走っていた・控えていた `maskOverlay`・`maskPreview` は新しいヘルパーへ送り直し、`maskCount` は `HitLedger` から残りを組み直して送る。`maskCheckOutput` は送り直さず `MASK_SERVICE_EXITED` で応答する(書き出しを始めない。§4.29)。
- 止めた: 控えていた要求と以後の要求を `MASK_SERVICE_UNAVAILABLE` で応答する。bundle を開き直すと読み取りプロセスごと替わるので戻る(閲覧の op は影響を受けない)。
- 要求の id は読み取りプロセスが振り直してレンダラの id と対にする(起こし直すと id の空間が変わるため)。
- `HitLedger`(純粋)が当たりを持ち、`hit-counter.ts`(純粋)が数えの順を決める。数え直しの要るボリュームの集合について、各地点の「ボリュームの中心との水平の距離の最小」の昇順に並べ、地点ごとに数える鍵の組を作って `count` で送る。数えている途中で集合が変われば、前の `count` を取り消して残りを並べ直す。数えるのは nvr を持つ全地点(hidden を含む)。
- 読めない地点: `counted` の行が `error` を持てば、`HitLedger` にその地点を「読めない」と記し、`MASK_PANO_UNREADABLE` を 1 地点 1 回出す。読めない地点は全数から外さず、数えた数には入れる(終わりを確定させるため)。
- `shutdown`: ヘルパーの標準入力を閉じ、2 秒待って終わらなければ kill してから、作業領域を消して bundle を閉じる(§4.21 の順。ヘルパーが bundle を開いたまま Windows で残らないよう、読み取りプロセスより先に止める)。読み取りプロセスが異常終了したときは、ヘルパーは標準入力の終わりで自分で終わる(§3.5.2)。

### 4.29. 書き出しのホストと Node の確かめ(main)

`ExportHost` は書き出しの CLI を 1 つまで持ち、次の状態で動く。レンダラの `ExportSession` の状態(図の後)と組で読む。

```mermaid
stateDiagram-v2
  [*] --> 無し
  無し --> 書き出し中: exportStart(CLI を起こす)
  書き出し中 --> 無し: 終了コード 0(done)・2(failed)・130(aborted)
  書き出し中 --> 中止中: exportAbort・閉じるで中止を選んだ(標準入力を閉じる)
  中止中 --> 無し: 終了コード 130(aborted)・0(done)・2(failed)
  書き出し中 --> 後片付け: 起こせない(spawn の error)・ほかの終了コード・シグナルでの終了
  中止中 --> 後片付け: 10 秒たっても終わらない(kill)・ほかの終了コード・シグナルでの終了
  後片付け --> 無し: 片付け終えて failed(EXPORT_PROCESS_EXITED)か aborted(中止中から来たとき)を知らせる
```

```mermaid
stateDiagram-v2
  [*] --> なし
  なし --> 検査中: 保存して書き出す(保存の後に maskCheckOutput)
  検査中 --> ダイアログ: 出力先が使えない(理由を出す)・上書きを断った
  検査中 --> 失敗した: ヘルパーが止まった(MASK_SERVICE_EXITED・MASK_SERVICE_UNAVAILABLE)
  検査中 --> 書き出し中: exportStart が started
  書き出し中 --> 中止しています: 中止
  書き出し中 --> 終わった: done
  書き出し中 --> 失敗した: failed
  中止しています --> 中止した: aborted
  中止しています --> 終わった: done(中止より先に書き終えた)
  中止しています --> 失敗した: failed
```

- 検査中に止まったときは書き出しを始めないので、出力は作られない。CLI が自分の検査(§5.25)の途中で止まったときは `ExportHost` の後片付けを通って `failed` になる(まだ何も作っていないので消すものは無い)。
- `progress` は `ProgressThrottle` で 100 ms に 1 回までにまとめ、終わりを知らせる前に保留中の最後のものを必ず送る。`done` のレポートのパスは `renamed`(`report`)の行から取る。`done` の所要時間は標準出力の JSON(レポートと同じ形)の値を正とし、`result` の行は最大 RSS と所要時間の記録(試験用の口)に使う。2 で `error` の行が無ければ(引数の誤りなど)`EXPORT_PROCESS_EXITED` にする。
- 後片付け(kill の後・異常終了の後): 出力先のフォルダと OS の一時フォルダの直下から、名前に CLI の pid を持つ `.partial` のファイルと `bundle-editor-<pid>-` で始まる作業領域を消し(CLI の `removeLeftoversSync` と同じ規則)、続けて `renamed` の行で知らされたパスを消す。規則は `export-cleanup.ts` に値で持ち、単体試験で CLI の `removeLeftoversSync` と同じ結果になることを見る。pid は spawn の時点で控える(execve し直しても変わらない)。
- メインが消すのは CLI が自分で片付けられなかった経路(kill・異常終了)だけ。終了コード 2・130 では CLI が片付け済み。
- 閉じる: `CloseGuard` は書き出し中なら先に「書き出しを中止して閉じますか」を訊き、中止を選べば `ExportHost` が無しに戻るのを待ってから未保存の確認へ進む。`before-quit` でも中止して後片付けを終えてから進める。メインが落ちたときは CLI の標準入力が閉じ、CLI が自分で中断して後片付けをする。
- 前回の残り: 起動時の掃除(§2.10)に、OS の一時フォルダの `bundle-editor-<pid>-*`(CLI の作業領域)のうち pid が生きていないものを足す。アプリと CLI の両方が落ちたときの残りを消すため。

`NodeLocator` は起動時に 1 度だけ Node を確かめる(機能設計 §4.27)。

- 見つけ方: `BUNDLE_EDITOR_NODE` があればそのパスだけを見る(在るファイルでなければ `unlaunchable`)。次に配布物から起こしたときだけ同梱の Node を見る(§4.31)。無ければ `PATH` を順に探す(win32 では `PATHEXT` の拡張子を付ける)。無ければ `notFound`。シェルの `which`・`where` は使わない(シェルを通さず、OS で振る舞いを変えないため)。
- 版の確かめ: `--version` で起こし(5 秒で打ち切る)、22.18 以上なら使う。起こせない・時間切れ・読めないは `unlaunchable`、22.18 未満は `tooOld`。
- CLI の入口: `app.getAppPath()` から `../cli/dist/main.js` を引き、無ければ `unlaunchable` とそのパスにする。配布物でも同じ相対位置に置く(§2.13)。
- `ReaderHost.start` と `nodeStatus()` は確かめの終わりを待つ。

### 5.19. 置く・直す

1. 置く道具は `placement` が頂点を受け、受け付けないときは理由を知らせの行に出す。点群表示の最初の頂点で床の点が無ければ始めない。置き終えたら `EditStore` が値と履歴に 1 度に入れ、選択中にする。
   - 矩形は下書きが無ければ押した時に `pressed` で始め、`armed` なら始め直さない。動き(ホバーを含む)で対角を追い、離したら §2.11 の遷移に従う。
   - 多角形は閉じ方(最初の頂点のクリック・ダブルクリック・Enter)によらず `EditStore` が閉じた時点で足す。3D は下書きが持つ始めの床の高さ、2D はビューが `attachEdit` でつなぐ口(`setMask2dTarget`)が返す今の地点を対象にする(口が無い・地点が無いときは足さない)。ビューは閉じた点列を受けて足し直さない(Enter はビューを通らず、床の高さは下書きを捨てた後には読めないため)。
2. ハンドルを押したら押した時点の形を下書きに写し、ドラッグの間は下書きだけを作り直す(値と履歴に触らない)。
   - 高さ・回転のドラッグの間は値の札を、回転は案内の円も、下書きに合わせて描き直す。
   - 押した位置(底面の水平面との交点・視線の [緯度, 経度])を使うのは高さ以外のハンドルだけ(`needsPressPoint`)。高さのハンドルは鉛直線の上で決めるので、上面のハンドルが水平線より上にあって視線が底面の水平面と交わらなくても掴める。
3. 離したら、下書きの結果が下限で止まった形・丸めた形になっているかを見て値へ書き込み、`push` する。多角形が自己交差なら押した時点の形へ戻して知らせる(履歴に入れない)。Esc は押した時点の形へ戻すだけ。
4. 属性の確定は `mask-ops` の属性の操作 1 回を `push` する。高さの差が 0.01 m に満たない値と空の名前は値を変えずに入力欄を元に戻す。
5. 置いている途中の描き直し: 下書きかカーソルが変わるたびに図形を作り直し、3D は床の高さへ、2D は `splitEdge` で細分して `maskPoint` で持ち上げる(置き終えた輪郭と同じ線にするため)。

- 境界: 動かさずに離したドラッグは履歴に入れず、中点のハンドルなら頂点も足さない。
- 境界: カーソルが平面の座標に直せないとき、多角形は仮の辺・戻る辺を描かず、矩形は対角を最後に直せた位置のままにする。

### 5.20. 取り消し・やり直し

1. `EditHistory.undo` が前の `{ volumes, masks2d }` を返し、`EditStore` が値に入れて `setValue` する(`export` は今の値のまま)。
2. 前後で参照の変わったマスクの id のうち、操作の後に値にある最初のものを選択中にする。無ければ選択を外す。
3. 置いている途中・ドラッグ中の取り消しは、先に途中のものを捨ててから行う。

- `clear` は `BundleSession` の開く・`ProjectStore` の開く・新規から呼ぶ(保存からは呼ばない)。

### 5.21. 保存と未保存(編集の追加)

- 確かめる操作(機能設計 §2.25)は閲覧の `confirmUnsaved` の流れ(§5.11・§5.17)を使い、その前に `EditStore.cancelPending()` で途中のものを捨てる。開き直しでは `EditStore` を既定へ戻す。

### 5.22. 重ね表示

1. パノラマ表示でヘルパーが `ready` のとき、最下段の表示を始めた後(地点の移動の後)と、ボリュームの形・高さ・パノラマへの処理が変わった時に、精密(`level` 2・`coarse` 偽)で `maskOverlay` を送る。世代を 1 つ進める。
2. ドラッグの間は 100 ms おきに、応答待ちでなければ、下書きを入れたボリュームの一覧で粗い(`level` 0・`coarse` 真)要求を送る。自己交差の下書きは送らない(前の区分を残す)。
3. 応答の世代が最新でなければ捨てる。`ABORTED` は無視する。core のエラーはビューにその旨を出して層を消す。`MASK_SERVICE_UNAVAILABLE` は層を消すだけ(知らせは状態の欄。機能設計 §2.27)。
4. 区分を `OverlayLayer` に渡して描き直す。

- 境界: 正規化できなかったボリューム(応答の id)は描かない。パノラマへの処理が「無し」のボリュームも同じ要求に含め、描き方だけを変える(機能設計 §2.21)。
- ヘルパーが `starting` に入ったら層を消し、`ready` に戻ったら手順 1 を行う。
- 地点を表示している間にマスクの値が無くなった(閉じている途中など)ときは、要求を送らず、層と知らせも変えない。求め直しの鍵も捨てないので、同じ形の値に戻っても送らず、形が変わった時に手順 1 を行う。
- 手順 3 のビューの知らせ(`edit.overlayFailed`)は、パノラマ表示の間だけ地点の表示の失敗の次の順位で出す。消すのは、次の応答が届いた時・地点を移った時・点群表示へ切り替えた時・bundle を閉じた時。前の地点の失敗を新しい地点に残さないため。

### 5.23. 数え上げ

1. 契機(機能設計 §4.20)のたびに 0.5 秒の待ちを張り直し、満了で全ボリュームと隠れの設定で `maskCount` を送る(前の要求は取り消す)。
2. `countProgress` を受けて、鍵ごとに数えた数・全数・写る地点を足していく。一覧・属性・左の一覧の印は、ボリュームの今の鍵で結果を引いて描く。
3. 書き出しが始まったら要求を取り消し、終わったら(終わった・中止・失敗のどれでも)同じ一覧でもう一度送る。読み取りプロセスの `HitLedger` にある分は数え直さない。

- 削除では送らない(結果を引かなくなるだけ)。名前・処理の変更は鍵が変わらないので送らない。
- ヘルパーが `unavailable`・`stopped` のときは送らず、一覧の効く範囲を「—」、属性の写るパノラマを「数えられません」にする(機能設計 §2.27)。`starting` の間は送った要求を読み取りプロセスが控えるので、レンダラは何もしない。

### 5.24. プレビュー

1. ON の間、契機(機能設計 §2.21)ごとに世代を進め、今の地点の「無し」以外のボリューム・その地点を対象にする 2D マスク(対象の照合は `shared/edit-keys.ts`)・今の書き出し設定(隠れ)で `maskPreview` を送る。ドラッグの間は送らない。
2. 届いたタイルを `createImageBitmap` で復号し、`PanoView` の最上段の区画へ差し替える(読んでいない区画にも貼る)。前の差し替えのうち今回に無い区画は元のタイルへ戻す。
3. OFF・地点の移動・bundle を閉じる時は要求を取り消し、差し替えをすべて元へ戻す(元のタイルが無い最上段の区画は外す)。
4. core のエラーはビューにその旨を出す(`edit.previewFailed`。機能設計 §4.24)。出すのはパノラマ表示の間だけで、順位は重ね表示の知らせの次。`ABORTED`・`MASK_SERVICE_UNAVAILABLE` は出さない(前のプレビューを残す)。次の応答が届いた時と、手順 3 の OFF・地点の移動・bundle を閉じる時に消す(古い失敗を残さないため)。

- 作っている途中でヘルパーが止まったときは、読み取りプロセスが新しいヘルパーへ同じ要求を送り直す(§4.28)。レンダラは応答まで前のプレビューを残す。
- 応答の区画の番号は `edit-ports.ts` の `readerMaskRequests` が、データセットの型で決まる最上段の始まり(§2.3)を足して nvr の画像の番号へ直す(要約に地点が無いときは正距円筒の始まり)。

### 5.25. 書き出し(開始・進捗・終わり)

1. 「書き出す」で `export-form` が設定を値の `export` に書き込み(履歴の外。設定を変えていなければ書き込まない。§4.26)、未保存か新規なら `ProjectStore.save()` する。失敗したらダイアログに理由を出して止める。
2. `ExportSession` を検査中にし、`maskCheckOutput` に bundle・保存したプロジェクトファイル・出力のパスを渡す。core のコードの失敗はダイアログに理由を出して戻る。`MASK_SERVICE_EXITED`・`MASK_SERVICE_UNAVAILABLE` はダイアログを閉じて失敗した(出力なし)にする。
3. 既にあるもの(`bundle` / `report`)があれば `exportConfirmOverwrite` を呼び、断ればダイアログに戻る。
4. `exportStart` に 3 つのパスと `force`(確認して上書きにしたときだけ真)を渡す。`started` でダイアログを閉じ、書き出し中にする(`EditStore.readOnly` が立ち、数え上げを取り消す)。`busy`・`unavailable` はダイアログにその理由を出し、編集できる状態のまま(`readOnly` を立てない)。
5. CLI も始めに同じ検査を行う(検査と開始の間にファイルができたときは、CLI が `OUTPUT_EXISTS` で 2 を返し、失敗した になる)。
6. 「書き出した bundle を開く」は、`ExportSession` の終わった値の出力のパスで、閲覧の bundle を開く流れ(§5.11)のファイルダイアログを省いた入口を呼ぶ。

- 書き出しのボタンは、bundle を開いていて、書き出し中でなく、`nodeStatus` が `ok` で、ヘルパーが `ready` のときだけ押せる(機能設計 §2.26)。

### 5.26. 中止・異常終了・閉じる

- 中止の後に `done` が先に来たら終わった表示にする(中止より先に書き終えた。出力は残る)。
- 異常終了・中止の 10 秒超えは、メインが後片付け(§4.29)を終えてから前者は `failed`(`EXPORT_PROCESS_EXITED`)、後者は `aborted` を送る。
- 書き出し中の読み取りプロセスの異常終了では書き出しに触らず、状態の欄の書き出しの行も残す(行は `ExportSession` が持ち、`BundleSession` の片付けの対象にしない)。ヘルパーは標準入力の終わりで自分で終わる。

### 5.27. 単体試験の合成データと試験用の口(編集)

- core: `PanoramaMaskSession` は §5.7 の合成 nvr(正距円筒・キューブ)と壁の深度を持つ `sceneDepth` で試し、当たり・タイル・区分が書き出し(`maskPanorama`)の結果と一致することと、打ち切りが効くことを見る。
- CLI: `--progress-json` と `mask-service` は、合成の bundle を使い、CLI の関数を標準入出力の受け手を差し替えて呼ぶ(§3.5.1・§3.5.2)。標準入力の終わりは差し替えた入力の口を閉じて起こす。
- アプリ: `ExportHost`・`MaskServiceHost` は `spawn` を、`NodeLocator` は環境変数・ファイルの有無・`--version` の起こし方を差し替えて試す。CLI そのものを起こす結合は機能試験で見る。
- 試験用の口(`main/test-hooks.ts`)に、書き出しの CLI とマスクのヘルパーの pid と kill の口、最後の `result` の行の最大 RSS を読む口を足す(機能試験で異常終了・起こし直し・AC-31 のメモリを見るため)。
