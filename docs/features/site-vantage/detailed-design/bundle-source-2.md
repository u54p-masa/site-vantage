<!-- detailed-design.md のパーツ(§72 手元の bundle を開くの続き。§72.10 の IVION にしか無かった機能を bundle で使う(統合の手順 6))。節番号(§)は通し番号。§72.1〜§72.9 は bundle-source.md。目次: ../detailed-design.md -->

### 72.10. IVION にしか無かった機能を bundle で使う

上位は統合の手順 6 の設計(`docs/integration-step6-design.md`)。手順 3 で bundle では押せなくした機能のうち、IVION へ何も書き込まず結果を手元に置くもの(AI のラベル付け・メッシュ化とタイル化メッシュ・BIM・プレート・3D モデルの配置とライブラリと簡易物理)を、bundle(NVD を含む。以下同じ)でも IVION のサイトと同じ操作で使う。どれも IVION から読むのはパノラマの一覧と `.nvr`、点群のファイル、階だけで、`BundleSession` はこれらを IVION と同じ形で返している(§72.5)。POI・地理座標・キャッシュは今のまま押せない(§72.7.6)。IVION のサイトの動きは変えない。

#### 72.10.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/bundle/bundle-store.ts` | `bundleScopeUrl(recordKey)`(§72.10.2) |
| `src/main/ipc.ts` | `#openBundle` がファイルの `stat` から bundle の種を作って `BundleSession` に渡し(§72.10.5)、`#scope` を置いて `#emitSite` を呼ぶ。`#emitSite` が各サービスへ `source: #session` を渡す。`placementScope` が bundle でも `#scope` を返す(§72.10.3) |
| `src/shared/bridge-api.ts` | `BUNDLE_CAPABILITIES` の `aiLabel`・`mesh`・`bim`・`plate`・`model3d` を真(§72.1.3) |
| `src/main/bundle/bundle-session.ts` | 点群の `metadata.json` の `probe`・`fetchTo`、bundle の種(`bundleVersionSeed`)からの点群の版(`datasetVersionOf`)と点群のファイルの `etag`(§72.5.3・§72.10.5) |
| `src/main/plates/plate-paths.ts` | `isPlateInstanceId`(UUID か記録の鍵)で、置き場所のパスと削除の印が記録の鍵を受ける(§72.10.2) |
| `src/renderer/volume/overlap-drop.ts` | `withoutOverlapLosers`(重なりの整理の負けの点を除く共通の helper。§72.10.5) |
| `src/renderer/ai/ai-run.ts`・`bim/bim-run.ts`・`mesh/mesh-run.ts`・`plates/plate-run.ts`、`src/renderer/app.config.ts` | 読んだ点を渡す `sink` で負けの点を除く。`app.config.ts` は AI・メッシュ・タイル化メッシュ・BIM・プレートの工場に判定(`overlapJudge`)を渡す |
| `src/renderer/physics/index-run.ts`・`overlap-key.ts`・`index-cache.ts`、`services/model-physics.service.ts`、`src/shared/model-physics.ts` | 簡易物理の索引を作る読みで負けの点を除き、鍵に判定の要約 `overlap` を入れる(`PHYSICS_INDEX_FORMAT` 4。§65.4.1・§65.5.1)。`app.config.ts` は簡易物理の工場に判定・`pending`・SHA-256 を渡す |
| `src/renderer/services/cloud-overlap.service.ts` | 判定がまだ決まっていないかの `pending`(§74.5.1) |
| `src/renderer/services/bundle-entry.ts`・`app/viewport.ts` | コメントだけ(`physicsSite`・`canPlace` は旗を見ているので、動きは旗が真になっただけで変わる) |

描画側の入口(右の区画・プロジェクトエクスプローラーの種類・ビューポートの 3D モデル)は旗だけを見ているので、画面のつなぎは変えていない(§72.10.6 の確かめ)。

#### 72.10.2. 置き場所の範囲と記録の鍵

- bundle を開くと、IVION のサイトと同じく `Backend` が `#scope`(`PlacementScope`)を置く。`instanceUrl` は `bundleScopeUrl(記録の鍵)` = `https://bundle.invalid/<記録の鍵>`、`siteId` は `BUNDLE_SITE_ID`。`.invalid` は名前の引けない予約の名前(RFC 2606)で、`normalizeInstanceUrl`(`true` を渡しても渡さなくても)を同じ値で通る(UT-9859)。どの IVION のインスタンスの URL とも重ならない。
- この URL は置き場所の鍵にだけ使い、通信しない(各サービスは読みを `source` に頼む。§72.10.4)。
- 各サービスの置き場所は IVION と同じ決まりで、この範囲から決まる。
  - AI のラベル・メッシュ・タイル化メッシュ・BIM・3D モデルの配置: `StorageProvider`(ローカル)。鍵は `instanceUrl` の正規化の後の SHA-256 と `siteId`。
  - プレート: `userData/plates/db/<記録の鍵>/<サイト ID>.sqlite`。`plate-paths.ts` の `isPlateInstanceId` が UUID と記録の鍵(`isBundleRecordKey`)だけを受け、ほかの形(記録の鍵に似た形を含む)は `invalidArgument`(UT-9890〜UT-9892)。どちらの形も `[0-9a-f-]` と `bundle-` だけなので、パスにしても外へ出ない。削除の印(`.removed`)の読み戻しも両方の形を受ける。実行の作業の置き場(`runWorkDir`)は UUID のまま。
  - 簡易物理の索引: `userData/model-physics/<記録の鍵>/…`(§65.5)。bundle の種が作れない(`stat` の失敗)ときは残らない(§72.10.5)。
- 同じ serial の bundle は同じ記録の鍵になるので、開き直す・置き場所を移す・パスの違う写しを開くと前の結果が出る。パスの違う写しは入口の一覧では別の行になる(行はパスごと。§72.6.2)が、記録は共有する(FT-5094)。違う serial の bundle、IVION のサイトとは混ざらない(UT-9858・FT-5095)。
- bundle の行を消しても記録は消さない(§72.6.2)。IVION のインスタンスを消したときの AI・プレートの `instanceRemoved` の bundle 版は作らない。画面から bundle の記録を消す手段も無い。

#### 72.10.3. `Backend` のつなぎ

- `#openBundle` は `#scope` を置き、`#emitSite({ handle, scope })` を呼ぶ(§72.6.4 の 7)。手順 3 の、ビューアにだけ知らせる作りはやめた。
- `#emitSite` は開いているサイトの読み込みの口 `#session`(IVION なら `SiteSession`、bundle なら `BundleSession`)を `source` として、AI ラベル・メッシュ・タイル化メッシュ・BIM・プレートの `siteOpened` へ渡す(UT-9852)。

| 知らせる先 | bundle のとき | IVION のとき(今と同じ) |
|---|---|---|
| ビューア | `{ handle, siteId: BUNDLE_SITE_ID, source, pinned: null, offline: false, disk: null }` を 1 回(UT-9854)。IVION の枝は `#selectedId` をインスタンスとして扱う(`cache.offlinePins`・`#reasonOf`・`viewerDisk`)ので通さない | PIN・オフライン・ディスクのキャッシュを引いて 1 回 |
| AI ラベル・メッシュ・タイル化メッシュ | `{ handle, scope, source }`(メッシュ系は `crop`・`readFloors` も) | 同じ形 |
| BIM | 同上と `siteName`。`siteName()` は選んでいる bundle の行の名前(`BundleRecord.name`。`sites:list` の 1 件と同じ。UT-9857) | `sites:list` で控えたサイトの名前、無ければ `String(siteId)` |
| プレート | `instanceId` は `#recordKey`(`bundleRecordKey(serial)`。UT-9853) | `#recordKey`(インスタンスの ID。今の `#selectedId` と同じ値) |
| `onSiteChanged` の聞き手(3D モデル) | `{ handle, scope }`(UT-9304) | 同じ |

- `placementScope(handle)` は bundle でも `#scope` を返す(UT-9851)。閉じた番号は今までどおり `aborted`(UT-9855)。bundle の後に IVION のサイトを開くと、範囲と各サービスの知らせは IVION のものに替わる(UT-9858)。IVION の知らせの引数は変えていない(UT-9856)。
- `siteClose()` は今のまま(`#emitSite(null)` が `ai`・`plates`・`mesh`・`tiled`・`bim`・`viewer` の `siteClosed` を 1 回ずつ呼ぶ。UT-9855)。
- AI のサービスは `BundleSession` の形の `source` でも、パノラマの一覧(`siteImages`)と点群の版を返す(UT-9861・UT-9862)。メッシュ・タイル化メッシュ・BIM が頼る `ai.siteImages`・`ai.capabilities` も bundle で返る。

#### 72.10.4. 通信の決まり

- bundle を開いている間、IVION と外のネットワークへは出ない。置き場所の範囲の URL(`bundle.invalid`)へも通信しない(通信する道が無い)。
- ただし、AI のラベル付け・プレート・メッシュ・BIM が使う手元の推論の部品(127.0.0.1 の推論のポート。`src/main/ai/inference-client.ts`)への通信は許す。推論の部品はアプリの一部で、IVION のサイトでも同じ通信をしており、手元から出ない(作る人の判断。手順 6 の設計 §2.3)。
- 試験の見方: FT-5043(機能を動かさずに開くだけ)は今のまま 127.0.0.1 を含めて 0 件。機能を動かす E2E(FT-5088・FT-5089〜FT-5094・FT-5096・FT-5097)は `e2e/support/bundle.ts` の `watchTraffic(app, 許さないポート)` で、main の `diagnostics_channel`(`http.client.request.start`・`net.client.socket`・`undici:request:create`)・通信の遮断の数・レンダラの外への要求を見張り、`offenders()` が空であることを見る。許さないのは、宛先が `127.0.0.1`・`localhost` でない・宛先かポートが分からない・ポートが許さないポート(偽 IVION のポート)に入る通信、遮断の増え、レンダラの `app:`・`blob:`・`data:`・`devtools:` 以外の要求。`offenders()` は、つなぐ途中で宛先がまだ分からないソケットがあれば、宛先が埋まるまで少し(3 秒まで)待ち直してから判定する。見張りはアプリのプロセスの中なので、起こし直した後は張り直し、使い終えたら `stop()` で main の購読・追ったソケットに付けた `once` の聞き手(まだ発火していないもの)・レンダラの聞き手を外す。

#### 72.10.5. 気を付ける所

- **パノラマの無い bundle・NVD**: 区画は押せる。パノラマの一覧が空のとき、AI のラベル付けは空の一覧(FT-5096)、プレートは読み取りの対象が 0 枚で実行が押せない(FT-5093)で、どちらも誤りで止まらない。メッシュ(パノラマの色付け)・BIM(根拠のパノラマ)は、IVION でパノラマの無いサイトを開いたときと同じくパノラマを使う段を飛ばす。
- **重なりの整理(§74)**: 重なりの整理が入のとき、負けの点は描かれず、計測とクリックの拾いでも飛ばされる(§74.4.4)。AI のラベル付け・メッシュ化・タイル化メッシュ・BIM・プレートが描画側の全解像度の読み(`FullResReader`)から受け取る点からも、負けの点を除く(見えている点だけが対象)。
  - 手順 6 で確かめたとき、これらの読みは負けの点を含んでいた(表示が保持しているノードの写しも、読み直したノードも、`svOverlap` の印を見ていなかった)。直した。
  - 除くのは共通の helper `withoutOverlapLosers(node, source, judge)`(`src/renderer/volume/overlap-drop.ts`)。判定は `CloudOverlapService` が入のときの `judge()`(切・表が無ければ null)で、`app.config.ts` が AI・メッシュ・タイル化メッシュ・BIM・プレートの各実行の依存 `overlapJudge()` に渡す。判定が null・負けが無ければノードをそのまま返す。あれば負けの点を位置・色・点の数から除いた新しいノードを返し、元の点の番号(`indices`)は保つ(ラベルの番号と合う)。元のノードの配列は書き換えない(表示が保持している配列を共有しても壊れない)。メッシュ化は点の段階とパノラマの奥行きの補いの両方で除き、読んだ点の数にも負けを数えない。
  - 判定は実行の初めに 1 回だけ取り、実行の間は同じ判定を使う(AI・BIM・メッシュ化・タイル化メッシュ・プレート。タイル化メッシュは `TiledRun.start` で 1 回取り、各タイルの MeshRun へ `MeshRunOptions.overlapJudge` で同じ判定を渡す。ノードごとに取り直すと、1 回の実行の中で表の世代が混ざるため。実行の初めに判定が null なら何も除かない。UT-9930〜UT-9933・UT-9935)。メッシュ化の読みの段の進みは、除いた後の点でなく読んだノードの `points` を数える(重なりの整理が入でも 1 に届く。UT-9934)。
  - これらの実行は、重なりの整理が数えている途中でも待たず、その時の判定(数え終える前なら途中の表か null)で除く。利用者が実行を始めた時点の見た目と合わせるため。簡易物理の索引だけは、ディスクに残して使い回すので、表ができ上がるまで待つ(下の「簡易物理の索引」)。
  - プレートも位置の推定に全解像度の点を使うので、同じく負けの点を除く(UT-9863・UT-9864)。重なりの整理を入にすると、プレートの 3D の位置は切のときと違うことがある。
  - 簡易物理の索引(§65.4.1)も全解像度の読みで作るので、同じ helper で負けの点を除いてから worker へ流す(手順 6 の残りの直し。UT-9924)。判定は `app.config.ts` が `ModelPhysicsDeps.overlap` に渡し、索引の鍵には判定の表と格子の中身の要約 `overlap` を入れる(`PHYSICS_INDEX_FORMAT` 4。§65.5.1。UT-9920〜UT-9923・UT-9925)。重なりの整理の入切・表の更新はスペースクリアの立体の変化と同じく鍵を替えて索引を用意し直す。入で数え終えるまで(`CloudOverlapService.pending`。§74.5.1)は索引を作らず待ち(数えている間の世代ごとに作り直さない。bundle を入のまま開き直したとき、表の届く前に負けを含む索引で置き場を上書きしない)、数え終えた判定で作る(UT-9926〜UT-9929)。
  - 見本の bundle(§72.9)の既定はデータセットが 1 つなので、E2E では負けの点の除きは起きない。除きは単体試験(UT-9863・UT-9864・UT-9870〜UT-9873・UT-9875〜UT-9878・UT-9880〜UT-9883)で見る。
- **点群の版**: `BundleSession` は、bundle の種(開いたファイルの大きさ・更新の時刻・serial。§72.5.3)から求めたデータセットの版を、点群の 3 つのファイル(`hierarchy`・`octree`・`cloud/metadata.json`)の ETag の代わり(`"bv-" + 版`)として `probe`・`fetchTo` で返す。点群の版(§15.8.3)の覚えは 3 つのファイルの `{etag, length}` を見るので、同じ bundle を開き直すと覚えが効き、hierarchy.bin を読まない。zip を置き換えると(大きさか時刻が変われば)ETag が変わって求め直す(UT-9912・UT-9913)。覚えの鍵は記録の鍵の範囲(`bundleScopeUrl`)とデータセットの ID なので、同じ serial のパスの違う写しを交互に開くと覚えが書き替わり、そのたびに求め直す(正しさは変わらない)。
  - NVD も 1 つの zip のファイルなので bundle と同じく種を持つ。`stat` の失敗では種が null で、`etag` も null のまま(覚えが効かず、開くたびに hierarchy.bin を全部読んで求める。覚えのファイルにも書かない。UT-9862)。
  - 版の求めは `{ prefixPath: 'cloud/metadata.json' }` を `probe`・`fetchTo` で読む。手順 3 の `BundleSession` はこの形を引けず `notFound` を返していたので、AI のラベル付けが「点群を読めません」で止まっていた。要約が持つ `metadata.json` の中身を返すように直した(§72.5.3。UT-9874)。
- **簡易物理の索引**: `BundleSession.datasetVersionOf` が bundle の種からの版を返す(§72.5.3)ので、main の索引の置き場所(§65.5)は bundle でも鍵に版を足して書き、次に同じ bundle を開いたときに読む(IVION の FT-4701 にあたる。UT-9915・FT-5097)。zip を置き換えると版が変わり、照合で外れて作り直す。
  - NVD も bundle と同じく索引を残す。`stat` の失敗では版が null なので、今までどおり main の索引の置き場所は開けず(`physicsIndexOpen` が null)書けない(`beginPut` が偽)。描画側の `PhysicsIndexCache`(§65.5.4)は読みの null と書きの偽を黙って受け、索引をディスクに残さずに開くたびにメモリで作り直す(簡易物理は動く)。
- **3D モデルの行**: 行の ID は置き場所が作る UUID で、記録の鍵を UUID として扱う所は無い。開き直した行は非表示・ロックで始まる(IVION と同じ)。簡易物理には箱のクロップが要る。

#### 72.10.6. IVION を前提にしている所の確かめ

旗を見ずに IVION のサイトを前提にしている所(インスタンスの URL を画面に出す・`#selectedId` を UUID として扱う・IVION の行の名前を引くなど)を、機能ごとに確かめた。

| 機能 | 確かめた所 | 結果 |
|---|---|---|
| AI のラベル付け・BIM | `src/main/bim/**`・AI ラベルと BIM の描画側 | 範囲は `instanceUrl` の形の鍵で `bundleScopeUrl` を通る。`siteName` は bundle の行。見つけた漏れは点群の `metadata.json`(§72.10.5)と重なりの整理の負けの点(§72.10.5)で、どちらも直した |
| メッシュ・タイル化メッシュ | `Backend` の知らせ・`MeshService`・タイルの記録の鍵 | IVION 前提の所は無い。重なりの整理の負けの点を直した |
| プレート | 置き場の meta の `instanceUrl`・描画側のプレートの所 | meta の `instanceUrl` は `bundleScopeUrl` で、同じ bundle なら開き直しても同じなので照らしが通る。描画側に `instanceUrl` や IVION 前提の分岐は無い。置き場所のパス(§72.10.2)と重なりの整理の負けの点(§72.10.5)を直した |
| 3D モデル・ライブラリ・簡易物理 | main の配置の置き場所・行の ID・簡易物理の索引の置き場所 | `normalizeScopeUrl` は `bundleScopeUrl` をそのまま通し、画面にインスタンスの URL を出す所は無い。コードの直しは要らなかった(コメントだけ) |

#### 72.10.7. 試験

| 見るもの | 単体試験 | 機能試験 |
|---|---|---|
| 置き場所の範囲・`Backend` の知らせ・旗 | UT-9851〜UT-9860(UT-9856・UT-9858 は IVION のサイトの知らせの引数を値で見る。と、期待を直した UT-9261・UT-9303・UT-9304・UT-9307・UT-9319・UT-9321・UT-9322・UT-9346・UT-9355) | FT-5040(押せない区画が POI だけ) |
| AI のサービス・点群の版 | UT-9861・UT-9862・UT-9874・UT-9910〜UT-9914 | FT-5088・FT-5096 |
| 重なりの整理の負けの点 | UT-9870〜UT-9873(`withoutOverlapLosers`)・UT-9877・UT-9878(AI のラベル付け)・UT-9875・UT-9876(BIM)・UT-9880〜UT-9883(メッシュ化)・UT-9930〜UT-9935(判定の取り方・進み)・UT-9863・UT-9864(プレート)・UT-9920〜UT-9929(簡易物理の索引と鍵・判定を待つ) | — |
| BIM | UT-9857 | FT-5089 |
| メッシュ化・タイル化メッシュ | UT-9880〜UT-9883 | FT-5090・FT-5091 |
| プレート | UT-9890〜UT-9892 | FT-5092・FT-5093 |
| 3D モデル・簡易物理 | UT-9851・UT-9858・UT-9915 | FT-5094・FT-5095・FT-5097(索引をディスクから読み直す) |

FT-5088〜FT-5094・FT-5096・FT-5097 は、動かしている間の `offenders()` が空であること(§72.10.4)を見る(FT-5095 は IVION のサイトへ切り替えるので見ない)。結果が残ることは、FT-5088・FT-5090・FT-5092・FT-5097(起こし直して同じ bundle を開く)と FT-5094(同じ serial の別のパスの写しから開く)で見る。E2E の bundle は、見本の bundle(`makeSampleBundle`)か、偽 IVION のほかの見本のサイトを同じ形に詰めた `siteBundle`(`e2e/fake-ivion/sample-bundle.ts`)で作り、推論の部品の導入とクロップの箱は `launchWithBundle` の `install`・`crop` で起こす前に置く。
