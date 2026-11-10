<!-- detailed-design.md の分割パーツ(14. 3D モデルの配置とライブラリのうち 14.5〜14.13。ローダ・重畳・入力・サービス・失敗・試験)。節番号(§)は本体の続き。§14.1〜§14.4 は model3d.md。目次: ../detailed-design.md -->

### 14.5. ローダの移植の形

#### 14.5.1. バイト列から読む

`model-loader.ts` の入口は「拡張子とバイト列と取り消しの signal」を受け、`{root, occtResult}` を返す(`occtResult` は STEP・IGES・BREP のときだけで、変換結果の保存に使う)。プレビュー・3D 表示・試し読みがこの 1 つを通る。材質・補正・包み方(FBX・DAE を `Group` で包む)は MM `cad-model-file-loader.service.ts` のまま写し、取得の部分だけを替える。

| 形式 | MM の取得 | SiteVantage での読み方 |
|---|---|---|
| OBJ・DAE | `loadAsync(url)` | `TextDecoder` で文字列にして `parse(text, '')` |
| PLY・FBX | 同上 | `parse(arrayBuffer, '')` |
| GLB | 同上 | `GLTFLoader.parseAsync(arrayBuffer, '')` |
| IFC | `fetch(url)` → `OpenModel` | `OpenModel(bytes)`。`IfcAPI` は 1 つを使い回す(MM と同じ理由)。MM の `load` と同じく、three のオブジェクトへ変換したら成否にかかわらず同期のまま `CloseModel` する(wasm のメモリを残さない。頂点と添字は wasm のヒープから写してあるので閉じた後も使える) |
| STEP・IGES・BREP | `fetch(url)` → worker | worker へバイト列を transfer する(§14.5.2) |
| URDF の ZIP | `fetch(url)` → `unzipSync` | `unzipSync(bytes)`。メッシュは ZIP の中の名前の末尾で引き、`urdf-loader` の `loadMeshCb` で同じ表の `parse` を呼ぶ |

- ローダに渡す `LoadingManager` は URL の書き換えで `blob:` と `data:` 以外を空の `data:` に替える。FBX・DAE・OBJ が外の画像を相対の名前で指しても `app://` の中のファイルを読まず、画像の無い材質になる(mmview2 でも署名付き URL の隣は読めず同じ見え方になる)。
- 描画モデル `.svdraw`(§69.3)は 13 の表の外の拡張子として、入口で他の解析より先に読む(ファイルの選択では受けない。タイル化したモデルの `.svtiles` と同じ扱い。§69.8)。
- `json` と `gltf` は入口で失敗にする(REQ-99)。拡張子は `file-types.ts` の表で引き、表は MM `cad-file-types.ts` から、テナントの形式の設定を除いて 13 を常に受ける形にする。
- 入口は `fetch` と `URL.createObjectURL` を呼ばない(three の内側で埋め込み画像に使われるものを除く)。単体試験の静的検査で見る。
- バイト列を transfer するか写すかは呼び手が決める。配置ダイアログは同じバイト列を準備にも送るので、worker へは写しを渡す。表示の読み込みは読み込んだバイト列をそのまま渡す。

#### 14.5.2. worker

- `occt.worker.ts` は MM `cad-occt.worker.ts` を写し、`wasmBaseUrl` に `new URL('wasm/occt/', document.baseURI)`(`app://site-vantage/wasm/occt/`)を渡す。worker は `new Worker(new URL('./occt.worker.ts', import.meta.url), {type: 'module'})` で作り、既存の復号の worker と同じくビルドに含まれる。
- 変換は `occt-loader.ts` の待ち行列で 1 本ずつ行い、終わるたびに `terminate` する(4 GB 版の wasm のメモリを持ち越さない)。CAD 変換の部品が導入済みなら、`ModelLoader` は先にネイティブの変換を試し、失敗したときだけこの worker を使う(§67.6)。取り消しは、待ちなら列から外し、変換中なら `terminate` して `aborted` で返す。
- 結果の組み立て(`OcctReadResult` → `Group`)と変換結果の JSON の読み書きは主スレッドの `occt-result-json.ts` で行う。形と名前は MM と同じで、元の版の欄に保存先の版を入れる。

#### 14.5.3. wasm と CSP

- `angular.json` の assets で `web-ifc.wasm` を `wasm/web-ifc/`、`occt-import-js.wasm` を `wasm/occt/` へ写す。web-ifc は `SetWasmPath('app://site-vantage/wasm/web-ifc/', true)` と `Init(undefined, true)`(単一スレッド。COOP・COEP を付けない)で使う。
- `app-protocol.ts` の MIME に `.wasm` → `application/wasm` を足す(`instantiateStreaming` が型を見る)。
- CSP は `app-protocol.ts` の `CSP` と `index.html` の meta の 2 か所を同じ値にし、次の 2 つを足す。worker の応答にも同じヘッダが付く。
  - `script-src 'self' 'wasm-unsafe-eval'`: WebAssembly のコンパイルだけを許す。CSP はページ全体と worker に効くので、許可を同梱のローダに絞る役は、`script-src 'self'` と通信先の遮断(本体 §4.3)でレンダラが `app://` の外のコードを読めないことが持つ。`'unsafe-eval'` を足さないことは静的検査で見る。
  - `connect-src 'self' blob:`: 足すと決める。Chromium の `GLTFLoader` は埋め込み画像を `ImageBitmapLoader` で読み、これは blob の URL を `fetch` するので `connect-src` に掛かる。FBX の埋め込み画像は `img` 要素で読むので `img-src blob:` で足りる。実装の段の E2E で、埋め込み画像を持つ GLB が `blob:` を除いた構成では CSP の違反を出し、足した構成では出ないことを確かめる。違反が出なければ `blob:` を外す。実装の段の確認(2026-11-03): 埋め込みの PNG を持つ GLB で、`blob:` を除いた構成は `connect-src` の違反が 1 件出てテクスチャが読めず、足した構成は違反 0 件でテクスチャを読めた。よって `blob:` を残す。

### 14.6. 重畳と拾う口

#### 14.6.1. シーンの形

`Model3dLayer` は `ViewEngine.scene` に 1 つの `Group`(名前 `sv-model3d`)を足し、モデル 1 つを次の 3 段で持つ。光源の組(`createSceneLights`。機能設計 §13.18.2)は層の外のシーン直下に、3D 表示を作ったときに 1 回置く。

| 段 | 持つもの |
|---|---|
| 外側 | 記録の位置・姿勢・スケール。`matrixAutoUpdate` は真のまま |
| 補正 | X 軸の反転・Y-up→Z-up・原点補正(MM `cad-load-corrections.ts`) |
| 中身 | ローダの結果 |

- 補助の表示(枠・エッジ・バウンディングボックス・基準面・座標軸・ギズモ)はモデルの外側の子にせず、層の中の別の `Group` に置いて毎フレーム外側の行列を写す。拾う源と選択の走査が補助の表示を辿らないためである。
- 位置はサイト座標のまま持つ。three は `modelViewMatrix` を倍精度で掛けてから Float32 にするので、点群(本体 §5.6)と同じく原点から遠くても桁を落とさない。
- 光源の組: `createSceneLights` は 5 つの光源を次の順で返す。名前は試験の口が読むために全部に付け、`SCENE_LIGHT_NAMES` に同じ順で持ち、`isSceneLight` は名前で見分ける(`ensureSceneLights` が 1 組を超えて置かないのと、試験の口の光源の名前の列に使う)。平行光の target はシーンへ足さず、照らす先は原点である。

| 順 | 光源 | 色 × 強さ | 位置(= 向き) | 名前 | 出どころ |
|---|---|---|---|---|---|
| 1〜3 | `DirectionalLight` | 0x555555 × 5.5 | (1, 0, 0.5)・(−0.7, 0.7, 0.5)・(−0.7, −0.7, −0.5) の正規化 | `sv-ivion-directional-light-1`〜`-3` | IVION 12.1.6 のレンダラの管理クラス |
| 4 | `AmbientLight` | 0x404040 × 0.5 | (z 100) | `sv-model3d-ambient-light` | MM `cad-scene-lights.ts` |
| 5 | `DirectionalLight` | 0xffffff × 0.7 | (100, 100, 100) | `sv-model3d-directional-light` | MM `cad-scene-lights.ts` |

- 出力: 3D 表示のレンダラ(本体 §5)は IVION 12.1.6 と同じく色の管理を切り、出力 `LinearSRGBColorSpace`・トーンマッピング無しで、光を受ける材質の結果も符号化しない。自前のレンダラを持つプレビュー `preview-engine.ts` とメッシュの比較 `mesh-compare-view.ts` も `outputColorSpace = LinearSRGBColorSpace` にして同じ光源の組を置き、3D 表示と同じ見え方にする。メッシュの描き出し `mesh-render.ts` は 3D 表示のレンダラで画面外の描画先へ描くので、線形のまま読み戻す。
- 解放は MM `cad-dispose.ts` の手順で、ジオメトリ・材質・テクスチャと補助の表示を捨てる。IFC のモデルは読み込みの直後に `CloseModel` してある(§14.5.1)ので、層は `CloseModel` を呼ばない。試験の口は `renderer.info.memory` で残りを読む。

#### 14.6.2. 描く順

| 描くもの | 材質の設定 | 列と順 |
|---|---|---|
| 点群・不透明のモデル・エッジ | `depthWrite`・`depthTest` 真 | 不透明の列 |
| 透過のモデル | `transparent` 真・`depthWrite` 偽 | 透過の列(three が奥から並べる) |
| 枠・バウンディングボックス | `transparent` 真(不透明度 1 でも)・`depthTest` 真・`depthWrite` 偽 | 透過の列、`renderOrder` 900 |
| ギズモ・基準面・座標軸 | `transparent` 真・`depthTest` 偽・`depthWrite` 偽 | 透過の列、`renderOrder` 1000 |
| ギズモの回転の輪と向きの矢印 | `transparent` 真・`depthTest`・`depthWrite` 真、clip の z を近平面へ寄せる(`createSelfOccludingOverlayMaterial`。§62.17.1) | 透過の列、`renderOrder` 1000 |

補助の表示を `transparent` にするのは、three が不透明の列を透過の列より先に描くためで、不透明の列のままでは `renderOrder` を上げても透過のモデルより先に描かれて隠れる。枠は深度を比べる(`applyOverlayDrawOrder` の引数 `depthTest` 真)ので、不透明のモデルと点群の後ろの辺は隠れる(mmview2 の `Box3Helper` と同じ)。ギズモ・基準面・座標軸は深度を比べず、いつも手前に出る。回転の輪だけは近平面へ寄せた深度で書いて比べ、点群とモデルより手前のまま、輪の奥側の半分を手前の半分が隠す(mmview2 と同じ)。

#### 14.6.3. 拾う口

拾う口は計測(詳細設計 §13.5.1 の `pick.ts`)と共有する。`Pickable`・`PickQuery`・`PickHit` の形を変えず、`PickHit` に任意の `normal`(サイト座標の単位ベクトル)と種類 `mesh` を足す(プレビュー版の取り込みで計測の `pick.ts` へ寄せて 1 つにした。2026-11-03)。種類にはパノラマの表示の右クリックの当たり `pano`(奥行きの画像の面。法線を持つ。pano-map 詳細設計 §21.4.18。2026-11-07)もある。計測の拾う源にもメッシュを入れ、計測で 3D モデルの面の点を拾える(§13.9.2)。

- `meshPickable(layer)` は、カーソルの光線とメッシュの面の最も手前の交点を返す。対象は表示中のモデルの中身のメッシュだけで、補助の表示・非表示のモデル・読み込み中のモデルは辿らない。three の `Raycaster` を使い、光線はサイト座標の倍精度で作る。
- 奥行きは点群の拾う源と同じく視線の向きの成分(`−(V × p).z`)にし、`pickNearest` が点群とメッシュを同じ尺度で比べる。
- 法線は面の法線を `normalMatrix` でサイト座標へ移し、カメラの側へ向ける。
- 選択(機能設計 §13.11.2)は `meshPickable` だけに問い、点群に隠れていても当たる。メニューは `pickNearest([cloud, mesh])`、ドロップと再配置は `[groundPickable, mesh]` に問う。
- 選択面に合わせる(点群): `plane-fit.ts` が `CloudView.drawnNodes` から、拾った画素から 12 px の中に写り、拾った点から 0.2 m 以内の点を最大 512 点集め(写す式は計測の §13.5.3 と同じ。512 点を超えるときは拾った点に近い順に 512 点を選ぶ)、共分散の固有ベクトルの最小を法線にする。点が 8 未満か、最小と中間の固有値の平方根の比が 0.2 を超えたら「平面に乗らない」とする。比の値は実物レビューで決め直す。
- `CloudView.drawnNodes` も計測と共有する(計測の詳細設計 §13.5.2)。

#### 14.6.4. 遠平面と視点

- `SiteViewController` の遠平面の計算は、サイトの箱と、層が返す表示中のモデルの世界の箱の和を使う。モデルの表示の切り替え・変形の確定・読み込みの完了で求め直す。
- モデルへ視点を移す(機能設計 §13.18.4)は、`site-fit.ts` の向きを保って球を収める関数 `fitSphereView`(この機能が足す)に、モデルの箱の外接球か、記録の位置と半径 2 m を渡す。
- 計測の「見る」の `fitPointsView` は、点の組の外接球(半径の下限 1 m)を `fitSphereView` に渡す形にして 1 本にしてある(プレビュー版の取り込み。2026-11-03)。
- 遠平面の箱は、サイトの箱・POI の箱(§9.5)・表示中のモデルの箱の和とする。

### 14.7. 入力の調停の状態機械

#### 14.7.1. 持ち手の口

`CloudNavigator` の持ち手の口(計測の詳細設計 §13.9.2 の `pointerClaim`)を、ボタン・修飾キー・時刻を運ぶ形に広げる。形は計測の口に寄せ、`down(x, y, time, press)` と `click(x, y, time, press)` の後ろに押下の中身 `press`(ボタン・Shift・Ctrl・Alt・ポインタの番号)を足した(プレビュー版の取り込み。2026-11-03)。`down` が真なら以後の移動・離す・取り消しを持ち手へ渡して視点を動かさない。偽の押下は視点の操作に進み、離した位置が 3 px 以内なら `click` が持ち手へ届く。3 px は押した位置からのユークリッド距離で、ちょうど 3 px は「動いていない」に含める(本節と §14.7.2・§14.7.3 の 3 px はすべてこの意味)。計測とクロップの取っ手の持ち手は左ボタンの修飾キー無し以外に偽を返す(クリックも中身を見て受けない)。取らなかった押下の `pointercancel`(`CloudNavigator.cancel`)は、任意の `passCancel()` を列の全部の持ち手へ知らせる(クリックにはしない)。3D モデルの先は `passCancel` を調停の `cancel` として受け、`pending` を `idle` へ戻す。

パノラマの表示(§21.4.3)はナビゲータが入力を受けないので `gizmoClaim` を別に持つ。`down` は左ボタンで `gizmoHitAt(x, y)` が真か、再配置の Ctrl + 左(調停の順 2 の条件)のときだけ 3D モデルの先の `down` へ渡し、他は偽。`move`・`up`・`cancel`・`hover` は先へ、`key` はギズモのドラッグ中だけ先へ渡し、`dragging` はギズモのドラッグ中に真。`SiteViewController.panoClaim` が渡す(§21.4.4)。

印に当たらないクリックは `panoClick(x, y, time)` で受け、左・修飾キー無しの `down` と `click` を調停へ続けて渡す(点群の表示と同じ)。`site.panoOn` の間、`#selectAt` は `site.panoHides` の当たりを外して部材を問わず、`#relocateAt` は `site.groundPickable` を拾う(§21.4.4)。

`SiteViewController.useModel3d` は持ち手を [3D モデルの先、クロップの取っ手、計測、他、3D モデルの後] の順に並べる。3D モデルの先はギズモと再配置、後は選択とメニューで、どちらも `Model3dController` の `input-arbiter.ts` が判断する。この並びが機能設計 §13.11.3 の順 1〜6(クロップの取っ手は順 2 と 3 の間)になる。先の持ち手は各操作の後にカーソルを当て直す包みで列に入れ、ギズモのホバーは `grab`、ドラッグは `grabbing` をクロップの取っ手と同じ段で当てる(§13.9.2)。

#### 14.7.2. 状態と遷移

`input-arbiter.ts` の `step(state, event, context)` は次の状態と命令の列を返す純関数で、時計・カメラ・拾う口を内部で読まない(当たりは事象が運ぶ)。`context` は操作モード・計測の道具の有無・メニューの開閉・ギズモの当たりの判定の結果を持つ。

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> gizmo: 左の押下・計測の道具なし・ギズモに当たる
    idle --> relocateHold: 左の押下・再配置のモード・Ctrl
    idle --> pending: その他の押下(視点の操作へ渡す)
    gizmo --> idle: 離す・取り消し
    relocateHold --> idle: 離す(3 px 以内なら再配置)・取り消し・フォーカスの喪失・5 秒
    pending --> clickWait: 左を 3 px 以内で離す・再配置のモード
    pending --> idle: 左を 3 px 以内で離す(選択)・右を 3 px 以内で離す(メニュー)・3 px を超えた・取り消し
    clickWait --> idle: 400 ms 以内・3 px 以内の 2 回目(再配置)・400 ms の時間切れ(選択)
    idle --> menuOpen: メニューを開く命令
    menuOpen --> idle: Escape・外の押下・視点の操作・項目の選択
```

命令は `claim`・`pass`・`gizmoBegin`・`gizmoDrag`・`gizmoEnd`・`relocateAt`・`selectAt`・`openMenu`・`closeMenu`・`setTimer`・`clearTimer`。`Model3dController` が命令を、ギズモ・拾う口・`Model3dSceneService` への呼び出しに替える。

#### 14.7.3. 決めごと

- 計測の道具を選んでいる間は、`context` のギズモの当たりを常に偽にし、ギズモを隠す。選択とメニューの持ち手も `pass` だけを返す(順 3 の計測が押下を受ける)。
- スペースクリアのセッションの間は `context.gizmoOnly` が真で、ギズモの当たりの押下だけを受け、Ctrl の再配置・クリックの選択・メニューを出さない(ギズモは出したまま。§62.22)。
- 再配置のモードの単独の左クリックは、選択を 400 ms 遅らせ、その間に 2 回目のクリックが来たら選択を出さずに再配置にする。1 回目で選択が別のモデルへ移ってから再配置する誤りを防ぐためである。ダブルクリックの判定(400 ms・3 px)は計測と同じ値を `constants.ts` に置いて共有する。
- `relocateHold` と `gizmo` の間は canvas に `setPointerCapture` し、`lostpointercapture` と window の `blur` を取り消しとして扱う。ウィンドウの外で離しても状態が残らない(AC-205)。5 秒の時間切れは `setTimer` の命令で `Model3dController` が置く。
- 左の押下を `pass` するとき、表示中のモデルがあれば持ち手の `lookDelayPx()` を 3 にする(クリックで選ぶ間に視点が回らない)。無ければ 0 で、点群だけのときの見回しの手応えを変えない。
- キーの優先(機能設計 §13.11.3)は、`keyAccepted`(入力欄とダイアログ)→ メニューの持ち手(Escape)→ 計測の持ち手 → 視点、の順に `key(code)` を問う形で、持ち手の列の順に従う。3D モデルの持ち手はメニューが開いているときの Escape だけを受ける。
- 処理中(機能設計 §13.12.3)の対象のモデルにはギズモを出さない。
- `selectAt` は先に `SiteViewController.poiAt(x, y)` を問い、POI の印に当たればモデルを選ばない(POI のクリックが印を選ぶ。機能設計 §13.11.2)。
- `SiteViewController.setInputEnabled(false)`(ダイアログが開いた)は `CloudNavigator.cancel` を呼び、取った持ち手は `pointercancel` と同じく取り消す(ギズモは `gizmoEnd(cancelled)` で押した時の変形へ戻し、捕まえを外す)。取らなかった押下は `passCancel` で `pending` を消す。

### 14.8. サービスと画面の部品

#### 14.8.1. 状態の持ち主

| 持ち主 | 持つもの | 持たないもの |
|---|---|---|
| `Model3dSceneService` | 行ごとの状態(記録・版・表示・ロック・エッジ・透過・枠・未保存・読み込みの状態・競合の下書き)、選択、操作モード、座標系、移動量、基準、同時変形の参照とロックを外した順(§14.8.7) | three のオブジェクト、IPC |
| `Model3dLayer`(view) | three のオブジェクト・光源・補助の表示・GPU の解放 | 記録・版・未保存 |
| `PlacementCatalogService` | 開いているサイトの一覧の世代、操作(置く・複製・削除・保存・キャンセル・属性編集・読み直し) | 変形の値 |
| `LibraryCatalogService` | アイテムとカテゴリの写し、目録の版、選択、絞り込み | |
| `ModelLoadService` | モデルごとの読み込みの約束(重ねない)、変換結果の再利用、サイトの世代 | |
| `Model3dStorageService` | 保存先の状態の signal、塊の読み書き、操作の実行(§14.9.1)、知らせの受け口 | 一覧 |
| `UnsavedGuardService` | 確認の要求、下書き(`drafts.ts`) | |
| `Model3dBusyService` | 処理中の札・読み込みの札、書き込みの操作の排他 | |

- MM の `CadSceneService`(1 つのサービスに状態・three・IPC・ダイアログが同居)を分けるのは、three を知らない純関数と signal を単体試験で試し、描画の部分だけをカバレッジから外せるためである。
- 3D 表示のモデルの変形は `Model3dLayer` の外側の行列が正で、`Model3dSceneService` は確定(ギズモを離す・数値の入力・再配置)のたびに値を写し、未保存の印を付ける。描き直しは 1 操作 1 回(MM model3d-cad 詳細設計 §5.22 と同じ)。
- ギズモと選択の表示は描く前の同期(`Model3dController.beforeRender`)で決まるため、それらを変える口(`select`・`setLocked`・`setMode`・`setSpace`・`setReference`・`setVisible`・`setLook`・`commit` など)は状態を変えた後に描き直しを 1 回頼む(カメラを動かさなくても次の描画で出る)。
- サイトの世代は `SiteService` の `handle` で、`PlacementCatalogService` と `ModelLoadService` は `handle` の違う応答を捨てる。

#### 14.8.2. 画面の部品

`app/model3d/` に置き、見た目と項目の正は機能設計 §13.9〜§13.15 と MM の同名の部品。

| 部品 | 移植元 |
|---|---|
| `right-tabs.ts` | 新規(右パネルのタブ。`app-shell.ts` から使う) |
| `model3d-panel.ts`・`model3d-row.ts`・`model3d-ops-panel.ts`・`model3d-settings.ts` | MM `right-panel/model3d-view.ts`・`cad/cad-model-panel-base.ts` |
| `library-panel.ts` | MM `right-panel/model3d-library-view.ts` |
| `place-dialog.ts` | MM `cad/load-cad-model-dialog.ts`(カテゴリ・グループ・cad-draw を除く) |
| `item-dialog.ts` | MM `cad/add-cad-item-dialog.ts` |
| `model-preview.ts` | MM `cad/cad-model-preview.ts`(描画は `view/model3d/preview-engine.ts`) |
| `busy-card.ts`・`load-badge.ts` | MM `cad/cad-load-feedback.ts`・`cad-upload-progress.ts` |
| `view-menu.ts`・`load-error-dialog.ts`・`name-dialog.ts`・`conflict-draft-panel.ts` | 新規・MM `cad/cad-load-error-dialog.ts` |

- ライブラリから 3D 表示へのドラッグは HTML のドラッグ&ドロップで、型 `application/x-sv-library-item` にアイテムの ID だけを載せる。`viewport.ts` の `dragover` はサイトを開いていて配置に書けるときだけ受ける。
- ファイルの選択は `<input type="file">` の `File` を `arrayBuffer()` で読み、パスを使わない。

#### 14.8.3. 未保存の確認と下書き

- `UnsavedGuardService.confirm(reason)` が未保存の確認(機能設計 §13.15.2)を出す口で、`SiteService` のサイトの選択・`InstanceService` の選択・削除・ログアウト・アプリの終了がこれを先に待つ。確定なら `Model3dSceneService.discardAll()` で未保存を捨ててから進む。件数は開いているサイトの未保存と競合の下書きと、全範囲の下書きの合計とする。
- 下書きへ移す時機は「サイトを閉じる時点で未保存が残っていること」だけで決める。確認を通る閉じ方は先に捨てているので、残っていれば強制の閉じ方(トークンの更新の拒否)である。閉じ方ごとに分岐を持たないので、確認を通らない閉じ方が後から増えても失わない。
- `drafts.ts` は鍵 `インスタンスの URL + サイト ID` → `記録の ID → {読んだ版, 保存で書く中身}` の純関数の表で、`UnsavedGuardService` のメモリにだけ持つ。
- 戻す: `PlacementCatalogService` がそのサイトの一覧を初めて読めたときに表を取り出す。同じ ID で版が同じなら未保存として当て、版が違う・ID が無いものは競合の下書きにする。表から消し、戻した件数と競合の件数を上端の帯 `app:model3d-draft` に 1 回知らせる。
- 競合の下書きの「コピーとして保存」は、配置の複製(§14.9.2)と同じ操作で、元のファイルの指し方を、配置の置き場に残っていればそれ、無ければ属性 `mmviewSourceLibraryId` が指すライブラリのアイテムにする。どちらも `file-stat` で見つからなければボタンを押せない。

#### 14.8.4. アプリの終了

- メインはウィンドウの `close` を止め、`app:close-requested` を送る。レンダラは `UnsavedGuardService.confirm('quit')` の結果で `app:close` を返し、メインは許可の印を立てて閉じ直す。
- `app:close` は要求を送った後だけ受け、他は `invalidArgument`。要求済みの状態は main の純粋なモジュール `src/main/app-close.ts`(electron を import しない)に置き、`main.ts` と IPC の受け口がそれを使う。単体で試す。読み込みが終わる前(`did-finish-load` の前)の閉じる・`render-process-gone`・`unresponsive` は確認を待たずに閉じる。
- 終了の前に `Model3dBackend.dispose()` で書き込みの手を捨て、監視を止める。準備は回収に任せる。

#### 14.8.5. 設定

- `AppSettings` に `model3d: {autoPreview, selectionBox: {visible, color, opacity}, simultaneous, libraryView}` を足す。既定は機能設計 §13.16.1 と MM `cad-preview-settings.service.ts` の値、範囲の外は項目ごとに既定へ戻し、`settings:update` では拒む。`version` は 1 のまま。
- 保存先の項目 `storage: {type, options}` は `settings.json` の最上位に置き、`AppSettings` に入れない(レンダラへ出さず、`settings:update` で受けない)。`SettingsStore` は読んだ値を形を見ずに持ち、書くときにそのまま戻す(知らない種類を直して消さないため)。

#### 14.8.6. 可動モデルの変形(関節と寸法)

操作パネルの「変形」(機能設計 §13.10.2・§13.19.4)は MM の操作パネルの変形(`cad-model-panel-base.ts` の `jointRows`・`resizeRows`、`floating-panel/cad-model-float-menu.ts` の `deform` の区画)と、`cad-scene.service.ts` の関節と寸法の処理を写す。MM の 2 つの規則の系統のうち、移植元どおりの系統(MM model3d-cad 詳細設計 §4.21.5・§4.21.6)だけを持つ。従来の系統は搬入経路の POI のためのもので、SiteVantage の記録には無い。

| 持ち主 | 持つもの |
|---|---|
| `Model3dSceneService` の行の `working.attributes` | 関節の値 `JN_<関節>` と寸法 `rszeScaleX/Y/Z_<名前>`(保存で書く値の正。確定のたびに `commit` で写し、未保存の印を付ける) |
| `Model3dLayer` の中身(urdf-loader の `URDFRobot`) | 関節の定義(名前・種類・範囲)と、いま当てている姿勢 |
| `Model3dUiState`(`app/model3d/model3d-ops-panel.ts`) | 関節ごとの数値の表示の単位(実単位か %。キーはモデルの ID と関節の名前。MM は場面のサービスが持つ) |
| 操作パネル | 範囲外の知らせ(2 秒)とスライダーを動かしている間の途中の値 |

純関数は `view/model3d/urdf-joints.ts`(新規)に置く。

| 関数 | MM の該当 | 振る舞い |
|---|---|---|
| `findUrdfRobot(root)` | — | 中身を辿って `isURDFRobot` の最初のものを返す。無ければ null |
| `urdfJointInfos(robot, attributes)` | `selectedUrdfJoints` | 種類が revolute・prismatic・continuous の関節を `robot.joints` の順に返す。属性 `mimic_` で従関節とされるものを除く。範囲は `limit` のまま |
| `setUrdfJoint(robot, attributes, name, value)` | `applyUrdfJointValue`・`collectUrdfJointAttributes` | 関節へ値を入れ、`mimic_<主>_<従>` の従関節へ「値 × 倍率 + オフセット」を入れ、fixed 以外の全関節の `JN_` を返す |
| `applyUrdfPose(root, attributes)` | `restoreUrdfJointValues`・`setupResizableMeshes` | fixed でも従関節でもない関節へ `JN_` の有限の値を入れる(従関節は主関節から追従)。`JN_` が無い・読めない関節は、初めて当てたときの値へ戻す(キャンセルで値が消えたときに読み込み直後の姿勢へ戻すため)。寸法の行ごとに、名前を含む最初のオブジェクトの `scale` を行の値にする。URDF でなければ偽 |
| `urdfResizePatch(attributes, name, axis, value)` | `setSelectedResizableMeshScale`・`collectResizableMeshAttributes` | 行の 3 軸の属性を返す。行に無い名前と有限でない値は null(0 と負は受ける) |
| `urdfJointRow(info, inMeters)`・`urdfJointPercent(row, value)`・`urdfJointFromInput(row, text)`・`urdfJointFromPercent(row, text)` | `jointRows`・`jointPercent`・`onJointInput`・`onJointPercentInput`・`parseFiniteInput` | 表示の単位(回転は ° で 0.1 刻み、直動は mm で 1 刻み、`meta_valuesInMeter` のモデルは m で 0.01 刻み)への換算と丸め、範囲を超えた値の端への戻しと知らせ(上限・下限)、% の 0〜100 への丸め。空・数でない入力は null |

流れ:

1. 操作パネルは選んでいる行が変わるたび(読み込みの完了を含む)に `Model3dUiState.joints(id)` で関節の定義と値を読む。3D 表示(`viewport.ts`)がこの口に `Model3dController.urdfJoints(id)` を置く(`focus` と同じ置き方)。読み込む前・URDF でないモデルは空で、行を出さない。
2. 関節の数値の入力・% の入力・スライダーを離したときは `Model3dUiState.setJoint(id, name, value)` を呼ぶ。`Model3dController.setUrdfJoint` が層のロボットへ入れ、返った `JN_` を `Model3dSceneService.commit` で写す。スライダーを動かしている間は途中の値を覚えるだけで姿勢を変えない(MM と同じ)。
3. 寸法の入力は `urdfResizePatch` の属性を操作パネルから `commit` で写す。
4. `Model3dController.syncLayer` は、行の `JN_`・`rszeScale*_` の属性の並びと層の中身のオブジェクトを控え、どちらかが変わったら `applyUrdfPose` で層へ当て、`setCorrections` で箱と枠を求め直す。読み込みの完了・キャンセル・下書きの戻し・他者の変更による読み直しも、属性か中身が変わるのでこの 1 か所で当たる。
5. 選んでいる行が可動モデルでなくなったとき、操作モードが変形なら移動へ移す(変形のボタンは可動モデルのときだけ押せる。REQ-110)。

- 変形が効かないとき(表示中でロックを外したモデルでない。REQ-107)は、他のモードと同じく区画の入力を押せなくする。
- MM の範囲外の知らせの文言・単位の切り替え・寸法の見出し(「盤サイズ変更:<名前>」、`rsze_` を除かない)と横幅・奥行き・高さの並びをそのまま写す。

#### 14.8.7. 同時変形の参照アイテム

同時変形モード(機能設計 §13.10.2・§13.19.3)の参照アイテムの持ち方と行の印は、MM の参照アイテム(model3d-cad 機能設計 §2.11.3〜§2.11.5)を写す。

- 持ち主は `Model3dSceneService.simultaneousRef`。対象の集合は「ロックを外した行」(非表示の行・競合の下書きはロックされるので含まれない)。
- 維持の規則(MM の規則 1〜3): 集合が空なら null。今の参照アイテムが集合にあれば変えない。無い・集合の外なら、集合のうちロックを外した順の最も古い 1 件にする。ロックを外した順は、行の状態を書き換える口(`setRows`・`upsertRow`・`patchRow`・`setLocked`・`setVisible`・`markConflict`・`removeRows`)の最後で、新しく集合に入った行に単調に増える番号を付けて持つ(ロックされた・消えた行の番号は捨てる)。規則は同時変形の設定によらず働く(設定を ON に戻したときに直前の参照アイテムが生きている)。
- `setReference(id)` で利用者が選び直す。集合の外の ID は無視し、同じ行を押しても外さない。
- 一覧の行(`model3d-row.ts`)は、同時変形が ON で表示中・ロックを外した行にだけ、照準の形(同心円と十字)のボタンを右端のボタンの左に出す。参照アイテムの行は塗りとアクセントの色、他は淡色の輪郭で、押すと `setReference` を呼び、選択を変えない。集合の行の左端にアクセントの色の帯(4 px)を出す。OFF のあいだはどちらも DOM に置かない。
- 移動・回転の中心: ON のとき、ギズモは参照アイテムの外側に付け(移動と回転。スケールは選んでいる 1 件)、ギズモのドラッグと操作パネルの ± は参照アイテムの原点と姿勢を中心・軸にして集合の全部を動かす。参照アイテムが変形を止める行(処理中・読み込む前)なら選んでいる行に付ける。
- MM から持たないもの: 参照アイテムが無いときの警告の帯(REQ-56)、3D 表示の参照アイテムの印と掴めない印、集合の輪郭(MM model3d-cad 機能設計 §2.11.6・§2.11.7)。選んでいる行がロック中のときに移動・回転を受ける読み替え(同 §2.11.10)も持たず、操作パネルは選んでいる行が変形できるときだけ押せる。

#### 14.8.8. ライブラリの既定の画像

サムネイルの無いアイテムと読めないサムネイルに出す既定の画像(機能設計 §13.13・§13.24)はアプリが持つ。MM の `noimage.png`(テナントの保存先に置く 1 枚。`cad-library-noimage-key`)に当たるもので、SiteVantage は保存先に置かず、`library-catalog.service.ts` の定数 `NO_IMAGE_URL`(SVG の `data:` の URL。CSP の `img-src data:` で出せる)にする。

- 画像の決め方は純関数 `libraryThumbnailSource(item, inputs)`(MM `cad/library-thumbnail-source.ts` の写し)。`inputs` は読めたサムネイルの URL の表、読めなかったアイテムの ID の集合、既定の画像を出せるか。
  - サムネイルがあり URL があればそれ。読んでいる間は拡張子のバッジ。
  - サムネイルが無い、または読めなかった(保存先から読めない・`img` の読み込みの失敗)なら既定の画像。MM は登録済みで読めないサムネイルを拡張子のバッジにするが、SiteVantage は機能設計 §13.13 に従い既定の画像にする。
  - 既定の画像を出せなかった(`img` の読み込みの失敗)ら拡張子のバッジ。
- 状態の持ち主はライブラリのパネル(`library-panel.ts`)で、URL の表・読めなかった集合・既定の画像を出せるかを signal で持つ。
- 配置の行のアイコン(`model3d-row.ts`)も、アイコンがあるのに読めないときは同じ既定の画像を出す(機能設計 §13.24)。アイコンの無い行は空の枠のまま。

### 14.9. 失敗時の戻し

#### 14.9.1. 操作の実行

書き込みの操作は `Model3dStorageService.run(kind, steps)` で行う。`run` は操作 ID を作り、`Model3dBusyService` の排他を取り、準備の段を順に送り、最後に公開を 1 回呼ぶ。

1. 準備の段(`prepare-begin` → `write-chunk` → `write-finish`、`prepare-copy`)の失敗は、`reauthResumable` なら手を保って待ち、それ以外は `op-abort` を送って失敗で終える。`op-abort` の失敗は捨てる(回収が消す)。
2. 公開の応答が `outcomeUnknown` なら `op-query` を、応答から 1 秒後と、さらにその 3 秒後の計 2 回まで送る。`done` なら成功、`prepared` なら公開を同じ操作 ID で送り直し、`none` なら失敗とする。1 回目の照会が `outcomeUnknown`・`network` なら 2 回目を送り、2 回とも失敗したら「結果が不明」(`outcomeUnknown`)で終え、準備は回収に任せる。
3. 公開の失敗(`conflict` を含む)は `op-abort` を送って失敗で終える。記録は前のままである。
4. どの終わり方でも排他を解き、処理中の札を消してから知らせる。

公開の後にレンダラが行うこと(一覧に足す・表示する・選ぶ)は成功の後だけで、失敗の後に一覧を書き換えない。

#### 14.9.2. 操作ごとの段

残る状態の正は機能設計 §13.20.4・§13.22.5。

| 操作 | 準備の段 | 公開 |
|---|---|---|
| ローカルのファイルから置く | モデル(`prepare-begin`)、アイコン | `placement-put`(新規) |
| ライブラリから置く | モデルとサムネイル(`prepare-copy`) | 同上 |
| 複製・競合の下書きをコピーとして保存 | 元のモデルとアイコン(`prepare-copy`) | 同上 |
| 保存・キャンセルの後の保存 | なし | `placement-put`(更新、操作 ID なし) |
| 属性編集 | アイコンを替えるときだけアイコン | `placement-put`(更新) |
| アイテムの登録 | モデル、サムネイル | `library-put`(新規、作るカテゴリ名) |
| アイテムの編集 | 差し替えるモデル・サムネイル | `library-put`(更新) |
| 削除(配置・アイテム) | なし | `placement-remove`・`library-remove`。`filesLeft` は件数に数えて知らせる |

- 一括の操作(複製・削除・保存)は 1 件ずつ `run` を呼び、1 件の失敗で止めない。排他は一括の全体で 1 回取る。
- サイトを閉じた(`aborted`)操作は知らせない。

#### 14.9.3. 一覧の読み直し

- `PlacementCatalogService` は読み直しの要求に世代の番号を付け、`model3d:changed` が続いても実行中の読み直しは 1 本に保ち、終わった時点で次の要求があれば 1 回だけ読み直す。古い世代の応答は捨てる。
- 突き合わせ(機能設計 §13.21.3)で「無くなった」の未保存の行は、`Model3dLayer` から外して GPU を解放し、行を競合の下書きにする。
- 段 B の保存先で、公開の応答の後に読み直した記録が自分の書いた中身と違えば、`Model3dSceneService` はその行を競合の下書きにする(上書きされた側の内容を残す)。比べるのは保存先が返す版ではなく、`shared/model3d-api.ts` の正規化した中身である。

#### 14.9.4. 上端の帯の再試行

機能設計 §13.24 の「通信できない・回数の制限・再認証で再開できる」の知らせに、帯の中のボタンを出す。MM の CAD の機能は上端の帯に再試行を持たないので、振る舞いはこの節で決める。

- `NoticeService.reportStorage(target, error, retry?)` は、やり直しの関数を対象ごとに 1 つ持つ(同じ対象の次の知らせで置き換え、`clear`・`clearPrefix` で捨てる)。
- `NoticeService.action(notice)` が帯のボタンを決める。`reauthResumable` は「ログイン」(`Model3dStorageService.startAuth()` を呼ぶ。認証の後は待っていた操作が同じ操作 ID で続く。§14.9.1)。`network`・`rateLimited` はやり直しの関数があるときだけ「再試行」。他の種別はボタンを出さない。
- `NoticeService.retry(target)` は知らせとやり直しの関数を消してから、関数を 1 回呼ぶ。回数の制限で待つ時間が分かるときは文言に秒を出し、ボタンはいつも押せる(待たずに押した失敗は同じ知らせに戻る)。
- やり直しの関数は「失敗した操作を同じ引数でもう一度呼ぶ」もので、次の失敗の知らせに渡す: 配置(`PlacementCatalogService.place` の同じ要求。`Model3dStorageService.run` の `RunOptions.retry` を通す)、キャンセルの読み直し、競合の下書きの「コピーとして保存」と「破棄」、アイテムの削除、カテゴリの削除。一括の操作の件数の知らせ(成功と失敗の件数)と、ダイアログの中に出す失敗には出さない(やり直す対象が利用者の選び直しで変わるため)。

### 14.10. 試験の読み取りの口

本体 §3.4 の 3 つの条件がそろうときだけ置く。

| 口 | 内容 |
|---|---|
| 環境変数 `SITE_VANTAGE_TEST_STORAGE` | `memory-a`・`memory-b` なら段 A・段 B の偽の保存先(`memory-storage.ts`)を使い、`unknown` なら知らない種類として「使えない」にする。無ければ設定のとおり |
| `globalThis.__siteVantageTest.storageFault(rule \| null)` | `faulty-storage.ts` に失敗の規則を置く。規則は口の操作の名前・種別・回数・「成立させてから応答を失う」の印。ローカルの保存先にも掛かる |
| `faulty-storage.ts` の差し込み(単体試験と共通の試験が使う) | 失敗の規則のほかに次を持つ。知らせの落とし(`dropChanges(n)`: 次の n 件の変更の知らせを受け手へ渡さない)、再同期の起こし(`resync()`: 見ている受け手へ全件の照合 `ids: null` を送る)、読み比べと書き込みの間の割り込み(`interleave(op, fn)`: 段 B の保存先で、次の `op` の読み比べの後・書き込みの前に `fn` を待つ。偽の保存先が読み比べと書き込みを分けて持つ口を使う)、束の外の書き手の口(`external()`: 自分の書き込みの抑止を通らない書き手で、知らせの対象になる。ローカルは置き場のファイルを直接書き、偽の保存先は内部の表を直接替える) |
| `storageStats()` | 保存先の種類・状態・段、開いている書き込みの手・写しの数、監視の数、回収の結果の累計 |
| `storageRecover()` | 回収を今すぐ呼ぶ。猶予の 24 時間は `SITE_VANTAGE_TEST_STORAGE_GRACE_MS` で縮められる |
| レンダラの `globalThis.__siteVantageTestRenderer.model3d()` | 行(ID・タイトル・表示・ロック・未保存・競合・読み込みの状態・位置・クォータニオン・スケール・原点の画面の px)、選択、操作モード、ギズモのハンドルの画面の px、下書きの件数、変換と再利用の回数、直前の読み込みの時間、`renderer.info.memory`、光源の名前の列 |
| レンダラの `pickAt(x, y)`・`project(point)` | 拾う口の結果(種類・点・法線)と、サイト座標の点の画面の px |

- レンダラの口は E2E が Playwright の `page.evaluate` で直接読む(本体の `memoryBudget` のようにメインを経由しない)。
- 置き場の並び(AC-181)とパスの外への書き込み(AC-225)は、E2E が `SITE_VANTAGE_TEST_USER_DATA` のフォルダを直接見て確かめ、口を足さない。パスを越える名前は E2E が `window.siteVantage` の口から直接送る。
- `scripts/package/verify.ts` の束に無いことを見る文字列に、`storageFault`・`SITE_VANTAGE_TEST_STORAGE`・`memory-storage` を足す。

### 14.11. 単体試験の対象とカバレッジの除外

#### 14.11.1. 対象

単体試験しやすい分け方: 保存先は `fs` を実際の一時フォルダで使い、three を使う部品は WebGL の無い Node で three のオブジェクトだけを作って試す。DOM と WebGL に触れるのは `app/model3d/`・`preview-engine.ts` と worker の入口だけである。

| 対象 | 試すこと |
|---|---|
| `local-storage.ts`・`local-files.ts`・`local-staging.ts`・`local-catalog.ts`・`local-paths.ts`・`local-watch.ts` | 共通の試験(§14.11.2)に加え、置き場の並び、パスの外への名前とリンクの拒否、一時ファイルと準備の位置、目録の原文の残し方、監視と照合の 5 秒、自分の書き込みの抑止 |
| `model3d-backend.ts`・`ipc.ts`・`shared/model3d-api.ts`・`preload.ts` | 引数の検証と上限、取り回し番号の引き当てと `aborted`、手と写しの寿命と時間切れ、知らせの 500 ms のまとめ、種別の写し |
| `storage-registry.ts`・`storage-credentials.ts`・`settings-store.ts` | 知らない種類で「使えない」、資格情報の規則、`storage` の項目を消さない |
| `model3d-storage.service.ts` | 操作の実行(§14.9.1)の各分岐、塊の読み書きの進み、`reauthResumable` の再開 |
| `placement-catalog.service.ts`・`library-catalog.service.ts`・`model3d-scene.service.ts`・`unsaved-guard.service.ts`・`drafts.ts` | 突き合わせ、競合の下書き、下書きの移しと戻し、一括操作の件数、確認の件数 |
| `model-loader.ts` と形式別のローダ | 13 形式の振り分け、バイト列からの読み、URL の書き換え、`json`・`gltf` の拒否。web-ifc と occt-import-js は差し替えた偽で試し、wasm を読まない |
| `input-arbiter.ts`・`mesh-pick.ts`・`plane-fit.ts`・`relocation.ts`・`model-transform.ts`・`load-corrections.ts`・`model3d-layer.ts`・`gizmo.ts` | 状態機械の遷移と命令、奥行きの尺度、法線、面の当てはめの閾値、変形と属性の往復、描く順の材質の設定、解放 |
| `urdf-joints.ts` | 関節の列挙と従関節、関節の値と寸法の属性の往復、姿勢の当て直し、表示の単位の換算と範囲(§14.8.6) |
| 静的検査 | CSP の 2 か所が同じで `'wasm-unsafe-eval'` があり `'unsafe-eval'` が無い、`.wasm` の MIME、`angular.json` の wasm の資産、ローダが `fetch` を呼ばない、メインの model3d が `console` を直接呼ばない |

#### 14.11.2. 保存先の共通の試験

`test/main/model3d/storage-contract.ts` は保存先を作る関数を受けて同じ試験の束を流す関数で、`LocalStorageProvider`(一時フォルダ)・`MemoryStorageProvider`(段 A・段 B)・それらを `FaultyStorage` で包んだものに当てる。新しい保存先はこの束を通すことを表へ足す条件にする(機能設計 §13.6.4)。

- 確定・公開の応答の消失: 成立させてから `outcomeUnknown` を返させ、照会が `done` を返し、同じ操作 ID の公開の再送が 2 件目を作らない。
- 同時の編集: 同じ版で 2 回保存し、段 A では 2 回目が `conflict`、段 B では読み直しで違いが見つかる。目録の別のアイテムの同時の保存は両方成り立つ。
- 認証の期限切れ: 準備の途中で `reauthResumable` を返させ、`startAuth` の後に同じ操作 ID で続けて公開できる。
- 通知の取りこぼし: 知らせを落とさせ、全件の照合の知らせ(`ids: null`)の後の一覧で変更が見える。
- 回収: 古い準備と参照されない置き場が消え、新しいものは残り、移しの途中(`moving`)が前へ進む。

#### 14.11.3. カバレッジの除外

`vitest.config.ts` の除外に次を足す。

- `src/renderer/view/model3d/occt.worker.ts`(worker の入口。中身の変換は偽で試す)
- `src/renderer/view/model3d/preview-engine.ts`(WebGL の描画)
- `app/model3d/**` は本体の `src/renderer/app/**` の除外に含まれる。

`memory-storage.ts`・`faulty-storage.ts` は試験の口でだけ束に入るが、共通の試験の対象なので除外しない。

### 14.12. 対応関係

単体試験のケースは単体試験仕様のパーツ `test-unit/model3d*.yml` の `design_ref` から引く。

| 機能設計 § | 実装対象 |
|---|---|
| §13.3・§13.6.4 | `storage-provider.ts`・`memory-storage.ts`・`faulty-storage.ts`・`model3d-storage.service.ts` |
| §13.3.5・§13.3.8 | `local-staging.ts`・`model3d-backend.ts`・`model3d-storage.service.ts` |
| §13.4 | `storage-registry.ts`・`storage-credentials.ts`・`settings-store.ts` |
| §13.5 | `local-storage.ts`・`local-files.ts`・`local-catalog.ts`・`local-paths.ts`・`local-watch.ts` |
| §13.7 | `shared/model3d-api.ts`・`model3d-backend.ts`・`ipc.ts`・`preload.ts`・`main.ts` |
| §13.9〜§13.14 | `app/model3d/*`・`model3d-scene.service.ts`・`placement-catalog.service.ts`・`library-catalog.service.ts`・`model3d-busy.service.ts` |
| §13.11.3 | `input-arbiter.ts`・`model3d-controller.ts`・`cloud-navigator.ts`・`site-view-controller.ts` |
| §13.15・§13.16 | `unsaved-guard.service.ts`・`drafts.ts`・`confirm-dialog.ts`・`settings.service.ts` |
| §13.17 | `model-loader.ts`・形式別のローダ・`occt.worker.ts`・`app-protocol.ts`・`index.html`・`angular.json` |
| §13.18 | `model3d-layer.ts`・`model-load.service.ts`・`site-view-controller.ts` |
| §13.19 | `pick.ts`・`mesh-pick.ts`・`plane-fit.ts`・`gizmo.ts`・`relocation.ts`・`model-transform.ts`・`urdf-joints.ts` |
| §13.20〜§13.22 | `placement-catalog.service.ts`・`library-catalog.service.ts`・`model3d-storage.service.ts` |
| §13.23 | `model-load.service.ts`・`occt-result-json.ts` |
| §13.24 | `notice.service.ts`・`notice-bar.ts`・`i18n/*.json` |

### 14.13. 既知の制約

- 計測との共有: `pick.ts`・`CloudView.drawnNodes`・持ち手の口は計測と共有する(プレビュー版の取り込みで計測の形に寄せて 1 つにした)。
- クロップとドールハウス: 3D モデルはクロップの箱の外と、階の切り取りの高さより上と、ドールハウスの裏側でも隠さない(機能設計に決めが無いため。§13.26)。点群だけを切り、メッシュの拾う源もクロップと天井で落とさない。
- オフライン: キャッシュ(PIN)から開いたサイトでもメインは配置の範囲を渡し、ローカルの保存先はそのまま読み書きできる(保存先はこの PC。要件 §7.2。単体試験 UT-1530)。
- 主スレッドの解析: IFC と URDF の ZIP の解析は主スレッドで行い、大きなファイルではそのあいだ視点の操作が止まる(要件 §7.13.2)。
- ローカルの段 A の範囲: 版の照合と `rename` の直列化はこのプロセスの中だけで、同期のツールなど外の書き手がその間に書いた変更は上書きしうる。外の書き手の変更は 5 秒以内の照合で見つける。
- 下書きの寿命: 下書きはレンダラのメモリにだけあり、レンダラが落ちて読み直したときにも消える。
