# 索引 — bundle-editor

生成物(`scripts/build_doc_index.py`)。手で編集しない。読むべき § をここで決め、ファイルは該当 § だけ読む。

## 1. 文書と節

| ファイル | § | サイズ | 要約 |
|---|---|---|---|
| [README.md](README.md) | (全体) | 2.1KB | feature: bundle-editor |
| | 1. ドキュメント (L12) | 0.7KB | V字 | ドキュメント | |
| | 2. 関連タスク (L26) | 0.8KB | 1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。 |
| [detailed-design/01-02-files-data.md](detailed-design/01-02-files-data.md) | (全体) | 31.0KB | リポジトリ最上位の bundle-editor/ を npm workspaces のルートにする。… |
| | 1. ファイル構成設計 (L3) | 0.0KB |  |
| | 　1.1. ワークスペースの構成 (L5) | 3.0KB |  |
| | 　1.2. 依存パッケージと版 (L48) | 1.8KB | 版は公開から 2 週間以上たった確定版を完全一致で固定する(^ を付けない)。 |
| | 　1.3. TypeScript とテストの設定 (L70) | 1.8KB | ESM("type": "module")・module: nodenext。相対 import は… |
| | 　1.4. 既存コードとの結合点 (L78) | 0.4KB | コードの結合は無い。mmview2 の PotreeHierarchyReader・morton-d… |
| | 2. データ詳細設計(DB / ファイル) (L83) | 0.0KB |  |
| | 　2.1. zip のエントリの識別と写すメタデータ (L85) | 2.1KB | エントリの識別は中央ディレクトリ上の番号(0 始まり)。名前は判定と表示に使い、書くときは元の名前の… |
| | 　2.2. bundle の構造の読み方 (L94) | 3.8KB | 対象 | エントリ名 | 読む値 | |
| | 　2.3. nvr のバイト配置とエントリの割り当て (L116) | 1.8KB | 配置: NVR\x01(4 バイト)・本体(エントリのバイト列の連結)・サイズ表(エントリ数 × 4… |
| | 　2.4. Potree 2.0 のバイト配置 (L131) | 3.7KB | metadata.json は JSON.parse で読み、encoding・attributes… |
| | 　2.5. PLY (L146) | 1.5KB | ヘッダは ply から end_header の行末(\n)までの ASCII。形式の行が form… |
| | 　2.6. プロジェクトファイルのスキーマ (L155) | 8.1KB | UTF-8・BOM なし・2 字下げ・改行 LF・末尾に改行 1 つで書く。読むときは先頭の BOM… |
| | 　2.7. 一時ファイルと一時作業領域のライフサイクル (L201) | 2.3KB | もの | 置き場 | 作る時 | 消す時 | |
| [detailed-design/01-03-app.md](detailed-design/01-03-app.md) | (全体) | 26.4KB | packages/app(@bundle-editor/app)をルートの workspaces に… |
| | 　1.5. アプリのファイル構成 (L3) | 2.9KB |  |
| | 　1.6. アプリの依存と版、ビルドと起動 (L27) | 2.6KB | §1.2 と同じく、公開から 2 週間以上たった確定版を完全一致で固定する。Angular・thre… |
| | 　1.7. アプリと既存コードの結合点 (L50) | 1.0KB | core: 公開 API と §3.8 で足す口と、幾何の入口(§1.9)だけを使う(§3.12 で… |
| | 　2.8. 構造の要約(読み取りプロセス → レンダラ) (L57) | 2.0KB | open の結果で、型の正は shared/summary.ts。構造化複製で送れる値だけにする。位… |
| | 　2.9. 地図の素材と site_model.json の読み方 (L76) | 4.9KB | 対象 | エントリ名 | 読む値 | |
| | 　2.10. アプリの一時作業領域 (L99) | 1.3KB | 点群の作業領域は、読み取りプロセスが最初の cloudPrepare で親フォルダ(メインが決めて … |
| | 　3.8. core の公開 API に足すもの (L106) | 1.6KB | 名前 | 変更 | 責務 | |
| | 　3.9. preload の口と ipc (L118) | 1.8KB | window に出す口の型 BundleEditorBridge とチャネル名(be: で始める)の… |
| | 　3.10. 読み取りプロセスの口(MessagePort) (L136) | 6.0KB | 型の正は shared/protocol.ts。読み取りプロセスは要求ごとにちょうど 1 回応答する… |
| | 　3.11. アプリの辞書 (L180) | 1.6KB | アプリの辞書 src/renderer/i18n/ja.json はアプリの文言だけを持つ。名前空間… |
| [detailed-design/03-interface.md](detailed-design/03-interface.md) | (全体) | 28.6KB | index.ts が値として export するのはこの表の 21 個だけで、表と index.ts… |
| | 3. I/F 詳細設計(API / I/F ファイル) (L3) | 0.0KB |  |
| | 　3.1. core の公開 API (L5) | 4.2KB |  |
| | 　3.2. エラー (L34) | 3.8KB | core が投げる例外は BundleEditorError だけで、code(下表)・params… |
| | 　3.3. 警告 (L70) | 1.8KB | onWarning に { code, params } で渡し、処理は続ける。code は DUP… |
| | 　3.4. 進捗イベント (L86) | 1.1KB | onProgress に { phase, done, total, entry } を渡す。pha… |
| | 　3.5. CLI のコマンドと終了コード (L90) | 7.2KB | コマンドと任意指定は機能設計 §2.1 のとおり。終了コードは次のとおり。 |
| | 　3.6. --json の形 (L152) | 7.3KB | 数値はバイト・件数・ミリ秒。位置は [x, y, z]、向きは w, x, y, z。 |
| | 　3.7. 表示文言の辞書 (L210) | 2.9KB | packages/cli/src/i18n/ja.json は入れ子の JSON で、コードは t(… |
| [detailed-design/04-05-app.md](detailed-design/04-05-app.md) | (全体) | 48.8KB | ウィンドウは 1 つ。2 つ目の起動は requestSingleInstanceLock で断る(… |
| | 　4.20. メイン(main/) (L3) | 2.7KB |  |
| | 　4.21. 読み取りプロセス(reader/) (L14) | 4.8KB | reader-entry.ts は parentPort の配線だけで、処理は ReaderServ… |
| | 　4.22. レンダラの部品とサービス(renderer/) (L29) | 6.6KB | 部品は状態を持たず(一覧の選ぶデータセットのような見た目だけの状態は除く)、サービスの signal… |
| | 　4.23. ビュー(renderer/view/) (L58) | 8.8KB | 構成: ViewEngine(WebGL・シーン・カメラ・描く時機)と、地点の移動・表示の切り替え・… |
| | 　4.24. 2D 地図(renderer/map/) (L83) | 5.5KB | 地図の回転は §4.64。ここの変換の式は 0° のときのもの。 |
| | 　4.25. セキュリティの実装 (L107) | 2.4KB | 項目 | 実装 | |
| | 　5.11. 開く・最初の表示 (L122) | 0.9KB | 1. 未保存の印があれば confirmUnsaved('openBundle')。キャンセル・保存… |
| | 　5.12. 地点の移動と表示の切り替え (L130) | 1.8KB | 点群表示での移動(タイルを読まずに視点を移す)は §5.30。以下はパノラマ表示での移動と、点群表示… |
| | 　5.13. 段の差し替えと最上段の区画 (L138) | 0.8KB | 最下段は全区画を 1 回の panoLevel で求め、そろってから貼る(欠けた区画を見せない)。中… |
| | 　5.14. 点群の準備と LOD (L145) | 6.6KB | 準備は最初の表示の後に、点群を持つデータセットを今の地点に近い順(shared/floors.ts … |
| | 　5.15. マーカーの判定と先読み (L162) | 0.4KB | 最下段で表示を始めた地点ごとに 1 回 markers を求め、応答まで床のマーカーは出さない。先読… |
| | 　5.16. 2D 地図の合成と階 (L167) | 1.5KB | 占有図: 地図を持つデータセットのうち、地図の階(mapFloor)がサイト地図を使える階でないもの… |
| | 　5.17. プロジェクト・閉じる・切り替え (L174) | 1.6KB | 開いた直後: projectProbe が opened なら開いている状態、none なら新規、m… |
| | 　5.18. 単体試験の合成データと試験用の口 (L182) | 3.5KB | 合成データは core の test/synth(§5.7)を相対パスで読み、アプリ用を packa… |
| [detailed-design/04-05-mask-apply.md](detailed-design/04-05-mask-apply.md) | (全体) | 43.0KB | 主スレッドで 1 度だけ作る。入力はプロジェクトの値と Bundle(と各点群の metadata.… |
| | 　4.12. マスクの計画(mask/plan.ts) (L3) | 3.7KB |  |
| | 　4.13. 方向と画素(mask/projection.ts) (L18) | 2.8KB | 式は機能設計 §3.9 のとおり。局所座標の方向 d をサイト座標へは siteQuaternion… |
| | 　4.14. 柱と 2D マスクの判定(mask/geometry.ts) (L30) | 2.5KB | 点の内外: 高さ → 外接矩形 → 多角形。多角形は先に辺の上(外積が 0 で線分の範囲)なら中とし… |
| | 　4.15. パノラマのマスク(mask/pano-mask.ts) (L41) | 10.9KB | 隠れ(ボリュームごと): 最上段の円錐の中の画素の t_in を、その画素の深度の画素ごとに最小で集… |
| | 　4.16. タイルのぼかし(mask/tile-blur.ts) (L65) | 4.8KB | sharp は worker の中で最初のパノラマの仕事のときに読み込み、sharp.concurr… |
| | 　4.17. 点群のマスク(mask/cloud-mask.ts) (L81) | 7.2KB | 点のサイト座標は、整数座標 × scale + offset を site_transform の行… |
| | 　4.18. 書き出しのレポート(mask/report.ts) (L107) | 1.0KB | 書き先: 出力名が .bundle(大文字小文字を問わない)で終われば、その部分を .report.… |
| | 　4.19. worker の仕事とメモリ(マスクの適用) (L114) | 5.5KB | nvrMask: nvr のバイト列(所有権を移す)・型・姿勢・ボリューム・2D マスク・設定。返す… |
| | 　5.8. マスクを当てる書き出しの流れ (L135) | 1.3KB | 1. §5.1 のとおり開く。出力先の検査に続けてレポートの書き先を検査する(§4.18)。プロジェ… |
| | 　5.9. パノラマ 1 枚(nvrMask) (L146) | 1.0KB | 1. nvr を解析し(§2.3)、深度タイルを全部復号して大きさを検査する(§4.13)。 |
| | 　5.10. 色の集計(段 3) (L154) | 1.5KB | 1. 集計の対象のボリューム(§4.12)が無ければ何もしない(プールを作らず、aggregate … |
| [detailed-design/04-05-program-flow.md](detailed-design/04-05-program-flow.md) | (全体) | 31.0KB | yauzl を lazyEntries・autoClose: false・decodeStrings… |
| | 4. 関数・クラス等プログラムレベル設計 (L3) | 0.0KB |  |
| | 　4.1. ZipReader (L5) | 1.0KB |  |
| | 　4.2. ZipWriter と records (L13) | 2.1KB | records.ts はローカルヘッダ・中央ディレクトリの記録・ZIP64 の拡張フィールド・ZIP… |
| | 　4.3. Bundle と座標変換 (L23) | 1.5KB | Bundle.open は §2.2 の JSON だけを解凍して読む。nvr・octree.bin… |
| | 　4.4. NvrArchive (L31) | 0.5KB | 解析は入力の Buffer を写さず、各エントリをその部分の view として持つ。版の 3 バイト… |
| | 　4.5. PotreeCloud とノードの符号化 (L37) | 3.2KB | hierarchy.ts は hierarchy.bin を解析して、実ノード(名前・記録の位置・p… |
| | 　4.6. PlyCloud (L47) | 0.4KB | 解析はヘッダの文字列・頂点より前のバイト列・頂点の記録(1 つの連続した Buffer と記録の大き… |
| | 　4.7. MaskProject (L51) | 0.9KB | load は BOM を除いて JSON として読み、version を先に見てから その版の zo… |
| | 　4.8. 書き出しの流れ(pipeline) (L58) | 1.2KB | plan.ts はエントリごとの扱いを決める: copy・nvr(データセットとパノラマの番号)・c… |
| | 　4.9. worker プール (L65) | 2.6KB | WorkerPool は「仕事を渡して結果の Promise を得る」「閉じる」の 2 つの口を持ち… |
| | 　4.10. 非破壊の判定(output-guard) (L77) | 1.2KB | 入力は realpath、出力先は在れば realpath、無ければ親フォルダの realpath … |
| | 　4.11. CLI (L84) | 4.6KB | main.ts は commander でコマンドを組み、各コマンドの関数を呼ぶ。コマンドの関数は … |
| | 5. 主要な処理のプログラムレベル処理フロー (L103) | 0.0KB |  |
| | 　5.1. 開くと仕分け(段 1・2) (L105) | 0.6KB | 1. 入力が在るファイルか確かめる(INPUT_NOT_FOUND。§4.10 の判定の最初に置く)… |
| | 　5.2. 書き出しのループ(段 3・4) (L113) | 1.4KB | 1. 書き始める前に、変換の単位の総数を数えて進捗の transform を始める(点群は hier… |
| | 　5.3. 点群のまとまり (L123) | 0.7KB | 1. metadata.json と hierarchy.bin を解凍してメモリに読み、octre… |
| | 　5.4. 検証(段 5。roundtrip のみ) (L130) | 1.3KB | 1. 出力を ZipReader で開き直し、エントリ数・名前のバイト列・順を元と比べる。 |
| | 　5.5. 中断と後片付け (L138) | 1.7KB | 書き出しの関数は、作業領域を作った後の本体を 1 つの try/finally で包み、finall… |
| | 　5.6. init (L146) | 0.5KB | 1. 入力の bundle の在りかを確かめ、書き先を決める(既定は bundle と同じフォルダの… |
| | 　5.7. 単体試験の合成データ (L152) | 4.6KB | packages/core/test/synth/ に、試験の中で小さなデータを作る関数を置く。生成… |
| [detailed-design/06-07-mapping-constraints.md](detailed-design/06-07-mapping-constraints.md) | (全体) | 27.3KB | 機能設計 § | 実装対象(ファイル/クラス/関数) | 単体試験(test-unit.yml のケ… |
| | 6. 対応関係 (L3) | 20.2KB |  |
| | 7. 既知の制約 (L79) | 6.9KB | アプリ: 地点の階とデータセットの地図の階は高さだけで決める(機能設計 §2.7.1)。高さの範囲が… |
| [detailed-design/08-app-edit.md](detailed-design/08-app-edit.md) | (全体) | 49.8KB | 閲覧の構成(§1.5)に、レンダラの編集の判定 renderer/edit/ と、Electron … |
| | 　1.8. 編集で足すファイル (L3) | 4.3KB |  |
| | 　1.9. core の幾何の入口 (L36) | 1.6KB | packages/core/src/geometry.ts を入口にし、package.json の… |
| | 　1.10. `shared/pano-geometry.ts` の置き換え (L45) | 0.7KB | 閲覧(03)で shared/pano-geometry.ts に持った機能設計 §3.9 の式を、… |
| | 　2.11. 編集の状態 (L52) | 3.1KB | 正はプロジェクトの値で、閲覧の ProjectStore.value がそのまま持つ(機能設計 §4… |
| | 　2.12. 結果の持ち方(重ね表示・数え上げ・プレビュー) (L85) | 1.6KB | もの | 持つ所 | 鍵 | 捨てる時 | |
| | 　3.12. core の公開 API に足すもの(編集) (L100) | 3.4KB | 名前 | 責務 | |
| | 　3.13. 読み取りプロセスの口に足すもの (L118) | 3.2KB | 型の正は shared/protocol.ts。マスクの op は Scheduler の列に入れず… |
| | 　3.14. preload の口に足すもの (L137) | 1.7KB | 型とチャネル名の正は shared/bridge-api.ts(チャネルは be:export: と… |
| | 　3.15. メインと外の Node の口 (L154) | 2.1KB | メインと書き出しの CLI、読み取りプロセスとマスクのヘルパーは、どちらも子プロセスの標準入出力で話… |
| | 　3.16. 辞書に足すもの (L169) | 1.0KB | 名前空間 edit・maskList・maskAttr・export を足し、confirm・app… |
| | 　4.26. 編集の判定とサービス(renderer/edit・services) (L178) | 3.9KB | 名前 | 受け持ち | |
| | 　4.27. 編集のビュー(renderer/view) (L203) | 3.5KB | EditLayer: ボリュームの辺・面・ハンドル、2D マスクの輪郭、置いている途中の図形、回転の… |
| | 　4.28. マスクのヘルパーの持ち方(reader) (L219) | 3.0KB | MaskServiceHost が読み取りプロセスの中でマスクのヘルパー(CLI の mask-se… |
| | 　4.29. 書き出しのホストと Node の確かめ(main) (L245) | 4.6KB | ExportHost は書き出しの CLI を 1 つまで持ち、次の状態で動く。レンダラの Expo… |
| | 　5.19. 置く・直す (L290) | 2.6KB | 1. 置く道具は placement が頂点を受け、受け付けないときは理由を知らせの行に出す。点群表… |
| | 　5.20. 取り消し・やり直し (L305) | 0.5KB | 1. EditHistory.undo が前の { volumes, masks2d } を返し、E… |
| | 　5.21. 保存と未保存(編集の追加) (L313) | 0.2KB | 確かめる操作(機能設計 §2.25)は閲覧の confirmUnsaved の流れ(§5.11・§5… |
| | 　5.22. 重ね表示 (L317) | 1.8KB | 1. パノラマ表示でヘルパーが ready のとき、最下段の表示を始めた後(地点の移動の後)と、ボリ… |
| | 　5.23. 数え上げ (L329) | 1.0KB | 1. 契機(機能設計 §4.20)のたびに 0.5 秒の待ちを張り直し、満了で全ボリュームと隠れの設… |
| | 　5.24. プレビュー (L338) | 1.6KB | 1. ON の間、契機(機能設計 §2.21)ごとに世代を進め、今の地点の「無し」以外のボリューム・… |
| | 　5.25. 書き出し(開始・進捗・終わり) (L348) | 1.6KB | 1. 「書き出す」で export-form が設定を値の export に書き込み(履歴の外。設定… |
| | 　5.26. 中止・異常終了・閉じる (L359) | 0.6KB | 中止の後に done が先に来たら終わった表示にする(中止より先に書き終えた。出力は残る)。 |
| | 　5.27. 単体試験の合成データと試験用の口(編集) (L365) | 1.0KB | core: PanoramaMaskSession は §5.7 の合成 nvr(正距円筒・キューブ… |
| [detailed-design/09-package.md](detailed-design/09-package.md) | (全体) | 41.4KB | 機能設計 §1.6 の配布物(Node を同梱した自己展開の exe 1 本)を、devcontai… |
| | 　1.11. 配布物の組み立てで足すファイル (L3) | 3.0KB |  |
| | 　1.12. 版の固定値と取得元 (L31) | 2.1KB | もの | 版 | 置き場 | 取得元(照合に使う SHASUMS256) | |
| | 2. データ詳細設計(配布物) (L46) | 0.0KB |  |
| | 　2.13. 配布物の中身の置き場 (L48) | 2.5KB | exe の展開先(electron-builder の win-unpacked と同じ中身。§3.… |
| | 　2.14. 出自の記録(`build-info.json`) (L66) | 1.2KB | UTF-8 の JSON 1 つ。キーは次の 8 つで、parseBuildInfo は全部が下の型… |
| | 　2.15. キャッシュと作業フォルダ (L84) | 1.9KB | もの | パス(bundle-editor/ から) | 消す時 | |
| | 3. I/F 詳細設計(配布物) (L101) | 0.0KB |  |
| | 　3.17. 組み立てのコマンド (L103) | 2.2KB | 呼び方: bundle-editor/ で npm run package:win(ルートの pac… |
| | 　3.18. electron-builder の設定 (L114) | 5.9KB | builder-config.ts が返す設定を JS の API(build)へ渡す(設定ファイル… |
| | 　3.19. 版の表示の口と辞書に足すもの (L163) | 2.6KB | preload の口に appInfo(): Promise<AppInfo を足す(チャネル be… |
| | 4. 関数・クラス等プログラムレベル設計(配布物) (L181) | 0.0KB |  |
| | 　4.30. 組み立ての部品(scripts/package/) (L183) | 6.3KB | 名前 | 受け持ち | |
| | 　4.31. Node の見つけ方(配布物) (L211) | 1.1KB | NodeLocator の見つけ方を機能設計 §4.27 の 3 段にする。NodeLocatorD… |
| | 5. 主要な処理のプログラムレベル処理フロー(配布物) (L223) | 0.0KB |  |
| | 　5.28. 組み立ての流れ (L225) | 6.5KB | 1. 引数と BUNDLE_EDITOR_PACKAGE_MAX_MB を読み、Electron の… |
| | 　5.29. 単体試験の観点(配布物) (L267) | 4.9KB | 組み立ての部品は外の世界を引数で受けるので、ネットワークにも Windows にも触れずに試す。合成… |
| [detailed-design/10-cloud-camera.md](detailed-design/10-cloud-camera.md) | (全体) | 33.6KB | 機能設計 §2.10〜§2.13 の点群表示の操作(一人称・オービットのカメラ、矢印キー、ダブルクリ… |
| | 　1.13. 点群表示のカメラとクロップで足すファイル (L3) | 2.9KB |  |
| | 　2.16. 点群表示のカメラとクロップの状態 (L36) | 3.5KB | カメラの状態 CloudCamera(cloud-camera.ts)はサイト座標の値だけを持つ不変… |
| | 　4.32. 点群表示のカメラ(CloudNavigator) (L74) | 9.6KB | CloudNavigator は CloudCamera を 1 つ持ち、点群表示の視点の操作を受け… |
| | 　4.33. 投影・向きのボタン・回り込み(cloud-preset.ts) (L117) | 3.3KB | 判定 | 約束 | |
| | 　4.34. クロップ(crop-box.ts・CropLayer) (L135) | 5.0KB | 出す: 箱の中心を位置 + 2 m × 視線の向き、大きさ (10, 10, 3)、回転なしにし、c… |
| | 　4.35. 押した点とダブルクリック・矢印キーの移動先 (L163) | 2.0KB | 押した点・画面の中央に当たる点は point-pick.ts の同じ関数で取る。パースペクティブは視… |
| | 　5.30. 点群表示の地点の移動と表示の切り替え (L170) | 4.3KB | ViewController.moveTo(key) は地点の移動の入口(マーカー・一覧・2D 地図… |
| | 　5.31. 投影・向きのボタン・クロップの操作の流れ (L184) | 1.4KB | 1. 投影の切り替え: オルソへは回転の中心 C を決めて(§4.33)switchProjecti… |
| | 　5.32. 誤りと境界 (L192) | 0.7KB | 準備が済んだ点群が 1 つも無い・描いているノードが無いと、押した点・画面の中央の点は取れない。その… |
| [detailed-design/11-dataset-style.md](detailed-design/11-dataset-style.md) | (全体) | 14.9KB | 機能設計 §2.8・§2.11.1・§2.11.2・§2.13 の、データセットごとのマーカーの色と… |
| | 　1.14. データセットの色と番号で足すファイル (L3) | 1.7KB |  |
| | 　2.17. 色を覚える置き場 (L27) | 1.9KB | 置き場: レンダラの localStorage(オリジン app://bundle-editor)。… |
| | 　4.36. 色と番号の判定(dataset-style.ts)と DatasetStyleService (L39) | 2.8KB | 純関数(dataset-style.ts): |
| | 　4.37. 番号の描き方と色を選ぶ枠 (L57) | 5.8KB | 番号(number-labels.ts): |
| | 　5.33. 色と番号の流れ (L87) | 2.3KB | bundle が開けた: DatasetStyleService が新しい要約で覚えた色を読み、色の… |
| [detailed-design/12-pano-equirect.md](detailed-design/12-pano-equirect.md) | (全体) | 23.4KB | 機能設計 §2.28・§4.28 の、パノラマ表示の中の見せ方の切り替え(通常 / 正距円筒)を受け… |
| | 　1.15. 正距円筒の表示で足すファイル (L3) | 2.6KB |  |
| | 　2.18. 正距円筒の表示の状態 (L32) | 4.0KB | 見せ方: |
| | 　4.38. 平面の純関数(equirect-plane.ts)と区画の範囲 (L60) | 2.9KB | 名前の群 | 受け持ち | |
| | 　4.39. 平面の描き方(EquirectView・pano-plane.ts・層の共有) (L78) | 5.2KB | シーンとカメラ: |
| | 　4.40. 入力と 2D マスク(写しの口) (L111) | 2.4KB | ViewController の 2D マスクの経路(カーソルの緯度経度・ハンドルと最初の頂点の画面… |
| | 　5.34. 見せ方の切り替えと地点の移動 (L121) | 2.7KB | 1. 切り替え(通常 → 正距円筒): 置いている途中の形とドラッグを捨て(EditStore.ca… |
| | 　5.35. 段の読み込み(段の目標) (L131) | 2.0KB | 段の目標: 通常の表示は最上段(今の流れ)。正距円筒の表示は §4.38 の読む段。 |
| | 　5.36. 誤りと境界 (L142) | 1.0KB | 表示できない地点: ビューの理由の表示は今のまま(見せ方によらない)。平面の PanoNode が無… |
| [detailed-design/13-blur-settings.md](detailed-design/13-blur-settings.md) | (全体) | 10.5KB | 機能設計 §2.21.1・§2.22・§2.23・§2.26・§3.8.1 の、選択中のマスクのパノ… |
| | 　1.16. 道具の行のパノラマへの処理で足す・変えるファイル (L3) | 2.9KB |  |
| | 　2.19. パノラマへの処理の書き込み (L31) | 1.2KB | 正は ProjectStore.value の各マスクの panorama で、道具の行と属性の欄の… |
| | 　4.41. 道具の行の設定(PanoBlurSettings)と色を選ぶ枠(ColorSwatchPicker) (L45) | 3.3KB | PanoBlurSettings は EditToolbar の子で、パノラマ表示のときだけ置く。プ… |
| | 　4.42. 書き出しのダイアログ (L62) | 1.0KB | 属性の欄(MaskAttributes)はボリュームごとの値を書くので §4.49.3 に置く。一覧… |
| | 　5.37. 前の版のプロジェクトを開く (L73) | 1.7KB | 1. 読み取りプロセスの projectProbe・projectOpen が MaskProjec… |
| [detailed-design/14-volume-occlusion.md](detailed-design/14-volume-occlusion.md) | (全体) | 13.7KB | 機能設計 §2.19 の見た目の表(選択中のボリューム・ほかのボリューム)と、その下の「点群の裏に隠… |
| | 　1.17. 点群表示のボリュームの見え方で足す・変えるファイル (L3) | 2.1KB |  |
| | 　4.43. 点群の裏の判定(cloud-depth.ts・EditLayer) (L25) | 7.4KB | ボリュームの辺と面が点群の裏かは、画素ごとに次の順で決める。式の正は cloud-depth.ts … |
| | 　5.38. 点群表示の描き方(CloudDepthPass) (L69) | 3.9KB | ViewEngine の既定の描き方(差し替え口 setDraw が null の間)は Cloud… |
| [detailed-design/15-cloud-dataset-visibility.md](detailed-design/15-cloud-dataset-visibility.md) | (全体) | 8.8KB | 機能設計 §2.11.3(データセットごとに点群を出す・消す)を受け持つ。出す / 消すの判定は D… |
| | 　1.18. データセットごとの点群の表示で変えるファイル (L3) | 1.8KB |  |
| | 　4.44. 出す / 消すの状態(dataset-style.ts・DatasetStyleService) (L19) | 2.0KB | 純関数(dataset-style.ts): |
| | 　4.45. 目のボタンと点群の外し方(DatasetList・CloudView) (L34) | 3.3KB | 目のボタン(DatasetList): |
| | 　5.39. 出す / 消すの流れ (L52) | 1.3KB | 1. 目を押した: DatasetStyleService.toggleCloud が集合を差し替え… |
| [detailed-design/16-dataset-list.md](detailed-design/16-dataset-list.md) | (全体) | 9.6KB | 機能設計 §2.8(左の列の上下 2 枠)を受け持つ。選ぶデータセットと階の薄めの判定は Angul… |
| | 　1.19. データセットとパノラマの一覧のファイル (L3) | 1.8KB |  |
| | 　2.20. 選ぶデータセットと境目の比率 (L18) | 1.8KB | 選ぶデータセット(DatasetList の signal。永続化しない): |
| | 　4.46. 2 つの枠(DatasetList・PanoramaList・dataset-open.ts) (L37) | 3.0KB | 純関数(dataset-open.ts): |
| | 　4.47. 左の列の境目(AppShell・split-ratio.ts) (L62) | 1.2KB | 左の列は格子の 3 行(上の枠・境目・下の枠)で、行の高さは minmax(80px, <rfr) … |
| | 　5.40. 一覧の流れ (L68) | 1.3KB | 1. bundle が開けた: 要約が替わり、状態の要約と一致しないので、選んでいるデータセットは今… |
| [detailed-design/17-cloud-color-mode.md](detailed-design/17-cloud-color-mode.md) | (全体) | 7.1KB | 機能設計 §2.10(点の色の選び方と右下の欄)・§2.11.1(当てるもの)の、点群の点を「カラー… |
| | 　1.20. 点の色の選び方で変えるファイル (L3) | 1.6KB |  |
| | 　4.48. 点の色の選び方(CloudSettings・cloud-material.ts・CloudView) (L18) | 3.8KB | CloudSettings(§4.22 の設定に足す): |
| | 　5.41. 点の色の流れ (L45) | 1.4KB | 1. 選び口を替えた: CloudSettings.setColorMode が colorMode… |
| [detailed-design/18-per-volume-settings.md](detailed-design/18-per-volume-settings.md) | (全体) | 12.6KB | 機能設計 §3.7〜§3.14・§2.18〜§2.26 の、3D ボリュームごとにパノラマへの処理と… |
| | 　1.21. ボリュームごとの処理で足す・変えるファイル (L3) | 3.0KB |  |
| | 　2.21. ボリュームの処理の値と重なりの規則 (L30) | 2.5KB | ファイルに書く値(§2.6)は省ける項目を持つので、使う側は mask/settings.ts の関… |
| | 　4.49. ボリュームごとの処理のアプリ (L45) | 6.7KB | 新しいボリューム(newVolume): 処理は newVolumeProcesses() を写し、… |
| [detailed-design/19-cloud-process-preview.md](detailed-design/19-cloud-process-preview.md) | (全体) | 19.9KB | 機能設計 §2.21.2(点群の処理の切り替えとプレビュー)を受け持つ。点の判定と色の決め方は書き出… |
| | 　1.22. 点群のプレビューで足す・変えるファイル (L3) | 3.5KB |  |
| | 　4.50. 点の判定(core の cloud-preview.ts) (L37) | 3.7KB | 描いている点 1 つ(サイト座標)を、書き出しの点の判定(機能設計 §3.13)と同じ関数で 3 つ… |
| | 　4.51. 塗り方の集計(core の collectCloudPreview・mask-service の cloudPreview・読み取りプロセスの maskCloudPreview) (L59) | 2.2KB | collectCloudPreview(bundle, volumes, options): 渡した… |
| | 　4.52. 点群のプレビューの状態(CloudPreviewService) (L79) | 2.5KB | 持つもの | 内容 | |
| | 　4.53. ノードへの当て方(cloud-preview-apply.ts・CloudView・cloud-material.ts) (L100) | 2.8KB | previewNodeColors(positions, min, transform, origi… |
| | 　4.54. 道具の行(EditToolbar・CloudProcessSettings) (L123) | 1.9KB | 点群表示の枝に、「ボリュームの中の点を強調」の右へ、「点群のプレビュー」のチェックボックス(data… |
| | 　5.43. 点群のプレビューの流れ (L137) | 2.6KB | 1. ON にした: CloudPreviewService.setEnabled(true) → … |
| [detailed-design/20-vertical-volume.md](detailed-design/20-vertical-volume.md) | (全体) | 23.9KB | 機能設計 §2.29(置く・直す・描き方・一覧と属性)・§3.7(向きと面)・§3.10(局所座標と… |
| | 　1.23. 垂直のボリュームで足す・変えるファイル (L3) | 4.6KB |  |
| | 　2.22. ボリュームの向きと面 (L38) | 3.6KB | 項目: orientation('horizontal' | 'vertical'、省けば水平)と … |
| | 　3.20. I/F に足すもの (L48) | 1.2KB | 幾何の入口 @bundle-editor/core/geometry: frameOf・volume… |
| | 　4.55. 局所座標と柱の判定(core) (L55) | 3.2KB | VolumeFrame(mask/frame.ts): 面の点 origin と向きの余弦・正弦 c… |
| | 　4.56. 垂直の矩形を置く(app) (L67) | 2.6KB | 道具: EditTool に volumeVertical。点群表示だけで選べ(toolFitsMo… |
| | 　4.57. ハンドルとドラッグ(app) (L77) | 2.7KB | 方針: ハンドルの式(dragVolume・dragHeight・heightFromScreen)… |
| | 　4.58. 描き方と 2D 地図(app) (L88) | 2.5KB | EditLayer のボリューム: 辺・面の頂点を局所座標で組み、fromLocal でサイト座標に… |
| | 　4.59. 一覧・属性・移り方(app) (L97) | 1.2KB | 一覧の項目 MaskListItem に orientation(2D マスクは null)。印は水… |
| | 　5.44. 垂直の矩形を置く流れ (L103) | 0.7KB | 1. 押す: 下書きが無ければ #floorPoint で押した位置の点を引き、無ければ noPoi… |
| | 　5.45. ハンドルのドラッグの流れ (L110) | 0.9KB | 1. 押す: 選択中のボリュームのハンドルを pickHandle で決める。本体の当たりは、押す面… |
| [detailed-design/21-floor-by-name.md](detailed-design/21-floor-by-name.md) | (全体) | 16.1KB | 機能設計 §2.7.1・§2.13 の、階名でまとめる選択と、同じ名の階すべての 2D 地図を受け持… |
| | 　1.24. 階名で選ぶフロアセレクタで変えるファイル (L3) | 1.6KB |  |
| | 　2.23. 階名と選択の持ち方 (L20) | 2.3KB | 要約の階(SummaryFloor): |
| | 　4.60. 階名の判定(`shared/floors.ts`)と FloorService (L45) | 5.9KB | shared/floors.ts の純関数: |
| | 　4.61. 読み取りプロセスの解凍の保持の数 (L94) | 0.9KB | SiteMapStore の保持の数は、open のときに一度だけ siteMapCacheSize… |
| | 　4.62. 複数の階の 2D 地図(MapModel・MapRenderer・MapPanel・SiteMapLayer) (L101) | 3.4KB | MapModel: |
| | 　5.46. 階名を選ぶ・同じ名の階を移る流れ (L129) | 1.4KB | 1. セレクタで階名を選ぶ: select が selected を替え、selectedFloor… |
| [detailed-design/22-cloud-quality.md](detailed-design/22-cloud-quality.md) | (全体) | 7.4KB | 機能設計 §2.10.10・§4.11 を受け持つ。設計の芯は「値の持ち主は CloudSettin… |
| | 　1.25. 点群の品質で変えるファイル (L3) | 1.0KB |  |
| | 　2.24. 点群の品質の値 (L16) | 1.1KB | CloudSettings の値(レンダラの状態。ProjectStore・EditHistory・… |
| | 　4.63. CloudSettings の品質の口と LodSelector の引数 (L32) | 4.2KB | CloudSettings(§4.22・§4.48 の設定に足す): |
| | 　5.47. 打ち切りの順と遠平面の流れ (L73) | 0.6KB | 取り出したノードの判定の順: 上限 → 段 → 視野 → クロップの箱。上限を先に見るのは IVIO… |
| [detailed-design/23-map-rotate.md](detailed-design/23-map-rotate.md) | (全体) | 5.6KB | 機能設計 §2.13.3 を受け持つ。設計の芯は「角度の持ち主は MapModel だけで、画面とサ… |
| | 　1.26. 地図の回転で変えるファイル (L3) | 0.9KB |  |
| | 　2.25. 地図の角度の持ち方 (L16) | 0.6KB | 名前 | 型 | 値 | |
| | 　4.64. MapModel の回転と MapPanel の操作 (L26) | 2.6KB | 角度 θ、scale を s、中心を (cx, cy)、dx = x − cx、dy = y − c… |
| | 　5.48. 右ドラッグの流れ (L48) | 1.1KB | 1. pointerdown: 押したボタン button、位置 (x, y)、移動の合計 move… |
| [detailed-design/26-marker-occlusion.md](detailed-design/26-marker-occlusion.md) | (全体) | 4.5KB | 機能設計 §2.11.4 を受け持つ。 |
| | 　1.29. マーカーの遮蔽と高さで変えるファイル (L3) | 0.8KB |  |
| | 　2.28. マーカーの遮蔽と高さの値 (L15) | 0.4KB | CloudSettings.markerOcclusion: 'occluded'(遮蔽有り)か '… |
| | 　4.68. MarkerLayer の遮蔽と高さ (L20) | 2.3KB | MarkerLayer.show(panoramas, depthTest, colors, lif… |
| | 　5.51. 遮蔽の切り替えの流れ (L40) | 0.5KB | 1. 選び口の変化で Viewport.setMarkerOcclusion が CloudSett… |
| [detailed-design/27-view-background.md](detailed-design/27-view-background.md) | (全体) | 6.0KB | 機能設計 §2.13.4 を受け持つ。 |
| | 　1.30. 背景色で変えるファイル (L3) | 1.0KB |  |
| | 　2.29. 背景色の値 (L20) | 1.2KB | 名前 | 値 | 意味 | |
| | 　4.69. 背景の描き方 (L33) | 2.6KB | 点群表示: |
| | 　5.52. 背景色を選ぶ流れ (L52) | 0.8KB | 1. 枠で選ぶと BackgroundColorButton.choose が changed を出… |
| [detailed-design/28-panel-layout.md](detailed-design/28-panel-layout.md) | (全体) | 3.8KB | 機能設計 §2.6.1 を受け持つ。 |
| | 　1.31. 列の大きさと全周で変えるファイル (L3) | 1.2KB |  |
| | 　2.30. 覚える値 (L18) | 0.1KB | localStorage のキーは bundle-editor.leftWidth・rightWid… |
| | 　4.70. 全周とプレビューの口 (L22) | 1.1KB | EquirectThumb: planeGeometries・createPlaneMaterial… |
| | 　5.53. 全周の流れ (L31) | 0.9KB | 1. 今の地点が変わる: 読み込みを中断し、型を要約から決めて空にする。 |
| [detailed-design/29-free-volume.md](detailed-design/29-free-volume.md) | (全体) | 6.1KB | 機能設計 §2.30・§3.7・§3.10 を受け持つ。 |
| | 　1.32. 自由の点群マスクで変えるファイル (L3) | 1.2KB |  |
| | 　2.31. 自由の面のデータ (L22) | 1.2KB | Volume.orientation は horizontal・vertical・free。free… |
| | 　4.71. 写像と置き方 (L38) | 2.6KB | VolumeFrame = VerticalFrame | FreeFrame。VerticalFr… |
| | 　5.54. 自由の置き方の流れ (L54) | 0.6KB | 1. 道具が volumeFree のとき、EditPointer は矩形と同じ rect へ振り分… |
| [detailed-design/30-pano-depth-occlusion.md](detailed-design/30-pano-depth-occlusion.md) | (全体) | 4.7KB | 機能設計 §2.31 を受け持つ。 |
| | 　1.33. パノラマ表示での点群マスクの遮蔽で変えるファイル (L3) | 0.8KB |  |
| | 　4.72. 地点の深度と判定 (L17) | 2.9KB | PanoDepthImage: { format, width, height, values: F… |
| | 　5.55. 深度を受ける流れ (L35) | 0.6KB | 1. #afterEnter で #loadPanoDepth が panoDepth を優先度 m… |
| [detailed-design/31-cloud-overlap-winner.md](detailed-design/31-cloud-overlap-winner.md) | (全体) | 18.1KB | 機能設計 §2.32 を受け持つ。 |
| | 　1.34. 点群の重なりの整理で変えるファイル (L3) | 2.5KB |  |
| | 　2.32. 重なりの整理のデータ (L32) | 1.9KB | OverlapGrid: { origin: Vec3, interval: number, dim… |
| | 　4.73. 数えると勝者 (L43) | 12.2KB | planOverlapGrid(boxes, base): 外接箱から dims = 各軸 max(… |
| | 　5.56. 数えの流れ (L81) | 1.2KB | 1. ViewController.#startBackground が通知を受け始め、overla… |
| [detailed-design/32-mask-thumbnails.md](detailed-design/32-mask-thumbnails.md) | (全体) | 7.4KB | 機能設計 §2.33・§2.6.1(全周の枠の見えている範囲)と REQ-46 を受け持つ。 |
| | 　1.35. マスクのサムネイルなどで変えるファイル (L3) | 1.2KB |  |
| | 　2.33. サムネイルのデータ (L20) | 0.7KB | ThumbEntry: { id, key, bytes }。bytes は JPEG。key は形… |
| | 　4.74. プログラム (L28) | 4.5KB | mask2dBounds(mask): 矩形は lonMin  lonMax のとき lonMax … |
| | 　5.57. 処理フロー (L61) | 0.6KB | 1. プロジェクトの値・対象の地点・表示の変化で MaskListPanel の effect が … |
| [detailed-design/33-nvd.md](detailed-design/33-nvd.md) | (全体) | 25.3KB | 機能設計 §2.34 と REQ-48〜REQ-51 を受け持つ。§2.2・§3.3・§3.5・§3… |
| | 　1.36. NVD で変えるファイル (L3) | 3.6KB |  |
| | 　2.34. NVD のデータ (L40) | 3.9KB | BundleKind: 'bundle' | 'nvd'。持ち主は SiteInfo.kind で、… |
| | 　3.21. NVD の I/F (L86) | 2.1KB | Bundle.kind と BundleKind を足す。inspect・roundtrip・exp… |
| | 　4.75. NVD のプログラム (L116) | 12.9KB | SITE_JSON_RE の候補が 2 つ以上なら今の誤り、1 つなら今の読み。0 件のときに、#t… |
| | 　5.58. NVD の処理フロー (L220) | 2.3KB | 1. Bundle.open が readSite で種類を決め(§4.75.1)、データセットを読… |
| [detailed-design.md](detailed-design.md) | (全体) | 8.6KB | feature: bundle-editor |
| | 本文の分割(目次) (L13) | 8.0KB | 本文は下表のファイルへ分けてある(規約: rvc-dev-model の docs/writing-… |
| [functional-design/01-02-architecture-cli.md](functional-design/01-02-architecture-cli.md) | (全体) | 28.5KB | リポジトリ最上位の bundle-editor/ を npm workspaces にし、ライブラリ… |
| | 1. アーキテクチャ設計 (L3) | 0.0KB |  |
| | 　1.1. 構成要素 (L5) | 3.4KB |  |
| | 　1.2. 全体アーキとの関係 (L33) | 0.7KB | ng-apps/・srv/ とは独立した Node のツールで、独自の package.json を… |
| | 　1.3. 技術の選定 (L40) | 1.4KB | 項目 | 採るもの | 理由 | |
| | 　1.4. アプリの構成とプロセス境界 (L53) | 4.8KB | アプリは次の役に分ける。画面は描くことだけを受け持ち、bundle を読むのは読み取りプロセス・マス… |
| | 　1.5. アプリの技術の選定 (L75) | 3.3KB | 項目 | 採るもの | 理由 | |
| | 　1.6. 配布物(Windows x64) (L94) | 7.7KB | 利用者の Windows の PC に Node・npm・git を入れずに、exe 1 本を起こす… |
| | 2. フロントエンド・UI 機能設計 (L148) | 0.1KB | CLI の操作は §2.1〜§2.5、デスクトップアプリの画面は §2.6〜§2.16 で述べる。 |
| | 　2.1. コマンドの一覧 (L152) | 3.0KB | コマンド | 操作 | 書くもの | |
| | 　2.2. inspect の表示 (L168) | 1.0KB | 人が読む表で次を出す。サイト名・serial・ファイルの大きさ・エントリ数、データセットごとの行(フ… |
| | 　2.3. roundtrip の表示 (L175) | 0.6KB | 種類ごと(nvr・八分木のノード・PLY・そのまま写したエントリ)に、扱った件数・一致の件数・不一致… |
| | 　2.4. 終了コード・表示の作法 (L182) | 1.1KB | 終了コード | 意味 | |
| | 　2.5. export の表示 (L195) | 0.7KB | 変えたパノラマの数と段ごとの変えたタイルの数、変えたノードの数・切り取った点の数・塗った点の数、PL… |
| [functional-design/02-app-ui.md](functional-design/02-app-ui.md) | (全体) | 49.9KB | 1 つのウィンドウを左・中央・右の 3 列に分け、次の 6 つの領域を置く。上のバーは左の列の一番上… |
| | 　2.6. 画面の構成 (L3) | 3.6KB |  |
| | 　2.7. 上のバー (L36) | 4.9KB | 操作 | 振る舞い | |
| | 　2.9. パノラマ表示 (L66) | 1.9KB | 立つ位置と向き: 地点の cam_head の位置と四元数をサイト座標へ移したもの(§3.3)に、カ… |
| | 　2.10. 点群表示 (L79) | 16.8KB | 全データセットの点群を、データセットごとに site_transform を当ててサイト座標の 1 … |
| | 　2.11. ロケーションマーカー (L202) | 5.4KB | 形: 地点の footprint の位置(サイト座標)に、床に沿った半径 0.25 m の円盤を描く… |
| | 　2.12. 表示の切り替えと地点の移動 (L244) | 3.5KB | パノラマ表示と点群表示が入れ替わるのは、ビューの上端の「パノラマ / 点群」だけとする。地点の移動の… |
| | 　2.13. 2D 地図 (L271) | 8.9KB | 表示中の階名と表示中の階: 表示中の階名はフロアセレクタで選んだ階名(§2.7.1)。「全階」のとき… |
| | 　2.14. 状態の欄 (L311) | 1.1KB | 行 | 出すもの | |
| | 　2.15. プロジェクトファイルの操作 (L326) | 2.5KB | プロジェクトは「無し(bundle を開いていない)」「新規(ファイルがまだ無い)」「開いている(フ… |
| | 　2.16. 表示文言と辞書 (L342) | 0.7KB | 表示は日本語だけで、文言はすべて辞書のキーで引く。辞書はアプリのレンダラの公開資材に i18n/ja… |
| [functional-design/03-core.md](functional-design/03-core.md) | (全体) | 37.1KB | サーバは持たない。この章は core(ライブラリ)の機能を述べる。core の公開 API は、bu… |
| | 3. サーバサイド機能設計 (L3) | 0.3KB |  |
| | 　3.1. zip の読み書き (L7) | 1.4KB | 読み: yauzl で中央ディレクトリを読み、エントリを中央ディレクトリ上の位置で識別する(同名のエ… |
| | 　3.2. サイトの構造 (L16) | 1.2KB | 最上位の bundle_<serial.json からサイト名・serial・データセットの一覧を読… |
| | 　3.3. 座標系 (L25) | 0.7KB | パノラマの姿勢と点群は、bundle に書かれたとおりデータセット座標で読む。 |
| | 　3.4. パノラマ(nvr) (L33) | 2.1KB | 容れ物: 先頭 NVR\x01、画像のバイト列、各エントリのサイズ(4 バイト big-endian… |
| | 　3.5. 点群の八分木(Potree 2.0) (L49) | 1.8KB | metadata.json から属性の並び・scale・offset・hierarchy を読み、e… |
| | 　3.6. 間引き点群(PLY) (L59) | 0.6KB | データセットに pointcloud-pcs.ply があるときだけ扱い、無ければ何もしない。 |
| | 　3.7. プロジェクトファイル (L65) | 4.3KB | 形式は JSON で、最上位に version: 3 を持つ。 |
| | 　3.8. 書き出し設定 (L112) | 5.2KB | マスク共通の隠れの設定を持つ。どの項目も省いてよく、省いた項目は既定値で埋めて使う。処理の値はボリュ… |
| | 　3.9. 方向と画素の対応 (L159) | 2.4KB | mkr2poi の processpano.py の式を正にする(緯度経度は process_ima… |
| | 　3.10. 3D ボリュームの判定 (L170) | 2.3KB | どの向きのボリュームも、局所座標 (u, v, w) の柱として判定する。柱は (u, v) の多角… |
| | 　3.11. パノラマのマスク (L182) | 3.1KB | パノラマごとに、段ごとの「対象の画素」をマスクごとに決める(処理の流れは図「パノラマのマスク」)。対… |
| | 　3.12. タイルのぼかし (L201) | 4.0KB | 変えるタイルだけを sharp で RGB の画素へ復号し、対象の画素だけを置き換えて、元と同じ形式… |
| | 　3.13. 点群への適用 (L223) | 4.3KB | 方式・強さ・色は、ボリュームごとの pointCloud(§3.7)を使う。 |
| | 　3.14. 書き出しのレポート (L249) | 2.8KB | 置き場: 出力 <名前.bundle の隣の <名前.report.json(出力名が .bundl… |
| [functional-design/04-05-sequence-mapping.md](functional-design/04-05-sequence-mapping.md) | (全体) | 22.8KB | !書き出しの流れ |
| | 4. 主要な処理の処理方式・シーケンス (L3) | 0.0KB |  |
| | 　4.1. 書き出しの流れ(roundtrip・export 共通) (L5) | 3.7KB |  |
| | 　4.2. 並列化・メモリ・進捗 (L55) | 1.6KB | worker プール: nvr 1 本の展開と梱包、八分木のノード 1 つの解凍・復号・再符号化・圧… |
| | 　4.3. 非破壊の守り方 (L68) | 0.8KB | 元 bundle は読み取り専用で開き、書き込みの口を持たない。 |
| | 　4.4. 異常系の扱い (L74) | 3.0KB | どの異常でも、出力先には何も残さず(§4.3)、原因と対象(エントリ名・ノード名など)を表示して終了… |
| | 　4.5. 単体試験の持ち方 (L98) | 1.1KB | サンプル bundle は大きく gitignore 済みのため、単体試験は試験の中で小さな合成デー… |
| | 　4.6. マスクを当てる書き出しの流れ (L107) | 1.0KB | !マスクを当てる書き出しの流れ |
| | 　4.7. 並列化・メモリ・進捗(マスクの適用) (L117) | 1.2KB | 仕事の単位は、パノラマ 1 枚(展開・マスク・ぼかし・梱包)、八分木のノード 1 つ(判定・加工・再… |
| | 　4.8. マスクの適用の警告 (L124) | 0.7KB | 処理は続け、終了コードは 0 のまま、標準エラーとレポートに出す。 |
| | 5. 対応関係 (L134) | 9.2KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml)・総合… |
| [functional-design/04-app-viewer.md](functional-design/04-app-viewer.md) | (全体) | 22.5KB | 1. メインがファイルダイアログを出し、選ばれたパスをレンダラへ返す。 |
| | 　4.9. bundle を開く流れ (L3) | 2.4KB |  |
| | 　4.10. パノラマの読み込みと先読み (L43) | 2.4KB | 読み取りプロセスは、地点の nvr のエントリを丸ごと解凍して読み、core で検査して(印・サイズ… |
| | 　4.11. 点群の準備と LOD (L53) | 7.0KB | 準備: データセットごとに octree.bin を一時作業領域へ解凍して取り出し、hierarch… |
| | 　4.12. マーカーの隠れの判定 (L74) | 0.8KB | 読み取りプロセスが、今の地点の深度と、距離で絞った候補の地点(§2.11)から、出すマーカーの一覧を… |
| | 　4.13. 性能とメモリの目安(閲覧) (L82) | 3.3KB | 目安 | 値 | 作り | |
| | 　4.14. 閲覧の異常系 (L100) | 1.5KB | 異常 | 扱い | |
| | 　4.15. 非破壊とオフラインの守り方 (L115) | 1.7KB | bundle は読み取りプロセスが core で読み取り専用に開き、書き込みの口を持たない(§4.3… |
| | 　4.16. 試験の流し方(閲覧) (L126) | 2.8KB | 単体試験(vitest): 画面を持たない判定を試験する。ノードの選び方・減衰の点の大きさ(§4.1… |
| [functional-design/05-app-edit-ui.md](functional-design/05-app-edit-ui.md) | (全体) | 48.3KB | 閲覧の画面(§2.6)の上で、マスクを置く・直す・選ぶ・消す操作を行う。編集の操作はビューの下端の道… |
| | 　2.17. 編集の道具とキー (L3) | 7.8KB |  |
| | 　2.18. 3D ボリュームを置く (L77) | 2.7KB | 置くのは点群表示だけで、置き方はスペースクリア機能(pointcloud-hide-volume の… |
| | 　2.19. 3D ボリュームを直す (L90) | 7.2KB | 選択中のボリュームのハンドルは、点群表示とパノラマ表示のどちらでも出して掴める。どちらの表示もサイト… |
| | 　2.20. 2D マスクを置く・直す (L137) | 3.4KB | 置くのはパノラマ表示だけで、今の地点のパノラマを対象にする(hidden の地点にも置ける。§3.1… |
| | 　2.21. 投影の重ね表示とぼかしのプレビュー (L162) | 10.6KB | パノラマ表示では、全ボリュームの投影を今のパノラマに重ねる。投影の範囲はマスクのヘルパー(§4.17… |
| | 　2.22. マスクの一覧 (L246) | 3.6KB | 右のマスクの枠の上半分に、全マスクを並べる。3D ボリュームをプロジェクトの並び順に並べ、その後に … |
| | 　2.23. 選択中のマスクの属性 (L274) | 4.5KB | 右のマスクの枠の下半分に、選択中のマスクの属性を出す。何も選んでいないときは「マスクを選ぶと属性が出… |
| | 　2.24. 取り消しとやり直し (L314) | 1.2KB | 履歴に入る操作: マスクの追加、削除、ドラッグ 1 回(離した時点。Esc で戻したドラッグは入れな… |
| | 　2.25. 未保存の変更と開き直し (L324) | 1.1KB | 確かめ方と開き直しは §2.15 の規則に従う。編集で足すのは次のとおり。 |
| | 　2.26. 書き出しの操作 (L333) | 3.3KB | 上のバーの「書き出し」で書き出しのダイアログを出す。bundle を開いていて書き出し中でなく、No… |
| | 　2.27. Node が使えないとき (L364) | 2.3KB | マスクのヘルパーと書き出しの CLI は Electron の外の Node で動く(§4.17)。… |
| [functional-design/06-app-edit-flow.md](functional-design/06-app-edit-flow.md) | (全体) | 35.4KB | 方向と画素の対応(§3.9)・ボリュームの判定(§3.10)・2D マスクの形(§3.11)・座標の… |
| | 　3.15. 幾何の口(Node に依存しない入口) (L3) | 2.3KB |  |
| | 　3.16. パノラマのマスクの分け方(編集から使う口) (L19) | 2.6KB | §3.11 のパノラマのマスクを、次の 3 段に分けて口を出す。書き出しは 3 段を続けて呼び、結果… |
| | 　4.17. 編集の構成 (L34) | 4.9KB | 編集で足す役と、閲覧の役(§1.4)との関係は次の図のとおり。 |
| | 　4.18. 編集の状態の持ち方 (L58) | 1.4KB | 正はプロジェクトの中身(.mask.json と同じ形の値。§3.7)で、レンダラのプロジェクトの状… |
| | 　4.19. 重ね表示の求め方と追従 (L67) | 2.2KB | sequenceDiagram |
| | 　4.20. 写るパノラマの数え上げ (L100) | 2.9KB | 数えるのは、マスクのヘルパーの後回しの worker が、nvr を持つ全パノラマ(hidden を… |
| | 　4.21. ぼかしのプレビュー (L128) | 1.6KB | sequenceDiagram |
| | 　4.22. アプリからの書き出し (L155) | 5.7KB | sequenceDiagram |
| | 　4.23. 性能とメモリの目安(編集) (L210) | 2.4KB | 目安 | 値 | 作り | |
| | 　4.24. 編集の異常系 (L229) | 2.0KB | 異常 | 扱い | |
| | 　4.25. 非破壊とオフライン(編集) (L243) | 1.1KB | 元 bundle を開くのは、読み取りプロセス・マスクのヘルパー・書き出しの CLI で、どれも c… |
| | 　4.26. 試験の流し方(編集) (L250) | 2.7KB | 単体試験(vitest): 画面を持たない判定を試す。編集の操作と履歴(操作ごとの前後・取り消しと未… |
| | 　4.27. Node の実行ファイル (L257) | 2.8KB | マスクのヘルパーと書き出しの CLI を起こす Node の実行ファイルは、メインが起動時に 1 度… |
| [functional-design/07-pano-equirect.md](functional-design/07-pano-equirect.md) | (全体) | 11.0KB | パノラマ表示の中で、見回す通常の表示(§2.9)と、今のパノラマの全周を 1 枚の平面に広げる正距円… |
| | 　2.28. パノラマの正距円筒の表示 (L3) | 7.6KB |  |
| | 　4.28. 正距円筒の表示の描き方 (L52) | 3.1KB | 正距円筒の表示は、平面を正射影のカメラで見る別のシーンとして描き、通常の表示の透視のシーンとは同じ描… |
| [functional-design/08-cloud-dataset-visibility.md](functional-design/08-cloud-dataset-visibility.md) | (全体) | 2.6KB | 点群表示で、データセットごとに点群を出す・消す。 |
| [functional-design/09-dataset-list.md](functional-design/09-dataset-list.md) | (全体) | 3.3KB | 左の列を上下 2 つの枠に分け、上にデータセットの一覧、下に選んだデータセットのパノラマの一覧を出す… |
| | 　2.8. データセットとパノラマの一覧 (L3) | 3.0KB |  |
| [functional-design/10-vertical-volume.md](functional-design/10-vertical-volume.md) | (全体) | 9.1KB | 壁などの鉛直の面の上に矩形を置き、面の手前と奥へ厚みを持たせた 3D ボリューム(向き「垂直」。項目… |
| | 　2.29. 垂直のボリューム (L3) | 8.8KB |  |
| [functional-design/11-cloud-crop.md](functional-design/11-cloud-crop.md) | (全体) | 2.8KB | 点群を箱(直方体)で切り取り、内側だけを見る表示の機能。見やすくするための表示だけで、書き出し(§2… |
| [functional-design/12-cloud-quality.md](functional-design/12-cloud-quality.md) | (全体) | 3.7KB | どの粒度まで点群を描くかを、IVION 12.1.6 の点群の品質と同じ preset と値で決める… |
| [functional-design/13-map-rotate.md](functional-design/13-map-rotate.md) | (全体) | 3.8KB | 2D 地図(§2.13)を画面の中で回して見る機能。見やすくするための表示だけで、プロジェクトファイ… |
| [functional-design/15-marker-occlusion.md](functional-design/15-marker-occlusion.md) | (全体) | 1.9KB | 点群表示のロケーションマーカー(§2.11)を点群で隠すかを選び、どちらでも床の点に埋もれないよう少… |
| [functional-design/16-view-background.md](functional-design/16-view-background.md) | (全体) | 2.5KB | 点群と地図を見やすくするため、点群表示と 2D 地図の背景の色を別々に選ぶ。パノラマ表示の背景は対象… |
| [functional-design/17-panel-layout.md](functional-design/17-panel-layout.md) | (全体) | 4.3KB | 作業に合わせて左右の列の幅と枠の高さを変えられるようにし、左の列の下に今の地点の全周を出す。 |
| [functional-design/18-free-volume.md](functional-design/18-free-volume.md) | (全体) | 4.0KB | 傾いた面の上に矩形を置き、面の手前と奥へ厚みを持たせた点群マスク(向き「自由」。項目は §3.7、局… |
| | 　2.30. 自由の点群マスク (L3) | 3.8KB |  |
| [functional-design/19-pano-depth-occlusion.md](functional-design/19-pano-depth-occlusion.md) | (全体) | 2.3KB | 通常の見せ方のパノラマ表示で、点群マスクの面と辺のうち写っている物の裏にある部分を、地点の深度で見分… |
| | 　2.31. パノラマ表示での点群マスクの遮蔽 (L3) | 2.0KB |  |
| [functional-design/20-cloud-overlap-winner.md](functional-design/20-cloud-overlap-winner.md) | (全体) | 9.8KB | 点群表示で、複数のデータセットが重なる領域に、勝者のデータセットの点を出し、勝者の点の近い高さにある… |
| | 　2.32. 点群の重なりの整理 (L3) | 9.6KB |  |
| [functional-design/21-mask-thumbnails.md](functional-design/21-mask-thumbnails.md) | (全体) | 3.0KB | マスクの一覧(§2.22)の各行の左に、そのマスクの領域が分かる小さな画像を出す(REQ-47)。表… |
| | 　2.33. マスクのサムネイル (L3) | 2.8KB |  |
| [functional-design/22-nvd.md](functional-design/22-nvd.md) | (全体) | 15.7KB | IVION Processing が生成する NVD(1 データセット分の zip)を、bundle… |
| | 　2.34. NVD (L3) | 15.5KB |  |
| [functional-design.md](functional-design.md) | (全体) | 4.7KB | feature: bundle-editor |
| | 本文の分割(目次) (L11) | 4.3KB | 本文は下表のファイルへ分けてある(規約: rvc-dev-model の docs/writing-… |
| [requirements/s01-s03-core.md](requirements/s01-s03-core.md) | (全体) | 17.2KB | NavVis の計測データ(bundle)をそのまま NavVis IVION(クラウド)へ上げると… |
| | 1. 目的・背景 (L3) | 0.0KB |  |
| | 　1.1. 目的 (L5) | 0.6KB |  |
| | 　1.2. 利用の流れ (L12) | 0.6KB | 担当者は現地で計測した bundle を事務所に持ち帰り、事務所の PC(主に Windows)でこ… |
| | 2. スコープ (L19) | 0.0KB |  |
| | 　2.1. 対象に含むもの (L21) | 1.5KB | bundle・パノラマ(nvr)・点群(Potree 2.0 の八分木と pointcloud-pc… |
| | 　2.2. 後続タスクで追記するもの (L32) | 0.1KB | macOS・Linux 向けの配布物と、それらでの確認は、後続のタスクで扱う。 |
| | 　2.3. 対象に含まないもの (L36) | 0.5KB | wifi/・logs/・maps/ の加工(maps/ は 2D 地図の表示のために読むだけ)。 |
| | 3. 機能要件 (L46) | 13.5KB | REQ-1 bundle のストリームでの読み書き |
| [requirements/s03-app.md](requirements/s03-app.md) | (全体) | 44.3KB | REQ-15 デスクトップアプリの器 |
| [requirements/s04-s06.md](requirements/s04-s06.md) | (全体) | 28.7KB | 性能: 640 MB 級の bundle の roundtrip と、マスクを当てた export … |
| | 4. 非機能要件 (L3) | 2.8KB |  |
| | 5. 受入基準 (L19) | 22.0KB | この機能が「完成」と言える条件(総合試験の合格条件)。 |
| | 6. 制約・前提 (L98) | 0.0KB |  |
| | 　6.1. 実装上の制約 (L100) | 2.9KB | 置き場所は本リポジトリの最上位 bundle-editor/ とし、独自の package.json… |
| | 　6.2. 既知の制約 (L116) | 0.6KB | metadata.json の hash は NavVis 独自の値で、算出法は分かっていない。元の… |
| [requirements.md](requirements.md) | (全体) | 1.5KB | feature: bundle-editor |
| | 本文の分割(目次) (L13) | 1.1KB | 本文は下表のファイルへ分けてある(規約: writing-conventions.md §4)。節番… |
| [test-functional/cloud-list-volume.md](test-functional/cloud-list-volume.md) | (全体) | 9.8KB | 要素の指し方(data-testid): データセットの位置 k は上の枠の並び(bundle_<s… |
| | 2.24. 点群表示・一覧・ボリュームのケースの記号(FT-127 以降) (L3) | 9.5KB |  |
| [test-functional.md](test-functional.md) | (全体) | 47.9KB | feature: bundle-editor |
| | 1. テストケース (L11) | 3.3KB | ケースの正は test-functional.yml と、その meta.parts のパーツ te… |
| | 2. 前提環境 (L19) | 0.0KB |  |
| | 　2.1. 実行環境 (L21) | 1.2KB | devcontainer(Linux)の Node 22 で、bundle-editor/ を詳細設… |
| | 　2.2. 試験データと作業フォルダ (L29) | 0.8KB | 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない): |
| | 　2.3. エントリ照合 (L38) | 0.6KB | 照合 A(中身)・照合 B(圧縮後のバイト列)は総合試験仕様 test-system.md §2.3… |
| | 　2.4. 壊れた入力の作り方 (L43) | 1.1KB | エントリの差し替え(E1): Python の zipfile で、元の zip の全エントリを元の… |
| | 　2.5. 異常系の共通判定(判定 J) (L49) | 0.9KB | 異常系のケースは、各実行の前にコピーと加工品の SHA-256 と作業フォルダのファイル一覧を記録し… |
| | 　2.6. 後片付け (L58) | 0.3KB | 消してよいのは各ケースが作った temp/bundle-editor-ft/<ケース ID/ だけ。… |
| | 　2.7. マスクの書き方と書き出し(FT-33 以降) (L63) | 3.2KB | プロジェクトファイル(手順 P): コピーに bundle-editor init を実行し、できた… |
| | 　2.8. nvr の加工(E2・E3) (L76) | 1.0KB | エントリの番号(機能設計書 §3.4): 正距円筒は段 l(0 が最も小さい段)のタイル k(行 ×… |
| | 　2.9. 判定 R(書き出しの結果とレポートの一致) (L82) | 2.2KB | 手順 X の後に「判定 R を満たす」は次のすべてが成り立つことをいう(機能設計書 §2.4・§3.… |
| | 　2.10. 画素と点の読み方 (L94) | 2.7KB | 段の画像: 正距円筒は段のタイル 32 枚を 8 列 × 4 行に並べた W × H の画像、キュー… |
| | 　2.11. アプリの起動(手順 L。FT-52 以降) (L105) | 4.0KB | ビルド: bundle-editor/packages/app の build スクリプト(prod… |
| | 　2.12. ダイアログ・試験用の口・画面の読み方 (L125) | 2.5KB | 手順 D(ダイアログの差し替え): メインの evaluate で、dialog の showOpe… |
| | 　2.13. 要約の控え(手順 S) (L136) | 1.8KB | アプリの表示の期待値は、試験対象のコードを使わず Python の zipfile・json でコピ… |
| | 　2.14. マーカーの走査(手順 M・手順 Mm) (L148) | 1.4KB | 手順 M(ビューのマーカー): パノラマ表示では、ビューを下向きに約 30° 向ける(上へ、ビューの… |
| | 　2.15. 判定 N(閲覧の非破壊とオフライン) (L154) | 0.6KB | アプリを起こす前に、コピーの SHA-256 と、コピーのあるフォルダのファイル一覧を控える。「判定… |
| | 　2.16. アプリのケースの準備と後片付け (L162) | 0.9KB | 準備(手順 C): 作業フォルダ temp/bundle-editor-ft/<ケース ID/ と、… |
| | 　2.17. 編集のケースの記号と準備(FT-80 以降) (L168) | 2.2KB | p: 最初の地点(§2.13)。D_p・n_p はそのデータセットのフォルダ名と番号、(p.x, p… |
| | 　2.18. 編集の操作(手順 V・手順 G・手順 K) (L180) | 3.4KB | ドラッグ: 押して 10 px おきに動かし(各 16 ms 以上空ける)、離す。クリックは動かさず… |
| | 　2.19. 確認の差し替え(手順 D2)と口 H の追加 (L192) | 1.0KB | 手順 D2: メインの evaluate で dialog.showMessageBox を、渡され… |
| | 　2.20. 書き出しの待ちと判定 E (L199) | 1.4KB | 書き出しを待つ: 状態の欄の書き出しの行が「書き出しました」「書き出しを中止しました」「書き出しに失… |
| | 　2.21. Node の状態の作り方 (L207) | 0.7KB | 前提: devcontainer の PATH の node が 22.18 以上(node --v… |
| | 　2.22. Windows の実機で流すケース (L215) | 0.6KB | note に「Windows の実機でだけ流す」と書いたケース(FT-112〜FT-114)は、Wi… |
| | 　2.23. 配布物(手順 B・手順 U・手順 W。FT-117 以降) (L221) | 2.9KB | 手順 B(組み立て): bundle-editor/ で npm run package:win -… |
| | 　2.24. 点群表示・一覧・ボリュームのケースの記号(FT-127 以降) (L231) | 0.3KB | 本文は test-functional/cloud-list-volume.md に置く(data-… |
| | 3. 方針 (L235) | 4.2KB | 層の分担: 機能試験は CLI の外から見える振る舞い(各コマンドの表示・--json・出力先の扱い… |
| | 4. 最新の実施状況 (L248) | 0.7KB | 結果の正は test-functional-results.yml(ケースごとの結果と meta.l… |
| [test-system/known-objects.md](test-system/known-objects.md) | (全体) | 10.6KB | 既知の物の選び方(ST-17・ST-18): 物は、点群の上からの投影図とパノラマの画像のどちらでも… |
| [test-system/overlay-match.md](test-system/overlay-match.md) | (全体) | 6.0KB | test-system.md §2.14 の本文。 |
| [test-system/topview-background.md](test-system/topview-background.md) | (全体) | 5.1KB | 照合 M(上面図と点群の照合。test-system.md §2.23) |
| [test-system.md](test-system.md) | (全体) | 49.3KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.4KB | ケースの正は test-system.yml(このファイルには書かない)。 |
| | 2. 前提環境 (L19) | 0.0KB |  |
| | 　2.1. 実行環境 (L21) | 0.8KB | devcontainer(Linux)の Node で、bundle-editor/ を機能設計の手… |
| | 　2.2. 試験データ (L27) | 1.6KB | 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない): |
| | 　2.3. エントリ照合(各ケースから参照する共通手順) (L38) | 0.5KB | ツールを使わない手段(Python の zipfile など)で、比べる 2 つの bundle の… |
| | 　2.4. 後片付けの共通事項 (L45) | 0.3KB | 消してよいのは各ケースが作った temp/bundle-editor-st/<ケース ID/ だけ。… |
| | 　2.5. マスクのプロジェクトファイルの作り方 (L50) | 8.9KB | 各ケースはコピーした bundle に init を当ててプロジェクトファイルを作り、3D ボリュー… |
| | 　2.6. nvr のタイルの照合(照合 T) (L76) | 0.5KB | 比べる 2 つの bundle から同じパノラマの nvr を取り出し、機能設計 §3.4 の配置(… |
| | 　2.7. 画素の判定(期待範囲・判定 D・判定 G) (L82) | 6.8KB | 期待範囲: パノラマごと・段ごとに、「ぼかす」のボリュームについては画素の中心の視線(機能設計 §3… |
| | 　2.8. 点群の照合(照合 P) (L98) | 1.0KB | 機能設計 §3.5 の配置で hierarchy.bin を辿ってノード名を付け、ノードを Brot… |
| | 　2.9. アプリの起こし方と操作の手段(devcontainer) (L106) | 1.7KB | bundle-editor/ で npm ci・npm run build・npm run buil… |
| | 　2.10. Windows の実機(利用者が行う) (L116) | 1.0KB | GPU のある Windows の PC に、Node 22.18 以上と本リポジトリのクローンを置… |
| | 　2.11. 閲覧の地点の選び方 (L123) | 1.1KB | 同じ作業フォルダで実行した inspect --json の地点のサイト座標(footprint)と… |
| | 　2.12. 向きの照合(ST-37) (L131) | 3.1KB | 狙い: 機能設計 §3.9 の要実測の 3 点(cam_head の四元数の基準・キューブの面の向き… |
| | 　2.13. 編集のアプリの起こし方と操作の手段(devcontainer) (L141) | 1.4KB | §2.9 のとおり起こす。devcontainer の Node(22.18 以上)が PATH に… |
| | 　2.14. 重ね表示と書き出しの範囲の照合(照合 V) (L150) | 0.1KB | 本文は test-system/overlay-match.md にある。 |
| | 　2.15. 写るパノラマの照合(照合 N) (L154) | 0.9KB | 単ボリュームの書き出し: 各コピーについて、init の結果に §2.5 の標準形の VA だけ・V… |
| | 　2.16. Windows の実機での編集(利用者が行う) (L160) | 0.6KB | §2.10 の Windows の実機で行う。PowerShell の node -v が 22.1… |
| | 　2.17. 重ね表示の時間の計り方(計測 O) (L167) | 1.4KB | 狙い: 精密な重ね表示(機能設計 §4.19・§4.23)の時間を、行の読み手が応答を受け取るまでで… |
| | 　2.18. 背景の球の位置の照合(照合 W) (L176) | 1.2KB | 狙い: パノラマ表示の背景の球が地点の位置を中心に置かれること(詳細設計 04-05 §4.23)を… |
| | 　2.19. 点群表示の視点と点の読み方 (L184) | 1.1KB | カメラの位置と水平の向きは、2D 地図の扇(機能設計 §2.13)の中心と向きで読む。地図の画素から… |
| | 　2.20. devcontainer の GPU での起こし方と計り方 (L191) | 1.1KB | devcontainer の GPU(NVIDIA RTX 4090)で描くときは、Electron… |
| | 　2.21. 画面の呼び名と読み方 (L199) | 2.5KB | 上のバー: 左の列の一番上の行(開く・保存・取り消し・やり直し・書き出し・プロジェクト名)。中央と右… |
| | 　2.22. 重なりの整理の独立の計算(照合 L) (L211) | 1.9KB | 狙い: 勝者を画面と別に求め、画面の点の色と比べる。§2.1 の手段で書き、製品の表を読まない。 |
| | 　2.23. 上面図と点群の照合(照合 M) (L220) | 0.1KB | 本文は test-system/topview-background.md にある。 |
| | 　2.24. 背景の割合(計測 B) (L224) | 0.1KB | 本文は test-system/topview-background.md にある。 |
| | 　2.25. 上面図の実物の色の照合(照合 C)と覚えた設定の分け方(手順 U) (L228) | 0.1KB | 本文は test-system/topview-background.md にある。 |
| | 3. 方針 (L232) | 6.4KB | マスクの適用は、受入基準ごとに判定を分ける: 当たる範囲(ST-12・ST-13)、点群(ST-14… |
| | 4. 最新の実施状況 (L252) | 0.7KB | 結果の正は test-system-results.yml(ケースごとの結果と meta.last_… |
| [test-unit.md](test-unit.md) | (全体) | 15.9KB | feature: bundle-editor |
| | 1. テストケース (L11) | 2.2KB | ケースの正は test-unit.yml と meta.parts のパーツ(test-unit/)… |
| | 2. 前提環境 (L21) | 1.2KB | devcontainer(Linux)の Node 22。bundle-editor/ で npm … |
| | 3. 方針 (L30) | 11.4KB | 網羅基準: 分岐網羅(C1)。分母に数える分岐とそれを受け持つケースは meta.coverage_… |
| | 4. 最新の実施状況 (L59) | 0.8KB | 結果の正は test-unit-results.yml(ケースごとの結果と meta.last_ru… |

## 2. 試験ケース

| ファイル | 種別 | ケース数 | ID 範囲 |
|---|---|---|---|
| [test-functional/app-cloud.yml](test-functional/app-cloud.yml) | 定義 | 17 | FT-127 〜 FT-167 |
| [test-functional/app-edit-export.yml](test-functional/app-edit-export.yml) | 定義 | 11 | FT-93 〜 FT-103 |
| [test-functional/app-edit-guard.yml](test-functional/app-edit-guard.yml) | 定義 | 13 | FT-104 〜 FT-116 |
| [test-functional/app-edit-volume.yml](test-functional/app-edit-volume.yml) | 定義 | 13 | FT-145 〜 FT-192 |
| [test-functional/app-edit.yml](test-functional/app-edit.yml) | 定義 | 13 | FT-80 〜 FT-92 |
| [test-functional/app-floor-names.yml](test-functional/app-floor-names.yml) | 定義 | 12 | FT-132 〜 FT-178 |
| [test-functional/app-layout-display.yml](test-functional/app-layout-display.yml) | 定義 | 16 | FT-194 〜 FT-209 |
| [test-functional/app-mask-panel.yml](test-functional/app-mask-panel.yml) | 定義 | 12 | FT-210 〜 FT-221 |
| [test-functional/app-pano-list.yml](test-functional/app-pano-list.yml) | 定義 | 8 | FT-139 〜 FT-162 |
| [test-functional/app-status-marks.yml](test-functional/app-status-marks.yml) | 定義 | 5 | FT-236 〜 FT-241 |
| [test-functional/app-viewer-guard.yml](test-functional/app-viewer-guard.yml) | 定義 | 14 | FT-66 〜 FT-79 |
| [test-functional/app-viewer.yml](test-functional/app-viewer.yml) | 定義 | 16 | FT-52 〜 FT-193 |
| [test-functional/mask-apply.yml](test-functional/mask-apply.yml) | 定義 | 19 | FT-33 〜 FT-51 |
| [test-functional/mask-per-volume.yml](test-functional/mask-per-volume.yml) | 定義 | 6 | FT-156 〜 FT-191 |
| [test-functional/nvd.yml](test-functional/nvd.yml) | 定義 | 20 | FT-223 〜 FT-250 |
| [test-functional/package.yml](test-functional/package.yml) | 定義 | 14 | FT-117 〜 FT-243 |
| [test-functional-results.yml](test-functional-results.yml) | 結果 | 233 | 実行結果(最新: meta.last_run) |
| [test-functional.yml](test-functional.yml) | 定義 | 32 | FT-1 〜 FT-32 |
| [test-system/app-edit-nfr.yml](test-system/app-edit-nfr.yml) | 定義 | 15 | ST-P10 〜 ST-O14 |
| [test-system/app-edit-settings.yml](test-system/app-edit-settings.yml) | 定義 | 11 | ST-65 〜 ST-100 |
| [test-system/app-edit.yml](test-system/app-edit.yml) | 定義 | 13 | ST-38 〜 ST-50 |
| [test-system/app-floor-names.yml](test-system/app-floor-names.yml) | 定義 | 3 | ST-55 〜 ST-91 |
| [test-system/app-review-additions.yml](test-system/app-review-additions.yml) | 定義 | 16 | ST-101 〜 ST-O18 |
| [test-system/app-vertical-equirect.yml](test-system/app-vertical-equirect.yml) | 定義 | 8 | ST-75 〜 ST-O17 |
| [test-system/app-viewer-cloud.yml](test-system/app-viewer-cloud.yml) | 定義 | 13 | ST-28 〜 ST-P20 |
| [test-system/app-viewer.yml](test-system/app-viewer.yml) | 定義 | 22 | ST-23 〜 ST-O9 |
| [test-system/mask-apply.yml](test-system/mask-apply.yml) | 定義 | 18 | ST-12 〜 ST-O7 |
| [test-system/nvd.yml](test-system/nvd.yml) | 定義 | 17 | ST-114 〜 ST-P29 |
| [test-system/overlap-large.yml](test-system/overlap-large.yml) | 定義 | 7 | ST-124 〜 ST-P28 |
| [test-system/package.yml](test-system/package.yml) | 定義 | 9 | ST-51 〜 ST-O16 |
| [test-system-results.yml](test-system-results.yml) | 結果 | 166 | 実行結果(最新: meta.last_run) |
| [test-system.yml](test-system.yml) | 定義 | 18 | ST-1 〜 ST-O4 |
| [test-unit/app-blur-settings.yml](test-unit/app-blur-settings.yml) | 定義 | 23 | UT-902 〜 UT-W329 |
| [test-unit/app-cloud-camera.yml](test-unit/app-cloud-camera.yml) | 定義 | 29 | UT-780 〜 UT-1603 |
| [test-unit/app-cloud-color-mode.yml](test-unit/app-cloud-color-mode.yml) | 定義 | 8 | UT-1030 〜 UT-1037 |
| [test-unit/app-cloud-crop.yml](test-unit/app-cloud-crop.yml) | 定義 | 25 | UT-812 〜 UT-W281 |
| [test-unit/app-cloud-dataset-visibility.yml](test-unit/app-cloud-dataset-visibility.yml) | 定義 | 14 | UT-995 〜 UT-1501 |
| [test-unit/app-cloud-lod.yml](test-unit/app-cloud-lod.yml) | 定義 | 11 | UT-960 〜 UT-970 |
| [test-unit/app-cloud-overlap-winner.yml](test-unit/app-cloud-overlap-winner.yml) | 定義 | 51 | UT-1860 〜 UT-2063 |
| [test-unit/app-cloud-process-preview.yml](test-unit/app-cloud-process-preview.yml) | 定義 | 18 | UT-1060 〜 UT-1077 |
| [test-unit/app-cloud-quality.yml](test-unit/app-cloud-quality.yml) | 定義 | 15 | UT-1520 〜 UT-1533 |
| [test-unit/app-cloud-view.yml](test-unit/app-cloud-view.yml) | 定義 | 24 | UT-800 〜 UT-2066 |
| [test-unit/app-core.yml](test-unit/app-core.yml) | 定義 | 6 | UT-400 〜 UT-W100 |
| [test-unit/app-dataset-list.yml](test-unit/app-dataset-list.yml) | 定義 | 10 | UT-1010 〜 UT-1018 |
| [test-unit/app-dataset-style.yml](test-unit/app-dataset-style.yml) | 定義 | 24 | UT-830 〜 UT-W293 |
| [test-unit/app-edit-branches.yml](test-unit/app-edit-branches.yml) | 定義 | 29 | UT-W170 〜 UT-W191 |
| [test-unit/app-edit-core.yml](test-unit/app-edit-core.yml) | 定義 | 14 | UT-550 〜 UT-W203 |
| [test-unit/app-edit-draft.yml](test-unit/app-edit-draft.yml) | 定義 | 17 | UT-706 〜 UT-1262 |
| [test-unit/app-edit-helper.yml](test-unit/app-edit-helper.yml) | 定義 | 9 | UT-660 〜 UT-W185 |
| [test-unit/app-edit-ports.yml](test-unit/app-edit-ports.yml) | 定義 | 5 | UT-627 〜 UT-W192 |
| [test-unit/app-edit-process.yml](test-unit/app-edit-process.yml) | 定義 | 23 | UT-570 〜 UT-W158 |
| [test-unit/app-edit.yml](test-unit/app-edit.yml) | 定義 | 39 | UT-600 〜 UT-1966 |
| [test-unit/app-floor-names.yml](test-unit/app-floor-names.yml) | 定義 | 36 | UT-1300 〜 UT-W342 |
| [test-unit/app-floors.yml](test-unit/app-floors.yml) | 定義 | 20 | UT-750 〜 UT-1960 |
| [test-unit/app-free-volume.yml](test-unit/app-free-volume.yml) | 定義 | 30 | UT-1800 〜 UT-1829 |
| [test-unit/app-main.yml](test-unit/app-main.yml) | 定義 | 39 | UT-1620 〜 UT-W355 |
| [test-unit/app-map-rotate.yml](test-unit/app-map-rotate.yml) | 定義 | 11 | UT-1700 〜 UT-1710 |
| [test-unit/app-marker-occlusion.yml](test-unit/app-marker-occlusion.yml) | 定義 | 7 | UT-1640 〜 UT-1646 |
| [test-unit/app-mask-thumbnails.yml](test-unit/app-mask-thumbnails.yml) | 定義 | 31 | UT-1900 〜 UT-1939 |
| [test-unit/app-package.yml](test-unit/app-package.yml) | 定義 | 36 | UT-680 〜 UT-W219 |
| [test-unit/app-panel-layout.yml](test-unit/app-panel-layout.yml) | 定義 | 18 | UT-1780 〜 UT-1796 |
| [test-unit/app-pano-depth-occlusion.yml](test-unit/app-pano-depth-occlusion.yml) | 定義 | 9 | UT-1840 〜 UT-1848 |
| [test-unit/app-pano-equirect.yml](test-unit/app-pano-equirect.yml) | 定義 | 43 | UT-850 〜 UT-W311 |
| [test-unit/app-pointer-release.yml](test-unit/app-pointer-release.yml) | 定義 | 6 | UT-1950 〜 UT-1955 |
| [test-unit/app-reader.yml](test-unit/app-reader.yml) | 定義 | 38 | UT-450 〜 UT-W128 |
| [test-unit/app-renderer.yml](test-unit/app-renderer.yml) | 定義 | 33 | UT-490 〜 UT-513 |
| [test-unit/app-shared.yml](test-unit/app-shared.yml) | 定義 | 19 | UT-420 〜 UT-W106 |
| [test-unit/app-sitemap.yml](test-unit/app-sitemap.yml) | 定義 | 26 | UT-730 〜 UT-2064 |
| [test-unit/app-toolbar-layout.yml](test-unit/app-toolbar-layout.yml) | 定義 | 3 | UT-1220 〜 UT-1222 |
| [test-unit/app-vertical-volume.yml](test-unit/app-vertical-volume.yml) | 定義 | 33 | UT-1180 〜 UT-1264 |
| [test-unit/app-view-background.yml](test-unit/app-view-background.yml) | 定義 | 12 | UT-1760 〜 UT-1771 |
| [test-unit/app-volume-occlusion.yml](test-unit/app-volume-occlusion.yml) | 定義 | 22 | UT-940 〜 UT-1049 |
| [test-unit/bundle.yml](test-unit/bundle.yml) | 定義 | 16 | UT-30 〜 UT-W12 |
| [test-unit/cli-edit.yml](test-unit/cli-edit.yml) | 定義 | 16 | UT-640 〜 UT-W181 |
| [test-unit/cli.yml](test-unit/cli.yml) | 定義 | 20 | UT-180 〜 UT-901 |
| [test-unit/compare-pool.yml](test-unit/compare-pool.yml) | 定義 | 12 | UT-150 〜 UT-160 |
| [test-unit/core-vertical-volume.yml](test-unit/core-vertical-volume.yml) | 定義 | 17 | UT-1160 〜 UT-1176 |
| [test-unit/mask-cloud.yml](test-unit/mask-cloud.yml) | 定義 | 11 | UT-280 〜 UT-W86 |
| [test-unit/mask-export.yml](test-unit/mask-export.yml) | 定義 | 15 | UT-300 〜 UT-W93 |
| [test-unit/mask-fill-voxel.yml](test-unit/mask-fill-voxel.yml) | 定義 | 23 | UT-885 〜 UT-W331 |
| [test-unit/mask-geometry.yml](test-unit/mask-geometry.yml) | 定義 | 16 | UT-210 〜 UT-W67 |
| [test-unit/mask-pano.yml](test-unit/mask-pano.yml) | 定義 | 31 | UT-250 〜 UT-1946 |
| [test-unit/mask-plan.yml](test-unit/mask-plan.yml) | 定義 | 14 | UT-230 〜 UT-W71 |
| [test-unit/mask2d-process.yml](test-unit/mask2d-process.yml) | 定義 | 15 | UT-1650 〜 UT-1664 |
| [test-unit/nvd-top-view.yml](test-unit/nvd-top-view.yml) | 定義 | 38 | UT-2011 〜 UT-2078 |
| [test-unit/nvd.yml](test-unit/nvd.yml) | 定義 | 40 | UT-1968 〜 UT-W353 |
| [test-unit/nvr.yml](test-unit/nvr.yml) | 定義 | 14 | UT-50 〜 UT-747 |
| [test-unit/per-volume-settings.yml](test-unit/per-volume-settings.yml) | 定義 | 12 | UT-1100 〜 UT-1112 |
| [test-unit/pipeline.yml](test-unit/pipeline.yml) | 定義 | 22 | UT-130 〜 UT-W44 |
| [test-unit/ply.yml](test-unit/ply.yml) | 定義 | 6 | UT-100 〜 UT-W30 |
| [test-unit/potree.yml](test-unit/potree.yml) | 定義 | 23 | UT-70 〜 UT-W27 |
| [test-unit/project.yml](test-unit/project.yml) | 定義 | 16 | UT-110 〜 UT-W320 |
| [test-unit/zip.yml](test-unit/zip.yml) | 定義 | 19 | UT-1 〜 UT-W5 |
| [test-unit-results.yml](test-unit-results.yml) | 結果 | 1048 | 実行結果(最新: meta.last_run) |
| [test-unit.yml](test-unit.yml) | 定義(索引) | 0 | (meta.parts を参照) |
