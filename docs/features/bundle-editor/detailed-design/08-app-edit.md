<!-- detailed-design.md の分割パーツ(デスクトップアプリの編集。1. ファイル構成 1.8.〜1.10. / 2. データ 2.11.〜2.12. / 3. I/F 3.12.〜3.16. / 4. プログラム 4.26.〜4.29. / 5. 処理フロー 5.19.〜5.27.)。目次: ../detailed-design.md -->

### 1.8. 編集で足すファイル

閲覧の構成(§1.5)に、書き出しプロセスのフォルダ `exporter/` と、レンダラの編集の判定 `renderer/edit/` を足す。足すファイルは次のとおり(既存のファイルへの追記は各節で述べる)。

```
packages/core/src/
  geometry.ts            Node に依存しない入口(§1.9)
  mask/normalize.ts      ボリュームと 2D マスクの正規化(plan.ts の planVolume・planMask2d を移す)
  mask/settings.ts       EXPORT_DEFAULTS・resolveExportSettings・STRENGTH_DEG_MAX(plan.ts・schema.ts から移す)
  mask/pano-session.ts   PanoramaMaskSession(§3.12)
packages/app/src/
  shared/    edit-keys.ts(volumeShapeKey・mask2d の対象と地点の鍵の対応)・export-protocol.ts(§3.15)・child-env.ts(§4.29)
  main/      export-host.ts(ExportHost・書き出しの後片付け)・progress-throttle.ts
  exporter/  exporter-entry.ts(parentPort の配線)・exporter-service.ts(ExporterService)
  reader/    mask-workers.ts(MaskWorkers)・mask-worker-entry.ts・mask-worker.ts(MaskWorkerService)・hit-counter.ts・mask-worker-protocol.ts
  renderer/edit/      mask-ops.ts・edit-history.ts・placement.ts・handles.ts・mask-list.ts・export-form.ts・pano-mask-raster.ts
  renderer/services/  edit-store.service.ts・overlay.service.ts・hit-count.service.ts・preview.service.ts・export-session.service.ts
  renderer/view/      edit-layer.ts・overlay-layer.ts・edit-pointer.ts・point-pick.ts・highlight.worker.ts・highlight-core.ts
  renderer/app/       edit-toolbar.ts・mask-list-panel.ts・mask-attributes.ts・export-dialog.ts
```

- 依存の向き(§1.5 を改める): core の公開 API(`@bundle-editor/core`)を import するのは `reader/` と `exporter/` だけ。幾何の入口(`@bundle-editor/core/geometry`)は `shared/`・`renderer/`・`reader/` が import してよい。`main/` はどちらも import しない(書き出しの判定は書き出しプロセスに行わせる。§4.29)。`exporter/` は `main/`・`reader/`・`renderer/` と互いに import しない。
- `renderer/edit/` は Angular・DOM・three に依存しない純粋な判定と値の操作だけを置き、vitest で試す。three の数学のクラスを要る判定(当たり・カメラ)は `view/` の純粋なクラスに置く(§1.5 と同じ規則)。
- ビルド(`scripts/build.ts`)に 3 つの束を足す: `dist/exporter/exporter.mjs`(`exporter-entry.ts`)、`dist/exporter/worker-entry.js`(core の `workers/worker-entry.ts`)、`dist/reader/mask-worker.mjs`(`mask-worker-entry.ts`)。core の `ThreadPool` は自分のモジュールの URL の隣の `worker-entry.js` を開く(`resolveWorkerEntry`)ので、プールを束ねた `exporter.mjs` と同じフォルダに置けばそのまま解決できる(アプリの `package.json` は `"type": "module"` なので `.js` は ESM で読まれる)。
- 置き方の UI は mmview2 の `pc-hide-volume/` のうち、変形の純関数(`pc-hide-volume-transform.ts`)とギズモの当たり・ドラッグの式を `renderer/edit/handles.ts` に写す。自己交差の判定だけは写さず core の `isSelfIntersecting` を使う(書き出しと同じ判定にするため)。

### 1.9. core の幾何の入口

`packages/core/src/geometry.ts` を入口にし、`package.json` の `exports` に `"./geometry"` を足す(公開 API の `"."` は変えない)。機能設計 §3.15 の 4 つの口に、レンダラが 2 か所目を持たずに済むよう書き出し設定の既定値とレポートの置き場の名前を足して出す。

| 口 | 出すもの(元のモジュール) |
|---|---|
| 方向と画素 | `mask/projection.ts` の `rotateByQuat`・`equirectDirection`・`equirectPosition`・`cubeDirection`・`cubePosition`・`levelGeometry`・`pixelsPerDegree`・`LEVEL_COUNT`・`FACE` |
| ボリュームの判定 | `mask/geometry.ts` の `pointInPrism`・`rayEntry`・`sphereCone`・`inCone`・`isSelfIntersecting`・`rectPolygon`・`toCounterClockwise`、`mask/normalize.ts` の `normalizeVolume` |
| 2D マスクの形 | `mask/geometry.ts` の `unwrapLongitudes`・`enclosesPole`・`mask2dContains`・`latLonOf`、`mask/normalize.ts` の `normalizeMask2d` |
| 座標の変換 | `bundle/transform.ts` の `siteTransformOf`・`toSitePose`、`mask/geometry.ts` の `toSite`・`transformBox` |
| 書き出し設定・レポート | `mask/settings.ts` の `EXPORT_DEFAULTS`・`resolveExportSettings`・`STRENGTH_DEG_MAX`、`mask/report.ts` の `reportPathFor` |

- 型は `export type` で出す(`Volume`・`Mask2d`・`ProjectExport`・`ExportSettings`・`PlannedVolume`・`PlannedMask2d` など)。`project/schema.ts` は zod を値で読むので、型だけを辿らせ値では辿らせない。
- 不変条件: 入口から値の import(`import type`・`export type` を除く)で辿れるモジュールは `node:` で始まる指定子・`sharp`・`yauzl`・`zod`・`fast-png` を import しない。単体試験は入口から import の指定子を辿って確かめる(ビルドの成否に頼らない。束ねる側が差し替えて通ってしまうため)。
- 正規化の失敗は今までどおり `BundleEditorError`(`VOLUME_SELF_INTERSECT`・`MASK2D_ENCLOSES_POLE` など)で投げる。`errors.ts` は Node を読まないので入口から辿ってよい。
- 解決の設定: レンダラは `tsconfig.renderer.json` の `paths` で、`main`・`reader`・`exporter` は esbuild の `alias` で、試験はルートの `vitest.config.ts` の `alias` で、どれも `packages/core/src/geometry.ts` へ向ける。既存の `@bundle-editor/core` の別名は前方一致で部分パスまで掴み `index.ts/geometry` に化けるので、`@bundle-editor/core/geometry` の別名を先に(vitest は配列の先頭に)置き、完全一致で引く。
- 移す関数は移す前と同じ値を返す(移した先を元のモジュールが import する)。書き出しの単体試験がそのまま回帰の番人になる。

### 1.10. `shared/pano-geometry.ts` の置き換え

閲覧(03)で `shared/pano-geometry.ts` に持った機能設計 §3.9 の式を、§1.9 の入口の再 export に替える。ファイルと関数名は残し、閲覧のコードの import は書き換えない。

- 再 export に替えるもの: `rotateByQuat`・`equirectDirection`・`equirectPosition`・`cubeDirection`・`cubePosition`・`LEVEL_COUNT`・型の `Vec3`・`Quat`・`FacePosition`。`PanoFormat` は core の `NvrFormat` の別名にする。
- 残すもの: 区画の割り当てと視野の区画(`regionCell`・`regionOrigin`・`regionDirection`・`regionCone`・`visibleRegions`・`halfDiagonal`)、深度を引く位置(`pixelOfDirection`)、ベクトルの補助(`normalize`・`angleBetween`・`rotateByQuatInverse`。逆回転は core の `rotateByQuat` に共役を渡すだけにする)。これらはアプリの表示の都合で、§3.9 の式を持たない。
- 移す順: (1) core に入口を足して単体試験を通す、(2) `pano-geometry.ts` の該当関数を再 export に替える、(3) 既存の `pano-geometry.test.ts` と閲覧の単体試験・機能試験を流す。`pano-geometry.test.ts` は手で決めた方向の期待値を持つ(§5.18)ので、置き換えで値が変わればここで落ちる。core と閲覧の式は字面まで同じなので値は変わらない見込み。
- 依存の検査(UT-432)の規則を §1.8 の向きに改める: `shared/` は `./` と `@bundle-editor/core/geometry` だけ、`@bundle-editor/core` は `reader`・`exporter` だけ。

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
- 識別子はレンダラの `crypto.randomUUID()`。取り消し・やり直しで変えない。
- 書き出し設定(`export`)は履歴の外。ダイアログの値の書き込みは `ProjectStore.setValue` を直に呼び、`EditHistory` を通さない。

ボリュームの形の鍵 `volumeShapeKey`(`shared/edit-keys.ts`): 形(`shape` の型と数値)・`zBottom`・`zTop` と、解決した隠れの設定(`marginPx`・`toleranceM`)を決まった順で並べた文字列。名前・処理は含めない。数え上げの結果と見えの段の結果は、この鍵で引く(機能設計 §4.19・§4.20 の「形が変わったものだけを求め直す」)。レンダラと読み取りプロセスが同じ関数で作るので、両側の鍵は食い違わない。

### 2.12. 結果の持ち方(重ね表示・数え上げ・プレビュー)

| もの | 持つ所 | 鍵 | 捨てる時 |
|---|---|---|---|
| 深度と段の大きさ(`PanoramaMaskSession`) | マスクの worker ごと | 地点の鍵 | 急ぐ worker は今の地点だけ、数え上げの worker は最近の 16 地点 |
| 見えの段の結果 | 急ぐ worker のセッションの中 | `volumeShapeKey` + 精密 / 粗い | 地点を替えた時 |
| 当たり(数え上げ) | 数え上げの worker | (地点の鍵, `volumeShapeKey`) → 当たったか | 読み取りプロセスを替えた時(bundle を開き直す) |
| 数えた結果の表示 | `HitCountService` | `volumeShapeKey` → 数えた数・全数・写る地点の集合 | 鍵がどのボリュームにも使われなくなった時 |
| 重ね表示の区分 | `OverlayService` | 地点・世代 | 地点を替えた時・新しい世代が届いた時 |
| プレビューのタイル | `PreviewService` | 地点・世代 | OFF・地点の移動・bundle を閉じた時 |

- どれもメモリの中だけに持ち、ファイルに書かない(機能設計 §4.25)。
- 当たりの数え上げは worker が当たったかどうかを鍵ごとに覚えているので、数え上げを止めて(書き出し中・要求の差し替え)もう一度頼むと、変わらないボリュームは数え終えた所から続く。

### 3.12. core の公開 API に足すもの(編集)

| 名前 | 責務 |
|---|---|
| `PanoramaMaskSession.open(bytes, format, entry)` | nvr を解析し、深度を全部復号して大きさを検査し、段の大きさを仮定する(§5.9 の手順 1 と §4.13 の仮定)。失敗は書き出しと同じコード(`NVR_FORMAT`・`DEPTH_FORMAT` など) |
| `session.overlay(volumes, occlusion, { level, coarse })` | 機能設計 §3.16 の重ね表示の口。ボリュームごとに、指定の段の画素の区分(0 当たらない・1 当たって見えている・2 当たって隠れる)を当たる範囲を囲む矩形の中だけ返す |
| `session.hits(volumes, occlusion)` | 当たりの数え上げの口。当たったボリュームの id を返す |
| `session.preview(volumes, masks2d, settings, { signal })` | プレビューの口。最上段の変わったタイル(番号・MIME・バイト列)を返す |
| `checkExportOutput({ input, project, output })` | 書き出しの前の出力先の検査。`checkOutput` を上書きの指定ありで呼び、同じファイル・親フォルダが無いは書き出しと同じコードで投げる。返すのは出力とレポートのパスと、既にあるもの(`bundle` / `report`) |

- `volumes`・`masks2d` は正規化済み(`normalizeVolume`・`normalizeMask2d`)で受ける。どの口も渡されたボリュームを「ぼかす」として扱う(機能設計 §3.16)。
- 3 段の分け方: `pano-mask.ts` の本体を、見え(`computeVisibility`)・対象(タイルごとの `evaluate` と 1 px の広げ)・ぼかし(`blurTilePixels`・`encodeTile`)の 3 つの関数に切り出し、`maskPanoramaWith` はそれを続けて呼ぶ形にする。書き出しの出力は変えない(既存の `nvrMask` の単体試験とバイト一致の試験が番人)。
- `overlay` の `coarse` は見えの段だけを最下段の画素で求める(区分を出す段は `level` で別に決める)。区分は対象の段と同じ判定(画素の中心の視線と、余裕で広げた後の見えの印)で、1 px の広げは入れない。正距円筒で ±180° をまたぐ範囲は継ぎ目で 2 つの矩形に分け、キューブは面ごとに矩形を返す。
- `hits` は対象の段の判定をタイルの順(書き出しと同じ)に行い、全ボリュームが当たった時点で打ち切る。段の大きさを確かめるため、対象を持った最初のタイルだけは書き出しと同じく復号し、仮定と違えばやり直す(画素は見ない)。これで当たりはレポートの `panoramas[].volumes` と同じになる。
- `preview` は最上段のタイルだけを書き出しと同じ順と処理で作り、符号化し直して元と同じバイト列のタイルは返さない(§4.15)。返すタイルは書き出しの同じ番号のタイルとバイト一致する(ぼかしの縁はいつも元のタイルから引くので、下の段を処理しなくても変わらない)。`signal` はタイルの区切りごとに見て、中断なら `ABORTED`。
- `open` で sharp を読み込む(`loadSharp`。段の大きさの仮定にタイルの見出しを読むため)。

### 3.13. 読み取りプロセスの口に足すもの

型の正は `shared/protocol.ts`。マスクの op は `Scheduler` の列に入れず、マスクの worker(§4.28)へ回す(`priority` は `current` を付けるが使わない)。

| op | args → value | 差し替え |
|---|---|---|
| `maskOverlay` | 地点・ボリューム(プロジェクトの形)・隠れの設定(`export.occlusion`)・段・粗いか → 型・段の大きさ・ボリュームごとの矩形と区分(`Uint8Array`)・正規化できなかったボリュームの id | 着手前の前の `maskOverlay` は `ABORTED` で応答して捨てる |
| `maskPreview` | 地点・「ぼかす」のボリューム・その地点の 2D マスク・書き出し設定 → 最上段の区画の番号・MIME・バイト列の配列 | 前の `maskPreview` は着手前なら捨て、走っていれば中断する(どちらも `ABORTED`) |
| `maskCount` | 全ボリューム・隠れの設定 → 値なし(数え終えたら応答) | 前の `maskCount` は中断して `ABORTED`。worker の覚えた当たりは引き継ぐ |

- 数え上げの進み具合は新しいメッセージ `{ t: 'countProgress', id, volumes: [{ key, done, total, found }] }` で送る(`key` は `volumeShapeKey`、`found` は新たに写ると分かった地点の鍵)。要求の最初の 1 通は引き継いだ分を含む今の状態の全部、以後は地点を 1 つ数えるごとの差分。`progress` メッセージ(閲覧の `open` の段階)とは分ける(形が違い、件数がボリュームごとにあるため)。
- 隠れの設定はレンダラが解決せずに渡し、worker が `resolveExportSettings` で既定値を埋める(書き出しと同じ場所で埋める)。
- アプリのエラーコードに `MASK_WORKER_FAILED`(マスクの worker が 2 度続けて止まった。§4.28)を、警告コードに `MASK_PANO_UNREADABLE`(`pano` と原因の `code`。数え上げで読めなかった地点。1 地点 1 回)を足す。
- `maskOverlay`・`maskPreview` で地点の nvr が読めないときは、その要求を core のエラーのコードで失敗させる(レンダラはビューにその旨を出す。機能設計 §4.24)。

### 3.14. preload の口に足すもの

型とチャネル名の正は `shared/bridge-api.ts`(チャネルは `be:export:` で始める)。

| 口 | 向き | 内容 |
|---|---|---|
| `exportOutputDialog(defaultPath)` | invoke | 保存のファイルダイアログ。パスか null |
| `exportStart({ input, project, output })` | invoke | `started` / `cancelled`(上書きを断った)/ `{ invalid: { code, params } }`(出力先が使えない)/ `busy`(書き出し中) |
| `exportAbort()` | invoke | 中止を始める。書き出し中でなければ何もしない |
| `onExportEvent(listener)` | メイン → レンダラ | `progress`(段階・件数・エントリ名)・`warning`・`done`(出力とレポートのパス・所要時間)・`aborted`・`failed`(`{ code, params }`)。解除の関数を返す |

- 「書き出した bundle を開く」の未保存の確かめは、既存の `confirmUnsaved('openBundle')` を使う(種類を足さない)。
- 上書きの確認と「書き出しを中止して閉じますか」はメインが出す(文言はメインが辞書から引く。§3.9 と同じ)。

### 3.15. メインと書き出しプロセスの口

型の正は `shared/export-protocol.ts`。メインと書き出しプロセスは `parentPort` の構造化複製で話す(レンダラとの port は持たない)。

| メッセージ | 向き | 内容 |
|---|---|---|
| `check` | メイン → | 入力・プロジェクトファイル・出力 |
| `checked` | → メイン | `checkExportOutput` の結果か `{ code, params }` |
| `start` | メイン → | 入力・プロジェクトファイル・出力・上書きの指定・一時作業領域の親フォルダ |
| `abort` | メイン → | 中止 |
| `progress`・`warning` | → メイン | core の進捗イベントと警告そのまま |
| `done` | → メイン | 出力とレポートのパス・所要時間・最大 RSS(`ExportResult.maxRssBytes`) |
| `aborted`・`failed` | → メイン | 中止を終えた / core のエラー(`{ code, params }`) |

- 書き出しプロセスは `done`・`aborted`・`failed` のどれかを送ったら、自分の作業領域を消して終える。
- 不変条件: 1 つの書き出しプロセスが受ける `start` は 1 回だけ(2 回目は `failed` の `INTERNAL`)。

### 3.16. 辞書に足すもの

- 名前空間 `edit`・`maskList`・`maskAttr`・`export` を足し、`confirm`・`appError`(`MASK_WORKER_FAILED`・`EXPORT_PROCESS_EXITED`)・`appWarning`(`MASK_PANO_UNREADABLE`)に足す。書き出しの失敗は core のエラーの文言を使う(機能設計 §2.26)。
- 「ボリューム N」は置いた時点の辞書の文言で値に書く(言語は ja 固定)。

### 4.26. 編集の判定とサービス(renderer/edit・services)

| 名前 | 受け持ち |
|---|---|
| `mask-ops.ts` | 値の操作(足す・消す・形の置き換え・属性・多角形にする)、丸めと下限、次の既定の名前。§2.11 の不変条件はここだけが守る |
| `EditHistory` | 前後の組の列と位置。`push`(やり直しを捨て、200 を超えたら古いものを捨てる)・`undo`・`redo`・`clear` |
| `placement.ts` | 置く道具の状態(機能設計 §2.17 の図)。矩形・多角形の頂点の受け付けと拒む理由(自己交差・極・上限・小さすぎ)を返す |
| `handles.ts` | ハンドルの並び・当たり(中心の投影から 12 px、選択中のマスクだけ、頂点 → 中点 → 角 → 辺 → 回転 → 高さ → 本体の順)・ドラッグの式 |
| `mask-list.ts` | 一覧の項目・左の一覧の「● N」・移り方(ボリュームを画面の 6 割に収めるカメラの位置、2D マスクの中心の方向) |
| `export-form.ts` | ダイアログの初期値・強さの既定の切り替え・ボタンの文言・設定の書き込み・既定の出力先・進捗のエントリ名から表示名と番号を引く |
| `pano-mask-raster.ts` | 2D マスクの塗りの画素(core の `mask2dContains`)と輪郭の分割(緯度経度の直線を細かく分けた方向の列) |
| `EditStore` | §2.11 の編集の状態。操作を `mask-ops` で値にして `ProjectStore.setValue` と `EditHistory.push` を 1 か所で行う。書き出し中は操作を受けない(`readOnly`) |
| `OverlayService` | 重ね表示の要求・世代・区分の保持(§5.22) |
| `HitCountService` | 数え上げの契機・待ち・結果の保持(§5.23) |
| `PreviewService` | プレビューの要求・世代・差し替えるタイル(§5.24) |
| `ExportSession` | ダイアログの開閉・書き出しの状態(なし / 書き出し中 / 中止しています / 終わった / 中止した / 失敗した)と状態の欄の行(§5.25) |

- `EditStore` の操作は、選択中のマスクが値から消えていれば(取り消しで消えた)選択を外す。選択は id で引くので、取り消しで戻ったマスクはまた選べる。
- キーは `AppShell` が受けて `EditStore` へ渡す(入力欄にフォーカスがあるとき・書き出し中は渡さない)。

### 4.27. 編集のビュー(renderer/view)

- `EditLayer`: ボリュームの辺・面・ハンドルと 2D マスクの輪郭。隠れる辺は深度の比較を逆にした点線でもう 1 度描き、ハンドルは深度を見ずに最後に描く。
- `OverlayLayer`: 区画と同じ割り当ての `CanvasTexture` を背景の球・立方体の内側に重ね、区分の矩形を塗り、区分の境目の画素を輪郭にする。2D マスクの塗りもこの層に描く(重ね表示と 2D マスクの塗りを書き出しと同じ画素の判定から作るため、three の図形では描かない)。
- `EditPointer`: ポインタの振り分け(ハンドル → 置く道具 → `LookControls`・`OrbitControls` の順。ボタンと 5 px の扱いは機能設計 §2.17)。
- `point-pick.ts`: 床の点の選び方(画面で 6 px 以内に描いている点のうち、カメラに最も近い点)。今描いているノードだけを、ノードの箱が押した画素の視線の 6 px の円錐に交わるものから見る。
- パノラマ表示のカーソルの方向: カメラの視線(サイト座標)を地点の `siteQuaternion` の逆で局所へ移し、core の `latLonOf` で緯度経度にする。
- 点の強調: `highlight.worker.ts`(Angular の module worker。同じオリジンなので CSP の `script-src 'self'` で読める)が `highlight-core.ts` の判定を走らせる。渡すのはノードの位置(float32 の写し)・ノードの箱の最小の角・データセットの `site_transform`・正規化したボリューム。返すのは点ごとの中かの印で、`CloudView` が色の属性を差し替える(元の色の配列は持ったまま戻す)。ノードは worker に持たせない(ノードの破棄と同期を取らずに済むため)。
- 強調の作り直しは、選択中のノードの中から描いている順に送り、古い世代の結果は捨てる。ドラッグの間は 200 ms おき(機能設計 §2.19)。

### 4.28. マスクの worker(reader)

- `MaskWorkers` が worker_threads を 2 本(急ぐ・数え上げ)持つ。最初のマスクの op で起こし、各 worker は `init` で bundle のパスを受けて core で読み取り専用に開く。
- 起こす前に読み取りプロセスの主スレッドで sharp を読み込む(core §4.16 と同じく、ネイティブの共有ライブラリを worker より先に載せるため)。worker の V8 の若い世代の上限は core と同じ 16 MB にする(`WORKER_YOUNG_GENERATION_MB` の値を同じ名前で持ち、単体試験で core の値と一致を見る)。
- 急ぐ worker は同時に 1 つの要求だけを走らせ、着手前の要求は種類ごとに最後の 1 つだけ持つ(重ね表示を先、プレビューを後)。
- `MaskWorkerService`(worker の中身)は口の抽象を受け worker_threads に依存しない(`ReaderService` と同じ形。単体試験は主スレッドでつなぐ)。worker の URL は自分のモジュールの拡張子で `mask-worker-entry.ts` / `mask-worker.mjs` を選ぶ(core の `resolveWorkerEntry` と同じ考え方)。
- 異常終了: 予期しない `exit`・`error` で起こし直し、走っていた要求を 1 度だけ送り直す。成功を挟まずに 2 度続けて止まったら、その worker の要求と以後の要求を `MASK_WORKER_FAILED` で応答する(閲覧の op は影響を受けない)。bundle を開き直すと読み取りプロセスごと替わるので数えは戻る。
- `shutdown` は worker を止めてから作業領域を消し bundle を閉じる(worker が開いた bundle の記述子を残さないため。§4.21 の Windows の理由と同じ)。
- `hit-counter.ts`(純粋): 数えの順を決める。数え直しの要るボリュームの集合について、各地点の「ボリュームの中心との水平の距離の最小」の昇順に並べる。数えている途中で集合が変われば、残りの地点を並べ直す。

### 4.29. 書き出しのホストと書き出しプロセス(main・exporter)

`ExportHost` は書き出しプロセスを 1 つまで持ち、次の状態で動く。

```mermaid
stateDiagram-v2
  [*] --> 無し
  無し --> 確かめ中: exportStart(プロセスを起こし check を送る)
  確かめ中 --> 無し: 出力先が使えない・上書きを断った(プロセスを止める)
  確かめ中 --> 書き出し中: start を送る
  書き出し中 --> 中止中: exportAbort・閉じるで中止を選んだ
  書き出し中 --> 後片付け: 異常終了
  中止中 --> 後片付け: 10 秒たっても終わらない(kill)・異常終了
  書き出し中 --> 無し: done・failed
  中止中 --> 無し: aborted・done
  後片付け --> 無し: 片付け終えて failed か aborted を知らせる
```

- 起こし方: `utilityProcess.fork(dist/exporter/exporter.mjs, [], { serviceName: 'bundle-editor-exporter', stdio: 'inherit', env })`。`env` は `shared/child-env.ts` の `childProcessEnv(platform, env)` で作る: Linux でまだ `MALLOC_MMAP_THRESHOLD_` が無ければ `MALLOC_MMAP_THRESHOLD_=262144` を足した `process.env` の写し、それ以外は `process.env` のまま。CLI の `reexecWithMallocEnv` と同じ規則(利用者が自分で決めた値は変えない)。
- 値の出どころ: 値は CLI の `MALLOC_ENV`(core §4.11・§4.19)と同じで、メインは core も CLI も import しないので `child-env.ts` に値で持ち、単体試験で CLI の `MALLOC_ENV` と一致を見る(`APP_WORK_DIR_PREFIX` と同じ扱い)。§4.19 の実測の効き目(VLX の最大 RSS 1,179 MB → 811 MB)は、起動の時点で環境にあることが前提で、CLI は execve し直して、アプリは起こす時に渡して満たす。書き出しプロセスは自分を起こし直さない。
- 読み取りプロセスも同じ `env` で起こす(マスクの worker がプレビューで同じ sharp の処理を行い、§4.23 の 900 MB の目安に同じ理由で効くため)。
- 出力先の検査はメインの指示で書き出しプロセスが core の `checkExportOutput` で行う(機能設計 §4.22 の「メインが core と同じ判定」を、メインが core を import しない規則のまま満たすため)。メインは結果で上書きを訊き、断れば何も書かずにプロセスを止める。
- 開始の直前に、メインは出力とレポートの今の有無と `stat`(bigint)の dev・ino を控える。後片付けではこれと違う(この書き出しが改名して置いた)ものだけを消す。上書きの前の古い出力を、改名の前に止まった書き出しの後片付けで消さないため。
- 後片付け(kill の後・異常終了の後): (1) 一時作業領域の親フォルダの `bundle-editor-app-<書き出しプロセスの pid>-*`(§2.10 の `removeWorkDirsOf`)、(2) 出力先のフォルダの `.<出力の名前>.<pid>-*.partial` と `.<レポートの名前>.<pid>-*.partial`(core §2.7 の一時ファイルの名前)、(3) 控えと違う出力とレポート。一時ファイルの名前の形は `shared/export-protocol.ts` に値で持ち、単体試験で core の `tempSiblingPath` が作る名前と照らす。
- 書き出しプロセスの作業領域: `ExporterService` が親フォルダの下に `bundle-editor-app-<自分の pid>-<乱数>` を作り、それを `exportBundle` の `workDir` に渡す(core はその中に自分の作業領域を作る)。名前の頭を読み取りプロセスとそろえるので、起動時の前回の残りの掃除(§2.10)がそのまま効く。
- `ExporterService` は `exportBundle({ input, project, output, force, workDir, signal, onProgress, onWarning })` を呼ぶ。`jobs` と `pool` は渡さない(CLI の既定と同じ。機能設計 §4.22)。口の抽象を受け Electron に依存しない(単体試験だけ `pool: 'inline'` を差して主スレッドで回す)。
- 進捗の中継: `ProgressThrottle` が 100 ms に 1 回までにまとめ、終わりのメッセージの前に保留中の最後の進捗を必ず送る。
- 閉じる: `CloseGuard` は書き出し中なら先に「書き出しを中止して閉じますか」を訊き、中止を選べば `ExportHost` が無しに戻るのを待ってから未保存の確認へ進む。`before-quit` でも書き出しプロセスを中止して後片付けを終えてから進める。

### 5.19. 置く・直す

1. ポインタを `EditPointer` が振り分ける(§4.27)。置く道具なら `placement` が頂点を受け、受け付けないときは理由を知らせの行に出す。点群表示の最初の頂点は `point-pick` で床の点を決め、点が無ければ始めない。
2. 置き終えたら `mask-ops` で新しいマスクを足した値を作り、`EditStore` が `setValue` と `push` を 1 度に行い、そのマスクを選択中にする。
3. ハンドルを押したら、押した時点の形を下書きに写し、ドラッグの間は `handles` の式で下書きを作り直して描く。値と履歴には触らない。
4. 離したら、下書きの結果が下限で止まった形・丸めた形になっているかを見て値へ書き込み、`push` する。多角形が自己交差なら押した時点の形へ戻して知らせる(履歴に入れない)。Esc は押した時点の形へ戻すだけ。
5. 属性の確定は `mask-ops` の属性の操作 1 回を `push` する。高さの差が 0.01 m に満たない値と空の名前は値を変えずに入力欄を元に戻す。

- 境界: 動かさずに離したドラッグ(形が押した時点と同じ)は履歴に入れない。中点のハンドルを動かさずに離したときも頂点を足さない。

### 5.20. 取り消し・やり直し

1. `EditHistory.undo` が前の `{ volumes, masks2d }` を返し、`EditStore` が値に入れて `setValue` する(`export` は今の値のまま)。
2. 前後で参照の変わったマスクの id のうち、操作の後に値にある最初のものを選択中にする。無ければ選択を外す。
3. 置いている途中・ドラッグ中の取り消しは、先に途中のものを捨ててから行う。

- `clear` は `BundleSession` の開く・`ProjectStore` の開く・新規から呼ぶ(保存からは呼ばない)。

### 5.21. 保存と未保存(編集の追加)

- 確かめる操作(機能設計 §2.25)は閲覧の `confirmUnsaved` の流れ(§5.11・§5.17)を使い、その前に `EditStore.cancelPending()` で途中のものを捨てる。開き直しでは `EditStore` を既定へ戻す。

### 5.22. 重ね表示

1. パノラマ表示で、最下段の表示を始めた後(地点の移動の後)と、ボリュームの形・高さ・パノラマへの処理が変わった時に、精密(`level` 2・`coarse` 偽)で `maskOverlay` を送る。世代を 1 つ進める。
2. ドラッグの間は 100 ms おきに、応答待ちでなければ、下書きを入れたボリュームの一覧で粗い(`level` 0・`coarse` 真)要求を送る。自己交差の下書きは送らない(前の区分を残す)。
3. 応答の世代が最新でなければ捨てる。`ABORTED` は無視する。失敗はビューにその旨を出して層を消す。
4. 区分を `OverlayLayer` に渡して描き直す。

- 境界: 正規化できなかったボリューム(応答の id)は描かない。パノラマへの処理が「当てない」のボリュームも同じ要求に含め、描き方だけを変える(機能設計 §2.21)。

### 5.23. 数え上げ

1. 契機(機能設計 §4.20)のたびに 0.5 秒の待ちを張り直し、満了で全ボリュームと隠れの設定で `maskCount` を送る(前の要求は読み取りプロセスが中断する)。
2. `countProgress` を受けて、鍵ごとに数えた数・全数・写る地点を足していく。一覧・属性・左の一覧の印は、ボリュームの今の鍵で結果を引いて描く。
3. 書き出しが始まったら要求を取り消し、終わったら(終わった・中止・失敗のどれでも)同じ一覧でもう一度送る。worker が当たりを覚えているので続きから数える。

- 削除では送らない(結果を引かなくなるだけ)。名前・処理の変更は鍵が変わらないので送らない。
- 数え上げの worker の `MASK_WORKER_FAILED` では一覧の効く範囲を「数えられません」にし、状態の欄に出す。

### 5.24. プレビュー

1. ON の間、契機(機能設計 §2.21)ごとに世代を進め、今の地点の「ぼかす」のボリューム・その地点を対象にする 2D マスク(対象の照合は `shared/edit-keys.ts`)・今の書き出し設定で `maskPreview` を送る。ドラッグの間は送らない。
2. 届いたタイルを `createImageBitmap` で復号し、`PanoView` の最上段の区画へ差し替える(読んでいない区画にも貼る)。前の差し替えのうち今回に無い区画は元のタイルへ戻す。
3. OFF・地点の移動・bundle を閉じる時は要求を取り消し、差し替えをすべて元へ戻す(元のタイルが無い最上段の区画は外す)。

### 5.25. 書き出し(開始・進捗・終わり)

1. 「書き出す」で `export-form` が設定を値の `export` に書き込み(履歴の外)、未保存か新規なら `ProjectStore.save()` する。失敗したらダイアログに理由を出して止める。
2. `exportStart` に bundle のパス・保存したプロジェクトファイルのパス・出力を渡す。`invalid` はダイアログに理由を出し、`cancelled` はダイアログに戻る。
3. `started` でダイアログを閉じ、`ExportSession` を書き出し中にする(`EditStore.readOnly` が立ち、数え上げを取り消す)。
4. 「書き出した bundle を開く」は、`ExportSession` の終わった値の出力のパスで、閲覧の bundle を開く流れ(§5.11)のファイルダイアログを省いた入口を呼ぶ。

### 5.26. 中止・異常終了・閉じる

- 中止の後に `done` が先に来たら終わった表示にする(中止より先に書き終えた。出力は残る)。
- 異常終了・中止の 10 秒超えは、メインが後片付け(§4.29)を終えてから前者は `failed`(`EXPORT_PROCESS_EXITED`)、後者は `aborted` を送る。
- 書き出し中の読み取りプロセスの異常終了では書き出しに触らず、状態の欄の書き出しの行も残す(行は `ExportSession` が持ち、`BundleSession` の片付けの対象にしない)。

### 5.27. 単体試験の合成データと試験用の口(編集)

- core: `PanoramaMaskSession` は §5.7 の合成 nvr(正距円筒・キューブ)と、壁の深度を持つ `sceneDepth` で試す。見るのは、`hits` が同じ入力の `maskPanorama` の当たりと一致すること、`preview` のタイルが `maskPanorama` の梱包した nvr の同じ番号のタイルとバイト一致すること、`overlay` の区分 1 の画素が書き出しの対象(1 px の広げの前)と一致すること。
- 入口の Node 非依存(§1.9)は、入口からの値の import を辿る試験で見る。
- アプリ: `MaskWorkerService` は `connectReader` と同じく Node の `MessageChannel` でつなぐ。`ExporterService` は `pool: 'inline'` と合成の bundle・プロジェクトファイルで、`done`・`aborted`・`failed` と作業領域の後始末を見る。`ExportHost` は偽の `fork`(メッセージと終了を外から決める)で状態の遷移と後片付けの対象を見る。
- 試験用の口(`main/test-hooks.ts`)に、書き出しプロセスの pid・起こした時の `env` の `MALLOC_MMAP_THRESHOLD_`・最後の `done` の最大 RSS を読む口と、書き出しプロセスを kill する口を足す(機能試験で環境変数・異常終了・AC-31 のメモリを見るため)。
