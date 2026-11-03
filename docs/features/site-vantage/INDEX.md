# 索引 — site-vantage

生成物(`scripts/build_doc_index.py`)。手で編集しない。読むべき § をここで決め、ファイルは該当 § だけ読む。

## 1. 文書と節

| ファイル | § | サイズ | 要約 |
|---|---|---|---|
| [README.md](README.md) | (全体) | 1.4KB | feature: site-vantage |
| | 1. ドキュメント (L12) | 0.7KB | V字 | ドキュメント | |
| | 2. 関連タスク (L26) | 0.3KB | 1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。 |
| [detailed-design/base-s05.md](detailed-design/base-s05.md) | (全体) | 17.0KB | 状態遷移の正は機能設計 §2.9.2、応答の扱いは §4.2。実装上の決めごとは次のとおり。 |
| | 5. 主要な処理のプログラムレベル処理フロー (L3) | 0.0KB |  |
| | 　5.1. ログイン (L5) | 1.0KB |  |
| | 　5.2. 認証付きの要求 (L17) | 2.2KB | authorizedFetch(request) の順序は次のとおり。 |
| | 　5.3. 署名付き URL (L39) | 1.7KB | signedBase(dataset) の順序は次のとおり。 |
| | 　5.4. サイトとデータセットの準備 (L59) | 3.4KB | site:open は前のサイトを閉じ、版が未取得なら version.json を読み(下記)、G… |
| | 　5.5. ノードの読み込み (L88) | 2.3KB | 選択(lod-selector.ts): |
| | 　5.6. 座標変換と視点 (L112) | 3.0KB | 全体表示と範囲の表示の箱は、一覧の bounding_box_ を parseContentBox … |
| | 　5.7. キャンセルと失敗の扱い (L142) | 1.3KB | 世代: 照合する段と破棄の範囲は機能設計 §4.7。サイトの世代は handle で使い回さない。デ… |
| | 　5.8. ログ (L150) | 0.4KB | safe-log.ts の引数は固定の事象名と kind・status・データセット ID だけで、… |
| | 　5.9. 接続先の検証と通信先の判定 (L156) | 1.1KB | normalizeInstanceUrl(input) の規則は機能設計 §2.4.1。形の誤りは … |
| [detailed-design/bim-infer.md](detailed-design/bim-infer.md) | (全体) | 30.4KB | 値の正は機能設計 §17.5(仮置きの値)。ここには段の分け方、モジュールの入出力と前提、誤りの返し… |
| | 　18.7. 推論の部品の側 (L3) | 15.1KB |  |
| | 　18.8. 合成の部屋と数え方 (L121) | 3.5KB | 単体試験(pytest)と E2E が同じ部屋を使う。部屋の正は 1 つの定義のファイルに置き、点を… |
| | 　18.9. 定数 (L151) | 1.1KB | 条件(conditions)は main の BIM_FIT_DEFAULTS(shared/bim… |
| | 　18.10. なぜその構造か (L171) | 3.0KB | 方式の選択(場所・ライブラリ・意味分割・点の渡し方・表示・置き場・IFC の生成)の理由は機能設計 … |
| | 　18.11. 単体試験の分け方とカバレッジの除外 (L190) | 3.3KB | 単位 | 対象 | 入力の作り方 | |
| | 　18.12. 対応関係 (L210) | 2.4KB | 機能設計 | 実装対象 | 本章 | |
| | 　18.13. 既知の制約 (L248) | 1.5KB | 点の送り方(/v1/bim-points と sendBimPoints、bim-fit の投入で束… |
| [detailed-design/bim-residual-infer.md](detailed-design/bim-residual-infer.md) | (全体) | 28.5KB | 値の正は機能設計 §19.4・§19.12(仮置きの値)。モジュールは既定値を持たず、要求の con… |
| | 　20.7. 推論の部品の側 (L3) | 14.4KB |  |
| | 　20.8. 合成の部屋と数え方 (L122) | 2.5KB | ファイル | 中身 | |
| | 　20.9. 定数 (L148) | 1.0KB | 条件の既定は BIM_OBJECTS_DEFAULTS、他の値は BIM_OBJECTS_CONST… |
| | 　20.10. なぜその構造か (L166) | 3.3KB | 方式の選択の理由は機能設計 §19.1。ここにはプログラムの構造の判断だけを書く。 |
| | 　20.11. 単体試験の分け方 (L185) | 2.6KB | 単位 | 対象 | 入力の作り方 | |
| | 　20.12. 対応関係 (L202) | 2.6KB | 機能設計 | 実装対象 | 本章 | |
| | 　20.13. 既知の制約 (L243) | 1.6KB | メッシュ化の段の関数・面張りの子プロセスの起動の名前は仮で、取り込みのときにメッシュ化の詳細設計 §… |
| [detailed-design/bim-residual.md](detailed-design/bim-residual.md) | (全体) | 34.6KB | 上位は機能設計 §19(functional-design/bim-residual.md・bim-… |
| | 20. 部材の残りの点群のオブジェクト化 (L3) | 1.9KB |  |
| | 　20.1. ファイル構成 (L17) | 5.8KB | ファイル | 責務(持たないもの) | |
| | 　20.2. データ (L75) | 5.8KB | members の要素のうち kind が object のもの。§18.2.1 の id・seq・… |
| | 　20.3. I/F (L145) | 6.1KB | §18.3.1 の表を次のように広げる。送り手の検査・Result・取り回し番号の扱いは §18.3… |
| | 　20.4. main (L204) | 6.3KB | 状態は §18.4.1 のまま使い、fitting を「推論の部品の段の実行中」と読み替え、実行の種… |
| | 　20.5. renderer (L246) | 6.1KB | §18.5.1 の表に次を加える。 |
| | 　20.6. 処理フロー (L298) | 2.0KB | オブジェクト化の実行(読み取りから保存まで。点の読み取りの繰り返しは §18.6 と同じ): |
| [detailed-design/bim.md](detailed-design/bim.md) | (全体) | 48.4KB | 上位は機能設計 §17(functional-design/bim.md・bim-run.md)で、… |
| | 18. 部材の当てはめによるモデル化 (L3) | 2.6KB |  |
| | 　18.1. ファイル構成 (L21) | 6.6KB | ファイル | 責務(持たないもの) | |
| | 　18.2. データ (L83) | 10.2KB | 長さはすべて m、角はラジアン、座標はサイト座標(倍精度)で持つ。画面の mm と度は bim-fi… |
| | 　18.3. I/F (L183) | 7.6KB | 口の一覧と役割の正は機能設計 §17.8。送り手の検査と Result は §3.2・§3.3 のと… |
| | 　18.4. main (L256) | 7.5KB | 状態は idle・preparing・reading・fitting・fitted(結果を持ち保存を… |
| | 　18.5. renderer (L297) | 10.9KB | 状態 | 持ち主 | 備考 | |
| | 　18.6. 処理フロー (L386) | 2.4KB | 当てはめの実行(読み取りから保存まで): |
| [detailed-design/cache.md](detailed-design/cache.md) | (全体) | 44.3KB | 上位は機能設計 §7。方式・状態遷移・画面・口の一覧はそちらが正で、ここには実装の契約と構造だけを書… |
| | 8. ディスクキャッシュとサイトの PIN (L3) | 0.3KB |  |
| | 　8.1. ファイル構成 (L7) | 4.6KB | 新規はメインの src/main/cache/ にまとめる。純関数・ファイルの I/O・仕事の段取り… |
| | 　8.2. 保存形式 (L55) | 7.1KB | <userData/cache/ |
| | 　8.3. 設定 (L129) | 0.7KB | settings.json(§2.1)に cacheLimits: {cloud, pano} を足… |
| | 　8.4. IPC と結果 (L136) | 3.0KB | 口の一覧と役割は機能設計 §7.12。引数の検証は shared/cache-api.ts で、合わ… |
| | 　8.5. 上限と追い出し (L174) | 1.6KB | 上限・使用量・追い出しは点群の側とパノラマ写真の側で別々に数える。2D マップ・API の応答・アイ… |
| | 　8.6. 処理フロー (L184) | 9.3KB | readHierarchy・readNode の順序は次のとおり。版が null か、キャッシュが無… |
| | 　8.7. なぜその構造か (L257) | 1.4KB | 判断 | 採らなかった案と理由 | |
| | 　8.8. 単体試験の分け方と対応関係 (L269) | 1.4KB | 純関数(cache-key.ts・eviction.ts・dataset-version.ts・hi… |
| | 　8.9. 既知の制約 (L286) | 0.6KB | 使用量は記録の大きさの合計で、ファイルシステムの端数と索引のファイルを含まないので、ディスクの実際の… |
| | 　8.10. オフライン (L292) | 13.7KB | 振る舞いの正は機能設計 §7.15。ここには判定・記録・流れの契約と、変わる関数を書く。キャッシュか… |
| [detailed-design/crop.md](detailed-design/crop.md) | (全体) | 24.9KB | 上位は機能設計 §9。移植元は BE src/renderer/view/crop-box.ts・c… |
| | 10. 点群のクロップ表示 (L3) | 0.5KB |  |
| | 　10.1. ファイル構成 (L7) | 3.3KB | ファイル | 移植元 | 変更点・責務 | |
| | 　10.2. データ (L30) | 2.4KB | 項目 | 内容 | |
| | 　10.3. I/F (L58) | 1.5KB | 引数 SettingsPatch に crop?: {instanceId, siteId, box… |
| | 　10.4. 責務と構造 (L73) | 3.1KB | 箱の正は表示の側で 2 段に分ける。ドラッグの間は CropController が持ち、動くたびに… |
| | 　10.5. 切り取りの精度 (L91) | 2.0KB | ノードごとに、ノード基準の座標 l(§5.6 の段 3)からクロップの箱の座標への行列 K = C … |
| | 　10.6. LOD と入れたときの箱 (L105) | 2.4KB | LodSelector.select は任意の引数でクロップの有向の箱を受ける。判定の順は、上限の打… |
| | 　10.7. 取っ手 (L125) | 5.4KB | 取っ手の位置はすべてサイト座標で求め、cloud-camera.ts の写像で画面の px と奥行き… |
| | 　10.8. 流れと状態 (L162) | 1.6KB | サイトの切り替え: CropService は、選択中のインスタンスの ID とサイトの ID の組… |
| | 　10.9. 定数 (L175) | 0.9KB | 置き場は crop-box.ts(保存の範囲は shared/crop.ts、件数は shared/… |
| | 　10.10. 対応関係 (L193) | 1.0KB | 単体試験のケースは単体試験仕様のパーツ test-unit/crop.yml(保存の形・IPC・箱の… |
| | 　10.11. 既知の制約 (L206) | 0.3KB | 境界の点: シェーダの判定は 32 ビットなので、箱の面の上にちょうど載る点は、丸めで描かれたり描か… |
| [detailed-design/dollhouse.md](detailed-design/dollhouse.md) | (全体) | 22.4KB | 上位は機能設計 §11。切り取りの仕組みと保存の行の扱いはクロップ(§10)の作りに乗せる。オービッ… |
| | 12. 点群のドールハウス表示 (L3) | 0.4KB |  |
| | 　12.1. ファイル構成 (L7) | 3.9KB | ファイル | 移植元 | 変更点・責務 | |
| | 　12.2. データ (L34) | 2.4KB | site:model の値は {floors: FloorView[]}。FloorView は次の… |
| | 　12.3. I/F (L73) | 1.6KB | 引数は handle。開いているサイトの番号でなければ aborted。 |
| | 　12.4. カメラ (L92) | 3.3KB | OrbitState は {target, distance, yaw, pitch, fov}。y… |
| | 　12.5. 天井の切り取りの精度 (L116) | 1.7KB | ノードごとに、ノード基準の座標 l(§5.6 の段 3)から h(l) = サイト座標の高さ − 天… |
| | 　12.6. LOD (L126) | 1.1KB | LodSelector.select は任意の引数で天井の高さを受ける。判定の順は、上限の打ち切り … |
| | 　12.7. 流れと状態 (L136) | 4.3KB | signal: mode(その変化が利用者の切り替えかを添える)、ceiling(§12.2.2 の… |
| | 　12.8. 定数 (L165) | 0.7KB | 置き場は orbit-camera.ts・ceiling.ts(保存の件数は shared/site… |
| | 　12.9. 単体試験の分け方 (L183) | 1.0KB | 対象 | 試し方 | |
| | 　12.10. 対応関係 (L195) | 1.1KB | 単体試験のケースは単体試験仕様のパーツ test-unit/dollhouse.yml の desi… |
| | 　12.11. 既知の制約 (L210) | 0.5KB | 境界の点: シェーダの判定は 32 ビットなので、天井の高さにちょうど載る点は、丸めで描かれたり描か… |
| [detailed-design/measure.md](detailed-design/measure.md) | (全体) | 30.6KB | 上位は機能設計 §12。ピックの移植元は BE src/renderer/view/point-pi… |
| | 13. 点をピックして測る計測 (L3) | 0.4KB |  |
| | 　13.1. ファイル構成 (L7) | 3.5KB | ファイル | 責務 | |
| | 　13.2. 計測のデータ (L36) | 1.4KB | 項目 | 内容 | |
| | 　13.3. 保存 (L50) | 2.2KB | 置き場は userData/measurements/<instanceId/<siteId.jso… |
| | 　13.4. I/F (L68) | 1.1KB | すべて ipcRenderer.invoke で、戻りは §3.3 の Result。サイトは si… |
| | 　13.5. ピック (L82) | 3.8KB | Pickable は pick(query) だけを持ち、当たりが無ければ null を返す。Pic… |
| | 　13.6. 値の計算 (L114) | 1.2KB | measure-math.ts の measureValues(measurement) が、種類ご… |
| | 　13.7. 断面 (L122) | 2.3KB | SectionScan は帯(機能設計 §12.9)の中の点を、始めに取った drawnNodes … |
| | 　13.8. 描き方 (L142) | 1.9KB | 線と点の印は canvas の上に重ねた 1 枚の SVG に、ラベルは同じ層の HTML の要素に… |
| | 　13.9. 操作 (L155) | 6.8KB | 状態と遷移の正は機能設計 §12.7。measure-tool.ts の step(state, e… |
| | 　13.10. 状態と流れ (L194) | 3.5KB | MeasureService は SiteService の handle が変わった時だけ mea… |
| | 　13.11. 定数 (L208) | 0.5KB | 置き場は pick.ts(ピック)・measure-tool.ts(操作)・measure-sect… |
| | 　13.12. 対応関係 (L221) | 0.9KB | 単体試験のケースは単体試験仕様のパーツ test-unit/measure.yml・test-uni… |
| | 　13.13. 既知の制約 (L236) | 0.5KB | 丸め: toFixed は倍精度の値を丸めるので、桁のちょうど半分に見える値は切り上げにも切り捨てに… |
| [detailed-design/poi.md](detailed-design/poi.md) | (全体) | 20.1KB | 上位は機能設計 §8(functional-design/poi.md)と要件 REQ-40〜REQ… |
| | 9. POI の表示 (L3) | 0.3KB |  |
| | 　9.1. ファイル構成 (L7) | 3.2KB | メインと共有: |
| | 　9.2. データ (L42) | 2.7KB | どれも配列の応答を readJsonArray(64 MiB まで)で読む。 |
| | 　9.3. IPC (L86) | 2.9KB | チャネル | 引数 | 成功の値 | 失敗 | |
| | 　9.4. 関数・クラス (L118) | 8.3KB | poi-source.ts は解釈と検査だけで、SiteSession が通信と表を持つ。表を外へ出… |
| | 　9.5. なぜその構造か (L202) | 1.2KB | 判断 | 採らなかった案と理由 | |
| | 　9.6. 既知の制約 (L213) | 0.6KB | アイコンの取得がインスタンスの外(CDN など)へリダイレクトされる環境では、そのアイコンは出ず、種… |
| | 　9.7. 対応関係 (L220) | 0.8KB | 機能設計 § | 実装対象 | |
| [detailed-design/volume.md](detailed-design/volume.md) | (全体) | 30.5KB | 上位は機能設計 §10(functional-design/volume.md)で、方式の選択と理由… |
| | 11. 体積の計算 (L3) | 0.5KB |  |
| | 　11.1. ファイル構成 (L7) | 4.5KB | ファイル | 区分 | 責務(持たないもの) | |
| | 　11.2. 座標と数値精度 (L32) | 1.4KB | 計算は倍精度で行う。単精度は、復号の位置(ノードの箱の最小の角からの相対。§5.6 の段 3)、wo… |
| | 　11.3. 計算の定義 (L41) | 4.7KB | 受け付ける形は機能設計 §10.4.4: 頂点 3〜200、辺どうしが交わらない、頂点どうしと頂点と… |
| | 　11.4. 全解像度の読み取り(`volume-reader.ts`) (L86) | 3.2KB | 対象は、計算を始めた時点で表示しているデータセットの写し(SiteService.volumeSou… |
| | 　11.5. 体積の worker との受け渡し (L109) | 1.8KB | 体積の worker は 1 本で、volume.service.ts が最初の計算で作り、取り消し… |
| | 　11.6. 状態と取り消し(`volume.service.ts`) (L128) | 1.1KB | 状態と遷移は機能設計 §10.4.6 のとおりで、ここには実装の決めごとだけを書く。 |
| | 　11.7. 平面図とポリゴンの操作 (L137) | 1.6KB | view-engine.ts は平面図のカメラを持ち、activeCamera を描画・大きさの変更… |
| | 　11.8. 重ね表示(`volume-overlay.ts`・`volume-layer.ts`) (L147) | 1.3KB | volume-layer.ts はポリゴン・上面の格子を 1 つの Group に持ち、Group … |
| | 　11.9. 保存形式(`volume-store.ts`) (L157) | 2.5KB | 置き場は userData/volumes/<インスタンス ID/ で、サイトごとに索引 <サイトの… |
| | 　11.10. IPC (L177) | 1.2KB | チャネル | 引数 | 成功の値 | |
| | 　11.11. 定数 (L191) | 0.3KB | 本文と機能設計 §10 に値を書いたもののほかは次のとおり。置き場は volume-constant… |
| | 　11.12. なぜその構造か (L201) | 1.2KB | 方式の選択(経路・worker・点の持ち方・置き場)の理由は機能設計 §10.1。ここにはプログラム… |
| | 　11.13. 精度の試験に使う既知の形 (L213) | 1.7KB | e2e/fake-ivion/shapes.ts が、要件 §4.5 の形の点を作り、potree-… |
| | 　11.14. 対応関係 (L226) | 1.1KB | 機能設計 | 実装対象 | 本章 | |
| | 　11.15. 既知の制約 (L241) | 0.4KB | 見積もりは外接箱の矩形で柱の中の割合を取るので、データセットが回っていると多めに出る。見積もりで止ま… |
| | 　11.16. 単体試験の分け方 (L246) | 1.3KB | 単体試験は次の単位で分け、DOM・WebGL・worker の起動を要さずに入力 → 出力で確かめら… |
| [detailed-design.md](detailed-design.md) | (全体) | 35.3KB | feature: site-vantage |
| | 1. ファイル構成設計 (L33) | 0.0KB |  |
| | 　1.1. 全体 (L35) | 1.4KB | site-vantage/ は単独の npm パッケージで、bundle-editor のワークスペ… |
| | 　1.2. メインプロセス `src/main/` (L54) | 2.5KB | ファイル | 移植元 | 変更点・責務 | |
| | 　1.3. プリロードと共有 `src/preload/`・`src/shared/` (L78) | 0.6KB | ファイル | 移植元 | 変更点・責務 | |
| | 　1.4. レンダラ `src/renderer/` (L89) | 2.4KB | ファイル | 移植元 | 変更点・責務 | |
| | 　1.5. 描画 `src/renderer/view/` (L108) | 2.7KB | ファイル | 移植元(BE src/renderer/view/) | 変更点 | |
| | 　1.6. ビルド・配布・試験 (L127) | 1.2KB | ファイル | 移植元 | 変更点 | |
| | 　1.7. 既存コードとの結合点 (L137) | 0.1KB | 実行時の結合は無い。ng-apps/projects/lib/styles/ はビルド時に Sass… |
| | 2. データ詳細設計 (L141) | 0.0KB |  |
| | 　2.1. `settings.json` (L143) | 1.9KB | 置き場は app.getPath('userData')。メインだけが読み書きする。 |
| | 　2.2. `tokens.json` (L167) | 0.8KB | 形は {version: 1, refreshTokens: {<instanceId: <base… |
| | 　2.3. メモリの持ち方とライフサイクル (L175) | 0.9KB | データ | 持ち主 | 捨てる時機 | |
| | 　2.4. ノードのデータ形式 (L187) | 1.3KB | 段 | 形式 | |
| | 3. I/F 詳細設計 (L202) | 0.0KB |  |
| | 　3.1. IVION の API (L204) | 1.2KB | 事実の正は Point Streaming API Usage Guide。すべて ses.fetc… |
| | 　3.2. IPC (L223) | 2.9KB | 口の一覧の正は機能設計 §1.3。すべて ipcRenderer.invoke で、戻りは §3.3… |
| | 　3.3. 結果とエラー (L253) | 1.4KB | Result<T は {ok: true, value} か {ok: false, error: … |
| | 　3.4. テストの差し込み口 (L272) | 2.8KB | BE test-hooks.ts の形を写す。有効になるのは次の 3 つがすべて成り立つときだけで、… |
| | 4. 関数・クラス等プログラムレベル設計 (L298) | 0.0KB |  |
| | 　4.1. 同時実行の上限とメモリの予算 (L300) | 1.3KB | 読み込み 1 本は cloud:read-hierarchy か cloud:read-node の… |
| | 　4.2. 主な責務と境界 (L318) | 1.4KB | IvionClient はトークンを持つ唯一のクラスで、認証付きの要求はすべて authorized… |
| | 　4.3. なぜその構造か (L327) | 1.0KB | 方式の選択と理由は機能設計 §4.1。 |
| | 　4.4. 定数の一覧 (L338) | 1.6KB | 同時数は §4.1。 |
| | 6. 対応関係 (L361) | 1.9KB | 単体試験のケースは単体試験仕様の各パーツの design_ref から引く。 |
| | 7. 既知の制約 (L392) | 0.0KB |  |
| | 　7.1. mandate の拒否の検知 (L394) | 0.0KB | 機能設計 §6 のとおり。 |
| | 　7.2. 無い可視性のファイルの応答 (L398) | 0.4KB | 可視性の metadata.json が無いことは 404 でだけ判定する。無いオブジェクトへの署名… |
| | 　7.3. 点の大きさ (L402) | 0.1KB | 点の大きさは固定 px で(機能設計 §2.5.2)、距離で変わらない。近づくと点の間が空いて見える… |
| | 　7.4. 署名付き URL の先の検証 (L406) | 0.4KB | 私設ネットワークの CDN を使う環境では、インスタンスと別のオリジンの署名付き URL が拒まれて… |
| [functional-design/base-s04.md](functional-design/base-s04.md) | (全体) | 15.7KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 4. 主要な処理の処理方式・シーケンス (L3) | 0.0KB |  |
| | 　4.1. 方式の選択 (L5) | 2.0KB |  |
| | 　4.2. ログイン (L19) | 1.5KB | sequenceDiagram |
| | 　4.3. トークンの更新 (L59) | 1.7KB | sequenceDiagram |
| | 　4.4. サイトを開く (L98) | 2.4KB | sequenceDiagram |
| | 　4.5. ノードの取得 (L147) | 4.3KB | !ノードの読み込みの流れ |
| | 　4.6. LOD と保持 (L203) | 2.3KB | bundle-editor の LodSelector / NodeCache の方式を採る。IVI… |
| | 　4.7. 古い結果の破棄 (L231) | 1.2KB | サイトの世代(取り回し番号)と、データセットの世代(表示を消すたびに進める番号)を要求に付け、取得か… |
| [functional-design/bim-residual-run.md](functional-design/bim-residual-run.md) | (全体) | 29.2KB | §17.8 の口を次のように広げ、口を 1 つ足す。受け口の検証・対象の決め方は §17.8 に従う… |
| | 　19.7. IPC の口 (L3) | 2.2KB |  |
| | 　19.8. 画面 (L20) | 7.2KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　19.9. 保存 (L92) | 5.9KB | オブジェクトは部材の記録(§17.10.1)に置き、置き場・形式の版・実行の記録の数・インスタンスの… |
| | 　19.10. IFC と GLB (L138) | 1.9KB | 部材の IFC(§17.7.1)に、確認の状態が承認と人が直したのオブジェクトを加える。空間の構造・… |
| | 　19.11. 進捗・取り消し・失敗 (L161) | 2.5KB | 進み具合: 読み取りは送った点の数 ÷ 見積もり、点の除去と塊の分割は推論の部品の進み、面張りは済ん… |
| | 　19.12. 条件と保存の項目 (L186) | 1.8KB | §3.3 の表に次を加える。設定の「部材の当てはめ」の項に「オブジェクト化」の見出しで置き、変えた時… |
| | 　19.13. 品質と性能の測り方 (L207) | 2.6KB | §17.14.1 の合成の部屋に次の 3 つの箱を足す。 |
| | 　19.14. 対応関係 (L237) | 1.8KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　19.15. 既知の制約と未解決の事項 (L263) | 2.7KB | 既知の制約: |
| [functional-design/bim-residual.md](functional-design/bim-residual.md) | (全体) | 29.5KB | 部材の当てはめ(§17)をした範囲の全解像度の点から、使う部材(候補・承認・人が直した)の面で説明で… |
| | 19. 部材の残りの点群のオブジェクト化 (L3) | 2.4KB |  |
| | 　19.1. 構成と方式 (L18) | 3.9KB | 構成要素 | オブジェクト化について持つもの | 持たないもの | |
| | 　19.2. 処理の流れ (L37) | 2.7KB | !オブジェクト化の処理の流れ |
| | 　19.3. 推論の口への要求の種類 (L80) | 3.1KB | 推論の口(§14.16)の要求の種類の列挙に bimObjects を足す(§14.16.6)。投入… |
| | 　19.4. 各段の方式 (L95) | 11.9KB | 値はどれも仮置きで、§19.13 の合成の部屋と実データの 1 階分で決め直す。§19.12 の条件… |
| | 　19.5. オブジェクトのデータの型 (L187) | 2.8KB | オブジェクトは部材の記録の部材の列に、種類「オブジェクト」として置く。§17.6.1 の共通の項目の… |
| | 　19.6. つなぐ・分ける (L220) | 2.2KB | つなぐ・分けるは、対象のオブジェクトの点を読み直し、面を張り直す(REQ-294)。どちらも推論の部… |
| [functional-design/bim-run.md](functional-design/bim-run.md) | (全体) | 33.4KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従う。対象は選択中のインスタンスと、取り回し… |
| | 　17.8. IPC の口 (L3) | 2.7KB |  |
| | 　17.9. 画面 (L24) | 10.9KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　17.10. 保存 (L120) | 4.3KB | 置き場: 3D モデルの配置の保存先の口(§13.3)の配置の置き場に、インスタンスのサイトごとに部… |
| | 　17.11. 進捗・取り消し・失敗 (L160) | 5.3KB | stateDiagram-v2 |
| | 　17.12. 時間・メモリ・ディスクの目安 (L228) | 1.1KB | 値は見込みで、§17.14 の手順で実測して決め直す。下限の PC は CPU 4 コア・PC のメ… |
| | 　17.13. 保存の項目 (L245) | 0.6KB | §3.3 の表に次を加える。 |
| | 　17.14. 品質と精度の測り方 (L258) | 3.5KB | 偽 IVION の点群(体積の計測 §10 と同じ既知の形の生成の仕組み)として、寸法が既知の部屋を… |
| | 　17.15. 対応関係 (L290) | 2.2KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　17.16. 既知の制約と未解決の事項 (L325) | 2.2KB | オフライン: 推論の部品を導入済みの PC と PIN したサイトでは、点をキャッシュから読み(§7… |
| [functional-design/bim.md](functional-design/bim.md) | (全体) | 31.8KB | 指定した範囲(クロップの箱か階の全体)の全解像度の点から、幾何の分割と AI のラベル付けのラベルで… |
| | 17. 部材の当てはめによるモデル化 (L3) | 2.3KB |  |
| | 　17.1. 構成と方式 (L20) | 4.0KB | 構成要素 | 持つもの | 持たないもの | |
| | 　17.2. 処理の流れ (L39) | 2.4KB | !部材の当てはめの処理の流れ |
| | 　17.3. 推論の口への要求の種類 (L82) | 3.5KB | 推論の口(§14.16)の要求の種類の列挙に、次の 3 つを足す(§14.16.6)。既存の種類の形… |
| | 　17.4. 範囲と点の読み取り (L100) | 2.8KB | 範囲 | 形 | 選べる条件 | |
| | 　17.5. 分割と当てはめ (L127) | 9.1KB | 値はどれも仮置きで、§17.14 の合成の部屋と実データの 1 階分で決め直す。値は実行の記録に条件… |
| | 　17.6. 部材のデータの型 (L209) | 3.0KB | 項目 | 中身 | |
| | 　17.7. IFC4 と GLB への対応 (L262) | 4.2KB | スキーマは IFC4(ADD2 TC1)、単位はメートルとラジアン、座標はサイト座標とし、地理参照(… |
| [functional-design/cache.md](functional-design/cache.md) | (全体) | 45.2KB | 点群とパノラマ写真などのサイトのデータを、この PC のストレージに保存して使い回す。普段の表示で読… |
| | 7. キャッシュ (L3) | 0.7KB |  |
| | 　7.1. 方式の選択 (L7) | 3.8KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　7.2. 構成と置き場 (L22) | 1.8KB | !キャッシュの構成と読みの経路 |
| | 　7.3. キーと版 (L34) | 1.9KB | キーは次の組とする。 |
| | 　7.4. 読みの経路 (L56) | 2.3KB | cloud:read-hierarchy と cloud:read-node の受け口で、既存の検証… |
| | 　7.5. 権限の確認 (L94) | 0.8KB | 記録を使えるのは、dataset:open が署名付き URL の発行と metadata.json… |
| | 　7.6. 上限と追い出し (L101) | 1.8KB | | 点群の側 | パノラマ写真の側 | |
| | 　7.7. PIN (L119) | 8.9KB | PIN は「インスタンス・サイト」の組を 1 件とし、サイト単位の 1 つの操作で両方の側のデータを… |
| | 　7.8. 差分の確認と取り直し (L229) | 3.2KB | PIN の行の「差分を確認」と、PIN したサイトをオンラインで開いたとき(site:open の後… |
| | 　7.9. パノラマ写真の取得 (L270) | 0.9KB | 一覧: GET {instance}/api/site/{id}/images を読み、各画像の属す… |
| | 　7.10. 右パネルの「キャッシュ」の節 (L277) | 2.9KB | 図は見え方を示すものであり、要素と条件の正は本節の本文とする。 |
| | 　7.11. エラー時の表示 (L320) | 1.7KB | 通信の失敗の種別は §2.10 に従い、キャッシュに固有のものを次に加える。文言はレンダラが辞書から… |
| | 　7.12. IPC の口 (L336) | 2.0KB | §1.3 の表に次を加える。受け口の検証は §1.3 と同じで、PIN はメインが発行する ID で… |
| | 　7.13. 保存の項目 (L354) | 0.6KB | §3.3 の表に次を加える。 |
| | 　7.14. 対応関係 (L366) | 0.7KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　7.15. オフライン (L381) | 9.3KB | IVION に接続できないとき、またはそのインスタンスに IVION のログインが無いとき(ログアウ… |
| | 　7.16. 既知の制約 (L477) | 1.2KB | オフラインの権限: オフラインでは、IVION で外された権限と変わったデータを見分けられない。この… |
| [functional-design/crop.md](functional-design/crop.md) | (全体) | 14.0KB | 点群を箱(直方体)で切り取り、箱の中だけを見る表示の機能。要件は REQ-50〜REQ-54。表示だ… |
| | 9. 点群のクロップ表示 (L3) | 0.4KB |  |
| | 　9.1. 方式の選択 (L7) | 1.9KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　9.2. UI イメージ (L19) | 0.3KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　9.3. 右パネルと状態行 (L27) | 0.9KB | 右パネルの表示の設定(§2.6)の点の大きさの下に、次の 2 つを置く。 |
| | 　9.4. 箱 (L40) | 0.7KB | 形: 箱は 1 つで、中心(サイト座標)、3 辺の長さ、鉛直の軸の周りの角で表す。高さの辺はサイトの… |
| | 　9.5. 取っ手と操作 (L48) | 3.9KB | 取っ手は次の 4 種で、どれも左ドラッグで動かす。ドラッグの間も箱の変化を描画と LOD に効かせ、… |
| | 　9.6. 描き方と LOD (L69) | 1.8KB | 切り取り: ノードごとに、ノード基準の座標(§4.5.1 の n)からクロップの箱の座標(箱の中心を… |
| | 　9.7. 保存と復元 (L81) | 2.2KB | 置き場: 設定のファイル(§3.3)に、インスタンス ID とサイト ID の組ごとに、箱の中心・3… |
| | 　9.8. 失敗時の振る舞い (L109) | 0.7KB | 失敗 | 振る舞い | |
| | 　9.9. 対応関係 (L119) | 0.4KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　9.10. 既知の制約 (L129) | 0.3KB | 表示点数: 箱と交わるノードの点で数えるので、箱の外で描かない点も含む。 |
| [functional-design/dollhouse.md](functional-design/dollhouse.md) | (全体) | 15.7KB | 建物を外から斜めに見下ろし、決めた高さより上の点(天井)を除いて中を見せる表示の機能。要件は REQ… |
| | 11. 点群のドールハウス表示 (L3) | 0.4KB |  |
| | 　11.1. 方式の選択 (L7) | 2.0KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　11.2. UI イメージ (L20) | 0.4KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　11.3. 表示の切り替えと視点 (L28) | 2.2KB | 中央パネルの右上、「全体を表示」(§2.5)の左に、表示の切り替え「通常 / ドールハウス」を置く。… |
| | 　11.4. オービットの操作 (L42) | 1.1KB | 注視点と、注視点からカメラまでの距離・方位・仰角で視点を表す。カメラはいつも注視点を向く。 |
| | 　11.5. 天井の高さ (L57) | 2.4KB | 右パネルの表示の設定(§2.6)のクロップの下に、小見出し「ドールハウス」と次の 2 つを置く。どち… |
| | 　11.6. 描き方と LOD (L73) | 1.2KB | 切り取り: ドールハウスの間で天井を除いているとき、サイト座標の高さが天井の高さを超える点を描かない… |
| | 　11.7. クロップとの併用 (L81) | 0.5KB | クロップ(§9)とドールハウスは互いに独立に入切し、一方の入切でもう一方の状態を変えない。 |
| | 　11.8. 保存と復元 (L87) | 2.4KB | 置き場: 設定のファイル(§3.3)に、インスタンス ID とサイト ID の組ごとに、表示の種類(… |
| | 　11.9. 失敗時の振る舞い (L121) | 0.7KB | 失敗 | 振る舞い | |
| | 　11.10. IVION との対応 (L131) | 1.0KB | 使う IVION の口は GET {instance}/api/site/{id}/site_mod… |
| | 　11.11. 対応関係 (L142) | 0.3KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　11.12. 既知の制約 (L153) | 0.5KB | 階の判定: site_model の type の値の一覧が分からないので、階は入れ子の段で決める(… |
| [functional-design/measure.md](functional-design/measure.md) | (全体) | 24.6KB | 3D 表示の点をクリックで拾い、IVION と Potree にある種類の計測を行う機能。要件は R… |
| | 12. 計測 (L3) | 0.4KB |  |
| | 　12.1. 方式の選択 (L7) | 2.7KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　12.2. UI イメージ (L20) | 0.5KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　12.3. 構成要素 (L32) | 0.8KB | すべてレンダラに置き、保存だけをメインが持つ。 |
| | 　12.4. 右パネルの計測の節 (L46) | 1.8KB | 右パネルの表示の設定とサイトの情報の間に「計測」の節を置く。サイトを開いていない間は節の中に案内を出… |
| | 　12.5. 種類と値 (L63) | 3.0KB | 点は置いた順に p1, p2, …、座標はサイト座標 (x, y, z)(m)とする。北はサイト座標… |
| | 　12.6. 点を拾う (L97) | 2.0KB | カーソルの位置から点を 1 つ拾う。点を置くとき、ドラッグで動かすとき、カーソルを動かして候補を示す… |
| | 　12.7. 操作 (L108) | 3.9KB | 道具の状態は次のとおりとする。 |
| | 　12.8. 3D の表示 (L150) | 2.2KB | 描く順: 点群の後に、線・点の印・ラベルの順で、深度で隠さずに描く。線と点の印の位置は点群と同じくカ… |
| | 　12.9. 断面の図 (L160) | 2.7KB | 断面は、2 点 A・B を結ぶ線に沿った幅 w の帯の中の点の高さを、線上の位置に対して描く図である… |
| | 　12.10. 保存と一覧 (L175) | 2.4KB | 置き場: メインが計測のファイルを userData の下に持ち、インスタンス ID とサイト ID… |
| | 　12.11. 失敗時の振る舞い (L209) | 0.7KB | 失敗 | 振る舞い | |
| | 　12.12. 対応関係 (L220) | 0.4KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　12.13. 既知の制約 (L233) | 0.5KB | 拾える位置: 点そのものを拾い、点の間を補わない。点の間隔が粗い遠くでは、近づいて LOD が細かく… |
| [functional-design/poi.md](functional-design/poi.md) | (全体) | 16.0KB | 選んだサイトの POI を読み取り、点群の 3D 表示の中に印で出し、左パネルの一覧と右パネルの詳細… |
| | 8. POI の表示 (L3) | 0.4KB |  |
| | 　8.1. 構成と方式 (L7) | 2.3KB | プロセス | POI について持つもの | |
| | 　8.2. IPC の口 (L26) | 1.6KB | §1.3 の表に次の 2 つを加える。受け口の検証は §1.3 に従う。 |
| | 　8.3. IVION の口 (L47) | 1.3KB | §3.2 の表に次を加える。認証とトークンの更新は §3.4・§4.3 に従う。 |
| | 　8.4. 画面 (L63) | 7.1KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　8.5. 主要な処理のシーケンス (L166) | 1.5KB | sequenceDiagram |
| | 　8.6. 対応関係 (L201) | 0.4KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　8.7. 既知の制約 (L214) | 0.9KB | 隠れの指定: POI の visibility_check(IVION で遮られた POI を出さな… |
| [functional-design/volume.md](functional-design/volume.md) | (全体) | 29.4KB | 平面図の上で指定したポリゴンの中に積んである物の体積を、点群の全解像度の点から求め、結果を数値と 3… |
| | 10. 体積の計測 (L3) | 0.5KB |  |
| | 　10.1. 構成と方式 (L7) | 3.5KB | プロセス | 体積の計測について持つもの | |
| | 　10.2. 計算の流れ (L28) | 0.8KB | !体積の計算の流れ |
| | 　10.3. IPC の口 (L39) | 1.0KB | §1.3 の表に次の 4 つを加える。受け口の検証は §1.3 に従う。記録の対象は選択中のインスタ… |
| | 　10.4. 画面 (L50) | 10.4KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　10.5. 頂点の高さと底面 (L169) | 2.0KB | 頂点の高さ: 頂点から水平の距離 0.3 m の円の中にある点の高さを集め、下位 10% の値(10… |
| | 　10.6. 全解像度の読み取り (L179) | 2.3KB | 柱: ポリゴンを水平に 0.3 m 広げた範囲を底とし、上下に限りの無い柱とする(広げた分は頂点の高… |
| | 　10.7. 計算 (L191) | 2.5KB | 体積の worker が行う。 |
| | 　10.8. 進捗と取り消し (L206) | 0.9KB | 進み具合: 階層の段階は読んだ塊の数 ÷ 読む塊の数、点の段階は渡した点の数 ÷ 見積もり、計算の段… |
| | 　10.9. 保存と一覧 (L213) | 1.9KB | 置き場: メインがユーザーデータの下の volumes/ に、インスタンスとサイトの組ごとに索引のフ… |
| | 　10.10. エラー (L222) | 1.6KB | 失敗は体積の計測の節に出し、上端の帯は使わない。文言にトークン・URL を含めない。 |
| | 　10.11. 対応関係 (L239) | 0.7KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　10.12. 既知の制約 (L256) | 0.9KB | 上面の高さ: 上位 5% の値を使うので、格子の中で高さが変わる斜面と縁では高めに数える(要件 §4… |
| [functional-design.md](functional-design.md) | (全体) | 36.6KB | feature: site-vantage |
| | 1. アーキテクチャ設計 (L30) | 0.0KB |  |
| | 　1.1. プロセス構成と責務 (L32) | 1.3KB | SiteVantage はリポジトリ直下の site-vantage/ に置く独立した Electr… |
| | 　1.2. 全体アーキとの関係 (L47) | 1.2KB | ng-apps のワークスペースにも bundle-editor のパッケージにも入れず、依存は s… |
| | 　1.3. IPC の口 (L54) | 4.0KB | レンダラから呼べる操作はこの表と §8.2 の表と計測の口(§12.10)だけとする。URL・ヘッダ… |
| | 　1.4. Electron の守り (L95) | 2.4KB | ウィンドウ: sandbox・contextIsolation を有効にし、nodeIntegrat… |
| | 　1.5. パッケージ (L106) | 0.2KB | Windows x64 向けに、bundle-editor の package:win と同じ形の手… |
| | 2. フロントエンド・UI 機能設計 (L110) | 0.0KB |  |
| | 　2.1. UI イメージ (L112) | 0.9KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　2.2. 画面の構成 (L140) | 0.4KB | 画面は 1 つで、ルーターを使わない。上からトップバー、その下に左パネル・中央パネル・右パネルを横に… |
| | 　2.3. トップバー (L146) | 0.8KB | 左から順に次を置く。意匠は §1.2 の値に従い、ボタンはアイコンのみで、名前をツールチップに出す。 |
| | 　2.4. 左パネル (L160) | 4.1KB | 上からインスタンス、ログイン、サイト、データセットの節を置く。ログインの節は選択中のインスタンスがロ… |
| | 　2.5. 中央パネル (L201) | 2.9KB | 中央パネルは 3D 表示で全面を占め、右上に表示の切り替え(§11.3)と「全体を表示」、下端に状態… |
| | 　2.6. 右パネル (L231) | 0.9KB | 節の見出しと操作の部品は §1.2 の比較の対象に合わせる。 |
| | 　2.7. パネルの開閉と幅 (L244) | 0.7KB | | 既定の幅 | 下限 | 上限 | |
| | 　2.8. ダイアログ (L256) | 0.6KB | インスタンスの追加: URL と表示名の入力欄、キャンセル、追加。追加の押下でメインが判定し、拒否の… |
| | 　2.9. 状態の持ち方 (L263) | 3.1KB | 状態 | 置き場所 | 永続化 | |
| | 　2.10. エラー時の表示 (L336) | 2.8KB | 通信の失敗はメインが次の種別に分けて返し、レンダラが文言へ引く。文言にトークン・URL を含めない。… |
| | 　2.11. i18n とテーマ (L369) | 0.8KB | 言語: Transloco で ja / en の辞書を持ち、画面の文言・知らせ・確認をすべて辞書か… |
| | 3. サーバサイド機能設計 (L376) | 0.0KB |  |
| | 　3.1. サーバの位置づけ (L378) | 0.3KB | 自前のサーバを持たない。外部のサーバは IVION インスタンスと、IVION が返す署名付き UR… |
| | 　3.2. 使う IVION の口 (L382) | 1.8KB | {instance} は §2.4.1 で正規化した URL とする。認証は X-Authoriza… |
| | 　3.3. 設定と保存の項目 (L407) | 1.4KB | 設定のファイルとトークンのファイルを Electron の userData の下に別々に持ち、どち… |
| | 　3.4. 認証・認可 (L430) | 0.3KB | アクセストークンはメインのメモリにだけ持つ。JWT の exp で期限を読む。 |
| | 5. 対応関係 (L436) | 1.6KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 6. 既知の制約 (L472) | 1.5KB | 拒否の見分け: 利用ガイドの確認の応答(authorized・exchanged・expired)に… |
| [requirements/bim-residual.md](requirements/bim-residual.md) | (全体) | 28.1KB | 利用者は、部材の当てはめ(§3.17)をした範囲で、部材で説明できた点を除いた残りの点群を物ごとの塊… |
| | 　3.19. 部材の残りの点群のオブジェクト化 (L3) | 13.6KB |  |
| | 　4.19. オブジェクト化の非機能要件 (L146) | 3.1KB | 推論の部品の条件と互換の表は、部材の当てはめ(§4.17.1)に従う。GPU を要さない。 |
| | 　5.19. オブジェクト化の受入基準 (L194) | 7.1KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.19. オブジェクト化の制約・前提 (L239) | 3.9KB | 範囲・使う部材・記録・一覧・書き出しの枠は、部材の当てはめ(§3.17・§4.17・§6.17)に依… |
| [requirements/bim.md](requirements/bim.md) | (全体) | 35.6KB | 利用者は、指定した範囲の点群とパノラマから壁・床・天井・柱・配管・開口(ドア・窓)を見つけ、寸法を持… |
| | 　3.17. 部材の当てはめによるモデル化 (L3) | 17.9KB |  |
| | 　4.17. 部材の当てはめの非機能要件 (L212) | 3.2KB | 推論の部品の条件は、メッシュ化(§3.16)が定める CPU のみの形の条件に従う。GPU を要さな… |
| | 　5.17. 部材の当てはめの受入基準 (L257) | 9.5KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.17. 部材の当てはめの制約・前提 (L318) | 4.6KB | 推論の部品の導入・起動・通信の守りは AI のラベル付け(§3.14・§4.14・§6.14)に、C… |
| [requirements/s03-features.md](requirements/s03-features.md) | (全体) | 32.3KB | REQ-23 読んだデータをキャッシュから使う |
| | 3. 機能要件(続き) (L3) | 0.0KB |  |
| | 　3.7. キャッシュ (L5) | 4.9KB |  |
| | 　3.8. オフライン (L53) | 2.6KB | REQ-29 オフラインでキャッシュから開く |
| | 　3.9. クロップ表示 (L82) | 3.3KB | REQ-50 クロップを入れる・切る |
| | 　3.10. 体積の計測 (L126) | 8.2KB | REQ-60 体積の計測を始める |
| | 　3.11. ドールハウス表示 (L213) | 3.8KB | REQ-70 ドールハウスに切り替える |
| | 　3.12. 計測 (L262) | 4.7KB | REQ-80 計測の種類を選んで測る |
| | 　3.13. POI (L323) | 4.4KB | REQ-40 POI を読み込む |
| [requirements/s05.md](requirements/s05.md) | (全体) | 30.0KB | この機能が「完成」と言える条件(総合試験の合格条件)。 |
| | 5. 受入基準 (L3) | 29.8KB |  |
| [requirements.md](requirements.md) | (全体) | 31.3KB | feature: site-vantage |
| | 本文の分割(目次) (L13) | 1.4KB | 本文は下表のファイルへ分けてある(規約: writing-conventions.md §4)。節番… |
| | 1. 目的・背景 (L35) | 0.7KB | SiteVantage は、IVION の点群・パノラマ・POI をデータソースにして、ローカル P… |
| | 2. スコープ (L42) | 0.0KB |  |
| | 　2.1. 対象に含むもの (L44) | 1.3KB | 接続先の IVION インスタンスの追加・選択・削除 |
| | 　2.2. 対象に含まないもの (L62) | 0.5KB | パノラマ・2D マップの表示(PIN でデータを取得して残すだけを行う) |
| | 3. 機能要件 (L73) | 0.1KB | 要件に対応する総合試験のケース ID は「対応する総合試験」に示す。ケースが未作成のものは「未定」と… |
| | 　3.1. 接続先のインスタンス (L77) | 1.5KB | REQ-1 インスタンスを追加する |
| | 　3.2. ログイン (L99) | 2.6KB | REQ-4 ブラウザの承認でログインする |
| | 　3.3. サイトとデータセット (L134) | 1.4KB | REQ-8 サイトを探して選ぶ |
| | 　3.4. 点群の表示 (L152) | 3.2KB | REQ-10 点群をストリーミングで表示する |
| | 　3.5. 画面 (L190) | 3.0KB | REQ-15 トップバーと 3 つのパネルで使う |
| | 　3.6. 通信の失敗 (L228) | 1.6KB | REQ-20 サイトとデータセットの読み込みの失敗 |
| | 4. 非機能要件 (L252) | 0.0KB |  |
| | 　4.1. 性能 (L254) | 1.8KB | 測定の条件: GPU のある実機で、kke インスタンスのサイト RVCテスト２を、点の上限を既定の… |
| | 　4.2. セキュリティ (L268) | 2.1KB | トークン: アクセストークン・refresh token・署名付き URL を、レンダラへ渡さない。 |
| | 　4.3. 可用性・運用 (L282) | 0.8KB | Windows x64 を主な動作環境とする。 |
| | 　4.4. その他 (L291) | 0.2KB | i18n: 日本語と英語の辞書を持ち、画面の文言をコードに直接書かない(REQ-17)。 |
| | 　4.5. 体積の精度 (L296) | 1.2KB | 確かめ方: 体積が既知の形を点群にして求め、真の値と比べる。地面は水平の平面とし、点は形の表面と地面… |
| | 6. 制約・前提 (L305) | 0.0KB |  |
| | 　6.1. 外部依存 (L307) | 0.6KB | IVION の REST API、IVION が使う HTTP 通信、Point Streaming… |
| | 　6.2. 実装の前提 (L314) | 1.6KB | 置き場はリポジトリ直下の site-vantage/、構成は Electron + Angular … |
| | 　6.3. 既知の制約 (L327) | 1.3KB | IVION が発行した refresh token を持たないセッション(Cognito の ID … |
| | 　6.4. 本書で補った値 (L335) | 3.1KB | 次の要件の細部は確定事項に無く本書で仮に置いたもので、ユーザーが変えられる。 |
| [test-functional.md](test-functional.md) | (全体) | 23.4KB | feature: site-vantage |
| | 1. テストケース (L11) | 2.2KB | ケースの正は test-functional.yml の meta.parts が指す次のパーツ(こ… |
| | 2. 前提環境 (L32) | 0.0KB |  |
| | 　2.1. 起動(手順 L) (L34) | 2.1KB | ビルド: site-vantage/ で npm ci の後、node scripts/build.… |
| | 　2.2. 画面の読み方と共通の判定 (L46) | 1.7KB | 領域・行・ボタンは data-testid(site-vantage/src/renderer/ap… |
| | 　2.3. 偽 IVION(接続先: 偽) (L58) | 6.4KB | ログイン・失敗・拒否・Range の 200・期限切れなど、実機で作れない状況に使う。Playwri… |
| | 　2.4. 実 IVION kke(接続先: kke) (L105) | 1.5KB | 実データでの読み取りの確認に使う。接続先・サイト・アカウントは docs/testing/test-… |
| | 　2.5. mmview2 の比較(手順 M) (L113) | 0.8KB | 環境 dev-default の mmview2 に docs/testing/README.md … |
| | 　2.6. 作業フォルダと後片付け (L119) | 0.4KB | 各ケースは temp/site-vantage-ft/<ケース ID/ を作り、user-data … |
| | 　2.7. キャッシュとオフライン(FT-200〜FT-253) (L125) | 2.8KB | 口 C: メインの evaluate で __siteVantageTest.cacheStats(… |
| | 　2.8. クロップの試験(FT-400〜FT-422) (L139) | 2.3KB | 見本は site-vantage/e2e/crop.spec.ts。 |
| | 3. 方針 (L151) | 1.3KB | 機能試験は画面から見える振る舞いと、偽 IVION の要求の記録・user-data のファイルを判… |
| | 4. 最新の実施状況 (L159) | 0.8KB | 結果の正は test-functional-results.yml(ケースごとの結果と meta.l… |
| [test-system.md](test-system.md) | (全体) | 26.6KB | feature: site-vantage |
| | 1. テストケース (L11) | 0.7KB | ケースの正は test-system.yml と、その meta.parts のパーツ(このファイル… |
| | 2. 前提環境 (L20) | 0.0KB |  |
| | 　2.1. 実施環境 (L22) | 1.2KB | 各ケースの precondition の先頭に、次のどれで行うかを書く。 |
| | 　2.2. アプリの起こし方 (L35) | 2.0KB | 環境 F・K: site-vantage/ で node scripts/build.ts --pr… |
| | 　2.3. 偽 IVION (L48) | 1.3KB | 機能設計 §3.2 の口を応答する試験用の HTTP サーバで、127.0.0.1 で待ち受ける。製… |
| | 　2.4. 偽 IVION のデータ (L60) | 3.1KB | 色はデータセットごとに固定し、画素の色でどのデータセットの点かを読む。色は、クロップの箱の辺と取っ手… |
| | 　2.5. 実 IVION の扱い (L88) | 2.1KB | IVION のデータは読むだけとする。サイト・データセット・POI・設定を変えない。 |
| | 　2.6. 後片付けの共通事項 (L104) | 0.3KB | 各ケースは作業フォルダ temp/site-vantage-st/<ケース ID/ を作り、user… |
| | 　2.7. 試験の口 (L109) | 2.5KB | 詳細設計 §3.4 の差し込み口と同じ条件でだけ有効な、読み取り専用の口を使う。どれもトークンと署名… |
| | 　2.8. 性能の測定条件 (L123) | 1.2KB | 回線: 測定の前に kke までの往復時間と下りの速さを測って残す。往復 100 ms 以下、下り … |
| | 　2.9. プロセス間の口の境界 (L133) | 1.9KB | ST-S9 の入力と期待。拒否の種別は詳細設計 §3.3 に従う。 |
| | 　2.10. キャッシュの試験の前提 (L158) | 5.3KB | ST-200〜ST-255・ST-P200〜ST-P203・ST-S200〜ST-S205 に共通の… |
| | 　2.11. キャッシュの口の境界 (L201) | 1.4KB | ST-S205 の入力と期待。拒否の種別は詳細設計 §8.4.1・§8.4.2・§8.10.4 に従… |
| | 3. 方針 (L217) | 2.1KB | mandate の承認の流れは、応答を作り分ける必要があるものを環境 F で判定し(ST-10〜ST… |
| | 4. 最新の実施状況 (L229) | 0.7KB | 結果の正は test-system-results.yml(ケースごとの結果と meta.last_… |
| [test-unit.md](test-unit.md) | (全体) | 6.9KB | feature: site-vantage |
| | 1. テストケース (L11) | 0.9KB | ケースの正は test-unit.yml の meta.parts が指すパーツ(test-unit… |
| | 2. 前提環境 (L21) | 0.8KB | devcontainer(Linux)の Node 22。site-vantage/ で npm c… |
| | 3. 方針 (L29) | 4.5KB | 網羅基準: 分岐網羅(C1)。目標は meta.coverage_target。 |
| | 4. 最新の実施状況 (L54) | 0.3KB | 結果の正は test-unit-results.yml(ケースごとの結果と meta.last_ru… |

## 2. 試験ケース

| ファイル | 種別 | ケース数 | ID 範囲 |
|---|---|---|---|
| [test-functional/cache-diff.yml](test-functional/cache-diff.yml) | 定義 | 10 | FT-217 〜 FT-226 |
| [test-functional/cache-offline.yml](test-functional/cache-offline.yml) | 定義 | 14 | FT-240 〜 FT-253 |
| [test-functional/cache.yml](test-functional/cache.yml) | 定義 | 17 | FT-200 〜 FT-216 |
| [test-functional/crop.yml](test-functional/crop.yml) | 定義 | 23 | FT-400 〜 FT-422 |
| [test-functional/failure-guard.yml](test-functional/failure-guard.yml) | 定義 | 19 | FT-71 〜 FT-89 |
| [test-functional/instance-login.yml](test-functional/instance-login.yml) | 定義 | 25 | FT-17 〜 FT-41 |
| [test-functional/shell.yml](test-functional/shell.yml) | 定義 | 16 | FT-1 〜 FT-16 |
| [test-functional/site-dataset.yml](test-functional/site-dataset.yml) | 定義 | 11 | FT-42 〜 FT-90 |
| [test-functional/view.yml](test-functional/view.yml) | 定義 | 20 | FT-52 〜 FT-91 |
| [test-functional-results.yml](test-functional-results.yml) | 結果 | 114 | 実行結果(最新: meta.last_run) |
| [test-functional.yml](test-functional.yml) | 定義(索引) | 0 | (meta.parts を参照) |
| [test-system/cache-nonfunctional.yml](test-system/cache-nonfunctional.yml) | 定義 | 16 | ST-250 〜 ST-S205 |
| [test-system/cache-offline.yml](test-system/cache-offline.yml) | 定義 | 12 | ST-230 〜 ST-240 |
| [test-system/cache-pin.yml](test-system/cache-pin.yml) | 定義 | 10 | ST-210 〜 ST-219 |
| [test-system/cache.yml](test-system/cache.yml) | 定義 | 9 | ST-200 〜 ST-208 |
| [test-system/crop-real-nonfunctional.yml](test-system/crop-real-nonfunctional.yml) | 定義 | 8 | ST-414 〜 ST-S401 |
| [test-system/crop.yml](test-system/crop.yml) | 定義 | 15 | ST-400 〜 ST-416 |
| [test-system/failure.yml](test-system/failure.yml) | 定義 | 6 | ST-44 〜 ST-49 |
| [test-system/instance-login.yml](test-system/instance-login.yml) | 定義 | 13 | ST-7 〜 ST-19 |
| [test-system/nonfunctional.yml](test-system/nonfunctional.yml) | 定義 | 16 | ST-P1 〜 ST-S11 |
| [test-system/site-view.yml](test-system/site-view.yml) | 定義 | 15 | ST-20 〜 ST-34 |
| [test-system/ui.yml](test-system/ui.yml) | 定義 | 9 | ST-35 〜 ST-43 |
| [test-system-results.yml](test-system-results.yml) | 結果 | 65 | 実行結果(最新: meta.last_run) |
| [test-system.yml](test-system.yml) | 定義 | 6 | ST-1 〜 ST-6 |
| [test-unit/bim-infer-io.yml](test-unit/bim-infer-io.yml) | 定義 | 26 | UT-2370 〜 UT-W1262 |
| [test-unit/bim-infer.yml](test-unit/bim-infer.yml) | 定義 | 34 | UT-2330 〜 UT-W1243 |
| [test-unit/bim-main.yml](test-unit/bim-main.yml) | 定義 | 28 | UT-2230 〜 UT-W1212 |
| [test-unit/bim-renderer.yml](test-unit/bim-renderer.yml) | 定義 | 30 | UT-2290 〜 UT-W1233 |
| [test-unit/bim-residual-infer-io.yml](test-unit/bim-residual-infer-io.yml) | 定義 | 28 | UT-2760 〜 UT-W1462 |
| [test-unit/bim-residual-infer.yml](test-unit/bim-residual-infer.yml) | 定義 | 34 | UT-2720 〜 UT-W1444 |
| [test-unit/bim-residual-main.yml](test-unit/bim-residual-main.yml) | 定義 | 30 | UT-2630 〜 UT-W1413 |
| [test-unit/bim-residual-renderer.yml](test-unit/bim-residual-renderer.yml) | 定義 | 20 | UT-2690 〜 UT-W1432 |
| [test-unit/bim-residual-shared.yml](test-unit/bim-residual-shared.yml) | 定義 | 25 | UT-2600 〜 UT-W1403 |
| [test-unit/bim-residual-store.yml](test-unit/bim-residual-store.yml) | 定義 | 19 | UT-2660 〜 UT-W1422 |
| [test-unit/bim-shared.yml](test-unit/bim-shared.yml) | 定義 | 28 | UT-2200 〜 UT-W1203 |
| [test-unit/bim-store.yml](test-unit/bim-store.yml) | 定義 | 21 | UT-2260 〜 UT-W1222 |
| [test-unit/cache-ipc.yml](test-unit/cache-ipc.yml) | 定義 | 29 | UT-520 〜 UT-W205 |
| [test-unit/cache-offline.yml](test-unit/cache-offline.yml) | 定義 | 40 | UT-490 〜 UT-W217 |
| [test-unit/cache-pin.yml](test-unit/cache-pin.yml) | 定義 | 30 | UT-470 〜 UT-W213 |
| [test-unit/cache.yml](test-unit/cache.yml) | 定義 | 36 | UT-400 〜 UT-W207 |
| [test-unit/crop-view.yml](test-unit/crop-view.yml) | 定義 | 29 | UT-830 〜 UT-858 |
| [test-unit/crop.yml](test-unit/crop.yml) | 定義 | 35 | UT-800 〜 UT-855 |
| [test-unit/dollhouse-store.yml](test-unit/dollhouse-store.yml) | 定義 | 32 | UT-1033 〜 UT-1060 |
| [test-unit/dollhouse.yml](test-unit/dollhouse.yml) | 定義 | 37 | UT-1000 〜 UT-W603 |
| [test-unit/main-guard.yml](test-unit/main-guard.yml) | 定義 | 45 | UT-170 〜 UT-377 |
| [test-unit/main-ivion.yml](test-unit/main-ivion.yml) | 定義 | 43 | UT-1 〜 UT-W6 |
| [test-unit/main-points.yml](test-unit/main-points.yml) | 定義 | 52 | UT-16 〜 UT-380 |
| [test-unit/main-store.yml](test-unit/main-store.yml) | 定義 | 28 | UT-120 〜 UT-W44 |
| [test-unit/measure-data.yml](test-unit/measure-data.yml) | 定義 | 35 | UT-1150 〜 UT-W711 |
| [test-unit/measure-tool.yml](test-unit/measure-tool.yml) | 定義 | 26 | UT-1125 〜 UT-1144 |
| [test-unit/measure.yml](test-unit/measure.yml) | 定義 | 29 | UT-1100 〜 UT-W704 |
| [test-unit/poi.yml](test-unit/poi.yml) | 定義 | 56 | UT-600 〜 UT-687 |
| [test-unit/renderer-services.yml](test-unit/renderer-services.yml) | 定義 | 33 | UT-280 〜 UT-379 |
| [test-unit/renderer-tree.yml](test-unit/renderer-tree.yml) | 定義 | 32 | UT-80 〜 UT-W102 |
| [test-unit/renderer-view.yml](test-unit/renderer-view.yml) | 定義 | 56 | UT-220 〜 UT-270 |
| [test-unit/scripts.yml](test-unit/scripts.yml) | 定義 | 13 | UT-330 〜 UT-375 |
| [test-unit/volume-app.yml](test-unit/volume-app.yml) | 定義 | 35 | UT-964 〜 UT-W525 |
| [test-unit/volume-reader.yml](test-unit/volume-reader.yml) | 定義 | 15 | UT-931 〜 UT-995 |
| [test-unit/volume-store.yml](test-unit/volume-store.yml) | 定義 | 17 | UT-950 〜 UT-996 |
| [test-unit/volume.yml](test-unit/volume.yml) | 定義 | 37 | UT-900 〜 UT-W504 |
| [test-unit-results.yml](test-unit-results.yml) | 結果 | 299 | 実行結果(最新: meta.last_run) |
| [test-unit.yml](test-unit.yml) | 定義(索引) | 0 | (meta.parts を参照) |
