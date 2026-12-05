# 統合の手順 6 の設計: IVION にしか無かった機能のうち、手元で動くものを bundle でも使えるようにする

状態: **実装した(2026-12-05。計画 [integration-step6-plan.md](integration-step6-plan.md)、ブランチ `integration-step6`。記録は [integration-plan.md](integration-plan.md) §4.17)**。案 A を利用者が選んだ(2026-12-05)。実装で変わったことは §9。SiteVantage の設計書では詳細設計 §72.10・要件 REQ-1248。
書いた日: 2026-12-05。上位の計画は [integration-plan.md](integration-plan.md) §6「次」の (2)。

## 1. 何をするか、なぜか

手順 3 の段 5(integration-plan §4.8 のタスク 7)で、bundle を開いている間は IVION にしか無い機能の入口を押せなくした(SiteVantage の詳細設計 §72.7.6)。その中で次の 6 つの機能を、bundle(NVD を含む。以下同じ)を開いているときにも、IVION のサイトと同じ操作で使えるようにする。

| 機能 | `SiteCapabilities` の旗 |
|---|---|
| AI のラベル付け | `aiLabel` |
| メッシュ化・タイル化メッシュ | `mesh` |
| BIM | `bim` |
| プレート | `plate` |
| 3D モデルの配置・ライブラリ・簡易物理 | `model3d` |

なぜ: 統合の目的は、覚えるアプリと操作を 1 つにすること。この 6 つは IVION へ何も書き込まず、結果を手元(userData)に置き、IVION から読むのはパノラマの一覧と .nvr、点群のファイル、階だけである(調べた結果は §3)。bundle を開いた画面はこれらをもう IVION と同じ形で返している(詳細設計 §72.5)。押せなくしていたのは、つなぎ込みを手順 3 の範囲の外にしたからで、機能の性質の都合ではない。

## 2. 目標と、目標にしないもの

### 2.1. 目標

- bundle を開いているとき、右のツールバーの AI のラベル付け・プレート・メッシュ・BIM・3D モデル・ライブラリの区画が押せ、IVION のサイトと同じように動く。プロジェクトエクスプローラーとビューポートの 3D モデルの扱い(参照の種類・配置・簡易物理)も同じ。
- 結果(ラベル・メッシュ・BIM・プレートの記録・3D モデルの配置・簡易物理の索引)は、bundle の記録の鍵(`bundleRecordKey(serial)`。詳細設計 §72.6.1)ごとに手元に置く。同じ bundle を開き直す・置き場所を移す・パスの違う写しを開くと、前の結果が出る。違う serial の bundle とは混ざらない。
- IVION のサイトを開く動き、IVION のサイトでの 6 つの機能の動き、マスク・重なりの整理・上面図の動きは変えない。

### 2.2. 目標にしないもの

- **POI**(`poi`): IVION のサーバに書き込む機能。bundle で使うには POI を手元に置く仕組みを新しく作ることになるので、要ると分かってから別に決める。今のまま押せない。
- **地理座標**(`geoRef`): bundle に座標系の情報が入っているかを、実物の bundle で確かめていない。今のまま押せない。
- **キャッシュ・PIN・オフライン**(`cache`): IVION のデータを手元へ写す機能で、bundle には当たらない。今のまま押せない。
- IVION のインスタンスを消したときに消える記録(AI・プレートの `instanceRemoved`)の、bundle 版。bundle の行を消しても記録は消さない今の決まり(詳細設計 §72.6.1)をそのまま当てる。画面から bundle の記録を消す手段は作らない。

### 2.3. してはいけないこと

- bundle を開いている間に、IVION・外のネットワークへ出る。合成の置き場所の URL(§4.1)へ通信してはならない。
- ただし、AI のラベル付け・プレート・メッシュ・BIM が使う手元の推論の部品(127.0.0.1 の推論のポート。`src/main/ai/inference-client.ts`)への通信は許す(作る人の判断: 推論の部品はアプリの一部で、IVION のサイトでも同じ通信をしている。手元から出ない)。FT-5043(機能を動かさずに開くだけの試験)は変えずに「0 件」のまま。6 つの機能を動かす E2E では、偽の IVION のポートと 127.0.0.1 の外への通信が 0 件であることを見る。
- bundle の結果と IVION のサイトの結果が、同じ置き場所に混ざる。

## 3. 今の作り(調べた結果)

| 機能 | IVION から読むもの | 書き込み | 結果の置き場所と鍵 | 止めている所 |
|---|---|---|---|---|
| AI のラベル付け | パノラマの一覧(`readApi('images')`)・.nvr(`probe`・`fetchTo`)・点群の版(metadata・hierarchy・octree の `probe`・`fetchTo`) | なし | `StorageProvider`(ローカル)。鍵は `PlacementScope`(`instanceUrl` の正規化の後の SHA-256・`siteId`) | `Backend.#emitSite` が IVION のときだけ `ai.siteOpened` を呼ぶ(`src/main/ipc.ts` の `#emitSite`) |
| メッシュ・タイル化メッシュ | パノラマ・点群の版・階(`readSiteModel`)。点は描画側から | なし | 同じ `StorageProvider`。タイル化の作業は userData | 同上(`mesh`・`tiled`) |
| BIM | パノラマ(`ai.siteImages`。AI のサービスがサイトを持っている必要がある。メッシュ・タイル化メッシュも `ai.siteImages`・`ai.capabilities` に頼る)・点群の版・階 | なし | 同じ `StorageProvider`(サイトの文書 `bim` と GLB) | 同上(`bim`)。`siteName` はインスタンスのサイトの行から引く |
| プレート | パノラマ・.nvr | なし | `userData/plates/db/<インスタンスの ID>/<サイト ID>.sqlite`。インスタンスの ID は UUID の形しか受けない(`src/main/plates/plate-paths.ts` の `isPlateUuid`) | 同上(`plates`。`instanceId` に `#selectedId` を渡す) |
| 3D モデル・ライブラリ・簡易物理 | なし | なし | `StorageProvider`(`PlacementScope`)、簡易物理の索引は `userData/model-physics/<記録の鍵>/…`(描画側の `physicsSite` はもう記録の鍵で引く) | `Backend.placementScope` が bundle で `unsupported`。`#openBundle` は `#scope` を置かない |

どれも、描画側の入口は `SiteService.capabilities` の旗で押せる・押せないが決まる(右: `disabledRightSections`、プロジェクトエクスプローラー: `refKindsFor`、ビューポート: `model3d`)。main 側の各サービスは `source` を `PanoSourcePort & CloudVersionSource`(プレートは `PanoSourcePort`)として受け、`BundleSession` はこの形を満たしている。`BundleSession` の `probe`・`fetchTo` は `etag: null` を返すので、点群の版は覚えが効かず、開くたびに hierarchy.bin を読み直して求める(§5.3)。

## 4. 作り

### 4.1. bundle の置き場所の範囲(`PlacementScope`)

bundle を開いたら、IVION のサイトと同じく `#scope` を置く。

- `instanceUrl` は `https://bundle.invalid/<記録の鍵>`(`bundleScopeUrl(recordKey)`。`src/main/bundle/bundle-store.ts` に置く)。`.invalid` は名前の引けない予約の名前(RFC 2606)で、`normalizeInstanceUrl` を通る(https で、利用者名・クエリ・フラグメントが無い)。どの IVION のインスタンスの URL とも重ならない。
- `siteId` は `BUNDLE_SITE_ID`。
- この URL は置き場所の鍵にだけ使う。この URL へ通信する道は無い(各サービスは通信を `source` に頼む)。§2.3 を守っていることは、bundle を開いて 6 つの機能を動かす E2E で通信 0 件を見て確かめる(§6)。

各サービスの鍵はこの範囲から決まるので、置き場所は IVION のどのインスタンスの鍵とも違う。同じ serial の bundle は同じ鍵になる(§2.1)。

### 4.2. `Backend` のつなぎ

- `#openBundle` は `#scope = { instanceUrl: bundleScopeUrl(recordKey), siteId: BUNDLE_SITE_ID }` を置き、ビューアにだけ知らせていたのをやめて、IVION と同じく `#emitSite({ handle, scope })` を呼ぶ。
- `#emitSite` は、AI・メッシュ・タイル化メッシュ・BIM・プレートに `source: this.#session`(IVION なら `SiteSession`、bundle なら `BundleSession`)を渡す。
- ビューアへの知らせは、今の `#emitSite` の枝が `#selectedId` を IVION のインスタンスとして扱う(`cache.offlinePins`・`#reasonOf`・`viewerDisk`)ので、bundle(`#bundle !== null`)のときはこの枝を通らず、今 `#openBundle` が送っている `{ handle, siteId: BUNDLE_SITE_ID, source, pinned: null, offline: false, disk: null }` をそのまま送る。ビューアへの知らせが 1 回だけであることを単体試験で見る。
- プレートの `instanceId` には `#selectedId` でなく `#recordKey` を渡す(IVION のサイトでは同じ値)。
- BIM の `siteName` は、bundle なら bundle の行の名前(`BundleRecord` の表示の名前)。無ければ今と同じく `String(siteId)`。
- `placementScope` は bundle でも `#scope` を返す(`unsupported` をやめる)。
- `onSiteChanged` の聞き手(3D モデル)には、もう `#emitSite` の経由で届く。
- `siteClose` は今のまま(`#emitSite(null)` が全部の `siteClosed` を呼ぶ)。

### 4.3. プレートの置き場所

`plate-paths.ts` のインスタンスの ID の確かめを、UUID または bundle の記録の鍵(`isBundleRecordKey`)を受けるように広げる。パスに使う値の形を確かめてからパスにする今の守りは保つ(どちらの形も `[0-9a-f-]` と `bundle-` だけ)。削除の印(`.removed`)の読み戻しも、両方の形を受ける。

### 4.4. 旗

`BUNDLE_CAPABILITIES` の `aiLabel`・`mesh`・`bim`・`plate`・`model3d` を真にする。`poi`・`geoRef`・`cache` は偽のまま。`IVION_CAPABILITIES` は変えない。描画側はこの旗だけを見ているので、画面のつなぎを別に変える所は無いはず(作るときに、旗を見ずに IVION を前提にしている所が無いかを確かめる。§5.4)。

## 5. 気を付ける所

### 5.1. パノラマの無い bundle・NVD

NVD や、パノラマを含まない bundle でも区画は押せる。パノラマの一覧が空のとき、AI のラベル付け・プレート・メッシュ(パノラマの色付け)・BIM(根拠のパノラマ)は、IVION でパノラマの無いサイトを開いたときと同じ動き(空の一覧・パノラマを使う段を飛ばす)にする。誤りで止まってはならない。

### 5.2. 重なりの整理との関係

重なりの整理(詳細設計 §74)が入のとき、負けの点は描かれず、計測とクリックの拾いでも飛ばされる。AI のラベル付け・メッシュ・BIM が描画側から受け取る点にも、計測と同じく負けの点を含めない(見えている点が対象)。今の描画側の点の集め方がこの決まりに沿っているかを作るときに確かめ、沿っていなければ合わせる。

### 5.3. 点群の版の覚え

bundle は ETag を返さないので、点群の版(§15.8.3)は開くたびに hierarchy.bin を全部読んで求める。読み取りプロセスが解凍を終えるまで待つことがある。版はラベル・メッシュ・BIM の「点群が変わったか」の判定に使うので、正しさは変わらず、遅くなるだけ。今の段では直さない(実物の bundle で遅さが問題になれば、`BundleSession` が解凍したファイルの大きさと更新の時刻から ETag の代わりを返す形を考える)。

### 5.4. IVION を前提にしている所

描画側・main 側に、旗を見ずに IVION のサイトを前提にしている所(インスタンスの URL を画面に出す、`#selectedId` を UUID として扱う、IVION の行の名前を引く、など)が残っていないかを、機能ごとに確かめる。見つけたら記録の鍵と bundle の行で引く形に直す。

## 6. 確かめ方

- 単体試験: `Backend` が bundle で `#scope`・各サービスの `siteOpened`(`source` が `BundleSession`、プレートの `instanceId` が記録の鍵)・`placementScope` を返すこと。プレートの置き場所が記録の鍵を受け、他の形を拒むこと。`BUNDLE_CAPABILITIES` の値。
- E2E(見本の bundle `e2e/fake-ivion/sample-bundle.ts` と、偽の推論 `e2e/fake-inference` を使う): bundle を開いて、AI のラベル付け・メッシュ・BIM・プレート・3D モデルの配置がそれぞれ IVION のサイトと同じ流れで最後まで動き、開き直すと結果が残っていること。動かしている間、偽の IVION・外への通信が 0 件であること(FT-5043 と同じ見方)。押せない区画が POI・キャッシュ・地理座標だけになったこと。
- 今の E2E のうち、bundle で押せないことを見ているもの(`bundle-open.spec.ts` ほか)を、新しい旗に合わせて直す。

## 7. 進め方

利用者の指示(2026-12-05「可能な限り並列ですすめて」)に従い、土台を 1 つのタスクで作った後、機能ごとの確かめと直しを並べて進める。

1. 土台(1 タスク): §4.1・§4.2・§4.4 と、それで落ちる今の単体試験の直し。AI のサービスが bundle のサイトを持ち、`siteImages`・`capabilities` が bundle で返ること(メッシュ・タイル化メッシュ・BIM が頼る)も土台で確かめ、AI のサービスの側に直しが要ればここで直す。並べたタスクは AI のサービスのファイルに触れない。
2. 並べて進める(別々の作業ツリー): 機能ごとに 1 タスク。§5 の確かめ、必要な直し(プレートは §4.3)、その機能の E2E。
   - AI のラベル付けと BIM
   - メッシュ・タイル化メッシュ
   - プレート
   - 3D モデル・ライブラリ・簡易物理
3. 文書(1 タスク): SiteVantage の要件・機能設計・詳細設計(§72.1.3・§72.6.4・§72.7.6 ほか)と試験の一覧、[integration-plan.md](integration-plan.md) の §3・§4・§6。

並べたタスクが同じファイル(試験の ID の採番・`bundle-open.spec.ts`)に触れないよう、計画でタスクごとの ID の範囲とファイルを分ける。

## 8. 作る人に任せること

- `bundleScopeUrl` の置き場所と名前(§4.1 の形は守る)。
- 機能ごとの E2E の細かな手順と、偽の推論で足りない所の補い方。
- §5.2・§5.4 で見つけた所の直し方(決まりは §5.2・§5.4)。

## 9. 実装で変わったこと

- **`BundleSession` の点群の `metadata.json`**: §3 では「`BundleSession` はこの形を満たしている」としたが、点群の版の求めが読む `{ prefixPath: 'cloud/metadata.json' }` を `probe`・`fetchTo` が引けず `notFound` を返し、AI のラベル付けが「点群を読めません」で止まった。要約が持つ `metadata.json` の中身を返すように直した(SiteVantage の詳細設計 §72.5.3・§72.10.5。UT-9874)。§7 の並べたタスクの範囲(`src/main/bundle/` は土台だけ)の外の直しだが、要る最小の直しとして受けた。
- **重なりの整理の負けの点(§5.2)**: 確かめると、AI のラベル付け・メッシュ化・タイル化メッシュ・BIM の全解像度の読みに負けの点が入っていた(表示が保持しているノードの写しも、読み直したノードも、印を見ていなかった)。AI・メッシュ・タイル化メッシュ・BIM の点から負けの点を除くようにした(fix round 1 でプレートも)。除くのは共通の helper `withoutOverlapLosers`(`packages/app/src/renderer/volume/overlap-drop.ts`)で、点の元の番号は保つ。判定は `app.config.ts` が各工場に渡す(§7 の範囲の外の配線)。プレートも位置の推定に全解像度の点を使うので、fix round 1 で同じく負けの点を除くようにした(重なりの整理を入にすると、プレートの 3D の位置は切のときと違うことがある)。見本の bundle はデータセットが 1 つなので、E2E ではなく単体試験で見る。
- **簡易物理の索引(§5.3 に足すもの)**: `BundleSession.datasetVersionOf` が常に null なので、bundle では簡易物理の索引をディスクに残さず、開くたびにメモリで作り直す。簡易物理は動くが、構築済みの索引の使い回しはできない。点群の版の覚えと同じく、正しさは変わらず遅くなるだけで、今の段では直さない(SiteVantage の詳細設計 §72.10.5)。
- §4.1〜§4.4 の作りは設計どおり。§5.4 の確かめで、ほかに IVION を前提にしている所は見つからなかった(3D モデルはコードの直しが要らなかった)。
- 同じ serial の bundle を別のパスから開くと、入口の一覧には別の行が足される(行はパスごと。手順 3 の決まり)が、記録の鍵は同じなので結果は共有する(§2.1 のとおり)。
