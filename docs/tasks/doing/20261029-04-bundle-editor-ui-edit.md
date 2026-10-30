---
id: 20261029-04-bundle-editor-ui-edit
type: feature-modify
title: NavVis bundle 編集ツール — UI の編集(3D ボリュームと 2D マスクの配置・マスクの一覧と属性・プロジェクトの保存と書き出し)
feature: bundle-editor
target: bundle-editor/packages/app(編集の UI)と packages/core(適用の呼び出し)
status: doing
created: 2026-10-29
issue: "2026-10-29 のユーザー指示で起票。20261029-02(適用)と 20261029-03(閲覧)の後続。これが終わると利用者が使える"
interactive: true
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — UI の編集(改修)

## 1. やりたいこと

閲覧の UI の上に、マスクを置く・直す・一覧する操作と、プロジェクトの保存・書き出しを載せる。これで利用者が bundle を開いてから書き出すまでを UI だけで行える。

- 壁打ちの結論と UI 案は [idea-navvis-bundle-editor.md](../../idea-navvis-bundle-editor.md) §5(マスクのモデル)・§7(UI 案 §7.2〜§7.5)。
- 前提のタスク: [20261029-02-bundle-editor-mask-apply](../doing/20261029-02-bundle-editor-mask-apply.md)・[20261029-03-bundle-editor-ui-viewer](../doing/20261029-03-bundle-editor-ui-viewer.md)。

## 2. 補足・制約

### 2.1. 決定事項(2026-10-29 ユーザー指示)

1. 点群モードで 3D ボリュームを置く: 底面の多角形(クリックで頂点)か矩形 + 上下の高さのハンドル。置き方は点群削除ボリューム機能(pointcloud-hide-volume)の UI を写す。選択中はボリューム内の点を強調できる。
2. パノラマモードで 2D マスクを置く: 矩形(ドラッグ)か多角形(クリック)。頂点のドラッグで直せる。3D ボリュームの投影は輪郭と半透明の塗りで重ね、深度で隠れる部分は薄く描く。
3. 右パネル: マスクの一覧(種類・処理・効く範囲。立体は「写るパノラマ N 枚」)と、選択中の属性(名前・処理の選択・高さ・写るパノラマの一覧。クリックでそのパノラマへ)。
4. 「保存」はプロジェクトファイル(`<bundle 名>.mask.json`)、「書き出し」は設定(ぼかしの方式と強さ、点群の色の置き換え方)を選んでから開始し、進捗を下に出す。書き出した bundle はこのツールで開き直して確認できる。
5. ぼかしのプレビュー(最高解像度の 1 枚だけ、書き出しと同じ処理)を ON/OFF できる。

### 2.2. 上流で決めること

- 立体の投影の計算を UI 側(three.js)と適用側(core)で共有する形(同じ式を 2 か所に書かない)。
- 編集の取り消し(Undo)の範囲。
- 未保存の変更があるときの閉じ方・開き直し。
- アプリから export を起こすプロセスの環境変数に `MALLOC_MMAP_THRESHOLD_=262144` を付ける(Linux)。付けないと VLX のマスク付き export が約 370 MB 増えて 1 GB を超える(20261029-02 の 219a3a96f からの申し送り。CLI は `reexecWithMallocEnv` で付けている。詳細設計 04-05-mask-apply.md §4.19)。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 【対話】要件定義の差分の壁打ち → 清書 → 承認(`requirements.md`)
- [x] 2. 【対話】機能設計の差分の壁打ち → 清書(`functional-design.md`)
- [x] 3. 【対話】上流レビュー(Codex・1 回)→ 人間が指摘ごとに対応を指示 → 修正 → 確定(Codex のレビューゲートは実施しない方針(2026-09-07)。ユーザー指示「可能な限り推奨で続けて」により推奨で確定)
- [x] 4. 詳細設計 + 単体試験仕様の差分 作成(`detailed-design.md` / `test-unit.md`)
- [ ] 5. 実装
- [ ] 6. 単体試験 実施・デバッグ
- [ ] 7. 【対話】実物レビュー: サンプル bundle で機器を囲い、文書をなぞり、書き出して開き直す一連を人間が確認 → 確定
- [x] 8. 総合試験仕様の差分 作成(`test-system.yml` + `.md`)
- [ ] 9. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映
- [x] 10. 機能試験仕様の差分 作成(`test-functional.md`)
- [ ] 11. 機能試験(E2E)実施・デバッグ
- [ ] 12. 総合試験(受入 + 非機能)実施・デバッグ(書き出した bundle を IVION に上げて確認。アップロードはユーザーが行う)

> 試験仕様は**このタスク内で必ず書き終える**(実装だけで完了にしない)。

## 4. 記録(進行に応じて追記)

- 試験仕様の順序(`flow`)と選んだ理由: impl-first(操作感が論点)
- 壁打ちで合意したこと(2026-10-30。ユーザー指示「可能な限り推奨で続けて」により §2.2 の論点と細部を推奨案で決めた):
  - 投影の計算の共有: コアの幾何(方向と画素・ボリュームの判定・視線の当たり・隠れ)をアプリから import し、アプリ側に同じ式を書かない。写るパノラマの数え上げとプレビューも同じコアの処理を呼ぶ(要件 §6.1、AC-23・AC-24・AC-30)。
  - Undo: マスクの追加・削除・頂点や高さの移動・属性の変更を 1 操作ずつ(ドラッグ 1 回 = 1 操作)。Ctrl+Z / Ctrl+Shift+Z。保存・書き出し・書き出し設定の変更・表示の切り替え・地点の移動は対象外。履歴はプロジェクトを開いている間だけで保存では消さず、保存時点に戻れば未保存の印を下ろす(REQ-30)。
  - 未保存のときに閉じる・別の bundle やプロジェクトを開く・新規作成: 保存する / 保存しない / キャンセル。開き直しでは隣の `<bundle 名>.mask.json` を読み込む(REQ-31)。
  - アプリから書き出すプロセスは Linux で `MALLOC_MMAP_THRESHOLD_=262144` を付ける(要件 §6.1)。非機能に「アプリからの書き出しも CLI と同じ時間・メモリの基準」を足した(AC-31)。
  - 書き出しは未保存なら先に保存してから行う(書き出した bundle とレポートを保存済みのプロジェクトファイルに対応させるため。REQ-32)。出力の既定は `<元の名前>_masked.bundle`、既存ファイルは上書きの確認。画面で選ぶ設定はぼかしの方式・強さと点群の色だけで、隠れの余裕はプロジェクトファイルの値(既定値)を使う。
  - 書き出し中は閲覧だけでき、編集・保存・開く・2 つめの書き出しは止める。中止・失敗では出力とレポートを残さない。終わった表示から書き出した bundle を開ける(REQ-33・REQ-34)。
  - ぼかしのプレビューは今のパノラマの最高解像度の段 1 枚だけ、マスク・設定の変更や地点の移動で作り直し、ファイルに書かない(REQ-35)。
  - 合意内容に無く補った細部: 置いている途中の Esc での取りやめ、自己交差・極を囲む形をその場で拒む、2D マスクに名前を持たせない、左の一覧の「マスクあり」の印(idea §7.3)、Delete キーでの削除、一覧の項目を選んだときの移り方は機能設計で決める。
- 作成/更新したドキュメント: `docs/features/bundle-editor/requirements.md`(§2 スコープ、REQ-25〜35、§4 非機能、AC-21〜33、§6.1 制約)、`functional-design.md`(目次)・`functional-design/05-app-edit-ui.md`(新規。§2.17〜§2.26 編集の道具とキー・置く・直す・重ね表示とプレビュー・一覧・属性・取り消し・未保存・書き出しの操作)・`functional-design/06-app-edit-flow.md`(新規。§3.15 幾何の口・§3.16 パノラマのマスクの分け方・§4.17〜§4.26 編集の構成・状態・重ね表示・数え上げ・プレビュー・書き出し・目安・異常系・非破壊・試験)・既存パーツの参照の追記(§1.1・§1.4・§2.6・§2.7・§2.14・§2.15・§4.13・§4.15・§5 の REQ-25〜35)、UI イメージ `ui/edit-cloud`・`ui/edit-pano`・`ui/export-dialog`(.drawio と .png)、構成図 `diagrams/bundle-editor-edit-processes`(.drawio と .png)、閲覧の画面図 2 枚の書き出しボタンと凡例の文言。詳細設計(フェーズ 4): `detailed-design/08-app-edit.md`(新規。§1.8〜§1.10 ファイル構成・幾何の入口・`shared/pano-geometry.ts` の置き換え、§2.11〜§2.12 編集の状態と結果の持ち方、§3.12〜§3.16 core の口・読み取りプロセスの op・preload・書き出しプロセスの口・辞書、§4.26〜§4.29 編集の判定とサービス・ビュー・マスクの worker・書き出しのホスト、§5.19〜§5.27 処理の流れと試験の口)、`detailed-design.md`(目次)、`01-03-app.md`(§1.5・§1.7 を幾何の入口の形に)、`04-05-app.md`(§4.23・§5.18)、`04-05-mask-apply.md`(§4.19 にアプリ側の対応)、`06-07-mapping-constraints.md`(§6 に編集の行、§7 の式の 2 か所目と worker-entry の行を改め、制約 3 件を追加)。単体試験仕様(フェーズ 4): `test-unit/app-edit-core.yml`(新規。UT-550〜UT-559・UT-W150)・`test-unit/app-edit-process.yml`(新規。UT-570〜UT-578・UT-W155)・`test-unit/app-edit.yml`(新規。UT-600〜UT-622・UT-W165〜UT-W167)、既存の UT-432(依存の向き)・UT-159(公開 API の名前)・UT-529(preload の口)・UT-538(辞書の名前空間)の期待値、`test-unit.yml`(parts・coverage_basis・coverage_target・command_scoped)、`test-unit.md`(§1 のパーツ、§3 の編集の層の分担・プロセス構成の見直し待ち)。書き出しとマスクの処理のプロセス構成(sharp を Electron の外の Node のプロセスへ移す見直し)に当たるケースは、詳細設計の書き直しの後に足す
- 機能設計の見直し(2026-10-30。詳細設計の後、実装前の技術確認で前提が崩れたため。ユーザー指示「可能な限り推奨で続けて」により推奨の構成で清書):
  - 技術確認の結果(Electron 44.7.2・Linux で実測。試作はセッションの scratchpad の `utilenv/`): Electron の中(utilityProcess・`ELECTRON_RUN_AS_NODE` とも)で core の export を動かすと、sharp 0.35.5 の libvips が同梱する GLib と Electron が動的にリンクする OS の GLib が衝突し、`GLib-GObject-CRITICAL ... G_IS_OBJECT` の後に SIGTRAP(133)で落ちる。sharp も読み込み時に SharpElectronLinux の警告を出し、公式の回避策は無い(Electron issue #46323 待ち)。`utilityProcess.fork` の `env` は起動後に `process.env` へ入るだけで起動時の環境に載らず、Electron の malloc は PartitionAlloc(allocator shim)なので `MALLOC_MMAP_THRESHOLD_` も `GLIBC_TUNABLES` も効かない。素の Node の export は VLX のマスク付きで env なし 1,094 MB → env あり 733 MB。閲覧(03)は sharp を使わないので影響しない。core の見えの段も最上段の大きさを画像タイルの見出しから sharp で読む(`pano-mask.ts` の `assumeBaseTile`)ので、重ね表示と数え上げも sharp を辿る。
  - 決めた構成: sharp を辿る処理(重ね表示・数え上げ・プレビュー・書き出し)は全 OS で Electron の外の Node で動かす。書き出しはメインが CLI そのもの(`export --json --progress-json`)を起こし、進捗は標準エラーの 1 行 1 JSON、malloc の環境変数は CLI の `reexecWithMallocEnv`、中止は標準入力を閉じる(Windows では子へ SIGINT を届けられないため。CLI は標準入力の終わりを 1 度目の SIGINT と同じ中断として扱う)、10 秒で終わらなければプロセスを止めて、CLI の pid を名前に持つ一時ファイル・作業領域と改名の行で知らされた出力を消す。重ね表示・数え上げ・プレビュー・出力先の検査は、読み取りプロセスが起こす長寿命のヘルパー(CLI の隠しサブコマンド `mask-service`、標準入出力で 1 行 1 JSON、中に worker 2 本)に任せ、レンダラとの間は MessagePort のまま。落ちたら起こし直し、続けて 2 度止まったら止める。Node はメインが起動時に `BUNDLE_EDITOR_NODE` → `PATH` の `node` の順で探し、22.18 以上を確かめる。使えなければ重ね表示・数え上げ・プレビュー・書き出しを止めて状態の欄で知らせ、閲覧・編集・保存は使える。Node の同梱は配布の後続タスク。
  - 直した文書: `functional-design/06-app-edit-flow.md`(§3.15・§3.16 の口の置き場、§4.17・§4.19〜§4.26、§4.27 を新設)、`05-app-edit-ui.md`(§2.21・§2.22・§2.26、§2.27 を新設)、`01-02-architecture-cli.md`(§1.1・§1.3・§1.4・§1.5 の sharp、§2.1・§2.4 の CLI の口)、`04-app-viewer.md`(§4.13 の読み取りプロセスのメモリ)、`04-05-sequence-mapping.md`(§5 の行)、`functional-design.md`(目次の範囲)、図 `diagrams/bundle-editor-edit-processes`(.drawio・.png)。
  - 詳細設計へ戻すもの: `detailed-design/08-app-edit.md` の書き出しプロセス(utilityProcess)・マスクの worker(読み取りプロセスの worker_threads)・書き出しのホストを、書き出しの CLI の起こし方・ヘルパー(`mask-service`)・Node の確かめに置き換える。「読み取りプロセスにも malloc の環境変数を付ける」は効かないので外す。申し送りの「`utilityProcess.fork` の `env` が glibc に読まれるか」は確かめ済み(読まれない)。
- 詳細設計(7e9137efc)の補いを機能設計へ戻した(2026-10-30): `01-02-architecture-cli.md` §2.1 に `--progress-json` の 5 種類目 `result`(最大 RSS・所要時間)を足し、`06-app-edit-flow.md` §4.27 と `05-app-edit-ui.md` §2.27 に「CLI の入口が無いときは Node を起こせないのと同じ扱い(入口のパスを添える)」を足した。知らせの文言の辞書の名前空間は機能設計に記述が無いので触っていない(詳細設計 08 §3.16 の `edit` のまま)。
- 総合試験仕様の差分(フェーズ 8、2026-10-30): 新しいパーツ `test-system/app-edit.yml`(受入 ST-38〜ST-50)と `test-system/app-edit-nfr.yml`(性能 ST-P10〜ST-P15・セキュリティ ST-S6・ST-S7・その他 ST-O10〜ST-O14)を起こし、`test-system.yml` の `meta.parts` と冒頭の注記に足した。`test-system.md` に §2.13(編集のアプリの起こし方・確認のダイアログの差し替え・試験用の口)・§2.14(照合 V: 重ね表示の濃い・薄い範囲と書き出しでぼけた範囲をスクリーンショットで比べる。α の推定で濃い・薄いを分け、判定 (1)〜(4))・§2.15(照合 N: 単ボリュームの CLI の書き出しで nvr の変わったパノラマの集合 H(V) を Python で出し、一覧・属性・左の一覧の印と比べる)・§2.16(Windows の実機の編集の順と渡し方)を足し、§3 に編集の方針を足した(REQ-17 の未保存の項を ST-45・ST-46 へ向けた)。`requirements.md` の REQ-25〜REQ-35 と AC-21〜AC-33 の「対応する総合試験」を埋めた。実施環境は各ケースの precondition の先頭に書いた(Windows の実機は ST-39・ST-P12・ST-P14・ST-S7・ST-O13、残りは devcontainer)。AC-23・AC-24・AC-30 の判定は画面と出力のバイト列だけで行い core・cli を使わない。アプリの書き出しの IVION への取り込みは、CLI とのバイト一致(ST-47)で ST-19 に任せた
- 機能試験仕様(フェーズ 10、2026-10-30): 新しいパーツ `test-functional/app-edit.yml`(FT-80〜FT-92。道具とキー・3D ボリュームと 2D マスクを置く・直す・点の強調・一覧と移り方・属性・削除・取り消し・未保存と開き直し)・`test-functional/app-edit-export.yml`(FT-93〜FT-103。ダイアログ・保存して書き出すと CLI との一致・進捗と止まる操作と CLI の引数と環境変数・中止・異常終了・出力先の検査と上書き・保存できないとき・失敗・書き出した bundle を開く・書き出し中に閉じる・読み取りプロセスが落ちる)・`test-functional/app-edit-guard.yml`(FT-104〜FT-114。重ね表示・プレビュー・数え上げとレポートの一致・Node が使えない 4 通り・ヘルパーの起こし直しと停止・非破壊とオフライン・Windows の実機の 3 件)を起こし、`test-functional.yml` の parts と `test-functional.md`(§1 のパーツ、§2.1 の実施時期、§2.17〜§2.22 の記号・編集の操作(手順 V・G・K)・確認の差し替え(手順 D2)と口 H の追加・書き出しの待ちと判定 E・Node の状態の作り方・Windows の実機、§3 の編集の分担)を更新した。high は FT-81・FT-86・FT-90・FT-94・FT-111。FT-112〜FT-114 は Windows の実機でだけ流す。
- **レビュー記録**
  - 上流レビュー(Codex):
  - 総合試験仕様レビュー(Codex): 実施しない方針(2026-09-07)
  - 人間の指示による追加の Codex レビュー:
- 実物レビュー:
- 主な実装(ファイル・コミット):
  - 5068d1bec: core に幾何の入口(`geometry.ts`)・正規化と設定の移動(`mask/normalize.ts`・`mask/settings.ts`)・`PanoramaMaskSession`(地点の姿勢を受ける)・`checkExportOutput`・`onCommitted` を足し、アプリの `shared/pano-geometry.ts` を入口の再 export にした(08 §1.9・§1.10・§3.12)。
  - e40a0a4d2: レンダラの編集の判定(`renderer/edit/`)とサービス(`EditStore`・重ね表示・数え上げ・プレビュー・書き出しの状態・`edit-ports.ts`)と、ビューの床の点・点の強調・ポインタの振り分けを足した(08 §4.26・§4.27)。
  - 93c6bd7d2: 編集の画面(道具の列・マスクの一覧と属性・書き出しのダイアログ・状態の欄の行・左の一覧の印・編集の層と重ね表示の層・`edit-view-ref.ts`)をつないだ(08 §1.8・§4.27)。
  - 5c50feb49: CLI に `export --progress-json` と隠しサブコマンド `mask-service`(急ぐ・後回しの worker)を足した(03 §3.5.1・§3.5.2、04-05-program-flow §4.11.1)。
  - 3979b383b: メインの `ExportHost`・`NodeLocator`・後片付け・進捗の間引き、読み取りプロセスの `MaskServiceHost`・`HitLedger`・`hit-counter`、preload・protocol の口を足し、レンダラの口を本物へ差し替えた(08 §3.13〜§3.15・§4.28・§4.29)。
  - 実装で分かったことを詳細設計へ戻した(2026-10-30): `open` の `pose`、§1.8 の 2 ファイルと CLI の sharp の宣言、§1.9 の値 30 個、若い世代の上限の持ち方(04-05-program-flow §4.11.1)、移る距離の試験の見方・設定の書き込み・多角形の極・右ドラッグ・辞書(08 §4.26・§4.27・§3.16・§5.25)、`init` の `maskService` と試験用の口(08 §3.13)。
- 詳細設計からの申し送り(2026-10-30 に機能設計の構成の見直しへ合わせて書き直した):
  - 構成: アプリの書き出しプロセス(utilityProcess)・`exporter/`・読み取りプロセスの worker_threads・`childProcessEnv` は無くした。書き出しはメインの `ExportHost` が Node で CLI の `export --json --progress-json` を起こし(08 §3.15・§4.29、CLI の行は 03 §3.5.1)、重ね表示・数え上げ・プレビュー・出力先の検査は読み取りプロセスの `MaskServiceHost` が起こす CLI の `mask-service` が行う(08 §4.28、行は 03 §3.5.2、中の構成は 04-05-program-flow §4.11.1)。Node は `NodeLocator` が起動時に確かめる(08 §4.29)。当たりの結果は読み取りプロセスの `HitLedger` が持つ(08 §2.12)。
  - core に足すもの: `exportBundle` の `onCommitted`(改名の直後の知らせ)と `session.hits` の `examinedTiles`(08 §3.12)。
  - 期待値が変わる既存の単体試験: UT-432(依存の向き。`exporter` を外し、`@bundle-editor/core` は reader だけ、main は core のどちらの入口も指さない。08 §1.8・§1.10)、UT-431(op に `maskOverlay`・`maskPreview`・`maskCount`・`maskCheckOutput`、エラーコードに `MASK_SERVICE_UNAVAILABLE`・`MASK_SERVICE_EXITED`、警告に `MASK_PANO_UNREADABLE`、チャネルに `be:export:`・`be:node:` の口。08 §3.13・§3.14)、UT-539(ビルドは辞書の合成の後に CLI の `tsc -b` を挟み、失敗で止まる。束は足さない。08 §1.8)、UT-529(preload の口に `nodeStatus`・`exportConfirmOverwrite`、`exportStart` の戻りが変わる)、UT-538(辞書の appError のコード)。
  - 回帰の番人として流し直すもの: core の `nvrMask`・書き出しのバイト一致の試験(`pano-mask.ts` の 3 段への切り出しと `planVolume`・`resolveExportSettings` の移動。08 §1.9・§3.12)、CLI の export・SIGINT の試験(`--progress-json` の追加と `onSigint` の切り出し)、アプリの `pano-geometry.test.ts` と閲覧の単体試験・機能試験(再 export への置き換え。08 §1.10)、`stale-work-dirs` の試験(CLI の作業領域の頭を足す。01-03 §2.10)。
  - 実装で最初に確かめること: `--progress-json` の CLI を Windows で起こし、標準入力を閉じて 130 で終わり一時ファイルが残らないこと(全 OS で同じ中止の形にした前提)。mask-service の重ね表示の行(段 2・base64)が追従の目安に間に合うか(06-07 §7)。
  - 機能設計からの補い(食い違わない): `--progress-json` の行に `result`(最大 RSS・所要時間)を足した(試験用の口で AC-31 を見るため。03 §3.5.1)。`renamed` は改名の後に出す。mask-service の worker の異常終了は mask-service ごと終えて、起こし直しは読み取りプロセスの 1 か所で行う。ヘルパーの「続けて止まった回数」は要求への応答で 0 に戻す(`ready` では戻さない)。検査の途中でヘルパーが止まったら送り直さず書き出しを始めない。CLI の入口が無いときは Node の `unlaunchable` として扱う。Node・ヘルパーの知らせの文言は `edit` の名前空間に置く。
- 単体試験仕様の追補(2026-10-30。詳細設計の書き直し 7e9137efc に合わせ、プロセス構成の見直し待ちで置かなかったケースを書いた): 新しいパーツ `test-unit/cli-edit.yml`(UT-640〜UT-653・UT-W180・UT-W181。`--progress-json` の行・標準入力での中断・mask-service)と `test-unit/app-edit-helper.yml`(UT-660〜UT-667・UT-W185。MaskServiceHost・HitLedger・hit-counter)を起こし、`app-edit-process.yml` は書き出しの CLI の起こし方と終わり・中止・後片付け(UT-573〜UT-575・UT-W155 を書き直し)と UT-579〜UT-587(close の判定・removeLeftoversSync との突き合わせ・行の読み手・Node の見つけ方・前回の残り・試験用の口・上書きの確認)を足した。core に UT-560(onCommitted)・UT-561(examinedTiles)、レンダラに UT-623〜UT-626(検査中の失敗・事象・押せる条件・ヘルパーの状態への追従)を足し、UT-620 を検査の流れに書き直し、UT-618 から旧コードの枝を外した。既存の UT-431・UT-432・UT-529・UT-533・UT-538・UT-539 の期待値を新しい構成に改めた(結果を untested に戻す対象)。`test-unit.yml`(parts・coverage_basis・coverage_target・command_scoped)と `test-unit.md` §1・§3 を更新。
- 単体試験仕様を実装へ合わせた(2026-10-30): UT-614 の期待を外接球の見かけの半径の比 0.6 ± 1e-6 に(08 §4.26 の式が正)、UT-541 の init に `maskService: null`、UT-W180 を CLI の定数 `MASK_SERVICE_YOUNG_GENERATION_MB` と core の値の突き合わせに改め、新しいパーツ `test-unit/app-edit-ports.yml`(UT-627・UT-628・UT-W168・UT-W169。ReaderClient の知らせの振り分けと `readerMaskRequests`。app-edit の帯を共有)を足し、編集の 5 パーツの全ケースを `implemented: true` にした(結果を untested に戻す対象は UT-614・UT-541・UT-W180)。
- 単体試験の実施(2026-10-30 再実施。HEAD f306744bf): 合格 455 / 不合格 0 / 実施不能 0(vitest 118 ファイル 1105 本)。分岐は core 95.7%・cli 88.2%・純関数の層 100%(467/467)・shared 99.3%・renderer/edit 99.6%・編集のサービスと view の判定 98.9% で目標達成(届かない防御の分岐 5 件は例外。`test-unit-results.yml` の common_causes[0])。受け皿の穴 2 件(`overlay.service.ts` 行 129 の失敗応答の古い世代の拒否・行 142 の `valueChanged` で値が null)は試験が無い。フェーズ 6 の完了は穴の扱いが決まってから。
- **実施記録**
  - 単体 / 機能 / 総合:
  - 実施しなかった範囲とその理由:
  - 不具合と対処:
    - FT-97(書き出しの CLI の異常終了で理由が `error.EXPORT_PROCESS_EXITED` と辞書キーのまま出た。2026-10-30): 原因は `renderer/services/error-message.service.ts` の `ErrorMessageService.error` が appError の名前空間を `APP_ERROR_CODES`(読み取りプロセスが応答に使うコード)に含まれるかで決めていたこと。`EXPORT_PROCESS_EXITED` は詳細設計 08 §3.16 の決定どおり appError の集合 `APP_ERROR_KEYS` にだけあり `APP_ERROR_CODES` には無いので `error.` で引かれ、辞書に無いキーがそのまま出た。対処は判定を `APP_ERROR_KEYS` に替えた。あわせて文言を機能設計 06 §4.22(要件には文言の定めなし)の「書き出しのプロセスが止まりました」に揃え、辞書 `renderer/i18n/ja.json` の「途中で終わりました」を直した(試験仕様 FT-97 が正)。書き出しの失敗で出るほかのコードは core のコード(error の名前空間)と INTERNAL だけで、同じ理由で辞書キーのまま出るものは無かった。確認は回帰の単体試験 UT-668(`test-unit/app-renderer.yml`・`error-message.service.test.ts`。旧い判定では `error.EXPORT_PROCESS_EXITED` を引いて落ちることを確かめた)と UT-503・UT-538・UT-431 の spec が通ること。FT-97 の再実施は試験実行者が行う。
    - FT-80(「+ ボリューム」「+ 2D マスク」で表示が切り替わると道具が「選ぶ」のまま。2026-10-30): 原因は `AppShell` の「表示を切り替えたら道具を『選ぶ』へ戻す」effect が、`MaskListPanel` の `setMode` → `setTool` の後に走り、道具の種類を見ずに戻していたこと(effect は signal の変化の後で非同期に走るので、同じ表示のままなら走らず道具が残った)。対処は、戻すのを切り替え後の表示の道具の列に無い道具だけにした(`edit-store.service.ts` の `toolFitsMode`、`app-shell.ts` の effect。詳細設計 08 §4.26 に追記)。確認は UT-630(vitest 合格)。実機の再試験は未。
    - FT-82(Enter で閉じた 3D の多角形が足されない。ダブルクリックでは床の高さが 0 固定。2026-10-30): 原因は、多角形を足す処理がビュー(`ViewController.#finishPolygon`)にあり、Enter の経路(`AppShell` → `EditStore.handleKey` → `closePolygon`)がビューを通らず閉じた点列を捨てていたこと。ダブルクリックは `#finishPolygon` の既定引数 `placingFloorZ()` を、`closePolygon` が下書きを捨てた後に読むので 0 になっていた。対処は、閉じ方によらず `EditStore` が閉じた時点の下書き(種類・床の高さ)で足すようにし、2D の対象はビューが `attachEdit` でつなぐ口 `setMask2dTarget` から引く。ビューの `#finishPolygon` は除いた(詳細設計 08 §5.19 に追記。設計の「置き終えたら EditStore が値と履歴に 1 度に入れる」に実装を合わせた)。確認は UT-629(Enter・ダブルクリック・最初の頂点の 3 通りと 2D の口の有無。vitest 合格)。実機の再試験は未。
    - FT-83(上面の高さのハンドル ht を上へドラッグしても zTop が変わらない。2026-10-30): 原因は `ViewController.#handleDown` が、押した位置の視線と底面の水平面の交点を全ハンドルで必須にしていたこと。ht が水平線より上にあると交点が無く(`#onPlane` が null)、`beginDrag` に入らなかった。高さのドラッグはこの点を使わない(鉛直線の上で決める。機能設計 §2.19)。対処は、押した位置を使うのは高さ以外のハンドルだけとした(`handles.ts` の `needsPressPoint`。詳細設計 08 §5.19 に追記)。確認は UT-631(vitest 合格)。実機の再試験は未。
    - FT-109(ヘルパーを落として起こし直した後、10 秒待った S2 に Vc の重ね表示(青)が無い。D=28.16。2026-10-30): 原因は実装でなく試験の手順 3 の待ち方。起こし直しの後、レンダラは設計(詳細設計 08 §3.13 の `maskService`)どおり `starting` で層を消し `ready` で今の地点の精密を求め直している。読み取りプロセス(`ReaderService`・`MaskServiceHost`)・実物の CLI `mask-service`・`ReaderClient`・`readerMaskRequests`・`OverlayService` を Electron の外でつないで VLX サンプルと柱 Vc で流すと、起こし直しの後も層が戻った(世代 2)。ただし Vc(カメラを囲む柱)の精密(段 2)の重ね表示は新しいヘルパーで約 21.7 秒かかり、最初に開いたときも約 21.5 秒だった(別の小さなボリュームなら 0.75 秒。地点のセッションを開く時間ではなく Vc の計算の時間)。手順 1 は数え上げ(約 60 秒)を待ってから 10 秒待つので S1 には層が載るが、手順 3 は数え上げが HitLedger の済みの分ですぐ終わるため、実質 10 秒で S2 を採っており層が戻る前だった。失敗の文言が出なかったのは失敗していないため(なお `OverlayService.error` を出す画面は無い)。差し戻し先は機能試験仕様 FT-109(手順 3 を「2 秒おきに採るスクリーンショットが S1 と『変わらない』まで待つ(上限 120 秒)」の形にする)。コードの修正はしていない。別件の観察: 同じ地点で小さなボリュームの重ね表示を先に求めた後に Vc を求めると 411 秒かかった(機能設計 06 の「離した後の精密な重ね表示 VLX で 2 秒以内」から大きく外れる。core の `PanoramaMaskSession.overlay` の性能の調査を派生タスクとして起こすかを判断する)。
    - 精密な重ね表示の遅さ(FT-109 の別件の観察。VLX の柱 Vc で約 22 秒、小さなボリュームを先に求めると約 420 秒。2026-10-30): 原因は 3 つ。(1) core の `computeVisibility`(最上段 1 面 4096 の全画素)と `PanoramaMaskSession.overlay` の区分(段 2 の全画素)が、画素の 2 重の繰り返しを 1 度だけ呼ぶ関数の中に持っていたため、V8 が内側の繰り返しだけを途中から最適化(OSR)して出るたびに捨て続けた(`--trace-deopt` で 1 回の計算に約 155 万回の「exit from OSR'd inner loop」)。どこで最適化を捨てるかが前に流した計算の型の記録で変わるので順序に依存した(約 22 秒 → 約 420 秒)。(2) カメラを囲むボリュームは円錐が全周で外接円の間引き(`footprintMayEnterCone`)が効かず、深度の画素(1 面 512)1 つに入る最上段の 64 画素すべての視線を求めていた。(3) 読み取りプロセスの行の読み手 `LineSplitter` が、溜めた全体に塊をつないで分け直していたため、約 33 MB の 1 行の応答で約 3.6 秒かかっていた。対処: 画素の繰り返しを区画ごとに呼ぶ関数 `visibilityBlock`・`classifyBlock` へ移し、深度の画素の番号を段ごとの表 `depthLookup` で引く(画素ごとに幾何の値の欄を読むと `classifyBlock` が約 1.2 万回最適化を捨てていたため)。見えの段では、深度の画素が見えると決まった(集めた最小で隠れない)ボリュームはその深度の画素の残りの視線を求めない(見えの印は同じ)。`LineSplitter` は改行を含まない塊を溜めて改行の来た塊でだけつなぐ。詳細設計 04-05 §4.15・08 §3.15 に書き、単体試験 UT-W200(打ち切っても定義どおりの見えの印と一致)・UT-W201(番号の表 = depthIndexOf)・UT-W202(行の読み手が前の形と同じ行を返す)を足した。確認結果: 結果は変わらない(プロセス内で Vc・小・近い・大きいボリュームの段 2・段 0 の区分のハッシュが HEAD のソースと一致。UT-W200 は打ち切りの条件を壊すと落ちる)。所要時間は mask-service とアプリと同じ行の読み手を通して Vc 約 26 秒(22.4 秒 + 行の分け 3.6 秒)→ 約 4.8 秒、小さなボリュームの後の Vc 約 420 秒 → 約 4.8 秒(順序に依存しなくなった)。小さなボリュームは約 0.7 秒のまま。目標の 2 秒には届かない: 残りは段 2 の区分(1 面 2048 × 6 面 = 約 2,500 万画素の視線の判定で、カメラが柱の中なので視線ごとに多角形の内外の判定が走る。約 2.7 秒)と見えの段の 1 億画素の繰り返しと外接円・広げ(約 1.3 秒)。これ以上は結果が同じことを浮動小数で保証できない近道(カメラが柱の中なら視線を求めずに当たりとする)か、区分の段・範囲を変える設計の判断が要る。あわせて、`OverlayService.error` を出す画面が無かった件は、設計(詳細設計 08 §5.22 の 3・機能設計 §4.24)に「ビューにその旨を出す」があり辞書 `edit.overlayFailed` もあったので、`Viewport` の `message` でパノラマ表示のときに出すようにした(地点の表示の失敗の次の順位)。プレビューの `PreviewService.error` も同じく出す画面が無いが、地点を移っても消えない作りのため今回は直していない。
    - 精密な重ね表示の残り(柱 Vc で約 4.8 秒。目標は機能設計 06 の「VLX で 2 秒以内」。2026-10-30): 原因は、カメラを囲むボリュームでも段 2 の区分で全画素(約 2,500 万)の視線を求めて `rayEntry` の多角形の内外を見ていたことと、全周の円錐では間引かないのに区画ごとに外接円(`pixelFootprint`)を求めていたこと。式から確かめると、カメラが柱の中(底面と上面の間で多角形の内側か辺の上)で外接球の円錐が全周なら、z の板の両端は t_a ≤ 0 ≤ t_b で始まり lo = 0、xy の交点は t = 0 を挟むので、`rayEntry` はどの視線でも 0 を返す。対処は `pano-mask.ts` の `cameraInside` で判定し、隠れの段では段の画素が入る深度の画素の最小を 0 にして画素ごとに求めず(`fillCovered`)、区分(`pano-session.ts` の `classify`)では視線を求めずに全画素を当たりとした。あわせて、全周の円錐のボリューム・区画では外接円を求めない(全周は元々間引かないので結果は同じ)。書き出しの `tileTargets` は変えていない。詳細設計 04-05 §4.15 に書き、単体試験 UT-W203(カメラを囲む柱・円錐は全周だが多角形の外の柱・高さの外の柱の区分が書き出しの対象と一致。近道の判定から多角形を外す・最小を 0 以外にすると落ちることを確かめた。UT-W200 も最小を 0 以外にすると落ちる)を足した。確認結果: HEAD のソースを git archive で取り出したものと比べ、VLX サンプルの最初の地点で Vc・小さい・近い・大きい(10 × 8 m でカメラを囲む)・L 字の多角形(カメラを囲む)の 5 つについて、段 2・段 0・段 2 の粗いの区分と見えの印(1 つずつと 5 つまとめて)の SHA-256 がすべて一致した。所要時間は、プロセス内の段 2 の精密が Vc 4.5 秒 → 0.5 秒(大きい 4.4 → 0.4、L 字 5.2 → 0.4)、mask-service とアプリの行の読み手を通した最初の要求(地点のセッションを開く分を含む)が Vc 約 0.65〜0.77 秒(小さなボリュームの後でも同じ)。小さいは約 0.55 秒のまま。残る遅い場合: カメラの近く(0.8 m 先)の柱(0.6 × 0.5 m、カメラを囲まない)は約 2.7 秒で近道に入らず、2 秒を超える(内訳は見えの段の区画の繰り返し・円錐と `rayEntry`・方向の計算がほぼ等分)。これを縮めるのは別の判断とする。
    - 重ね表示とプレビューのエラーの残り方(2026-10-30): 重ね表示のエラーは `OverlayService.leave` でだけ消していたため、移動中の印を経ずに `panoShown` で地点が替わると前の地点の失敗が残った。プレビューの `PreviewService.error` は出す画面が無く、OFF・地点の移動・bundle を閉じても消えなかった。対処は、詳細設計 08 §5.22 に「地点が替わったら消す」(ほかに次の応答・点群表示・bundle を閉じる)を、§5.24 に手順 4(ビューに `edit.previewFailed` で出し、OFF・地点の移動・bundle を閉じる時に消す)を書き足し、`panoShown` で地点が替わったら error を消し、`PreviewService` の `#drop`(OFF・地点の移動・bundle を閉じる)で error を消し、`Viewport` の `message` で重ね表示の失敗の次に出すようにした。確認は UT-669・UT-670・UT-671(修正前の形では 3 件とも落ちることを確かめた)と vitest 全体(1,105 件)・typecheck。実機での確認は未。
- ドキュメント量:
- 積み残し・派生タスク:
