---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-12-04
---

# 単体試験仕様書 — NavVis bundle 編集ツール

> V字の下段(詳細設計)に対応する試験。**プログラム的に試験する**。対象: [`detailed-design.md`](detailed-design.md)。

## 1. テストケース

**ケースの正は [`test-unit.yml`](test-unit.yml) と `meta.parts` のパーツ([`test-unit/`](test-unit/))**(このファイルには書かない)。

- ブラックボックス(`type: blackbox`)とホワイトボックス網羅(`type: whitebox`)を YAML で管理する
- パーツは core のモジュールの境目(zip / bundle / nvr / potree / ply / project / pipeline / compare-pool)と cli、マスクの適用(mask-geometry / mask-plan / mask-pano / mask-cloud / mask-export)、core に足した口(app-core / app-edit-core / cli-edit)、階とサイト地図の読み手(app-reader / app-sitemap / app-floor-names)、塗りつぶしの色と点群の 4 つの処理(mask-fill-voxel)、点群の処理とプレビュー(app-cloud-process-preview)、垂直のボリューム(core-vertical-volume)、ボリュームごとの処理(per-volume-settings)、自由の点群マスク(app-free-volume)、Panoマスクの名前(app-mask-thumbnails)、2D マスクごとの処理(mask2d-process)、NVD(nvd)で分け、ケース ID はパーツごとの帯から採る(帯は `meta.parts` のコメント)。名前が `app-` で始まるパーツは、もとはデスクトップアプリのパーツで、統合の手順 5 でアプリを消したときに core と CLI のケースだけを残したもの(名前はそのまま。core のコードのコメントがパーツの名前を指すため)。app-floors には core の UT-1959 だけが残る
- 実行コマンド・フレームワーク・カバレッジ目標は YAML の `meta:` に、カバレッジ実測は結果ファイルの `meta.coverage_measured` に記録する
- 人間が観点を足すときは該当パーツに `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 実行結果は `test-unit-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/bundle-editor -o tests.xlsx`

## 2. 前提環境

- devcontainer(Linux)の Node 22。リポジトリの直下で `npm ci` した状態。ng-apps の `ng build lib` は要らない。
- 試験データはすべて `packages/core/test/synth/` の合成データで、試験の中で作る(詳細設計 §5.7)。サンプル bundle(`temp/` の gitignore 済みのもの)が無い clone でも全件が通ること(要件 AC-3。UT-160 が試験コードの参照を見る)。
- ファイルが要る試験は `os.tmpdir()` の下に試験ごとのフォルダを作り、試験の後で消す。リポジトリの中には何も書かない。
- ネットワークにも AWS にも触れない。
- マスクの適用の試験は sharp(詳細設計 §1.2。ビルド済みの libvips を同梱した optional 依存)が `npm ci` で入っていること。

## 3. 方針

- 網羅基準: 分岐網羅(C1)。分母に数える分岐とそれを受け持つケースは `meta.coverage_basis`、目標は `meta.coverage_target`。
- 層の分担: CLI の外から見える振る舞いは機能試験([test-functional.md](test-functional.md) §3)が、サンプル bundle での一致・件数・性能は総合試験が持つ。単体試験は CLI からは観測できない次のものを合成データで持つ: nvr のタイルへの段・面・行・列の割り当て(UT-52・UT-53)、深度の mm への換算(UT-58)、morton の符号化と復号(UT-70〜UT-72・UT-W20・UT-W21)、PLY の頂点ごとの値(UT-100・UT-101)、プロジェクトファイルの知らない項目の書き戻し(UT-111)、ZIP64(UT-13・UT-W1〜UT-W5)、同名のエントリ(UT-16・UT-34)。
- 独立した期待値: 合成の morton と zip は本体のコードを使わずに作り、morton には手で計算した固定のバイト列も持つ(詳細設計 §5.7)。本体の符号化と復号が同じ誤りを共有しても往復の試験だけが通ることを避けるため、往復のケースと固定値のケースを分けて置く。
- エラーコード 27 種と警告 14 種は、集合の完全一致(UT-158)と、それぞれを起こす入力のケースの両方で持つ。CLI の辞書の対応は UT-187 が見る。
- マスクの適用の層の分担: 機能試験(FT-33〜FT-51)はサンプル bundle での変わったタイル・点とレポートの一致を持つ。単体試験は機能試験が持たない細部を合成データで持つ: 方向と画素の式(UT-210〜UT-215)、柱と 2D マスクの境界(UT-216〜UT-222)、隠れの境目 τ と余裕の幅そのもの(UT-251・UT-254・UT-W77)、1 px の広げと変えるタイルの集合(UT-255・UT-256・UT-258)、継ぎ目の縁の画素の出どころ(UT-262)、mosaic の格子(UT-260)、σ と強さの上限 5 の換算(UT-259・UT-W78)、再符号化の品質の設定(UT-263)、平均色の整数の和と丸め(UT-283)、点群の候補の箱(UT-236・UT-W70)。
- 階とサイト地図の読み手の層の分担(詳細設計 §1.37・§2.9): 単体試験は core の `site/` の読み方と境目を合成 bundle で持つ: 階の並びと対応に使う hash(UT-453・UT-W121)、読めない `site_model.json`(UT-454)、地図の素材の yaml(UT-455)、四分木(UT-730・UT-731)、`info.xml`(UT-732・UT-733・UT-W241)、階との対応(UT-734・UT-W231)、階名の形(UT-1300)。表示と操作は SiteVantage の試験が持つ。
- 点群のプレビューの層の分担(詳細設計 §4.50・§4.51): 書き出しと同じ判定・色になることは、単体試験が合成 bundle の全候補ノードで書き出しの点の判定(`maskOctreeNode`)と点ごとに突き合わせて持つ(UT-1063)。ビューでの見え方と応答の速さは SiteVantage の試験が持つ。
- 編集の期待は試験が自分で作った差分で書く: 判定を変える入力(壁の向こうへ動かす・隠れの設定を変える・タイルを壊す)を対にして結果が変わることを見る。原文や import を辿る検査(UT-551)は、違反を仕込んだ一時フォルダにも当てて検査そのものが働くことを確かめる。
- 書き出しとマスクの処理のプロセス(詳細設計 §3.5.1・§3.5.2・§4.11.1): CLI の `--progress-json` と `mask-service` は、コマンドの関数を標準入出力の口を差し替えて呼び、mask-service の worker は主スレッドでつないで回す(cli-edit)。起こす側(SiteVantage)との結合・Windows で標準入力を閉じて止まること・malloc の環境変数が当たることは SiteVantage の試験と実物レビューが持つ。
- 塗りつぶしの色・点群の 4 つの処理(詳細設計 §2.6・§2.21・§4.17.1)の層の分担: 単体試験は、前の形の読み替えの全組み合わせ(UT-882。期待は migrate.ts を通さずに手で書いた表)、ボクセルの添字・鍵・色の表の丸めを試験が手で求めた値(UT-888〜UT-890)、同じボクセルの点が段・PLY・並列数によらず同じ色になること(UT-891)、VOXEL_LIMIT の境(UT-892。上限は定数を参照して小さく差し替える)、パノラマの平均色とプレビューのバイト一致(UT-896)を持つ。実物の部屋での見え方・強さの既定値の妥当さは実物レビューと総合試験が持つ。
- 画素の期待値は再符号化する前の RGB で比べる(jpeg・webp は非可逆で、符号化した後の画素は 1 値もずれずには決まらない)。再符号化は、その RGB を期待の設定で sharp に符号化したバイト列との一致で見る(UT-263)。
- 書き出しの流れは InlinePool で回し、worker_threads の受け渡し(エラーの運搬・異常終了・遅延起動・同じ結果)だけ ThreadPool で回す(UT-155・UT-W45・UT-W46)。
- メモリ(詳細設計 §4.19)は単体試験で RSS を測らない。対処の決めが当たっていること(入口の execve し直し UT-W58・worker の若い世代の上限 UT-W48・書き終えたバイト列の解放 UT-W93)を値で固定し、効き目(最大 RSS)は総合試験 ST-P4 が持つ。
- 対象モジュールと除外:
  - 除外 `workers/worker-entry.ts`: worker スレッドの中で動き、主スレッドのカバレッジ計測に乗らない。振る舞いは UT-155・UT-W45 が ThreadPool 越しに見る。
  - 除外 `test/synth/`: 試験の道具。
- 未到達分岐と理由: 実データで 4 GiB を超える zip は作らない。ZIP64 の判定とレコードの組み立ては値を渡す純関数で境界を通し(UT-W1〜UT-W4)、書きの経路は `zip64: 'always'` で通す(UT-13・UT-W5)。`auto` で実際に ZIP64 へ切り替わる経路(32 ビットを超える位置への書き込み)は単体試験では通らない。
- Windows・macOS の大文字小文字と Unicode の正規化による同一パスの判定は、platform を差し替えて枝だけを通す(UT-W40)。実ファイルシステムでの確認は総合試験の他 OS の項目が持つ。

## 4. 最新の実施状況

結果の正は [`test-unit-results.yml`](test-unit-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: 2026-10-31(結果ファイル 723 件中 合格 723 / 不合格 0 / 実施不能 0 / 未実施 0。マーカーの色とパノラマの番号の対象 24 件新設+UT-757・825・828 再実行が pass。絞った 12 ファイル 80 本合格。dataset-style.ts・number-labels.ts は分岐 100%、dataset-style.service.ts は 96.15%)
- 実施したタスク: [20261031-bundle-editor-pano-number-labels](../../tasks/done/20261031-bundle-editor-pano-number-labels.md)
- 統合の手順 5(2026-12-04)でアプリのケース 889 件とその結果を消した(上の件数は消す前のもの)。残るのは core と CLI の 377 件で、結果ファイルの行は 374 件(手順 3 で足した UT-2079〜UT-2081 は行が無い)。

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
