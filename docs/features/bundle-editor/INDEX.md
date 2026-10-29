# 索引 — bundle-editor

生成物(`scripts/build_doc_index.py`)。手で編集しない。読むべき § をここで決め、ファイルは該当 § だけ読む。

## 1. 文書と節

| ファイル | § | サイズ | 要約 |
|---|---|---|---|
| [README.md](README.md) | (全体) | 1.6KB | feature: bundle-editor |
| | 1. ドキュメント (L12) | 0.7KB | V字 | ドキュメント | |
| | 2. 関連タスク (L26) | 0.3KB | 1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。 |
| [detailed-design.md](detailed-design.md) | (全体) | 2.0KB | feature: bundle-editor |
| | 1. ファイル構成設計 (L13) | 0.1KB | 追加・変更するファイル/ディレクトリと役割 |
| | 2. データ詳細設計(DB / ファイル) (L18) | 0.1KB | データモデル・スキーマ(DB / ストレージ / ファイル形式 等) |
| | 3. I/F 詳細設計(API / I/F ファイル) (L23) | 0.2KB | API エンドポイント(メソッド・パス・リクエスト/レスポンス・エラー) |
| | 4. 関数・クラス等プログラムレベル設計 (L28) | 0.1KB | 主要なクラス/サービス/関数のシグネチャと責務 |
| | 5. 主要な処理のプログラムレベル処理フロー (L33) | 0.1KB | 主要処理のフロー(擬似コード / フローチャート) |
| | 6. 対応関係 (L38) | 0.1KB | 機能設計 §… | 実装対象(ファイル/クラス/関数) | 単体試験(test-unit.yml の… |
| | 7. 既知の制約 (L44) | 0.2KB | 実装上の制約で、最終状態を理解するのに要るものだけ(外部依存由来・受け入れた不完全さ・逆起こしの位置… |
| [functional-design.md](functional-design.md) | (全体) | 28.1KB | feature: bundle-editor |
| | 1. アーキテクチャ設計 (L11) | 0.0KB |  |
| | 　1.1. 構成要素 (L13) | 1.9KB | リポジトリ最上位の bundle-editor/ を npm workspaces にし、ライブラリ… |
| | 　1.2. 全体アーキとの関係 (L33) | 0.7KB | ng-apps/・srv/ とは独立した Node のツールで、独自の package.json を… |
| | 　1.3. 技術の選定 (L40) | 1.2KB | 項目 | 採るもの | 理由 | |
| | 2. フロントエンド・UI 機能設計 (L52) | 0.1KB | 本タスクの範囲に画面は無く、利用者はコマンドラインで操作する。画面は UI 閲覧・UI 編集のタスク… |
| | 　2.1. コマンドの一覧 (L56) | 1.8KB | コマンド | 操作 | 書くもの | |
| | 　2.2. inspect の表示 (L70) | 1.0KB | 人が読む表で次を出す。サイト名・serial・ファイルの大きさ・エントリ数、データセットごとの行(フ… |
| | 　2.3. roundtrip の表示 (L77) | 0.6KB | 種類ごと(nvr・八分木のノード・PLY・そのまま写したエントリ)に、扱った件数・一致の件数・不一致… |
| | 　2.4. 終了コード・表示の作法 (L84) | 0.6KB | 終了コード | 意味 | |
| | 3. サーバサイド機能設計 (L95) | 0.3KB | サーバは持たない。この章は core(ライブラリ)の機能を述べる。core の公開 API は、bu… |
| | 　3.1. zip の読み書き (L99) | 1.4KB | 読み: yauzl で中央ディレクトリを読み、エントリを中央ディレクトリ上の位置で識別する(同名のエ… |
| | 　3.2. サイトの構造 (L108) | 1.0KB | 最上位の bundle_<serial.json からサイト名・serial・データセットの一覧を読… |
| | 　3.3. 座標系 (L116) | 0.7KB | パノラマの姿勢と点群は、bundle に書かれたとおりデータセット座標で読む。 |
| | 　3.4. パノラマ(nvr) (L124) | 2.1KB | 容れ物: 先頭 NVR\x01、画像のバイト列、各エントリのサイズ(4 バイト big-endian… |
| | 　3.5. 点群の八分木(Potree 2.0) (L140) | 1.7KB | metadata.json から属性の並び・scale・offset・hierarchy を読み、e… |
| | 　3.6. 間引き点群(PLY) (L150) | 0.6KB | データセットに pointcloud-pcs.ply があるときだけ扱い、無ければ何もしない。 |
| | 　3.7. プロジェクトファイル (L156) | 1.3KB | 形式は JSON で、最上位に version: 1 を持つ。 |
| | 4. 主要な処理の処理方式・シーケンス (L172) | 0.0KB |  |
| | 　4.1. 書き出しの流れ(roundtrip・export 共通) (L174) | 3.5KB | !書き出しの流れ |
| | 　4.2. 並列化・メモリ・進捗 (L224) | 1.5KB | worker プール: nvr 1 本の展開と梱包、八分木のノード 1 つの解凍・復号・再符号化・圧… |
| | 　4.3. 非破壊の守り方 (L237) | 0.8KB | 元 bundle は読み取り専用で開き、書き込みの口を持たない。 |
| | 　4.4. 異常系の扱い (L243) | 2.2KB | どの異常でも、出力先には何も残さず(§4.3)、原因と対象(エントリ名・ノード名など)を表示して終了… |
| | 　4.5. 単体試験の持ち方 (L263) | 0.8KB | サンプル bundle は大きく gitignore 済みのため、単体試験は試験の中で小さな合成デー… |
| | 5. 対応関係 (L271) | 1.1KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| [requirements.md](requirements.md) | (全体) | 9.2KB | feature: bundle-editor |
| | 1. 目的・背景 (L13) | 0.0KB |  |
| | 　1.1. 目的 (L15) | 0.5KB | NavVis の計測データ(bundle)をそのまま NavVis IVION(クラウド)へ上げると… |
| | 　1.2. 利用の流れ (L22) | 0.6KB | 担当者は現地で計測した bundle を事務所に持ち帰り、事務所の PC(主に Windows)でこ… |
| | 2. スコープ (L29) | 0.0KB |  |
| | 　2.1. 対象に含むもの (L31) | 0.3KB | bundle・パノラマ(nvr)・点群(Potree 2.0 の八分木と pointcloud-pc… |
| | 　2.2. 後続タスクで追記するもの (L37) | 0.2KB | マスクの適用(パノラマのぼかし・点群の切り取りと色のぼかし)、UI での閲覧、UI での編集の要件は… |
| | 　2.3. 対象に含まないもの (L41) | 0.1KB | wifi/・logs/・maps/ の加工。 |
| | 3. 機能要件 (L47) | 4.1KB | REQ-1 bundle のストリームでの読み書き |
| | 4. 非機能要件 (L102) | 0.4KB | 性能: 640 MB 級の bundle の roundtrip が数分以内に終わる(目安の値は機能… |
| | 5. 受入基準 (L110) | 1.3KB | この機能が「完成」と言える条件(総合試験の合格条件)。 |
| | 6. 制約・前提 (L123) | 0.0KB |  |
| | 　6.1. 実装上の制約 (L125) | 0.4KB | 置き場所は本リポジトリの最上位 bundle-editor/ とし、独自の package.json… |
| | 　6.2. 既知の制約 (L131) | 0.5KB | metadata.json の hash は NavVis 独自の値で、算出法は分かっていない。元の… |
| [test-functional.md](test-functional.md) | (全体) | 1.9KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.5KB | ケースの正は test-functional.yml(このファイルには書かない)。 |
| | 2. 前提環境 (L18) | 0.3KB | テスト環境 / ログイン / 対象データ |
| | 3. 最新の実施状況 (L24) | 0.5KB | 結果の正は test-functional-results.yml(ケースごとの結果と meta.l… |
| [test-system.md](test-system.md) | (全体) | 3.8KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.7KB | ケースの正は test-system.yml(このファイルには書かない)。 |
| | 2. 前提環境 (L20) | 0.0KB |  |
| | 　2.1. 実行環境 (L22) | 0.5KB | devcontainer(Linux)の Node で、bundle-editor/ を機能設計の手… |
| | 　2.2. 試験データ (L27) | 0.6KB | 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない): |
| | 　2.3. エントリ照合(各ケースから参照する共通手順) (L35) | 0.5KB | ツールを使わない手段(Python の zipfile など)で、比べる 2 つの bundle の… |
| | 　2.4. 後片付けの共通事項 (L42) | 0.3KB | 消してよいのは各ケースが作った temp/bundle-editor-st/<ケース ID/ だけ。… |
| | 3. 最新の実施状況 (L47) | 0.5KB | 結果の正は test-system-results.yml(ケースごとの結果と meta.last_… |
| [test-unit.md](test-unit.md) | (全体) | 1.7KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.7KB | ケースの正は test-unit.yml(このファイルには書かない)。 |
| | 2. 方針 (L20) | 0.2KB | 網羅基準:(分岐網羅 等。YAML meta.coverage_basis と一致させる) |
| | 3. 最新の実施状況 (L26) | 0.5KB | 結果の正は test-unit-results.yml(ケースごとの結果と meta.last_ru… |

## 2. 試験ケース

| ファイル | 種別 | ケース数 | ID 範囲 |
|---|---|---|---|
| [test-functional-results.yml](test-functional-results.yml) | 結果 | 1 | 実行結果(最新: meta.last_run) |
| [test-functional.yml](test-functional.yml) | 定義 | 1 | FT-1 〜 FT-1 |
| [test-system-results.yml](test-system-results.yml) | 結果 | 1 | 実行結果(最新: meta.last_run) |
| [test-system.yml](test-system.yml) | 定義 | 18 | ST-1 〜 ST-O4 |
| [test-unit-results.yml](test-unit-results.yml) | 結果 | 1 | 実行結果(最新: meta.last_run) |
| [test-unit.yml](test-unit.yml) | 定義 | 2 | UT-1 〜 UT-W1 |
