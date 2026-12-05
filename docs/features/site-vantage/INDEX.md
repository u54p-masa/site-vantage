# 索引 — site-vantage

生成物(`scripts/build_doc_index.py`)。手で編集しない。読むべき § をここで決め、ファイルは該当 § だけ読む。

## 1. 文書と節

| ファイル | § | サイズ | 要約 |
|---|---|---|---|
| [README.md](README.md) | (全体) | 31.0KB | feature: site-vantage |
| | 1. ドキュメント (L12) | 0.7KB | V字 | ドキュメント | |
| | 2. 関連タスク (L26) | 29.9KB | 1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。 |
| [detailed-design/ai-label-provider.md](detailed-design/ai-label-provider.md) | (全体) | 11.9KB | 上位は機能設計 §14.16(functional-design/ai-label-provider… |
| | 　15.17. 推論の口 (L3) | 11.6KB |  |
| [detailed-design/ai-label-run.md](detailed-design/ai-label-run.md) | (全体) | 50.4KB | 一覧: GET {instance}/api/site/{siteId}/images を認証付きで… |
| | 　15.6. パノラマの切り出し(main) (L3) | 6.0KB |  |
| | 　15.7. 点群への写し(ラベルの worker) (L52) | 5.7KB | 読み取り: 体積の計測の全解像度の読み取り(§11.4 の volume-reader.ts)を、交… |
| | 　15.8. ラベルの保存の形式と版 (L97) | 3.9KB | 保存先の口(機能設計 §13.3)に置き場「ラベル」を足し、範囲(インスタンスの URL とサイト … |
| | 　15.9. IPC (L144) | 6.6KB | 口の一覧と役割の正は機能設計 §14.4。送り手の検査と Result は §3.2・§3.3 のと… |
| | 　15.10. サービスと画面の部品 (L190) | 4.6KB | 状態 | 持ち主 | 備考 | |
| | 　15.11. 試験の読み取りの口と偽の推論の部品 (L229) | 3.3KB | §3.4 の有効の条件に従い、口を足す。 |
| | 　15.12. 定数 (L254) | 1.6KB | 機能設計で決めた値(距離・割合・格子の大きさ・時間の上限・予算)は機能設計 §14 が正で、置き場だ… |
| | 　15.13. なぜその構造か (L270) | 4.1KB | 方式の選択と理由は機能設計 §14.1。ここにはプログラムの構造の判断だけを書く。 |
| | 　15.14. 単体試験の対象とカバレッジの除外 (L289) | 3.3KB | 単位 | 対象 | 入力の作り方 | |
| | 　15.15. 対応関係 (L310) | 1.5KB | 機能設計 § | 実装対象 | 本章 | |
| | 　15.16. 既知の制約と未決 (L328) | 9.1KB | main の時間の上限(訳 60 秒・切り出し 5 分・プレートの read-text の vlm … |
| [detailed-design/ai-label.md](detailed-design/ai-label.md) | (全体) | 67.8KB | 上位は機能設計 §14(functional-design/ai-label.md・ai-label… |
| | 15. パノラマの物の切り出しと点群のラベル付け (L3) | 1.5KB |  |
| | 　15.1. ファイル構成 (L17) | 19.6KB | !AI のラベル付けのモジュールと境界 |
| | 　15.2. 推論の部品との HTTP の口 (L140) | 7.3KB | 本節の口を使うのは推論の口の local の実装(§15.17.4)だけとする。 |
| | 　15.3. 起動・相手の確かめ・停止 (L220) | 5.4KB | 状態と遷移の正は機能設計 §14.3.7 の図で、ここには状態ごとの時計と受け付けるもの、遷移の決め… |
| | 　15.4. WSL2 の形の起動 (L280) | 2.6KB | 決まったスクリプトはディストリビューションの中の /home/sv/inference/bin/ に… |
| | 　15.5. 導入のジョブ (L299) | 30.9KB | 置き場は %LOCALAPPDATA%\SiteVantage\inference(試験では §15… |
| [detailed-design/base-s05.md](detailed-design/base-s05.md) | (全体) | 23.7KB | 状態遷移の正は機能設計 §2.9.2、応答の扱いは §4.2。実装上の決めごとは次のとおり。 |
| | 5. 主要な処理のプログラムレベル処理フロー (L3) | 0.0KB |  |
| | 　5.1. ログイン (L5) | 1.3KB |  |
| | 　5.2. 認証付きの要求 (L18) | 2.2KB | authorizedFetch(request) の順序は次のとおり。 |
| | 　5.3. 署名付き URL (L40) | 2.4KB | signedBase(dataset) の順序は次のとおり。 |
| | 　5.4. サイトとデータセットの準備 (L62) | 3.4KB | site:open は前のサイトを閉じ、版が未取得なら version.json を読み(下記)、G… |
| | 　5.5. ノードの読み込み (L91) | 2.3KB | 選択(lod-selector.ts): |
| | 　5.6. 座標変換と視点 (L115) | 8.6KB | 全体表示と範囲の表示の箱は、一覧の bounding_box_ を parseContentBox … |
| | 　5.7. キャンセルと失敗の扱い (L160) | 1.3KB | 世代: 照合する段と破棄の範囲は機能設計 §4.7。サイトの世代は handle で使い回さない。デ… |
| | 　5.8. ログ (L168) | 0.5KB | safe-log.ts の引数は固定の事象名と kind・status・データセット ID・件数(c… |
| | 　5.9. 接続先の検証と通信先の判定 (L174) | 1.1KB | normalizeInstanceUrl(input) の規則は機能設計 §2.4.1。形の誤りは … |
| [detailed-design/bim-infer.md](detailed-design/bim-infer.md) | (全体) | 49.8KB | 当てはめの実行(読み取りから保存まで): |
| | 　18.6. 処理フロー (L3) | 2.7KB |  |
| | 　18.7. 推論の部品の側 (L97) | 25.3KB | 値の正は機能設計 §17.5(仮置きの値)。ここには段の分け方、モジュールの入出力と前提、誤りの返し… |
| | 　18.8. 合成の部屋と数え方 (L222) | 6.2KB | 単体試験(pytest)と E2E が同じ部屋を使う。部屋の正は 1 つの定義のファイルに置き、点を… |
| | 　18.9. 定数 (L254) | 3.4KB | 条件(conditions)は main の BIM_FIT_DEFAULTS(shared/bim… |
| | 　18.10. なぜその構造か (L280) | 4.3KB | 方式の選択(場所・ライブラリ・意味分割・点の渡し方・表示・置き場・IFC の生成)の理由は機能設計 … |
| | 　18.11. 単体試験の分け方とカバレッジの除外 (L303) | 4.0KB | 単位 | 対象 | 入力の作り方 | |
| | 　18.12. 対応関係 (L323) | 2.4KB | 機能設計 | 実装対象 | 本章 | |
| | 　18.13. 既知の制約 (L361) | 1.0KB | 点は main の作業の置き場と推論の部品のジョブの置き場の両方に一度ずつ置かれるので、同じ PC … |
| [detailed-design/bim-residual-infer.md](detailed-design/bim-residual-infer.md) | (全体) | 39.3KB | 値の正は機能設計 §19.4・§19.12(仮置きの値)。モジュールは既定値を持たず、要求の con… |
| | 　20.7. 推論の部品の側 (L3) | 18.2KB |  |
| | 　20.8. 合成の部屋と数え方 (L124) | 4.8KB | ファイル | 中身 | |
| | 　20.9. 定数 (L155) | 4.0KB | 条件の既定は BIM_OBJECTS_DEFAULTS、他の値は BIM_OBJECTS_CONST… |
| | 　20.10. なぜその構造か (L206) | 3.4KB | 方式の選択の理由は機能設計 §19.1。ここにはプログラムの構造の判断だけを書く。 |
| | 　20.11. 単体試験の分け方 (L225) | 4.1KB | 単位 | 対象 | 入力の作り方 | |
| | 　20.12. 対応関係 (L246) | 2.7KB | 機能設計 | 実装対象 | 本章 | |
| | 　20.13. 既知の制約 (L287) | 1.5KB | オブジェクト化は、メッシュ化の段の関数の、切り落としが切った面の元の面の番号を返すこと(clip_t… |
| [detailed-design/bim-residual.md](detailed-design/bim-residual.md) | (全体) | 41.9KB | 上位は機能設計 §19(functional-design/bim-residual.md・bim-… |
| | 20. 部材の残りの点群のオブジェクト化 (L3) | 2.2KB |  |
| | 　20.1. ファイル構成 (L18) | 8.1KB | ファイル | 責務(持たないもの) | |
| | 　20.2. データ (L81) | 5.8KB | members の要素のうち kind が object のもの。§18.2.1 の id・seq・… |
| | 　20.3. I/F (L151) | 9.1KB | §18.3.1 の表を次のように広げる。送り手の検査・Result・取り回し番号の扱いは §18.3… |
| | 　20.4. main (L216) | 7.3KB | 状態は §18.4.1 のまま使い、fitting を「推論の部品の段の実行中」と読み替え、実行の種… |
| | 　20.5. renderer (L258) | 7.0KB | §18.5.1 の表に次を加える。 |
| | 　20.6. 処理フロー (L311) | 2.0KB | オブジェクト化の実行(読み取りから保存まで。点の読み取りの繰り返しは §18.6 と同じ): |
| [detailed-design/bim.md](detailed-design/bim.md) | (全体) | 50.0KB | 上位は機能設計 §17(functional-design/bim.md・bim-run.md)で、… |
| | 18. 部材の当てはめによるモデル化 (L3) | 2.3KB |  |
| | 　18.1. ファイル構成 (L19) | 8.5KB | ファイル | 責務(持たないもの) | |
| | 　18.2. データ (L95) | 10.2KB | 長さはすべて m、角はラジアン、座標はサイト座標(倍精度)で持つ。画面の mm と度は bim-fi… |
| | 　18.3. I/F (L195) | 9.4KB | 口の一覧と役割の正は機能設計 §17.8。送り手の検査と Result は §3.2・§3.3 のと… |
| | 　18.4. main (L273) | 8.0KB | 状態は idle・preparing・reading・fitting・fitted(結果を持ち保存を… |
| | 　18.5. renderer (L315) | 11.0KB | 状態 | 持ち主 | 備考 | |
| [detailed-design/bundle-source-2.md](detailed-design/bundle-source-2.md) | (全体) | 19.5KB | 上位は統合の手順 6 の設計(docs/integration-step6-design.md)。手… |
| | 　72.10. IVION にしか無かった機能を bundle で使う (L3) | 19.2KB |  |
| [detailed-design/bundle-source.md](detailed-design/bundle-source.md) | (全体) | 64.2KB | 上位は統合の手順 3 の設計(docs/integration-step3-design.md)の … |
| | 72. 手元の bundle を開く (L3) | 0.4KB |  |
| | 　72.1. サイトの読み込みの口 `SiteSource` (L7) | 4.7KB | ファイル | 中身 | |
| | 　72.2. core を読む口 (L71) | 1.1KB | bundle の読み取りプロセスが bundle-editor の core から使うものは、src… |
| | 　72.3. 読み取りプロセスと、main との間の型 (L79) | 7.3KB | bundle の zip を読むのは、main が Electron の utilityProces… |
| | 　72.4. 作業フォルダ (L124) | 3.9KB | hierarchy.bin・octree.bin を解凍して置く所。workRoot(main が決… |
| | 　72.5. main の側: `BundleSession` (L138) | 12.1KB | 読み取りプロセス(§72.3)への要求を、サイトの読み込みの口 SiteSource(§72.1)へ… |
| | 　72.6. 入口の一覧と `Backend` の分岐 (L202) | 15.2KB | bundle を IVION のインスタンスと同じ入口の一覧に並べ、Backend(src/main… |
| | 　72.7. 画面: 「bundle を開く」と bundle の行 (L289) | 15.8KB | 左パネルの入口の一覧に「bundle を開く」と bundle の行を足し、bundle の行を選ん… |
| | 　72.8. 守り (L380) | 0.8KB | 読み取りプロセスが開くのは、main が open で渡したパスだけ(パスを決めるのは main。レ… |
| | 　72.9. 試験用の見本の bundle (L387) | 2.4KB | e2e/fake-ivion/sample-bundle.ts の makeSampleBundle… |
| [detailed-design/cache-delete.md](detailed-design/cache-delete.md) | (全体) | 13.3KB | 機能設計 §35 を実装の単位へ落とす。要件は §3.35(REQ-600〜REQ-605)。キャッ… |
| | 35. キャッシュのインスタンス単位・サイト単位の削除 (L3) | 0.3KB |  |
| | 　35.1. ファイル構成 (L7) | 1.9KB | ファイル | 新規 / 変更 | 中身 | |
| | 　35.2. 共有の型と純関数(`cache-api.ts`) (L25) | 1.6KB | 名前 | 中身 | |
| | 　35.3. main (L46) | 3.6KB | DiskCache: |
| | 　35.4. renderer のサービス(`cache.service.ts`) (L83) | 2.4KB | 名前 | 中身 | |
| | 　35.5. renderer の行(`instance-panel.ts`・`site-list.ts`) (L107) | 1.7KB | インスタンスの行: .pick の右に formatCacheSize(sizeOf({ insta… |
| | 　35.6. 定数 (L114) | 0.2KB | 名前 | 値 | 置き場 | |
| | 　35.7. 試験の分け方 (L121) | 1.0KB | 単位 | 対象 | 入力の作り方 | |
| | 　35.8. 対応関係 (L132) | 0.2KB | 機能設計 | 本章 | |
| [detailed-design/cache-download.md](detailed-design/cache-download.md) | (全体) | 27.5KB | 機能設計 §49 を実装の単位へ落とす。要件は §3.49(REQ-860〜REQ-867)。PIN… |
| | 49. サイトごとのダウンロード (L3) | 0.3KB |  |
| | 　49.1. ファイル構成 (L7) | 3.9KB | ファイル | 新規 / 変更 | 中身 | |
| | 　49.2. 共有の型と純関数(`cache-api.ts`) (L36) | 0.6KB | 名前 | 中身 | |
| | 　49.3. main (L50) | 3.4KB | CacheService: |
| | 　49.4. renderer のサービス(`cache.service.ts`) (L84) | 1.6KB | 名前 | 中身 | |
| | 　49.5. renderer の部品 (L98) | 2.4KB | site-list.ts: |
| | 　49.6. i18n (L113) | 2.2KB | キー | ja | en | |
| | 　49.7. 試験の分け方 (L139) | 1.7KB | 単位 | 対象 | 入力の作り方 | |
| | 　49.8. 対応関係 (L152) | 0.5KB | 機能設計 | 本章 | |
| | 　49.9. 飛ばした資源の記録と IVION の CDN (L167) | 5.3KB | 機能設計 §49.13。どの資源を・なぜ飛ばしたかを PIN の行に残し、IVION のフロントエン… |
| | 　49.10. 取得できなかったときの詳細なログ (L206) | 5.0KB | 機能設計 §49.14。 |
| [detailed-design/cache.md](detailed-design/cache.md) | (全体) | 44.8KB | 上位は機能設計 §7。方式・状態遷移・画面・口の一覧はそちらが正で、ここには実装の契約と構造だけを書… |
| | 8. ディスクキャッシュとサイトの PIN (L3) | 0.3KB |  |
| | 　8.1. ファイル構成 (L7) | 4.7KB | 新規はメインの src/main/cache/ にまとめる。純関数・ファイルの I/O・仕事の段取り… |
| | 　8.2. 保存形式 (L55) | 7.1KB | <userData/cache/ |
| | 　8.3. 設定 (L129) | 0.7KB | settings.json(§2.1)に cacheLimits: {cloud, pano} を足… |
| | 　8.4. IPC と結果 (L136) | 3.0KB | 口の一覧と役割は機能設計 §7.12。引数の検証は shared/cache-api.ts で、合わ… |
| | 　8.5. 上限と追い出し (L174) | 1.6KB | 上限・使用量・追い出しは点群の側とパノラマ写真の側で別々に数える。2D マップ・API の応答・アイ… |
| | 　8.6. 処理フロー (L184) | 9.6KB | readHierarchy・readNode の順序は次のとおり。版が null か、キャッシュが無… |
| | 　8.7. なぜその構造か (L257) | 1.4KB | 判断 | 採らなかった案と理由 | |
| | 　8.8. 単体試験の分け方と対応関係 (L269) | 1.4KB | 純関数(cache-key.ts・eviction.ts・dataset-version.ts・hi… |
| | 　8.9. 既知の制約 (L286) | 0.6KB | 使用量は記録の大きさの合計で、ファイルシステムの端数と索引のファイルを含まないので、ディスクの実際の… |
| | 　8.10. オフライン (L292) | 13.9KB | 振る舞いの正は機能設計 §7.15。ここには判定・記録・流れの契約と、変わる関数を書く。キャッシュか… |
| [detailed-design/cad-convert.md](detailed-design/cad-convert.md) | (全体) | 44.2KB | 機能設計は functional-design.md §67(functional-design/c… |
| | 67. CAD 変換の部品(STEP・IGES・BREP のネイティブ変換) (L3) | 0.9KB |  |
| | 　67.1. ファイル構成 (L7) | 8.5KB | ファイル | 中身 | |
| | 　67.2. データ (L68) | 3.0KB | cad/ |
| | 　67.3. IPC の口の値の形と検証 (L112) | 1.4KB | 送り手の検査と Result は §3.2・§3.3 のとおり。失敗は種別 cad と reason… |
| | 　67.4. 導入のジョブ (L128) | 4.9KB | 各段は cad:install-progress を送る。段の名前は check・env・verif… |
| | 　67.5. 変換 (L166) | 4.7KB | sequenceDiagram |
| | 　67.6. renderer の切り替え (L217) | 3.9KB | OcctConvertSwitch.convert(bytes, format, signal, o… |
| | 　67.7. 面の割り方と単位 (L242) | 2.1KB | wasm(occt.worker.ts の deflectionParamsFor)と同じ値を、Oc… |
| | 　67.8. 見せ方と設定のダイアログ (L261) | 7.4KB | <sv-cad-convert-badge は 3D 表示の上端の中央(<sv-load-badge… |
| | 　67.9. 試験の口 (L315) | 1.2KB | 本体 §3.4 の 3 つの条件がそろうときだけ置く。 |
| | 　67.10. なぜその構造か (L328) | 2.1KB | 切り替えを model-load.service.ts でなく ModelLoader の変換の口に… |
| | 　67.11. 既知の制約と後の拡張 (L339) | 1.0KB | cad:convert のバイト列は IPC の写しで運ぶので、大きなモデルでは renderer … |
| | 　67.12. 対応関係 (L346) | 1.3KB | 機能設計 | 本章 | 単体試験 | |
| | 　67.13. 単体試験の分け方 (L359) | 1.2KB | main と shared: 偽の spawn(決めた行と終了コードを返す)・偽の createVe… |
| [detailed-design/center-layout.md](detailed-design/center-layout.md) | (全体) | 49.7KB | 機能設計は functional-design.md §58。移植元は無い(bundle-edito… |
| | 58. 中央パネルの分割レイアウトとペインの選択 (L3) | 0.2KB |  |
| | 　58.1. ファイル構成 (L7) | 2.9KB | ファイル | 区分 | 中身 | |
| | 　58.2. 設定の型(`bridge-api.ts`) (L35) | 1.2KB | export const PANE_KINDS = ['view3d', 'map', 'eleva… |
| | 　58.3. `center-layout.ts`(純関数) (L53) | 2.7KB | 定数: |
| | 　58.4. 設定の保存(`settings-store.ts`) (L80) | 0.7KB | normalizeSettings(o, instanceIds, centerDefault = … |
| | 　58.5. `Viewport` のペインの並び (L86) | 1.7KB | 中央パネルの部品(sv-viewport)は .layout(縦の flex)を持ち、上の段(.ro… |
| | 　58.6. `PaneMenu`(`pane-menu.ts`) (L96) | 0.9KB | 入力: slot: PaneSlot、layout: CenterLayout。出力: change… |
| | 　58.7. 副ペインのパス(`view-engine.ts`・`cloud-edl.ts`) (L102) | 3.4KB | export interface SubViewFrame { |
| | 　58.8. `elevation-camera.ts`(純関数) (L142) | 2.5KB | ElevationView = { cu: number; cz: number; height: … |
| | 　58.9. `ElevationPane`(`elevation-pane.ts`) (L155) | 2.5KB | 入力: slot・facing・host: ElevationHost。テンプレートは <canva… |
| | 　58.10. 複数のカメラの LOD (L166) | 0.9KB | LodSelector.select(view: LodCamera | readonly LodC… |
| | 　58.11. `FloorMap` (L172) | 0.8KB | 見出しの行の閉じる・開くのボタンを除く。.head は canvas の上に重ねる帯(positio… |
| | 　58.12. 試験の口と試験の設定の種 (L177) | 0.6KB | TestOptions.centerLayout: 'legacy' | 'default' | n… |
| | 　58.13. 単体試験の対象とカバレッジの除外 (L184) | 0.8KB | 対象: hover-menu.ts の HoverMenu、view-ops-menu.ts の v… |
| | 　58.14. 対応関係 (L189) | 0.4KB | 機能設計 | 詳細設計 | |
| | 　58.15. 立面のペインのクロップ (L206) | 4.7KB | 保存(src/shared/crop.ts・bridge-api.ts・settings-store… |
| | 　58.16. プライマリ以外の 3D 表示のペイン(段階 ③) (L225) | 10.7KB | 型(bridge-api.ts): PANE_KINDS = ['view3d', 'map']。P… |
| | 　58.17. 視点の操作のボタンとパネル(`view-ops-menu.ts`・`view-ops-panel.ts`・`view-ops-floating.ts`・`hover-menu.ts`) (L236) | 11.2KB | 機能設計 §58.15 を実現する。パネルの中身(カメラの段と、向きと鍵の組の段)は 1 つの部品 … |
| [detailed-design/cloud-settings.md](detailed-design/cloud-settings.md) | (全体) | 21.0KB | 上位は機能設計 §47(functional-design/cloud-settings.md)。移… |
| | 47. 点群の表示の設定 (L3) | 0.4KB |  |
| | 　47.1. ファイル構成 (L7) | 2.2KB | ファイル | 変えること | |
| | 　47.2. `cloud-display.ts` (L29) | 5.0KB | export const POINT_COLOR_MODES = ['rgb', 'dataset'… |
| | 　47.3. 設定の保存と読み直し (L84) | 1.6KB | AppSettings に pointColorMode: PointColorMode・edl: … |
| | 　47.4. 点の材質と描き方 (L92) | 1.4KB | 共有の uniform に uColorMode(0 カラー、1 データセットの色、2 単色)・uM… |
| | 　47.5. エッジの強調(`cloud-edl.ts`) (L99) | 1.7KB | bundle-editor の cloud-depth.ts のエッジの強調の分(CLOUD_EDL… |
| | 　47.6. `SiteViewController` と区画 (L120) | 6.9KB | export interface CloudDisplay { readonly colorMode… |
| | 　47.7. 単体試験の方針 (L137) | 0.7KB | cloud-display.ts の純関数(丸め・検証・読み直し・preset と値と上限の変更・色… |
| | 　47.8. 対応関係 (L142) | 0.6KB | 要件 | 機能設計 | 詳細設計 | 単体試験 | 機能試験 | |
| [detailed-design/crop-view.md](detailed-design/crop-view.md) | (全体) | 13.7KB | 上位は機能設計 §45(functional-design/crop-view.md)。値と振る舞い… |
| | 45. クロップ中の視点と向きのボタン (L3) | 0.6KB |  |
| | 　45.1. ファイル構成 (L7) | 1.9KB | ファイル | 変更 | 責務 | |
| | 　45.2. `orbit-camera.ts` の足し分 (L22) | 0.7KB | export interface OrbitState { / 既存の target・distanc… |
| | 　45.3. `cloud-preset.ts` (L34) | 2.2KB | export type OrientButton = 'top' | 'bottom' | 'sid… |
| | 　45.4. `SiteViewController` (L59) | 3.8KB | orient(button: OrientButton): boolean; |
| | 　45.5. `CloudNavigator.flyTo` (L75) | 0.6KB | ナビゲータの状態が pitchMax を持つオービットなら、setOrbit(orbitThroug… |
| | 　45.6. `PanoViewController#select` (L79) | 1.5KB | 点群の表示の間(今のパノラマが無い)は、箱があれば cropHasPano(箱, g.base.ca… |
| | 　45.7. 向きのボタンの UI (L95) | 1.5KB | orient-icon.ts: @Component({ selector: 'sv-orient-… |
| | 　45.8. 試験の口 (L111) | 0.3KB | ProbeDollhouse に view: { position: [x, y, z]; yaw;… |
| | 　45.9. E2E の見本 (L115) | 0.2KB | e2e/crop-view.spec.ts。偽 IVION の Alpha 現場でクロップを入れて画… |
| [detailed-design/crop.md](detailed-design/crop.md) | (全体) | 81.1KB | 上位は機能設計 §9。移植元は BE src/renderer/view/crop-box.ts・c… |
| | 10. 点群のクロップ表示 (L3) | 0.5KB |  |
| | 　10.1. ファイル構成 (L7) | 5.2KB | ファイル | 移植元 | 変更点・責務 | |
| | 　10.2. データ (L37) | 2.4KB | 項目 | 内容 | |
| | 　10.3. I/F (L65) | 1.5KB | 引数 SettingsPatch に crop?: {instanceId, siteId, box… |
| | 　10.4. 責務と構造 (L80) | 3.4KB | 箱の正は表示の側で 2 段に分ける。ドラッグの間は CropController が持ち、動くたびに… |
| | 　10.5. 切り取りの精度 (L98) | 2.0KB | ノードごとに、ノード基準の座標 l(§5.6 の段 3)からクロップの箱の座標への行列 K = C … |
| | 　10.6. LOD と入れたときの箱 (L112) | 2.3KB | LodSelector.select は任意の引数でクロップの有向の箱を受ける。判定の順は、上限の打… |
| | 　10.7. 取っ手 (L126) | 6.1KB | 取っ手の位置はすべてサイト座標で求め、cloud-camera.ts の写像で画面の px と奥行き… |
| | 　10.8. 流れと状態 (L163) | 1.8KB | サイトの切り替え: CropService は、選択中のインスタンスの ID とサイトの ID の組… |
| | 　10.9. 定数 (L176) | 1.0KB | 置き場は crop-box.ts(保存の範囲は shared/crop.ts、件数は shared/… |
| | 　10.10. 対応関係 (L194) | 2.7KB | 単体試験のケースは単体試験仕様のパーツ test-unit/crop.yml(保存の形・IPC・箱の… |
| | 　10.11. 既知の制約 (L211) | 0.4KB | 境界の点: シェーダの判定は 32 ビットなので、箱の面の上にちょうど載る点は、丸めで描かれたり描か… |
| | 　10.12. 2D フロアマップの箱 (L216) | 8.8KB | 上位は機能設計 §9.11。純関数は view/map-crop.ts、描画とポインタの振り分けは … |
| | 　10.13. 箱の編集の入切 (L293) | 3.6KB | 上位は機能設計 §9.12。状態は CropService の signal、3D は CropCo… |
| | 　10.14. 隠れた辺の点線・頂点の回転と垂直変形の取っ手・ギズモの表示 (L336) | 13.0KB | 上位は機能設計 §9.13。幾何と当たりは crop-box.ts、出し入れの状態は crop-ha… |
| | 　10.15. クロップのモード (L430) | 25.8KB | 上位は機能設計 §9.14。設定の形と検証は shared/crop-mode.ts、幾何は vie… |
| [detailed-design/dollhouse.md](detailed-design/dollhouse.md) | (全体) | 45.6KB | 上位は機能設計 §11(ドールハウス・オービット・階の切り取り)と §2.5.2・§2.6(点の大き… |
| | 12. 点群のドールハウス表示・オービット・階の切り取り・点の描き方 (L3) | 1.3KB |  |
| | 　12.1. ファイル構成 (L7) | 6.7KB | ファイル | 移植元 | 変更点・責務 | |
| | 　12.2. データ (L42) | 4.1KB | site:model の値は {floors: FloorView[]}。FloorView は次の… |
| | 　12.3. I/F (L89) | 1.6KB | 引数は handle。開いているサイトの番号でなければ aborted。 |
| | 　12.4. カメラ (L108) | 3.6KB | OrbitState は {target, distance, yaw, pitch, fov}。y… |
| | 　12.5. 階の切り取りの精度(2026-11-07 に廃止) (L133) | 1.1KB | 階の切り取りは 2026-11-07 に廃止した(機能設計 §11.5)。それまでは、ノードごとにノ… |
| | 　12.6. LOD(2026-11-07 に階の切り取りの分を廃止) (L139) | 0.5KB | 2026-11-07 まで LodSelector.select は任意の引数で天井の高さを受け、天… |
| | 　12.7. 流れと状態 (L143) | 8.3KB | signal: mode(ViewMode)、camera({value: 'firstPerson… |
| | 　12.8. 定数 (L179) | 1.3KB | 置き場は orbit-camera.ts・ceiling.ts(保存の件数は shared/site… |
| | 　12.9. 単体試験の分け方 (L202) | 2.2KB | 対象 | 試し方 | |
| | 　12.10. 対応関係 (L218) | 1.8KB | 単体試験のケースは単体試験仕様のパーツ test-unit/dollhouse.yml の desi… |
| | 　12.11. 既知の制約 (L235) | 0.7KB | 境界の点: シェーダの判定は 32 ビットなので、内積が閾値にちょうど載る点は、丸めで描かれたり描か… |
| | 　12.12. ドールハウスの判定と法線 (L242) | 8.4KB | NodeDecodeInput.normals が真のとき、attributes の名前を小文字で比… |
| | 　12.13. 点の大きさの方式 (L291) | 2.3KB | 設定 pointSizeMode は 'fixed'・'attenuated'(既定 'attenu… |
| | 　12.14. 背景色 (L301) | 1.1KB | 設定 background は #rrggbb(小文字の 16 進 6 桁)で、既定 #000000… |
| [detailed-design/hide-volume-fill.md](detailed-design/hide-volume-fill.md) | (全体) | 23.4KB | 機能設計 §62.14.10〜§62.14.12(塗りの見え方)・§62.3(トグル hide-vo… |
| | 　62.24. 塗り(縞の面と塗る範囲) (L3) | 23.0KB |  |
| [detailed-design/hide-volume-guest.md](detailed-design/hide-volume-guest.md) | (全体) | 12.6KB | 統合の手順 4a(docs/integration-step4-design.md §5.6)。マス… |
| | 　62.28. 客のセッション (L3) | 12.2KB |  |
| [detailed-design/hide-volume-map.md](detailed-design/hide-volume-map.md) | (全体) | 8.7KB | 機能設計 §62.7(パーツ hide-volume.md)と、そこから直した §62.4.3・§6… |
| | 　62.27. 2D フロアマップでの表示と操作 (L3) | 8.3KB |  |
| [detailed-design/hide-volume-orientation.md](detailed-design/hide-volume-orientation.md) | (全体) | 23.8KB | 機能設計 §62.15(パーツ hide-volume-orientation.md)と、そこから直… |
| | 　62.25. 立体の向き(基準の点・向き・局所座標の形) (L3) | 23.5KB |  |
| [detailed-design/hide-volume-point-display.md](detailed-design/hide-volume-point-display.md) | (全体) | 11.4KB | 機能設計 §62.4.11(パーツ hide-volume-session.md)と、そこから直した… |
| | 　62.26. 作成・編集中の点群の見せ方 (L3) | 11.1KB |  |
| [detailed-design/hide-volume-session.md](detailed-design/hide-volume-session.md) | (全体) | 45.7KB | 機能設計 §62.4(パーツ hide-volume-session.md)。移植元は mmview… |
| | 　62.15. セッションの状態と遷移(`view/hide-volume-session.ts`) (L3) | 5.2KB |  |
| | 　62.16. 形状編集の幾何(`hide-volume-session.ts`) (L62) | 5.4KB | どの関数も局所の値で受けて返す。ハンドルの持ち手は視線を hideRayToLocal で局所へ戻し… |
| | 　62.17. 移動・回転・再配置 (L90) | 5.3KB | ギズモは 3D モデルの TransformGizmo(view/model3d/gizmo.ts)… |
| | 　62.18. 入力の持ち手(`view/hide-volume-handles.ts` の `HideSessionInput`) (L126) | 10.6KB | PointerClaim を実装し、SiteViewController.useHideSessio… |
| | 　62.19. ハンドルの層(`view/hide-volume-handles.ts` の `HideHandleLayer`) (L178) | 2.4KB | 描くもの | 見た目(HIDE_HANDLE_STYLE。mmview2 pc-hide-volum… |
| | 　62.20. 操作パネル(`app/hide-volume-ops-panel.ts`) (L195) | 6.1KB | 部品 sv-hide-volume-ops-panel(入力なし)。中身・class・CSS の値は… |
| | 　62.21. 浮く窓と埋め込み (L238) | 4.6KB | HideVolumePanelSettings = dock('embed' \| 'float')… |
| | 　62.22. メニュー・入口・排他 (L263) | 3.1KB | ViewMenu: ViewMenuItem に 'hideVolume'、入力 clearSpac… |
| | 　62.23. 試験の口(セッション) (L277) | 2.2KB | HideVolumeProbe のキー: outlines・preview(§62.14.8)・se… |
| [detailed-design/hide-volume.md](detailed-design/hide-volume.md) | (全体) | 49.8KB | 機能設計は functional-design.md §62(パーツ hide-volume.md・… |
| | 62. スペースクリア(立体の中の点群を描かない) (L3) | 1.0KB |  |
| | 　62.1. ファイル構成 (L7) | 5.5KB | ファイル | 区分 | 中身 | |
| | 　62.2. データ(`src/shared/hide-volume.ts`) (L48) | 3.2KB | 型・関数 | 中身 | |
| | 　62.3. 設定の保存 (L70) | 0.7KB | Settings.hideVolumes: readonly HideVolumeRow[](既定 … |
| | 　62.4. 純関数(`src/renderer/view/hide-volume.ts`) (L77) | 2.9KB | 関数・定数 | 中身 | |
| | 　62.5. 材質(`cloud-material.ts`) (L98) | 1.5KB | 共有の uniform に uHideCount(int、既定 0)と uHideTable(cre… |
| | 　62.6. `CloudView` と `SiteViewController` (L106) | 1.0KB | setHideShapes(shapes): 先頭の上限の立体を持ち、原点を求め、表を共有のテクスチ… |
| | 　62.7. `HideVolumeService` (L114) | 5.8KB | 持つもの | 中身 | |
| | 　62.8. 3D 表示の配線(`viewport.ts`) (L154) | 1.1KB | effect: hide.shapes() を controller.view.setHideSha… |
| | 　62.9. 2D フロアマップ (L163) | 0.1KB | 作成・編集中の立体の表示と操作は §62.27(パーツ hide-volume-map.md)。ほか… |
| | 　62.10. 区画(`hide-volume-panel.ts`・`hide-volume-ui.ts`) (L167) | 8.6KB | sv-hide-volume-panel を RightPanel の区画 hideVolume の… |
| | 　62.11. 辞書 (L211) | 2.7KB | 名前空間 hideVolume(ja / en)。mmview2 の辞書(pc-hide-volum… |
| | 　62.12. 対応関係と単体試験の分け方 (L228) | 4.3KB | 機能設計 | 詳細設計 | |
| | 　62.13. プロジェクトエクスプローラーとの結合 (L269) | 0.6KB | 機能設計 §62.13・§63.4〜§63.6。project-ports.ts の Project… |
| | 　62.14. 3D 表示の枠線の層(`hide-volume-layer.ts`) (L277) | 9.6KB | 機能設計 §62.14。描き方と値の元は mmview2 の pc-hide-volume-scen… |
| [detailed-design/left-select.md](detailed-design/left-select.md) | (全体) | 16.1KB | 機能設計 §57 を実装の単位へ落とす。要件は §3.57(REQ-940〜REQ-946)。サービ… |
| | 57. 左パネルの選択と開く・情報のサブパネル (L3) | 0.4KB |  |
| | 　57.1. ファイル構成 (L7) | 2.4KB | ファイル | 新規 / 変更 | 中身 | |
| | 　57.2. 状態の名前 (L28) | 0.5KB | 意味 | インスタンス | サイト | 保存 | |
| | 　57.3. サービス (L35) | 1.4KB | SiteService.pickSite(site): pickedSite を替えるだけ。site… |
| | 　57.4. `info-rows.ts`(純関数) (L47) | 1.3KB | 名前 | 中身 | |
| | 　57.5. 部品 (L55) | 1.3KB | <sv-info-subpanel: 入力は heading・rows(InfoRow[] か nu… |
| | 　57.6. 行 (L62) | 1.5KB | site-list.ts: li.item に class.selected・[class.open… |
| | 　57.7. E2E の支え (L68) | 0.8KB | AppHandle.openSite(name): 左パネルの site の節を出し、siteIte… |
| | 　57.8. 単体試験の方針 (L76) | 1.0KB | サービスは service-fakes.ts の siteHarness・instanceHarne… |
| | 　57.9. 対応関係 (L83) | 0.4KB | 機能設計 | 本章 | 単体試験 | |
| | 　57.10. サブパネルの開閉 (L94) | 1.4KB | LeftInfoService(providedIn: 'root'): instanceOpen・… |
| | 　57.11. サイトの情報のキャッシュの行 (L101) | 2.3KB | 名前 | 中身 | |
| | 　57.12. i18n(2026-11-06 に足したもの) (L115) | 0.9KB | キー | ja | en | |
| [detailed-design/left-toolbar.md](detailed-design/left-toolbar.md) | (全体) | 8.3KB | 機能設計 §23 を実装の単位へ落とす。要件は §3.23(REQ-370〜REQ-375)。右パネ… |
| | 24. 左パネルの左ツールバー (L3) | 0.2KB |  |
| | 　24.1. ファイル構成 (L7) | 1.9KB | ファイル | 新規 / 変更 | 中身 | |
| | 　24.2. 設定(`settings.json` の `panels.left`) (L24) | 0.8KB | キー | 型 | 既定 | 備考 | |
| | 　24.3. `left-toolbar-layout.ts`(純関数) (L36) | 1.3KB | 名前 | 中身 | |
| | 　24.4. `<sv-left-toolbar>` (L51) | 1.1KB | 注入: SettingsService(開閉と節)、I18nService、InstanceServ… |
| | 　24.5. `<sv-left-panel>` (L60) | 0.7KB | 注入: SettingsService・InstanceService・SiteService(pa… |
| | 　24.6. `AppShell` と `TopBar` (L68) | 0.4KB | 列: grid-template-columns の先頭に LEFT_TOOLBAR_PX px の… |
| | 　24.7. E2E の支え (L73) | 0.7KB | openLeftSection(page, id): left-tool-<id の aria-pr… |
| | 　24.8. 単体試験の方針 (L79) | 0.6KB | left-toolbar-layout.ts と left-sections.ts は値を直接渡して… |
| [detailed-design/linux-package.md](detailed-design/linux-package.md) | (全体) | 11.1KB | 機能設計 §28 を実装の単位へ落とす。要件は §3.28(REQ-480〜REQ-486)。Win… |
| | 29. Ubuntu 向けの実行形式 (L3) | 0.3KB |  |
| | 　29.1. ファイル構成 (L7) | 1.7KB | ファイル | 新規・変更 | 役割 | |
| | 　29.2. 組み立ての段取り(`package-linux.ts` の `main`) (L24) | 1.6KB | 1. process.platform === 'linux' かつ process.arch ==… |
| | 　29.3. electron-builder の設定(`linuxBuilderConfig`) (L36) | 1.4KB | Windows の builderConfig と同じ値(directories・asar: fal… |
| | 　29.4. 起動の包み (L50) | 0.9KB | site-vantage-launcher.sh の決め方は機能設計 §28.2 の 1〜4 で、次… |
| | 　29.5. 推論の部品の導入先の既定(`platformInferenceRoot`) (L61) | 1.0KB | platformInferenceRoot({ platform, env, home }) は次の… |
| | 　29.6. 確かめ (L73) | 1.8KB | 項目の名前(VerifyItem)に site-vantage・PE・Mach-O・リンク・AppI… |
| | 　29.7. 定数 (L86) | 0.4KB | 名前 | 値 | 置き場 | |
| | 　29.8. 単体試験の対象 (L96) | 1.0KB | 単位 | 対象 | 入力の作り方 | |
| | 　29.9. 既知の制約 (L109) | 0.5KB | 起動の包みは unshare の結果で決めるので、AppArmor が unshare と Elec… |
| [detailed-design/map-fast.md](detailed-design/map-fast.md) | (全体) | 10.6KB | 上位は機能設計 §37(functional-design/map-fast.md)。フロアマップの… |
| | 37. 2D フロアマップの速い表示 (L3) | 0.4KB |  |
| | 　37.1. ファイル構成 (L7) | 1.1KB | ファイル | 変えること | |
| | 　37.2. 共有の型(`viewer-api.ts`) (L18) | 1.1KB | export const VIEWER_CHANNELS = { panoramas: 'viewe… |
| | 　37.3. main (L33) | 4.0KB | / 同時に読むエントリの数。 / |
| | 　37.4. renderer (L71) | 2.7KB | deps の bridge に viewerTiledMaps を足す。deps に now?: (… |
| | 　37.5. 単体試験の方針 (L90) | 0.6KB | tiled-map.ts の目次とエントリは、作った .nvr を範囲で返す偽の probe・fet… |
| | 　37.6. 対応関係 (L97) | 0.4KB | 機能設計 | 本章 | |
| [detailed-design/map-gizmo.md](detailed-design/map-gizmo.md) | (全体) | 10.3KB | 上位は機能設計 §71(functional-design/map-gizmo.md)。手本は mm… |
| | 71. 2D フロアマップのギズモ (L3) | 0.3KB |  |
| | 　71.1. ファイル構成 (L7) | 0.8KB | ファイル | 中身 | |
| | 　71.2. `map-gizmo.ts` (L19) | 3.2KB | 名前 | 値 | 意味 | |
| | 　71.3. スペースクリア(`map-hide-volume.ts`) (L54) | 0.8KB | mapHideGizmoSpec(session, moveWithRotate): セッションか形… |
| | 　71.4. 3D モデル(`model3d/map-model3d.ts`) (L60) | 1.5KB | MapModelGizmoInput: rows・selectedId・mode・space・bus… |
| | 　71.5. 地図の配線(`floor-map.ts`) (L69) | 3.3KB | 状態: #gizmos(最後に描いた { target, id, spec, layout } の列… |
| [detailed-design/map-poi.md](detailed-design/map-poi.md) | (全体) | 6.3KB | 上位は機能設計 §41(functional-design/map-poi.md)。フロアマップの詳… |
| | 41. 2D フロアマップの POI (L3) | 0.2KB |  |
| | 　41.1. ファイル構成 (L7) | 0.8KB | ファイル | 変えること | |
| | 　41.2. `map-poi.ts` (L17) | 1.8KB | / 地図に描く POI(PoiService.shownPois の行)。 / |
| | 　41.3. `PoiService` に足すもの (L39) | 0.7KB | / 表示の木の判定(setShown で替える。既定は出さない)。 / |
| | 　41.4. `<sv-floor-map>` に足すもの (L52) | 1.6KB | #floorPois = computed(() = floorPois(poi.shownPois… |
| | 　41.5. 単体試験の方針 (L62) | 0.4KB | map-poi.ts の 3 つの関数(階の絞り込み・画面の外・重なりの順・描く順・当たりの重なり)… |
| | 　41.6. 対応関係 (L67) | 0.4KB | 要件 | 機能設計 | 詳細設計 | 単体試験 | 機能試験 | |
| [detailed-design/mask-export.md](detailed-design/mask-export.md) | (全体) | 42.1KB | 書き出しは core の sharp(native)を使うので、Electron のプロセスでは動か… |
| | 　73.7. 書き出しの道具の見つけ方 (L3) | 2.6KB |  |
| | 　73.8. 書き出し (L28) | 11.1KB | ファイル | 中身 | |
| | 　73.9. 書き出しの画面(レンダラ) (L110) | 10.7KB | 統合の手順 4 の設計 §5.5 の「書き出し」。区画「マスク」に「書き出し…」・進み具合の行・結果… |
| | 　73.10. 配布物(書き出しの道具の同梱) (L175) | 9.2KB | 配布物(Windows の exe と Ubuntu の AppImage・.deb)は、§73.7… |
| | 　73.11. 機能試験(E2E)の見本と手順 (L254) | 8.0KB | 区画「マスク」の E2E(FT-5044〜FT-5055。機能試験の一覧は test-functio… |
| [detailed-design/mask-pano-2.md](detailed-design/mask-pano-2.md) | (全体) | 18.9KB | 段 4c(設計 docs/integration-step4-design.md §5.11 の「入… |
| | 　73.24. 区画「マスク」の追加のメニューと、パノラマのマスクの一覧 (L3) | 12.1KB |  |
| | 　73.25. パノラマの 2D マスクの E2E (L106) | 6.4KB | 段 4c(§73.18〜§73.24)を、作ったアプリと本物の CLI で通して見る(機能試験 FT… |
| [detailed-design/mask-pano.md](detailed-design/mask-pano.md) | (全体) | 46.6KB | 段 4c(統合の手順 4。設計 docs/integration-step4-design.md §… |
| | 　73.18. パノラマの 2D マスクのデータの通り道 (L3) | 10.6KB |  |
| | 　73.19. パノラマの 2D マスクの形の操作と、画面 ↔ 緯度・経度 (L79) | 5.9KB | 段 4c の編集の画面が使う、形の操作と投影(純粋な関数。画面にも main にも依らない)。値は … |
| | 　73.20. パノラマの 2D マスクの置き方(状態機械) (L119) | 2.2KB | 新規 src/renderer/view/pano-mask-tool.ts。計測の step()(… |
| | 　73.21. パノラマの 2D マスクのセッション (L142) | 9.1KB | 新規 src/renderer/services/mask-pano-session.ts(Mask… |
| | 　73.22. パノラマの 2D マスクの操作パネル (L201) | 5.8KB | 新規 src/renderer/app/mask-pano-ops.ts(MaskPanoOps、セ… |
| | 　73.23. 写真の上の見せ方と入力 (L234) | 12.4KB | パノラマの表示の上に、今のパノラマに付いたマスクの輪郭・置いている途中の線・ハンドル・塗りを出し、ポ… |
| [detailed-design/mask-preview-2.md](detailed-design/mask-preview-2.md) | (全体) | 50.2KB | 区画の処理(ぼかし・モザイク・べた塗り)を、書き出しと同じ計算で今のパノラマに当てて見せる(統合の設… |
| | 　73.14. パノラマのプレビュー(正距円筒・キューブ) (L3) | 19.0KB |  |
| | 　73.15. 当たる範囲の重ね表示 (L101) | 14.9KB | 区画ごとに、今のパノラマの画素のうち区画が当たる所と、当たって見えているか隠れているかを、パノラマの… |
| | 　73.16. 点群のプレビュー (L187) | 15.8KB | 入の間、点群の表示で、切り取りの区画の中の点を描かず、ほかの区画(べた塗り・平均色・ぼかす・モザイク… |
| [detailed-design/mask-preview-3.md](detailed-design/mask-preview-3.md) | (全体) | 11.1KB | 段 4b(§73.12〜§73.16)を、作ったアプリと本物のヘルパー(packages/cli/d… |
| | 　73.17. プレビューと数え上げの E2E (L3) | 10.8KB |  |
| [detailed-design/mask-preview.md](detailed-design/mask-preview.md) | (全体) | 42.3KB | パノラマのプレビュー・重ね表示・点群のプレビュー・写るパノラマの数え上げは、どれも core の s… |
| | 　73.12. マスクのヘルパー(プレビューと数え上げの土台) (L3) | 27.2KB |  |
| | 　73.13. 写るパノラマの数え上げ(レンダラ) (L200) | 14.7KB | §73.12 のヘルパーに数え上げを頼むきっかけと、届いた数の表示(機能設計 §73.8)。プレビュ… |
| [detailed-design/mask.md](detailed-design/mask.md) | (全体) | 37.8KB | 上位は統合の手順 4 の設計(docs/integration-step4-design.md)の … |
| | 73. マスク (L3) | 0.4KB |  |
| | 　73.1. 区画の形の換算 (L7) | 5.9KB | core の区画(Volume)と、スペースクリアと同じ編集の形(姿勢と局所の多角形)を行き来する純… |
| | 　73.2. 読み取りプロセスのプロジェクトの口 (L61) | 5.8KB | プロジェクトのファイルは、bundle を開いている読み取りプロセス(§72.3)が読み書きする。m… |
| | 　73.3. 機能の口と IPC (L115) | 3.0KB | ファイル | 中身 | |
| | 　73.4. `MaskService`(レンダラ) (L146) | 8.6KB | ファイル | 中身 | |
| | 　73.5. 区画「マスク」と属性の欄(レンダラ) (L210) | 8.8KB | 統合の手順 4 の設計 §5.5 の画面のうち、書き出し(§73.9)を除いたもの。作りはスペースク… |
| | 　73.6. 輪郭とメニュー(3D 表示) (L268) | 4.6KB | viewport は HideVolumeLayer をもう 1 つ持つ: groupName: M… |
| [detailed-design/measure-2.md](detailed-design/measure-2.md) | (全体) | 22.6KB | 上位は機能設計 §12.4・§12.5・§12.7・§12.8・§12.16。種類を 17 に増やし… |
| | 　13.16. IVION にそろえた種類とキー操作 (L3) | 9.7KB |  |
| | 　13.18. 計測の編集と表示の操作 (L62) | 12.5KB | 上位は機能設計 §12.18。編集の計算(移動・回転・複製・色・入力の確かめ・フォルダの並び・補助平… |
| [detailed-design/measure-coords.md](detailed-design/measure-coords.md) | (全体) | 10.2KB | 機能設計 §12.22 の実現。地理基準の形と読みは shared とメイン、proj4 による変換… |
| | 　13.22. 計測の座標系 (L3) | 9.9KB |  |
| [detailed-design/measure-map-edit.md](detailed-design/measure-map-edit.md) | (全体) | 10.7KB | 上位は機能設計 §12.21。地図のギズモは 3D モデル・スペースクリアと共有の部品(map-gi… |
| | 　13.21. 2D フロアマップでの計測の編集 (L3) | 10.3KB |  |
| [detailed-design/measure-map.md](detailed-design/measure-map.md) | (全体) | 8.8KB | 上位は機能設計 §12.17。地図の見え方の換算(siteToScreenAffine。詳細設計 §… |
| | 　13.17. 2D フロアマップでの計測 (L3) | 8.5KB |  |
| [detailed-design/measure-units.md](detailed-design/measure-units.md) | (全体) | 5.7KB | 機能設計 §12.19 の実現。値の文字列は measure-format.ts の純関数に寄せ、計… |
| | 　13.19. 計測の単位系 (L3) | 5.3KB |  |
| [detailed-design/measure.md](detailed-design/measure.md) | (全体) | 50.0KB | 上位は機能設計 §12。ピックの移植元は BE src/renderer/view/point-pi… |
| | 13. 点をピックして測る計測 (L3) | 0.4KB |  |
| | 　13.1. ファイル構成 (L7) | 4.7KB | ファイル | 責務 | |
| | 　13.2. 計測のデータ (L44) | 1.4KB | 項目 | 内容 | |
| | 　13.3. 保存 (L58) | 2.2KB | 置き場は userData/measurements/<instanceId/<siteId.jso… |
| | 　13.4. I/F (L76) | 1.1KB | すべて ipcRenderer.invoke で、戻りは §3.3 の Result。サイトは si… |
| | 　13.5. ピック (L90) | 4.0KB | Pickable は pick(query) だけを持ち、当たりが無ければ null を返す。Pic… |
| | 　13.6. 値の計算 (L122) | 1.2KB | measure-math.ts の measureValues(measurement) が、形の組… |
| | 　13.7. 断面 (L130) | 2.3KB | SectionScan は帯(機能設計 §12.9)の中の点を、始めに取った drawnNodes … |
| | 　13.8. 描き方 (L150) | 2.0KB | 線と点の印は canvas の上に重ねた 1 枚の SVG に、ラベルは同じ層の HTML の要素に… |
| | 　13.9. 操作 (L163) | 8.8KB | 状態と遷移の正は機能設計 §12.7。measure-tool.ts の step(state, e… |
| | 　13.10. 状態と流れ (L204) | 3.6KB | MeasureService は SiteService の handle が変わった時だけ mea… |
| | 　13.11. 定数 (L218) | 0.5KB | 置き場は pick.ts(ピック)・measure-tool.ts(操作)・measure-sect… |
| | 　13.12. 対応関係 (L231) | 1.6KB | 単体試験のケースは単体試験仕様のパーツ test-unit/measure.yml・test-uni… |
| | 　13.13. 既知の制約 (L250) | 0.5KB | 丸め: toFixed は倍精度の値を丸めるので、桁のちょうど半分に見える値は切り上げにも切り捨てに… |
| | 　13.14. 書き出し (L256) | 9.1KB | 上位は機能設計 §12.14。中身はレンダラの純関数で作り、メインは保存の画面・3D 表示の写し・P… |
| | 　13.15. パノラマの表示での計測 (L322) | 5.8KB | 上位は機能設計 §12.15。計測の部品(MeasureController)は 1 つのまま、拾う… |
| [detailed-design/mesh-infer.md](detailed-design/mesh-infer.md) | (全体) | 44.4KB | 値の正は機能設計 §16.5(仮置きの値)。ここには段の分け方、関数の入出力と前提、誤りの返し方を書… |
| | 　17.7. 推論の部品の側 (L3) | 25.8KB |  |
| | 　17.8. 合成の部屋と数え方 (L152) | 6.7KB | 単体試験(pytest)と E2E が同じ部屋を使う。部屋の正は 1 つの定義のファイルに置き、点を… |
| | 　17.9. 定数 (L188) | 1.7KB | 条件の既定と範囲は shared/mesh-api.ts、値の正は機能設計 §16.5・§16.6。… |
| | 　17.10. なぜその構造か (L215) | 3.2KB | 方式の選択(場所・ライブラリ・点の渡し方・パノラマの幾何の場所・判定の単位・結果の形)の理由は機能設… |
| | 　17.11. 単体試験の分け方とカバレッジの除外 (L235) | 2.2KB | 単位 | 対象 | 入力の作り方 | |
| | 　17.12. 対応関係 (L254) | 2.8KB | 機能設計 | 実装対象 | 本章 | |
| | 　17.13. 既知の制約 (L293) | 1.5KB | .nvr の奥行きのタイルの形が確かめられていないので、nvr-depth.ts はいつも「無い」を… |
| [detailed-design/mesh-main.md](detailed-design/mesh-main.md) | (全体) | 24.5KB | 状態は idle・preparing・reading・building・comparing・done… |
| | 　17.4. main (L3) | 10.3KB |  |
| | 　17.5. renderer (L56) | 12.1KB | 状態 | 持ち主 | 備考 | |
| | 　17.6. 処理フロー (L129) | 1.8KB | 1 回の実行(準備から結果まで): |
| [detailed-design/mesh-tiled-2.md](detailed-design/mesh-tiled-2.md) | (全体) | 34.1KB | 状態 | 持ち主 | 備考 | |
| | 　19.5. renderer (L3) | 11.0KB |  |
| | 　19.6. 処理フロー (L61) | 2.1KB | 1 回の実行(計画からタイルの表示まで): |
| | 　19.7. 推論の部品の側 (L127) | 4.5KB | §17.7 の段の関数と段取りにタイルの分を足す。段の関数は見出しを知らない配列の関数のままとし(§… |
| | 　19.8. 合成の大きな部屋と継ぎ目の数え方 (L167) | 4.6KB | §17.8 の部屋の作り方と数える関数を使い、部屋の定義と、タイルに分けて流す試験の段取りと、継ぎ目… |
| | 　19.9. 定数 (L196) | 2.0KB | 条件の既定と範囲は shared/mesh-tiled-api.ts、値の正は機能設計 §18.2.… |
| | 　19.10. なぜその構造か (L225) | 3.2KB | 方式の選択(統合の形・管理の場所・並行の単位・ボクセルの基準・粗さの段・結果の形式・段の選び方)の理… |
| | 　19.11. 単体試験の分け方とカバレッジの除外 (L244) | 2.1KB | 単位 | 対象 | 入力の作り方 | |
| | 　19.12. 対応関係 (L262) | 2.7KB | 機能設計 | 実装対象 | 本章 | |
| | 　19.13. 既知の制約 (L300) | 1.1KB | 指摘は done の後に renderer が行うので、指摘の途中で取り消したタイルは指摘の無いまま… |
| [detailed-design/mesh-tiled.md](detailed-design/mesh-tiled.md) | (全体) | 50.3KB | 上位は機能設計 §18(functional-design/mesh-tiled.md・mesh-t… |
| | 19. 広い範囲のタイル化メッシュ (L3) | 2.6KB |  |
| | 　19.1. ファイル構成 (L19) | 9.5KB | ファイル | 責務(持たないもの) | |
| | 　19.2. データ (L82) | 9.8KB | 範囲の局所の座標 R: サイト座標から、鉛直の軸の周りに −yaw 回して範囲の底面の中心 c を引… |
| | 　19.3. I/F (L175) | 12.1KB | 口の一覧と役割の正は機能設計 §18.7。送り手の検査・Result・取り回し番号と UUID の扱… |
| | 　19.4. main (L253) | 15.9KB | 実行の状態は idle・planning・running・cancelling・paused・don… |
| [detailed-design/mesh.md](detailed-design/mesh.md) | (全体) | 39.9KB | 上位は機能設計 §16(functional-design/mesh.md・mesh-run.md)… |
| | 17. 箱の中の点群のメッシュ化とパノラマによる修正 (L3) | 3.5KB |  |
| | 　17.1. ファイル構成 (L19) | 14.0KB | ファイル | 責務(持たないもの) | |
| | 　17.2. データ (L105) | 7.3KB | フレーム L: 1 回の面張りの座標。サイト座標から、鉛直の軸の周りに −yaw 回して原点 o を… |
| | 　17.3. I/F (L169) | 14.5KB | 口の一覧と役割の正は機能設計 §16.7。送り手の検査と Result は §3.2・§3.3 のと… |
| [detailed-design/model-collision.md](detailed-design/model-collision.md) | (全体) | 40.0KB | 機能設計は functional-design.md §61。移植元は mmview2 の carr… |
| | 61. 3D モデルと点群の干渉チェック (L3) | 1.6KB |  |
| | 　61.1. ファイル構成 (L7) | 2.8KB | ファイル | 区分 | 中身 | |
| | 　61.2. 定数と条件(`collision-judge.ts`) (L28) | 2.7KB | 値の出所は mmview2 の次の定数で、写した値を変えない。 |
| | 　61.3. 判定の箱 (L66) | 2.3KB | export interface CollisionPose { |
| | 　61.4. 交わりと点の判定 (L99) | 1.6KB | judgeCorners(judge): Vec3[]: J の箱の 8 隅のサイト座標(t + R… |
| | 　61.5. 実行(`collision-run.ts`) (L107) | 3.8KB | export interface CollisionRunInput { |
| | 　61.6. 状態(`model-collision.service.ts`) (L152) | 6.3KB | export type CollisionState = 'idle' | 'running' | … |
| | 　61.7. 干渉した点の描画 (L210) | 3.9KB | collision-points.ts: COLLISION_POINTS_NAME = 'sv-m… |
| | 　61.8. 操作モードの中身(`model-collision-panel.ts`) (L224) | 5.6KB | 部品 sv-model-collision-panel。入力は無く、ModelCollisionSe… |
| | 　61.9. なぜその構造か (L240) | 1.1KB | 判定をレンダラに置いた: 全解像度の読み取り(FullResReader)・階層の木・復号の wor… |
| | 　61.10. 対応関係 (L248) | 0.3KB | 機能設計 | 詳細設計 | |
| | 　61.11. 単体試験の分け方 (L262) | 1.2KB | collision-judge.ts: 値を直接渡す(test/renderer/model-col… |
| | 　61.12. 高精度の判定(`collision-mesh-judge.ts`) (L272) | 3.3KB | 名前 | 値 | 出所 | |
| | 　61.13. クラスター・判定の帯・視点の移動(`collision-clusters.ts` ほか) (L303) | 2.7KB | export interface CollisionCluster { |
| [detailed-design/model-physics-ground.md](detailed-design/model-physics-ground.md) | (全体) | 19.5KB | §65 の接地の部分。全体は detailed-design/model-physics.md。機能… |
| | 　65.20. 接地の除外範囲(`contact.ts`・`drop.ts`・`sweep.ts`) (L5) | 4.5KB | GroundRef(contact.ts): 今の位置を決めた支持。持つのは支持の高さ suppor… |
| | 　65.21. 当たりが残る水平の移動(`sweep.ts`・`contact.ts`・`drop.ts`) (L39) | 7.5KB | 機能設計 §65.7.2 の「除外しても当たったまま始まる水平の移動」(以下、当たりが残る水平の移動… |
| | 　65.22. 接地の控え(`model-physics.service.ts`) (L87) | 2.8KB | ModelPhysicsService はモデルの ID ごとに接地の控え(支持の高さのサイト座標の… |
| | 　65.23. なぜその構造か(接地と当たりが残る移動) (L102) | 3.7KB | 範囲を判定のたびに作る(drop の中の footSkip で置いた位置だけに作る形をやめた): 機… |
| [detailed-design/model-physics-index.md](detailed-design/model-physics-index.md) | (全体) | 29.8KB | §65 の索引の部分。全体は detailed-design/model-physics.md。 |
| | 　65.3. データ(占有の索引) (L5) | 6.9KB | 索引の座標 I: 原点 o = クロップの箱の中心(サイト座標)、軸はサイトの軸のまま(重力がサイト… |
| | 　65.4. 索引の構築 (L32) | 9.6KB | 読み方: 表示の写し(retained)は使わず、共有の予算も持たない(§61.5 と同じ)。可視性… |
| | 　65.5. キャッシュ(`index-cache.ts`・`physics-index-store.ts`) (L63) | 12.7KB | renderer が組む鍵 PhysicsIndexKey: 形式の版 PHYSICS_INDEX_… |
| [detailed-design/model-physics-ui.md](detailed-design/model-physics-ui.md) | (全体) | 11.3KB | §65 の区画と処理の流れ、判定の表示の残り方と色の部分。全体は detailed-design/m… |
| | 　65.14. 区画(`model-physics-panel.ts`) (L5) | 6.0KB | 部品 sv-model-physics-panel。入力は無く、ModelPhysicsServic… |
| | 　65.15. 処理の流れ (L19) | 3.4KB | 置く: 3D 表示のメニューの「3D モデルを追加」「3D モデルライブラリから追加」と、ライブラリ… |
| | 　65.24. 判定の表示の残り方と色 (L51) | 1.4KB | dragMove(model-physics.service.ts): sweepMove の戻りが… |
| [detailed-design/model-physics.md](detailed-design/model-physics.md) | (全体) | 50.6KB | 機能設計は functional-design.md §65(functional-design/m… |
| | 65. 3D モデルの簡易物理 (L3) | 0.8KB |  |
| | 　65.1. ファイル構成 (L7) | 5.1KB | 置き場 src/renderer/physics/ を新しく起こす。three を知るのは mode… |
| | 　65.2. 定数と設定の既定値 (L53) | 5.6KB | 既定・範囲・意味の正は機能設計 §65.9.1。読み込みでは範囲の外の値をその項目の既定にし、pat… |
| | 　65.3. データ(占有の索引) (L112) | 0.1KB | → model-physics-index.md |
| | 　65.4. 索引の構築 (L116) | 0.1KB | → model-physics-index.md |
| | 　65.5. キャッシュ(`index-cache.ts`・`physics-index-store.ts`) (L120) | 0.1KB | → model-physics-index.md |
| | 　65.6. モデルの形(`model-shape.ts`) (L124) | 1.1KB | 構築: 層の collectRootLocalMeshes(outer, 補助の表示) で外側の局所… |
| | 　65.7. 底面の高さマップ(`height-map.ts`) (L131) | 0.8KB | 形: 今の姿勢と尺度の外接箱の xy を bottomSpacing の格子に切り、格子の中心から上… |
| | 　65.8. 法線と面の向き(`surface-normal.ts`) (L138) | 0.7KB | 配置のクリックの手がかり(§65.15.1)は当たった点・源(点群かメッシュ)・法線(求まらなければ… |
| | 　65.9. 当たりの判定(`contact.ts`) (L144) | 4.7KB | 1 つの姿勢について、当たりの有無・種類(cloud・model・edge)・接触点(近い順に PH… |
| | 　65.10. 落とす(`drop.ts`) (L162) | 4.8KB | 入力は手がかり(無ければ今の位置)・面の向き・高さマップ・索引・相手の形・設定・落下先の高さ、出力は… |
| | 　65.11. 止まる・滑る(`sweep.ts`) (L178) | 5.9KB | ドラッグの 1 回の移動は、最後に通れた姿勢 from(位置 p0 と四元数)と、ギズモが求めた姿勢… |
| | 　65.12. 状態のサービス(`model-physics.service.ts`) (L204) | 6.5KB | signal | 中身 | |
| | 　65.13. 層への表示(`model3d-layer.ts`・`physics-marks.ts`) (L242) | 1.5KB | setPhysicsTint(id, tint): hit は PHYSICS_HIT_COLOR、… |
| | 　65.14. 区画(`model-physics-panel.ts`) (L250) | 0.0KB | → model-physics-ui.md |
| | 　65.15. 処理の流れ (L254) | 0.0KB | → model-physics-ui.md |
| | 　65.16. なぜその構造か (L258) | 4.4KB | 判定を three に依らない純関数にし、BVH を ShapePort で包んだ: 分岐の境界(段… |
| | 　65.17. 既知の制約 (L276) | 2.4KB | points のタイルの内外は VoxelAccumulator と同じ 0.1 mm に丸めた座標… |
| | 　65.18. 対応関係 (L289) | 1.9KB | 単体試験の欄は test-unit/model-physics.yml・model-physics-… |
| | 　65.19. 単体試験の分け方 (L307) | 2.8KB | shared/model-physics.ts・occupancy-index.ts・index-b… |
| [detailed-design/model3d-2.md](detailed-design/model3d-2.md) | (全体) | 50.0KB | model-loader.ts の入口は「拡張子とバイト列と取り消しの signal」を受け、{ro… |
| | 　14.5. ローダの移植の形 (L3) | 5.3KB |  |
| | 　14.6. 重畳と拾う口 (L38) | 7.2KB | Model3dLayer は ViewEngine.scene に 1 つの Group(名前 sv… |
| | 　14.7. 入力の調停の状態機械 (L93) | 6.5KB | CloudNavigator の持ち手の口(計測の詳細設計 §13.9.2 の pointerCla… |
| | 　14.8. サービスと画面の部品 (L138) | 15.8KB | 持ち主 | 持つもの | 持たないもの | |
| | 　14.9. 失敗時の戻し (L250) | 5.0KB | 書き込みの操作は Model3dStorageService.run(kind, steps) で行… |
| | 　14.10. 試験の読み取りの口 (L296) | 2.8KB | 本体 §3.4 の 3 つの条件がそろうときだけ置く。 |
| | 　14.11. 単体試験の対象とカバレッジの除外 (L314) | 4.1KB | 単体試験しやすい分け方: 保存先は fs を実際の一時フォルダで使い、three を使う部品は We… |
| | 　14.12. 対応関係 (L352) | 1.6KB | 単体試験のケースは単体試験仕様のパーツ test-unit/model3d.yml の design… |
| | 　14.13. 既知の制約 (L373) | 1.3KB | 計測との共有: pick.ts・CloudView.drawnNodes・持ち手の口は計測と共有する… |
| [detailed-design/model3d-3.md](detailed-design/model3d-3.md) | (全体) | 34.0KB | 機能設計 §13.27 の差分表の段 2・3・5 の作り。差分表の行番号を「#n」で指す。 |
| | 　14.14. mmview2 の見た目と振る舞いの写し (L3) | 33.7KB |  |
| [detailed-design/model3d-draw.md](detailed-design/model3d-draw.md) | (全体) | 17.7KB | 機能設計は functional-design.md §69。描き方の作法の参考は bundle-e… |
| | 69. 3D 表示で描く多角形・矩形の立体 (L3) | 0.4KB |  |
| | 　69.1. ファイル構成 (L7) | 1.5KB | ファイル | 役割 | |
| | 　69.2. 描く面と幾何(`draw-geometry.ts`) (L20) | 2.2KB | 型: Point2 = readonly [number, number]、DrawShape = … |
| | 　69.3. 保存の形(`draw-model.ts`) (L35) | 1.5KB | DRAW_FILE_NAME = 'draw.svdraw'・DRAW_EXTENSION = 's… |
| | 　69.4. 描画の状態(`draw-session.ts`) (L45) | 2.6KB | DrawState = { shape, orientation, frame, points, r… |
| | 　69.5. コントローラ(`draw-controller.ts`) (L58) | 1.5KB | DrawControllerDeps: camera()・size()・pickAt(x, y)・n… |
| | 　69.6. 層(`draw-layer.ts`) (L66) | 0.8KB | DrawLayerView = { frame, closed, points, height, f… |
| | 　69.7. サービス(`model3d-draw.service.ts`) (L73) | 1.6KB | Model3dDrawDeps: catalog: Pick<PlacementCatalogSer… |
| | 　69.8. 保存の口と読み込み (L82) | 1.6KB | PlacementCatalogService.saveDrawing(id, bytes, pos… |
| | 　69.9. 画面の部品と配線 (L89) | 1.7KB | ViewMenu: ViewMenuItem に drawPolygon・drawRect、入力 d… |
| | 　69.10. 辞書 (L98) | 0.5KB | model3d.menu.drawPolygon・model3d.menu.drawRect・mod… |
| | 　69.11. 単体試験の分け方 (L103) | 1.0KB | 対象 | 試し方 | |
| [detailed-design/model3d-floating.md](detailed-design/model3d-floating.md) | (全体) | 9.4KB | 機能設計は functional-design.md §64。移植元は mmview2 の righ… |
| | 64. 3D モデルの操作パネルの切り離し (L3) | 0.3KB |  |
| | 　64.1. ファイル構成 (L7) | 1.9KB | ファイル | 区分 | 中身 | |
| | 　64.2. 設定 (L25) | 1.4KB | export type Model3dPanelDock = 'embed' | 'float'; |
| | 　64.3. `floating-layout.ts` (L45) | 0.9KB | 名前 | 中身 | |
| | 　64.4. 宿と区画 (L58) | 1.4KB | Model3dOpsHost(sv-model3d-ops-host、入力 floating: bo… |
| | 　64.5. 窓(`model3d-floating.ts`) (L65) | 2.6KB | 部品 sv-model3d-floating。出す条件は settings().panels.mod… |
| | 　64.6. 対応関係 (L76) | 0.2KB | 機能設計 | 詳細設計 | |
| | 　64.7. 単体試験の分け方 (L85) | 0.4KB | floating-layout.ts: 値を直接渡す(test/renderer/model3d-d… |
| [detailed-design/model3d.md](detailed-design/model3d.md) | (全体) | 35.2KB | 上位は機能設計 §13(functional-design/model3d.md〜model3d-3… |
| | 14. 3D モデルの配置とライブラリ (L3) | 0.3KB |  |
| | 　14.1. ファイルの構成 (L7) | 8.8KB | ファイル | 責務 | |
| | 　14.2. 保存先の口の型 (L85) | 7.7KB | storage-provider.ts の契約。保存先の実装はこの形を満たし、メインの他の部品は実装… |
| | 　14.3. ローカルの保存先 (L199) | 11.3KB | 置き場の並びの正は機能設計 §13.5.1。根は <userData/model3d/。 |
| | 　14.4. IPC のチャネルと検証 (L281) | 6.7KB | 口の一覧と役割の正は機能設計 §13.7。すべて ipcRenderer.invoke で、戻りは … |
| [detailed-design/nvd.md](detailed-design/nvd.md) | (全体) | 17.1KB | 段 4e(統合の手順 4。設計 docs/integration-step4-design.md §… |
| | 75. NVD を開く・編集する・書き出す (L3) | 0.9KB |  |
| | 　75.1. 開く (L9) | 5.8KB | bundle-reader.ts の開く道(§72.3.3)から NVD の断り(bundle.ki… |
| | 　75.2. 書き出し (L46) | 6.2KB | 書き出しの道(§73.7〜§73.9)は bundle と同じ。入力の中身の種類(BundleKin… |
| | 　75.3. 見本と E2E (L86) | 3.9KB | 見本の NVD は makeSampleNvd(§75.1.7)。E2E(e2e/nvd.spec.… |
| [detailed-design/overlap.md](detailed-design/overlap.md) | (全体) | 51.9KB | 段 4d(統合の手順 4。設計 docs/integration-step4-design.md §… |
| | 74. 重なりの整理 (L3) | 0.5KB |  |
| | 　74.1. 数える本体(bundle-editor から移したもの) (L7) | 13.7KB | 数える本体は bundle-editor のアプリから移した。移した先(packages/app)を… |
| | 　74.2. 読み取りプロセスの数え(worker・キャッシュの書き時・閉じ方) (L83) | 8.4KB | 数えは bundle の読み取りプロセス(§72.3)の中の worker スレッドで行う。読み取り… |
| | 　74.3. main の中継・IPC・設定・機能の口 (L136) | 7.0KB | main は数えに触れず、読み取りプロセスの知らせを受けて handle ごとに最後の勝ちの表だけを… |
| | 　74.4. 点の印・描き方・拾い方(レンダラ) (L184) | 9.2KB | 勝ちの表から点ごとの印を求めるのはレンダラ(設計 §5.12)。bundle-editor は読み取… |
| | 　74.5. レンダラのサービス・吹き出しの行・試験の口 (L231) | 9.8KB | 入切・始める・隠したデータセット・表を引く・進み具合と知らせ・吹き出しの行・試験の口を、レンダラのサ… |
| | 　74.6. 試験の見本と E2E (L290) | 2.8KB | 見本: makeSampleBundle({ overlap: true })(e2e/fake-i… |
| [detailed-design/pano-adjust.md](detailed-design/pano-adjust.md) | (全体) | 19.2KB | 機能設計は functional-design.md §68。移植元は origin/moha-de… |
| | 68. パノラマの画質調整と切り替えの設定の副ボタン (L3) | 0.3KB |  |
| | 　68.1. ファイル構成 (L7) | 1.6KB | ファイル | 役割 | |
| | 　68.2. 値の形とつまみ(`shared/pano-adjust.ts`) (L23) | 0.5KB | PanoAdjustValues(13 項目)・NEUTRAL(凍結)・PANO_ADJUST_KE… |
| | 　68.3. 設定(`panoAdjust`) (L28) | 1.5KB | 型: PanoAdjustSettings { enabled: boolean; values: … |
| | 　68.4. 計算(`view/pano-adjust-math.ts`) (L36) | 0.4KB | PanoStats・WbGain・NO_WB_GAIN・clamp01・histogramPerce… |
| | 　68.5. GLSL(`view/pano-adjust-shader.ts`) (L40) | 0.6KB | PANO_ADJUST_TAG・PANO_ADJUST_SNIPPET・PANO_ADJUST_DE… |
| | 　68.6. 写真の統計(`view/pano-adjust-sampler.ts`) (L46) | 1.4KB | TileImage { image, sx, sy, sw, sh, width }(移植元の { … |
| | 　68.7. 写真の球(`PanoSphere`)と `PanoViewController.setPanoAdjust` (L53) | 2.4KB | 断片シェーダ PANO_SPHERE_FRAGMENT(export): 先頭に PANO_ADJU… |
| | 　68.8. 状態のサービス(`services/pano-adjust.service.ts`) (L63) | 1.2KB | new PanoAdjustService({ settings })(app.config.ts … |
| | 　68.9. パネルとポップオーバー (L70) | 3.3KB | PanoAdjustPanel(sv-pano-adjust-panel): 入力 prefix(i… |
| | 　68.10. 帯の副ボタン(`viewport.ts`・`view-toolbar.ts`)と配線 (L80) | 4.5KB | 切り替えの組 .modes.kind(gap: 0。.split + .split は margin… |
| | 　68.11. 単体試験の分け方 (L93) | 0.8KB | test/shared/pano-adjust.test.ts(UT-7300〜UT-7304)、t… |
| [detailed-design/pano-fast.md](detailed-design/pano-fast.md) | (全体) | 17.9KB | 機能設計 §43 を実装の単位へ落とす。要件は §3.43(REQ-760〜REQ-766)。 |
| | 43. パノラマの速い移動と、写真と地図のタイルのキャッシュ (L3) | 0.1KB |  |
| | 　43.1. ファイル構成 (L7) | 1.7KB | src/main/viewer/pano-nvr-index.ts(新規): .nvr の末尾の目次… |
| | 　43.2. 定数 (L20) | 0.6KB | 名前 | 値 | 場所 | |
| | 　43.3. shared (L34) | 0.8KB | export const VIEW_PANO_STAGES = ['coarse', 'medium… |
| | 　43.4. main (L47) | 7.4KB | export interface NvrIndex { readonly format: NvrFo… |
| | 　43.5. renderer (L106) | 3.2KB | export const PANO_PREFETCH_COUNT = 6; |
| | 　43.6. 試験の口 (L146) | 0.3KB | 口 V(PanoViewProbe)の stage に medium、prefetched を足す(… |
| | 　43.7. 単体試験の方針 (L151) | 0.9KB | pano-nvr-index.ts の純関数は値を直接渡して分岐 100%(test/main/vi… |
| | 　43.8. E2E の見本 (L160) | 1.2KB | e2e/pano-fast.spec.ts(偽 IVION の地図棟を panoMapSite({ … |
| | 　43.9. 計測の結果 (L168) | 1.2KB | 機能設計 §43.8 の表の「後」。計測の手順は §43.8(2026-11-05)。 |
| [detailed-design/pano-map.md](detailed-design/pano-map.md) | (全体) | 106.6KB | 機能設計 §20 を実装の単位へ落とす。要件は §3.20(REQ-310〜REQ-323・REQ-… |
| | 21. パノラマの表示と 2D フロアマップ (L3) | 0.1KB |  |
| | 　21.1. ファイル構成 (L7) | 6.5KB | ファイル | 新規 / 変更 | 中身 | |
| | 　21.2. 共有の型(`src/shared/viewer-api.ts`) (L60) | 3.7KB | export const VIEWER_CHANNELS = { panoramas: 'viewe… |
| | 　21.3. main (L107) | 10.7KB | export interface ViewerPinStore { |
| | 　21.4. renderer (L201) | 78.9KB | export const PANO_FOV_MIN = 30; export const PANO_… |
| | 　21.5. 定数 (L738) | 2.2KB | 名前 | 値 | 場所 | |
| | 　21.6. 単体試験の方針 (L772) | 1.8KB | 純関数(viewer-api.ts・gridmap.ts の gridmapYamlPath・par… |
| | 　21.7. E2E の見本 (L782) | 2.3KB | 見本のサイト e2e/fake-ivion/pano-map-site.ts(ID 140、「地図棟… |
| [detailed-design/pano-wipe.md](detailed-design/pano-wipe.md) | (全体) | 4.2KB | 機能設計 §31 を実装の単位へ落とす。要件は §3.31(REQ-520〜REQ-524)。 |
| | 31. パノラマの切り替わりの演出 (L3) | 0.1KB |  |
| | 　31.1. ファイル構成 (L7) | 0.5KB | src/renderer/view/pano-wipe.ts(新規): 所要・ぼかしの幅の定数と、イ… |
| | 　31.2. 定数 (L14) | 0.1KB | 名前 | 値 | 場所 | |
| | 　31.3. renderer (L21) | 2.5KB | easeInOutCubic(t): t ≤ 0・NaN は 0、t ≥ 1 は 1、t < 0.5… |
| | 　31.4. 単体試験の方針 (L44) | 0.2KB | pano-wipe.ts の式は値を直接渡して分岐 100%(test/renderer/view/… |
| | 　31.5. E2E の見本 (L49) | 0.4KB | e2e/pano-wipe.spec.ts(1 本。地図棟 e2e/fake-ivion/pano-… |
| [detailed-design/plate-run.md](detailed-design/plate-run.md) | (全体) | 43.2KB | ファイル: userData/plates/db/<インスタンスの ID/<サイト ID.sqlit… |
| | 　16.8. 保存(SQLite) (L3) | 12.4KB |  |
| | 　16.9. IPC (L124) | 6.3KB | 口の一覧と役割の正は機能設計 §15.10。送り手の検査と Result は §3.2・§3.3 の… |
| | 　16.10. CSV の書き出し(`plate-csv.ts`) (L180) | 1.4KB | 書き方: 先頭に BOM(EF BB BF)、改行は CRLF、文字列の値は全部 " で囲み、中の … |
| | 　16.11. サービスと画面の部品 (L188) | 5.0KB | 状態 | 持ち主 | 備考 | |
| | 　16.12. 実行の段取り・進捗・取り消し・失敗 (L227) | 4.5KB | 1. 準備: plates:prepare → PlateRun がプレートの worker に b… |
| | 　16.13. 試験の読み取りの口と偽の推論の部品 (L262) | 2.3KB | §3.4 の有効の条件に従い、口を足す。 |
| | 　16.14. 定数 (L280) | 1.4KB | 機能設計で決めた値(距離・角・割合・上限・時間)は機能設計 §15 が正で、置き場だけを示す。 |
| | 　16.15. なぜその構造か (L295) | 3.2KB | 方式の選択と理由は機能設計 §15.1。ここにはプログラムの構造の判断だけを書く。 |
| | 　16.16. 単体試験の対象とカバレッジの除外 (L315) | 2.6KB | 単位 | 対象 | 入力の作り方 | |
| | 　16.17. 対応関係 (L331) | 1.5KB | 機能設計 § | 実装対象 | 本章 | |
| | 　16.18. 既知の制約と未決 (L350) | 1.8KB | 吊り下げた案内の上向きの矢印は、描かれた向き(面の上の e2 の向き)のまま 3D の向きとして記録… |
| [detailed-design/plate.md](detailed-design/plate.md) | (全体) | 50.0KB | 上位は機能設計 §15(functional-design/plate.md)で、方式の選択と理由・… |
| | 16. パノラマのプレートの読み取りとデータベース化 (L3) | 2.0KB |  |
| | 　16.1. ファイル構成 (L20) | 9.4KB | !プレートの読み取りのモジュールと境界 |
| | 　16.2. 型と DTO (L105) | 1.2KB | 型の正は shared/plate-api.ts。ここには型が運ぶ意味と不変条件だけを書く。 |
| | 　16.3. グループの定義 (L123) | 4.9KB | 置き場は userData/plates/groups.json(json-file.ts で書く)… |
| | 　16.4. 推論の部品の側 (L165) | 10.4KB | 足すもの | 中身 | |
| | 　16.5. 幾何 (L239) | 13.3KB | 視線の円錐: 写りの角の範囲の中心の方向を軸、軸から 4 隅と辺の中点までの角の最大 + 2° を半… |
| | 　16.6. 読みの照合 (L336) | 2.9KB | normalizeText(lines): 行ごとに NFKC → 前後の空白を除く → 連続する空… |
| | 　16.7. まとめ(`shared/plate-cluster.ts`) (L354) | 5.3KB | linkable(a, b, maxDistance): 次を全部満たす。 |
| [detailed-design/poi-jump.md](detailed-design/poi-jump.md) | (全体) | 8.6KB | 上位は機能設計 §39(functional-design/poi-jump.md)。値と振る舞いの… |
| | 39. POI のダブルクリックで見えるパノラマへ移る (L3) | 0.3KB |  |
| | 　39.1. ファイル構成 (L7) | 1.1KB | ファイル | 変更 | 責務 | |
| | 　39.2. `poi-sight.ts` (L20) | 2.0KB | export type SightVerdict = 'clear' | 'blocked' | '… |
| | 　39.3. `poi-jump.ts` (L45) | 1.8KB | export const POI_JUMP_NOTICE = ${APP_TARGET_PREFIX… |
| | 　39.4. 受け口 (L73) | 1.8KB | PoiService: |
| | 　39.5. 単体試験の方針 (L93) | 1.0KB | 単位 | 見るもの | 入力の作り方 | |
| | 　39.6. E2E の見本 (L104) | 0.3KB | e2e/poi-jump.spec.ts。地図棟(e2e/fake-ivion/pano-map-s… |
| [detailed-design/poi-tools.md](detailed-design/poi-tools.md) | (全体) | 17.1KB | 機能設計 §26 を実装の単位へ落とす。要件は §3.26(REQ-400〜REQ-410)。写す元… |
| | 26. 右パネルの POIツール (L3) | 0.4KB |  |
| | 　26.1. ファイル構成 (L7) | 3.5KB | ファイル | 新規 / 変更 | 中身 | |
| | 　26.2. 口(`src/shared/poi-api.ts`) (L34) | 1.5KB | 口 | 引数 | 値 | 検証 | |
| | 　26.3. 純関数(`src/renderer/services/poi-table.ts`) (L48) | 3.9KB | 関数 | 入力 → 出力 | 規則 | |
| | 　26.4. ファイル(`src/renderer/services/poi-sheet.ts`) (L74) | 0.8KB | readWorkbook(bytes, name): 拡張子が .csv なら文字列(UTF-8、先… |
| | 　26.5. 状態と操作(`src/renderer/services/poi-tools.service.ts`) (L81) | 1.5KB | PoiToolsService は PoiService(§9)の一覧・選択・読み直しを使い、次を持… |
| | 　26.6. 部品 (L106) | 2.0KB | <sv-poi-tools: 機能設計 §26.4.2 の並び。行の click は poi.sel… |
| | 　26.7. 位置登録モード(`viewport.ts`) (L114) | 0.7KB | canvas に capture の pointerdown・pointerup・dblclick … |
| | 　26.8. main の書き込み(`site-session.ts`) (L122) | 1.6KB | listPois で受けた POI の行を #poiRows(ID → 行)に置き換えて控える(オフ… |
| | 　26.9. 試験の支え (L131) | 0.5KB | 単体試験は test/renderer/services/poi-table.test.ts・poi… |
| [detailed-design/poi-tree.md](detailed-design/poi-tree.md) | (全体) | 15.6KB | 機能設計 §33 を実装の単位へ落とす。要件は §3.33(REQ-500〜REQ-508)。保存の… |
| | 33. POI の表示の木 (L3) | 0.3KB |  |
| | 　33.1. ファイル構成 (L7) | 2.5KB | ファイル | 新規 / 変更 | 中身 | |
| | 　33.2. 設定(`settings.json` の `poiFilters`) (L30) | 1.4KB | キー | 型 | 中身 | |
| | 　33.3. `poi-tree.ts`(純関数) (L46) | 1.3KB | 名前 | 中身 | |
| | 　33.4. `PoiFilterService` (L58) | 1.2KB | 依存: settings(settings・patch)、notices(report・clear)… |
| | 　33.5. `PoiService` の変更 (L69) | 1.0KB | #enabled・setEnabled・状態 off を除く。読む条件は handle があることだ… |
| | 　33.6. `<sv-poi-tree>` (L77) | 1.5KB | 置き場は <sv-left-panel の left-section-poi(他の節と同じく [hi… |
| | 　33.7. グループの折り畳み(機能設計 §33.4・§33.6) (L85) | 3.5KB | 2026-11-05 のユーザー指示で足した(要件 REQ-508)。畳みは入切(PoiFilter… |
| | 　33.8. 印の描き方(機能設計 §33.7) (L108) | 2.1KB | ファイル | 変更 | |
| | 　33.9. 単体試験の方針 (L124) | 0.4KB | poi-filter.ts・poi-tree.ts・設定の読み・検証は値を直接渡して試す。 |
| [detailed-design/poi.md](detailed-design/poi.md) | (全体) | 21.3KB | 上位は機能設計 §8(functional-design/poi.md)と要件 REQ-40〜REQ… |
| | 9. POI の表示 (L3) | 0.3KB |  |
| | 　9.1. ファイル構成 (L7) | 3.3KB | メインと共有: |
| | 　9.2. データ (L42) | 2.7KB | どれも配列の応答を readJsonArray(64 MiB まで)で読む。 |
| | 　9.3. IPC (L86) | 3.1KB | チャネル | 引数 | 成功の値 | 失敗 | |
| | 　9.4. 関数・クラス (L118) | 9.0KB | poi-source.ts は解釈と検査だけで、SiteSession が通信と表を持つ。表を外へ出… |
| | 　9.5. なぜその構造か (L204) | 1.2KB | 判断 | 採らなかった案と理由 | |
| | 　9.6. 既知の制約 (L215) | 0.6KB | アイコンの取得がインスタンスの外(CDN など)へリダイレクトされる環境では、そのアイコンは出ず、種… |
| | 　9.7. 対応関係 (L222) | 0.8KB | 機能設計 § | 実装対象 | |
| [detailed-design/project-explorer.md](detailed-design/project-explorer.md) | (全体) | 49.5KB | 機能設計は functional-design.md §63。移植元は mmview2 の ng-a… |
| | 63. プロジェクトエクスプローラー (L3) | 0.9KB |  |
| | 　63.1. ファイル構成 (L7) | 5.0KB | ファイル | 区分 | 中身 | |
| | 　63.2. 文書の型と検証(`project-api.ts`) (L50) | 2.7KB | export const PROJECT_CHANNELS = { get: 'project:ge… |
| | 　63.3. main (L70) | 1.8KB | 置き場は userData/projects/<instanceId/<siteId.json、中身… |
| | 　63.4. ツリーの純関数(`project-tree.ts`) (L86) | 3.0KB | 名前 | 中身 | |
| | 　63.5. `ProjectService` (L114) | 17.3KB | export interface ProjectServiceDeps { |
| | 　63.6. 配線(`project-ports.ts`・`app.config.ts`) (L229) | 6.2KB | ProjectSources は、POI(PoiService.rows と state)、3D モ… |
| | 　63.7. 部品 (L245) | 7.7KB | <sv-project-explorer(data-testid="project-explorer… |
| | 　63.8. 辞書 (L281) | 1.2KB | leftToolbar.section.project と、名前空間 project の title… |
| | 　63.9. 単体試験の方針 (L285) | 2.6KB | 純関数(project-api.ts・project-tree.ts)は値を直接渡す。Project… |
| | 　63.10. 対応関係 (L297) | 0.6KB | 機能設計 | 詳細設計 | |
| [detailed-design/projection.md](detailed-design/projection.md) | (全体) | 30.9KB | 上位は機能設計 §53(functional-design/projection.md)。値と振る舞… |
| | 53. 点群の表示の透視と平行投影の切り替え (L3) | 0.9KB |  |
| | 　53.1. ファイル構成 (L7) | 3.7KB | ファイル | 変更 | 責務 | |
| | 　53.2. `cloud-camera.ts` の足し分 (L32) | 3.4KB | export interface CloudCamera { / 既存の position・yaw・… |
| | 　53.3. `orbit-camera.ts`・`cloud-preset.ts` の足し分 (L63) | 2.0KB | export function orbitToCamera(o: OrbitState, ortho… |
| | 　53.4. `CloudNavigator` (L81) | 1.5KB | get ortho(): boolean; |
| | 　53.5. `ViewCameras`・`ViewEngine` (L98) | 1.3KB | readonly orthoCamera: OrthographicCamera;         … |
| | 　53.6. `SiteViewController` (L112) | 7.3KB | get projection(): CloudProjection;               /… |
| | 　53.7. 拾う(`pick.ts`) (L147) | 1.1KB | export interface PickQuery { / 既存 / readonly ortho… |
| | 　53.8. 取っ手(`crop-box.ts`・`crop-controller.ts`) (L159) | 0.6KB | frustumCorners(cam, width, height, near, far): 平行投… |
| | 　53.9. 印と 3D モデルのギズモ (L166) | 1.6KB | PanoDiscs.update(camera, heightPx): 平行投影は 1 px の長さ… |
| | 　53.10. 設定と画面 (L174) | 1.4KB | AppSettings.projection: CloudProjection('perspecti… |
| | 　53.11. 点の大きさ(`cloud-material.ts`・`point-size.ts`) (L180) | 0.8KB | 頂点シェーダの減衰は、透視では今までどおり奥行き −mv.z で割り、平行投影(projection… |
| | 　53.12. 定数 (L186) | 1.2KB | 名前 | 値 | 置き場 | |
| | 　53.13. なぜその構造か (L199) | 1.7KB | 平行投影の状態はナビゲータの旗 1 つにし、OrbitState に持たせない: オービットを置く経… |
| | 　53.14. 単体試験の対象とカバレッジの除外 (L206) | 1.1KB | 単位 | 対象 | 入力の作り方 | |
| | 　53.15. 対応関係 (L219) | 0.5KB | 機能設計 § | 実装対象 | 本章 | |
| [detailed-design/python-env.md](detailed-design/python-env.md) | (全体) | 12.2KB | 機能設計は functional-design.md §66(functional-design/p… |
| | 66. Python の環境(共通の作り方) (L3) | 0.5KB |  |
| | 　66.1. ファイル構成 (L7) | 2.1KB | ファイル | 新規・変更 | 責務(持たないもの) | |
| | 　66.2. 置き場と uv の決め方(`pyenv-paths.ts`) (L27) | 1.0KB | 関数 | 入力 | 返す | |
| | 　66.3. 環境の作成(`pyenv-builder.ts`) (L38) | 1.8KB | createVenv({uv, root, venv, lock, run, platform?, … |
| | 　66.4. uv の点検(`pyenv-check.ts`) (L61) | 0.8KB | checkUv({uv, run, timeoutMs?}): run(uv, ['--versio… |
| | 　66.5. uv の同梱(`scripts/fetch-uv.ts`・`uv-bundle.ts`) (L68) | 2.2KB | 定数 | 値 | |
| | 　66.6. アプリの外と WSL2 (L90) | 0.9KB | スクリプト | uv | 変更 | |
| | 　66.7. 共存と取り除き (L99) | 0.9KB | 既に在る版の環境(pyvenv.cfg が uv の既定の置き場の Python を指すもの)は作り… |
| | 　66.8. 捨てた案 (L106) | 0.6KB | --cache-dir などの引数で置き場を渡す: uv venv が Python の本体を取る先… |
| | 　66.9. 対応関係 (L112) | 0.6KB | 機能設計 | 実装 | 単体試験 | |
| | 　66.10. 既知の制約 (L122) | 0.3KB | fetch-uv の照合は同じ所から取る .sha256 との突き合わせで、取得の壊れは見るが配布物… |
| [detailed-design/right-toolbar.md](detailed-design/right-toolbar.md) | (全体) | 16.5KB | 機能設計 §21 を実装の単位へ落とす。要件は §3.21(REQ-330〜REQ-337)。写す元… |
| | 22. 右パネルの右ツールバー (L3) | 0.3KB |  |
| | 　22.1. ファイル構成 (L7) | 2.4KB | ファイル | 新規 / 変更 | 中身 | |
| | 　22.2. 設定(`settings.json` の `panels.right`) (L26) | 1.7KB | キー | 型 | 既定 | 備考 | |
| | 　22.3. `right-toolbar-layout.ts`(純関数) (L39) | 2.4KB | 名前 | 中身 | |
| | 　22.4. `<sv-right-toolbar>` (L55) | 1.6KB | 注入: SettingsService(開閉と区画)、I18nService、AiLabelServ… |
| | 　22.5. `<sv-right-panel>` (L64) | 1.3KB | 注入: SettingsService・AiLabelService・PlateService・Me… |
| | 　22.6. `AppShell` と `TopBar` (L72) | 0.6KB | 列: grid-template-columns の末尾に RIGHT_TOOLBAR_PX px … |
| | 　22.7. E2E の支え (L78) | 0.8KB | openSection(page, id): right-tool-<id の aria-press… |
| | 　22.8. 単体試験の方針 (L84) | 0.5KB | right-toolbar-layout.ts と right-sections.ts は値を直接渡… |
| | 　22.9. 区画への振り分け(機能設計 §21.11) (L89) | 4.5KB | 部品 | 中身 | 注入 | testId | |
| [detailed-design/top-bar.md](detailed-design/top-bar.md) | (全体) | 8.3KB | 機能設計 §59 を実装の単位へ落とす。要件は §3.59(REQ-960〜REQ-962)。利用者… |
| | 59. トップバーの利用者名とユーザーメニュー (L3) | 0.3KB |  |
| | 　59.1. ファイル構成 (L7) | 1.3KB | ファイル | 新規 / 変更 | 中身 | |
| | 　59.2. 型 (L21) | 0.5KB | UserProfile: { username: string | null; firstName:… |
| | 　59.3. メイン(`ivion-client.ts`) (L27) | 1.8KB | parseUserProfile(body): body がオブジェクトでなければ null。use… |
| | 　59.4. 表示名(`user-name.ts`) (L37) | 0.8KB | 名前 | 中身 | |
| | 　59.5. トップバー(`top-bar.ts`) (L47) | 2.2KB | name = displayName(userOf(instances.auth()), i18n.… |
| | 　59.6. 試験の支え (L62) | 0.9KB | 偽 IVION(e2e/fake-ivion/server.ts)の /api/user は { i… |
| | 　59.7. 対応関係 (L67) | 0.2KB | 機能設計 | 本書 | 単体試験 | |
| [detailed-design/top-view.md](detailed-design/top-view.md) | (全体) | 21.7KB | 段 4f(統合の手順 4。設計 docs/integration-step4-design.md §… |
| | 76. 上面図(統合の手順 4f) (L3) | 0.6KB |  |
| | 　76.1. 計算と worker(bundle-editor から移したもの) (L7) | 8.4KB | ファイル(packages/app/src/main/bundle/reader/) | 持つもの … |
| | 　76.2. 作る順と出し方 (L60) | 8.7KB | 読み取りプロセスが、開いた後に印のあるデータセットの上面図を 1 つずつ作ってメモリに持ち(ファイル… |
| | 　76.3. E2E(`e2e/top-view.spec.ts`) (L117) | 3.8KB | 見本の NVD(makeSampleNvd。§75.1.7)と、占有地図・カラーの地図を外した見本の… |
| [detailed-design/view-lock.md](detailed-design/view-lock.md) | (全体) | 24.4KB | 機能設計は functional-design.md §60。移植元は無い(BE の視点の欄は向きを… |
| | 60. ビューの固定(トップ・ボトム・サイド・バード) (L3) | 0.4KB |  |
| | 　60.1. ファイル構成 (L7) | 2.1KB | ファイル | 区分 | 中身 | |
| | 　60.2. `view-lock.ts`(純関数) (L25) | 2.3KB | 固定の種類は VIEW_LOCKS = none / top / bottom / side / b… |
| | 　60.3. `CloudNavigator` (L43) | 2.6KB | プライマリと副ペインが同じクラスを使い、固定の入力の規則はここで一度だけ決める。 |
| | 　60.4. `SiteViewController`(プライマリ) (L59) | 5.5KB | 入る setViewLock(lock): boolean: 視点が無い・パノラマの表示・平面図・入… |
| | 　60.5. 副ペイン(`PaneView`・`Pane3d`) (L83) | 2.5KB | 固定の値は副ペインの設定 PaneView3dSetting.viewLock(§58.16)が正で… |
| | 　60.6. 帯・パネルの鍵・アイコン (L95) | 2.9KB | プライマリ(viewport.ts): viewLock = signal<ViewLock('no… |
| | 　60.7. 試験の口 (L107) | 0.3KB | ProbeDollhouse.viewLock: string は navigator.viewLo… |
| | 　60.8. なぜその構造か (L112) | 1.5KB | 飛ぶ操作の扱いをナビゲータの 1 つの入口(lockTransit)に置き、操作ごとに固定を見て分岐… |
| | 　60.9. 単体試験の方針 (L120) | 2.9KB | 新しいケースは帯 UT-8608〜UT-8629 と UT-8670〜UT-8679 に置く。純関数… |
| | 　60.10. 対応関係 (L131) | 0.8KB | 機能設計 | 詳細設計 | 単体試験 | |
| [detailed-design/view-preset.md](detailed-design/view-preset.md) | (全体) | 17.2KB | 機能設計は functional-design.md §70。移植元は mmview2 の ng-a… |
| | 70. ビュープリセット (L3) | 0.4KB |  |
| | 　70.1. ファイル構成 (L7) | 2.5KB | ファイル | 区分 | 中身 | |
| | 　70.2. 型と検証(`view-preset-api.ts`) (L33) | 1.5KB | export const VIEW_PRESET_CHANNELS = { list: 'viewP… |
| | 　70.3. main (L49) | 1.1KB | ProjectStore(§63.3.1)と同じ作法。userData/view-presets/<… |
| | 　70.4. 設定 (L59) | 0.5KB | AppSettings.panels.viewPreset: { dock: 'embed' | '… |
| | 　70.5. `ViewPresetService` (L63) | 3.6KB | 状態 | 型 | 寿命 | |
| | 　70.6. ビューの口(`view-preset-ports.ts`) (L82) | 1.7KB | read(): パノラマの表示なら PanoViewService.current() と curr… |
| | 　70.7. 配線(`app.config.ts`) (L96) | 0.6KB | ViewPresetService を作り、effect で SiteService.openHan… |
| | 　70.8. 試験の口 (L100) | 0.1KB | 新しい口は足さない。E2E は dollhouse()・crop()・panoView() と us… |
| | 　70.9. 部品 (L104) | 2.2KB | <sv-view-preset-panel(right-section-viewPreset の中)… |
| | 　70.10. 入口と打ち切り(`viewport.ts`・`view-menu.ts`) (L110) | 0.7KB | ViewMenu の入力 savePreset が真なら、末尾(スペースクリアの項目の後ろ)に vi… |
| | 　70.11. 辞書 (L116) | 0.8KB | 名前空間 viewPreset の title・info・filter・selectAll・clea… |
| | 　70.12. 単体試験の方針 (L120) | 0.9KB | 純関数(view-preset-api.ts・visiblePresets・stateToSave・… |
| [detailed-design/volume.md](detailed-design/volume.md) | (全体) | 30.8KB | 上位は機能設計 §10(functional-design/volume.md)で、方式の選択と理由… |
| | 11. 体積の計算 (L3) | 0.5KB |  |
| | 　11.1. ファイル構成 (L7) | 4.5KB | ファイル | 区分 | 責務(持たないもの) | |
| | 　11.2. 座標と数値精度 (L32) | 1.4KB | 計算は倍精度で行う。単精度は、復号の位置(ノードの箱の最小の角からの相対。§5.6 の段 3)、wo… |
| | 　11.3. 計算の定義 (L41) | 4.7KB | 受け付ける形は機能設計 §10.4.4: 頂点 3〜200、辺どうしが交わらない、頂点どうしと頂点と… |
| | 　11.4. 全解像度の読み取り(`volume-reader.ts`) (L86) | 3.5KB | 対象は、計算を始めた時点で表示しているデータセットの写し(SiteService.volumeSou… |
| | 　11.5. 体積の worker との受け渡し (L110) | 1.8KB | 体積の worker は 1 本で、volume.service.ts が最初の計算で作り、取り消し… |
| | 　11.6. 状態と取り消し(`volume.service.ts`) (L129) | 1.1KB | 状態と遷移は機能設計 §10.4.6 のとおりで、ここには実装の決めごとだけを書く。 |
| | 　11.7. 平面図とポリゴンの操作 (L138) | 1.6KB | view-engine.ts は平面図のカメラを持ち、activeCamera を描画・大きさの変更… |
| | 　11.8. 重ね表示(`volume-overlay.ts`・`volume-layer.ts`) (L148) | 1.3KB | volume-layer.ts はポリゴン・上面の格子を 1 つの Group に持ち、Group … |
| | 　11.9. 保存形式(`volume-store.ts`) (L158) | 2.5KB | 置き場は userData/volumes/<インスタンス ID/ で、サイトごとに索引 <サイトの… |
| | 　11.10. IPC (L178) | 1.2KB | チャネル | 引数 | 成功の値 | |
| | 　11.11. 定数 (L192) | 0.3KB | 本文と機能設計 §10 に値を書いたもののほかは次のとおり。置き場は volume-constant… |
| | 　11.12. なぜその構造か (L202) | 1.2KB | 方式の選択(経路・worker・点の持ち方・置き場)の理由は機能設計 §10.1。ここにはプログラム… |
| | 　11.13. 精度の試験に使う既知の形 (L214) | 1.7KB | e2e/fake-ivion/shapes.ts が、要件 §4.5 の形の点を作り、potree-… |
| | 　11.14. 対応関係 (L227) | 1.1KB | 機能設計 | 実装対象 | 本章 | |
| | 　11.15. 既知の制約 (L242) | 0.4KB | 見積もりは外接箱の矩形で柱の中の割合を取るので、データセットが回っていると多めに出る。見積もりで止ま… |
| | 　11.16. 単体試験の分け方 (L247) | 1.3KB | 単体試験は次の単位で分け、DOM・WebGL・worker の起動を要さずに入力 → 出力で確かめら… |
| [detailed-design.md](detailed-design.md) | (全体) | 48.5KB | feature: site-vantage |
| | 1. ファイル構成設計 (L74) | 0.0KB |  |
| | 　1.1. 全体 (L76) | 1.6KB | packages/app/ は単独の npm パッケージで、bundle-editor のワークスペ… |
| | 　1.2. メインプロセス `src/main/` (L95) | 2.5KB | ファイル | 移植元 | 変更点・責務 | |
| | 　1.3. プリロードと共有 `src/preload/`・`src/shared/` (L119) | 0.6KB | ファイル | 移植元 | 変更点・責務 | |
| | 　1.4. レンダラ `src/renderer/` (L130) | 4.0KB | ファイル | 移植元 | 変更点・責務 | |
| | 　1.5. 描画 `src/renderer/view/` (L152) | 2.8KB | ファイル | 移植元(BE src/renderer/view/) | 変更点 | |
| | 　1.6. ビルド・配布・試験 (L172) | 3.8KB | ファイル | 移植元 | 変更点 | |
| | 　1.7. 既存コードとの結合点 (L183) | 0.1KB | 実行時の結合は無い。ng-apps/projects/lib/styles/ はビルド時に Sass… |
| | 2. データ詳細設計 (L187) | 0.0KB |  |
| | 　2.1. `settings.json` (L189) | 2.6KB | 置き場は app.getPath('userData')。メインだけが読み書きする。 |
| | 　2.2. `tokens.json` (L219) | 0.8KB | 形は {version: 1, refreshTokens: {<instanceId: <base… |
| | 　2.3. メモリの持ち方とライフサイクル (L227) | 0.9KB | データ | 持ち主 | 捨てる時機 | |
| | 　2.4. ノードのデータ形式 (L239) | 1.3KB | 段 | 形式 | |
| | 3. I/F 詳細設計 (L253) | 0.0KB |  |
| | 　3.1. IVION の API (L255) | 1.3KB | 事実の正は Point Streaming API Usage Guide。すべて ses.fetc… |
| | 　3.2. IPC (L275) | 2.9KB | 口の一覧の正は機能設計 §1.3。すべて ipcRenderer.invoke で、戻りは §3.3… |
| | 　3.3. 結果とエラー (L305) | 1.4KB | Result<T は {ok: true, value} か {ok: false, error: … |
| | 　3.4. テストの差し込み口 (L324) | 2.8KB | BE test-hooks.ts の形を写す。有効になるのは次の 3 つがすべて成り立つときだけで、… |
| | 4. 関数・クラス等プログラムレベル設計 (L350) | 0.0KB |  |
| | 　4.1. 同時実行の上限とメモリの予算 (L352) | 1.3KB | 読み込み 1 本は cloud:read-hierarchy か cloud:read-node の… |
| | 　4.2. 主な責務と境界 (L370) | 1.4KB | IvionClient はトークンを持つ唯一のクラスで、認証付きの要求はすべて authorized… |
| | 　4.3. なぜその構造か (L379) | 1.0KB | 方式の選択と理由は機能設計 §4.1。 |
| | 　4.4. 定数の一覧 (L390) | 1.7KB | 定数 | 値 | 置き場 | |
| | 6. 対応関係 (L411) | 2.2KB | 単体試験のケースは単体試験仕様の各パーツの design_ref から引く。 |
| | 7. 既知の制約 (L444) | 0.0KB |  |
| | 　7.1. mandate の拒否の検知 (L446) | 0.0KB | 機能設計 §6 のとおり。 |
| | 　7.2. 無い可視性のファイルの応答 (L450) | 0.4KB | 可視性の metadata.json が無いことは 404 でだけ判定する。無いオブジェクトへの署名… |
| | 　7.3. 点の大きさ (L454) | 0.3KB | 点の大きさは固定か減衰(機能設計 §2.5.2・§12.13)。固定は距離で変わらず、近づくと点の間… |
| | 　7.4. 署名付き URL の先の検証 (L458) | 0.4KB | 私設ネットワークの CDN を使う環境では、インスタンスと別のオリジンの署名付き URL が拒まれて… |
| [functional-design/ai-label-provider.md](functional-design/ai-label-provider.md) | (全体) | 14.8KB | アプリの側(実行の順番、面の切り出しと正距円筒への戻し、点群への写し、ラベルの保存)は、推論を推論の… |
| | 　14.16. 推論の口 (L3) | 14.5KB |  |
| [functional-design/ai-label-run.md](functional-design/ai-label-run.md) | (全体) | 41.4KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従う。ラベルの対象は選択中のインスタンスと、… |
| | 　14.4. IPC の口 (L3) | 5.4KB |  |
| | 　14.5. 画面 (L34) | 11.7KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　14.6. 処理の流れ (L138) | 2.1KB | !AI のラベル付けの処理の流れ |
| | 　14.7. 指示の 2 つの方式 (L182) | 2.5KB | | 語の指示 | 文の指示 | |
| | 　14.8. パノラマの扱い (L209) | 2.4KB | 位置と向き: 画像の一覧が返す、サイト座標のパノラマの位置と向き(四元数)を使う。 |
| | 　14.9. 点群への写し (L223) | 4.9KB | 対象: 準備で固めたデータセットの点のうち、パノラマの位置から距離 r(既定 15 m。§14.9.… |
| | 　14.10. ラベルの保存 (L273) | 1.5KB | 置き場: 3D モデルの配置の保存先の口(§13)の、インスタンスのサイトに属する記録として置く。I… |
| | 　14.11. 進捗・取り消し・失敗 (L282) | 3.6KB | 段階 | 出す文言の要旨 | |
| | 　14.12. 保存の項目 (L320) | 0.7KB | §3.3 の表に次を加える。 |
| | 　14.13. 品質と性能の測り方 (L337) | 1.6KB | 固定の試験データ: kke インスタンスのサイト RVCテスト２ から、次を含むパノラマを 6 枚程… |
| | 　14.14. 対応関係 (L346) | 1.5KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | 未充足・要確認 | |
| | 　14.15. 未解決の事項 (L374) | 2.7KB | 実装の判断を左右するものだけを置く。 |
| [functional-design/ai-label.md](functional-design/ai-label.md) | (全体) | 57.5KB | パノラマ写真に写る物を SAM(語の指示)か Qwen3-VL と SAM(文の指示)で切り出し、点… |
| | 14. パノラマの物の切り出しと点群のラベル付け (L3) | 1.0KB |  |
| | 　14.1. 構成と方式 (L9) | 6.6KB | !AI のラベル付けの構成 |
| | 　14.2. 導入と管理 (L36) | 35.3KB | !推論の部品の導入と検出 |
| | 　14.3. 推論の部品との口 (L221) | 14.2KB | 本節は、推論の口(§14.16)の local の実装が推論の部品と話す口である。アプリの側はこの口… |
| [functional-design/base-s04.md](functional-design/base-s04.md) | (全体) | 16.8KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 4. 主要な処理の処理方式・シーケンス (L3) | 0.0KB |  |
| | 　4.1. 方式の選択 (L5) | 2.0KB |  |
| | 　4.2. ログイン (L19) | 1.7KB | sequenceDiagram |
| | 　4.3. トークンの更新 (L62) | 1.9KB | sequenceDiagram |
| | 　4.4. サイトを開く (L106) | 2.9KB | sequenceDiagram |
| | 　4.5. ノードの取得 (L155) | 4.3KB | !ノードの読み込みの流れ |
| | 　4.6. LOD と保持 (L211) | 2.3KB | bundle-editor の LodSelector / NodeCache の方式を採る。IVI… |
| | 　4.7. 古い結果の破棄 (L239) | 1.2KB | サイトの世代(取り回し番号)と、データセットの世代(表示を消すたびに進める番号)を要求に付け、取得か… |
| [functional-design/bim-residual-run.md](functional-design/bim-residual-run.md) | (全体) | 30.8KB | §17.8 の口を次のように広げ、口を 1 つ足す。受け口の検証・対象の決め方は §17.8 に従う… |
| | 　19.7. IPC の口 (L3) | 2.2KB |  |
| | 　19.8. 画面 (L20) | 7.2KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　19.9. 保存 (L92) | 5.9KB | オブジェクトは部材の記録(§17.10.1)に置き、置き場・形式の版・実行の記録の数・インスタンスの… |
| | 　19.10. IFC と GLB (L138) | 1.9KB | 部材の IFC(§17.7.1)に、確認の状態が承認と人が直したのオブジェクトを加える。空間の構造・… |
| | 　19.11. 進捗・取り消し・失敗 (L161) | 2.5KB | 進み具合: 読み取りは送った点の数 ÷ 見積もり、点の除去と塊の分割は推論の部品の進み、面張りは済ん… |
| | 　19.12. 条件と保存の項目 (L186) | 1.8KB | §3.3 の表に次を加える。部材の当てはめの区画の末尾の「設定」(§21.11)に「オブジェクト化」… |
| | 　19.13. 品質と性能の測り方 (L207) | 4.4KB | §17.14.1 の合成の部屋に次の 3 つの箱を足す。 |
| | 　19.14. 対応関係 (L239) | 1.8KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　19.15. 既知の制約と未解決の事項 (L265) | 2.5KB | 既知の制約: |
| [functional-design/bim-residual.md](functional-design/bim-residual.md) | (全体) | 31.1KB | 部材の当てはめ(§17)をした範囲の全解像度の点から、使う部材(候補・承認・人が直した)の面で説明で… |
| | 19. 部材の残りの点群のオブジェクト化 (L3) | 2.4KB |  |
| | 　19.1. 構成と方式 (L18) | 4.1KB | 構成要素 | オブジェクト化について持つもの | 持たないもの | |
| | 　19.2. 処理の流れ (L37) | 2.8KB | !オブジェクト化の処理の流れ |
| | 　19.3. 推論の口への要求の種類 (L84) | 4.0KB | 推論の口(§14.16)の要求の種類の列挙に bimObjects を足す(§14.16.6)。投入… |
| | 　19.4. 各段の方式 (L99) | 12.3KB | 値はどれも仮置きで、§19.13 の合成の部屋と実データの 1 階分で決め直す。§19.12 の条件… |
| | 　19.5. オブジェクトのデータの型 (L191) | 2.8KB | オブジェクトは部材の記録の部材の列に、種類「オブジェクト」として置く。§17.6.1 の共通の項目の… |
| | 　19.6. つなぐ・分ける (L224) | 2.2KB | つなぐ・分けるは、対象のオブジェクトの点を読み直し、面を張り直す(REQ-294)。どちらも推論の部… |
| [functional-design/bim-run.md](functional-design/bim-run.md) | (全体) | 35.6KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従う。対象は選択中のインスタンスと、取り回し… |
| | 　17.8. IPC の口 (L3) | 2.7KB |  |
| | 　17.9. 画面 (L24) | 10.9KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　17.10. 保存 (L120) | 4.6KB | 置き場: 3D モデルの配置の保存先の口(§13.3)の配置の置き場に、インスタンスのサイトごとに部… |
| | 　17.11. 進捗・取り消し・失敗 (L160) | 5.6KB | stateDiagram-v2 |
| | 　17.12. 時間・メモリ・ディスクの目安 (L228) | 1.4KB | 値は見込みで、§17.14 の手順で実測して決め直す。下限の PC は CPU 4 コア・PC のメ… |
| | 　17.13. 保存の項目 (L245) | 0.7KB | §3.3 の表に次を加える。 |
| | 　17.14. 品質と精度の測り方 (L258) | 5.0KB | 偽 IVION の点群(体積の計測 §10 と同じ既知の形の生成の仕組み)として、寸法が既知の部屋を… |
| | 　17.15. 対応関係 (L292) | 2.2KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　17.16. 既知の制約と未解決の事項 (L327) | 2.0KB | オフライン: 推論の部品を導入済みの PC と PIN したサイトでは、点をキャッシュから読み(§7… |
| [functional-design/bim.md](functional-design/bim.md) | (全体) | 34.9KB | 指定した範囲(クロップの箱か階の全体)の全解像度の点から、幾何の分割と AI のラベル付けのラベルで… |
| | 17. 部材の当てはめによるモデル化 (L3) | 2.2KB |  |
| | 　17.1. 構成と方式 (L20) | 4.5KB | 構成要素 | 持つもの | 持たないもの | |
| | 　17.2. 処理の流れ (L39) | 2.5KB | !部材の当てはめの処理の流れ |
| | 　17.3. 推論の口への要求の種類 (L86) | 4.7KB | 推論の口(§14.16)の要求の種類の列挙に、次の 3 つを足す(§14.16.6)。既存の種類の形… |
| | 　17.4. 範囲と点の読み取り (L106) | 3.0KB | 範囲 | 形 | 選べる条件 | |
| | 　17.5. 分割と当てはめ (L133) | 10.3KB | 値はどれも仮置きで、§17.14 の合成の部屋と実データの 1 階分で決め直す。値は実行の記録に条件… |
| | 　17.6. 部材のデータの型 (L215) | 3.0KB | 項目 | 中身 | |
| | 　17.7. IFC4 と GLB への対応 (L268) | 4.2KB | スキーマは IFC4(ADD2 TC1)、単位はメートルとラジアン、座標はサイト座標とし、地理参照(… |
| [functional-design/bundle-source.md](functional-design/bundle-source.md) | (全体) | 16.7KB | 要件 §3.78(REQ-1210〜REQ-1216・REQ-1248)を実現する。詳細設計は de… |
| | 72. 手元の bundle を開く (L3) | 0.6KB |  |
| | 　72.1. 構成 (L7) | 2.0KB | レンダラ ──IPC(今のまま + bundles:add・bundle:progress)── m… |
| | 　72.2. 画面の流れ (L25) | 2.1KB | 1. bundle を開く: 左パネルの接続先とサイトの節の、入口の一覧の見出しに「bundle を… |
| | 　72.3. bundle で使えるもの・使えないもの (L35) | 4.6KB | 区分 | 機能 | |
| | 　72.4. 開けないときの出し方 (L58) | 1.4KB | 開けなかった理由は、データセットの節と左パネルの bundle の状態に「bundle を開けません… |
| | 　72.5. 記録の共有(serial) (L72) | 1.4KB | 計測・体積の計測・プロジェクト・ビュープリセット・サイトごとの設定(クロップ・スペースクリア・表示の… |
| | 　72.6. 作業フォルダと空き (L80) | 1.1KB | 解凍した点群は、アプリのデータの置き場(userData)の下の bundle-work/ に bu… |
| | 　72.7. 守り (L87) | 1.0KB | 読み取りプロセスが開くのは、main のファイルを選ぶ画面が返したパスと、覚えてある行のパスだけ。レ… |
| | 　72.8. 試験 (L94) | 2.0KB | 要件 | 本書 | 機能試験 | |
| [functional-design/cache-delete.md](functional-design/cache-delete.md) | (全体) | 10.6KB | 要件 §3.35(REQ-600〜REQ-605)を実現する。キャッシュの置き場・索引・PIN の台… |
| | 35. キャッシュのインスタンス単位・サイト単位の削除 (L3) | 0.6KB |  |
| | 　35.1. UI イメージ (L7) | 0.9KB | !キャッシュの削除の UI イメージ |
| | 　35.2. 消すものと残すもの (L15) | 1.7KB | 置き場 | 中身 | 削除で | |
| | 　35.3. 置き場と操作 (L33) | 2.1KB | 行 | 開き方 | 項目 | 押せる条件 | |
| | 　35.4. 確認のダイアログ (L49) | 1.4KB | 項目 | 中身 | |
| | 　35.5. PIN の扱い (L65) | 0.6KB | 「PIN した記録を残す」(既定): 対象のうち PIN の所属を持たない記録だけを消す。PIN の… |
| | 　35.6. 表示中のサイト (L71) | 0.7KB | 開き方 | PIN | 削除の後 | |
| | 　35.7. 処理の流れと IPC (L81) | 0.9KB | !キャッシュの削除の流れ |
| | 　35.8. 書き込み中の記録との競合 (L94) | 0.7KB | 消す記録は開始の時点で索引に載っているものだけ。書き込みの途中のファイル(一時ファイルと置き換え先)… |
| | 　35.9. i18n とテーマ (L101) | 0.2KB | 文言は cache.delete. の名前空間に ja / en で置く。 |
| | 　35.10. 対応関係 (L106) | 0.2KB | 要件 | 本章 | |
| [functional-design/cache-download.md](functional-design/cache-download.md) | (全体) | 19.8KB | 要件 §3.49(REQ-860〜REQ-867)を実現する。ダウンロードはサイトの PIN(§7.… |
| | 49. サイトごとのダウンロード (L3) | 0.6KB |  |
| | 　49.1. UI イメージ (L7) | 0.6KB | !サイトごとのダウンロードの UI イメージ |
| | 　49.2. サイトの行の印 (L15) | 1.7KB | 行の印はそのサイトの PIN の状態(§7.7.4)で決める。PIN が無ければ印を出さない。 |
| | 　49.3. 進みの行 (L35) | 0.9KB | サイトの節の見出しの下に、取得中・見積もり中・確認中・待機中の PIN があるときだけ 1 行を出す… |
| | 　49.4. メニューの項目 (L43) | 1.6KB | PIN の状態 | 項目(上から) | 押せる条件 | |
| | 　49.5. 開いていないサイトのダウンロード (L60) | 0.5KB | PIN の仕事は、もともと開いているサイトの表示のセッションを使わず、インスタンスのログインとサイト… |
| | 　49.6. POI を必ず含める (L66) | 1.3KB | 新しい PIN は、行からも右パネルからも POI を含める(pois・poi_types・poi_… |
| | 　49.7. 右パネルの言い方 (L73) | 1.2KB | 右パネルの「キャッシュ」の節(§7.10)の文言の「PIN」を「ダウンロード」に改める(en は "… |
| | 　49.8. オフラインで全部の表示 (L90) | 1.2KB | ダウンロードを終えた(PIN が完了か差分あり)サイトを、IVION に接続できない状態で開いたとき… |
| | 　49.9. IPC の口 (L105) | 1.1KB | §7.12 の表に次を加える。受け口の検証は §1.3 と同じ。 |
| | 　49.10. i18n とテーマ (L117) | 0.4KB | 文言は cache.download. に ja / en で置き、§49.7 の改めは cache… |
| | 　49.11. 対応関係 (L122) | 0.3KB | 要件 | 本章 | |
| | 　49.12. 行の 2 つの大きさ (L135) | 2.0KB | 完了したサイトの行には、印の大きさ(ダウンロードの大きさ)と、その右のキャッシュの大きさ(§35.1… |
| | 　49.13. 取得できなかったものの理由 (L148) | 3.8KB | 2026-11-06 に本物の kke(IVION 12.1.6)のサイト RVCテスト２のダウンロ… |
| | 　49.14. 取得できなかったときの詳細なログ (L167) | 2.0KB | ダウンロードの取得か差分の確認を終えて 1 件でも飛ばしがあったとき、または取得が中断したとき、原因… |
| [functional-design/cache.md](functional-design/cache.md) | (全体) | 47.1KB | 点群とパノラマ写真などのサイトのデータを、この PC のストレージに保存して使い回す。普段の表示で読… |
| | 7. キャッシュ (L3) | 0.7KB |  |
| | 　7.1. 方式の選択 (L7) | 3.8KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　7.2. 構成と置き場 (L22) | 1.8KB | !キャッシュの構成と読みの経路 |
| | 　7.3. キーと版 (L34) | 1.9KB | キーは次の組とする。 |
| | 　7.4. 読みの経路 (L56) | 2.3KB | cloud:read-hierarchy と cloud:read-node の受け口で、既存の検証… |
| | 　7.5. 権限の確認 (L94) | 0.8KB | 記録を使えるのは、dataset:open が署名付き URL の発行と metadata.json… |
| | 　7.6. 上限と追い出し (L101) | 1.9KB | | 点群の側 | パノラマ写真の側 | |
| | 　7.7. PIN (L119) | 9.1KB | PIN は「インスタンス・サイト」の組を 1 件とし、サイト単位の 1 つの操作で両方の側のデータを… |
| | 　7.8. 差分の確認と取り直し (L229) | 3.2KB | PIN の行の「差分を確認」と、PIN したサイトをオンラインで開いたとき(site:open の後… |
| | 　7.9. パノラマ写真の取得 (L270) | 0.9KB | 一覧: GET {instance}/api/site/{id}/images を読み、各画像の属す… |
| | 　7.10. 左パネルの「キャッシュ」の節 (L277) | 3.7KB | 図は見え方を示すものであり、要素と条件の正は本節の本文とする。 |
| | 　7.11. エラー時の表示 (L320) | 1.7KB | 通信の失敗の種別は §2.10 に従い、キャッシュに固有のものを次に加える。文言はレンダラが辞書から… |
| | 　7.12. IPC の口 (L336) | 2.0KB | §1.3 の表に次を加える。受け口の検証は §1.3 と同じで、PIN はメインが発行する ID で… |
| | 　7.13. 保存の項目 (L354) | 0.6KB | §3.3 の表に次を加える。 |
| | 　7.14. 対応関係 (L366) | 0.7KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　7.15. オフライン (L381) | 10.0KB | IVION に接続できないとき、またはそのインスタンスに IVION のログインが無いとき(ログアウ… |
| | 　7.16. 既知の制約 (L477) | 1.4KB | オフラインの権限: オフラインでは、IVION で外された権限と変わったデータを見分けられない。この… |
| [functional-design/cad-convert.md](functional-design/cad-convert.md) | (全体) | 20.8KB | 要件 §3.67(REQ-1035〜REQ-1040)・§4.67・§5.67(AC-1463〜AC… |
| | 67. CAD 変換の部品(STEP・IGES・BREP のネイティブ変換) (L3) | 0.3KB |  |
| | 　67.1. 概要と位置づけ (L7) | 2.0KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　67.2. 部品の中身 (L19) | 1.0KB | 中身 | 内容 | |
| | 　67.3. 導入先と環境 (L30) | 1.0KB | 導入先は Windows で %LOCALAPPDATA%\SiteVantage\cad\、Ubu… |
| | 　67.4. 導入・更新・取り除き・中止と点検 (L45) | 3.6KB | 設定の項「CAD 変換の部品」のダイアログ(§67.5)から行う。main が段取りを持ち、段階と結… |
| | 　67.5. 設定の画面 (L88) | 1.9KB | 右パネルの 3D モデルの区画(§21.11)の末尾に「CAD 変換の部品 [管理]」の項を置き、押… |
| | 　67.6. 変換の経路 (L109) | 3.0KB | §13.17.1 の 1 つの入口で、STEP・IGES・BREP のときだけ経路を選ぶ。変換結果の… |
| | 　67.7. 変換の中身 (L147) | 1.8KB | 面の割り方: wasm の既定と同じ値を convert に渡す。STEP は線の許容 0.01 m… |
| | 　67.8. 見せ方 (L156) | 1.1KB | 変換の札: STEP・IGES・BREP を変換している間、3D 表示の上端の中央(§13.12.3… |
| | 　67.9. IPC (L163) | 1.7KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従う。renderer は導入先・環境・子の… |
| | 　67.10. 異常系 (L176) | 1.9KB | 場面 | 起きること | 画面 | その後 | |
| | 　67.11. 後の拡張 (L195) | 0.4KB | オフラインの同梱導入: 推論の部品の同梱の版(§14.2.5)と同じ形で、lock の中身の whe… |
| | 　67.12. 対応関係 (L199) | 0.5KB | 要件 | 設計 | 機能試験 | |
| [functional-design/center-layout.md](functional-design/center-layout.md) | (全体) | 35.8KB | 要件は requirements.md §3.58(REQ-950〜REQ-959)。詳細設計は d… |
| | 58. 中央パネルの分割レイアウトとペインの選択 (L3) | 0.2KB |  |
| | 　58.1. 構成 (L7) | 1.5KB | 中央パネルは上の段と下の段からなり、各段は左のペインと右のペインからなる。ペインの位置は top-l… |
| | 　58.2. UI イメージ (L14) | 0.4KB | 既定のレイアウトで、下の右の 3D 表示のペイン(サイドの固定・プライマリ連動のクロップ)のペインの… |
| | 　58.3. 分割と境目 (L20) | 0.8KB | 上下の境目(layout-splitter-center、高さ 5 px)と、段ごとの左右の境目(l… |
| | 　58.4. ペインのメニュー (L27) | 3.0KB | 各ペインの左上に小さなメニューのボタン(pane-menu-<位置。三本線のアイコン、題はペインの名… |
| | 　58.5. 3D の描き方 (L43) | 1.7KB | WebGL のコンテキストはこれまでどおりプライマリビューの canvas(view-canvas)… |
| | 　58.6. 点群の立面のペイン (L52) | 2.5KB | 段階 ③(2026-11-06)で立面の種類は廃止し、3D 表示のペインの一つの状態(点群・平行投影… |
| | 　58.7. プライマリビューの視点の表示 (L64) | 1.0KB | 2D マップ: これまでの扇(位置・向き・水平の画角。§20.5.3)。 |
| | 　58.8. 連動 (L71) | 1.6KB | 2D マップの階: これまでどおり(§20.5.2)。プライマリビューのカメラの高さで自動に選ぶ。 |
| | 　58.9. 保存 (L80) | 1.2KB | 設定 center に、上下の分割の有無と比・段ごとの左右の分割の有無と比・4 つの位置の種類と立面… |
| | 　58.10. 試験の口 (L88) | 0.3KB | layout(): 今のレイアウト(設定 center の形)と、出ているペインの位置・種類・向き・… |
| | 　58.11. 対応関係 (L93) | 0.3KB | 要件 | 機能設計 | |
| | 　58.12. 既知の制約 (L108) | 0.4KB | 立面は点群だけを描き、POI・パノラマ・計測・3D モデルを描かない。 |
| | 　58.13. 立面のペインのクロップ (L114) | 3.5KB | 立面のペインは設定 crop(linked・own・off。既定 linked)を持ち、レイアウトと… |
| | 　58.14. プライマリ以外の 3D 表示のペイン(段階 ③) (L127) | 9.4KB | 要件は REQ-958・REQ-959(2026-11-06 ユーザー指示)。§58.1・§58.4… |
| | 　58.15. 視点の操作のボタンとパネル (L150) | 7.3KB | 3D 表示のペイン(プライマリと副ペイン)の上部の帯の右寄せの組に、1 つのアイコンボタン「視点の操… |
| [functional-design/cloud-settings.md](functional-design/cloud-settings.md) | (全体) | 16.5KB | 要件 §3.47(REQ-840〜REQ-846)・§4.47・§5.47(AC-1280〜AC-1… |
| | 47. 点群の表示の設定 (L3) | 0.6KB |  |
| | 　47.1. bundle-editor の項目と点群の属性 (L9) | 3.4KB | bundle-editor の cloud-settings.service.ts と上端の行の歯車… |
| | 　47.2. SiteVantage の表示設定の項目 (L40) | 7.8KB | 項目は全部ペインごとに持つ(2026-11-07 ユーザー指示)。 1〜9(点の色・エッジの強調・点… |
| | 　47.3. 描き方 (L78) | 1.4KB | 点の色: 全ノードで共有する値で「カラー / データセットの色」を選び、ノードごとにそのデータセット… |
| | 　47.4. 表示クオリティの効き方 (L85) | 1.9KB | 詳細度: 段(ノード名の長さ − 1、根が 0)が詳細度を超えるノードを選ばない。今の上限 8 は既… |
| | 　47.5. 試験の口 (L93) | 1.0KB | 口 H(cloudDisplay())に、点の色・データセットの色の数・不透明度・エッジの強調を掛け… |
| [functional-design/crop-view.md](functional-design/crop-view.md) | (全体) | 14.6KB | クロップ中の 3D 表示の見え方を bundle-editor のアプリ(以下 BE。手順 5 で消… |
| | 45. クロップ中の視点と向きのボタン (L3) | 0.4KB |  |
| | 　45.1. BE との対応 (L7) | 3.3KB | BE のコード(cloud-preset.ts・view-controller.ts の toggl… |
| | 　45.2. クロップのオービット (L28) | 4.3KB | クロップとカメラの種類(一人称・オービット。§11.4)は独立に選ぶ(2026-11-06 ユーザー… |
| | 　45.3. 向きのボタン (L41) | 2.7KB | ボタン | 仰角 | 名前(title・aria-label) | |
| | 　45.4. 箱の外のロケーションマーカー (L58) | 1.5KB | クロップ中は、3D 表示のパノラマの印(§20.3.7・§20.5.11 で選んだもの)のうち箱にか… |
| | 　45.5. UI イメージ (L65) | 1.1KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　45.6. 対応関係 (L76) | 0.3KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　45.7. 箱の編集を切ったとき (L85) | 0.6KB | 箱の編集(§9.12)を切っている間も、カメラは選んでいる種類(オービットならクロップのオービット。… |
| [functional-design/crop.md](functional-design/crop.md) | (全体) | 51.1KB | 点群を箱(直方体)で切り取り、箱の中だけを見る表示の機能。要件は REQ-50〜REQ-56(箱の見… |
| | 9. 点群のクロップ表示 (L3) | 1.0KB |  |
| | 　9.1. 方式の選択 (L7) | 3.9KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　9.2. UI イメージ (L22) | 0.5KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　9.3. 帯のボタンと状態行 (L30) | 2.9KB | 中央パネルの 3D 表示の上部の帯の右寄せの道具の、「視点の操作」のボタン(§58.15)のすぐ左に… |
| | 　9.4. 箱 (L46) | 1.2KB | 形: 箱は 1 つで、中心(サイト座標)、3 辺の長さ、鉛直の軸の周りの角で表す。高さの辺はサイトの… |
| | 　9.5. 取っ手と操作 (L55) | 5.0KB | 取っ手は次の 4 種と、頂点のホバーで出す回転・垂直変形の取っ手(§9.13)で、どれも左ドラッグで… |
| | 　9.6. 描き方と LOD (L76) | 1.9KB | 切り取り: ノードごとに、ノード基準の座標(§4.5.1 の n)からクロップの箱の座標(箱の中心を… |
| | 　9.7. 保存と復元 (L88) | 2.2KB | 置き場: 設定のファイル(§3.3)に、インスタンス ID とサイト ID の組ごとに、箱の中心・3… |
| | 　9.8. 失敗時の振る舞い (L116) | 0.7KB | 失敗 | 振る舞い | |
| | 　9.9. 対応関係 (L126) | 1.0KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　9.10. 既知の制約 (L143) | 0.6KB | 表示点数: 箱と交わるノードの点で数えるので、箱の外で描かない点も含む。 |
| | 　9.11. 2D フロアマップの箱 (L149) | 6.1KB | クロップ中は、2D フロアマップ(§20.5)にも箱の水平の断面を描き、地図の上で変形・回転できるよ… |
| | 　9.12. 箱の編集の入切 (L182) | 3.0KB | クロップ中に、箱を変形する取っ手と 3D 表示の箱の枠を出すかどうか(箱の編集)を入切できるようにす… |
| | 　9.13. 隠れた辺の点線・頂点の回転の取っ手・ギズモの表示 (L199) | 6.9KB | 3D 表示の箱の見た目と操作を、mmview2 のスペースクリアの立体と 2D フロアマップの箱(§… |
| | 　9.14. クロップのモードと設定のポップオーバー (L241) | 13.6KB | 要件 REQ-1050〜REQ-1054(2026-11-07 ユーザー指示)。切り取りの形を「矩形… |
| [functional-design/dollhouse.md](functional-design/dollhouse.md) | (全体) | 27.1KB | ドールハウスは、点の法線から見て裏側から見ている点を描かない表示である。壁を外から見ると手前の壁の点… |
| | 11. 点群のドールハウス表示・オービット・階の切り取り (L3) | 1.4KB |  |
| | 　11.1. 方式の選択 (L11) | 2.6KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　11.2. UI イメージ (L26) | 0.7KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　11.3. 表示の切り替え(ドールハウス) (L34) | 3.0KB | ドールハウスの入切は、中央パネルの上部の帯の点群の副ボタン(▾。§68.2。2026-11-07 に… |
| | 　11.4. オービット (L45) | 4.6KB | 「視点の操作」のパネル(§58.15)のカメラの段の先頭に、入切の選択肢「オービット」を置く(202… |
| | 　11.5. 階の切り取り(2026-11-07 に廃止) (L73) | 2.1KB | 右パネルの断面の区画の小見出し「階の切り取り」(入切のスイッチ・階の選択欄・高さのスライダーで、指定… |
| | 　11.6. 描き方と LOD (L84) | 2.4KB | 法線: 点群の属性 normal_oct16(§11.10)を復号の worker で 3 成分の法… |
| | 　11.7. クロップとの併用 (L94) | 0.6KB | クロップ(§9。矩形・フロア・奥行きのモード)・ドールハウス・オービットは互いに独立に入切し、どれか… |
| | 　11.8. 保存と復元 (L100) | 2.9KB | 置き場: 設定のファイル(§3.3)に、インスタンス ID とサイト ID の組ごとに、ドールハウス… |
| | 　11.9. 失敗時の振る舞い (L135) | 0.9KB | 失敗 | 振る舞い | |
| | 　11.10. IVION との対応 (L145) | 3.4KB | 本物の kke(インスタンス kke.navvis-enterprise.com/iv)のサイト「R… |
| | 　11.11. 対応関係 (L172) | 0.5KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　11.12. 既知の制約 (L183) | 1.5KB | 法線の無いデータセット: 法線を推定しない。属性 normal_oct16 を持たない点群(古い I… |
| [functional-design/hide-volume-3d.md](functional-design/hide-volume-3d.md) | (全体) | 17.0KB | REQ-990・REQ-1033・REQ-1101〜REQ-1104・REQ-1115 と §62.… |
| | 　62.14. 3D 表示の枠線・プレビュー・ハンドル (L3) | 16.6KB |  |
| [functional-design/hide-volume-orientation.md](functional-design/hide-volume-orientation.md) | (全体) | 12.1KB | REQ-1113〜REQ-1116 の土台を決める。立体は矩形・多角形とも、基準の点・向き・局所座標… |
| | 　62.15. 立体の向き (L3) | 11.8KB |  |
| [functional-design/hide-volume-session.md](functional-design/hide-volume-session.md) | (全体) | 45.0KB | 立体の追加と編集は、1 回の「セッション」として始めて終える。セッションは同時に 1 つで、操作パネ… |
| | 　62.4. 置く・整える・保存する(3D 表示) (L3) | 44.7KB |  |
| [functional-design/hide-volume.md](functional-design/hide-volume.md) | (全体) | 49.3KB | 要件 §3.62(REQ-990〜REQ-996・REQ-1033・REQ-1099〜REQ-110… |
| | 62. スペースクリア(立体の中の点群を描かない) (L3) | 1.0KB |  |
| | 　62.1. 構成と方式 (L7) | 7.1KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　62.2. UI イメージ (L28) | 1.2KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　62.3. 右パネルの「スペースクリア」の区画 (L36) | 9.6KB | 右パネルの単独の区画「スペースクリア」(hideVolume。右ツールバーの上段 4 のまとまりの「… |
| | 　62.5. 点群を描かない仕組み (L80) | 2.6KB | 対象: 入っている立体のうち、セッションで直している最中でないもの(最大 64 個。並びは一覧の順)… |
| | 　62.6. 拾わない (L92) | 1.1KB | 点を拾う処理が使う「描かない点の条件」(ドールハウスの裏側と範囲の奥行きを判定する純関数。§11.6… |
| | 　62.7. 2D フロアマップ (L99) | 4.2KB | 2D フロアマップ(§20.5。以下、地図)には作成・編集中の立体 1 つだけを上から見た形で出し、… |
| | 　62.8. 保存と復元 (L123) | 5.0KB | 置き場: 設定の hideVolumes に、インスタンスの ID・サイトの ID・立体の列の組の行… |
| | 　62.9. 試験の口 (L144) | 2.9KB | 立体の一覧・除去の入切・形状の表示は UI(行の aria-pressed)と設定のファイル(hid… |
| | 　62.10. 移植元との対応 (L153) | 8.4KB | 区分は、揃えた(mmview2 のコードと同じ挙動・見え方)・意図した差(SiteVantage の… |
| | 　62.11. 対応関係 (L194) | 1.3KB | 要件 | 機能設計 | |
| | 　62.12. 既知の制約 (L225) | 1.7KB | パノラマの表示では、セッションのギズモ・再配置・形状編集のハンドルと頂点の削除を点群の表示と同じく受… |
| | 　62.13. 他の機能との関係 (L237) | 2.4KB | ドールハウス(§11.6): 点を拾う側の描かない点の条件は 1 つの純関数にまとめ、スペースクリア… |
| [functional-design/left-select.md](functional-design/left-select.md) | (全体) | 11.3KB | 要件 §3.57(REQ-940〜REQ-946)を実現する。左パネルの「接続先とサイト」の節(§2… |
| | 57. 左パネルの選択と開く・情報のサブパネル (L3) | 0.5KB |  |
| | 　57.1. UI イメージ (L7) | 0.8KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。図は E2E の見本(packages… |
| | 　57.2. 選ぶと開く (L23) | 2.0KB | 操作 | インスタンスの行 | サイトの行 | |
| | 　57.3. 行の見た目 (L37) | 1.6KB | 状態 | 地 | 名前 | 印 | |
| | 　57.4. 情報のサブパネル (L49) | 2.1KB | 置き場: 「接続先とサイト」の節の中で、インスタンスの一覧の下にインスタンスの情報、サイトの一覧の下… |
| | 　57.5. 右パネル (L75) | 0.3KB | 右ツールバーの「サイトの情報」の区画(§21.3 の上段 1 の site)とそのボタンを除く。上段… |
| | 　57.6. 対応関係 (L80) | 0.4KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　57.7. サブパネルの開閉 (L92) | 1.0KB | インスタンスの情報とサイトの情報の見出し(§57.4)を押せる帯にし、押すたびに本文(項目の表・案内… |
| | 　57.8. サイトの情報のキャッシュの行 (L99) | 2.1KB | サイトの情報(§57.4)の名前・説明・ID の後(開いているサイトではデータセット・総点数・範囲の… |
| [functional-design/left-toolbar.md](functional-design/left-toolbar.md) | (全体) | 6.9KB | 要件 §3.23(REQ-370〜REQ-375)を実現する。右パネルの右ツールバー(§21)の鏡写… |
| | 23. 左パネルの左ツールバー (L3) | 0.3KB |  |
| | 　23.1. UI イメージ (L7) | 0.3KB | UI 図の描き直しは残りの作業とする(タスク 20261105-site-vantage-left-… |
| | 　23.2. 画面の構成 (L11) | 0.6KB | 画面の左端に幅 40 px の左ツールバーを置き、その右に左パネル(開いているときだけ)とスライドグ… |
| | 　23.3. 節とアイコン (L18) | 2.0KB | 順 | 節 | ID | 絵柄 | 中身 | |
| | 　23.4. 押したときの振る舞い (L33) | 0.7KB | 右ツールバーの §21.4 の表と同じ。 |
| | 　23.5. 押せないアイコン (L47) | 0.7KB | 「データセット」の節は、これまでデータセットの節を出していなかった状態(インスタンスを選んでいない、… |
| | 　23.6. 記憶と既定 (L55) | 0.8KB | 設定の左パネルの項目に、最後に開いた節 section を足す(§3.3)。開閉 open と幅 w… |
| | 　23.7. トップバー (L62) | 0.4KB | トップバーから左パネルの開閉のボタンを除く(§2.3)。左パネルは左ツールバーで開閉する(2026-… |
| | 　23.8. 中身の差し込み (L66) | 0.3KB | 左パネルが開いている間は、出し分けの条件を満たす部品をすべて置いたままにし、出していない節は隠す(右… |
| | 　23.9. 対応関係 (L70) | 0.3KB | 要件 | 機能設計 | 機能試験 | |
| [functional-design/linux-package.md](functional-design/linux-package.md) | (全体) | 9.3KB | 要件 §3.28(REQ-480〜REQ-486)を実現する。Windows の exe の組み立て… |
| | 28. Ubuntu 向けの実行形式 (L3) | 0.3KB |  |
| | 　28.1. 形式と作り方 (L7) | 2.4KB | 項目 | AppImage | .deb | |
| | 　28.2. 起動の包みとサンドボックス (L36) | 2.5KB | Chromium のサンドボックスは、Linux では利用者の名前空間(user namespace… |
| | 　28.3. FUSE の無い PC (L51) | 0.6KB | 静的な runtime は libfuse2 を要らないが、カーネルの FUSE(/dev/fuse… |
| | 　28.4. 推論の部品 (L58) | 1.5KB | 同梱は Windows と同じ(機能設計 §14.2.1): resources/inference… |
| | 　28.5. 確かめ (L65) | 1.2KB | Windows の exe の確かめ(§1.5)と同じく、外れた項目を全部集めてから止める。 |
| | 　28.6. 試験の方針 (L77) | 0.5KB | 単体試験: 設定・起動の包み(偽の unshare で判定の枝を回す)・確かめの関数・置き場の既定を… |
| [functional-design/map-fast.md](functional-design/map-fast.md) | (全体) | 8.9KB | 要件 §3.37(REQ-640〜REQ-644)・§4.37・§5.37(AC-1080〜AC-1… |
| | 37. 2D フロアマップの速い表示 (L3) | 0.3KB |  |
| | 　37.1. IVION の Web のビューワの取り方(kke の実物) (L7) | 1.5KB | kke のサイト「RVCテスト２」を IVION 12.1.6 の Web のビューワで開いたときの… |
| | 　37.2. 改修前の遅さ(計測) (L17) | 1.6KB | kke の RVCテスト２を、改修前の SiteVantage で開いて計った(E2E の FT-2… |
| | 　37.3. 処理方式 (L39) | 2.8KB | 一覧を先に: renderer はサイトが開くと、カラーの地図の一覧(viewer:tiled-ma… |
| | 　37.4. IPC (L50) | 1.0KB | チャネル | 引数 | 値 | |
| | 　37.5. 処理のシーケンス (L61) | 0.7KB | sequenceDiagram |
| | 　37.6. 既知の制約 (L83) | 0.6KB | 目次は probe(HEAD)と末尾の範囲の 2 往復で読む(Web のビューワは bytes=-2… |
| [functional-design/map-gizmo.md](functional-design/map-gizmo.md) | (全体) | 7.4KB | 要件 §3.75(REQ-1195〜REQ-1197)を実現する。詳細設計は detailed-de… |
| | 71. 2D フロアマップのギズモ (L3) | 0.4KB |  |
| | 　71.1. 構成 (L7) | 0.8KB | 部品の形・当たり・ドラッグの量は、対象を知らない地図のギズモの部品(純関数)に置く。対象(3D モデ… |
| | 　71.2. ギズモの形 (L15) | 1.8KB | 部品 | 形 | 色 | 出すとき | |
| | 　71.3. スペースクリア (L29) | 1.0KB | 出すあいだ: 作成・編集中の立体を置いた後で、操作のモードが移動か回転のあいだ。形状編集・再配置・属… |
| | 　71.4. 3D モデル (L37) | 1.2KB | 出すあいだ: 3D 表示のギズモ(§13.19)を出す条件と同じく、表示中でロックを外し、処理中でな… |
| | 　71.5. 地図の操作 (L46) | 1.2KB | 当たりの順: 地図を回すドラッグ(右ドラッグ・Shift + 左ドラッグ)→ スペースクリアの形状編… |
| | 　71.6. mmview2 との差 (L54) | 0.8KB | mmview2 | SiteVantage | 扱い | |
| [functional-design/map-poi.md](functional-design/map-poi.md) | (全体) | 6.6KB | 要件 §3.41(REQ-720〜REQ-725)・§4.41・§5.41(AC-1160〜AC-1… |
| | 41. 2D フロアマップの POI (L3) | 0.4KB |  |
| | 　41.1. IVION の Web のビューワの 2D の表示(kke の実物) (L9) | 2.2KB | kke のサイト「RVCテスト２」を IVION 12.1.6 の Web のビューワの 2D の表… |
| | 　41.2. 出す POI と階 (L25) | 0.7KB | 対象: PoiService の一覧のうち、表示の木の判定(§33.5 の shownPredica… |
| | 　41.3. 描き方 (L31) | 1.6KB | 描く順(§20.5.3 に足す): 地 → 地図 → パノラマの印 → POI の印 → 選んだ P… |
| | 　41.4. 操作と当たり (L40) | 1.1KB | 当たり: 描いた POI の四角(32 px)の中。重なれば上に描いたもの。POI の当たりをパノラ… |
| | 　41.5. 試験の口 (L48) | 0.3KB | 口 F(floorMap())の drawn に、描いた POI の印の列 pois(ID・画面の中… |
| [functional-design/mask.md](functional-design/mask.md) | (全体) | 40.0KB | 要件 §3.79(段 4a は REQ-1217〜REQ-1223、段 4b は REQ-1224〜… |
| | 73. マスク (L3) | 0.5KB |  |
| | 　73.1. 構成 (L7) | 2.3KB | レンダラ                               main           … |
| | 　73.2. 区画「マスク」 (L30) | 3.7KB | 右ツールバーのスペースクリアの隣に置く。IVION のサイトでは押せず、ツールチップは「マスク — … |
| | 　73.3. 編集のセッション (L61) | 1.6KB | スペースクリアのセッション(§62.4)をそのまま使う。置き方(「追加」→ 点群をクリック、または … |
| | 　73.4. 輪郭 (L80) | 0.4KB | 3D 表示(パノラマの表示を含む)に、スペースクリアの輪郭の層をもう 1 つ、橙で出す。出すのは輪郭… |
| | 　73.5. 書き出し (L86) | 2.3KB | 1. 「書き出し…」を押すと保存のダイアログが出る(既定は <名前_masked.bundle。NV… |
| | 　73.6. 守り (L104) | 0.5KB | bundle・プロジェクトのファイル・出力先のパスは main だけが持つ。レンダラからパスを受け取… |
| | 　73.7. 試験 (L110) | 4.9KB | 要件 | 本書 | 機能試験 | |
| | 　73.8. 写るパノラマの数え上げ (L137) | 4.3KB | 統合の手順 4 の設計 §5.7 のうち、行の数と当たるパノラマの一覧(段 4b)。数えるのは ma… |
| | 　73.9. パノラマのプレビュー(正距円筒・キューブ) (L149) | 3.3KB | 統合の手順 4 の設計 §5.7 のうち、パノラマのぼかしのプレビュー(段 4b)。正距円筒とキュー… |
| | 　73.10. 当たる範囲の重ね表示 (L162) | 2.7KB | 統合の手順 4 の設計 §5.7 のうち、区画が当たる範囲の重ね表示(段 4b)。区画ごとに、今のパ… |
| | 　73.11. 点群のプレビュー (L174) | 3.6KB | 統合の手順 4 の設計 §5.7 のうち、点群への処理のプレビュー(段 4b)。入の間、点群の表示で… |
| | 　73.12. パノラマの 2D マスク(段 4c) (L187) | 1.9KB | 統合の手順 4 の設計 §5.11 の画面(段 4c)。パノラマの表示で、1 枚のパノラマの上に矩形… |
| | 　73.13. 入口と置き方 (L203) | 2.0KB | 区画のコマンドバーの「追加」は、押すとメニューを開く「追加 ▾」: 区画(3D)(今の追加)・パノラ… |
| | 　73.14. 整える・保存 (L214) | 1.8KB | 操作パネルはスペースクリアと同じ並び(モードの欄・属性の欄・案内文・形の欄・知らせの行・[キャンセル… |
| | 　73.15. パノラマを移ったとき (L223) | 0.7KB | 置いている途中(矩形の 1 つ目の隅の後・多角形の点を置いている間)に別のパノラマへ移る・点群の表示… |
| | 　73.16. 一覧 (L228) | 1.3KB | 3D の区画の行の後に、見出し「パノラマのマスク」と行を並べる(見せる行があるときだけ見出しを出す)… |
| | 　73.17. 画面での見せ方・プレビュー・書き出し (L236) | 1.5KB | 今のパノラマに付いたマスクの輪郭を写真の上に出す(3D の区画の輪郭と同じ橙・行に載せるとマゼンタ・… |
| [functional-design/measure-2.md](functional-design/measure-2.md) | (全体) | 9.0KB | IVION の計測にある編集の操作(全体の移動・回転、複製、色、説明、フォルダ)と表示の設定(名前・… |
| | 　12.18. 計測の編集と表示の操作 (L3) | 8.7KB |  |
| [functional-design/measure-coords.md](functional-design/measure-coords.md) | (全体) | 5.5KB | 計測の座標をサイト座標か地理座標(WGS 84 の経度・緯度と高さ)で出す(REQ-1200〜REQ… |
| | 　12.22. 計測の座標系 (L3) | 5.2KB |  |
| [functional-design/measure-map-edit.md](functional-design/measure-map-edit.md) | (全体) | 5.8KB | 2D フロアマップ(以下、地図)に描いた計測(§12.17)を、3D の表示と同じ編集の操作で直す(… |
| | 　12.21. 2D フロアマップでの計測の編集 (L3) | 5.5KB |  |
| [functional-design/measure-map.md](functional-design/measure-map.md) | (全体) | 5.7KB | 2D フロアマップ(§20.5。以下、地図)にも計測を描き、地図の上で点を置いて測る(REQ-117… |
| | 　12.17. 2D フロアマップでの計測 (L3) | 5.4KB |  |
| [functional-design/measure-units.md](functional-design/measure-units.md) | (全体) | 3.7KB | 計測の値をメートル法かヤード・ポンド法で出す(REQ-1180・REQ-1181)。計測のデータ(点… |
| | 　12.19. 計測の単位系 (L3) | 3.4KB |  |
| [functional-design/measure.md](functional-design/measure.md) | (全体) | 49.1KB | 3D 表示の点をクリックで拾い、IVION の計測の種類(13 種)と、IVION に無い角度・方位… |
| | 12. 計測 (L3) | 0.8KB |  |
| | 　12.1. 方式の選択 (L7) | 2.7KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　12.2. UI イメージ (L20) | 0.6KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　12.3. 構成要素 (L32) | 1.3KB | すべてレンダラに置き、保存だけをメインが持つ。 |
| | 　12.4. 右パネルの計測の節 (L50) | 2.8KB | 右パネルに区画「計測」を置く(右ツールバーの計測で開く)。サイトを開いていない間は節の中に案内を出し… |
| | 　12.5. 種類と値 (L70) | 4.6KB | 点は置いた順に p1, p2, …、座標はサイト座標 (x, y, z)(m)とする。北はサイト座標… |
| | 　12.6. 点を拾う (L113) | 2.4KB | カーソルの位置から点を 1 つ拾う。点を置くとき、ドラッグで動かすとき、カーソルを動かして候補を示す… |
| | 　12.7. 操作 (L124) | 4.4KB | 道具の状態は次のとおりとする。 |
| | 　12.8. 3D の表示 (L170) | 2.9KB | 描く順: 点群の後に、線・点の印・ラベルの順で、深度で隠さずに描く。線と点の印の位置は点群と同じくカ… |
| | 　12.9. 断面の図 (L180) | 2.7KB | 断面は、2 点 A・B を結ぶ線に沿った幅 w の帯の中の点の高さを、線上の位置に対して描く図である… |
| | 　12.10. 保存と一覧 (L195) | 2.5KB | 置き場: メインが計測のファイルを userData の下に持ち、インスタンス ID とサイト ID… |
| | 　12.11. 失敗時の振る舞い (L229) | 0.7KB | 失敗 | 振る舞い | |
| | 　12.12. 対応関係 (L240) | 1.3KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　12.13. 既知の制約 (L272) | 2.9KB | 拾える位置: 点そのものを拾い、点の間を補わない。点の間隔が粗い遠くでは、近づいて LOD が細かく… |
| | 　12.14. 書き出し (L287) | 7.1KB | 対象: 今のサイトの計測のうち、表示を入れているもの(§12.4 の表示の入切)を一覧の順で書き出す… |
| | 　12.15. パノラマの表示での計測 (L355) | 4.7KB | パノラマの表示(§20.3)でも、点群の表示と同じ道具・同じ操作で測る(IVION と同じ)。計測の… |
| | 　12.16. IVION にそろえた種類とキー操作 (L392) | 4.0KB | 種類の並びと名前(§12.4・§12.5)、終え方と Escape(§12.7)に加え、横・縦の種類… |
| [functional-design/mesh-run.md](functional-design/mesh-run.md) | (全体) | 35.6KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従う。結果の対象は選択中のインスタンスと、取… |
| | 　16.7. IPC の口 (L3) | 4.0KB |  |
| | 　16.8. 画面 (L30) | 12.1KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　16.9. 結果の保存・ライブラリ・PLY (L160) | 4.4KB | 置き場: 3D モデルの保存先の口(§13.3)の、インスタンスの URL とサイト ID の組ごと… |
| | 　16.10. 進捗・取り消し・失敗 (L189) | 7.6KB | stateDiagram-v2 |
| | 　16.11. 品質と性能の測り方 (L284) | 2.8KB | 合成の試験データ(要件 §4.16.7): 床 6 m × 4 m・高さ 3 m の箱の部屋を、壁・… |
| | 　16.12. 対応関係 (L295) | 1.6KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　16.13. 既知の制約と未解決の事項 (L332) | 2.7KB | 既知の制約: |
| [functional-design/mesh-tiled-run.md](functional-design/mesh-tiled-run.md) | (全体) | 34.9KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従う。対象は選択中のインスタンスと取り回し番… |
| | 　18.7. IPC の口 (L3) | 5.2KB |  |
| | 　18.8. 画面 (L34) | 8.8KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　18.9. 実行の管理 (L125) | 8.7KB | stateDiagram-v2 |
| | 　18.10. 保存・登録・PLY (L243) | 4.3KB | 置き場: §16.9.1 と同じ保存先の口の結果の置き場に、記録の種類「メッシュ化の結果(タイル化)… |
| | 　18.11. 品質と性能の測り方 (L271) | 3.2KB | 合成の試験データ(要件 §4.18.5): 床 18 m × 14 m・高さ 3 m の箱の部屋を、… |
| | 　18.12. 対応関係 (L284) | 1.3KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　18.13. 既知の制約と未解決の事項 (L315) | 2.9KB | 既知の制約: |
| [functional-design/mesh-tiled.md](functional-design/mesh-tiled.md) | (全体) | 33.4KB | 工場の 1 フロアのような広い範囲を、重なりを持つタイルに分けてメッシュ化し、芯で切ったタイルの面を… |
| | 18. 広い範囲のタイル化メッシュ (L3) | 1.5KB |  |
| | 　18.1. 構成と方式 (L16) | 4.6KB | 構成要素 | タイル化メッシュについて持つもの | 持たないもの | |
| | 　18.2. 範囲とタイル分け (L36) | 5.5KB | 範囲は「クロップの箱」か「階の全体」のどちらかで、メッシュ化の節の範囲の欄(§18.8.2)で選ぶ。 |
| | 　18.3. 処理の流れ (L89) | 9.0KB | !タイル化メッシュの処理の流れ |
| | 　18.4. 推論の口と推論の部品に足すもの (L184) | 3.2KB | 足すもの | 中身 | |
| | 　18.5. タイル化したモデルの形式 (L218) | 5.3KB | 1 つのタイル化したモデルは、目録 1 つと、済んだタイルごとのファイルの組からなる。 |
| | 　18.6. 表示 (L272) | 3.7KB | タイル化したモデルの層: §16.8.3 のメッシュの層の代わりに、タイルごとのオブジェクトを 1 … |
| [functional-design/mesh.md](functional-design/mesh.md) | (全体) | 39.6KB | クロップの箱の中の点群から Poisson 法で面を張り、同じ座標系のパノラマと突き合わせて空間を塞… |
| | 16. 箱の中の点群のメッシュ化とパノラマによる修正 (L3) | 2.0KB |  |
| | 　16.1. 構成と方式 (L17) | 5.4KB | 構成要素 | メッシュ化について持つもの | 持たないもの | |
| | 　16.2. 推論の部品の CPU のみの形 (L40) | 6.5KB | 推論の部品の導入と管理(§14.2)に、GPU を使わない形を足す。CPU のみの形は、推論の部品の… |
| | 　16.3. 推論の口と推論の部品に足すもの (L104) | 5.8KB | 推論の口の要求の種類の列挙(§14.16.3)に次の 3 つを足す(§14.16.6)。既存の種類の… |
| | 　16.4. 処理の流れ (L148) | 5.3KB | !メッシュ化の処理の流れ |
| | 　16.5. 各段階の方式 (L234) | 13.0KB | 箱: 押した時点の範囲を固める。範囲はクロップの箱(中心・3 辺の長さ・鉛直の軸の周りの角。§9.4… |
| | 　16.6. 条件と保存の項目 (L312) | 1.0KB | §3.3 の表に次を加える。条件は変えた時点で保存し、次回の起動でも引き継ぐ。実行の間は変えられない… |
| [functional-design/model-collision.md](functional-design/model-collision.md) | (全体) | 28.8KB | 要件 §3.61(REQ-980〜REQ-985・REQ-1070〜REQ-1074)を実現する。詳… |
| | 61. 3D モデルと点群の干渉チェック (L3) | 1.4KB |  |
| | 　61.1. 方式の選択 (L7) | 3.4KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　61.2. 構成 (L19) | 1.2KB | 部品 | 持つもの | |
| | 　61.3. UI イメージ (L30) | 0.8KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　61.4. 操作モード「干渉チェック」 (L38) | 6.5KB | mmview2 と同じく、干渉チェックは操作パネル(§13.10.2)の操作モードの 1 つである。… |
| | 　61.5. 判定 (L83) | 4.1KB | 外側の局所の密な箱 B(§13.18.1。原点補正・軸の向きの補正の後の、外側の局所の座標)を、外側… |
| | 　61.6. 結果の要約 (L115) | 3.8KB | mmview2 と同じく結果の行と付記の行の 2 行だけを出す。 |
| | 　61.7. 干渉した点の表示・点滅・マージンプレビュー・「モデルを非表示」 (L146) | 2.0KB | 赤(#ff0000)の点を、「球半径」の直径の大きさ(距離で変わる。mmview2 の干渉球の半径の… |
| | 　61.8. 失敗と中止 (L155) | 0.8KB | 理由 | 文言 | 振る舞い | |
| | 　61.9. 結果を捨てる契機 (L165) | 0.9KB | 次のどれかで、判定中なら中止し、結果と点を捨てて判定していない状態へ戻す(「モデルを非表示」は戻さな… |
| | 　61.10. 他の機能との関係 (L176) | 0.6KB | 3D モデル(§13): 判定はモデルの記録も保存先も変えない。操作モード「干渉チェック」はロックを… |
| | 　61.11. 対応関係 (L183) | 1.9KB | 要件 | 機能設計 | |
| | 　61.12. 既知の制約 (L215) | 0.9KB | 簡易は箱の判定なので、モデルの形が箱を満たさない所の点も干渉として数える(§6.61)。高精度は表面… |
| [functional-design/model-physics.md](functional-design/model-physics.md) | (全体) | 52.5KB | 要件 §3.65(REQ-1024〜REQ-1032)を実現する。詳細設計は detailed-de… |
| | 65. 3D モデルの簡易物理 (L3) | 0.6KB |  |
| | 　65.1. 方式の選択 (L7) | 3.1KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　65.2. 構成 (L19) | 1.7KB | !簡易物理の構成要素と、3D モデル・クロップ・点群の読み出しとの関係 |
| | 　65.3. UI イメージ (L35) | 0.4KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　65.4. 区画の「簡易物理」の節 (L43) | 4.4KB | 「3D モデル」の区画の最下部(一覧・操作パネル・干渉チェックの枠の下)に「簡易物理」の節を置く。サ… |
| | 　65.5. 占有の索引 (L72) | 6.1KB | 索引の範囲は、クロップの箱(§9.4)の各面を外へ一定の幅(内部の値。クリアランスの上限 20 cm… |
| | 　65.6. 落として置く (L147) | 9.2KB | 簡易物理を入れて索引があるとき、次の場面でモデルの位置を落とした位置に決める。落とした位置はそのモデ… |
| | 　65.7. ドラッグで止まる・滑る (L223) | 12.1KB | 置こうとする位置・姿勢のモデルについて、次の 2 段で当たりを見る。 |
| | 　65.8. 表示 (L282) | 1.8KB | 3D モデルの層(§13.18)に、モデルの補助の表示として足す。拾う源と選択の対象には入れない(§… |
| | 　65.9. 設定と保存 (L297) | 4.4KB | 設定のファイル(§3.3)に次を足す。ボクセルの大きさ v と索引の方式は、クロップの箱(§9.7)… |
| | 　65.10. 失敗と中止 (L331) | 1.4KB | 理由 | 文言 | 振る舞い | |
| | 　65.11. 他の機能との関係 (L344) | 1.1KB | 3D モデル(§13): 落とした位置・止まった位置は未保存の変形になり、記録の形と保存先は変えない… |
| | 　65.12. 対応関係 (L353) | 1.0KB | 機能試験のケースは試験仕様のパーツ test-functional/model-physics.ym… |
| | 　65.13. 既知の制約と後の拡張 (L369) | 4.7KB | 飲み込み: 当たりは表面までの距離で見るので、モデルが点群の塊を内側に丸ごと飲み込んだ状態は当たりに… |
| [functional-design/model3d-2.md](functional-design/model3d-2.md) | (全体) | 31.5KB | 図は見え方を示すものであり、要素と条件の正は各節の本文と §13.27 の差分表とする。 |
| | 　13.8. UI イメージ (L3) | 2.2KB |  |
| | 　13.9. 右パネルのタブ (L33) | 1.2KB | 右パネルのタブは右ツールバー(§21)に置き換えた(2026-11-04)。 以下は置き換える前の記… |
| | 　13.10. 「3D モデル」のタブ (L45) | 5.3KB | 上から次を置く。見た目と細目は mmview2 の右パネル「3Dモデル」(model3d-cad 機… |
| | 　13.11. 3D 表示での操作 (L87) | 6.5KB | 3D 表示を右ボタンで押し、3 px 以内の動きで離すとメニューを開く(「原点を合わせて 3D モデ… |
| | 　13.12. 配置ダイアログ・属性編集・処理中の表示 (L137) | 4.6KB | モーダルのダイアログで、左に入力、右にプレビューを置く。項目と既定値は mmview2 の配置ダイア… |
| | 　13.13. 「ライブラリ」のタブ (L174) | 2.2KB | 上から次を置く。見た目と細目は mmview2 のライブラリのパネル(model3d-library… |
| | 　13.14. アイテムの追加・編集ダイアログとプレビュー (L194) | 2.6KB | アイテム追加はまず OS のファイルの選択を開き、受け付けるファイル(拡張子と大きさの判定は §13… |
| | 　13.15. 確認のダイアログ (L226) | 3.7KB | どれも §2.8 と同じ意匠のモーダルで、Escape と枠の外の押下でキャンセルする。 |
| | 　13.16. 設定と状態の持ち方 (L268) | 2.4KB | 設定のファイル(§3.3)に次を足す。3D モデルの設定は「3D モデル」のタブの道具の行の設定のボ… |
| [functional-design/model3d-3.md](functional-design/model3d-3.md) | (全体) | 35.2KB | 拡張子とバイト列を受けて three のオブジェクトを返す 1 つの入口を、プレビューと 3D 表示… |
| | 　13.17. 形式別のローダ (L3) | 3.9KB |  |
| | 　13.18. 3D 表示への重畳 (L30) | 5.0KB | 3D モデルの層は点群と同じシーンに 1 つのグループとして置く。モデル 1 つは、記録の位置・姿勢… |
| | 　13.19. 位置を指す・変形・再配置 (L68) | 6.6KB | 計測の拾う口(§12.6)に、3D モデルの源を足す。源は、カーソルの画素の中心の光線と、表示中のモ… |
| | 　13.20. 配置・複製・削除の処理と成立点 (L109) | 4.4KB | sequenceDiagram |
| | 　13.21. 保存・キャンセル・読み直し (L179) | 2.2KB | 一括保存は未保存の全件を、操作パネルの保存は選んでいる 1 件を、1 件ずつ保存する。保存中の状態は… |
| | 　13.22. ライブラリの処理 (L208) | 3.9KB | sequenceDiagram |
| | 　13.23. 変換結果の再利用 (L268) | 1.5KB | STEP・IGES・BREP を表示するとき、次の順に読む(REQ-119)。 |
| | 　13.24. エラー時の表示 (L282) | 2.1KB | 保存先の失敗の文言は §13.3.3 の種別ごとに持ち、文言にパスと保存先の原文を含めない。知らせは… |
| | 　13.25. 対応関係 (L306) | 2.4KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　13.26. 既知の制約 (L358) | 2.5KB | 強制で閉じるときの未保存: トークンの更新を拒否されて未ログインへ戻るときは確認を出せず、未保存の変… |
| [functional-design/model3d-4.md](functional-design/model3d-4.md) | (全体) | 19.1KB | REQ-880(2026-11-05 ユーザー指示「3D モデルの機能は mmview2 を忠実にク… |
| | 　13.27. mmview2 の見た目と振る舞いの写し (L3) | 18.7KB |  |
| [functional-design/model3d-draw.md](functional-design/model3d-draw.md) | (全体) | 13.6KB | 要件 §3.69(REQ-1060〜REQ-1069)を実現する。詳細設計は detailed-de… |
| | 69. 3D 表示で描く多角形・矩形の立体 (L3) | 0.4KB |  |
| | 　69.1. 構成 (L7) | 1.1KB | 描画の状態と入力: 3D 表示の持ち手(§13.11.3 の持ち手の列の先頭)の 1 つとして描画の… |
| | 　69.2. 入口 (L15) | 0.8KB | 3D 表示のメニュー(§13.11.1)に「多角形を追加」(多角形のアイコン)・「矩形を追加」(矩形… |
| | 　69.3. 描画の状態 (L21) | 1.0KB | stateDiagram-v2 |
| | 　69.4. 描く面 (L40) | 1.0KB | 向き | 面の原点 | 面の軸(u・v) | 高さの向き n | |
| | 　69.5. 入力の取り合い (L51) | 1.2KB | 描画のコントローラは持ち手の列の先頭(3D モデルのギズモより前)に置く。描画の間は 3D モデルの… |
| | 　69.6. 見た目 (L59) | 1.5KB | 色は bundle-editor のアプリ(手順 5 で消した)のボリュームの表から移した値を使う:… |
| | 　69.7. 操作パネル (L75) | 0.9KB | 3D 表示の左上(上部の帯の下)に重ねる浮いたパネルとし、描画の間だけ出す。 |
| | 　69.8. 保存の形 (L90) | 1.8KB | ファイル名は draw.svdraw(拡張子 svdraw)とする。中身は three.js の O… |
| | 　69.9. 保存と編集の流れ (L107) | 1.4KB | 新しい描画: 「保存」で形の値・位置・向きを作り、配置ダイアログを「描画モデル」の型で開く(題「描画… |
| | 　69.10. 3D モデルとしての扱いと除くもの (L114) | 1.4KB | 一覧・表示の切り替え・ロック・ギズモ(移動・回転・スケール)・数値の入力・再配置・干渉チェック・簡易… |
| | 　69.11. 対応関係 (L122) | 0.4KB | REQ | 機能設計 | 機能試験 | |
| [functional-design/model3d-floating.md](functional-design/model3d-floating.md) | (全体) | 7.0KB | 要件 §3.64(REQ-1020〜REQ-1023)を実現する。詳細設計は detailed-de… |
| | 64. 3D モデルの操作パネルの切り離し (L3) | 0.5KB |  |
| | 　64.1. 方式の選択 (L7) | 1.3KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　64.2. 状態 (L16) | 0.5KB | 姿は embed(既定)と float。窓の位置 x・y は中央パネルの左上からの px(既定 16… |
| | 　64.3. UI イメージ (L22) | 0.2KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　64.4. ボタン (L28) | 1.2KB | ボタン(テスト ID) | 置き場 | 名前(ja / en) | 押すと | |
| | 　64.5. 窓 (L41) | 2.0KB | デザインは mmview2 の 3D モデルの枠(floating-panel/floating-p… |
| | 　64.6. 他の機能との関係 (L51) | 0.4KB | 3D 表示の入力: 窓の上の押下・ホイールは 3D 表示へ渡さない。 |
| | 　64.7. 対応関係 (L57) | 0.2KB | 要件 | 機能設計 | |
| | 　64.8. 既知の制約 (L66) | 0.4KB | 窓の高さは覚えない(mmview2 と同じ)。 |
| [functional-design/model3d.md](functional-design/model3d.md) | (全体) | 35.7KB | サイトの点群に CAD ファイルの 3D モデルを重ねて置き、変形して保存し、よく使うモデルをライブ… |
| | 13. 3D モデルの配置とライブラリ (L3) | 0.6KB |  |
| | 　13.1. 方式の選択 (L7) | 2.9KB | 論点 | 採る方式 | 理由 | 採らない方式 | |
| | 　13.2. 構成要素 (L20) | 1.8KB | !3D モデルの構成要素と保存先の口 |
| | 　13.3. 保存先の口 (L40) | 14.0KB | 保存先の口はメインの中の契約で、保存先の実装はこれを満たす。レンダラは IPC(§13.7)を通して… |
| | 　13.4. 保存先の設定と切り替え (L162) | 1.4KB | 設定のファイル(§3.3)に保存先の項目を持つ。形は「種類」と「種類ごとの接続の情報(資格情報を除く… |
| | 　13.5. ローカルの保存先 (L171) | 6.0KB | userData の下に次の形で置く。placements/<鍵/ が mmview2 の S3 の… |
| | 　13.6. 将来の保存先の当てはめ (L246) | 4.8KB | !保存先の口と実装 |
| | 　13.7. IPC の口 (L300) | 3.7KB | §1.3 の受け口の検証(呼び出し元のウィンドウ・主フレーム・URL・引数の型)に加えて、次の検証を… |
| [functional-design/nvd.md](functional-design/nvd.md) | (全体) | 9.2KB | 要件 §3.81(REQ-1242〜REQ-1244)を実現する。詳細設計は detailed-de… |
| | 75. NVD を開く・編集する・書き出す (L3) | 0.9KB |  |
| | 　75.1. 構成 (L9) | 1.3KB | 読み取りプロセス(§72)          main                       … |
| | 　75.2. 画面 (L27) | 1.5KB | 入口の名前は「bundle を開く」のまま。ファイルを選ぶダイアログの絞り込みは 1 つ(「bund… |
| | 　75.3. 開く (L44) | 1.2KB | 開く道は bundle と同じ(serial の確かめ → 階と地図の読み → 作業フォルダ → 空… |
| | 　75.4. 編集 (L51) | 0.6KB | マスクの区画・2D のマスク・プレビュー・数え上げ(§73)は bundle と同じ作りのまま動く。… |
| | 　75.5. 書き出し (L56) | 1.5KB | 書き出しの道(保存のダイアログ → 出力先の確かめ → 上書きの確かめ → CLI の書き出し → … |
| | 　75.6. 守り (L65) | 0.6KB | IVION のサイトを開く動きは変えない。bundle を開く動きも、NVD の出し分け(開くダイア… |
| | 　75.7. 試験 (L72) | 1.3KB | 要件 | 本書 | 機能試験 | |
| [functional-design/overlap.md](functional-design/overlap.md) | (全体) | 9.7KB | 要件 §3.80(REQ-1236〜REQ-1241)を実現する。詳細設計は detailed-de… |
| | 74. 重なりの整理 (L3) | 0.6KB |  |
| | 　74.1. 構成 (L7) | 2.0KB | レンダラ                                  main        … |
| | 　74.2. 画面 (L29) | 1.2KB | 点群の表示の吹き出し(3D 表示の帯の「点群」の ▾。§47)の、ドールハウス表示の行の後・「エッジ… |
| | 　74.3. 入切と数える時機 (L36) | 0.8KB | 既定は入。設定はアプリ全体で 1 つ(settings.json の cloudOverlap。ペイ… |
| | 　74.4. 描き分けと拾い方 (L44) | 0.6KB | 勝ちの表は、数えている途中にも段の終わりと 30 秒か前回の 10 倍の時間ごとに決め直して届く(進… |
| | 　74.5. データセットを隠したとき (L50) | 0.3KB | 左パネルのデータセットの一覧で表示を切ったデータセットは、数え直さずに勝ちの候補から外して決め直す。… |
| | 　74.6. キャッシュ (L55) | 1.0KB | 数えた結果を bundle の隣の <bundle の名前.overlap.bin(bundle-e… |
| | 　74.7. 守り (L62) | 0.6KB | 書き出しに効かない(書き出しは CLI のまま)。マスクの区画・プレビュー・スペースクリアの動きは変… |
| | 　74.8. 試験 (L69) | 2.1KB | 要件 | 本書 | 機能試験 | |
| [functional-design/pano-adjust.md](functional-design/pano-adjust.md) | (全体) | 14.4KB | 要件 §3.20(REQ-1043〜REQ-1046)を実現する。詳細設計は detailed-de… |
| | 68. パノラマの画質調整と切り替えの設定の副ボタン (L3) | 0.5KB |  |
| | 　68.1. 構成 (L7) | 0.9KB | 値と操作: PanoAdjustService(renderer の状態)。モード・つまみの値(意図… |
| | 　68.2. 画面 (L14) | 7.2KB | 帯の切り替えの組は、「パノラマ」の主ボタン + パノラマの副ボタン(view-kind-pano-s… |
| | 　68.3. 補正の計算 (L33) | 1.8KB | 移植元と同じ(要件 REQ-1044): GLSL の補正(ノイズ除去・シャープネス・色かぶり・黒白… |
| | 　68.4. 値の持ち方 (L40) | 1.0KB | 設定(settings.json)の panoAdjust: { enabled, values, … |
| | 　68.5. 当て方 (L46) | 0.7KB | 写真の球へ渡す状態は { on, values } で、on はモードが入で値が無調整でないときだけ… |
| | 　68.6. 移植しないもの・移植元との差 (L52) | 1.4KB | kepco 限定のゲート(features/pano-adjust.gate.ts): SiteVa… |
| | 　68.7. 対応関係 (L63) | 0.4KB | 要件 | 機能設計 | 単体試験 | |
| [functional-design/pano-fast.md](functional-design/pano-fast.md) | (全体) | 12.4KB | 要件 §3.43(REQ-760〜REQ-766)・§4.43・§5.43(AC-1200〜AC-1… |
| | 43. パノラマの速い移動と、写真と地図のタイルのキャッシュ (L3) | 0.3KB |  |
| | 　43.1. 本物の IVION の取り方(2026-11-05 に kke で確かめた) (L7) | 1.3KB | IVION Web(12.1.6)でサイト RVCテスト２のパノラマを移ったときの通信(署名・トーク… |
| | 　43.2. 構成 (L18) | 1.2KB | main の ViewerService が、.nvr を「末尾の目次」と「段ごとの範囲」に分けて読… |
| | 　43.3. 段の読みとプログレッシブな表示 (L26) | 1.7KB | 段は 粗い(横 1,024 px 以上)・中くらい(横 2,048 px 以上)・細かい(横 4,0… |
| | 　43.4. 先読み (L35) | 0.9KB | 細かい段まで読み終わった(または読めなかった)ときに、今のパノラマから 30 m 以内の表示するパノ… |
| | 　43.5. 写真の段のキャッシュ (L42) | 1.8KB | 段の取り寄せの順を次の図に示す(作図ソース diagrams/pano-fast-lookup.dr… |
| | 　43.6. 2D フロアマップのタイルとグリッドマップのキャッシュ (L58) | 0.8KB | カラーの地図(§37.3)の目次(末尾)とタイルのエントリ、グリッドマップの画像と置き方(§20.5… |
| | 　43.7. 処理のシーケンス (L64) | 0.9KB | sequenceDiagram |
| | 　43.8. 計測 (L98) | 1.5KB | 計測は e2e/pano-fast.spec.ts(偽 IVION の地図棟の .nvr を kke… |
| | 　43.9. 試験の口 (L115) | 0.3KB | 口 V(panoView())の stage に medium を足し、先に読んだ絵の画像 ID の… |
| | 　43.10. 既知の制約 (L120) | 0.9KB | 押してから最も粗い段が届くまでの間(先に読んでいないとき)は、今までどおり前のパノラマを出したまま待… |
| [functional-design/pano-map.md](functional-design/pano-map.md) | (全体) | 80.3KB | 要件 §3.20(REQ-310〜REQ-323・REQ-560〜REQ-565)・§4.20・§5… |
| | 20. パノラマの表示と 2D フロアマップ (L3) | 0.4KB |  |
| | 　20.1. 構成 (L7) | 2.2KB | 側 | 部品 | 役割 | |
| | 　20.2. 画面 (L24) | 5.2KB | !パノラマの表示とフロアマップの UI イメージ |
| | 　20.3. パノラマの表示の処理方式 (L41) | 24.1KB | 1. 入れる条件(REQ-310): 表示するパノラマがあり、体積の計測・メッシュ化の面の選択の間で… |
| | 　20.4. 写真の取り寄せ(main) (L129) | 1.5KB | 一覧: 接続中は GET /api/site/{id}/images を AI のラベル付けの li… |
| | 　20.5. フロアマップの処理方式 (L137) | 41.6KB | 素材: 表示しているデータセットごとの gridmap_filename の画像と、同じ名前で拡張子… |
| | 　20.6. キャッシュ(PIN)へ足すもの (L297) | 1.2KB | PIN の取得で、サイトの images の本文を API の応答の記録として残し、サイトの控えに … |
| | 　20.7. プレートとの結合 (L304) | 0.5KB | プレートの一覧で記録を選び詳細が届いたとき(§16.11.4 の「飛ぶ」の時)、代表の読み(無ければ… |
| | 　20.8. IPC (L309) | 1.0KB | チャネル | 引数 | 値 | |
| | 　20.9. 処理のシーケンス (L321) | 0.6KB | sequenceDiagram |
| | 　20.10. i18n とテーマ (L345) | 0.5KB | 辞書の名前空間は panoView(切り替え・印・メニュー・左下の札・知らせ・理由)と floorM… |
| | 　20.11. 既知の制約 (L350) | 0.8KB | グリッドマップの置き方のファイルが IVION の同じ場所にあることは kke の実物で確かめた(2… |
| [functional-design/pano-wipe.md](functional-design/pano-wipe.md) | (全体) | 3.4KB | 要件 §3.31(REQ-520〜REQ-524)・§4.31・§5.31(AC-960〜AC-96… |
| | 31. パノラマの切り替わりの演出 (L3) | 0.2KB |  |
| | 　31.1. 構成 (L7) | 0.5KB | 演出は renderer の中だけで閉じる。main・IPC・PanoViewService(写真の… |
| | 　31.2. 演出 (L13) | 1.2KB | 始まり: PanoViewController.enter がパノラマの表示の間(今のパノラマがある… |
| | 　31.3. 途中の操作 (L23) | 1.0KB | stateDiagram-v2 |
| | 　31.4. 試験の口 (L40) | 0.2KB | 口 V(panoView())に、演出の割合 wipe(途中でなければ null)と所要 wipeM… |
| [functional-design/plate.md](functional-design/plate.md) | (全体) | 50.1KB | パノラマ写真からプレートを探し、最も細かい解像度から正面向きに切り出して Qwen3-VL と専用の… |
| | 15. パノラマのプレートの読み取りとデータベース化 (L3) | 0.7KB |  |
| | 　15.1. 構成と方式 (L7) | 3.3KB | !プレートの読み取りの構成 |
| | 　15.2. 処理の流れ (L31) | 2.5KB | !プレートの読み取りの処理の流れ |
| | 　15.3. グループ (L81) | 5.9KB | グループの定義はこの PC で共通とし、設定とは別のファイルに持つ(§15.14)。 |
| | 　15.4. 探す (L135) | 1.4KB | 面: §14.8 の正距円筒(4,096 × 2,048)と 6 面(視野 110°、1,008 p… |
| | 　15.5. 3D の位置・向き・切り出し (L144) | 2.9KB | 読む点: 写りの外接の角の範囲を 2° 広げた視線の円錐と、パノラマから距離 r(既定 8 m。§1… |
| | 　15.6. 読む (L168) | 6.6KB | 候補 | 日本語 | 縦書き | Windows で直接 | ライセンス | GPU と CPU |… |
| | 　15.7. まとめ (L223) | 2.9KB | worker が全部の写りについて、次を全部満たす対を結び、union-find でまとめる。 |
| | 　15.8. 保存 (L258) | 3.6KB | ファイル: userData の下の、インスタンスの ID ごとのフォルダに、サイト ID ごとの … |
| | 　15.9. 推論の口への要求の種類 (L288) | 2.1KB | 推論の口(§14.16)の要求の種類の列挙に、次の 2 つを足す(§14.16.6)。既存の種類の形… |
| | 　15.10. IPC の口 (L302) | 2.9KB | §1.3 の表に次を加える。対象は選択中のインスタンスと取り回し番号の開いているサイトで決め、ren… |
| | 　15.11. 画面 (L326) | 8.1KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　15.12. 進捗・取り消し・失敗 (L413) | 1.9KB | 段階の文言は §15.2 の段階ごとに出し、探すの中は §14.11 のパノラマごとの文言にそろえる… |
| | 　15.13. 時間の目安 (L431) | 1.0KB | 下限の PC(RTX 2060・段 2・Qwen3-VL-4B Q4_K_M)の Qwen3-VL … |
| | 　15.14. 保存の項目 (L443) | 0.5KB | §3.3 の表に次を加える。 |
| | 　15.15. 品質と性能の測り方 (L457) | 0.6KB | 固定の試験データ(要件 §4.15.7)の正解は、プレートごとの文字列・項目・中心(点群の上で人が選… |
| | 　15.16. 対応関係 (L462) | 1.2KB | 要件 (REQ) | 本書での実現方針 | 機能試験 | |
| | 　15.17. 既知の制約と未解決の事項 (L493) | 1.4KB | 読める大きさ: 見かけの画素 16 未満の写りは読まない。遠いプレートは近いパノラマが無ければ読めな… |
| [functional-design/poi-jump.md](functional-design/poi-jump.md) | (全体) | 6.5KB | POI をダブルクリックしたら、その POI が見える最も近いパノラマへ移り、視線を POI へ向け… |
| | 39. POI のダブルクリックで見えるパノラマへ移る (L3) | 0.5KB |  |
| | 　39.1. 構成 (L7) | 1.2KB | 部品 | 役割 | |
| | 　39.2. 処理の流れ (L18) | 0.8KB | !POI のダブルクリックで見えるパノラマへ移る流れ |
| | 　39.3. 見えるパノラマの選び方 (L27) | 1.5KB | 候補: 表示するパノラマ(§20.3 の一覧から非表示と表示していないデータセットのものを除いたもの… |
| | 　39.4. 移り方と向き (L39) | 0.7KB | パノラマの表示の「そこを向いて開く」(§20.3。プレートの一覧で記録を選んだときと同じ口)を、PO… |
| | 　39.5. 見つからないとき・知らせ (L45) | 0.8KB | 場合 | 動き | 知らせ(上端の帯) | |
| | 　39.6. 既知の制約 (L56) | 0.6KB | 遮りは今描いている点群の詳しさで判定するので、遠くの粗い段しか描いていない所では薄い壁を見落とすこと… |
| [functional-design/poi-tools.md](functional-design/poi-tools.md) | (全体) | 19.4KB | 右パネルの POI の区画を、mmview2 の POIツール(poi-tools 機能)に相当する… |
| | 26. 右パネルの POIツール (L3) | 0.4KB |  |
| | 　26.1. mmview2 から移すもの・省くもの (L7) | 3.5KB | mmview2 の区分・要件 | 扱い | SiteVantage での形 | |
| | 　26.2. 構成と方式 (L32) | 2.2KB | プロセス | POIツールについて持つもの | |
| | 　26.3. IPC の口と IVION の口 (L48) | 3.0KB | §1.3 の表に次を加える。受け口の検証は §1.3 に従い、取り回し番号は開いているサイトのものだ… |
| | 　26.4. 画面(POIツールの区画) (L76) | 2.9KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　26.5. エクスポートと POIリンク書出し (L120) | 1.7KB | 形式の小さなダイアログ(xlsx・CSV・キャンセル)の後、表を作り、poi-file:save で… |
| | 　26.6. 位置登録モード (L135) | 1.1KB | 切り替えを入れると、3D 表示の上で次の操作を受ける。 |
| | 　26.7. インポート (L146) | 1.1KB | ダイアログの項目は要件 REQ-409。カテゴリグループの選択肢は §8 の種別のグループ(言語は … |
| | 　26.8. 一括編集 (L153) | 0.9KB | 開くと pois:groups を読み、一覧に出ている POI を行にする。読めなければ権限の選択肢… |
| | 　26.9. 主要な処理のシーケンス (L161) | 0.5KB | sequenceDiagram |
| | 　26.10. 状態の持ち方 (L179) | 0.5KB | 状態 | 置き場所 | 永続化 | |
| | 　26.11. 対応関係 (L188) | 0.5KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　26.12. 既知の制約 (L204) | 0.5KB | 書き込みの口は本物の IVION で確かめていない(§26.3)。応答の形が違えば件数は null(… |
| [functional-design/poi-tree.md](functional-design/poi-tree.md) | (全体) | 11.7KB | 要件 §3.33(REQ-500〜REQ-508)を実現する。左パネルに節「POIタイプ」(2026… |
| | 33. POI の表示の木 (L3) | 0.5KB |  |
| | 　33.1. UI イメージ (L7) | 0.1KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　33.2. 手本と、IVION Web との違い (L13) | 1.1KB | 手本は IVION Web(kke、版 12.1.6)の左の縦のツールの「POIs」の画面である(2… |
| | 　33.3. 左ツールバーの節 (L28) | 0.4KB | §23.3 の表に 3 つ目の節を足す。 |
| | 　33.4. 木の作り (L39) | 2.7KB | データは §8 の POI の読み込み(pois・poi_types・poi_type_groups… |
| | 　33.5. 入切 (L53) | 1.7KB | 押したもの | 押す前 | 押した後 | |
| | 　33.6. 既定と記憶 (L69) | 1.6KB | 入切は「入っている種類の ID の列」と「種類なしを入れているか」の組で、インスタンスとサイトの組ご… |
| | 　33.7. 印の描き方(IVION Web と同じにする) (L78) | 2.7KB | 2026-11-05 のユーザー指示(「POIの描画のしかたもIVIONと同様にして。」)で、3D … |
| | 　33.8. 対応関係 (L98) | 0.4KB | 要件 | 機能設計 | 機能試験 | |
| [functional-design/poi.md](functional-design/poi.md) | (全体) | 15.9KB | 選んだサイトの POI を読み取り、点群の 3D 表示の中に印で出し、右パネルの詳細で扱う(要件 R… |
| | 8. POI の表示 (L3) | 0.4KB |  |
| | 　8.1. 構成と方式 (L7) | 2.3KB | プロセス | POI について持つもの | |
| | 　8.2. IPC の口 (L26) | 1.6KB | §1.3 の表に次の 2 つを加える。受け口の検証は §1.3 に従う。 |
| | 　8.3. IVION の口 (L47) | 1.6KB | §3.2 の表に次を加える。認証とトークンの更新は §3.4・§4.3 に従う。 |
| | 　8.4. 画面 (L64) | 6.8KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　8.5. 主要な処理のシーケンス (L155) | 1.5KB | sequenceDiagram |
| | 　8.6. 対応関係 (L190) | 0.4KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　8.7. 既知の制約 (L203) | 0.9KB | 隠れの指定: POI の visibility_check(IVION で遮られた POI を出さな… |
| [functional-design/project-explorer.md](functional-design/project-explorer.md) | (全体) | 44.2KB | 要件 §3.63(REQ-1000〜REQ-1013・REQ-1109・REQ-1110・REQ-1… |
| | 63. プロジェクトエクスプローラー (L3) | 0.7KB |  |
| | 　63.1. 構成 (L7) | 1.6KB | 要素 | 置き場 | 役割 | |
| | 　63.2. UI イメージ (L21) | 0.9KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　63.3. 区画「プロジェクト」 (L37) | 21.1KB | 左ツールバーの表(§23.3)の 4 番目に「プロジェクト」(ID project、絵柄はフォルダの… |
| | 　63.4. アイテムの種類と開く (L209) | 1.9KB | 種類(kind) | 指す先(ref) | 開く | 参照切れの判定 | |
| | 　63.5. 取り込み先と自動の取り込み (L222) | 1.6KB | プロジェクトの「⋮」とフォルダの「⋮」の「取り込み先にする」で、そのノードを取り込み先にする。サイト… |
| | 　63.6. アイテムを足すダイアログと画面から拾う (L239) | 3.2KB | ノードの「アイテムを足す」で、ダイアログ(モーダル)を開く。取り込み先の帯の「画面から拾う」はダイア… |
| | 　63.7. 関連プロジェクト (L265) | 1.0KB | アイテムを足すダイアログの関連プロジェクトのタブは、サイトの一覧(§2.4.3)から今のサイト以外を… |
| | 　63.8. 保存と口 (L271) | 1.5KB | ファイル: ユーザーデータの projects/<インスタンス ID/<サイト ID.json。中身… |
| | 　63.9. 文言 (L285) | 1.5KB | 辞書キー | ja | en | |
| | 　63.10. 移植元との対応 (L305) | 7.0KB | 移植元(mmview2) | SiteVantage | 理由 | |
| | 　63.11. 対応関係 (L339) | 0.6KB | 要件 | 機能設計 | |
| | 　63.12. 既知の制約 (L364) | 1.1KB | POI の自動の取り込みは一覧の差で見るので、取り込み先があるあいだに他の利用者が IVION で作… |
| [functional-design/projection.md](functional-design/projection.md) | (全体) | 16.5KB | 点群の表示の投影を、bundle-editor のアプリ(以下 BE。手順 5 で消した)の視点の欄… |
| | 53. 点群の表示の透視と平行投影の切り替え (L3) | 0.6KB |  |
| | 　53.1. BE との対応 (L7) | 4.0KB | BE のコード(cloud-camera.ts の CloudProjection・orthoHei… |
| | 　53.2. 切り替え (L28) | 6.3KB | 投影とカメラの種類は独立(2026-11-06 ユーザー指示。以前は平行投影の間はカメラの種類によら… |
| | 　53.3. 平行投影の間の表示と操作 (L43) | 2.7KB | カメラ: 視線の向きの平行投影で、画面の上をカメラの上の向きにする。カメラは注視点の 300 m 手… |
| | 　53.4. UI イメージ (L56) | 1.4KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。図は E2E の見本(packages… |
| | 　53.5. 保存 (L65) | 0.7KB | 置き場: 設定のファイル(§3.3)の利用者の表示の設定(点の色やエッジの強調と同じ階層)に、投影(… |
| | 　53.6. 対応関係 (L72) | 0.3KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| [functional-design/python-env.md](functional-design/python-env.md) | (全体) | 6.7KB | 要件 REQ-1034 を実現する。詳細設計は detailed-design.md §66。Pyt… |
| | 66. Python の環境(共通の作り方) (L3) | 0.4KB |  |
| | 　66.1. 方式 (L7) | 0.9KB | 環境は uv で作る(uv venv --python 3.12 で版の環境を作り、uv pip s… |
| | 　66.2. 同梱の uv (L13) | 0.8KB | 組み立て(Windows の exe の §1.5、Ubuntu の AppImage・.deb の… |
| | 　66.3. 環境の木の形と環境変数 (L19) | 1.5KB | 部品の導入先(<導入先)の中は次の形にする。版の環境の置き方と記録は部品ごとの節(推論の部品は §1… |
| | 　66.4. 使う側 (L41) | 0.5KB | 部品 | 使い方 | |
| | 　66.5. 点検 (L50) | 0.4KB | 導入の前の点検(推論の部品は §14.2.2)に「uv」の項目を足す。使う uv(§66.2)が在っ… |
| | 　66.6. アプリの外と WSL2 (L55) | 0.6KB | インストールスクリプト(install.ps1・install.sh。§14.2.8)はアプリの外で… |
| | 　66.7. 今までの導入との共存 (L60) | 0.4KB | 既に入っている版の環境(uv の既定の置き場の Python を参照するもの)はそのまま使い、作り直… |
| | 　66.8. 取り除き (L65) | 0.5KB | 取り除き(推論の部品は §14.2.5)は導入先の中の物を消すので、python/ と uv-cac… |
| | 　66.9. 対応関係 (L70) | 0.1KB | 機能試験のケースは FT-4710〜FT-4711(test-functional/python-e… |
| [functional-design/right-toolbar.md](functional-design/right-toolbar.md) | (全体) | 15.8KB | 要件 §3.21(REQ-330〜REQ-337)を実現する。写す元は mmview2 の右ツールバ… |
| | 21. 右パネルの右ツールバー (L3) | 0.4KB |  |
| | 　21.1. UI イメージ (L7) | 0.2KB | §21.2〜§21.8 の内容。区画を開いている状態・右パネルを閉じた状態・上段を「⋯」へ畳んだ状態… |
| | 　21.2. 画面の構成 (L13) | 0.9KB | 中央パネルの右に、右パネル(開いているときだけ)、その右に幅 40 px の右ツールバーを置く。右ツ… |
| | 　21.3. 区画とアイコン (L21) | 4.2KB | 上段は 4 つのまとまりをこの順に並べ(2026-11-07 に断面の区画を除いて 5 つから 4 … |
| | 　21.4. 押したときの振る舞い (L45) | 1.0KB | 右パネル | 押したアイコン | 結果 | |
| | 　21.5. トップバーの置き場 (L58) | 1.1KB | mmview2 にそろえるかを次のとおり決めた(推奨案)。 |
| | 　21.6. 記憶と既定 (L71) | 1.2KB | 設定の右パネルの項目に、最後に開いた区画 section を足す(§3.3)。開閉 open と幅 … |
| | 　21.7. 出さないアイコン (L78) | 0.6KB | プレートの読み取り・メッシュ化の区画は、その部品が何も描かない状態(それぞれの節の状態が hidde… |
| | 　21.8. 狭い画面での折りたたみ (L84) | 0.8KB | 右ツールバーの高さから下段の高さ(下段が空なら 0。あれば区切り 9 px とボタン 40 px ×… |
| | 　21.9. 中身の差し込み (L91) | 1.2KB | これまで「表示」のタブに並べていた区画(POI の詳細・表示・断面・計測・体積の計測・AI のラベル… |
| | 　21.10. 対応関係 (L97) | 0.4KB | 要件 | 機能設計 | 機能試験 | |
| | 　21.11. 機能ごとの区画への振り分け (L111) | 3.2KB | 2026-11-05 に、1 つの区画に複数の機能の操作が同居しないよう「表示の設定」の区画の中身を… |
| [functional-design/top-bar.md](functional-design/top-bar.md) | (全体) | 5.3KB | 要件 §3.59(REQ-960〜REQ-962)を実現する。トップバー(§2.3)の名前のボタンに… |
| | 59. トップバーの利用者名とユーザーメニュー (L3) | 0.4KB |  |
| | 　59.1. UI イメージ (L7) | 0.2KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　59.2. 利用者の情報 (L13) | 1.1KB | 項目 | 取り方 | |
| | 　59.3. 表示名 (L24) | 1.0KB | 名前のボタンとメニューの先頭には、次の順で最初に決まったものを出す。 |
| | 　59.4. ユーザーメニュー (L38) | 1.7KB | 名前のボタンを押すと、ボタンの直下に右寄せで開く。並びは mmview2 と同じで、mmview2 … |
| | 　59.5. ログインしていない間 (L55) | 0.4KB | 選んだインスタンスがログイン済みでない間(未選択・未ログイン・承認待ち・復元中を含む。名前のボタンが… |
| | 　59.6. 対応関係 (L59) | 0.1KB | 要件 | 本書 | 機能試験 | |
| [functional-design/top-view.md](functional-design/top-view.md) | (全体) | 8.8KB | 要件 §3.82(REQ-1245〜REQ-1247)を実現する。詳細設計は detailed-de… |
| | 76. 上面図 (L3) | 0.7KB |  |
| | 　76.1. 構成 (L7) | 1.4KB | 読み取りプロセス(§72)                           main      … |
| | 　76.2. 画面 (L26) | 1.3KB | 2D フロアマップの地図のペインに、占有地図と同じに描く(詳細設計 §21.4.6 の墨の式。点のあ… |
| | 　76.3. 作る条件 (L34) | 0.9KB | データセットごとに、読み取りプロセスが開くときに決め、要約(BundleSummaryDataset… |
| | 　76.4. 作る順 (L41) | 1.0KB | bundle を開いた(opened を送り、点群の解凍を始めた)後に、印のあるデータセットを位置の… |
| | 　76.5. 出し方 (L48) | 1.0KB | main は要約の topView を見て、そのデータセットの地図のパスを占有地図と同じにし(gri… |
| | 　76.6. 守り (L54) | 0.6KB | IVION のサイトを開く動きは変えない。占有地図のある bundle・NVD のデータセットの見え… |
| | 　76.7. 試験 (L61) | 1.7KB | 要件 | 本書 | 機能試験 | |
| [functional-design/view-lock.md](functional-design/view-lock.md) | (全体) | 17.4KB | 要件 §3.60(REQ-970〜REQ-974・REQ-1111)を実現する。詳細設計は deta… |
| | 60. ビューの固定(トップ・ボトム・サイド・バード) (L3) | 0.6KB |  |
| | 　60.1. 構成 (L7) | 1.5KB | 固定の種類は none・top・bottom・side・bird の 5 つで、3D 表示ごとのナビ… |
| | 　60.2. UI イメージ (L14) | 0.6KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。 |
| | 　60.3. ボタン (L22) | 2.8KB | 「視点の操作」のパネル(§58.15)の向きのボタン(§45.3)の右に、同じ向きの固定の鍵を継ぎ目… |
| | 　60.4. トップ・ボトムの固定 (L38) | 1.5KB | 視線: トップは仰角 −89.9°(真下を見る)、ボトムは +89.9°(真上を見る)。真下・真上ち… |
| | 　60.5. サイド・バードの固定 (L50) | 3.0KB | サイドは仰角 0°、バードは仰角 −45°(向きのボタンのバードと同じ。§45.3)で中心 C を見… |
| | 　60.6. 解く・替える (L74) | 1.1KB | 解く: 視点は動かさず、操作の種類を固定する前の規則へ戻す。オービットを選んでいてクロップ中ならクロ… |
| | 　60.7. 他の機能との関係 (L80) | 2.8KB | 向きのボタン・オービットの入切: 固定の間は押せない(§60.3)。カメラの種類の設定(§11.8)… |
| | 　60.8. 試験の口 (L97) | 0.4KB | dollhouse() の viewLock は none・top・bottom・side・bird… |
| | 　60.9. 対応関係 (L102) | 0.3KB | 要件 | 機能設計 | |
| | 　60.10. 既知の制約 (L114) | 0.7KB | プライマリの固定は保存しないので、アプリを開き直すとプライマリは固定していない状態で始まる(副ペイン… |
| | 　60.11. 視点を飛ばす操作の処理方式 (L121) | 1.6KB | 方式: 視点を飛ばす操作はどれも、ナビゲーションの共通の「行き先の視点へ動かす」入口を通し、固定ごと… |
| [functional-design/view-preset.md](functional-design/view-preset.md) | (全体) | 18.7KB | 要件 §3.70(REQ-1125〜REQ-1129)を実現する。詳細設計は detailed-de… |
| | 70. ビュープリセット (L3) | 0.4KB |  |
| | 　70.1. 構成 (L7) | 1.3KB | 要素 | 置き場 | 役割 | |
| | 　70.2. UI イメージ (L19) | 0.2KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　70.3. 区画「ビュープリセット」 (L25) | 3.8KB | 右ツールバーの上段の 3 つ目のまとまりの末尾(スペースクリアの直後)に「ビュープリセット」(ID … |
| | 　70.4. 入口 (L69) | 0.8KB | 入口 | 振る舞い | |
| | 　70.5. 保存パネルと編集パネル (L77) | 5.1KB | 題は「ビュープリセットを保存」「ビュープリセットを編集」。中身は 1 列に並べ、下端に[キャンセル]… |
| | 　70.6. 再現 (L122) | 2.0KB | sequenceDiagram |
| | 　70.7. 保存と口 (L152) | 1.2KB | ファイル: ユーザーデータの view-presets/<インスタンス ID/<サイト ID.jso… |
| | 　70.8. 文言 (L166) | 0.8KB | 辞書キー | ja | en | |
| | 　70.9. 移植元との対応 (L179) | 2.4KB | 移植元(mmview2) | SiteVantage | 理由 | |
| | 　70.10. 対応関係 (L197) | 0.2KB | 要件 | 機能設計 | |
| [functional-design/volume.md](functional-design/volume.md) | (全体) | 29.8KB | 平面図の上で指定したポリゴンの中に積んである物の体積を、点群の全解像度の点から求め、結果を数値と 3… |
| | 10. 体積の計測 (L3) | 0.5KB |  |
| | 　10.1. 構成と方式 (L7) | 3.7KB | プロセス | 体積の計測について持つもの | |
| | 　10.2. 計算の流れ (L30) | 0.8KB | !体積の計算の流れ |
| | 　10.3. IPC の口 (L41) | 1.0KB | §1.3 の表に次の 4 つを加える。受け口の検証は §1.3 に従う。記録の対象は選択中のインスタ… |
| | 　10.4. 画面 (L52) | 10.6KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　10.5. 頂点の高さと底面 (L171) | 2.0KB | 頂点の高さ: 頂点から水平の距離 0.3 m の円の中にある点の高さを集め、下位 10% の値(10… |
| | 　10.6. 全解像度の読み取り (L181) | 2.3KB | 柱: ポリゴンを水平に 0.3 m 広げた範囲を底とし、上下に限りの無い柱とする(広げた分は頂点の高… |
| | 　10.7. 計算 (L193) | 2.5KB | 体積の worker が行う。 |
| | 　10.8. 進捗と取り消し (L208) | 0.9KB | 進み具合: 階層の段階は読んだ塊の数 ÷ 読む塊の数、点の段階は渡した点の数 ÷ 見積もり、計算の段… |
| | 　10.9. 保存と一覧 (L215) | 1.9KB | 置き場: メインがユーザーデータの下の volumes/ に、インスタンスとサイトの組ごとに索引のフ… |
| | 　10.10. エラー (L224) | 1.6KB | 失敗は体積の計測の節に出し、上端の帯は使わない。文言にトークン・URL を含めない。 |
| | 　10.11. 対応関係 (L241) | 0.7KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 　10.12. 既知の制約 (L258) | 0.9KB | 上面の高さ: 上位 5% の値を使うので、格子の中で高さが変わる斜面と縁では高めに数える(要件 §4… |
| [functional-design.md](functional-design.md) | (全体) | 52.4KB | feature: site-vantage |
| | 1. アーキテクチャ設計 (L71) | 0.0KB |  |
| | 　1.1. プロセス構成と責務 (L73) | 1.3KB | SiteVantage はリポジトリ直下の packages/app/ に置く独立した Electr… |
| | 　1.2. 全体アーキとの関係 (L88) | 1.2KB | ng-apps のワークスペースにも bundle-editor のパッケージにも入れず、依存は p… |
| | 　1.3. IPC の口 (L95) | 4.1KB | レンダラから呼べる操作はこの表と §8.2 の表と計測の口(§12.10)と 3D モデルの口(§1… |
| | 　1.4. Electron の守り (L136) | 2.4KB | ウィンドウ: sandbox・contextIsolation を有効にし、nodeIntegrat… |
| | 　1.5. パッケージ (L147) | 0.9KB | Windows x64 向けに、bundle-editor のアプリ(手順 5 で消した)の pac… |
| | 2. フロントエンド・UI 機能設計 (L153) | 0.0KB |  |
| | 　2.1. UI イメージ (L155) | 1.1KB | 図は見え方を示すものであり、要素と条件の正は各節の本文とする。丸数字の説明は図内の凡例に置く。 |
| | 　2.2. 画面の構成 (L185) | 0.5KB | 画面は 1 つで、ルーターを使わない。上からトップバー、その下に左ツールバー(§23)・左パネル・中… |
| | 　2.3. トップバー (L191) | 1.4KB | 左から順に次を置く。意匠は §1.2 の値に従い、ボタンはアイコンのみで、名前をツールチップに出す。 |
| | 　2.4. 左パネル (L205) | 4.5KB | 節は左ツールバー(§23)で 1 つずつ切り替える。「接続先とサイト」の節に上からインスタンス、ログ… |
| | 　2.5. 中央パネル (L246) | 6.7KB | 中央パネルは上下・左右に分けたペインからなり(§58)、上の段の左のペイン(プライマリビュー)が 3… |
| | 　2.6. 右パネル (L281) | 3.0KB | 節の見出しと操作の部品は §1.2 の比較の対象に合わせる。右ツールバー(§21)のアイコンで区画を… |
| | 　2.7. パネルの開閉と幅 (L299) | 0.9KB | | 既定の幅 | 下限 | 上限 | |
| | 　2.8. ダイアログ (L312) | 0.6KB | インスタンスの追加: URL と表示名の入力欄、キャンセル、追加。追加の押下でメインが判定し、拒否の… |
| | 　2.9. 状態の持ち方 (L319) | 3.1KB | 状態 | 置き場所 | 永続化 | |
| | 　2.10. エラー時の表示 (L392) | 2.8KB | 通信の失敗はメインが次の種別に分けて返し、レンダラが文言へ引く。文言にトークン・URL を含めない。… |
| | 　2.11. i18n とテーマ (L425) | 0.8KB | 言語: Transloco で ja / en の辞書を持ち、画面の文言・知らせ・確認をすべて辞書か… |
| | 3. サーバサイド機能設計 (L432) | 0.0KB |  |
| | 　3.1. サーバの位置づけ (L434) | 0.3KB | 自前のサーバを持たない。外部のサーバは IVION インスタンスと、IVION が返す署名付き UR… |
| | 　3.2. 使う IVION の口 (L438) | 2.0KB | {instance} は §2.4.1 で正規化した URL とする。認証は X-Authoriza… |
| | 　3.3. 設定と保存の項目 (L464) | 2.2KB | 設定のファイルとトークンのファイルを Electron の userData の下に別々に持ち、どち… |
| | 　3.4. 認証・認可 (L492) | 0.2KB | アクセストークンはメインのメモリにだけ持つ。JWT の exp で期限を読む。 |
| | 5. 対応関係 (L497) | 2.2KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| | 6. 既知の制約 (L548) | 1.5KB | 拒否の見分け: 利用ガイドの確認の応答(authorized・exchanged・expired)に… |
| [model3d-porting.md](model3d-porting.md) | (全体) | 20.3KB | mmview2 の model3d-cad(3Dモデル配置)と model3d-library(3D… |
| | 1. 見方 (L5) | 0.9KB | 扱いは次の 3 つのどれか 1 つにする。 |
| | 2. 3Dモデル配置(model3d-cad) (L14) | 13.5KB | REQ | 題 | 扱い | SiteVantage での扱い | |
| | 3. 3Dモデルライブラリ(model3d-library) (L149) | 5.1KB | REQ | 題 | 扱い | SiteVantage での扱い | |
| | 4. 件数 (L206) | 0.2KB | 機能 | そのまま | 置き換え | 対象外 | 計 | |
| [requirements/ai-label.md](requirements/ai-label.md) | (全体) | 50.4KB | 利用者は、パノラマ写真に写る物を語か文で指示して切り出し、その物にあたる点群の点に名前(ラベル)を付… |
| | 　3.14. パノラマの物の切り出しと点群のラベル付け (L3) | 22.4KB |  |
| | 　4.14. AI のラベル付けの非機能要件 (L198) | 9.1KB | OS: Windows x64(アプリと同じ)。推論の部品は Windows で直接動かし、互換の表… |
| | 　5.14. AI のラベル付けの受入基準 (L273) | 13.5KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.14. AI のラベル付けの制約・前提 (L344) | 4.9KB | SAM 3.1(Meta、2026-03-27 公開。Hugging Face facebook/s… |
| [requirements/bim-residual.md](requirements/bim-residual.md) | (全体) | 28.1KB | 利用者は、部材の当てはめ(§3.17)をした範囲で、部材で説明できた点を除いた残りの点群を物ごとの塊… |
| | 　3.19. 部材の残りの点群のオブジェクト化 (L3) | 13.6KB |  |
| | 　4.19. オブジェクト化の非機能要件 (L146) | 3.1KB | 推論の部品の条件と互換の表は、部材の当てはめ(§4.17.1)に従う。GPU を要さない。 |
| | 　5.19. オブジェクト化の受入基準 (L194) | 7.1KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.19. オブジェクト化の制約・前提 (L239) | 3.8KB | 範囲・使う部材・記録・一覧・書き出しの枠は、部材の当てはめ(§3.17・§4.17・§6.17)に依… |
| [requirements/bim.md](requirements/bim.md) | (全体) | 35.6KB | 利用者は、指定した範囲の点群とパノラマから壁・床・天井・柱・配管・開口(ドア・窓)を見つけ、寸法を持… |
| | 　3.17. 部材の当てはめによるモデル化 (L3) | 17.8KB |  |
| | 　4.17. 部材の当てはめの非機能要件 (L212) | 3.3KB | 推論の部品の条件は、メッシュ化(§3.16)が定める CPU のみの形の条件に従う。GPU を要さな… |
| | 　5.17. 部材の当てはめの受入基準 (L257) | 9.6KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.17. 部材の当てはめの制約・前提 (L318) | 4.5KB | 推論の部品の導入・起動・通信の守りは AI のラベル付け(§3.14・§4.14・§6.14)に、C… |
| [requirements/bundle-source.md](requirements/bundle-source.md) | (全体) | 10.1KB | IVION のサーバのサイトに加えて、手元の bundle のファイル(NavVis の機器が書き出… |
| | 　3.78. 手元の bundle を開く (L3) | 6.1KB |  |
| | 　5.78. 手元の bundle を開くの受入基準 (L61) | 2.3KB | ID | 基準 | 対応する総合試験 | |
| | 　6.78. 手元の bundle を開くの制約・前提 (L76) | 1.3KB | NVD(1 データセット分の zip。.nvd)は §3.81 で開く(統合の手順 4 の段 4e。… |
| [requirements/cache-delete.md](requirements/cache-delete.md) | (全体) | 6.7KB | 利用者は、左パネルの「接続先とサイト」の節のインスタンスの行とサイトの行から、そのインスタンス全体(… |
| | 　3.35. キャッシュのインスタンス単位・サイト単位の削除 (L3) | 4.1KB |  |
| | 　4.35. キャッシュの削除の非機能要件 (L48) | 0.5KB | 消している間も画面は固まらない(ファイルの削除はメインのイベントループを止めずに 1 件ずつ行う)。 |
| | 　5.35. キャッシュの削除の受入基準 (L54) | 1.3KB | ID | 基準 | 対応する総合試験 | |
| | 　6.35. キャッシュの削除の制約・前提 (L65) | 0.4KB | 消すのはメインのキャッシュの置き場(<userData/cache)の記録で、レンダラが表示のために… |
| [requirements/cache-download.md](requirements/cache-download.md) | (全体) | 9.6KB | 利用者は、左パネルの「接続先とサイト」の節のサイトの行から、そのサイトの全部のデータをこの PC へ… |
| | 　3.49. サイトごとのダウンロード (L3) | 6.5KB |  |
| | 　4.49. ダウンロードの非機能要件 (L53) | 0.4KB | 取得は今の PIN と同じ順番の列で 1 件ずつ行い、表示の読み込みを先に通す(§4.7 と同じ)。… |
| | 　5.49. ダウンロードの受入基準 (L59) | 2.0KB | ID | 基準 | 対応する総合試験 | |
| | 　6.49. ダウンロードの制約・前提 (L72) | 0.3KB | ダウンロードは PIN そのもので、上限・容量の確認・差分の確認・オフラインで開けるかの判定(§3.… |
| [requirements/cad-convert.md](requirements/cad-convert.md) | (全体) | 9.9KB | 利用者は、STEP・IGES・BREP の 3D モデル(§7)の表示用のメッシュを、ブラウザの中の… |
| | 　3.67. CAD 変換の部品(STEP・IGES・BREP のネイティブ変換) (L3) | 4.7KB |  |
| | 　4.67. CAD 変換の部品の非機能要件 (L49) | 1.4KB | 導入で取得する量は 200 MB 前後、導入にかかる時間は通常のネットで数分以内とする。 |
| | 　5.67. CAD 変換の部品の受入基準 (L60) | 2.3KB | ID | 基準 | 対応する総合試験 | |
| | 　6.67. CAD 変換の部品の制約・前提 (L78) | 1.1KB | CAD 変換の部品の中身は、Python 3.12 と OpenCASCADE の Python バ… |
| [requirements/center-layout.md](requirements/center-layout.md) | (全体) | 15.7KB | 利用者は、中央パネルを上下に分け、上下それぞれを左右に分け、分けた区画(ペイン)ごとに何を表示するか… |
| | 　3.58. 中央パネルの分割レイアウトとペインの選択 (L3) | 11.0KB |  |
| | 　4.58. 中央パネルの分割レイアウトとペインの選択の非機能要件 (L86) | 0.5KB | 境目のドラッグとメニューの操作は、次の描画でペインの大きさと中身が替わること。 |
| | 　5.58. 中央パネルの分割レイアウトとペインの選択の受入基準 (L92) | 3.1KB | ID | 基準 | 対応する総合試験 | |
| | 　6.58. 中央パネルの分割レイアウトとペインの選択の制約・前提 (L108) | 0.5KB | 本書の範囲は段階 ① と ②(分割・保存・2D マップと立面のペイン・視点の印と連動)。点群の平面の… |
| [requirements/cloud-settings.md](requirements/cloud-settings.md) | (全体) | 5.3KB | 利用者は、中央パネルの各ペインの上部の帯の点群の切り替えの右隣の副ボタン(▾。2026-11-07 … |
| | 　3.47. 点群の表示の設定 (L3) | 2.5KB |  |
| | 　4.47. 点群の表示の設定の非機能要件 (L17) | 0.4KB | 描画: 点の色・点の透明度・エッジの強調の切り替えは点の配列を作り直さず、次の描画で効く。表示クオリ… |
| | 　5.47. 点群の表示の設定の受入基準 (L23) | 1.0KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.47. 点群の表示の設定の制約・前提 (L33) | 0.9KB | bundle-editor の項目のうち「重なりの整理」は、手元の bundle を開いているときだ… |
| [requirements/crop-view.md](requirements/crop-view.md) | (全体) | 8.6KB | 利用者は、クロップ表示(§3.9)の間、bundle-editor の点群のクロップと同じく箱の周り… |
| | 　3.45. クロップ中の視点と向きのボタン (L3) | 5.7KB |  |
| | 　4.45. クロップ中の視点と向きのボタンの非機能要件 (L43) | 0.3KB | 向きのボタンは押した次の描画で視点が替わること(1 フレーム以内)。 |
| | 　5.45. クロップ中の視点と向きのボタンの受入基準 (L48) | 1.5KB | ID | 基準 | 対応する総合試験 | |
| | 　6.45. クロップ中の視点と向きのボタンの制約・前提 (L59) | 0.5KB | bundle-editor の視点の欄のうち、サイド・バードの後に出す回り込みの行は持たない(回り込… |
| [requirements/hide-volume.md](requirements/hide-volume.md) | (全体) | 47.6KB | 利用者は、3D 表示の中で点群を押した点に矩形の立体(スペースクリア)を置き、操作パネルのモードで形… |
| | 　3.62. スペースクリア(立体の中の点群を描かない) (L3) | 29.9KB |  |
| | 　4.62. スペースクリアの非機能要件 (L216) | 1.0KB | 入っている立体が 64 個(各 64 頂点)あっても、3D 表示の視点の操作が目に見えて重くならない… |
| | 　5.62. スペースクリアの受入基準 (L223) | 14.5KB | ID | 基準 | 対応する総合試験 | |
| | 　6.62. スペースクリアの制約・前提 (L290) | 1.8KB | 描かないのは見た目とピックだけで、点群のデータは変えない。LOD の点の上限には描かない点も数える(… |
| [requirements/left-select.md](requirements/left-select.md) | (全体) | 9.4KB | 利用者は、左パネルのインスタンスとサイトの一覧で、行を押して「選ぶ」ことと、接続する・開くことを分け… |
| | 　3.57. 左パネルの選択と開く・情報のサブパネル (L3) | 6.0KB |  |
| | 　4.57. 左パネルの選択と開く・情報のサブパネルの非機能要件 (L60) | 0.3KB | 開いている行の文字と地のコントラスト比は、ライト・ダークの両テーマで 4.5 以上とする。 |
| | 　5.57. 左パネルの選択と開く・情報のサブパネルの受入基準 (L66) | 1.8KB | ID | 基準 | 対応する総合試験 | |
| | 　6.57. 左パネルの選択と開く・情報のサブパネルの制約・前提 (L78) | 0.7KB | 起動時はメインが覚えているインスタンス(これまでどおり)を接続しているインスタンスとし、選んだインス… |
| [requirements/left-toolbar.md](requirements/left-toolbar.md) | (全体) | 6.4KB | 利用者は、画面の左端の縦のツールバー(以下、左ツールバー)のアイコンで、左パネルに出す節を切り替えら… |
| | 　3.23. 左パネルの左ツールバー (L3) | 3.6KB |  |
| | 　4.23. 左パネルの左ツールバーの非機能要件 (L49) | 0.2KB | 言語(ja / en)とテーマ(ライト / ダーク)の切り替えにそのまま追従する。 |
| | 　5.23. 左パネルの左ツールバーの受入基準 (L54) | 1.3KB | ID | 基準 | 対応する総合試験 | |
| | 　6.23. 左パネルの左ツールバーの制約・前提 (L65) | 0.8KB | 節の中身(インスタンス・ログイン・サイト・データセットの各部品)は変えない。並べ方と切り替えの枠だけ… |
| [requirements/linux-package.md](requirements/linux-package.md) | (全体) | 8.2KB | 開発者は、Windows の exe(§4.3)に加えて、Ubuntu(x64)の PC で動く実行… |
| | 　3.28. Ubuntu 向けの実行形式 (L3) | 4.4KB |  |
| | 　4.28. Ubuntu 向けの実行形式の非機能要件 (L56) | 0.9KB | 大きさ: AppImage と .deb は、それぞれ Windows の exe と同じ上限(既定… |
| | 　5.28. Ubuntu 向けの実行形式の受入基準 (L64) | 1.3KB | ID | 基準 | 対応する総合試験 | |
| | 　6.28. Ubuntu 向けの実行形式の制約・前提 (L77) | 1.2KB | 対象は Ubuntu 22.04 / 24.04 の x64 とする。他の配布(Debian・Fed… |
| [requirements/map-fast.md](requirements/map-fast.md) | (全体) | 4.2KB | 利用者は、サイトを開いてから待たずに 2D フロアマップ(§3.20 のフロアマップ。以下、地図)の… |
| | 　3.37. 2D フロアマップの速い表示 (L3) | 1.7KB |  |
| | 　4.37. 2D フロアマップの速い表示の非機能要件 (L15) | 0.7KB | 時間: kke のサイト「RVCテスト２」で、サイトの行を押してから地図に最初のタイルが描かれるまで… |
| | 　5.37. 2D フロアマップの速い表示の受入基準 (L22) | 0.8KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.37. 2D フロアマップの速い表示の制約・前提 (L31) | 0.5KB | IVION の取り方は kke の実物(IVION 12.1.6 の Web のビューワ、2026-… |
| [requirements/map-gizmo.md](requirements/map-gizmo.md) | (全体) | 5.6KB | 3D モデル(§7)とスペースクリア(§3.62)を、3D 表示と同じく 2D フロアマップ(§3.… |
| | 　3.75. 2D フロアマップのギズモ (L3) | 3.3KB |  |
| | 　5.75. 2D フロアマップのギズモの受入基準 (L29) | 1.1KB | ID | 基準 | 対応する総合試験 | |
| | 　6.75. 2D フロアマップのギズモの制約・前提 (L38) | 0.8KB | mmview2 の 2D マップのギズモは 3D のギズモを真上から見たもので、Z の矢印・XY の… |
| [requirements/map-poi.md](requirements/map-poi.md) | (全体) | 4.2KB | 利用者は、左パネルの節「POI」の表示の木(§3.33)で表示を入れた POI を、3D 表示に加え… |
| | 　3.41. 2D フロアマップの POI (L3) | 2.0KB |  |
| | 　4.41. 2D フロアマップの POI の非機能要件 (L16) | 0.5KB | 描画: 1 つの階に POI が数千件あっても、地図のドラッグ・ホイールが引っかからないこと(画面の… |
| | 　5.41. 2D フロアマップの POI の受入基準 (L22) | 0.8KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.41. 2D フロアマップの POI の制約・前提 (L32) | 0.5KB | 3D 表示で POI の印を隠すクロップの箱の外・天井より上の条件は、地図には当てない(地図は階で絞… |
| [requirements/mask.md](requirements/mask.md) | (全体) | 18.2KB | 手元の bundle(§3.78)を開いた画面で、隠したい所に区画(マスク)を置き、マスクを当てた … |
| | 　3.79. マスク(手元の bundle の区画の編集と書き出し) (L3) | 12.0KB |  |
| | 　5.79. マスクの受入基準 (L115) | 4.5KB | ID | 基準 | 対応する総合試験 | |
| | 　6.79. マスクの制約・前提 (L141) | 1.3KB | 取り消し・やり直し・数値の欄・「別名で保存」、押してドラッグで矩形を描く・選ぶ道具・写真の上のクリッ… |
| [requirements/measure-coords.md](requirements/measure-coords.md) | (全体) | 4.2KB | 計測(§3.12・§3.71〜§3.74)の座標を、サイト座標と地理座標(WGS 84 の経度・緯度… |
| | 　3.77. 計測の座標系 (L3) | 2.5KB |  |
| | 　5.77. 計測の座標系の受入基準 (L26) | 0.9KB | ID | 基準 | 対応する総合試験 | |
| | 　6.77. 計測の座標系の制約・前提 (L36) | 0.5KB | 地理座標は WGS 84(EPSG:4326)の経度・緯度だけとし、IVION のように任意の投影の… |
| [requirements/measure-edit.md](requirements/measure-edit.md) | (全体) | 5.9KB | 計測(§3.12・§3.71)の編集と表示の操作を IVION の計測にそろえる。置いた計測を全体の… |
| | 　3.73. 計測の編集と表示の操作を IVION にそろえる (L3) | 1.7KB |  |
| | 　5.73. 計測の編集と表示の操作の受入基準 (L16) | 2.8KB | ID | 基準 | 対応する総合試験 | |
| | 　6.73. 計測の編集と表示の操作の制約・前提 (L34) | 0.9KB | IVION の実物の計測とは突き合わせていない。ギズモの形(傾ける回転を出さない)、貼る位置、色の候… |
| [requirements/measure-ivion.md](requirements/measure-ivion.md) | (全体) | 5.0KB | 計測(§3.12)の種類と操作を IVION の計測ツールにそろえる。IVION がサポートする種類… |
| | 　3.71. 計測の種類とキー操作を IVION にそろえる (L3) | 2.4KB |  |
| | 　5.71. 計測の種類とキー操作の受入基準 (L28) | 1.5KB | ID | 基準 | 対応する総合試験 | |
| | 　6.71. 計測の種類とキー操作の制約・前提 (L40) | 0.7KB | IVION の実物の計測ツールとは突き合わせていない。横・縦の寄せ方、円形を中心と円周の 1 点で決… |
| [requirements/measure-map-edit.md](requirements/measure-map-edit.md) | (全体) | 3.3KB | 2D フロアマップでの計測(§3.72)を、描くこと・点を置くことに加えて、3D の表示と同じ編集の… |
| | 　3.76. 2D フロアマップでの計測の編集 (L3) | 1.3KB |  |
| | 　5.76. 2D フロアマップでの計測の編集の受入基準 (L13) | 1.2KB | ID | 基準 | 対応する総合試験 | |
| | 　6.76. 2D フロアマップでの計測の編集の制約・前提 (L23) | 0.5KB | IVION の実物の地図での計測の編集とは突き合わせていない。地図のギズモの形と大きさ、点のドラッグ… |
| [requirements/measure-map.md](requirements/measure-map.md) | (全体) | 4.1KB | 計測(§3.12・§3.71)を 2D フロアマップ(§3.20)でも見られ・置けるようにする。IV… |
| | 　3.72. 2D フロアマップでの計測 (L3) | 1.9KB |  |
| | 　5.72. 2D フロアマップでの計測の受入基準 (L22) | 1.1KB | ID | 基準 | 対応する総合試験 | |
| | 　6.72. 2D フロアマップでの計測の制約・前提 (L32) | 0.7KB | IVION の実物の地図の計測とは突き合わせていない。mmview2 の高さ別表示の試験(heigh… |
| [requirements/measure-units.md](requirements/measure-units.md) | (全体) | 3.5KB | 計測(§3.12・§3.71・§3.72)の値を、メートル法とヤード・ポンド法のどちらで出すかを選べ… |
| | 　3.74. 計測の単位系 (L3) | 1.9KB |  |
| | 　5.74. 計測の単位系の受入基準 (L21) | 0.9KB | ID | 基準 | 対応する総合試験 | |
| | 　6.74. 計測の単位系の制約・前提 (L30) | 0.4KB | ヤード・ポンド法の表記は 10 進の ft(1 ft = 0.3048 m)と ft² とし、フィー… |
| [requirements/mesh-tiled.md](requirements/mesh-tiled.md) | (全体) | 31.4KB | 利用者は、工場の 1 フロアのような広い範囲を、重なりを持つタイルに分けてメッシュ化し、1 つのタイ… |
| | 　3.18. 広い範囲のタイル化メッシュ (L3) | 16.0KB |  |
| | 　4.18. タイル化メッシュの非機能要件 (L165) | 3.3KB | §4.16.1 に従う。 |
| | 　5.18. タイル化メッシュの受入基準 (L215) | 7.2KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.18. タイル化メッシュの制約・前提 (L257) | 4.4KB | タイルごとの処理・推論の部品・使うパノラマ・保存先の口は、メッシュ化(§3.16・§4.16・§6.… |
| [requirements/mesh.md](requirements/mesh.md) | (全体) | 34.4KB | 利用者は、クロップ表示の箱の中の点群から面(メッシュ)を張り、同じ座標系にあるパノラマ写真と突き合わ… |
| | 　3.16. 箱の中の点群のメッシュ化とパノラマによる修正 (L3) | 16.8KB |  |
| | 　4.16. メッシュ化の非機能要件 (L201) | 3.9KB | OS: Windows x64(アプリと同じ)。推論の部品の形(Windows で直接・WSL2)は… |
| | 　5.16. メッシュ化の受入基準 (L260) | 8.9KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.16. メッシュ化の制約・前提 (L315) | 4.3KB | IVION のパノラマと点群は同じ座標系にあり、撮影位置と向きが分かる。膜の判定・穴の判定・見比べの… |
| [requirements/model-collision.md](requirements/model-collision.md) | (全体) | 15.8KB | 利用者は、配置した 3D モデル(§7)が現場の点群と干渉しているかを、モデルのバウンディングボック… |
| | 　3.61. 3D モデルと点群の干渉チェック (L3) | 11.2KB |  |
| | 　4.61. 3D モデルと点群の干渉チェックの非機能要件 (L90) | 0.5KB | 判定の読み込みは、表示の読み込みと同じ口と予算の規則(§4)に従い、判定の間も 3D 表示の操作を止… |
| | 　5.61. 3D モデルと点群の干渉チェックの受入基準 (L97) | 2.0KB | ID | 基準 | 対応する総合試験 | |
| | 　6.61. 3D モデルと点群の干渉チェックの制約・前提 (L111) | 1.5KB | 「簡易モード」は箱で判定するので、モデルの形が箱を満たさない所(L 字の内側・斜めの面の外など)にあ… |
| [requirements/model-physics.md](requirements/model-physics.md) | (全体) | 18.3KB | 利用者は、配置した 3D モデル(§7)を、クロップの箱(§3.9)の中で現場の点群と他の配置済みモ… |
| | 　3.65. 3D モデルの簡易物理 (L3) | 11.6KB |  |
| | 　4.65. 3D モデルの簡易物理の非機能要件 (L84) | 1.2KB | 索引の構築は表示とは別のスレッド(worker)で行い、構築の間も 3D 表示の操作を止めない。 |
| | 　5.65. 3D モデルの簡易物理の受入基準 (L93) | 3.4KB | ID | 基準 | 対応する総合試験 | |
| | 　6.65. 3D モデルの簡易物理の制約・前提 (L115) | 1.7KB | 方式は物理エンジンを使わない静的な当たり判定だけとする。点群は箱の中の代表点かボクセルの占有のビット… |
| [requirements/model3d-2.md](requirements/model3d-2.md) | (全体) | 31.8KB | REQ-120 ライブラリの置き場 |
| | 　7.10. ライブラリ (L3) | 9.4KB |  |
| | 　7.11. 非機能要件 (L111) | 2.6KB | ファイルの大きさ: 配置と登録で受け付ける CAD ファイルは 1 つ 1 GB までとし、超えるフ… |
| | 　7.12. 受入基準 (L139) | 16.9KB | ID | 受入基準 | 対応する総合試験(test-system.yml のケースID) | |
| | 　7.13. 制約・前提 (L213) | 2.5KB | 形式別の読み込みは mmview2 と同じライブラリ(three.js のローダ、web-ifc、o… |
| [requirements/model3d-draw.md](requirements/model3d-draw.md) | (全体) | 12.8KB | 利用者は、3D 表示の右クリックのメニューから多角形か矩形を描き、高さを付けた立体(押し出しの形)を… |
| | 　3.69. 3D 表示で描く多角形・矩形の立体 (L3) | 9.5KB |  |
| | 　4.69. 3D 表示で描く多角形・矩形の立体の非機能要件 (L73) | 0.4KB | 操作の応答: 頂点の追加・取っ手のドラッグ・高さの変更は、次の描画のフレームで 3D 表示と操作パネ… |
| | 　5.69. 3D 表示で描く多角形・矩形の立体の受入基準 (L79) | 1.6KB | ID | 基準 | 対応する総合試験 | |
| | 　6.69. 3D 表示で描く多角形・矩形の立体の制約・前提 (L92) | 0.8KB | 描くのは点群の表示だけとする。パノラマの表示・平面図・副ペインでは描かない。 |
| [requirements/model3d-floating.md](requirements/model3d-floating.md) | (全体) | 5.2KB | 利用者は、右パネルの「3D モデル」の区画の下に出している操作パネル(§7。§3.61 の干渉チェッ… |
| | 　3.64. 3D モデルの操作パネルの切り離し (L3) | 3.1KB |  |
| | 　4.64. 3D モデルの操作パネルの切り離しの非機能要件 (L32) | 0.3KB | 切り離す・戻すは次の描画で姿が替わること。ドラッグは押している間ずっと窓が追い、位置の保存は離したと… |
| | 　5.64. 3D モデルの操作パネルの切り離しの受入基準 (L37) | 0.8KB | ID | 基準 | 対応する総合試験 | |
| | 　6.64. 3D モデルの操作パネルの切り離しの制約・前提 (L46) | 0.5KB | mmview2 の埋め込み側の高さの分割ハンドル(一覧と埋め込みの境のドラッグ)は写さない。Site… |
| [requirements/model3d.md](requirements/model3d.md) | (全体) | 27.3KB | 利用者は、サイトの点群に搬入予定の機器などの 3D モデル(CAD ファイル)を重ねて置き、位置・向… |
| | 7. 3D モデルの配置とライブラリ (L3) | 0.0KB |  |
| | 　7.1. 目的とスコープ (L5) | 1.5KB |  |
| | 　7.2. 保存先 (L12) | 6.2KB | REQ-90 保存先の口を通して読み書きする |
| | 　7.3. 一覧と選択 (L65) | 1.8KB | REQ-96 3D モデルの一覧 |
| | 　7.4. 配置 (L90) | 5.2KB | REQ-99 ローカルのファイルから置く |
| | 　7.5. 表示 (L142) | 1.2KB | REQ-105 表示と見た目の切り替え |
| | 　7.6. 変形 (L159) | 4.9KB | REQ-107 移動・回転・スケール |
| | 　7.7. 可動モデル (L200) | 0.4KB | REQ-111 可動モデル(URDF) |
| | 　7.8. 保存・複製・削除・属性 (L208) | 3.3KB | REQ-112 保存と未保存 |
| | 　7.9. 3D 表示との連携 (L242) | 2.2KB | REQ-116 サイトとインスタンスの切り替え |
| [requirements/nvd.md](requirements/nvd.md) | (全体) | 6.6KB | NVD(.nvd。IVION Processing が出す、データセット 1 つ分の zip)を、手… |
| | 　3.81. NVD を開く・編集する・書き出す (L3) | 3.5KB |  |
| | 　5.81. NVD を開く・編集する・書き出すの受入基準 (L28) | 1.3KB | ID | 基準 | 対応する総合試験 | |
| | 　6.81. NVD を開く・編集する・書き出すの制約・前提 (L38) | 1.4KB | bundle と NVD の行き来(変換)、複数の NVD をまとめて 1 つのサイトとして開くこと… |
| [requirements/overlap.md](requirements/overlap.md) | (全体) | 7.3KB | 手元の bundle(§3.78)を開いた画面で、複数のデータセットの点群が重なる所を、1 つのデー… |
| | 　3.80. 重なりの整理(手元の bundle の点群の重なり) (L3) | 3.9KB |  |
| | 　5.80. 重なりの整理の受入基準 (L41) | 1.7KB | ID | 基準 | 対応する総合試験 | |
| | 　6.80. 重なりの整理の制約・前提 (L54) | 1.4KB | 決まりと値(升の大きさ・勝ちの決め方・高さの幅・倍率・送る間隔)は bundle-editor のま… |
| [requirements/pano-fast.md](requirements/pano-fast.md) | (全体) | 5.4KB | 利用者は、パノラマの表示で隣のパノラマの印を押すと、待たずに次のパノラマへ移り始め、写真は粗い絵から… |
| | 　3.43. パノラマの速い移動と、写真と地図のタイルのキャッシュ (L3) | 2.1KB |  |
| | 　4.43. パノラマの速い移動の非機能要件 (L17) | 0.6KB | 本物の kke で、先に読んでいない隣のパノラマの印を押してから演出が始まるまでを、今の作り(202… |
| | 　5.43. パノラマの速い移動の受入基準 (L23) | 0.9KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.43. パノラマの速い移動の制約・前提 (L32) | 1.3KB | 本物の kke の .nvr(2026-11-05 に確かめた)は正距円筒の型(160 エントリ)で… |
| [requirements/pano-map.md](requirements/pano-map.md) | (全体) | 45.3KB | 利用者は、3D 表示を点群の表示とパノラマの表示で切り替えて、IVION のパノラマ写真をその撮影位… |
| | 　3.20. パノラマの表示と 2D フロアマップ (L3) | 29.5KB |  |
| | 　4.20. パノラマの表示と 2D フロアマップの非機能要件 (L227) | 1.5KB | パノラマを開く操作から粗い写真が出るまで: PIN したサイトで 1 秒以内、接続中のサイトで写真の… |
| | 　5.20. パノラマの表示と 2D フロアマップの受入基準 (L249) | 10.9KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.20. パノラマの表示と 2D フロアマップの制約・前提 (L296) | 2.9KB | パノラマの一覧・撮影位置と向き・.nvr の取り寄せと復号は、AI のラベル付け(§3.14)の部品… |
| [requirements/pano-wipe.md](requirements/pano-wipe.md) | (全体) | 3.3KB | 利用者は、パノラマの表示で別のパノラマへ移るとき、画面の中央から円が広がって次のパノラマが現れる演出… |
| | 　3.31. パノラマの切り替わりの演出 (L3) | 1.6KB |  |
| | 　4.31. パノラマの切り替わりの演出の非機能要件 (L15) | 0.3KB | 演出の間も、描く速さが演出の無いパノラマの表示と大きく変わらないこと(前後の 2 枚の写真を 1 回… |
| | 　5.31. パノラマの切り替わりの演出の受入基準 (L20) | 0.7KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.31. パノラマの切り替わりの演出の制約・前提 (L29) | 0.3KB | 演出は写真の見え方だけで、隣の印・ラベルなどの表示は移った時点で次のパノラマのものに替わる。 |
| [requirements/plate.md](requirements/plate.md) | (全体) | 31.4KB | 利用者は、サイトのパノラマ写真から型番・製品名・部屋名・案内・配管の記号などのプレートを探して文字を… |
| | 　3.15. パノラマのプレートの読み取りとデータベース化 (L3) | 14.6KB |  |
| | 　4.15. プレートの読み取りの非機能要件 (L183) | 3.7KB | 推論の部品の条件は AI のラベル付け(§4.14.1)に従う。プレートの読み取りには文の指示を使え… |
| | 　5.15. プレートの読み取りの受入基準 (L242) | 9.4KB | ID | 受入基準 | 対応する総合試験 | |
| | 　6.15. プレートの読み取りの制約・前提 (L303) | 3.2KB | 推論の部品・段・導入・通信の守り・パノラマの切り出し・点群の読み込みは、AI のラベル付け(§3.1… |
| [requirements/poi-jump.md](requirements/poi-jump.md) | (全体) | 5.5KB | 利用者は、POI をダブルクリックして、その POI が写っている最も近いパノラマへ移り、視線を P… |
| | 　3.39. POI のダブルクリックで見えるパノラマへ移る (L3) | 3.0KB |  |
| | 　4.39. POI のダブルクリックで見えるパノラマへ移るの非機能要件 (L38) | 0.3KB | 選ぶ処理は手元の点群だけを使い、IVION へ問い合わせない。ダブルクリックから選び終えるまでを、点… |
| | 　5.39. POI のダブルクリックで見えるパノラマへ移るの受入基準 (L43) | 0.9KB | ID | 基準 | 対応する総合試験 | |
| | 　6.39. POI のダブルクリックで見えるパノラマへ移るの制約・前提 (L53) | 0.7KB | 遮りの判定は読み込んでいる点群の詳しさに左右される。遠くの粗い段しか読み込んでいない所では、薄い壁を… |
| [requirements/poi-tools.md](requirements/poi-tools.md) | (全体) | 15.4KB | 利用者は、右パネルの POI の区画(以下、POIツール)で、開いているサイトの POI を一覧して… |
| | 　3.26. 右パネルの POIツール (L3) | 10.5KB |  |
| | 　4.26. 右パネルの POIツールの非機能要件 (L98) | 0.7KB | 言語(ja / en)とテーマ(ライト / ダーク)の切り替えにそのまま追従する。 |
| | 　5.26. 右パネルの POIツールの受入基準 (L105) | 2.1KB | ID | 基準 | 対応する総合試験 | |
| | 　6.26. 右パネルの POIツールの制約・前提 (L122) | 1.6KB | POI の作成・更新・削除の IVION の口(POST・PUT の /api/site/{id}/… |
| [requirements/poi-tree.md](requirements/poi-tree.md) | (全体) | 11.9KB | 利用者は、左パネルの節「POIタイプ」に出る POI のグループと種類の木(IVION Web の … |
| | 　3.33. POI の表示の木 (L3) | 6.6KB |  |
| | 　4.33. POI の表示の木の非機能要件 (L72) | 0.2KB | 言語(ja / en)とテーマ(ライト / ダーク)の切り替えにそのまま追従する。 |
| | 　5.33. POI の表示の木の受入基準 (L77) | 1.9KB | ID | 基準 | 対応する総合試験 | |
| | 　6.33. POI の表示の木の制約・前提 (L92) | 2.8KB | グループと種類は、POI の表示(§3.13)が既に読んでいる GET /api/site/{id}… |
| [requirements/project-explorer.md](requirements/project-explorer.md) | (全体) | 22.7KB | 利用者は、点検・改修のような一塊の仕事を「プロジェクト」とし、その下の「フォルダ」のツリーに、各機能… |
| | 　3.63. プロジェクトエクスプローラー (L3) | 15.2KB |  |
| | 　4.63. プロジェクトエクスプローラーの非機能要件 (L141) | 0.3KB | ノード 300 件・アイテム 3,000 件のサイトで、区画を開く・プロジェクトを切り替える・行を展… |
| | 　5.63. プロジェクトエクスプローラーの受入基準 (L146) | 5.0KB | ID | 基準 | 対応する総合試験 | |
| | 　6.63. プロジェクトエクスプローラーの制約・前提 (L173) | 1.7KB | 保存はこの PC のローカルだけで、他の PC や他の利用者とは共有しない。IVION の POI … |
| [requirements/projection.md](requirements/projection.md) | (全体) | 7.5KB | 利用者は、3D 表示の点群の表示を、bundle-editor の視点の欄と同じく透視(パースペクテ… |
| | 　3.53. 点群の表示の透視と平行投影の切り替え (L3) | 5.2KB |  |
| | 　4.53. 点群の表示の透視と平行投影の切り替えの非機能要件 (L48) | 0.2KB | 切り替えは押した次の描画で投影が替わること(1 フレーム以内)。 |
| | 　5.53. 点群の表示の透視と平行投影の切り替えの受入基準 (L53) | 1.1KB | ID | 基準 | 対応する総合試験 | |
| | 　6.53. 点群の表示の透視と平行投影の切り替えの制約・前提 (L63) | 0.4KB | 平行投影は点群の表示だけに効く。パノラマの表示は透視のまま。 |
| [requirements/right-toolbar.md](requirements/right-toolbar.md) | (全体) | 10.7KB | 利用者は、画面の右端の縦のツールバー(以下、右ツールバー)のアイコンで、右パネルに出す区画を切り替え… |
| | 　3.21. 右パネルの右ツールバー (L3) | 6.7KB |  |
| | 　4.21. 右パネルの右ツールバーの非機能要件 (L66) | 0.2KB | 言語(ja / en)とテーマ(ライト / ダーク)の切り替えにそのまま追従する。 |
| | 　5.21. 右パネルの右ツールバーの受入基準 (L71) | 2.3KB | ID | 基準 | 対応する総合試験 | |
| | 　6.21. 右パネルの右ツールバーの制約・前提 (L86) | 1.1KB | 区画の中身(各節の部品)は変えない。これまで「表示」のタブで縦に並べていた節を 1 つずつ区画に分け… |
| [requirements/s03-features.md](requirements/s03-features.md) | (全体) | 50.0KB | REQ-23 読んだデータをキャッシュから使う |
| | 3. 機能要件(続き) (L3) | 0.0KB |  |
| | 　3.7. キャッシュ (L5) | 5.0KB |  |
| | 　3.8. オフライン (L53) | 2.7KB | REQ-29 オフラインでキャッシュから開く |
| | 　3.9. クロップ表示 (L82) | 16.6KB | REQ-50 クロップを入れる・切る |
| | 　3.10. 体積の計測 (L206) | 8.2KB | REQ-60 体積の計測を始める |
| | 　3.11. ドールハウス表示・オービット・階の切り取り (L293) | 6.7KB | ドールハウスは、点の法線から見て裏側から見ている点を描かない(透明にする)表示とする。壁を外から見る… |
| | 　3.12. 計測 (L341) | 5.8KB | REQ-80 計測の種類を選んで測る |
| | 　3.13. POI (L412) | 4.6KB | REQ-40 POI を読み込む |
| [requirements/s05.md](requirements/s05.md) | (全体) | 37.6KB | この機能が「完成」と言える条件(総合試験の合格条件)。 |
| | 5. 受入基準 (L3) | 37.5KB |  |
| [requirements/top-bar.md](requirements/top-bar.md) | (全体) | 5.4KB | 利用者は、トップバーで IVION にログインしている自分の名前を読め、名前を押して開くユーザーメニ… |
| | 　3.59. トップバーの利用者名とユーザーメニュー (L3) | 2.9KB |  |
| | 　4.59. トップバーの利用者名とユーザーメニューの非機能要件 (L28) | 0.4KB | 利用者の情報の読み込みは、ログインの完了とサイトの一覧の読み込みを待たせない(名前は読めた時点で替わ… |
| | 　5.59. トップバーの利用者名とユーザーメニューの受入基準 (L34) | 1.0KB | ID | 基準 | 対応する総合試験 | |
| | 　6.59. トップバーの利用者名とユーザーメニューの制約・前提 (L43) | 0.5KB | 利用者の情報の正は IVION の GET {instance}/api/user(アクセストークン… |
| [requirements/top-view.md](requirements/top-view.md) | (全体) | 6.5KB | 手元の bundle(§3.78)と NVD(§3.81)のうち、占有地図(maps/map.2cm… |
| | 　3.82. 上面図(占有地図の無いデータセットの地図) (L3) | 3.6KB |  |
| | 　5.82. 上面図の受入基準 (L28) | 1.0KB | ID | 基準 | 対応する総合試験 | |
| | 　6.82. 上面図の制約・前提 (L37) | 1.6KB | 色の上面図(bundle-editor の「色」の切り替え)は持ち込まない。SiteVantage … |
| [requirements/view-lock.md](requirements/view-lock.md) | (全体) | 13.2KB | 利用者は、3D 表示(§3.58)を「トップ」「ボトム」「サイド」「バード」のビューに固定でき、固定… |
| | 　3.60. ビューの固定(トップ・ボトム・サイド・バード) (L3) | 8.9KB |  |
| | 　4.60. ビューの固定の非機能要件 (L67) | 0.3KB | 鍵の操作は、次の描画で視点が替わること。 |
| | 　5.60. ビューの固定の受入基準 (L72) | 3.0KB | ID | 基準 | 対応する総合試験 | |
| | 　6.60. ビューの固定の制約・前提 (L87) | 0.6KB | 固定はプライマリと副ペイン(§3.58 の REQ-959)の 3D 表示のカメラに、ペインごとに効… |
| [requirements/view-preset.md](requirements/view-preset.md) | (全体) | 11.2KB | 利用者は、今のビューの状態(点群の表示かパノラマの表示か・クロップ・投影・カメラ)に名前・メモ・キャ… |
| | 　3.70. ビュープリセット (L3) | 7.6KB |  |
| | 　4.70. ビュープリセットの非機能要件 (L53) | 0.3KB | 一覧の読み込みはローカルのファイルなので、読み込み中の帯を出さない。 |
| | 　5.70. ビュープリセットの受入基準 (L59) | 1.6KB | ID | 基準 | 対応する総合試験 | |
| | 　6.70. ビュープリセットの制約・前提 (L71) | 1.2KB | 保存はこの PC のローカルだけで、他の PC や他の利用者とは共有しない。IVION の権限(表示… |
| [requirements.md](requirements.md) | (全体) | 44.0KB | feature: site-vantage |
| | 本文の分割(目次) (L13) | 6.9KB | 本文は下表のファイルへ分けてある(規約: writing-conventions.md §4)。節番… |
| | 1. 目的・背景 (L82) | 0.7KB | SiteVantage は、IVION の点群・パノラマ・POI をデータソースにして、ローカル P… |
| | 2. スコープ (L89) | 0.0KB |  |
| | 　2.1. 対象に含むもの (L91) | 2.4KB | 接続先の IVION インスタンスの追加・選択・削除 |
| | 　2.2. 対象に含まないもの (L115) | 0.9KB | IVION のサイト地図(四分木のタイル)と点群から作る上面図の表示(パノラマの表示と 2D フロア… |
| | 3. 機能要件 (L127) | 0.5KB | 要件に対応する総合試験のケース ID は「対応する総合試験」に示す。ケースが未作成のものは「未定」と… |
| | 　3.1. 接続先のインスタンス (L133) | 1.7KB | REQ-1 インスタンスを追加する |
| | 　3.2. ログイン (L156) | 2.6KB | REQ-4 ブラウザの承認でログインする |
| | 　3.3. サイトとデータセット (L191) | 1.6KB | REQ-8 サイトを探して選ぶ |
| | 　3.4. 点群の表示 (L209) | 4.7KB | REQ-10 点群をストリーミングで表示する |
| | 　3.5. 画面 (L257) | 4.1KB | REQ-15 トップバーと 3 つのパネルで使う |
| | 　3.6. 通信の失敗 (L296) | 1.6KB | REQ-20 サイトとデータセットの読み込みの失敗 |
| | 4. 非機能要件 (L320) | 0.0KB |  |
| | 　4.1. 性能 (L322) | 1.8KB | 測定の条件: GPU のある実機で、kke インスタンスのサイト RVCテスト２を、点の上限を既定の… |
| | 　4.2. セキュリティ (L336) | 2.1KB | トークン: アクセストークン・refresh token・署名付き URL を、レンダラへ渡さない。 |
| | 　4.3. 可用性・運用 (L350) | 1.0KB | Windows x64 を主な動作環境とする。Ubuntu 22.04 / 24.04 の x64 … |
| | 　4.4. その他 (L359) | 0.2KB | i18n: 日本語と英語の辞書を持ち、画面の文言をコードに直接書かない(REQ-17)。 |
| | 　4.5. 体積の精度 (L364) | 1.2KB | 確かめ方: 体積が既知の形を点群にして求め、真の値と比べる。地面は水平の平面とし、点は形の表面と地面… |
| | 6. 制約・前提 (L373) | 0.0KB |  |
| | 　6.1. 外部依存 (L375) | 0.6KB | IVION の REST API、IVION が使う HTTP 通信、Point Streaming… |
| | 　6.2. 実装の前提 (L382) | 1.6KB | 置き場はリポジトリの packages/app/、構成は Electron + Angular 22… |
| | 　6.3. 既知の制約 (L395) | 1.3KB | IVION が発行した refresh token を持たないセッション(Cognito の ID … |
| | 　6.4. 本書で補った値 (L403) | 5.5KB | 次の要件の細部は確定事項に無く本書で仮に置いたもので、ユーザーが変えられる。 |
| [test-functional.md](test-functional.md) | (全体) | 91.2KB | feature: site-vantage |
| | 1. テストケース (L11) | 8.6KB | ケースの正は test-functional.yml の meta.parts が指す次のパーツ(こ… |
| | 2. 前提環境 (L65) | 0.0KB |  |
| | 　2.1. 起動(手順 L) (L67) | 2.5KB | ビルド: packages/app/ で npm ci の後、node scripts/build.… |
| | 　2.2. 画面の読み方と共通の判定 (L80) | 1.7KB | 領域・行・ボタンは data-testid(packages/app/src/renderer/ap… |
| | 　2.3. 偽 IVION(接続先: 偽) (L92) | 6.5KB | ログイン・失敗・拒否・Range の 200・期限切れなど、実機で作れない状況に使う。Playwri… |
| | 　2.4. 実 IVION kke(接続先: kke) (L139) | 1.5KB | 実データでの読み取りの確認に使う。接続先・サイト・アカウントは docs/testing/test-… |
| | 　2.5. mmview2 の比較(手順 M) (L147) | 0.8KB | 環境 dev-default の mmview2 に docs/testing/README.md … |
| | 　2.6. 作業フォルダと後片付け (L153) | 0.4KB | 各ケースは temp/site-vantage-ft/<ケース ID/ を作り、user-data … |
| | 　2.7. キャッシュとオフライン(FT-200〜FT-253) (L159) | 3.5KB | 口 C: メインの evaluate で __siteVantageTest.cacheStats(… |
| | 　2.8. クロップの試験(FT-400〜FT-428) (L174) | 5.2KB | 見本は packages/app/e2e/crop.spec.ts。 |
| | 　2.9. メッシュ化の試験(FT-1100〜FT-1149) (L189) | 3.6KB | 見本は packages/app/e2e/mesh.spec.ts。正常系の基本だけを置き、異常系・… |
| | 　2.10. タイル化メッシュの試験(FT-1300〜FT-1349) (L206) | 1.3KB | 見本は packages/app/e2e/mesh-tiled.spec.ts。偽 IVION のサ… |
| | 　2.11. 部材の当てはめとオブジェクト化の試験(FT-1200〜FT-1249・FT-1400〜FT-1449) (L217) | 6.5KB | 部屋の点: packages/app/inference で python -m tests.bim… |
| | 　2.12. パノラマの表示と 2D フロアマップの試験(FT-1500〜FT-1549) (L237) | 4.5KB | 見本は packages/app/e2e/pano-map.spec.ts。 |
| | 　2.13. ドールハウス・オービット・階の切り取り・点の大きさ・背景色の試験(FT-1600〜FT-1649) (L250) | 4.0KB | 見本は packages/app/e2e/dollhouse.spec.ts(偽)と package… |
| | 　2.14. 右パネルの右ツールバーの試験(FT-1700〜FT-1749) (L263) | 5.9KB | 見本は packages/app/e2e/right-toolbar.spec.ts。 |
| | 　2.15. 左パネルの左ツールバーの試験(FT-1800〜FT-1849) (L276) | 1.0KB | 見本は packages/app/e2e/left-toolbar.spec.ts。 |
| | 　2.16. POI の表示の木の試験(FT-2000〜FT-2019) (L284) | 0.8KB | 見本は packages/app/e2e/poi-tree.spec.ts(FT-2003 は e2… |
| | 　2.17. 左パネルの選択と開くの読み替え(2026-11-06) (L292) | 1.0KB | 見本は packages/app/e2e/left-select.spec.ts(FT-3800〜F… |
| | 　2.18. 言語とテーマの切り替えの読み替え(2026-11-06) (L299) | 0.9KB | 見本は packages/app/e2e/top-bar.spec.ts(FT-4000〜FT-40… |
| | 　2.19. 簡易物理と 3D モデルの操作の組み合わせ(FT-4730〜FT-4799・FT-4840〜FT-4843・FT-4885・FT-4886) (L306) | 6.2KB | ケースは test-functional/model-physics-ops.yml・model-p… |
| | 　2.20. スペースクリアの試験(FT-4400〜FT-4449・FT-4820〜FT-4839・FT-4844〜FT-4852・FT-4915〜FT-4917) (L325) | 17.0KB | ケースは test-functional/hide-volume.yml(効き目・入切・保存・枠線)… |
| | 3. 方針 (L373) | 2.2KB | 機能試験は画面から見える振る舞いと、偽 IVION の要求の記録・user-data のファイルを判… |
| | 4. 最新の実施状況 (L384) | 3.7KB | 結果の正は test-functional-results.yml(ケースごとの結果と meta.l… |
| [test-system.md](test-system.md) | (全体) | 49.5KB | feature: site-vantage |
| | 1. テストケース (L11) | 0.7KB | ケースの正は test-system.yml と、その meta.parts のパーツ(このファイル… |
| | 2. 前提環境 (L20) | 0.0KB |  |
| | 　2.1. 実施環境 (L22) | 1.2KB | 各ケースの precondition の先頭に、次のどれで行うかを書く。 |
| | 　2.2. アプリの起こし方 (L35) | 2.0KB | 環境 F・K: packages/app/ で node scripts/build.ts --pr… |
| | 　2.3. 偽 IVION (L48) | 1.3KB | 機能設計 §3.2 の口を応答する試験用の HTTP サーバで、127.0.0.1 で待ち受ける。製… |
| | 　2.4. 偽 IVION のデータ (L60) | 3.4KB | 色はデータセットごとに固定し、画素の色でどのデータセットの点かを読む。色は、クロップの箱の辺と取っ手… |
| | 　2.5. 実 IVION の扱い (L89) | 2.1KB | IVION のデータは読むだけとする。サイト・データセット・POI・設定を変えない。 |
| | 　2.6. 後片付けの共通事項 (L105) | 0.3KB | 各ケースは作業フォルダ temp/site-vantage-st/<ケース ID/ を作り、user… |
| | 　2.7. 試験の口 (L110) | 3.1KB | 詳細設計 §3.4 の差し込み口と同じ条件でだけ有効な、読み取り専用の口を使う。どれもトークンと署名… |
| | 　2.8. 性能の測定条件 (L127) | 1.2KB | 回線: 測定の前に kke までの往復時間と下りの速さを測って残す。往復 100 ms 以下、下り … |
| | 　2.9. プロセス間の口の境界 (L137) | 1.9KB | ST-S9 の入力と期待。拒否の種別は詳細設計 §3.3 に従う。 |
| | 　2.10. キャッシュの試験の前提 (L162) | 5.3KB | ST-200〜ST-255・ST-P200〜ST-P203・ST-S200〜ST-S205 に共通の… |
| | 　2.11. キャッシュの口の境界 (L205) | 1.4KB | ST-S205 の入力と期待。拒否の種別は詳細設計 §8.4.1・§8.4.2・§8.10.4 に従… |
| | 　2.12. Python の環境と CAD 変換の部品の試験の前提 (L221) | 3.8KB | ST-417〜ST-420 に共通の定義。Python の環境の作り方の正は機能設計 §66、CAD… |
| | 　2.13. プロジェクトエクスプローラーとモデルの選択の試験の前提 (L247) | 3.6KB | ST-421〜ST-424・ST-445〜ST-448・ST-P404 に共通の定義。 |
| | 　2.14. スペースクリアの立体の向きの試験の前提 (L267) | 8.0KB | ST-435〜ST-444・ST-460〜ST-467 に共通の定義。座標はサイト座標(m)、向きは… |
| | 　2.15. ビューの固定の試験の前提 (L310) | 5.1KB | ST-425〜ST-434・ST-480〜ST-484 に共通の定義。 |
| | 3. 方針 (L346) | 2.9KB | mandate の承認の流れは、応答を作り分ける必要があるものを環境 F で判定し(ST-10〜ST… |
| | 4. 最新の実施状況 (L360) | 1.3KB | 結果の正は test-system-results.yml(ケースごとの結果と meta.last_… |
| [test-unit.md](test-unit.md) | (全体) | 19.3KB | feature: site-vantage |
| | 1. テストケース (L11) | 0.9KB | ケースの正は test-unit.yml の meta.parts が指すパーツ(test-unit… |
| | 2. 前提環境 (L21) | 1.6KB | devcontainer(Linux)の Node 22。packages/app/ で npm c… |
| | 3. 方針 (L31) | 15.7KB | 網羅基準: 分岐網羅(C1)。目標は meta.coverage_target。 |
| | 4. 最新の実施状況 (L82) | 0.6KB | 結果の正は test-unit-results.yml(ケースごとの結果と meta.last_ru… |

## 2. 試験ケース

| ファイル | 種別 | ケース数 | ID 範囲 |
|---|---|---|---|
| [test-functional/bim-residual.yml](test-functional/bim-residual.yml) | 定義 | 15 | FT-1400 〜 FT-1414 |
| [test-functional/bim.yml](test-functional/bim.yml) | 定義 | 18 | FT-1200 〜 FT-1217 |
| [test-functional/bundle-source.yml](test-functional/bundle-source.yml) | 定義 | 19 | FT-5035 〜 FT-5097 |
| [test-functional/cache-delete.yml](test-functional/cache-delete.yml) | 定義 | 3 | FT-2300 〜 FT-2302 |
| [test-functional/cache-diff.yml](test-functional/cache-diff.yml) | 定義 | 10 | FT-217 〜 FT-226 |
| [test-functional/cache-download.yml](test-functional/cache-download.yml) | 定義 | 5 | FT-3100 〜 FT-3104 |
| [test-functional/cache-offline.yml](test-functional/cache-offline.yml) | 定義 | 14 | FT-240 〜 FT-253 |
| [test-functional/cache.yml](test-functional/cache.yml) | 定義 | 17 | FT-200 〜 FT-216 |
| [test-functional/cad-convert.yml](test-functional/cad-convert.yml) | 定義 | 14 | FT-4712 〜 FT-4725 |
| [test-functional/center-layout.yml](test-functional/center-layout.yml) | 定義 | 13 | FT-3900 〜 FT-3912 |
| [test-functional/cloud-settings.yml](test-functional/cloud-settings.yml) | 定義 | 5 | FT-3000 〜 FT-3004 |
| [test-functional/crop-view.yml](test-functional/crop-view.yml) | 定義 | 5 | FT-2900 〜 FT-2904 |
| [test-functional/crop.yml](test-functional/crop.yml) | 定義 | 29 | FT-400 〜 FT-428 |
| [test-functional/dollhouse.yml](test-functional/dollhouse.yml) | 定義 | 10 | FT-1600 〜 FT-1609 |
| [test-functional/failure-guard.yml](test-functional/failure-guard.yml) | 定義 | 19 | FT-71 〜 FT-89 |
| [test-functional/hide-volume-2.yml](test-functional/hide-volume-2.yml) | 定義 | 19 | FT-4410 〜 FT-4428 |
| [test-functional/hide-volume-3.yml](test-functional/hide-volume-3.yml) | 定義 | 7 | FT-4430 〜 FT-4436 |
| [test-functional/hide-volume-4.yml](test-functional/hide-volume-4.yml) | 定義 | 9 | FT-4440 〜 FT-4448 |
| [test-functional/hide-volume-5.yml](test-functional/hide-volume-5.yml) | 定義 | 17 | FT-4820 〜 FT-4836 |
| [test-functional/hide-volume-6.yml](test-functional/hide-volume-6.yml) | 定義 | 9 | FT-4844 〜 FT-4897 |
| [test-functional/hide-volume-7.yml](test-functional/hide-volume-7.yml) | 定義 | 3 | FT-4915 〜 FT-4917 |
| [test-functional/hide-volume-8.yml](test-functional/hide-volume-8.yml) | 定義 | 3 | FT-4945 〜 FT-4947 |
| [test-functional/hide-volume.yml](test-functional/hide-volume.yml) | 定義 | 7 | FT-4400 〜 FT-4406 |
| [test-functional/instance-login.yml](test-functional/instance-login.yml) | 定義 | 25 | FT-17 〜 FT-41 |
| [test-functional/left-select.yml](test-functional/left-select.yml) | 定義 | 6 | FT-3800 〜 FT-3805 |
| [test-functional/left-toolbar.yml](test-functional/left-toolbar.yml) | 定義 | 5 | FT-1800 〜 FT-1804 |
| [test-functional/map-fast.yml](test-functional/map-fast.yml) | 定義 | 2 | FT-2400 〜 FT-2401 |
| [test-functional/map-gizmo.yml](test-functional/map-gizmo.yml) | 定義 | 3 | FT-5015 〜 FT-5017 |
| [test-functional/map-poi.yml](test-functional/map-poi.yml) | 定義 | 4 | FT-2700 〜 FT-2703 |
| [test-functional/mask-pano.yml](test-functional/mask-pano.yml) | 定義 | 8 | FT-5065 〜 FT-5150 |
| [test-functional/mask-preview.yml](test-functional/mask-preview.yml) | 定義 | 9 | FT-5056 〜 FT-5064 |
| [test-functional/mask.yml](test-functional/mask.yml) | 定義 | 12 | FT-5044 〜 FT-5055 |
| [test-functional/measure-coords.yml](test-functional/measure-coords.yml) | 定義 | 4 | FT-5025 〜 FT-5028 |
| [test-functional/measure-edit-ops.yml](test-functional/measure-edit-ops.yml) | 定義 | 8 | FT-4965 〜 FT-4972 |
| [test-functional/measure-export.yml](test-functional/measure-export.yml) | 定義 | 7 | FT-4855 〜 FT-4997 |
| [test-functional/measure-ivion-tools.yml](test-functional/measure-ivion-tools.yml) | 定義 | 6 | FT-4935 〜 FT-4940 |
| [test-functional/measure-map-edit.yml](test-functional/measure-map-edit.yml) | 定義 | 3 | FT-5005 〜 FT-5007 |
| [test-functional/measure-map.yml](test-functional/measure-map.yml) | 定義 | 3 | FT-4975 〜 FT-4977 |
| [test-functional/measure-pano.yml](test-functional/measure-pano.yml) | 定義 | 4 | FT-4905 〜 FT-4908 |
| [test-functional/measure-units.yml](test-functional/measure-units.yml) | 定義 | 3 | FT-4985 〜 FT-4987 |
| [test-functional/mesh-tiled.yml](test-functional/mesh-tiled.yml) | 定義 | 18 | FT-1300 〜 FT-1345 |
| [test-functional/mesh.yml](test-functional/mesh.yml) | 定義 | 21 | FT-1100 〜 FT-1145 |
| [test-functional/model-collision.yml](test-functional/model-collision.yml) | 定義 | 3 | FT-4300 〜 FT-4302 |
| [test-functional/model-physics-mode.yml](test-functional/model-physics-mode.yml) | 定義 | 14 | FT-4781 〜 FT-4794 |
| [test-functional/model-physics-ops-2.yml](test-functional/model-physics-ops-2.yml) | 定義 | 25 | FT-4756 〜 FT-4780 |
| [test-functional/model-physics-ops.yml](test-functional/model-physics-ops.yml) | 定義 | 26 | FT-4730 〜 FT-4755 |
| [test-functional/model-physics-support.yml](test-functional/model-physics-support.yml) | 定義 | 10 | FT-4795 〜 FT-4886 |
| [test-functional/model-physics.yml](test-functional/model-physics.yml) | 定義 | 11 | FT-4700 〜 FT-4885 |
| [test-functional/model3d-clone.yml](test-functional/model3d-clone.yml) | 定義 | 7 | FT-3500 〜 FT-3506 |
| [test-functional/model3d-floating.yml](test-functional/model3d-floating.yml) | 定義 | 1 | FT-4600 〜 FT-4600 |
| [test-functional/model3d-gizmo-rotate.yml](test-functional/model3d-gizmo-rotate.yml) | 定義 | 2 | FT-4853 〜 FT-4854 |
| [test-functional/nvd.yml](test-functional/nvd.yml) | 定義 | 5 | FT-5079 〜 FT-5083 |
| [test-functional/overlap.yml](test-functional/overlap.yml) | 定義 | 7 | FT-5072 〜 FT-5078 |
| [test-functional/package-linux.yml](test-functional/package-linux.yml) | 定義 | 5 | FT-1980 〜 FT-1984 |
| [test-functional/pano-fast.yml](test-functional/pano-fast.yml) | 定義 | 4 | FT-2800 〜 FT-2803 |
| [test-functional/pano-map.yml](test-functional/pano-map.yml) | 定義 | 15 | FT-1500 〜 FT-1514 |
| [test-functional/pano-marks.yml](test-functional/pano-marks.yml) | 定義 | 19 | FT-2200 〜 FT-2240 |
| [test-functional/pano-wipe.yml](test-functional/pano-wipe.yml) | 定義 | 4 | FT-2100 〜 FT-2103 |
| [test-functional/poi-jump.yml](test-functional/poi-jump.yml) | 定義 | 3 | FT-2500 〜 FT-2502 |
| [test-functional/poi-tools.yml](test-functional/poi-tools.yml) | 定義 | 12 | FT-1900 〜 FT-1911 |
| [test-functional/poi-tree.yml](test-functional/poi-tree.yml) | 定義 | 7 | FT-2000 〜 FT-2600 |
| [test-functional/project-explorer.yml](test-functional/project-explorer.yml) | 定義 | 18 | FT-4500 〜 FT-4957 |
| [test-functional/projection.yml](test-functional/projection.yml) | 定義 | 6 | FT-3700 〜 FT-3705 |
| [test-functional/python-env.yml](test-functional/python-env.yml) | 定義 | 2 | FT-4710 〜 FT-4711 |
| [test-functional/right-toolbar.yml](test-functional/right-toolbar.yml) | 定義 | 7 | FT-1700 〜 FT-1706 |
| [test-functional/shell.yml](test-functional/shell.yml) | 定義 | 17 | FT-1 〜 FT-4200 |
| [test-functional/site-dataset.yml](test-functional/site-dataset.yml) | 定義 | 11 | FT-42 〜 FT-90 |
| [test-functional/top-bar.yml](test-functional/top-bar.yml) | 定義 | 2 | FT-4000 〜 FT-4001 |
| [test-functional/top-view.yml](test-functional/top-view.yml) | 定義 | 4 | FT-5084 〜 FT-5087 |
| [test-functional/view-lock.yml](test-functional/view-lock.yml) | 定義 | 20 | FT-4100 〜 FT-4814 |
| [test-functional/view-preset.yml](test-functional/view-preset.yml) | 定義 | 4 | FT-4875 〜 FT-4878 |
| [test-functional/view.yml](test-functional/view.yml) | 定義 | 20 | FT-52 〜 FT-91 |
| [test-functional-results.yml](test-functional-results.yml) | 結果 | 544 | 実行結果(最新: meta.last_run) |
| [test-functional.yml](test-functional.yml) | 定義(索引) | 0 | (meta.parts を参照) |
| [test-system/cache-nonfunctional.yml](test-system/cache-nonfunctional.yml) | 定義 | 16 | ST-250 〜 ST-S205 |
| [test-system/cache-offline.yml](test-system/cache-offline.yml) | 定義 | 12 | ST-230 〜 ST-240 |
| [test-system/cache-pin.yml](test-system/cache-pin.yml) | 定義 | 10 | ST-210 〜 ST-219 |
| [test-system/cache.yml](test-system/cache.yml) | 定義 | 9 | ST-200 〜 ST-208 |
| [test-system/cad-convert.yml](test-system/cad-convert.yml) | 定義 | 3 | ST-418 〜 ST-420 |
| [test-system/crop-real-nonfunctional.yml](test-system/crop-real-nonfunctional.yml) | 定義 | 8 | ST-414 〜 ST-S401 |
| [test-system/crop.yml](test-system/crop.yml) | 定義 | 15 | ST-400 〜 ST-416 |
| [test-system/failure.yml](test-system/failure.yml) | 定義 | 6 | ST-44 〜 ST-49 |
| [test-system/hide-volume.yml](test-system/hide-volume.yml) | 定義 | 18 | ST-435 〜 ST-444 |
| [test-system/instance-login.yml](test-system/instance-login.yml) | 定義 | 13 | ST-7 〜 ST-19 |
| [test-system/nonfunctional.yml](test-system/nonfunctional.yml) | 定義 | 16 | ST-P1 〜 ST-S11 |
| [test-system/project-explorer.yml](test-system/project-explorer.yml) | 定義 | 9 | ST-421 〜 ST-P404 |
| [test-system/python-env.yml](test-system/python-env.yml) | 定義 | 1 | ST-417 〜 ST-417 |
| [test-system/site-view.yml](test-system/site-view.yml) | 定義 | 15 | ST-20 〜 ST-34 |
| [test-system/ui.yml](test-system/ui.yml) | 定義 | 9 | ST-35 〜 ST-43 |
| [test-system/view-lock.yml](test-system/view-lock.yml) | 定義 | 15 | ST-425 〜 ST-434 |
| [test-system-results.yml](test-system-results.yml) | 結果 | 69 | 実行結果(最新: meta.last_run) |
| [test-system.yml](test-system.yml) | 定義 | 6 | ST-1 〜 ST-6 |
| [test-unit/ai-install-native.yml](test-unit/ai-install-native.yml) | 定義 | 17 | UT-7950 〜 UT-7966 |
| [test-unit/ai-install-progress.yml](test-unit/ai-install-progress.yml) | 定義 | 14 | UT-7900 〜 UT-7913 |
| [test-unit/ai-label-bundle.yml](test-unit/ai-label-bundle.yml) | 定義 | 43 | UT-2800 〜 UT-W1501 |
| [test-unit/ai-label-install.yml](test-unit/ai-label-install.yml) | 定義 | 46 | UT-1660 〜 UT-W906 |
| [test-unit/ai-label-ipc.yml](test-unit/ai-label-ipc.yml) | 定義 | 35 | UT-1770 〜 UT-W907 |
| [test-unit/ai-label-pano.yml](test-unit/ai-label-pano.yml) | 定義 | 44 | UT-1700 〜 UT-W938 |
| [test-unit/ai-label-points.yml](test-unit/ai-label-points.yml) | 定義 | 34 | UT-1740 〜 UT-W953 |
| [test-unit/ai-label-process.yml](test-unit/ai-label-process.yml) | 定義 | 33 | UT-1630 〜 UT-W912 |
| [test-unit/ai-label-proto.yml](test-unit/ai-label-proto.yml) | 定義 | 36 | UT-1600 〜 UT-W905 |
| [test-unit/ai-label-sam.yml](test-unit/ai-label-sam.yml) | 定義 | 14 | UT-9241 〜 UT-9254 |
| [test-unit/bim-infer-io.yml](test-unit/bim-infer-io.yml) | 定義 | 26 | UT-2370 〜 UT-W1262 |
| [test-unit/bim-infer.yml](test-unit/bim-infer.yml) | 定義 | 38 | UT-2330 〜 UT-W1243 |
| [test-unit/bim-main.yml](test-unit/bim-main.yml) | 定義 | 31 | UT-2230 〜 UT-W1212 |
| [test-unit/bim-renderer.yml](test-unit/bim-renderer.yml) | 定義 | 30 | UT-2290 〜 UT-W1233 |
| [test-unit/bim-residual-infer-io.yml](test-unit/bim-residual-infer-io.yml) | 定義 | 28 | UT-2760 〜 UT-W1462 |
| [test-unit/bim-residual-infer.yml](test-unit/bim-residual-infer.yml) | 定義 | 34 | UT-2720 〜 UT-W1444 |
| [test-unit/bim-residual-main.yml](test-unit/bim-residual-main.yml) | 定義 | 30 | UT-2630 〜 UT-W1413 |
| [test-unit/bim-residual-renderer.yml](test-unit/bim-residual-renderer.yml) | 定義 | 22 | UT-2690 〜 UT-W1432 |
| [test-unit/bim-residual-shared.yml](test-unit/bim-residual-shared.yml) | 定義 | 25 | UT-2600 〜 UT-W1403 |
| [test-unit/bim-residual-store.yml](test-unit/bim-residual-store.yml) | 定義 | 19 | UT-2660 〜 UT-W1422 |
| [test-unit/bim-shared.yml](test-unit/bim-shared.yml) | 定義 | 29 | UT-2200 〜 UT-W1203 |
| [test-unit/bim-store.yml](test-unit/bim-store.yml) | 定義 | 21 | UT-2260 〜 UT-W1222 |
| [test-unit/bundle-source-2.yml](test-unit/bundle-source-2.yml) | 定義 | 42 | UT-9851 〜 UT-9935 |
| [test-unit/bundle-source.yml](test-unit/bundle-source.yml) | 定義 | 96 | UT-9261 〜 UT-9356 |
| [test-unit/cache-delete.yml](test-unit/cache-delete.yml) | 定義 | 11 | UT-4500 〜 UT-4550 |
| [test-unit/cache-download.yml](test-unit/cache-download.yml) | 定義 | 29 | UT-6100 〜 UT-6155 |
| [test-unit/cache-ipc.yml](test-unit/cache-ipc.yml) | 定義 | 29 | UT-520 〜 UT-W205 |
| [test-unit/cache-offline.yml](test-unit/cache-offline.yml) | 定義 | 40 | UT-490 〜 UT-W217 |
| [test-unit/cache-pin.yml](test-unit/cache-pin.yml) | 定義 | 30 | UT-470 〜 UT-W213 |
| [test-unit/cache.yml](test-unit/cache.yml) | 定義 | 36 | UT-400 〜 UT-W207 |
| [test-unit/cad-convert-2.yml](test-unit/cad-convert-2.yml) | 定義 | 39 | UT-7144 〜 UT-W3035 |
| [test-unit/cad-convert-3.yml](test-unit/cad-convert-3.yml) | 定義 | 15 | UT-7177 〜 UT-W3040 |
| [test-unit/cad-convert.yml](test-unit/cad-convert.yml) | 定義 | 29 | UT-7120 〜 UT-W3029 |
| [test-unit/center-layout.yml](test-unit/center-layout.yml) | 定義 | 50 | UT-6500 〜 UT-6549 |
| [test-unit/cloud-settings.yml](test-unit/cloud-settings.yml) | 定義 | 19 | UT-5900 〜 UT-5918 |
| [test-unit/crop-gizmo.yml](test-unit/crop-gizmo.yml) | 定義 | 18 | UT-7400 〜 UT-7422 |
| [test-unit/crop-modes.yml](test-unit/crop-modes.yml) | 定義 | 27 | UT-7500 〜 UT-7545 |
| [test-unit/crop-orient.yml](test-unit/crop-orient.yml) | 定義 | 16 | UT-5700 〜 UT-5730 |
| [test-unit/crop-view.yml](test-unit/crop-view.yml) | 定義 | 35 | UT-830 〜 UT-884 |
| [test-unit/crop.yml](test-unit/crop.yml) | 定義 | 37 | UT-800 〜 UT-8602 |
| [test-unit/dollhouse-normals.yml](test-unit/dollhouse-normals.yml) | 定義 | 24 | UT-1061 〜 UT-W610 |
| [test-unit/dollhouse-store.yml](test-unit/dollhouse-store.yml) | 定義 | 32 | UT-1033 〜 UT-1060 |
| [test-unit/dollhouse.yml](test-unit/dollhouse.yml) | 定義 | 38 | UT-1000 〜 UT-1077 |
| [test-unit/floor-map-rotate.yml](test-unit/floor-map-rotate.yml) | 定義 | 15 | UT-7800 〜 UT-7814 |
| [test-unit/hide-volume-10.yml](test-unit/hide-volume-10.yml) | 定義 | 6 | UT-8881 〜 UT-8886 |
| [test-unit/hide-volume-11.yml](test-unit/hide-volume-11.yml) | 定義 | 3 | UT-8971 〜 UT-8973 |
| [test-unit/hide-volume-2.yml](test-unit/hide-volume-2.yml) | 定義 | 25 | UT-7200 〜 UT-7226 |
| [test-unit/hide-volume-3.yml](test-unit/hide-volume-3.yml) | 定義 | 22 | UT-7228 〜 UT-7249 |
| [test-unit/hide-volume-4.yml](test-unit/hide-volume-4.yml) | 定義 | 30 | UT-7250 〜 UT-7279 |
| [test-unit/hide-volume-5.yml](test-unit/hide-volume-5.yml) | 定義 | 31 | UT-7280 〜 UT-7465 |
| [test-unit/hide-volume-6.yml](test-unit/hide-volume-6.yml) | 定義 | 24 | UT-7466 〜 UT-7496 |
| [test-unit/hide-volume-7.yml](test-unit/hide-volume-7.yml) | 定義 | 20 | UT-8630 〜 UT-8649 |
| [test-unit/hide-volume-8.yml](test-unit/hide-volume-8.yml) | 定義 | 15 | UT-8680 〜 UT-8697 |
| [test-unit/hide-volume-9.yml](test-unit/hide-volume-9.yml) | 定義 | 7 | UT-8821 〜 UT-8827 |
| [test-unit/hide-volume.yml](test-unit/hide-volume.yml) | 定義 | 35 | UT-6850 〜 UT-6884 |
| [test-unit/left-select.yml](test-unit/left-select.yml) | 定義 | 13 | UT-6400 〜 UT-6412 |
| [test-unit/left-toolbar.yml](test-unit/left-toolbar.yml) | 定義 | 13 | UT-3200 〜 UT-3223 |
| [test-unit/main-guard.yml](test-unit/main-guard.yml) | 定義 | 45 | UT-170 〜 UT-377 |
| [test-unit/main-ivion.yml](test-unit/main-ivion.yml) | 定義 | 43 | UT-1 〜 UT-W6 |
| [test-unit/main-points.yml](test-unit/main-points.yml) | 定義 | 53 | UT-16 〜 UT-380 |
| [test-unit/main-store.yml](test-unit/main-store.yml) | 定義 | 28 | UT-120 〜 UT-W44 |
| [test-unit/map-crop.yml](test-unit/map-crop.yml) | 定義 | 12 | UT-860 〜 UT-869 |
| [test-unit/map-fast.yml](test-unit/map-fast.yml) | 定義 | 9 | UT-4700 〜 UT-4708 |
| [test-unit/map-gizmo.yml](test-unit/map-gizmo.yml) | 定義 | 13 | UT-9181 〜 UT-9193 |
| [test-unit/map-poi.yml](test-unit/map-poi.yml) | 定義 | 13 | UT-5300 〜 UT-5312 |
| [test-unit/mask-2.yml](test-unit/mask-2.yml) | 定義 | 45 | UT-9421 〜 UT-9465 |
| [test-unit/mask-3.yml](test-unit/mask-3.yml) | 定義 | 34 | UT-9466 〜 UT-9499 |
| [test-unit/mask-4.yml](test-unit/mask-4.yml) | 定義 | 51 | UT-9500 〜 UT-9550 |
| [test-unit/mask-5.yml](test-unit/mask-5.yml) | 定義 | 45 | UT-9551 〜 UT-9595 |
| [test-unit/mask-6.yml](test-unit/mask-6.yml) | 定義 | 53 | UT-9596 〜 UT-10009 |
| [test-unit/mask-7.yml](test-unit/mask-7.yml) | 定義 | 43 | UT-9640 〜 UT-9682 |
| [test-unit/mask-8.yml](test-unit/mask-8.yml) | 定義 | 33 | UT-9683 〜 UT-9999 |
| [test-unit/mask.yml](test-unit/mask.yml) | 定義 | 64 | UT-9357 〜 UT-9420 |
| [test-unit/measure-coords.yml](test-unit/measure-coords.yml) | 定義 | 20 | UT-9211 〜 UT-9230 |
| [test-unit/measure-data.yml](test-unit/measure-data.yml) | 定義 | 35 | UT-1150 〜 UT-W711 |
| [test-unit/measure-edit-ops.yml](test-unit/measure-edit-ops.yml) | 定義 | 16 | UT-9031 〜 UT-9046 |
| [test-unit/measure-export.yml](test-unit/measure-export.yml) | 定義 | 18 | UT-8711 〜 UT-9127 |
| [test-unit/measure-ivion.yml](test-unit/measure-ivion.yml) | 定義 | 23 | UT-8941 〜 UT-8963 |
| [test-unit/measure-map-edit.yml](test-unit/measure-map-edit.yml) | 定義 | 12 | UT-9151 〜 UT-9162 |
| [test-unit/measure-map.yml](test-unit/measure-map.yml) | 定義 | 10 | UT-9061 〜 UT-9070 |
| [test-unit/measure-pano.yml](test-unit/measure-pano.yml) | 定義 | 4 | UT-8851 〜 UT-8854 |
| [test-unit/measure-tool.yml](test-unit/measure-tool.yml) | 定義 | 26 | UT-1125 〜 UT-1144 |
| [test-unit/measure-units.yml](test-unit/measure-units.yml) | 定義 | 16 | UT-9091 〜 UT-9106 |
| [test-unit/measure.yml](test-unit/measure.yml) | 定義 | 29 | UT-1100 〜 UT-W704 |
| [test-unit/mesh-faces.yml](test-unit/mesh-faces.yml) | 定義 | 18 | UT-2107 〜 UT-W1134 |
| [test-unit/mesh-infer-io.yml](test-unit/mesh-infer-io.yml) | 定義 | 31 | UT-2170 〜 UT-W1173 |
| [test-unit/mesh-infer.yml](test-unit/mesh-infer.yml) | 定義 | 32 | UT-2130 〜 UT-W1155 |
| [test-unit/mesh-main.yml](test-unit/mesh-main.yml) | 定義 | 30 | UT-2030 〜 UT-W1116 |
| [test-unit/mesh-pano.yml](test-unit/mesh-pano.yml) | 定義 | 17 | UT-2043 〜 UT-W1113 |
| [test-unit/mesh-renderer.yml](test-unit/mesh-renderer.yml) | 定義 | 20 | UT-2090 〜 UT-W1132 |
| [test-unit/mesh-room.yml](test-unit/mesh-room.yml) | 定義 | 8 | UT-2155 〜 UT-2162 |
| [test-unit/mesh-shared.yml](test-unit/mesh-shared.yml) | 定義 | 35 | UT-2000 〜 UT-W1104 |
| [test-unit/mesh-store.yml](test-unit/mesh-store.yml) | 定義 | 18 | UT-2070 〜 UT-W1127 |
| [test-unit/mesh-tiled-grid.yml](test-unit/mesh-tiled-grid.yml) | 定義 | 39 | UT-2400 〜 UT-W1304 |
| [test-unit/mesh-tiled-infer.yml](test-unit/mesh-tiled-infer.yml) | 定義 | 24 | UT-2560 〜 UT-W1362 |
| [test-unit/mesh-tiled-run.yml](test-unit/mesh-tiled-run.yml) | 定義 | 25 | UT-2440 〜 UT-W1313 |
| [test-unit/mesh-tiled-service.yml](test-unit/mesh-tiled-service.yml) | 定義 | 24 | UT-2465 〜 UT-W1321 |
| [test-unit/mesh-tiled-store.yml](test-unit/mesh-tiled-store.yml) | 定義 | 25 | UT-2490 〜 UT-W1331 |
| [test-unit/mesh-tiled-view.yml](test-unit/mesh-tiled-view.yml) | 定義 | 37 | UT-2520 〜 UT-W1343 |
| [test-unit/model-collision.yml](test-unit/model-collision.yml) | 定義 | 31 | UT-6800 〜 UT-6830 |
| [test-unit/model-physics-2.yml](test-unit/model-physics-2.yml) | 定義 | 36 | UT-7025 〜 UT-7060 |
| [test-unit/model-physics-3.yml](test-unit/model-physics-3.yml) | 定義 | 17 | UT-7061 〜 UT-7077 |
| [test-unit/model-physics-4.yml](test-unit/model-physics-4.yml) | 定義 | 21 | UT-7078 〜 UT-7098 |
| [test-unit/model-physics-5.yml](test-unit/model-physics-5.yml) | 定義 | 17 | UT-7700 〜 UT-7716 |
| [test-unit/model-physics-6.yml](test-unit/model-physics-6.yml) | 定義 | 25 | UT-7717 〜 UT-7741 |
| [test-unit/model-physics-7.yml](test-unit/model-physics-7.yml) | 定義 | 15 | UT-8791 〜 UT-9975 |
| [test-unit/model-physics.yml](test-unit/model-physics.yml) | 定義 | 25 | UT-7000 〜 UT-7024 |
| [test-unit/model3d-contract.yml](test-unit/model3d-contract.yml) | 定義 | 30 | UT-1200 〜 UT-W802 |
| [test-unit/model3d-draw.yml](test-unit/model3d-draw.yml) | 定義 | 33 | UT-7600 〜 UT-7653 |
| [test-unit/model3d-floating.yml](test-unit/model3d-floating.yml) | 定義 | 5 | UT-6950 〜 UT-6954 |
| [test-unit/model3d-gizmo-rotate.yml](test-unit/model3d-gizmo-rotate.yml) | 定義 | 7 | UT-8698 〜 UT-8704 |
| [test-unit/model3d-input.yml](test-unit/model3d-input.yml) | 定義 | 41 | UT-1470 〜 UT-1566 |
| [test-unit/model3d-ipc.yml](test-unit/model3d-ipc.yml) | 定義 | 30 | UT-1300 〜 UT-1530 |
| [test-unit/model3d-loader.yml](test-unit/model3d-loader.yml) | 定義 | 20 | UT-1430 〜 UT-W861 |
| [test-unit/model3d-local-2.yml](test-unit/model3d-local-2.yml) | 定義 | 20 | UT-1259 〜 UT-W821 |
| [test-unit/model3d-local.yml](test-unit/model3d-local.yml) | 定義 | 22 | UT-1240 〜 UT-W812 |
| [test-unit/model3d-services.yml](test-unit/model3d-services.yml) | 定義 | 48 | UT-1360 〜 UT-W841 |
| [test-unit/model3d-ui.yml](test-unit/model3d-ui.yml) | 定義 | 23 | UT-1570 〜 UT-1591 |
| [test-unit/nvd.yml](test-unit/nvd.yml) | 定義 | 15 | UT-9795 〜 UT-9974 |
| [test-unit/overlap-2.yml](test-unit/overlap-2.yml) | 定義 | 34 | UT-9770 〜 UT-9988 |
| [test-unit/overlap.yml](test-unit/overlap.yml) | 定義 | 64 | UT-9706 〜 UT-9769 |
| [test-unit/package-linux.yml](test-unit/package-linux.yml) | 定義 | 15 | UT-3900 〜 UT-W2900 |
| [test-unit/pano-adjust.yml](test-unit/pano-adjust.yml) | 定義 | 33 | UT-7300 〜 UT-7332 |
| [test-unit/pano-fast.yml](test-unit/pano-fast.yml) | 定義 | 18 | UT-5500 〜 UT-5551 |
| [test-unit/pano-map.yml](test-unit/pano-map.yml) | 定義 | 94 | UT-2900 〜 UT-2999 |
| [test-unit/pano-marks.yml](test-unit/pano-marks.yml) | 定義 | 38 | UT-4300 〜 UT-4357 |
| [test-unit/pano-wipe.yml](test-unit/pano-wipe.yml) | 定義 | 4 | UT-4100 〜 UT-4103 |
| [test-unit/plate-db.yml](test-unit/plate-db.yml) | 定義 | 28 | UT-1890 〜 UT-W1048 |
| [test-unit/plate-geometry.yml](test-unit/plate-geometry.yml) | 定義 | 34 | UT-1820 〜 UT-W1014 |
| [test-unit/plate-groups.yml](test-unit/plate-groups.yml) | 定義 | 18 | UT-1800 〜 UT-W1002 |
| [test-unit/plate-inference.yml](test-unit/plate-inference.yml) | 定義 | 27 | UT-1960 〜 UT-W1083 |
| [test-unit/plate-ipc.yml](test-unit/plate-ipc.yml) | 定義 | 38 | UT-1920 〜 UT-W1064 |
| [test-unit/plate-read.yml](test-unit/plate-read.yml) | 定義 | 26 | UT-1860 〜 UT-W1033 |
| [test-unit/poi-jump.yml](test-unit/poi-jump.yml) | 定義 | 14 | UT-4900 〜 UT-4930 |
| [test-unit/poi-tools.yml](test-unit/poi-tools.yml) | 定義 | 37 | UT-3400 〜 UT-3461 |
| [test-unit/poi-tree.yml](test-unit/poi-tree.yml) | 定義 | 26 | UT-4000 〜 UT-4006 |
| [test-unit/poi.yml](test-unit/poi.yml) | 定義 | 56 | UT-600 〜 UT-687 |
| [test-unit/project-explorer-bulk.yml](test-unit/project-explorer-bulk.yml) | 定義 | 16 | UT-9001 〜 UT-9016 |
| [test-unit/project-explorer-pick.yml](test-unit/project-explorer-pick.yml) | 定義 | 7 | UT-8731 〜 UT-8737 |
| [test-unit/project-explorer-row-actions.yml](test-unit/project-explorer-row-actions.yml) | 定義 | 14 | UT-8911 〜 UT-8924 |
| [test-unit/project-explorer.yml](test-unit/project-explorer.yml) | 定義 | 59 | UT-6900 〜 UT-8669 |
| [test-unit/projection.yml](test-unit/projection.yml) | 定義 | 24 | UT-6300 〜 UT-6322 |
| [test-unit/python-env.yml](test-unit/python-env.yml) | 定義 | 21 | UT-7100 〜 UT-W3024 |
| [test-unit/renderer-services.yml](test-unit/renderer-services.yml) | 定義 | 33 | UT-280 〜 UT-379 |
| [test-unit/renderer-tree.yml](test-unit/renderer-tree.yml) | 定義 | 32 | UT-80 〜 UT-W102 |
| [test-unit/renderer-view.yml](test-unit/renderer-view.yml) | 定義 | 62 | UT-220 〜 UT-276 |
| [test-unit/right-toolbar.yml](test-unit/right-toolbar.yml) | 定義 | 22 | UT-3000 〜 UT-3035 |
| [test-unit/scripts.yml](test-unit/scripts.yml) | 定義 | 14 | UT-330 〜 UT-375 |
| [test-unit/top-bar.yml](test-unit/top-bar.yml) | 定義 | 10 | UT-6600 〜 UT-6609 |
| [test-unit/top-view.yml](test-unit/top-view.yml) | 定義 | 46 | UT-9809 〜 UT-9973 |
| [test-unit/view-lock.yml](test-unit/view-lock.yml) | 定義 | 39 | UT-6700 〜 UT-8672 |
| [test-unit/view-preset.yml](test-unit/view-preset.yml) | 定義 | 24 | UT-8761 〜 UT-8784 |
| [test-unit/volume-app.yml](test-unit/volume-app.yml) | 定義 | 35 | UT-964 〜 UT-W525 |
| [test-unit/volume-reader.yml](test-unit/volume-reader.yml) | 定義 | 15 | UT-931 〜 UT-995 |
| [test-unit/volume-store.yml](test-unit/volume-store.yml) | 定義 | 17 | UT-950 〜 UT-996 |
| [test-unit/volume.yml](test-unit/volume.yml) | 定義 | 37 | UT-900 〜 UT-W504 |
| [test-unit-results.yml](test-unit-results.yml) | 結果 | 2157 | 実行結果(最新: meta.last_run) |
| [test-unit.yml](test-unit.yml) | 定義(索引) | 0 | (meta.parts を参照) |
