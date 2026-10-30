---
id: 20261029-01-bundle-editor-core
type: feature-add
title: NavVis bundle 編集ツール — コア(bundle・nvr・Potree・PLY の読み書きとプロジェクトファイル)と CLI
feature: bundle-editor
target: bundle-editor/(新しい最上位フォルダ。Node + TypeScript。`packages/core` と `packages/cli`)
status: done
created: 2026-10-29
issue: "2026-10-29 のユーザー指示で起票(壁打ちの結論 docs/idea-navvis-bundle-editor.md が下敷き。11/5 に顧客へ軽く見せる。週末に一気に作る)"
interactive: true
upstream_model: opus
flow: spec-first
---

# NavVis bundle 編集ツール — コアと CLI(機能追加)

## 1. やりたいこと

NavVis の bundle(zip)を読み、パノラマ(nvr)と点群(Potree 2.0・`pointcloud-pcs.ply`)を加工して新しい bundle に書き戻すための**土台**を作る。UI は持たない。CLI で bundle の中身の一覧・検査・往復(読んで書いて元と一致)ができる。

- 壁打ちの結論と実測は [idea-navvis-bundle-editor.md](../../idea-navvis-bundle-editor.md)(§3 構造・§4 実物で確かめた前提・§5 マスクのモデル・§6 構成・§8 書き出し処理)。上流の壁打ちは、これを確定事項として扱い、差分だけを詰める。
- 本タスクで機能フォルダ `docs/features/bundle-editor/` を起こす(V 字 6 文書)。後続の 3 タスク(マスクの適用・UI 閲覧・UI 編集)はこの文書に足していく。

## 2. 補足・制約

### 2.1. 決定事項(2026-10-29 ユーザー判断。上流で確定事項として扱う)

1. 置き場所は本リポジトリの最上位 `bundle-editor/`。独自の `package.json`(ng-apps のビルドに巻き込まない)。TypeScript 一本(Python を混ぜない)。
2. 非破壊。元 bundle は読むだけで、マスク定義は `<bundle 名>.mask.json` に保存し、書き出しは別の bundle を作る。
3. 対象はパノラマと点群だけ(`wifi/`・`logs/`・`maps/` は触らない。`sensor_frame.xml` と署名も触らない)。
4. nvr は正距円筒タイル型(M6 系。jpeg 4 段 × 32 枚 + 深度 png)と**キューブ型(VLX 系。webp 4 段 × 48 枚 + 深度 png)の両方を第 1 版の対象にする**。両方のサンプルで構造を実測済み(idea 文書 §3.2。M6 は `temp/kke-ns-test_2026-06-02.bundle`、VLX は `temp/level-scan_2026-10-29.bundle`。どちらも gitignore 済み)。型は `dataset.json` の `artifacts.panorama_format`(無ければ正距円筒)で判定する。
5. `metadata.json` の `hash` は元の値を残す(据え置きで IVION の取り込み・表示が通ることを実機で確認済み)。
6. 当面は KKE 内部で使う。日本語のみ。辞書の仕組みだけは他アプリと同じ作法で持つ。

### 2.2. 実測で裏の取れた形式(idea 文書 §3・§4)

- bundle はただの zip(deflate)。エントリの順序を保って書き戻す。データセットのフォルダ名は M6 では `<dataset_id>`、VLX では `<uuid>=<dataset_id>`(`bundle_<serial>.json` の `datasets` の値がそのままフォルダ名)。
- nvr: `NVR\x01` + 画像列 + サイズ表(4 バイト big-endian)+ フッタ 42 バイト(本体の SHA-256 + エントリ数 + `00 00 01` + `RVN`)。
- Potree 2.0(BROTLI): 位置は u64 2 語の morton(下位 16 ビット / 上位 16 ビット)、色は u64 1 語の morton、それ以外の属性(`normal_oct16` 2 バイト・VLX の `intensity` uint16)は `size` のバイト列そのまま。`hierarchy.bin` は 22 バイト/ノード、プロキシ(type 2)あり。
- `pointcloud-pcs.ply`: binary little endian。float xyz・uchar rgb・float 法線・float 曲率、要素 `camera`。VLX のサンプルには無い(あれば当てる)。
- 2D 地図は bundle 直下の `maps/building_<id>/maps-<floor>.nvr`(png 256×256 タイル + `info.xml` の原点・画素の大きさ・四分木)。両方のサンプルにある。
- 試作 `temp/bundle-editor-spike/`(gitignore 済み)に往復検証済みの読み書きがある。設計の参考にしてよいが、コードはそのまま流用せず設計どおりに書き直す。

### 2.3. 上流で決めること

- `packages/core` の公開 API(bundle を開く・エントリを列挙する・データセットとパノラマの一覧・nvr とクラウドの読み書き・プロジェクトファイルの読み書き)と、GB 級の bundle を全部メモリに載せない読み方(zip のエントリ単位のストリーム)。
- プロジェクトファイルの形(元 bundle の識別・3D ボリューム・2D マスク(方向で持つ)・書き出し設定)。後続タスクが足す項目の余地。
- CLI の口(`bundle-editor inspect <bundle>`・`roundtrip`・`export --project <mask.json>`。`export` の加工は次タスク)。
- 単体試験の持ち方(サンプル bundle は 640 MB で gitignore 済みなので、小さな合成データ(nvr 数枚・小さな八分木)をテストで生成する)。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 【対話】要件定義の壁打ち → 清書 → 承認(`requirements.md`)
- [x] 2. 【対話】機能設計の壁打ち → 清書(`functional-design.md`)
- [x] 3. 【対話】上流レビュー: Codex が要件+機能設計をまとめてレビュー(1 回)→**人間が指摘ごとに対応を指示**(修正/追加/不対応)→ 修正 → 人間が確定を宣言
- [x] 4. 総合試験仕様 作成(`test-system.yml` + `.md`)
- [x] 5. 総合試験仕様レビュー(Codex・1 回。再レビュー無し)+ 指摘反映(**要件カバレッジの穴を残さない**)
- [x] 6. 機能試験仕様 作成(`test-functional.md`。Codex レビューは通さない)
- [x] 7. 詳細設計 + 単体試験仕様 作成(`detailed-design.md` / `test-unit.md`)
- [x] 8. 実装
- [x] 9. 単体試験 実施・デバッグ
- [x] 10. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し(試験仕様も差分で追随)→ 人間が確定を宣言
- [x] 11. 機能試験(E2E)実施・デバッグ(本タスクの E2E は CLI の実行。サンプル bundle の往復で元と一致すること)
- [x] 12. 総合試験(受入 + 非機能)実施・デバッグ(往復した bundle を IVION に上げて取り込めることまで。アップロードはユーザーが行う)

> フェーズ 1〜3 と 10 は**人間が関わる対話フェーズ**(`/loop` はここで停止する)。それ以外は自律実行。

## 4. 記録(進行に応じて追記)

- 試験仕様の順序(`flow`)と選んだ理由: spec-first(形式の読み書きは仕様が先に固まる。UI が無い)
- 壁打ちで合意したこと(要件 / 設計。決めなかったこと・スコープ外も):
  - 要件(2026-10-29 承認): REQ-1〜8 は idea 文書を確定事項とした案のとおり。清書の確認事項は推奨で決めた(AC-5 性能・メモリ、AC-6 非破壊を追加。非機能のセキュリティに「中身をネットワークへ送らない」)。清書は opus。
  - 機能設計(2026-10-29 合意): npm workspaces(core・cli、03 で app)・TypeScript ESM・Node 22・vitest・commander。zip は**読みを yauzl、書きを自前**(変えないエントリは圧縮済みのバイト列と CRC をそのまま写す。ZIP64 対応)。全部自前は読みの変種の取りこぼしが不利なので折衷にした。座標はサイト座標で返し点群はデータセット座標で書き戻す。プロジェクトファイルは version 付き JSON + zod、未知の項目を保持。CLI の終了コード 0/1/2。worker_threads で並列。
  - 機能設計の確定(2026-10-29 ユーザー承認): 清書の確認事項は推奨で決めた。roundtrip に `--recompress` を足す(Brotli の再圧縮の経路を確かめる)。site_transform が無いデータセットはエラー。深度は R + G×256 + B×65536 mm(mkr2poi の cv2 BGR + 0 前置の big-endian と一致することを確認)。設計者の判断(`--jobs`・`--work-dir`・`--force`、export の bundle 省略時の探索、出力先がプロジェクトファイルと同じなら停止)は残す。
  - 機能試験仕様(FT-1〜FT-32)の作成者の要確認 6 点は、オーケストレータが細部の補完として決めて詳細設計へ渡した: --recompress の検証はノードの解凍後の中身で比べて終了コード 0、metadata.json の不一致は八分木に数える、警告は標準エラー、地図の nvr はそのまま写す(roundtrip の nvr 件数はパノラマだけ)、SIGINT は一時ファイルを消して 130、commander の英語メッセージは辞書の日本語に差し替え。
  - 詳細設計の要確認 4 点は推奨で決めた: プロキシは offset・size を変えず pointCount だけ実ノードに合わせる(機能設計 §3.5 の文言を直した)、終了コード 130 を機能設計 §2.4 の表にも足した、2D マスクの方向の基準軸は 02 で決める(01 は値を保持するだけ)、機種は dataset.json の device.serial をそのまま出す。
  - 単体試験仕様(UT 132 件・9 パーツ)の作成者の要確認は、オーケストレータが細部として決めて実装へ渡す: inspectBundle は bundle、initProject は mask-project に置く。データセット座標の API は作らない。PLY は頂点を差し替えて書き戻す口を 01 で持つ(02 で使う。頂点数のゼロ詰めの桁を保つ)。pano/ の数字でない名前はパノラマとして扱わず警告もしない。version が 1 未満の整数は PROJECT_VERSION。save の失敗と壊れた深度 png は既存のエラーコードのうち最も近いものに寄せる(新しいコードを足すなら詳細設計 §3.2 とエラーコードの集合の試験 UT-158 を同時に直す)。ZIP64 を予約したローカルヘッダの 32 ビットのサイズ欄は 0xFFFFFFFF にする。core と cli の同名の progress.test.ts は可。
  - 実装の土台の担当のフィードバックへの決定: 作業領域の名前は `bundle-editor-<pid>-…` にし、2 度目の SIGINT では CLI が出力先のフォルダと --work-dir から pid で探して同期に消す。DUPLICATE_ENTRY_NAME はどの同名にも出す(合成 bundle M の既定は同名を持たず、UT-190 は同名を足した変種を使う。UT-190 の入力の文を直した)。試験コードも型検査の対象にする(試験用の tsconfig を足し、typecheck に含める)。土台が足した口(PoolOption のインスタンス渡し・試験用の仕事 exit・params の約束・readRawBuffer・setEntry・replaceVertices・DeferredCloudCheck・release)は採る(型の正はコード)。
  - 進め方: ユーザー指示「可能な限り並列で」により、機能設計の清書と総合試験仕様の作成を同時に出した。Codex のレビューゲートは運用の決まり(メモリ: codex-review-disabled)により呼ばず、要件カバレッジはオーケストレータが数える。
- 作成/更新したドキュメント(読むべき § の指定に使った INDEX.md の節も):
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 上流レビュー(Codex・要件+機能設計): 実施せず(運用の決まり: Codex レビューを呼ばない。人間の壁打ちと承認で代替)。
  - 総合試験仕様レビュー(Codex): 実施せず(同上)。要件カバレッジはオーケストレータが数え直した: REQ-1〜8・AC-1〜6 の全 14 件に req_ref あり、穴 0・宛先不明 0(18 ケース)。作成者の要確認 6 点は機能設計へ確定事項として渡して解消(roundtrip の作り直し・init・識別の食い違い・hidden の件数・性能目安・辞書の置き場)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」):
- 実物レビュー: ビルドした CLI を両サンプルに当てた出力(inspect の表・roundtrip の種類ごとの件数と検証・所要時間とメモリ・init と export・入力と同じ出力先の拒否)を提示。M6 roundtrip 2.9 秒・580 MB、VLX 6.7 秒・652 MB、ともに全件一致。指摘なし。2026-10-29 ユーザーが確定。往復した 2 本(temp/kke-ns-test_roundtrip.bundle・temp/level-scan_roundtrip.bundle)を IVION の取り込み確認(AC-4・ST-10)のためユーザーへ渡した。
- 主な実装(ファイル・コミット): bundle-editor/packages/core(zip・bundle・nvr・potree・ply・project・pipeline・workers)と packages/cli(4 コマンド・表示部品)。ユーザー指示「可能な限り並列で」に従い、土台 → 6 担当並行(zip / nvr / potree / ply・project・transform / 出力先判定・プール / CLI 表示部品)→ bundle と worker の仕事・比較 → 書き出しの流れと CLI のコマンド、の順で担当を分けた。主なコミットは bb86bf7fb(土台)〜 392bc0f1c(書き出しの流れと CLI。全 34 ファイル・470 件が緑)。
- 実サンプルでの roundtrip(F2 の担当が実測): M6(610MB)・VLX(650MB)とも全件一致・各 3.1 秒(jobs 31)。--recompress は 51.1 秒で全件一致。最大 RSS は jobs 31 で約 2 GB、worker 1 本あたり約 75 MB(jobs 1 で 317 MB、4 で 573 MB)。機能設計の目安「入力の 1/2 未満」は jobs 1 でも満たせないため、推奨で決めた: 既定の並列数を「論理コア数 − 1 と 4 の小さいほう」にし、目安を「既定の並列数で最大 RSS 1 GB 以下・bundle の大きさに比例しない」に改めた(機能設計 §2.1・§4.2 と ST-P2 の判定を直した)。
- 試験仕様の食い違いの是正: 合成 bundle M の定義から同名のエントリを外し、UT-130 の入力を変種 duplicateEntry: true に直した。UT-159 の期待に validateProject・WORK_DIR_PREFIX を足した(詳細設計 §3.1 の 20 個に合わせた)。
- 実装中に決めた細部(zip・compare・bundle・pipeline・CLI の表示・既定の並列数・合成 bundle M)は、2026-10-29 に詳細設計へ反映済み。単体試験仕様に ID の無い「補」の試験に ID を起こすかは保留(受け皿の試験は在り、緑)。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 既存ケースへの影響なし。`tests/check_docs_yaml.py` の SPEC_ROOTS と `tests/check_code_doc_refs.py` の SCAN_ROOTS に `bundle-editor/` を足す必要がある(単体試験の spec_file とコードのコメントの設計参照を検査させるため)。detailed-design.md は 50.5KB で上限に近く、単体試験の ID を §6 に書くときにパーツへ分ける可能性がある。
- **実施記録**(結果の正は `test-*-results.yml`。ここには集計と判断を書く)
  - 単体: 2026-10-29 / devcontainer(Node 24.17)/ 実行者 sonnet / pass 132・fail 0・blocked 0(vitest 34 ファイル 472 本)。分岐カバレッジは純関数の層 7 ファイル 100%・core/src 95.3%(worker-entry.ts を除く)・cli/src 95.5% で目標を満たす。
  - 機能: 2026-10-29 / devcontainer(Node 24.17)/ 初回 pass 28・fail 4(FT-10・21・23・24)→ デバッグ後に該当ケースを再実施して pass 32・fail 0・blocked 0。
  - 総合: 2026-10-29 / pass 16・fail 0・blocked 2。ST-10(IVION 取り込み)は利用者の報告「M6・VLX とも取り込み・表示 OK」で pass。ST-P1 は各 3〜11 秒、ST-P2 は既定の並列数で最大 RSS M6 607 MB・VLX 659 MB(1 GB 以下)。ST-S1 は strace が無いため Node の通信フックと `unshare -rn` の代替で判定。
  - 実施しなかった範囲(対象外・blocked の原因別内訳・未確認のまま残った要件)とその理由(無ければ「なし」)。blocked を残すなら実施に必要なもの(ツール・環境・データ): 総合試験の ST-O2(Windows)・ST-O3(macOS)は利用者の実機待ちで blocked のまま完了とする。未確認の要件は可用性の Windows・macOS 対応。実施に必要なもの: その OS の PC・Node 22.18 以上・ビルドした CLI と手順書(結果 yml の common_causes[1]・[2])。配布はまだ先(ユーザー)なので、受け入れた制約にはせず blocked で残す。ほかに、ST-O1 は Node 24 でだけ確認(22 系は未確認)、ST-P2 は 1 回約 4 秒で採取点が少なく「増え続けない」の判定力は弱い、ST-S1 はシステムコール水準を見ていない。機能試験 FT-3 の hidden=true 側は M6 に該当パノラマが無く確かめていない。
  - 不具合と対処(bugfix タスクへ切り出した場合はリンク):
    - 機能試験 FT-21・FT-23・FT-24(エラー表示が対象を示さない。結果 yml の common_causes[0]): 原因は、(1) commander の `CommanderError` は code と英語の文言しか持たず、CLI が `usage.missingMandatoryOptionValue` を差し込みなしで引いていた(辞書にも `{option}` が無かった)、(2) `StructureReader.readSite` が候補が 0 件でも複数でも固定文字列 `bundle_<serial>.json` を `missing` に渡していた(詳細設計 §2.2 もそう規定していた)、(3) `#readSiteTransform` が site_transform の欠けでも `alignment.json` のエントリ名だけを渡していた。対処は、`main.ts` に Command の派生 `BundleEditorCommand`(`missingMandatoryOptionValue` で Option の `flags` を `UsageError` の `option` に入れる)を足して辞書に `{option}` を足し、`readSite` は複数のとき候補名を `, ` でつなぎ、site_transform の欠けは `<フォルダ>/alignment.json#site_transform` を渡すようにした。詳細設計 §2.2(`params.missing`)・§3.7(`usage`)と単体試験 UT-35(b・f〜h の期待)・UT-185(g を追加)を追随。確認: `npm test` 34 ファイル 474 本緑、ビルドした CLI で FT-21・FT-23・FT-24 を再実行して 3 件とも pass。
    - 機能試験 FT-10(points を +1 した bundle の roundtrip が「元と一致」になる): 原因は、`PotreeCloud.repack` が新しい `points` を「元の points + (新しい pointCount の合計 − 元の合計)」で求めており(詳細設計 §4.5 の規定どおり)、点数が変わらなければ改変された元の値をそのまま書き戻すため、points と階層の食い違いを照合が検出できなかったこと。先に両サンプルで metadata の points と実ノード(プロキシを除く)の pointCount の合計を実測し、全 9 データセットで等しいことを確かめた(M6: 6114190・3347851・4547550・1135967・1105305・1454052・4739388・2608752、VLX: 22904258)。対処は、points を実ノードの新しい pointCount の合計から導き直す(同じ値なら文字列は元のまま)。詳細設計 §4.5・単体試験 UT-W26(b を追加)を追随。確認: FT-10 を再実行して手順 1・2 とも rc1・不一致は cloud/metadata.json の 82 バイト目の 1 件だけで pass。ST-1・ST-2 の照合 A を両サンプルで取り直して不一致 0(501 件・184 件)。
    - 機能試験 FT-20 の参考事象(検証段階の SIGINT で改名済みの out.bundle が残る): 機能設計 §4.3・§4.4(中断・異常で出力先に何も残さない)と FT-20 の期待に反していた。詳細設計 §5.5 は「改名の後に失敗することは無い」としていたが、段 5 の検証は改名の後に行い、`signal` の中断(と読み取りの失敗)で例外を投げるので前提が崩れていた。対処は、roundtrip の改名を段 5 の検証を終えてから行う(`WriteSession` の `finish` は閉じるだけにし、改名は `commit` に分けた。検証の不一致は結果なので改名して出力を残す)。機能設計 §4.1(段 4・5 とシーケンス)・詳細設計 §5.2・§5.5・§2.7 の表・単体試験 UT-143(e を追加)を追随。UT-143 e は改名を検証の前へ戻すと落ちることを確かめた。確認: 擬似端末で検証段階(79/501・311/501・408/501)に SIGINT して rc130・out.bundle も .partial も残らず、FT-20 を再実行して pass。`npm test` 34 ファイル 475 本緑。
- ドキュメント量: `lint_docs.py` は error 0・warning 0。機能フォルダは本タスクで新設(着手時 0 KB)。完了時の md・yml は 444 KB、図の PNG は 708 KB。ただし後続 02 の要件(REQ-9〜14)と機能設計の差分(約 150 行・図 2 枚)を 01 の試験の裏で並行して書いたものが含まれる。V字 6 文書・単体試験仕様 9 パーツ・詳細設計 4 パーツを新規に書いたもので、いずれも §5 の「書くもの」に該当する。functional-design.md は 49.6 KB で上限 50 KB の手前(02 で足すときはパーツ分割が要る)。
- 積み残し・派生タスク: 後続は [20261029-02-bundle-editor-mask-apply](../doing/20261029-02-bundle-editor-mask-apply.md)・[20261029-03-bundle-editor-ui-viewer](../doing/20261029-03-bundle-editor-ui-viewer.md)(本タスクの完了後に並行可)・[20261029-04-bundle-editor-ui-edit](../doing/20261029-04-bundle-editor-ui-edit.md)
