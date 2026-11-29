<!-- detailed-design.md の分割パーツ(5. 主要な処理のプログラムレベル処理フロー)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 5. 主要な処理のプログラムレベル処理フロー

### 5.1. ログイン

状態遷移の正は機能設計 §2.9.2、応答の扱いは §4.2。実装上の決めごとは次のとおり。

- 承認の URL は `{instance}/?mandate={encoded}&supplicant=SiteVantage`(インスタンスの直下。2026-11-06 まで `/` を省いていてサーバの転送に頼っていた)。`shell.openExternal` へ渡すのは `AuthFlow` の 1 か所だけで、URL の先頭が登録済みのインスタンスと一致することを確かめる。
- `validate` の前に 3 秒待つ。期限は `expiration`(UNIX 秒の絶対時刻)で、数値に読めない・過去の値なら開始から 10 分とする。
- `validate` の判定は表のとおりで、`reason` への写しは次のとおり。
  - 応答に拒否を表す値がある(`denied` か `rejected` が真): `denied`。ガイドの応答にこの項目は無く、ある場合にだけ効く。
  - `expired` が真、4xx、または 3 つとも偽のまま期限を過ぎた: `expired`。
  - `exchanged` が真、または交換の失敗: `failed`。
  - 通信の失敗・5xx: `confirmFailing` を真にして続ける。
- 交換の後(`completeLogin`)と復元の更新の成功の後、`loggedIn` の `fresh` になった時点で利用者の情報(`GET /api/user`)を読む(§59.3)。読めなくてもログインは失敗にしない。

### 5.2. 認証付きの要求

`authorizedFetch(request)` の順序は次のとおり。

1. アクセストークンが無い、または JWT の `exp` まで 60 秒未満なら `ensureFresh` する。`exp` を読めないトークンは期限不明として 401 に任せる。
2. 使ったトークンを控えて要求する。
3. 401 なら、現在のトークンが控えと同じなら `ensureFresh` し、違えば今のトークンで、1 回だけ再要求する。2 回目の 401 は `forbidden`。

`exp` が読めたら §4.4 の時期にタイマーを置き、要求が無くても更新する。保存の refresh token を持つインスタンスは、選択した時点で `restoring` から更新を始める。

`ensureFresh` はインスタンスごとに実行中の Promise を 1 本にまとめる。更新の結果の扱いは次のとおり。

- 400・401・403: refresh token を消して `loggedOut(refreshRejected)` にし、開いているサイトを閉じる。待っていた要求は `aborted`。
- 通信の失敗・時間切れ・429・5xx・形の合わない 200: `refresh` を `stalled` にし(`restoring` からも `loggedIn` の `stalled` へ入る)、その要求を `network`・`server`・`invalid` で返す。トークンは消さない。次の要求か `auth:retry` でやり直す。
- 更新の開始時に認証の世代を控え、ログアウトや削除で世代が変わっていたら結果を捨てる。

`update_refresh_token` はアクセストークンの更新の成功の後に試す。refresh token の JWT の `exp` と `iat` が読めれば残りが発行時の半分以下のときだけ、読めなければ毎回とする。結果の扱いは次のとおりで、どの失敗でも今の refresh token を使い続ける。

- 成功: 置き換えて保存する。保存に失敗してもメモリの値は新しいものにする。
- 拒否(400・401・403): このインスタンスでは更新できないものとして、この refresh token では二度と試さない。期限が来るとアクセストークンの更新が拒否され、ログインし直しになる。
- 通信の失敗・時間切れ・429・5xx・形の合わない 200: 10 分後と次のアクセストークンの更新の成功の後に試す。

### 5.3. 署名付き URL

`signedBase(dataset)` の順序は次のとおり。

1. キャッシュがあり、今が取り直しの時刻以前なら返す。取り直しの時刻は受け取った時刻(メインの時計)から、有効な長さ `L = expires_at_millis - 受け取った時刻` の `L - min(60 秒, L / 2)` 後とする(`L` が 0 以下なら使い回さず、次の呼び出しで発行し直す)。有効な長さが 2 分以上なら従来どおり期限の 60 秒前になる。
2. `storage_prefix` ごとに実行中の発行があればそれを待つ(ガイドの「並列に要求しない」)。
3. 発行し、相対なら `new URL(url, instance)` で解決し、`address-policy.ts` の検証を通してから置き、オリジンを `OriginAllowlist` へ足す。

署名付き URL の発行は `signedBase` の 1 か所だけで行い、データセットを開く・ファイルの本文の GET・キャッシュの ETag の HEAD・HEAD を拒まれたときの Range 0-0 の GET・403 の後の取り直しは、どれもこれを通す(発行の口を別に持たない)。

ファイルの URL は MM の `getSignedUrl` と同じく、`pathname` の末尾へ `{site}/{prefix}/{file}` を足してクエリを保つ。

取得が 403 を返したら、そのベースをキャッシュから消して再発行し、1 回だけやり直す。これは §5.5 の再試行の回数に数えない。やり直しも 403 なら `forbidden`。

`address-policy.ts` の検証は次のとおりで、外れたら `invalid` とし、許可へ足さない。IVION の応答を信じて内部ネットワークへ要求を出さないためである。

- オリジンがインスタンスと同じなら通す(登録は利用者の判断なので、私設の IVION が相対で返す形を含む)。
- それ以外は `https:` だけを受ける。
- ホストが `localhost`・`*.localhost`・`*.local`、または IP のリテラルで次の範囲なら拒む: `0.0.0.0/8`・`10.0.0.0/8`・`100.64.0.0/10`・`127.0.0.0/8`・`169.254.0.0/16`・`172.16.0.0/12`・`192.168.0.0/16`・`::`・`::1`・`fc00::/7`・`fe80::/10`・これらへ写る `::ffff:0:0/96`。
- 名前なら `ses.resolveHost` で引き、返ったアドレスが 1 つでも同じ範囲なら拒む。引けなければ `network`。
- §3.4 の試験の口でも緩めない(偽の IVION は同じオリジンで返すので最初の規則で通る)。

### 5.4. サイトとデータセットの準備

`site:open` は前のサイトを閉じ、版が未取得なら `version.json` を読み(下記)、`GET datasets` を読み、`handle` と一覧を返す。

版の判定: 応答の `version` の先頭の `X.Y.Z` を数値で比べ、11.9.5 より古ければ全データセットの `streamable` を偽(`oldVersion`)にする。読めたらインスタンスごとにメモリへ持つ。通信の失敗・404・形の違いは判定を飛ばして次へ進み、知らせを出さず、次の `site:open` で読み直す。応答の項目はガイドに無く、kke での確認が要る。

`point_cloud_type` が `POTREE2` でないもの(`notPotree2`)、`reference_system_id` を持たないもの(`noReferenceSystem`)も `streamable` を偽にする。レンダラは表示の切り替えによらず、`streamable` の全データセットについて次の 2 つを行う。

`dataset:open` の順序は次のとおり。

1. 署名付き URL を得る。
2. `site_transform` を読み、12 項目がすべて有限の数値であることを確かめる。取れなければそのデータセットの失敗とし、単位行列へ退避しない。`matrix` は行優先の 12 項目で返し、`CloudView` が `Matrix4.set` へ入れる。
3. `metadata.json` を読み、`dataset-compat.ts` で適合を判定する(下記)。JSON として読めなければ `invalid`、適合しなければ `unsupported`。
4. 可視性の `metadata.json` を読む。404 なら `visibility` は null(全点を描く)で、それ以外の失敗はデータセットの失敗とする。読めたら同じく適合を判定する。
5. 両層の階層の根の塊とファイルの大きさ・ETag を読み、版を求める(§8.2.3)。根はレンダラの最初の要求へ 1 回だけ返す。

適合の条件は次のすべてとする。

- 点群: `encoding` が `BROTLI`。`attributes` が配列で、各項目の `name` が文字列、`size` が正の整数。`position`(`int32` × 3)と `rgb`(`uint16` × 3)がある。`scale` が 3 つの正の有限の数値、`offset` と `boundingBox` の `min`・`max` が 3 つの有限の数値で `min < max`。`hierarchy.firstChunkSize` が正の整数で 64 MiB まで。
- 可視性: `encoding` が `BROTLI`。`hierarchy.firstChunkSize` の条件は同じ。マスクの長さは読むときに確かめる。

階層の根は `cloud:read-hierarchy` で offset 0、size `firstChunkSize` を読む。可視性があれば同じく可視性の層の根も読み、両方を worker で解析して `node-tree.ts` に入れる。ここまでの失敗はデータセットの失敗で、行の印と再試行で `dataset:open` からやり直す(見出しの数に入れない)。`spacing` が正でなければ根の箱の最長の辺 ÷ 128(BE と同じ)。

階層の読みの契約は MM に従う。レコードは 22 バイトで、下位 4 bit が種別(0 通常・1 葉・2 PROXY)、可視性の階層では上位 4 bit が 0 部分可視・1 全可視・2 全不可視。ガイドに揺れがあっても MM を正とする。

- `readHierarchyChunk` は塊 1 つと先頭の名前を受け、実ノードと proxy を分けて返す。PROXY のレコードは後続の塊を指すだけで点数に数えない。
- proxy の塊の先頭のレコードは同じ名前の実ノードで、木へ入れるときに proxy を置き換える。
- offset と size が `Number.MAX_SAFE_INTEGER` を超えるノードは木に残し、読むときに `invalid` にする。

### 5.5. ノードの読み込み

選択(`lod-selector.ts`):

- 重みの大きい順に取り出す。足すと上限を超えるなら打ち切る。段が 8 を超えるノードは読まず子も足さない。視錐台の外は捨てる。
- 取り出したのが未読の proxy なら点数に足さず、結果の `proxies` へ入れて次へ進む。木が広がったら選び直す。
- `FULLY_INVISIBLE` のノードは点数 0 で扱い、読まずに子の探索だけを続ける(子が可視でありうるため)。

読み込み(`CloudView` の `#pump`):

1. 選択の順に、未読み込みで読み直しの待ちでないノードと proxy を、合計 32 本まで、§4.1 の予算を予約できる間だけ出す。
2. proxy は点群の塊と、可視性があれば可視性の層の同じ名前の塊を読み、両方そろってから木へ入れる。
3. ノードは可視性の木を引く。全可視なら点群だけ、部分可視なら点群とマスクを同時に読む。可視性の木に無いノードと未知の種別は `invalid` の失敗にする(ガイドは 2 つの木が同期すると定めるので、ズレはデータの異常である)。
4. worker で復号し、`Points` を作って隠して足し、描画のたびに 20 ノードずつ見せる。

メイン(`node-fetcher.ts`):

1. `handle` と範囲を検証し、Range で取る。受けるのは 206 で、`Content-Range` の始まりと終わりが `offset` と `offset + size − 1` に一致するものだけとする。本文は流しながら数え、`size` を超えたら中断する。終わりの長さが `size` と違えば `invalid`。
   200 は本文を読まずに要求を中断して `invalid` とする(再試行しない)。全体を受信して切り出さない。要件の「サイト全体を落とさない」とメモリの予算のためである。
2. `cloud:read-node` は `brotliDecompress` を `maxOutputLength: expectedBytes` で呼び、長さが一致しなければ `invalid`。
3. 世代を照合して(§5.7)、バイト列を返して手放す。

再試行: データ(署名付き URL の先のファイル)の `network`・`server` は 1 秒・3 秒・9 秒の後の計 3 回やり直す。待ちは取り消せる。API はやり直さず、利用者の再試行に任せる。他の種別はやり直さない。

### 5.6. 座標変換と視点

全体表示と範囲の表示の箱は、一覧の `bounding_box_*` を `parseContentBox` で読んだ `DatasetOpened.contentBox` を使う(形が合わなければ `metadata.boundingBox`)。`metadata.boundingBox` は八分木のために立方体へ広げてあるので、LOD のノードの箱にだけ使う。

演算の順と精度は次のとおりで、順を入れ替えない。`a` は軸(x・y・z)。

| 段 | 式 | 精度と場所 |
|---|---|---|
| 1. 整数 | `i[a]` = Morton の復号(語の読みは MM `decodeMortonPosition`) | 符号なし 32 ビット(`>>> 0`)。worker |
| 2. データセット座標 | `d[a] = i[a] × metadata.scale[a] + metadata.offset[a]` | 倍精度。worker |
| 3. ノード基準 | `l[a] = d[a] − nodeMin[a]`。`nodeMin` は `rootBox` から `node-box.ts` で倍精度のまま求める | 倍精度で引いてから Float32 へ 1 回だけ丸める。worker |
| 4. データセットへ戻す | `T`: `Points.position = nodeMin` | 倍精度の `Matrix4`。主スレッド |
| 5. サイト座標 | `S`: `Group.matrix` に `{r11, r12, r13, tx; r21, r22, r23, ty; r31, r32, r33, tz; 0, 0, 0, 1}` を行優先で `Matrix4.set` | 倍精度。`matrixAutoUpdate` は偽 |
| 6. カメラ基準 | `MV = V × S × T` を three が倍精度で掛ける | 掛けた後に Float32 の uniform になる |
| 7. 頂点 | `projectionMatrix * modelViewMatrix * vec4(l, 1.0)` | シェーダ |

- `position` の属性自身の `scale` と `offset` は当てない(BROTLI の位置は MM・BE ともに metadata の値だけを使う)。
- `S` を頂点へ焼き込まない。BE の `modelMatrix` と `viewMatrix` を別に掛ける形は、サイト座標が原点から遠いと Float32 の行列どうしで桁が落ちるので使わない。
- ノードの箱はデータセット座標で、子の分け方は `shared/node-box.ts`。LOD はカメラの位置を `S` の逆で移して判定する。

上は +z(`ViewCameras` と同じ)。色の管理は切る(`ColorManagement.enabled = false`)。出力は線形のまま(`LinearSRGBColorSpace`、トーンマッピング無し)で、光を受ける材質の結果も符号化しない。IVION 12.1.6 のレンダラも色の管理を切って出力 `LinearSRGBColorSpace` で描き、画面へ写す段にガンマ補正を持たないので、同じ見え方になる(光源は model3d 詳細設計 §14.6.1)。

視点は次のとおり。

- サイトの箱: 準備の済んだデータセットの metadata の範囲を `siteBox` で移した和。表示の切り替えでは変えない。失敗したデータセットは含めない。
- 準備の済んだとは、`dataset:open` と階層の根の読み込みの成功である。遅いデータセットや失敗したデータセットを待たない。
- 初期視点(`site-fit.ts`): 最初に準備できたデータセットの時点で箱の中心を向き、仰角 −45°、外接球が縦横の画角の狭いほうに収まる距離へすぐ移し、LOD の選択を始める。
- 後からデータセットが準備できたら箱を広げる。利用者が視点を動かしていなければ視点を当て直し(最後に視点を置いたのが全体を表示なら §5.6.1 の `#fitBox`、そうでなければ `#fit` の外接球の規則)、動かしていれば動かさない。「全体を表示」は §5.6.1 の求め方で今の箱を収める。
- 遠平面はカメラから箱の最も遠い点までの距離の 1.01 倍(下限 1.1 m)で、カメラか箱が変わるたびに合わせる。近平面は 0.1 m。

#### 5.6.1. 全体を表示の収め方(2026-11-06)

機能設計 §2.5.1 の「全体を表示」を、外接球ではなく箱の 8 頂点で今の向きのまま収める。計算は純関数の `src/renderer/view/fit-box.ts` に置き、`SiteViewController`・`PaneView` は呼ぶだけにする。

- 頂点: クロップ中は `cropCorners(クロップの箱)`(回った直方体)、そうでなければ `boxCorners(見せる範囲)`(`showBox(サイトの箱, 天井, null)`。サイドの固定は `#lockBox()` の表示しているデータセットの箱)。注視点は頂点の重心 `cornersCenter`(直方体なら箱の中心)。
- 写す座標: 頂点から重心を引き、カメラの右 `rightAxis(yaw)`・上 `upAxis(yaw, pitch)`・視線 `direction(yaw, pitch)` へ内積で写して (x, y, z) とする。余白 `FIT_MARGIN = 0.02` で k = 1 − 0.02。
- 透視 `fitBoxDistance(corners, cam, aspect, fovY)`: tanV = tan(fovY ÷ 2) × k、tanH = tanV × aspect として、注視点から視点までの距離 d = max(FIT_NEAR_M, 頂点ごとの |x| ÷ tanH − z、|y| ÷ tanV − z、FIT_NEAR_M − z)。頂点 (x, y, z) の画面の正規化座標は x ÷ ((d + z) tanH ÷ k) なので、最大の頂点がちょうど k に来る最小の d で、最も手前の頂点の奥行き d + z は近平面 FIT_NEAR_M を下回らない。
- 平行投影 `fitBoxOrthoHeight(corners, cam, aspect)`: 見える高さ h = max(FIT_BOX_MIN_HEIGHT_M(0.1 m), 2 × max(頂点の |y|、|x| ÷ aspect) ÷ k)。
- `fitBoxView(corners, cam, aspect, orthoHeightPx)`: 注視点・距離・置く視点(位置 = 注視点 − 視線 × 距離、向きと画角は cam のまま、縮尺は持たない)・平行投影の縮尺 `orthoMpp`(透視は null)を返す。`orthoHeightPx` は平行投影なら描く面の高さ(px)、透視なら null。縮尺は h ÷ orthoHeightPx を `clampOrthoMpp` で挟んだもので、平行投影の距離は 縮尺 × 300(オービットの縮尺の式 `orbitToCamera` で同じ縮尺になる。詳細設計 §53.2)。
- `fitOrbitState(o, fit, keepFree)`: オービットの注視点と距離だけを替える(方位・仰角・画角・`pitchMax` は保つ)。クロップのオービット(keepFree)でなく、`pitchMax` を持ち仰角が 0° 以下なら `pitchMax` を外して普段のオービットへ戻す(機能設計 §45.3)。
- `SiteViewController.fitSite` → `#fitBox()`: 平面図の間は `fitPlan(null)` のまま。視点・見せる範囲が無ければ `#fit()`(最初の視点の規則)。固定の間は `#placeLock(lock, true)`(下)。そうでなければ状態の視点(オービットは `orbitToCamera(状態)`、一人称は状態の cam。動きの途中の補間の視点は使わない)の向きで `fitBoxView(#fitCorners(見せる範囲), 視点, 縦横比, 平行投影なら描く面の高さ・透視なら null)` を求め、オービットなら `setOrbit(fitOrbitState(状態, 結果, クロップ中))`、一人称ならクロップ中も一人称のまま(クロップとカメラの種類は独立。§45.2)、平行投影の間は `setOrtho(真, 縮尺)` の後に `navigator.set(結果の視点)`。カメラの種類は変えない。`#userMoved` を偽、`#fitKept` を真にしてすぐ選び直す。`addPrepared` は `#userMoved` が偽のとき、`#fitKept` が真なら `#fitBox()`、偽なら `#fit()` で当て直す(全体を表示の後に箱が広がっても外接球へ戻さない。2026-11-06)。`#fitKept` は `setDatasets` で偽に戻す(利用者が動かした後は `#userMoved` が真なので当て直さない)。
- `#placeLock(lock, fit = 真)`: トップ・ボトムは `flatLockCamera(cam, lock, 箱の中心)` の向きで `fitBoxView` を求め、位置を (中心 x, 中心 y, 中心 z ± 距離) にし、平行投影の間は `setOrtho(真, 縮尺)`。サイドは `orbitToCamera(sideLockOrbit(中心, 方位, 1, 画角))` の向き(仰角 0°)で求めた距離を、透視は 0.5 m〜距離の上限、平行投影は `clampOrthoDistance` に丸める。fit の真で呼ぶのは `#fit`(箱が広がったときの当て直し)と `#fitBox` なので、固定の間の当て直しも同じ求め方になる。
- `PaneView.fitBox(crop)`(§58.16): 帯の「全体を表示」から `Pane3d` が効いている箱(`#effectiveBoxSignal`。`off` と、`linked` でプライマリが切っているときは null)を渡す。頂点は箱があれば `cropCorners`、無ければ `boxCorners(サイトの箱)`。視点が無ければ `fit()`、箱が無い・パノラマの表示の間は偽。固定の間は `#placeLock(lock, true, 方位なし, 頂点)` で上と同じ求め方。そうでなければオービットは `setOrbit(fitOrbitState(状態, 結果, 偽))`、一人称は平行投影なら `setOrtho(真, 縮尺)` の後に `navigator.set(結果の視点)`。`fit()`(視点がまだ無いとき・設定を当てたとき)は外接球の規則のまま。
- 使わない所: 最初の視点と、全体を表示を押す前の当て直し(`#fit`・`fitView`・`orbitView`)、POI・3D モデル・BIM の部材へ寄せる `fitSphere`、計測の「見る」`fitPoints` は外接球のまま。

### 5.7. キャンセルと失敗の扱い

- 世代: 照合する段と破棄の範囲は機能設計 §4.7。サイトの世代は `handle` で使い回さない。データセットの世代はレンダラの札で、メインでは `handle` を照合し、データセットを消すときは `cloud:cancel` で切る。`dataset:open` の応答と階層の塊(木へ入れる前)も同じく照合する。
- 読み込みの取り消し: 選択から外れたら `AbortController.abort()` → `bridge.service.ts` が `cloud:cancel` → メインの fetch を切る。解凍はキャンセルできないので結果を捨てる。worker の復号は次の列へ渡る前に確かめる。
- サイトの切り替え: `site:open` が前の `SiteSession` を閉じて親の `AbortController` を切る。レンダラは `CloudView.reset()` のあと新しい `handle` で始める。古い `handle` の要求は `aborted`。
- ノードと塊の失敗: `#failedNodes` へ時刻と一緒に入れ、読めた点は残す。BE の `#fail` のようにデータセットごと捨てない(REQ-21)。30 秒は選ばれても読み直さない。子は選択の対象のままである。状態行の再試行でこの表を空にして選び直す。成功すれば件数から消える。
- GPU のメモリ不足: 振る舞いは機能設計 §2.5.2。契機は `webglcontextlost` で、復帰を待って描き直す。

### 5.8. ログ

- `safe-log.ts` の引数は固定の事象名と `kind`・`status`・データセット ID・件数(`count`)・コード(`codes`。大文字・数字・下線だけの語。形の違うものは落とす。bundle の警告の種類に使う。§72.6.4)だけで、文字列の URL やエラーのオブジェクトを受ける形にしない(UT-9354)。
- `src/main` の `console` の直接呼び出しは `safe-log.ts` だけに限る。
- `ses.fetch` の例外のメッセージには URL が含まれうるので、`kind` へ分類したら捨てる。

### 5.9. 接続先の検証と通信先の判定

`normalizeInstanceUrl(input)` の規則は機能設計 §2.4.1。形の誤りは `invalidUrl`、`https:` でなければ `notHttps`(§3.4 の例外を除く)。

`OriginAllowlist` は通信専用セッションの `webRequest.onBeforeRequest` で判定し、登録済みインスタンスのオリジンと、開いているサイトの署名付き URL のオリジンだけを通す。この受け手はリダイレクトの先にも呼ばれる。

- インスタンスのオリジンは `instances:add`・起動時の読み込みで足し、`instances:remove` で消す。署名付き URL のオリジンは §5.3・§2.3 に従う。
- 取り消しを数える(§3.4 の `blocked()`)。
- `onBeforeSendHeaders` で、インスタンスのオリジン以外への `X-Authorization` を外す。リダイレクトでトークンが CDN へ渡らないためである。

証明書の検証を無効にする設定(`setCertificateVerifyProc`・`ignore-certificate-errors`・`certificate-error` での許可)を入れない。

ウィンドウの `backgroundColor`(機能設計 §2.11)はメインの定数に持つ。
