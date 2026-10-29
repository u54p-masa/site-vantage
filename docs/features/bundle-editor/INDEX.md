# 索引 — bundle-editor

生成物(`scripts/build_doc_index.py`)。手で編集しない。読むべき § をここで決め、ファイルは該当 § だけ読む。

## 1. 文書と節

| ファイル | § | サイズ | 要約 |
|---|---|---|---|
| [README.md](README.md) | (全体) | 1.8KB | feature: bundle-editor |
| | 1. ドキュメント (L12) | 0.7KB | V字 | ドキュメント | |
| | 2. 関連タスク (L26) | 0.5KB | 1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。 |
| [detailed-design/01-02-files-data.md](detailed-design/01-02-files-data.md) | (全体) | 23.2KB | リポジトリ最上位の bundle-editor/ を npm workspaces のルートにする。… |
| | 1. ファイル構成設計 (L3) | 0.0KB |  |
| | 　1.1. ワークスペースの構成 (L5) | 2.3KB |  |
| | 　1.2. 依存パッケージと版 (L46) | 1.2KB | 版は公開から 2 週間以上たった確定版を完全一致で固定する(^ を付けない)。 |
| | 　1.3. TypeScript とテストの設定 (L66) | 1.8KB | ESM("type": "module")・module: nodenext。相対 import は… |
| | 　1.4. 既存コードとの結合点 (L74) | 0.4KB | コードの結合は無い。mmview2 の PotreeHierarchyReader・morton-d… |
| | 2. データ詳細設計(DB / ファイル) (L79) | 0.0KB |  |
| | 　2.1. zip のエントリの識別と写すメタデータ (L81) | 2.1KB | エントリの識別は中央ディレクトリ上の番号(0 始まり)。名前は判定と表示に使い、書くときは元の名前の… |
| | 　2.2. bundle の構造の読み方 (L90) | 3.8KB | 対象 | エントリ名 | 読む値 | |
| | 　2.3. nvr のバイト配置とエントリの割り当て (L112) | 1.5KB | 配置: NVR\x01(4 バイト)・本体(エントリのバイト列の連結)・サイズ表(エントリ数 × 4… |
| | 　2.4. Potree 2.0 のバイト配置 (L126) | 3.1KB | metadata.json は JSON.parse で読み、encoding・attributes… |
| | 　2.5. PLY (L139) | 1.5KB | ヘッダは ply から end_header の行末(\n)までの ASCII。形式の行が form… |
| | 　2.6. プロジェクトファイルのスキーマ (L148) | 3.0KB | UTF-8・BOM なし・2 字下げ・改行 LF・末尾に改行 1 つで書く。読むときは先頭の BOM… |
| | 　2.7. 一時ファイルと一時作業領域のライフサイクル (L176) | 1.9KB | もの | 置き場 | 作る時 | 消す時 | |
| [detailed-design/03-interface.md](detailed-design/03-interface.md) | (全体) | 14.7KB | index.ts が値として export するのはこの表の 20 個だけで、表と index.ts… |
| | 3. I/F 詳細設計(API / I/F ファイル) (L3) | 0.0KB |  |
| | 　3.1. core の公開 API (L5) | 3.5KB |  |
| | 　3.2. エラー (L32) | 2.6KB | core が投げる例外は BundleEditorError だけで、code(下表)・params… |
| | 　3.3. 警告 (L61) | 0.4KB | onWarning に { code, params } で渡し、処理は続ける。code は DUP… |
| | 　3.4. 進捗イベント (L65) | 0.8KB | onProgress に { phase, done, total, entry } を渡す。pha… |
| | 　3.5. CLI のコマンドと終了コード (L69) | 1.9KB | コマンドと任意指定は機能設計 §2.1 のとおり。終了コードは次のとおり。 |
| | 　3.6. --json の形 (L86) | 3.3KB | 数値はバイト・件数・ミリ秒。位置は [x, y, z]、向きは w, x, y, z。 |
| | 　3.7. 表示文言の辞書 (L124) | 2.0KB | packages/cli/src/i18n/ja.json は入れ子の JSON で、コードは t(… |
| [detailed-design/04-05-program-flow.md](detailed-design/04-05-program-flow.md) | (全体) | 23.9KB | yauzl を lazyEntries・autoClose: false・decodeStrings… |
| | 4. 関数・クラス等プログラムレベル設計 (L3) | 0.0KB |  |
| | 　4.1. ZipReader (L5) | 1.0KB |  |
| | 　4.2. ZipWriter と records (L13) | 2.1KB | records.ts はローカルヘッダ・中央ディレクトリの記録・ZIP64 の拡張フィールド・ZIP… |
| | 　4.3. Bundle と座標変換 (L23) | 1.5KB | Bundle.open は §2.2 の JSON だけを解凍して読む。nvr・octree.bin… |
| | 　4.4. NvrArchive (L31) | 0.3KB | 解析は入力の Buffer を写さず、各エントリをその部分の view として持つ。版の 3 バイト… |
| | 　4.5. PotreeCloud とノードの符号化 (L36) | 3.2KB | hierarchy.ts は hierarchy.bin を解析して、実ノード(名前・記録の位置・p… |
| | 　4.6. PlyCloud (L46) | 0.4KB | 解析はヘッダの文字列・頂点より前のバイト列・頂点の記録(1 つの連続した Buffer と記録の大き… |
| | 　4.7. MaskProject (L50) | 0.9KB | load は BOM を除いて JSON として読み、version を先に見てから zod で検査… |
| | 　4.8. 書き出しの流れ(pipeline) (L57) | 1.0KB | plan.ts はエントリごとの扱いを決める: copy・nvr(データセットとパノラマの番号)・c… |
| | 　4.9. worker プール (L64) | 2.5KB | WorkerPool は「仕事を渡して結果の Promise を得る」「閉じる」の 2 つの口を持ち… |
| | 　4.10. 非破壊の判定(output-guard) (L75) | 1.2KB | 入力は realpath、出力先は在れば realpath、無ければ親フォルダの realpath … |
| | 　4.11. CLI (L82) | 0.7KB | main.ts は commander でコマンドを組み、各コマンドの関数を呼ぶ。コマンドの関数は … |
| | 5. 主要な処理のプログラムレベル処理フロー (L88) | 0.0KB |  |
| | 　5.1. 開くと仕分け(段 1・2) (L90) | 0.6KB | 1. 入力が在るファイルか確かめる(INPUT_NOT_FOUND。§4.10 の判定の最初に置く)… |
| | 　5.2. 書き出しのループ(段 3・4) (L98) | 1.4KB | 1. 書き始める前に、変換の単位の総数を数えて進捗の transform を始める(点群は hier… |
| | 　5.3. 点群のまとまり (L108) | 0.7KB | 1. metadata.json と hierarchy.bin を解凍してメモリに読み、octre… |
| | 　5.4. 検証(段 5。roundtrip のみ) (L115) | 1.3KB | 1. 出力を ZipReader で開き直し、エントリ数・名前のバイト列・順を元と比べる。 |
| | 　5.5. 中断と後片付け (L123) | 1.2KB | 書き出しの関数は、作業領域を作った後の本体を 1 つの try/finally で包み、finall… |
| | 　5.6. init (L130) | 0.5KB | 1. 入力の bundle の在りかを確かめ、書き先を決める(既定は bundle と同じフォルダの… |
| | 　5.7. 単体試験の合成データ (L136) | 2.6KB | packages/core/test/synth/ に、試験の中で小さなデータを作る関数を置く。生成… |
| [detailed-design/06-07-mapping-constraints.md](detailed-design/06-07-mapping-constraints.md) | (全体) | 2.7KB | 機能設計 § | 実装対象(ファイル/クラス/関数) | 単体試験(test-unit.yml のケ… |
| | 6. 対応関係 (L3) | 1.9KB |  |
| | 7. 既知の制約 (L21) | 0.7KB | 詰め直しは octree.bin のノードを隙間なく前から並べる。元の octree.bin にノー… |
| [detailed-design.md](detailed-design.md) | (全体) | 1.7KB | feature: bundle-editor |
| | 本文の分割(目次) (L13) | 1.2KB | 本文は下表のファイルへ分けてある(規約: rvc-dev-model の docs/writing-… |
| [functional-design.md](functional-design.md) | (全体) | 48.4KB | feature: bundle-editor |
| | 1. アーキテクチャ設計 (L11) | 0.0KB |  |
| | 　1.1. 構成要素 (L13) | 2.7KB | リポジトリ最上位の bundle-editor/ を npm workspaces にし、ライブラリ… |
| | 　1.2. 全体アーキとの関係 (L38) | 0.7KB | ng-apps/・srv/ とは独立した Node のツールで、独自の package.json を… |
| | 　1.3. 技術の選定 (L45) | 1.4KB | 項目 | 採るもの | 理由 | |
| | 2. フロントエンド・UI 機能設計 (L58) | 0.1KB | 本タスクの範囲に画面は無く、利用者はコマンドラインで操作する。画面は UI 閲覧・UI 編集のタスク… |
| | 　2.1. コマンドの一覧 (L62) | 1.9KB | コマンド | 操作 | 書くもの | |
| | 　2.2. inspect の表示 (L76) | 1.0KB | 人が読む表で次を出す。サイト名・serial・ファイルの大きさ・エントリ数、データセットごとの行(フ… |
| | 　2.3. roundtrip の表示 (L83) | 0.6KB | 種類ごと(nvr・八分木のノード・PLY・そのまま写したエントリ)に、扱った件数・一致の件数・不一致… |
| | 　2.4. 終了コード・表示の作法 (L90) | 0.9KB | 終了コード | 意味 | |
| | 　2.5. export の表示 (L103) | 0.5KB | 変えたパノラマの数と段ごとの変えたタイルの数、変えたノードの数・切り取った点の数・塗った点の数、PL… |
| | 3. サーバサイド機能設計 (L108) | 0.3KB | サーバは持たない。この章は core(ライブラリ)の機能を述べる。core の公開 API は、bu… |
| | 　3.1. zip の読み書き (L112) | 1.4KB | 読み: yauzl で中央ディレクトリを読み、エントリを中央ディレクトリ上の位置で識別する(同名のエ… |
| | 　3.2. サイトの構造 (L121) | 1.0KB | 最上位の bundle_<serial.json からサイト名・serial・データセットの一覧を読… |
| | 　3.3. 座標系 (L129) | 0.7KB | パノラマの姿勢と点群は、bundle に書かれたとおりデータセット座標で読む。 |
| | 　3.4. パノラマ(nvr) (L137) | 2.1KB | 容れ物: 先頭 NVR\x01、画像のバイト列、各エントリのサイズ(4 バイト big-endian… |
| | 　3.5. 点群の八分木(Potree 2.0) (L153) | 1.8KB | metadata.json から属性の並び・scale・offset・hierarchy を読み、e… |
| | 　3.6. 間引き点群(PLY) (L163) | 0.6KB | データセットに pointcloud-pcs.ply があるときだけ扱い、無ければ何もしない。 |
| | 　3.7. プロジェクトファイル (L169) | 1.3KB | 形式は JSON で、最上位に version: 1 を持つ。 |
| | 　3.8. 書き出し設定 (L185) | 1.0KB | 方式はプロジェクトで 1 つ持つ(REQ-13)。どの項目も省いてよく、省いた項目は既定値で埋めて使… |
| | 　3.9. 方向と画素の対応 (L200) | 2.4KB | mkr2poi の processpano.py の式を正にする(緯度経度は process_ima… |
| | 　3.10. 3D ボリュームの判定 (L211) | 1.0KB | 柱は底面の多角形(rect は中心・幅・奥行き・回転から 4 頂点にする)と底面・上面の高さで表す。… |
| | 　3.11. パノラマのマスク (L218) | 2.8KB | パノラマごとに、段ごとの「対象の画素」を決める(処理の流れは図「パノラマのマスク」)。対象は、「ぼか… |
| | 　3.12. タイルのぼかし (L236) | 2.4KB | 変えるタイルだけを sharp で RGB の画素へ復号し、対象の画素だけを置き換えて、元と同じ形式… |
| | 　3.13. 点群への適用 (L252) | 2.4KB | 点ごとの判定: どれかの「切り取り」のボリュームの中なら落とす。そうでなく「色のぼかし」のボリューム… |
| | 　3.14. 書き出しのレポート (L263) | 1.7KB | 置き場: 出力 <名前.bundle の隣の <名前.report.json(出力名が .bundl… |
| | 4. 主要な処理の処理方式・シーケンス (L279) | 0.0KB |  |
| | 　4.1. 書き出しの流れ(roundtrip・export 共通) (L281) | 3.7KB | !書き出しの流れ |
| | 　4.2. 並列化・メモリ・進捗 (L331) | 1.6KB | worker プール: nvr 1 本の展開と梱包、八分木のノード 1 つの解凍・復号・再符号化・圧… |
| | 　4.3. 非破壊の守り方 (L344) | 0.8KB | 元 bundle は読み取り専用で開き、書き込みの口を持たない。 |
| | 　4.4. 異常系の扱い (L350) | 2.7KB | どの異常でも、出力先には何も残さず(§4.3)、原因と対象(エントリ名・ノード名など)を表示して終了… |
| | 　4.5. 単体試験の持ち方 (L373) | 1.1KB | サンプル bundle は大きく gitignore 済みのため、単体試験は試験の中で小さな合成デー… |
| | 　4.6. マスクを当てる書き出しの流れ (L382) | 0.8KB | !マスクを当てる書き出しの流れ |
| | 　4.7. 並列化・メモリ・進捗(マスクの適用) (L392) | 1.1KB | 仕事の単位は、パノラマ 1 枚(展開・マスク・ぼかし・梱包)、八分木のノード 1 つ(判定・加工・再… |
| | 　4.8. マスクの適用の警告 (L399) | 0.5KB | 処理は続け、終了コードは 0 のまま、標準エラーとレポートに出す。 |
| | 5. 対応関係 (L408) | 1.8KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| [requirements.md](requirements.md) | (全体) | 14.8KB | feature: bundle-editor |
| | 1. 目的・背景 (L13) | 0.0KB |  |
| | 　1.1. 目的 (L15) | 0.5KB | NavVis の計測データ(bundle)をそのまま NavVis IVION(クラウド)へ上げると… |
| | 　1.2. 利用の流れ (L22) | 0.6KB | 担当者は現地で計測した bundle を事務所に持ち帰り、事務所の PC(主に Windows)でこ… |
| | 2. スコープ (L29) | 0.0KB |  |
| | 　2.1. 対象に含むもの (L31) | 0.6KB | bundle・パノラマ(nvr)・点群(Potree 2.0 の八分木と pointcloud-pc… |
| | 　2.2. 後続タスクで追記するもの (L38) | 0.2KB | UI での閲覧と UI での編集の要件は、それぞれのタスクでこの文書に追記する。UI からの書き出し… |
| | 　2.3. 対象に含まないもの (L42) | 0.1KB | wifi/・logs/・maps/ の加工。 |
| | 3. 機能要件 (L48) | 8.0KB | REQ-1 bundle のストリームでの読み書き |
| | 4. 非機能要件 (L150) | 0.6KB | 性能: 640 MB 級の bundle の roundtrip と、マスクを当てた export … |
| | 5. 受入基準 (L158) | 2.2KB | この機能が「完成」と言える条件(総合試験の合格条件)。 |
| | 6. 制約・前提 (L174) | 0.0KB |  |
| | 　6.1. 実装上の制約 (L176) | 0.6KB | 置き場所は本リポジトリの最上位 bundle-editor/ とし、独自の package.json… |
| | 　6.2. 既知の制約 (L183) | 0.6KB | metadata.json の hash は NavVis 独自の値で、算出法は分かっていない。元の… |
| [test-functional.md](test-functional.md) | (全体) | 7.5KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.6KB | ケースの正は test-functional.yml(このファイルには書かない)。 |
| | 2. 前提環境 (L19) | 0.0KB |  |
| | 　2.1. 実行環境 (L21) | 0.8KB | devcontainer(Linux)の Node 22 で、bundle-editor/ を詳細設… |
| | 　2.2. 試験データと作業フォルダ (L28) | 0.7KB | 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない): |
| | 　2.3. エントリ照合 (L36) | 0.6KB | 照合 A(中身)・照合 B(圧縮後のバイト列)は総合試験仕様 test-system.md §2.3… |
| | 　2.4. 壊れた入力の作り方 (L41) | 1.1KB | エントリの差し替え(E1): Python の zipfile で、元の zip の全エントリを元の… |
| | 　2.5. 異常系の共通判定(判定 J) (L47) | 0.9KB | 異常系のケースは、各実行の前にコピーと加工品の SHA-256 と作業フォルダのファイル一覧を記録し… |
| | 　2.6. 後片付け (L56) | 0.3KB | 消してよいのは各ケースが作った temp/bundle-editor-ft/<ケース ID/ だけ。… |
| | 3. 方針 (L61) | 1.1KB | 層の分担: 機能試験は CLI の外から見える振る舞い(各コマンドの表示・--json・出力先の扱い… |
| | 4. 最新の実施状況 (L67) | 0.6KB | 結果の正は test-functional-results.yml(ケースごとの結果と meta.l… |
| [test-system.md](test-system.md) | (全体) | 4.0KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.7KB | ケースの正は test-system.yml(このファイルには書かない)。 |
| | 2. 前提環境 (L20) | 0.0KB |  |
| | 　2.1. 実行環境 (L22) | 0.5KB | devcontainer(Linux)の Node で、bundle-editor/ を機能設計の手… |
| | 　2.2. 試験データ (L27) | 0.6KB | 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない): |
| | 　2.3. エントリ照合(各ケースから参照する共通手順) (L35) | 0.5KB | ツールを使わない手段(Python の zipfile など)で、比べる 2 つの bundle の… |
| | 　2.4. 後片付けの共通事項 (L42) | 0.3KB | 消してよいのは各ケースが作った temp/bundle-editor-st/<ケース ID/ だけ。… |
| | 3. 最新の実施状況 (L47) | 0.6KB | 結果の正は test-system-results.yml(ケースごとの結果と meta.last_… |
| [test-unit.md](test-unit.md) | (全体) | 5.0KB | feature: bundle-editor |
| | 1. テストケース (L11) | 1.0KB | ケースの正は test-unit.yml と meta.parts のパーツ(test-unit/)… |
| | 2. 前提環境 (L21) | 0.6KB | devcontainer(Linux)の Node 22。bundle-editor/ で npm … |
| | 3. 方針 (L28) | 2.4KB | 網羅基準: 分岐網羅(C1)。分母に数える分岐とそれを受け持つケースは meta.coverage_… |
| | 4. 最新の実施状況 (L41) | 0.6KB | 結果の正は test-unit-results.yml(ケースごとの結果と meta.last_ru… |

## 2. 試験ケース

| ファイル | 種別 | ケース数 | ID 範囲 |
|---|---|---|---|
| [test-functional-results.yml](test-functional-results.yml) | 結果 | 32 | 実行結果(最新: meta.last_run) |
| [test-functional.yml](test-functional.yml) | 定義 | 32 | FT-1 〜 FT-32 |
| [test-system-results.yml](test-system-results.yml) | 結果 | 18 | 実行結果(最新: meta.last_run) |
| [test-system.yml](test-system.yml) | 定義 | 18 | ST-1 〜 ST-O4 |
| [test-unit/bundle.yml](test-unit/bundle.yml) | 定義 | 16 | UT-30 〜 UT-W12 |
| [test-unit/cli.yml](test-unit/cli.yml) | 定義 | 14 | UT-180 〜 UT-W57 |
| [test-unit/compare-pool.yml](test-unit/compare-pool.yml) | 定義 | 11 | UT-150 〜 UT-160 |
| [test-unit/nvr.yml](test-unit/nvr.yml) | 定義 | 12 | UT-50 〜 UT-W16 |
| [test-unit/pipeline.yml](test-unit/pipeline.yml) | 定義 | 21 | UT-130 〜 UT-W44 |
| [test-unit/ply.yml](test-unit/ply.yml) | 定義 | 6 | UT-100 〜 UT-W30 |
| [test-unit/potree.yml](test-unit/potree.yml) | 定義 | 23 | UT-70 〜 UT-W27 |
| [test-unit/project.yml](test-unit/project.yml) | 定義 | 10 | UT-110 〜 UT-W35 |
| [test-unit/zip.yml](test-unit/zip.yml) | 定義 | 19 | UT-1 〜 UT-W5 |
| [test-unit-results.yml](test-unit-results.yml) | 結果 | 132 | 実行結果(最新: meta.last_run) |
| [test-unit.yml](test-unit.yml) | 定義(索引) | 0 | (meta.parts を参照) |
