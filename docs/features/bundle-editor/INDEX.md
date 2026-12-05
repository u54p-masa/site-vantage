# 索引 — bundle-editor

生成物(`scripts/build_doc_index.py`)。手で編集しない。読むべき § をここで決め、ファイルは該当 § だけ読む。

## 1. 文書と節

| ファイル | § | サイズ | 要約 |
|---|---|---|---|
| [README.md](README.md) | (全体) | 2.4KB | feature: bundle-editor |
| | 1. ドキュメント (L14) | 0.7KB | V字 | ドキュメント | |
| | 2. 関連タスク (L28) | 0.8KB | 1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。 |
| [detailed-design/01-02-files-data.md](detailed-design/01-02-files-data.md) | (全体) | 32.7KB | リポジトリの直下を npm workspaces のルートにする(rvc では最上位の bundle… |
| | 1. ファイル構成設計 (L3) | 0.0KB |  |
| | 　1.1. ワークスペースの構成 (L5) | 3.3KB |  |
| | 　1.2. 依存パッケージと版 (L48) | 1.8KB | 版は公開から 2 週間以上たった確定版を完全一致で固定する(^ を付けない)。 |
| | 　1.3. TypeScript とテストの設定 (L70) | 3.1KB | ESM("type": "module")・module: nodenext。相対 import は… |
| | 　1.4. 既存コードとの結合点 (L80) | 0.4KB | コードの結合は無い。mmview2 の PotreeHierarchyReader・morton-d… |
| | 2. データ詳細設計(DB / ファイル) (L85) | 0.0KB |  |
| | 　2.1. zip のエントリの識別と写すメタデータ (L87) | 2.1KB | エントリの識別は中央ディレクトリ上の番号(0 始まり)。名前は判定と表示に使い、書くときは元の名前の… |
| | 　2.2. bundle の構造の読み方 (L96) | 3.8KB | 対象 | エントリ名 | 読む値 | |
| | 　2.3. nvr のバイト配置とエントリの割り当て (L118) | 1.8KB | 配置: NVR\x01(4 バイト)・本体(エントリのバイト列の連結)・サイズ表(エントリ数 × 4… |
| | 　2.4. Potree 2.0 のバイト配置 (L133) | 3.7KB | metadata.json は JSON.parse で読み、encoding・attributes… |
| | 　2.5. PLY (L148) | 1.5KB | ヘッダは ply から end_header の行末(\n)までの ASCII。形式の行が form… |
| | 　2.6. プロジェクトファイルのスキーマ (L157) | 8.1KB | UTF-8・BOM なし・2 字下げ・改行 LF・末尾に改行 1 つで書く。読むときは先頭の BOM… |
| | 　2.7. 一時ファイルと一時作業領域のライフサイクル (L203) | 2.3KB | もの | 置き場 | 作る時 | 消す時 | |
| [detailed-design/02-03-core-data-api.md](detailed-design/02-03-core-data-api.md) | (全体) | 7.6KB | 階・サイト地図の諸元・地図の素材の読み手の本体は core の site/(site-model.t… |
| | 　2.9. 地図の素材と site_model.json の読み方 (L3) | 5.6KB |  |
| | 　3.8. core の公開 API に足すもの (L27) | 1.6KB | 名前 | 変更 | 責務 | |
| [detailed-design/03-interface.md](detailed-design/03-interface.md) | (全体) | 28.7KB | index.ts が値として export するのはこの表の 21 個だけで、表と index.ts… |
| | 3. I/F 詳細設計(API / I/F ファイル) (L3) | 0.0KB |  |
| | 　3.1. core の公開 API (L5) | 4.2KB |  |
| | 　3.2. エラー (L34) | 3.8KB | core が投げる例外は BundleEditorError だけで、code(下表)・params… |
| | 　3.3. 警告 (L70) | 1.8KB | onWarning に { code, params } で渡し、処理は続ける。code は DUP… |
| | 　3.4. 進捗イベント (L86) | 1.1KB | onProgress に { phase, done, total, entry } を渡す。pha… |
| | 　3.5. CLI のコマンドと終了コード (L90) | 7.2KB | コマンドと任意指定は機能設計 §2.1 のとおり。終了コードは次のとおり。 |
| | 　3.6. --json の形 (L152) | 7.4KB | 数値はバイト・件数・ミリ秒。位置は [x, y, z]、向きは w, x, y, z。 |
| | 　3.7. 表示文言の辞書 (L210) | 2.9KB | packages/cli/src/i18n/ja.json は入れ子の JSON で、コードは t(… |
| [detailed-design/04-05-mask-apply.md](detailed-design/04-05-mask-apply.md) | (全体) | 43.1KB | 主スレッドで 1 度だけ作る。入力はプロジェクトの値と Bundle(と各点群の metadata.… |
| | 　4.12. マスクの計画(mask/plan.ts) (L3) | 3.7KB |  |
| | 　4.13. 方向と画素(mask/projection.ts) (L18) | 2.9KB | 式は機能設計 §3.9 のとおり。局所座標の方向 d をサイト座標へは siteQuaternion… |
| | 　4.14. 柱と 2D マスクの判定(mask/geometry.ts) (L30) | 2.5KB | 点の内外: 高さ → 外接矩形 → 多角形。多角形は先に辺の上(外積が 0 で線分の範囲)なら中とし… |
| | 　4.15. パノラマのマスク(mask/pano-mask.ts) (L41) | 10.9KB | 隠れ(ボリュームごと): 最上段の円錐の中の画素の t_in を、その画素の深度の画素ごとに最小で集… |
| | 　4.16. タイルのぼかし(mask/tile-blur.ts) (L65) | 4.8KB | sharp は worker の中で最初のパノラマの仕事のときに読み込み、sharp.concurr… |
| | 　4.17. 点群のマスク(mask/cloud-mask.ts) (L81) | 7.2KB | 点のサイト座標は、整数座標 × scale + offset を site_transform の行… |
| | 　4.18. 書き出しのレポート(mask/report.ts) (L107) | 1.0KB | 書き先: 出力名が .bundle(大文字小文字を問わない)で終われば、その部分を .report.… |
| | 　4.19. worker の仕事とメモリ(マスクの適用) (L114) | 5.5KB | nvrMask: nvr のバイト列(所有権を移す)・型・姿勢・ボリューム・2D マスク・設定。返す… |
| | 　5.8. マスクを当てる書き出しの流れ (L135) | 1.3KB | 1. §5.1 のとおり開く。出力先の検査に続けてレポートの書き先を検査する(§4.18)。プロジェ… |
| | 　5.9. パノラマ 1 枚(nvrMask) (L146) | 1.0KB | 1. nvr を解析し(§2.3)、深度タイルを全部復号して大きさを検査する(§4.13)。 |
| | 　5.10. 色の集計(段 3) (L154) | 1.5KB | 1. 集計の対象のボリューム(§4.12)が無ければ何もしない(プールを作らず、aggregate … |
| [detailed-design/04-05-program-flow.md](detailed-design/04-05-program-flow.md) | (全体) | 31.7KB | yauzl を lazyEntries・autoClose: false・decodeStrings… |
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
| | 　5.5. 中断と後片付け (L138) | 1.8KB | 書き出しの関数は、作業領域を作った後の本体を 1 つの try/finally で包み、finall… |
| | 　5.6. init (L146) | 0.5KB | 1. 入力の bundle の在りかを確かめ、書き先を決める(既定は bundle と同じフォルダの… |
| | 　5.7. 単体試験の合成データ (L152) | 5.2KB | packages/core/test/synth/ に、試験の中で小さなデータを作る関数を置く。生成… |
| [detailed-design/06-07-mapping-constraints.md](detailed-design/06-07-mapping-constraints.md) | (全体) | 10.7KB | 機能設計 § | 実装対象(ファイル/クラス/関数) | 単体試験(test-unit.yml のケ… |
| | 6. 対応関係 (L3) | 7.5KB |  |
| | 7. 既知の制約 (L44) | 3.0KB | 詰め直しは octree.bin のノードを隙間なく前から並べる。元の octree.bin にノー… |
| [detailed-design/08-core-edit-entry.md](detailed-design/08-core-edit-entry.md) | (全体) | 10.7KB | packages/core/src/geometry.ts を入口にし、package.json の… |
| | 　1.9. core の幾何の入口 (L3) | 2.6KB |  |
| | 　1.37. core の読むだけの入口 (L14) | 2.5KB | packages/core/src/read.ts を入口にし、package.json の exp… |
| | 　2.12. 結果の持ち方(マスクのヘルパー) (L35) | 0.9KB | もの | 持つ所 | 鍵 | 捨てる時 | |
| | 　3.12. core の公開 API に足すもの(編集) (L46) | 3.5KB | 名前 | 責務 | |
| | 　5.27. 単体試験の合成データと試験用の口(編集) (L64) | 0.6KB | core: PanoramaMaskSession は §5.7 の合成 nvr(正距円筒・キューブ… |
| [detailed-design/18-per-volume-settings.md](detailed-design/18-per-volume-settings.md) | (全体) | 5.6KB | 機能設計 §3.7〜§3.14 の、3D ボリュームごとにパノラマへの処理と点群への処理の、2D マ… |
| | 　1.21. ボリュームごとの処理で足す・変えるファイル (L3) | 2.1KB |  |
| | 　2.21. ボリュームの処理の値と重なりの規則 (L20) | 3.2KB | ファイルに書く値(§2.6)は省ける項目を持つので、使う側は mask/settings.ts の関… |
| [detailed-design/19-cloud-process-preview.md](detailed-design/19-cloud-process-preview.md) | (全体) | 8.0KB | 点群の処理のプレビューの core と CLI の側を受け持つ。点の判定と色の決め方は書き出し(機能… |
| | 　1.22. 点群のプレビューで足す・変えるファイル (L3) | 1.9KB |  |
| | 　4.50. 点の判定(core の cloud-preview.ts) (L26) | 3.7KB | 描いている点 1 つ(サイト座標)を、書き出しの点の判定(機能設計 §3.13)と同じ関数で 3 つ… |
| | 　4.51. 塗り方の集計(core の collectCloudPreview・mask-service の cloudPreview) (L48) | 1.9KB | collectCloudPreview(bundle, volumes, options): 渡した… |
| [detailed-design/20-vertical-volume.md](detailed-design/20-vertical-volume.md) | (全体) | 8.5KB | 機能設計 §3.7(向きと面)・§3.10(局所座標と判定)・§3.14(レポートの向き)を受け持つ… |
| | 　1.23. 垂直のボリュームで足す・変えるファイル (L3) | 2.3KB |  |
| | 　2.22. ボリュームの向きと面 (L23) | 1.8KB | 項目: orientation('horizontal' | 'vertical'、省けば水平)と … |
| | 　3.20. I/F に足すもの (L30) | 0.7KB | 幾何の入口 @bundle-editor/core/geometry: frameOf・volume… |
| | 　4.55. 局所座標と柱の判定(core) (L36) | 3.2KB | VolumeFrame(mask/frame.ts): 面の点 origin と向きの余弦・正弦 c… |
| [detailed-design/29-free-volume.md](detailed-design/29-free-volume.md) | (全体) | 2.7KB | 機能設計 §3.7・§3.10 の自由の向きの core と CLI の側を受け持つ。置き方の画面は… |
| | 　1.32. 自由の点群マスクで変えるファイル (L3) | 0.5KB |  |
| | 　2.31. 自由の面のデータ (L14) | 1.1KB | Volume.orientation は horizontal・vertical・free。free… |
| | 　4.71. 写像 (L29) | 0.7KB | VolumeFrame = VerticalFrame | FreeFrame。VerticalFr… |
| [detailed-design/33-nvd.md](detailed-design/33-nvd.md) | (全体) | 7.5KB | 機能設計 §2.34 と REQ-48〜REQ-50 を受け持つ。§2.2・§3.3・§3.5・§3… |
| | 　1.36. NVD で変えるファイル (L3) | 1.5KB |  |
| | 　2.34. NVD のデータ (L23) | 1.3KB | BundleKind: 'bundle' | 'nvd'。持ち主は SiteInfo.kind で、… |
| | 　3.21. NVD の I/F (L47) | 0.4KB | Bundle.kind と BundleKind を足す。inspect・roundtrip・exp… |
| | 　4.75. NVD のプログラム (L54) | 2.9KB | SITE_JSON_RE の候補が 2 つ以上なら今の誤り、1 つなら今の読み。0 件のときに、#t… |
| | 　5.58. NVD の処理フロー (L91) | 0.8KB | 1. Bundle.open が readSite で種類を決め(§4.75.1)、データセットを読… |
| [detailed-design.md](detailed-design.md) | (全体) | 4.1KB | feature: bundle-editor |
| | 本文の分割(目次) (L13) | 3.5KB | 本文は下表のファイルへ分けてある(規約: rvc-dev-model の docs/writing-… |
| [functional-design/01-02-architecture-cli.md](functional-design/01-02-architecture-cli.md) | (全体) | 12.8KB | リポジトリの直下を npm workspaces にし、ライブラリ packages/core・CL… |
| | 1. アーキテクチャ設計 (L3) | 0.0KB |  |
| | 　1.1. 構成要素 (L5) | 3.2KB |  |
| | 　1.2. 全体アーキとの関係 (L31) | 0.7KB | ng-apps/・srv/ とは独立した Node のツールで、独自の package.json を… |
| | 　1.3. 技術の選定 (L38) | 1.6KB | 項目 | 採るもの | 理由 | |
| | 2. フロントエンド・UI 機能設計 (L51) | 0.2KB | CLI の操作は §2.1〜§2.5 で述べる。デスクトップアプリの画面の節(§2.6〜§2.33)… |
| | 　2.1. コマンドの一覧 (L55) | 3.1KB | コマンド | 操作 | 書くもの | |
| | 　2.2. inspect の表示 (L71) | 1.0KB | 人が読む表で次を出す。サイト名・serial・ファイルの大きさ・エントリ数、データセットごとの行(フ… |
| | 　2.3. roundtrip の表示 (L78) | 0.6KB | 種類ごと(nvr・八分木のノード・PLY・そのまま写したエントリ)に、扱った件数・一致の件数・不一致… |
| | 　2.4. 終了コード・表示の作法 (L85) | 1.1KB | 終了コード | 意味 | |
| | 　2.5. export の表示 (L98) | 0.7KB | 変えたパノラマの数と段ごとの変えたタイルの数、変えたノードの数・切り取った点の数・塗った点の数、PL… |
| [functional-design/03-core.md](functional-design/03-core.md) | (全体) | 37.2KB | サーバは持たない。この章は core(ライブラリ)の機能を述べる。core の公開 API は、bu… |
| | 3. サーバサイド機能設計 (L3) | 0.3KB |  |
| | 　3.1. zip の読み書き (L7) | 1.4KB | 読み: yauzl で中央ディレクトリを読み、エントリを中央ディレクトリ上の位置で識別する(同名のエ… |
| | 　3.2. サイトの構造 (L16) | 1.2KB | 最上位の bundle_<serial.json からサイト名・serial・データセットの一覧を読… |
| | 　3.3. 座標系 (L25) | 0.7KB | パノラマの姿勢と点群は、bundle に書かれたとおりデータセット座標で読む。 |
| | 　3.4. パノラマ(nvr) (L33) | 2.1KB | 容れ物: 先頭 NVR\x01、画像のバイト列、各エントリのサイズ(4 バイト big-endian… |
| | 　3.5. 点群の八分木(Potree 2.0) (L49) | 1.8KB | metadata.json から属性の並び・scale・offset・hierarchy を読み、e… |
| | 　3.6. 間引き点群(PLY) (L59) | 0.6KB | データセットに pointcloud-pcs.ply があるときだけ扱い、無ければ何もしない。 |
| | 　3.7. プロジェクトファイル (L65) | 4.3KB | 形式は JSON で、最上位に version: 3 を持つ。 |
| | 　3.8. 書き出し設定 (L112) | 5.4KB | マスク共通の隠れの設定を持つ。どの項目も省いてよく、省いた項目は既定値で埋めて使う。処理の値はボリュ… |
| | 　3.9. 方向と画素の対応 (L159) | 2.4KB | mkr2poi の processpano.py の式を正にする(緯度経度は process_ima… |
| | 　3.10. 3D ボリュームの判定 (L170) | 2.3KB | どの向きのボリュームも、局所座標 (u, v, w) の柱として判定する。柱は (u, v) の多角… |
| | 　3.11. パノラマのマスク (L182) | 3.1KB | パノラマごとに、段ごとの「対象の画素」をマスクごとに決める(処理の流れは図「パノラマのマスク」)。対… |
| | 　3.12. タイルのぼかし (L201) | 4.0KB | 変えるタイルだけを sharp で RGB の画素へ復号し、対象の画素だけを置き換えて、元と同じ形式… |
| | 　3.13. 点群への適用 (L223) | 4.3KB | 方式・強さ・色は、ボリュームごとの pointCloud(§3.7)を使う。 |
| | 　3.14. 書き出しのレポート (L249) | 2.8KB | 置き場: 出力 <名前.bundle の隣の <名前.report.json(出力名が .bundl… |
| [functional-design/04-05-sequence-mapping.md](functional-design/04-05-sequence-mapping.md) | (全体) | 16.7KB | !書き出しの流れ |
| | 4. 主要な処理の処理方式・シーケンス (L3) | 0.0KB |  |
| | 　4.1. 書き出しの流れ(roundtrip・export 共通) (L5) | 3.7KB |  |
| | 　4.2. 並列化・メモリ・進捗 (L55) | 1.6KB | worker プール: nvr 1 本の展開と梱包、八分木のノード 1 つの解凍・復号・再符号化・圧… |
| | 　4.3. 非破壊の守り方 (L68) | 0.8KB | 元 bundle は読み取り専用で開き、書き込みの口を持たない。 |
| | 　4.4. 異常系の扱い (L74) | 3.0KB | どの異常でも、出力先には何も残さず(§4.3)、原因と対象(エントリ名・ノード名など)を表示して終了… |
| | 　4.5. 単体試験の持ち方 (L98) | 1.1KB | サンプル bundle は大きく gitignore 済みのため、単体試験は試験の中で小さな合成デー… |
| | 　4.6. マスクを当てる書き出しの流れ (L107) | 1.0KB | !マスクを当てる書き出しの流れ |
| | 　4.7. 並列化・メモリ・進捗(マスクの適用) (L117) | 1.2KB | 仕事の単位は、パノラマ 1 枚(展開・マスク・ぼかし・梱包)、八分木のノード 1 つ(判定・加工・再… |
| | 　4.8. マスクの適用の警告 (L124) | 0.7KB | 処理は続け、終了コードは 0 のまま、標準エラーとレポートに出す。 |
| | 5. 対応関係 (L134) | 3.0KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml)・総合… |
| [functional-design/06-core-edit-entry.md](functional-design/06-core-edit-entry.md) | (全体) | 5.2KB | 方向と画素の対応(§3.9)・ボリュームの判定(§3.10)・2D マスクの形(§3.11)・座標の… |
| | 　3.15. 幾何の口(Node に依存しない入口) (L3) | 2.1KB |  |
| | 　3.16. パノラマのマスクの分け方(編集から使う口) (L19) | 2.6KB | §3.11 のパノラマのマスクを、次の 3 段に分けて口を出す。書き出しは 3 段を続けて呼び、結果… |
| [functional-design/22-nvd.md](functional-design/22-nvd.md) | (全体) | 6.0KB | IVION Processing が生成する NVD(1 データセット分の zip)を、bundle… |
| | 　2.34. NVD (L3) | 5.7KB |  |
| [functional-design.md](functional-design.md) | (全体) | 2.0KB | feature: bundle-editor |
| | 本文の分割(目次) (L11) | 1.6KB | 本文は下表のファイルへ分けてある(規約: rvc-dev-model の docs/writing-… |
| [requirements/s01-s03-core.md](requirements/s01-s03-core.md) | (全体) | 17.8KB | NavVis の計測データ(bundle)をそのまま NavVis IVION(クラウド)へ上げると… |
| | 1. 目的・背景 (L3) | 0.0KB |  |
| | 　1.1. 目的 (L5) | 0.6KB |  |
| | 　1.2. 利用の流れ (L12) | 0.6KB | 担当者は現地で計測した bundle を事務所に持ち帰り、事務所の PC(主に Windows)でこ… |
| | 2. スコープ (L19) | 0.0KB |  |
| | 　2.1. 対象に含むもの (L21) | 1.2KB | bundle・パノラマ(nvr)・点群(Potree 2.0 の八分木と pointcloud-pc… |
| | 　2.2. 後続タスクで追記するもの (L30) | 0.1KB | macOS・Linux 向けの配布物と、それらでの確認は、後続のタスクで扱う。 |
| | 　2.3. 対象に含まないもの (L34) | 0.5KB | wifi/・logs/・maps/ の加工(maps/ は 2D 地図の表示のために読むだけ)。 |
| | 3. 機能要件 (L44) | 14.3KB | REQ-1 bundle のストリームでの読み書き |
| [requirements/s04-s06.md](requirements/s04-s06.md) | (全体) | 9.3KB | 性能: 640 MB 級の bundle の roundtrip と、マスクを当てた export … |
| | 4. 非機能要件 (L3) | 0.8KB |  |
| | 5. 受入基準 (L12) | 5.6KB | この機能が「完成」と言える条件(総合試験の合格条件)。 |
| | 6. 制約・前提 (L42) | 0.0KB |  |
| | 　6.1. 実装上の制約 (L44) | 1.8KB | 置き場所は本リポジトリの packages/(core・cli)とし、直下に独自の package.… |
| | 　6.2. 既知の制約 (L55) | 0.6KB | metadata.json の hash は NavVis 独自の値で、算出法は分かっていない。元の… |
| [requirements.md](requirements.md) | (全体) | 1.8KB | feature: bundle-editor |
| | 本文の分割(目次) (L13) | 1.3KB | 本文は下表のファイルへ分けてある(規約: writing-conventions.md §4)。節番… |
| [test-functional.md](test-functional.md) | (全体) | 19.0KB | feature: bundle-editor |
| | 1. テストケース (L11) | 1.0KB | ケースの正は test-functional.yml と、その meta.parts のパーツ te… |
| | 2. 前提環境 (L19) | 0.0KB |  |
| | 　2.1. 実行環境 (L21) | 1.1KB | devcontainer(Linux)の Node 22 で、リポジトリの直下で詳細設計の手順でビル… |
| | 　2.2. 試験データと作業フォルダ (L29) | 0.8KB | 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない): |
| | 　2.3. エントリ照合 (L38) | 0.6KB | 照合 A(中身)・照合 B(圧縮後のバイト列)は総合試験仕様 test-system.md §2.3… |
| | 　2.4. 壊れた入力の作り方 (L43) | 1.1KB | エントリの差し替え(E1): Python の zipfile で、元の zip の全エントリを元の… |
| | 　2.5. 異常系の共通判定(判定 J) (L49) | 0.9KB | 異常系のケースは、各実行の前にコピーと加工品の SHA-256 と作業フォルダのファイル一覧を記録し… |
| | 　2.6. 後片付け (L58) | 0.7KB | 消してよいのは各ケースが作った temp/bundle-editor-ft/<ケース ID/ だけ。… |
| | 　2.7. マスクの書き方と書き出し(FT-33 以降) (L64) | 3.2KB | プロジェクトファイル(手順 P): コピーに bundle-editor init を実行し、できた… |
| | 　2.8. nvr の加工(E2・E3) (L77) | 1.0KB | エントリの番号(機能設計書 §3.4): 正距円筒は段 l(0 が最も小さい段)のタイル k(行 ×… |
| | 　2.9. 判定 R(書き出しの結果とレポートの一致) (L83) | 2.2KB | 手順 X の後に「判定 R を満たす」は次のすべてが成り立つことをいう(機能設計書 §2.4・§3.… |
| | 　2.10. 画素と点の読み方 (L95) | 2.7KB | 段の画像: 正距円筒は段のタイル 32 枚を 8 列 × 4 行に並べた W × H の画像、キュー… |
| | 3. 方針 (L106) | 1.7KB | 層の分担: 機能試験は CLI の外から見える振る舞い(各コマンドの表示・--json・出力先の扱い… |
| | 4. 最新の実施状況 (L113) | 0.9KB | 結果の正は test-functional-results.yml(ケースごとの結果と meta.l… |
| [test-system/known-objects.md](test-system/known-objects.md) | (全体) | 10.6KB | 既知の物の選び方(ST-17・ST-18): 物は、点群の上からの投影図とパノラマの画像のどちらでも… |
| [test-system.md](test-system.md) | (全体) | 27.8KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.4KB | ケースの正は test-system.yml(このファイルには書かない)。 |
| | 2. 前提環境 (L19) | 0.0KB |  |
| | 　2.1. 実行環境 (L21) | 0.8KB | devcontainer(Linux)の Node で、リポジトリの直下で機能設計の手順でビルドした… |
| | 　2.2. 試験データ (L27) | 1.0KB | 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない): |
| | 　2.3. エントリ照合(各ケースから参照する共通手順) (L36) | 0.5KB | ツールを使わない手段(Python の zipfile など)で、比べる 2 つの bundle の… |
| | 　2.4. 後片付けの共通事項 (L43) | 0.3KB | 消してよいのは各ケースが作った temp/bundle-editor-st/<ケース ID/ だけ。… |
| | 　2.5. マスクのプロジェクトファイルの作り方 (L48) | 8.9KB | 各ケースはコピーした bundle に init を当ててプロジェクトファイルを作り、3D ボリュー… |
| | 　2.6. nvr のタイルの照合(照合 T) (L74) | 0.5KB | 比べる 2 つの bundle から同じパノラマの nvr を取り出し、機能設計 §3.4 の配置(… |
| | 　2.7. 画素の判定(期待範囲・判定 D・判定 G) (L80) | 6.8KB | 期待範囲: パノラマごと・段ごとに、「ぼかす」のボリュームについては画素の中心の視線(機能設計 §3… |
| | 　2.8. 点群の照合(照合 P) (L96) | 1.0KB | 機能設計 §3.5 の配置で hierarchy.bin を辿ってノード名を付け、ノードを Brot… |
| | 　2.12. 向きの照合(ST-37) (L104) | 3.1KB | 狙い: 機能設計 §3.9 の要実測の 3 点(cam_head の四元数の基準・キューブの面の向き… |
| | 3. 方針 (L114) | 2.2KB | マスクの適用は、受入基準ごとに判定を分ける: 当たる範囲(ST-12・ST-13)、点群(ST-14… |
| | 4. 最新の実施状況 (L123) | 1.1KB | 結果の正は test-system-results.yml(ケースごとの結果と meta.last_… |
| [test-unit.md](test-unit.md) | (全体) | 10.1KB | feature: bundle-editor |
| | 1. テストケース (L11) | 1.9KB | ケースの正は test-unit.yml と meta.parts のパーツ(test-unit/)… |
| | 2. 前提環境 (L21) | 0.8KB | devcontainer(Linux)の Node 22。リポジトリの直下で npm ci した状態… |
| | 3. 方針 (L29) | 6.1KB | 網羅基準: 分岐網羅(C1)。分母に数える分岐とそれを受け持つケースは meta.coverage_… |
| | 4. 最新の実施状況 (L50) | 1.0KB | 結果の正は test-unit-results.yml(ケースごとの結果と meta.last_ru… |

## 2. 試験ケース

| ファイル | 種別 | ケース数 | ID 範囲 |
|---|---|---|---|
| [test-functional/mask-apply.yml](test-functional/mask-apply.yml) | 定義 | 19 | FT-33 〜 FT-51 |
| [test-functional/mask-per-volume.yml](test-functional/mask-per-volume.yml) | 定義 | 6 | FT-156 〜 FT-191 |
| [test-functional/nvd.yml](test-functional/nvd.yml) | 定義 | 5 | FT-223 〜 FT-227 |
| [test-functional-results.yml](test-functional-results.yml) | 結果 | 62 | 実行結果(最新: meta.last_run) |
| [test-functional.yml](test-functional.yml) | 定義 | 32 | FT-1 〜 FT-32 |
| [test-system/mask-apply.yml](test-system/mask-apply.yml) | 定義 | 28 | ST-12 〜 ST-O7 |
| [test-system/nvd.yml](test-system/nvd.yml) | 定義 | 9 | ST-114 〜 ST-S10 |
| [test-system-results.yml](test-system-results.yml) | 結果 | 55 | 実行結果(最新: meta.last_run) |
| [test-system.yml](test-system.yml) | 定義 | 18 | ST-1 〜 ST-O4 |
| [test-unit/bundle.yml](test-unit/bundle.yml) | 定義 | 16 | UT-30 〜 UT-W12 |
| [test-unit/cli-edit.yml](test-unit/cli-edit.yml) | 定義 | 16 | UT-640 〜 UT-W181 |
| [test-unit/cli.yml](test-unit/cli.yml) | 定義 | 20 | UT-180 〜 UT-901 |
| [test-unit/cloud-process-preview.yml](test-unit/cloud-process-preview.yml) | 定義 | 6 | UT-1060 〜 UT-1065 |
| [test-unit/compare-pool.yml](test-unit/compare-pool.yml) | 定義 | 12 | UT-150 〜 UT-160 |
| [test-unit/core-api-additions.yml](test-unit/core-api-additions.yml) | 定義 | 6 | UT-400 〜 UT-W100 |
| [test-unit/core-edit-entry.yml](test-unit/core-edit-entry.yml) | 定義 | 17 | UT-550 〜 UT-2081 |
| [test-unit/core-floor-names.yml](test-unit/core-floor-names.yml) | 定義 | 1 | UT-1300 〜 UT-1300 |
| [test-unit/core-free-volume.yml](test-unit/core-free-volume.yml) | 定義 | 10 | UT-1800 〜 UT-1809 |
| [test-unit/core-mask-name.yml](test-unit/core-mask-name.yml) | 定義 | 1 | UT-1929 〜 UT-1929 |
| [test-unit/core-secret-pattern.yml](test-unit/core-secret-pattern.yml) | 定義 | 1 | UT-1959 〜 UT-1959 |
| [test-unit/core-site-map.yml](test-unit/core-site-map.yml) | 定義 | 7 | UT-730 〜 UT-W241 |
| [test-unit/core-site-reader.yml](test-unit/core-site-reader.yml) | 定義 | 4 | UT-453 〜 UT-W121 |
| [test-unit/core-vertical-volume.yml](test-unit/core-vertical-volume.yml) | 定義 | 17 | UT-1160 〜 UT-1176 |
| [test-unit/mask-cloud.yml](test-unit/mask-cloud.yml) | 定義 | 11 | UT-280 〜 UT-W86 |
| [test-unit/mask-export.yml](test-unit/mask-export.yml) | 定義 | 15 | UT-300 〜 UT-W93 |
| [test-unit/mask-fill-voxel.yml](test-unit/mask-fill-voxel.yml) | 定義 | 23 | UT-885 〜 UT-W331 |
| [test-unit/mask-geometry.yml](test-unit/mask-geometry.yml) | 定義 | 16 | UT-210 〜 UT-W67 |
| [test-unit/mask-pano.yml](test-unit/mask-pano.yml) | 定義 | 31 | UT-250 〜 UT-1946 |
| [test-unit/mask-plan.yml](test-unit/mask-plan.yml) | 定義 | 14 | UT-230 〜 UT-W71 |
| [test-unit/mask2d-process.yml](test-unit/mask2d-process.yml) | 定義 | 8 | UT-1650 〜 UT-1657 |
| [test-unit/nvd.yml](test-unit/nvd.yml) | 定義 | 16 | UT-1968 〜 UT-1983 |
| [test-unit/nvr.yml](test-unit/nvr.yml) | 定義 | 14 | UT-50 〜 UT-747 |
| [test-unit/per-volume-settings.yml](test-unit/per-volume-settings.yml) | 定義 | 9 | UT-1100 〜 UT-1108 |
| [test-unit/pipeline.yml](test-unit/pipeline.yml) | 定義 | 22 | UT-130 〜 UT-W44 |
| [test-unit/ply.yml](test-unit/ply.yml) | 定義 | 6 | UT-100 〜 UT-W30 |
| [test-unit/potree.yml](test-unit/potree.yml) | 定義 | 23 | UT-70 〜 UT-W27 |
| [test-unit/project.yml](test-unit/project.yml) | 定義 | 16 | UT-110 〜 UT-W320 |
| [test-unit/zip.yml](test-unit/zip.yml) | 定義 | 19 | UT-1 〜 UT-W5 |
| [test-unit-results.yml](test-unit-results.yml) | 結果 | 374 | 実行結果(最新: meta.last_run) |
| [test-unit.yml](test-unit.yml) | 定義(索引) | 0 | (meta.parts を参照) |
