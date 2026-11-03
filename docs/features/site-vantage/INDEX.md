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
| [detailed-design/dollhouse.md](detailed-design/dollhouse.md) | (全体) | 23.3KB | 上位は機能設計 §11。切り取りの仕組みと保存の行の扱いはクロップ(§10)の作りに乗せる。オービッ… |
| | 12. 点群のドールハウス表示 (L3) | 0.4KB |  |
| | 　12.1. ファイル構成 (L7) | 3.9KB | ファイル | 移植元 | 変更点・責務 | |
| | 　12.2. データ (L34) | 3.2KB | site:model の値は {floors: FloorView[]}。FloorView は次の… |
| | 　12.3. I/F (L76) | 1.6KB | 引数は handle。開いているサイトの番号でなければ aborted。 |
| | 　12.4. カメラ (L95) | 3.3KB | OrbitState は {target, distance, yaw, pitch, fov}。y… |
| | 　12.5. 天井の切り取りの精度 (L119) | 1.7KB | ノードごとに、ノード基準の座標 l(§5.6 の段 3)から h(l) = サイト座標の高さ − 天… |
| | 　12.6. LOD (L129) | 1.1KB | LodSelector.select は任意の引数で天井の高さを受ける。判定の順は、上限の打ち切り … |
| | 　12.7. 流れと状態 (L139) | 4.3KB | signal: mode(その変化が利用者の切り替えかを添える)、ceiling(§12.2.2 の… |
| | 　12.8. 定数 (L168) | 0.7KB | 置き場は orbit-camera.ts・ceiling.ts(保存の件数は shared/site… |
| | 　12.9. 単体試験の分け方 (L186) | 1.0KB | 対象 | 試し方 | |
| | 　12.10. 対応関係 (L198) | 1.1KB | 単体試験のケースは単体試験仕様のパーツ test-unit/dollhouse.yml の desi… |
| | 　12.11. 既知の制約 (L213) | 0.5KB | 境界の点: シェーダの判定は 32 ビットなので、天井の高さにちょうど載る点は、丸めで描かれたり描か… |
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
| [detailed-design/mesh-infer.md](detailed-design/mesh-infer.md) | (全体) | 31.4KB | 値の正は機能設計 §16.5(仮置きの値)。ここには段の分け方、関数の入出力と前提、誤りの返し方を書… |
| | 　17.7. 推論の部品の側 (L3) | 16.3KB |  |
| | 　17.8. 合成の部屋と数え方 (L129) | 3.5KB | 単体試験(pytest)と E2E が同じ部屋を使う。部屋の正は 1 つの定義のファイルに置き、点を… |
| | 　17.9. 定数 (L162) | 1.6KB | 条件の既定と範囲は shared/mesh-api.ts、値の正は機能設計 §16.5・§16.6。… |
| | 　17.10. なぜその構造か (L188) | 3.2KB | 方式の選択(場所・ライブラリ・点の渡し方・パノラマの幾何の場所・判定の単位・結果の形)の理由は機能設… |
| | 　17.11. 単体試験の分け方とカバレッジの除外 (L208) | 2.1KB | 単位 | 対象 | 入力の作り方 | |
| | 　17.12. 対応関係 (L227) | 2.8KB | 機能設計 | 実装対象 | 本章 | |
| | 　17.13. 既知の制約 (L266) | 1.3KB | .nvr の奥行きのタイルの形が確かめられていないので、nvr-depth.ts はいつも「無い」を… |
| [detailed-design/mesh-tiled-2.md](detailed-design/mesh-tiled-2.md) | (全体) | 29.0KB | 状態 | 持ち主 | 備考 | |
| | 　19.5. renderer (L3) | 7.6KB |  |
| | 　19.6. 処理フロー (L57) | 2.1KB | 1 回の実行(計画からタイルの表示まで): |
| | 　19.7. 推論の部品の側 (L123) | 3.9KB | §17.7 の段の関数と段取りにタイルの分を足す。段の関数は見出しを知らない配列の関数のままとし(§… |
| | 　19.8. 合成の大きな部屋と継ぎ目の数え方 (L162) | 3.6KB | §17.8 の部屋の作り方と数える関数を使い、部屋の定義と、タイルに分けて流す試験の段取りと、継ぎ目… |
| | 　19.9. 定数 (L190) | 1.8KB | 条件の既定と範囲は shared/mesh-tiled-api.ts、値の正は機能設計 §18.2.… |
| | 　19.10. なぜその構造か (L218) | 3.2KB | 方式の選択(統合の形・管理の場所・並行の単位・ボクセルの基準・粗さの段・結果の形式・段の選び方)の理… |
| | 　19.11. 単体試験の分け方とカバレッジの除外 (L237) | 2.1KB | 単位 | 対象 | 入力の作り方 | |
| | 　19.12. 対応関係 (L255) | 2.7KB | 機能設計 | 実装対象 | 本章 | |
| | 　19.13. 既知の制約 (L293) | 1.2KB | 指摘は done の後に renderer が行うので、指摘の途中で取り消したタイルは指摘の無いまま… |
| [detailed-design/mesh-tiled.md](detailed-design/mesh-tiled.md) | (全体) | 41.3KB | 上位は機能設計 §18(functional-design/mesh-tiled.md・mesh-t… |
| | 19. 広い範囲のタイル化メッシュ (L3) | 2.2KB |  |
| | 　19.1. ファイル構成 (L19) | 7.7KB | ファイル | 責務(持たないもの) | |
| | 　19.2. データ (L81) | 9.5KB | 範囲の局所の座標 R: サイト座標から、鉛直の軸の周りに −yaw 回して範囲の底面の中心 c を引… |
| | 　19.3. I/F (L174) | 8.1KB | 口の一覧と役割の正は機能設計 §18.7。送り手の検査・Result・取り回し番号と UUID の扱… |
| | 　19.4. main (L247) | 13.3KB | 実行の状態は idle・planning・running・cancelling・paused・don… |
| [detailed-design/mesh.md](detailed-design/mesh.md) | (全体) | 50.0KB | 上位は機能設計 §16(functional-design/mesh.md・mesh-run.md)… |
| | 17. 箱の中の点群のメッシュ化とパノラマによる修正 (L3) | 3.0KB |  |
| | 　17.1. ファイル構成 (L19) | 8.3KB | ファイル | 責務(持たないもの) | |
| | 　17.2. データ (L96) | 6.3KB | フレーム L: 1 回の面張りの座標。サイト座標から、鉛直の軸の周りに −yaw 回して原点 o を… |
| | 　17.3. I/F (L158) | 10.4KB | 口の一覧と役割の正は機能設計 §16.7。送り手の検査と Result は §3.2・§3.3 のと… |
| | 　17.4. main (L241) | 9.0KB | 状態は idle・preparing・reading・building・comparing・done… |
| | 　17.5. renderer (L292) | 10.6KB | 状態 | 持ち主 | 備考 | |
| | 　17.6. 処理フロー (L364) | 1.8KB | 1 回の実行(準備から結果まで): |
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
| [functional-design/dollhouse.md](functional-design/dollhouse.md) | (全体) | 16.0KB | 建物を外から斜めに見下ろし、決めた高さより上の点(天井)を除いて中を見せる表示の機能。要件は REQ… |
| | 11. 点群のドールハウス表示 (L3) | 0.4KB |  |
| | 　11.1. 方式の選択 (L7) | 2.0KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　11.2. UI イメージ (L20) | 0.4KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　11.3. 表示の切り替えと視点 (L28) | 2.2KB | 中央パネルの右上、「全体を表示」(§2.5)の左に、表示の切り替え「通常 / ドールハウス」を置く。… |
| | 　11.4. オービットの操作 (L42) | 1.1KB | 注視点と、注視点からカメラまでの距離・方位・仰角で視点を表す。カメラはいつも注視点を向く。 |
| | 　11.5. 天井の高さ (L57) | 2.6KB | 右パネルの表示の設定(§2.6)のクロップの下に、小見出し「ドールハウス」と次の 2 つを置く。どち… |
| | 　11.6. 描き方と LOD (L73) | 1.2KB | 切り取り: ドールハウスの間で天井を除いているとき、サイト座標の高さが天井の高さを超える点を描かない… |
| | 　11.7. クロップとの併用 (L81) | 0.5KB | クロップ(§9)とドールハウスは互いに独立に入切し、一方の入切でもう一方の状態を変えない。 |
| | 　11.8. 保存と復元 (L87) | 2.4KB | 置き場: 設定のファイル(§3.3)に、インスタンス ID とサイト ID の組ごとに、表示の種類(… |
| | 　11.9. 失敗時の振る舞い (L121) | 0.7KB | 失敗 | 振る舞い | |
| | 　11.10. IVION との対応 (L131) | 1.1KB | 使う IVION の口は GET {instance}/api/site/{id}/site_mod… |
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
| [functional-design/mesh-run.md](functional-design/mesh-run.md) | (全体) | 35.5KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従う。結果の対象は選択中のインスタンスと、取… |
| | 　16.7. IPC の口 (L3) | 3.9KB |  |
| | 　16.8. 画面 (L30) | 12.1KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　16.9. 結果の保存・ライブラリ・PLY (L160) | 4.3KB | 置き場: 3D モデルの配置の保存先の口(§13.3)の、インスタンスの URL とサイト ID の… |
| | 　16.10. 進捗・取り消し・失敗 (L189) | 7.6KB | stateDiagram-v2 |
| | 　16.11. 品質と性能の測り方 (L284) | 2.8KB | 合成の試験データ(要件 §4.16.7): 床 6 m × 4 m・高さ 3 m の箱の部屋を、壁・… |
| | 　16.12. 対応関係 (L295) | 1.6KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　16.13. 既知の制約と未解決の事項 (L332) | 2.7KB | 既知の制約: |
| [functional-design/mesh-tiled-run.md](functional-design/mesh-tiled-run.md) | (全体) | 34.9KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従う。対象は選択中のインスタンスと取り回し番… |
| | 　18.7. IPC の口 (L3) | 5.2KB |  |
| | 　18.8. 画面 (L34) | 8.8KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　18.9. 実行の管理 (L125) | 8.7KB | stateDiagram-v2 |
| | 　18.10. 保存・登録・PLY (L243) | 4.3KB | 置き場: §16.9.1 と同じ保存先の口の配置の置き場に、記録の種類「メッシュ化の結果(タイル化)… |
| | 　18.11. 品質と性能の測り方 (L271) | 3.2KB | 合成の試験データ(要件 §4.18.5): 床 18 m × 14 m・高さ 3 m の箱の部屋を、… |
| | 　18.12. 対応関係 (L284) | 1.3KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　18.13. 既知の制約と未解決の事項 (L315) | 2.9KB | 既知の制約: |
| [functional-design/mesh-tiled.md](functional-design/mesh-tiled.md) | (全体) | 33.5KB | 工場の 1 フロアのような広い範囲を、重なりを持つタイルに分けてメッシュ化し、芯で切ったタイルの面を… |
| | 18. 広い範囲のタイル化メッシュ (L3) | 1.6KB |  |
| | 　18.1. 構成と方式 (L16) | 4.6KB | 構成要素 | タイル化メッシュについて持つもの | 持たないもの | |
| | 　18.2. 範囲とタイル分け (L36) | 5.5KB | 範囲は「クロップの箱」か「階の全体」のどちらかで、メッシュ化の節の範囲の欄(§18.8.2)で選ぶ。 |
| | 　18.3. 処理の流れ (L89) | 9.0KB | !タイル化メッシュの処理の流れ |
| | 　18.4. 推論の口と推論の部品に足すもの (L184) | 3.2KB | 足すもの | 中身 | |
| | 　18.5. タイル化したモデルの形式 (L218) | 5.3KB | 1 つのタイル化したモデルは、目録 1 つと、済んだタイルごとのファイルの組からなる。 |
| | 　18.6. 表示 (L272) | 3.7KB | タイル化したモデルの層: §16.8.3 のメッシュの層の代わりに、タイルごとのオブジェクトを 1 … |
| [functional-design/mesh.md](functional-design/mesh.md) | (全体) | 38.9KB | クロップの箱の中の点群から Poisson 法で面を張り、同じ座標系のパノラマと突き合わせて空間を塞… |
| | 16. 箱の中の点群のメッシュ化とパノラマによる修正 (L3) | 2.0KB |  |
| | 　16.1. 構成と方式 (L17) | 5.2KB | 構成要素 | メッシュ化について持つもの | 持たないもの | |
| | 　16.2. 推論の部品の CPU のみの形 (L40) | 6.0KB | 推論の部品の導入と管理(§14.2)に、GPU を使わない形を足す。CPU のみの形は、推論の部品の… |
| | 　16.3. 推論の口と推論の部品に足すもの (L104) | 5.8KB | 推論の口の要求の種類の列挙(§14.16.3)に次の 3 つを足す(§14.16.6)。既存の種類の… |
| | 　16.4. 処理の流れ (L148) | 5.3KB | !メッシュ化の処理の流れ |
| | 　16.5. 各段階の方式 (L234) | 13.0KB | 箱: 押した時点の範囲を固める。範囲はクロップの箱(中心・3 辺の長さ・鉛直の軸の周りの角。§9.4… |
| | 　16.6. 条件と保存の項目 (L312) | 1.0KB | §3.3 の表に次を加える。条件は変えた時点で保存し、次回の起動でも引き継ぐ。実行の間は変えられない… |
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
| [requirements/mesh-tiled.md](requirements/mesh-tiled.md) | (全体) | 31.4KB | 利用者は、工場の 1 フロアのような広い範囲を、重なりを持つタイルに分けてメッシュ化し、1 つのタイ… |
| | 　3.18. 広い範囲のタイル化メッシュ (L3) | 15.9KB |  |
| | 　4.18. タイル化メッシュの非機能要件 (L165) | 3.3KB | §4.16.1 に従う。 |
| | 　5.18. タイル化メッシュの受入基準 (L215) | 7.2KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.18. タイル化メッシュの制約・前提 (L257) | 4.4KB | タイルごとの処理・推論の部品・使うパノラマ・保存先の口は、メッシュ化(§3.16・§4.16・§6.… |
| [requirements/mesh.md](requirements/mesh.md) | (全体) | 32.5KB | 利用者は、クロップ表示の箱の中の点群から面(メッシュ)を張り、同じ座標系にあるパノラマ写真と突き合わ… |
| | 　3.16. 箱の中の点群のメッシュ化とパノラマによる修正 (L3) | 15.5KB |  |
| | 　4.16. メッシュ化の非機能要件 (L188) | 3.9KB | OS: Windows x64(アプリと同じ)。推論の部品の形(Windows で直接・WSL2)は… |
| | 　5.16. メッシュ化の受入基準 (L247) | 8.3KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.16. メッシュ化の制約・前提 (L300) | 4.3KB | IVION のパノラマと点群は同じ座標系にあり、撮影位置と向きが分かる。膜の判定・穴の判定・見比べの… |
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
| [requirements.md](requirements.md) | (全体) | 31.4KB | feature: site-vantage |
| | 本文の分割(目次) (L13) | 1.4KB | 本文は下表のファイルへ分けてある(規約: writing-conventions.md §4)。節番… |
| | 1. 目的・背景 (L35) | 0.7KB | SiteVantage は、IVION の点群・パノラマ・POI をデータソースにして、ローカル P… |
| | 2. スコープ (L42) | 0.0KB |  |
| | 　2.1. 対象に含むもの (L44) | 1.3KB | 接続先の IVION インスタンスの追加・選択・削除 |
| | 　2.2. 対象に含まないもの (L62) | 0.6KB | パノラマ・2D マップの表示(PIN でデータを取得して残すだけを行う。メッシュ化の見比べの画面(§… |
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
| [test-unit.md](test-unit.md) | (全体) | 7.1KB | feature: site-vantage |
| | 1. テストケース (L11) | 0.9KB | ケースの正は test-unit.yml の meta.parts が指すパーツ(test-unit… |
| | 2. 前提環境 (L21) | 0.9KB | devcontainer(Linux)の Node 22。site-vantage/ で npm c… |
| | 3. 方針 (L29) | 4.6KB | 網羅基準: 分岐網羅(C1)。目標は meta.coverage_target。 |
| | 4. 最新の実施状況 (L55) | 0.3KB | 結果の正は test-unit-results.yml(ケースごとの結果と meta.last_ru… |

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
| [test-unit/mesh-faces.yml](test-unit/mesh-faces.yml) | 定義 | 15 | UT-2107 〜 UT-W1134 |
| [test-unit/mesh-infer-io.yml](test-unit/mesh-infer-io.yml) | 定義 | 27 | UT-2170 〜 UT-W1173 |
| [test-unit/mesh-infer.yml](test-unit/mesh-infer.yml) | 定義 | 32 | UT-2130 〜 UT-W1155 |
| [test-unit/mesh-main.yml](test-unit/mesh-main.yml) | 定義 | 29 | UT-2030 〜 UT-W1114 |
| [test-unit/mesh-pano.yml](test-unit/mesh-pano.yml) | 定義 | 16 | UT-2043 〜 UT-W1113 |
| [test-unit/mesh-renderer.yml](test-unit/mesh-renderer.yml) | 定義 | 20 | UT-2090 〜 UT-W1132 |
| [test-unit/mesh-room.yml](test-unit/mesh-room.yml) | 定義 | 8 | UT-2155 〜 UT-2162 |
| [test-unit/mesh-shared.yml](test-unit/mesh-shared.yml) | 定義 | 32 | UT-2000 〜 UT-W1104 |
| [test-unit/mesh-store.yml](test-unit/mesh-store.yml) | 定義 | 18 | UT-2070 〜 UT-W1127 |
| [test-unit/mesh-tiled-grid.yml](test-unit/mesh-tiled-grid.yml) | 定義 | 39 | UT-2400 〜 UT-W1304 |
| [test-unit/mesh-tiled-infer.yml](test-unit/mesh-tiled-infer.yml) | 定義 | 24 | UT-2560 〜 UT-W1362 |
| [test-unit/mesh-tiled-run.yml](test-unit/mesh-tiled-run.yml) | 定義 | 25 | UT-2440 〜 UT-W1313 |
| [test-unit/mesh-tiled-service.yml](test-unit/mesh-tiled-service.yml) | 定義 | 23 | UT-2465 〜 UT-W1321 |
| [test-unit/mesh-tiled-store.yml](test-unit/mesh-tiled-store.yml) | 定義 | 24 | UT-2490 〜 UT-W1331 |
| [test-unit/mesh-tiled-view.yml](test-unit/mesh-tiled-view.yml) | 定義 | 30 | UT-2520 〜 UT-W1343 |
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
