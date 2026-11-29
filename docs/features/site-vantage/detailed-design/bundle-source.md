<!-- detailed-design.md のパーツ(§72 手元の bundle を開く)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 72. 手元の bundle を開く

上位は統合の手順 3 の設計(`docs/integration-step3-design.md`)の §5。今のサイトは IVION のサーバからしか読めない。手元の bundle(bundle-editor の zip)を開く入口を足し、サイトを開いた後の層(`Backend` の受け口・`ViewerService` など)は、出所が IVION のサイトか bundle かを知らずに、同じ口 `SiteSource` で読む。

### 72.1. サイトの読み込みの口 `SiteSource`

#### 72.1.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/site-source.ts`(新規) | 型 `SiteSource`(実行時の値を持たない) |
| `src/shared/bridge-api.ts` | 型 `SiteCapabilities` と値 `IVION_CAPABILITIES`・`BUNDLE_CAPABILITIES` |
| `src/main/site-session.ts` | `SiteSession` が `SiteSource` を満たす(`implements PinSource, SiteSource`)。`capabilities = IVION_CAPABILITIES` のほかは変えない |
| `src/main/ipc.ts` | `Backend` が開いているサイトを `SiteSource` で持つ(§72.1.4) |

`site-source.ts` と `site-session.ts` は互いを型だけで読む(`import type`)。

#### 72.1.2. `SiteSource` の関数

`SiteSession` の公開の関数のうち、出所に依らず使うものだけを入れる。

| 名前 | 使う所 |
|---|---|
| `handle`・`siteId` | 取り回し番号の照合(`#open`)・PIN の行の名前・計測の口 |
| `capabilities` | 出所で使える機能(§72.1.3) |
| `listDatasets()`・`datasetViews()` | `site:open` の一覧・パノラマの一覧の読み手(`PanoSourcePort`) |
| `openDataset(datasetId)` | `dataset:open` |
| `readHierarchy(request)`・`readNode(request)`・`cancel(requestIds)` | `cloud:read-hierarchy`・`cloud:read-node`・`cloud:cancel` |
| `datasetVersionOf(datasetId)` | 簡易物理の索引の鍵の版(§65.5) |
| `gridmapPath(datasetId)` | 2D フロアマップの読み手(`GridmapSource`) |
| `readSiteModel()`・`readGeoRef()` | `site:model`・`site:geo-ref`、メッシュ・BIM の階の読み直し |
| `listPois()`・`readPoiIcon(iconId)` | `pois:list`・`poi:icon` |
| `readApi`・`probe`・`fetchTo`・`close` | `PinSource` から取る。パノラマ・地図の読み手と、サイトを閉じるとき |

`listDatasets` は引数を取らない形で入れる。`SiteSession.listDatasets(oldVersion, preserve)` の引数は IVION の版の判定のためのもので、省けば今と同じ値になる。

#### 72.1.3. 機能の有無 `SiteCapabilities`

| 項目 | 意味 | `IVION_CAPABILITIES` | `BUNDLE_CAPABILITIES` |
|---|---|---|---|
| `poi` | POI の表示と書き込み | true | false |
| `geoRef` | 地理座標 | true | false |
| `cache` | キャッシュ・PIN・オフライン | true | false |
| `aiLabel` | AI ラベル | true | false |
| `mesh` | メッシュ化とタイル化メッシュ | true | false |
| `bim` | BIM(オブジェクト化) | true | false |
| `plate` | プレート | true | false |
| `model3d` | 3D モデルの配置・ライブラリ・簡易物理 | true | false |

2 つの値は凍らせた(`Object.freeze`)ものを共有する。

#### 72.1.4. `Backend` の持ち方と、IVION にしか無い操作

- `#session: SiteSource | null` が開いているサイトの口で、`#ivion: SiteSession | null` は IVION のサイトのときだけ同じものを指す。サイトを開くと両方に入れ、閉じると両方を null にする。今は IVION のサイトしか開けないので、2 つはいつも同じものを指す。
- `#open(handle): SiteSource` は今までどおり、開いているサイトの番号でなければ `aborted`。
- IVION にしか無い操作は `#ivion` から呼ぶ。手で番号を受ける操作は `#openIvion(handle): SiteSession` を通し、開いているサイトの番号でなければ `aborted`、サイトは開いているが `#ivion` が null なら `unsupported` で断る。

| 操作 | 通る口 |
|---|---|
| `pois:create`・`pois:update`・`pois:delete`・`pois:groups` | `#openIvion` |
| `cache:pin` | 番号の照合(`invalidArgument`)の後に `#openIvion` |
| オフラインの切り替え(`#evaluate` の `goOffline`・`goOnline`・`offline`)・PIN が無くなったときの閉じ(`#closeIfOfflinePinGone`) | `#ivion`(null なら何もしない) |
| AI ラベル・プレート・メッシュ・タイル化メッシュ・BIM への `siteOpened` | `#ivion` が null なら知らせない |
| ビューア(`ViewerService`)への `siteOpened` | `#session`(出所に依らない) |

### 72.2. core を読む口

bundle の読み取りプロセスが bundle-editor の core から使うものは、`src/main/bundle/reader/be-read.ts` の 1 ファイルを通して import する(ほかのファイルは core のパスを書かない)。

- 読むのは core の読むだけの入口 `packages/core/src/read.ts` だけ。この入口は sharp を辿らないので、SiteVantage の束に native の依存が入らない。
- 別名(alias)ではなく相対パスで読む(§15.13 の `shared/be-core.ts` と同じ理由: ビルドのスクリプトと E2E は src を Node でそのまま読むので、別名は解決できない)。`@bundle-editor/core` を `packages/app` の依存に足さない。
- 中身は値の再 export と型の再 export だけ。出すものと core の側の決まりは bundle-editor の詳細設計 §1.37。core の読み方を変えるときは、このファイルだけを直す。
