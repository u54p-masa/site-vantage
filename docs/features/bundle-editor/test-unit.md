---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-10-31
---

# 単体試験仕様書 — NavVis bundle 編集ツール

> V字の下段(詳細設計)に対応する試験。**プログラム的に試験する**。対象: [`detailed-design.md`](detailed-design.md)。

## 1. テストケース

**ケースの正は [`test-unit.yml`](test-unit.yml) と `meta.parts` のパーツ([`test-unit/`](test-unit/))**(このファイルには書かない)。

- ブラックボックス(`type: blackbox`)とホワイトボックス網羅(`type: whitebox`)を YAML で管理する
- パーツは core のモジュールの境目(zip / bundle / nvr / potree / ply / project / pipeline / compare-pool)と cli、マスクの適用(mask-geometry / mask-plan / mask-pano / mask-cloud / mask-export)、デスクトップアプリ(app-core / app-shared / app-reader / app-renderer / app-sitemap / app-floors / app-main)、点群表示のカメラ・投影・クロップと点群の読み込み(app-cloud-camera / app-cloud-view / app-cloud-crop / app-cloud-lod / app-cloud-quality)、アプリの編集(app-edit-core / cli-edit / app-edit-process / app-edit-helper / app-edit / app-edit-ports / app-edit-branches / app-edit-draft)、配布物(app-package)、ぼかしの設定と塗りつぶしの色(mask-fill-voxel / app-blur-settings)、点群表示のボリュームの見え方(app-volume-occlusion)、データセットごとの点群の表示(app-cloud-dataset-visibility)、データセットとパノラマの一覧(app-dataset-list)、点群の点の色の選び方(app-cloud-color-mode)、点群の処理の切り替えとプレビュー(app-cloud-process-preview)、垂直のボリューム(core-vertical-volume / app-vertical-volume)、道具の行と右下の欄の置き方(app-toolbar-layout)、2D マスクごとの処理(mask2d-process)、点群表示と 2D 地図の背景色(app-view-background)で分け、ケース ID はパーツごとの帯から採る(帯は `meta.parts` のコメント。app-edit-ports と app-edit-branches は app-edit の帯を共有する)
- 実行コマンド・フレームワーク・カバレッジ目標は YAML の `meta:` に、カバレッジ実測は結果ファイルの `meta.coverage_measured` に記録する
- 人間が観点を足すときは該当パーツに `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 実行結果は `test-unit-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/bundle-editor -o tests.xlsx`

## 2. 前提環境

- devcontainer(Linux)の Node 22。リポジトリの直下で `npm ci` した状態。ng-apps の `ng build lib` は要らない。
- 試験データはすべて `packages/core/test/synth/` の合成データで、試験の中で作る(詳細設計 §5.7)。サンプル bundle(`temp/` の gitignore 済みのもの)が無い clone でも全件が通ること(要件 AC-3。UT-160 が試験コードの参照を見る)。
- ファイルが要る試験は `os.tmpdir()` の下に試験ごとのフォルダを作り、試験の後で消す。リポジトリの中には何も書かない。
- ネットワークにも AWS にも触れない。
- マスクの適用の試験は sharp(詳細設計 §1.2。ビルド済みの libvips を同梱した optional 依存)が `npm ci` で入っていること。
- アプリの試験は Electron もディスプレイも使わない(`xvfb-run` は要らない)。メインと preload は `electron` のモジュールを試験の中で偽物に差し替え、読み取りプロセスの口は Node の `MessageChannel` でつなぐ。合成データは `packages/bundle-editor-app/test/synth/`(詳細設計 §5.18)と core の `test/synth` で、サンプル bundle は使わない(UT-160 が見る)。

## 3. 方針

- 網羅基準: 分岐網羅(C1)。分母に数える分岐とそれを受け持つケースは `meta.coverage_basis`、目標は `meta.coverage_target`。
- 層の分担: CLI の外から見える振る舞いは機能試験([test-functional.md](test-functional.md) §3)が、サンプル bundle での一致・件数・性能は総合試験が持つ。単体試験は CLI からは観測できない次のものを合成データで持つ: nvr のタイルへの段・面・行・列の割り当て(UT-52・UT-53)、深度の mm への換算(UT-58)、morton の符号化と復号(UT-70〜UT-72・UT-W20・UT-W21)、PLY の頂点ごとの値(UT-100・UT-101)、プロジェクトファイルの知らない項目の書き戻し(UT-111)、ZIP64(UT-13・UT-W1〜UT-W5)、同名のエントリ(UT-16・UT-34)。
- 独立した期待値: 合成の morton と zip は本体のコードを使わずに作り、morton には手で計算した固定のバイト列も持つ(詳細設計 §5.7)。本体の符号化と復号が同じ誤りを共有しても往復の試験だけが通ることを避けるため、往復のケースと固定値のケースを分けて置く。
- エラーコード 27 種と警告 14 種は、集合の完全一致(UT-158)と、それぞれを起こす入力のケースの両方で持つ。CLI の辞書の対応は UT-187 が見る。
- マスクの適用の層の分担: 機能試験(FT-33〜FT-51)はサンプル bundle での変わったタイル・点とレポートの一致を持つ。単体試験は機能試験が持たない細部を合成データで持つ: 方向と画素の式(UT-210〜UT-215)、柱と 2D マスクの境界(UT-216〜UT-222)、隠れの境目 τ と余裕の幅そのもの(UT-251・UT-254・UT-W77)、1 px の広げと変えるタイルの集合(UT-255・UT-256・UT-258)、継ぎ目の縁の画素の出どころ(UT-262)、mosaic の格子(UT-260)、σ と強さの上限 5 の換算(UT-259・UT-W78)、再符号化の品質の設定(UT-263)、平均色の整数の和と丸め(UT-283)、点群の候補の箱(UT-236・UT-W70)。
- アプリ(閲覧)の層の分担: 単体試験は画面を持たない判定だけを持つ(機能設計 §4.16)。描画そのもの(球・立方体・点・地図の見た目、フェード)と、段の差し替えや LOD の間引きの時機、性能(最初の表示 30 秒・地点の切り替え 2 秒)は機能試験と実物レビュー・総合試験に任せる。単体で持つのは、方向と画素の式と区画(UT-420〜UT-425)、階とマーカーの候補の境目(10 m・下端を含み上端を含まない。UT-427〜UT-430)、サイト地図の四分木の読み方・タイルの置き方・段の選び方・描くタイル(UT-730〜UT-741)、階名でまとめる判定とその名の階すべてへの絞り込み(UT-1300〜UT-1310)、アダプティブの点の大きさの下限・上限(UT-760)、隠れの境目 0.3 m と深度が読めないとき(UT-458・UT-459)、LOD の 100 px と上限ちょうど(UT-490・UT-491)、2D 地図の座標の合成(UT-495)、画角 30〜100°・上下 ±85°・点数の上限の選び口(UT-498・UT-499)、優先度の列と取り消し(UT-460〜UT-462)、プロジェクトを自動で開く条件と未保存の印(UT-468・UT-500〜UT-502)、安全の設定と試験用の口の有効条件(UT-520〜UT-529)、辞書の合成(UT-536〜UT-538)。
- 点群表示のカメラ・投影・クロップの層の分担(詳細設計 §1.13): 単体試験は `cloud-camera.ts`・`cloud-gesture.ts`・`cloud-preset.ts`・`cloud-hop.ts`・`crop-box.ts` の純関数の量と境界(1 px の長さ・0.01 m/px・5 倍・deltaY ÷ 80・FOV 20°〜100°・±89.99°・100 ms と 750 ms・3 px と 5 px・±45° と 0.3 m・0.995・面の丸 10 px と円弧・軸の線 6 px)と、ボタン × 修飾キー × カメラの割り当てとキーを受ける条件の全組み合わせの表(UT-780・UT-792)を持つ。期待値は本体の式を通さず、試験が手で解いた位置・角度で持つ。操作の感触と IVION との一致(オービットの向きなど)・箱とハンドルの見た目は実物レビューと機能試験が持つ。
- パノラマの正距円筒の表示の層の分担(詳細設計 §1.15・§5.36): 単体試験は `equirect-plane.ts` の量と境界(1〜16 倍・Yc の止まり・窓・読む段の境・継ぎ目の写し)、区画の外接の全区画の値(UT-863〜UT-865)、シェーダの区画の判定を同じ式の純関数の写しで(UT-866〜UT-868)、続けて読む経度と短い方の弧の対(UT-869〜UT-872)を持つ。描いた見た目(区画の隙間・枠の見え方)と操作の感触・メモリの量は実物レビューと機能試験が持つ。
- 点群のプレビューの層の分担(詳細設計 §4.50〜§4.53): 書き出しと同じ判定・色になることは、単体試験が合成 bundle の全候補ノードで書き出しの点の判定(`maskOctreeNode`)と点ごとに突き合わせて持つ(UT-1063)。ビューでの見え方と応答の速さは実物レビューと機能試験が持つ。
- アプリの方向と画素の期待値は shared/pano-geometry.ts を通さず、core の UT-210・UT-211 と同じ手で決めた値で持つ(式を 2 か所に持つので、食い違いを両方の試験で捉える。詳細設計 §7)。
- アプリ(編集)の層の分担: 単体試験は画面を持たない判定(値の操作と丸め・下限、履歴と未保存の印、置く・ハンドルの式、一覧と移り方、書き出しのダイアログの値、重ね表示・数え上げ・プレビューの要求の時機と世代、書き出しのホストの状態遷移と後片付け、置いている途中の図形とハンドルの見た目の表・値の札)と、描画のクラスのうち置いている途中の図形・ハンドル・案内の円の材質(透明の組で深度を見ない。UT-715)と、core の 3 段の口が書き出しと同じ結果を出すこと(UT-555〜UT-558。期待は同じ入力の nvrMask の結果と照らす)を持つ。描画の見た目・追従の滑らかさ・性能と、重ね表示の範囲と書き出しのぼかしの範囲の一致(AC-23)・写る枚数とレポートの一致(AC-24)のサンプルでの確認は機能試験・総合試験・実物レビューが持つ。
- 編集の期待は試験が自分で作った差分で書く: 判定を変える入力(壁の向こうへ動かす・隠れの設定を変える・タイルを壊す)を対にして結果が変わることを見る。原文や import を辿る検査(UT-432・UT-551)は、違反を仕込んだ一時フォルダにも当てて検査そのものが働くことを確かめる。
- 書き出しとマスクの処理のプロセス(詳細設計 §3.15): CLI 側の `--progress-json` と `mask-service` は、コマンドの関数を標準入出力の口を差し替えて呼び、mask-service の worker は主スレッドでつないで回す(cli-edit)。アプリ側の `ExportHost`・`MaskServiceHost` は `spawn` を、`NodeLocator` は環境変数・ファイルの有無・`--version` の起こし方を偽物にして、起こす引数・終わりの判定・中止・後片付け・起こし直し・送り直しを見る(app-edit-process・app-edit-helper)。両側の食い違いは、CLI の行の書き手の出力をアプリの読み手に通す(UT-581)・CLI の `removeLeftoversSync` とアプリの後片付けを同じ配置に当てる(UT-580)ことで捉える。実物の CLI を起こす結合・Windows で標準入力を閉じて止まること・malloc の環境変数が当たることは機能試験と実物レビューが持つ。
- 配布物(詳細設計 §5.29)の層の分担: 単体試験は組み立ての部品を、fetch・npm・git・7za・時計を偽物にし、合成した木とバイト列(PE のヘッダ・書庫の写し・ロック)で持つ。出力の確かめ(UT-687・UT-688)は正しい木で外れ 0 と、箇条を 1 つずつ壊した木でその箇条だけが外れることの対で書く。実際に electron-builder で exe を組み立てること・取得と照合の実物・`release/` への出力は機能試験が、展開して起こすことと Node の無い PC での動作は総合試験(Windows の実機)が持つ。
- ぼかしの設定と塗りつぶしの色・点群の 4 つの処理(詳細設計 §2.6・§4.17.1・§2.19)の層の分担: 単体試験は、前の形の読み替えの全組み合わせ(UT-882。期待は migrate.ts を通さずに手で書いた表)、ボクセルの添字・鍵・色の表の丸めを試験が手で求めた値(UT-888〜UT-890)、同じボクセルの点が段・PLY・並列数によらず同じ色になること(UT-891)、VOXEL_LIMIT の境(UT-892。上限は定数を参照して小さく差し替える)、パノラマの平均色とプレビューのバイト一致(UT-896)、書き出し設定の書き込みの規則(UT-904〜UT-906)を持つ。実物の部屋での見え方・強さの既定値の妥当さ・道具の行のスライダーを隠すしきい値の値は実物レビューと機能試験が持つ(単体はしきい値を定数として参照し、値を書かない)。
- 画素の期待値は再符号化する前の RGB で比べる(jpeg・webp は非可逆で、符号化した後の画素は 1 値もずれずには決まらない)。再符号化は、その RGB を期待の設定で sharp に符号化したバイト列との一致で見る(UT-263)。
- 書き出しの流れは InlinePool で回し、worker_threads の受け渡し(エラーの運搬・異常終了・遅延起動・同じ結果)だけ ThreadPool で回す(UT-155・UT-W45・UT-W46)。
- メモリ(詳細設計 §4.19)は単体試験で RSS を測らない。対処の決めが当たっていること(入口の execve し直し UT-W58・worker の若い世代の上限 UT-W48・書き終えたバイト列の解放 UT-W93)を値で固定し、効き目(最大 RSS)は総合試験 ST-P4 が持つ。
- 対象モジュールと除外:
  - 除外 `workers/worker-entry.ts`: worker スレッドの中で動き、主スレッドのカバレッジ計測に乗らない。振る舞いは UT-155・UT-W45 が ThreadPool 越しに見る。
  - 除外 `test/synth/`: 試験の道具。
  - 除外(アプリ)`renderer/app/` の部品、`view/`・`map/` の描画のクラス、`reader/reader-entry.ts`・`main/main.ts` の配線、`e2e/`: 画面と Electron の配線で、機能試験が持つ。
  - 除外(アプリ)`reader/top-view-worker.ts`: worker スレッドの入口で主スレッドの計測に乗らない。受け渡しは UT-2019〜UT-2021 が偽の spawn で見る。
  - 除外(配布物)`scripts/package-win.ts`: 部品を順に呼ぶ配線だけ(詳細設計 §1.11)。判定は `scripts/package/` の部品と入口から切り出した読み方 `scripts/package/options.ts`(UT-695)で持つ。
- 未到達分岐と理由: 実データで 4 GiB を超える zip は作らない。ZIP64 の判定とレコードの組み立ては値を渡す純関数で境界を通し(UT-W1〜UT-W4)、書きの経路は `zip64: 'always'` で通す(UT-13・UT-W5)。`auto` で実際に ZIP64 へ切り替わる経路(32 ビットを超える位置への書き込み)は単体試験では通らない。
- Windows・macOS の大文字小文字と Unicode の正規化による同一パスの判定は、platform を差し替えて枝だけを通す(UT-W40)。実ファイルシステムでの確認は総合試験の他 OS の項目が持つ。

## 4. 最新の実施状況

結果の正は [`test-unit-results.yml`](test-unit-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: 2026-10-31(結果ファイル 723 件中 合格 723 / 不合格 0 / 実施不能 0 / 未実施 0。マーカーの色とパノラマの番号の対象 24 件新設+UT-757・825・828 再実行が pass。絞った 12 ファイル 80 本合格。dataset-style.ts・number-labels.ts は分岐 100%、dataset-style.service.ts は 96.15%)
- 実施したタスク: [20261031-bundle-editor-pano-number-labels](../../tasks/done/20261031-bundle-editor-pano-number-labels.md)

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
