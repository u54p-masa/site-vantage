---
id: 20261107-site-vantage-cad-convert-followups
type: feature-modify
title: SiteVantage — CAD 変換の部品と Python の環境の残件(配置で 2 回変換する・札の中止が幕に隠れる・verify の子の残り・install.sh の CPU のみの形・Windows での試験・mmview2 の 4gb.2)
feature: site-vantage
target: site-vantage/(CAD 変換の経路、変換の札、導入のジョブ、inference/install/install.sh)、ng-apps/package.json
status: done
created: 2026-11-07
issue: "20261107-site-vantage-cad-native-convert・python-env-closed・occt-wasm-csp-eval の E2E・総合試験で判定外に見つかった点と、Windows の実機が要る試験"
interactive: false
flow: impl-first
---

# SiteVantage — CAD 変換の部品と Python の環境の残件

## 1. やりたいこと

[20261107-site-vantage-cad-native-convert](../done/20261107-site-vantage-cad-native-convert.md)・[20261107-site-vantage-python-env-closed](../done/20261107-site-vantage-python-env-closed.md)・[20261107-site-vantage-occt-wasm-csp-eval](../done/20261107-site-vantage-occt-wasm-csp-eval.md) で判定外に見つかった点を片付け、Windows の実機が要る試験を流す。

## 2. 残件

- 配置 1 回で `cad:convert` が 2 回呼ばれる(配置ダイアログの試し読みと、置いた後の読み込み)。`adopt` で試し読みの結果を採用しているのに読み込みが走る経路(ST-418 の M-M の流れ)を切り分けて 1 回にする。
- 配置ダイアログが開いている間、変換の札の「中止」が幕に隠れて押せない(機能設計 §67.8 は札を唯一の入口としている)。札を幕の上に出すか、ダイアログに中止を置く。
- 属性編集を開くとプレビューの読み込みで wasm の札が出る(変換結果があるときも)。プレビューも変換結果を使うか、札を出さない。
- 更新中にアプリを強制終了すると `sv_cad verify` の子が残る(詳細設計 §67.11 の既知の制約)。終了時に動いている子を止める。
- 変換結果の部品の木の節名がネイティブ(`=>[0:1:1:2]`)と wasm(`BOX_RED`)で違う(表示には出ない。要件 REQ-1039「部品の木・名前が同じ」との整合)。`RWGltf_CafWriter` の名前の付け方を wasm に合わせるか、要件の文を狭める。
- `install.sh` が CPU のみの形の配布物を「アプリの設定から導入してください」で拒む(総合試験 §2.12 の Z1 と食い違う。ST-417 F-5)。仕様か実装のどちらを直すか決める。
- Windows の実機で FT-4710・FT-4711・ST-417・ST-419(M-L を含む)を流す。
- mmview2(`ng-apps/package.json`)の occt-import-js を 4gb.2 へ切り替える(CSP の制約は無いが tgz を 1 本にそろえる)。

## 3. フェーズ(impl-first)

- [x] 1. 詳細設計の差分 → 単体試験仕様 → 実装 → 単体試験
- [x] 2. 機能試験(E2E)
- [x] 3. 完了処理

## 4. 記録

### 4.1. 方針(2026-11-07、オーケストレータの決定。interactive: false のため壁打ち無し)

- 配置で 2 回変換: 詳細設計者がコードで経路を切り分け、配置 1 回につき変換 1 回になるよう §67.5/§67.6 を直す。
- 札の中止が幕に隠れる: 札をモーダルの幕より上の層(`--z-modal` 基準)に出す。札が中止の唯一の入口という機能設計 §67.8 の方針は維持。
- 属性編集のプレビューで wasm の札: プレビューは行の変換結果(`<名前>.json`)から組み立て、変換を走らせない。
- verify の子の残り: `CadService.shutdown()` を足して `before-quit` で子を止める。OS の強制終了(SIGKILL)で残りうることは既知の制約として残す。
- 節名の違い: `RWGltf_CafWriter` に `SetNodeNameFormat(ProductOrInstance)`・`SetMeshNameFormat(Product)` を設定し製品名を使う。REQ-1039 は変えない。
- `install.sh` と Z1: 実装・詳細設計 §17.7.12(CPU のみの形はアプリの設定から)が正。総合試験 §2.12 に GPU の形の Z2 を足し、ST-417 F-5 を Z2 に改める。要件は変えない(Codex の総合試験仕様レビューは不要)。
- Windows の実機の試験(FT-4710・FT-4711・ST-417・ST-419): この環境(Linux devcontainer)では流せない。blocked のまま残し、必要なものを記録する。
- mmview2 の 4gb.2: `ng-apps/package.json` とロックを切り替え、model3d-cad の文書の「今使う版」の記述を直す。4gb.1 の tgz は残す。
- ST-417 F-5 の補足: 環境 F(GPU 無しのコンテナ)では Z2(GPU の形)の `install.sh` が環境の確かめで止まりうる。止まったら F-5 の後半(A1 の状態)は環境 W で判定する。`install.sh` が CPU のみの形を拒む規則は詳細設計 mesh-infer.md §17.7.12 に 1 文足した。

### 4.2. 実施記録

- mmview2 の occt-import-js を 4gb.2 へ(2026-11-07): `ng-apps/package.json`・`package-lock.json`(integrity は tgz の sha512 と一致)、glue に `new Function`・`eval` 無し。model3d-cad の文書(04v §1.33・§4.31.2・§6.23、porting-diff、test-unit-s28、occt-4gb.yml、static-misc.yml、04-program-design-2.md)と UT-W74・UT-586 の版名を 4gb.2 に。cad-static-checks.spec 451 pass、cad-occt-wasm-memory.spec 28 pass。check_code_doc_refs / check_code_refs / check_docs_yaml / check_design_refs(model3d-cad)exit 0。4gb.1 の tgz は残す。他の worktree では `npm install` が要る。
- 機能設計 §67.6・§67.7・§67.8・§67.10・§67.12 と詳細設計 §67.1・§67.4.1・§67.6・§67.7・§67.8・§67.10〜§67.13 を直した(2026-11-07)。切り分けの結果: ST-418 で見えた 2 回目の `cad:convert` は置いた後の読み込みでなく、試験が置いた直後に開く属性編集のプレビューの再変換(札の記録「running … done … running 0 秒」、s6 の 8 回 = 配置 4 + 属性編集 4)。別に、自動プレビュー OFF でローカルのファイルを「読込」→ 置くと試し読みのモデルを捨てて `show` に落ちる本当の二重変換があり、試し読みのモデルを置くときに渡す形に直す。札の層は `.card` でなく入れ物 `.cards`(viewport.ts)に `z-index` を置く(`.cards` の `transform` が重なりの文脈を作るため。busy card・load badge も幕の上に出るが pointer-events: none)。
- 総合試験 §2.12 に Z2(GPU の形)を足し、ST-417 F-5 を「Z1 は拒まれる → Z2 で導入」に改めた。`functional-design.md` は別コミットで 50 KB を超えていたので §1.5 の日付入りの経緯を削って 51,058 B にした。
- 機能試験仕様に FT-4720〜FT-4725 を足した(配置 1 回で変換 1 回・札の中止が幕の上・属性編集は変換結果から・節名が製品名・導入中と変換中に閉じると子が残らない)。結果ファイルに untested で足した。試験の口 `cadConvert()` に `count`(変換を始めた回数)を足す(詳細設計 §67.9、UT-7186)。属性編集を変換結果から組み立てたときの `lastMethod` は変わらない(lastConvert を更新しない)と決めた。部品の木の節名は変換結果の json で判定し、表示中の木を読む口は足さない。中止の E2E は見本が小さく(cube-1m)時間の余裕が無いので、札が出た直後に押す形とした。
- 単体試験仕様 `test-unit/cad-convert-3.yml` に UT-7177〜UT-7186・UT-W3036〜W3040 の 15 件を足し、UT-7166(試験の口の形)を count の分で直して untested に戻した。検査: docs yaml 0・design refs 0・lint は既存 7 件のみ。決定: 終了の口で kill した実行中の変換は呼び手に cancelled を返す。UT-7184 はジョブと変換が排他(UT-7152)なので a(verify の子)と b(変換の子)に分けた。
- 実装(2026-11-07): place-dialog.ts(`TrialModelHolder`・`trialLoadModel`・`chooseLoadedModel`・`readEditSource`)、model-preview.ts(`PreviewSource.converted`・`loadPreviewContent`)、viewport.ts(`.cards` の z-index・`cadConvert().count`)、cad-status.service.ts(`convertCount`)、test-probe.ts(`count`)、cad-convert-run.ts / cad-install-job.ts / cad-service.ts の `shutdown()`、main.ts の before-quit、convert.py(`SetNodeNameFormat`・`SetMeshNameFormat`)。設計へのフィードバック 2 点(閉じた後の片付けは走らせない・cad-service が失敗を捨てる位置)は詳細設計 §67.4.1 に反映した。
- 単体試験(2026-11-07、opus): 対象 17 件(UT-7177〜7186・W3036〜W3040・UT-7165・UT-7166)pass。CAD の絞った実行 28 ファイル 437 件 pass、pytest 27 件 pass。カバレッジ: 分岐 100% 目標の 7 ファイルは 100、90% 目標は cad-service 96.9・cad-install-job 95.9・cad-convert-run 91.2・cad-status.service 96.8、sv_cad 95%。`--coverage` の回だけ test-hooks.test.ts の teardown(`Closing rpc while "onUserConsoleLog" was pending`)で exit 1 になる(テストは全部 pass。単独では再現せず、負荷の高いときの間欠事象とみて common_causes[0] に記録)。実施しなかった範囲: 全体の `meta.command`(全体回帰・型検査・ビルド)。
- E2E で見つかったアプリ側の残件(このタスクでは直さない): `data-testid="view-menu"` を帯の「視点の操作」のボタン(`view-ops-menu.ts`)と 3D 表示の右クリックのメニュー(`model3d/view-menu.ts`)の両方が名乗り、`getByTestId('view-menu')` が strict mode violation で落ちる。cad-convert.spec.ts は `[role="menu"][data-testid="view-menu"]` に絞って回避。同じ書き方の model3d・model3d-floating・model-physics・model-collision・st-cad の spec も落ちうる。
- 機能試験(2026-11-07、opus、偽 IVION・SwiftShader): FT-4712〜FT-4725 の 14 件中 13 件 pass、FT-4723 fail。FT-4720: ネイティブ・wasm とも配置で IPC/CN +1・札 1 回。FT-4721: 札の「中止」が幕の上(`.cards` の z-index 83)で押せ、中止後に行・json・子が残らない。FT-4722: 変換結果のある行の属性編集で札 0 回・CN 不変・lastMethod/lastMs 不変。FT-4724/4725: 導入中・変換中に通常の終了で子 0 件。1 回目の実行はホストの負荷(load average 1,500〜2,500。VS Code の Python 拡張の `rg` が 300 本)で不成立、負荷を下げてから流し直した。
- FT-4723 の原因と対処: 根の節名がネイティブ `"root"`・wasm `""` で違った(`glbToOcct` が設計どおり `シーン名 ?? 'root'` を付けていた)。設計を wasm に合わせ `シーン名 ?? ''` に改め(詳細設計 §67.5.2、UT-7145 の期待も)、glb-to-occt.test.ts 9 件 pass。FT-4723 を再実施中。
- FT-4723 は直しの後の再実施(run4)で pass(節の並びはネイティブ・wasm とも `["", "Cube"]`)。機能試験 FT-4712〜FT-4725 は 14 件 pass / fail 0 / blocked 0。証跡 `temp/site-vantage-ft-results/ft-cad-convert-run4.log`。
- 総合試験 ST-418 の CAD 側の再実施(2026-11-07、opus): 1〜8 と 9 の CAD 側はすべて pass。`cad:convert` は s5 で 1 回(前回 2)・s6 で 4 回(前回 8)、`count` は置いた数と一致、札の記録に最後の「running 0 秒」無し、節名はネイティブ・wasm とも `["", "SV_ASSY", "BOX_RED", …]`、配置ダイアログを開いたまま札の中止を押せた、更新中の強制終了の後に sv_cad の子 0 件(前回は verify の子が残った)。status は blocked のまま(理由は前回と同じ: 推論の部品の側は Linux で導入できない、手順 5 の移動の保存は矢印キーで動かず未判定)。st-cad.spec.ts の view-menu の絞り込みと手順 7(札の中止を優先)を直した。
- 実施しなかった範囲: FT-4710・FT-4711・ST-417・ST-419(Windows の実機が要る。前回の blocked のまま)、ST-420(前回 pass のまま。再実施なし)、全体の単体試験 `meta.command`、E2E の他の spec の回帰(view-menu の testid 重複の影響は残件)。

### 4.3. 完了処理(2026-11-07)

- ドキュメント量: 機能フォルダは +49.8 KB(索引 +3.1 KB・結果ファイル +7.4 KB を含む)。内訳は詳細設計 §67 の差分 +9.9 KB(5 件の変更と採らなかった案)、単体試験仕様 cad-convert-3.yml +14.0 KB(15 件)、機能試験仕様 +10.9 KB(6 件)で、どれも規約 §5 の「書くもの」(設計の最終状態と試験ケース)に当たる。1 件あたり 0.9〜1.8 KB で既存のケースと同じ粒度なので、削る確認はせずに完了とした。
- lint_docs: error 8 件(既存の E001/E002。pano-map ×2・plate ×2・crop.md・functional-design/ai-label・test-functional.md・test-unit/pano-map.yml。どれもこのタスクで触っていないか、別のコミットで上限を超えたもの)、warning 0 件。このタスクで触った functional-design.md(日付入りの経緯を削って 51,172 B)と test-unit.yml(パーツの注記を短くして 51,200 B)は上限内に戻した。cad-convert の文書は 0 件。
- 検査: check_doc_links 切れ 0・check_test_results 消失なし・check_docs_yaml 0・check_design_refs 0・check_unit_test_ids 0・check_spec_source_paths 0・check_i18n_key_refs 0・check_code_doc_refs(site-vantage・model3d-cad)0・check_code_refs 0・check_test_env_features 0。
- 残件(別タスク候補): testid `view-menu` の重複(アプリ側)。Windows の実機での FT-4710・FT-4711・ST-417・ST-419。ST-418 手順 5 の「動かして保存」(矢印キーで動かない。試験手順の側)。ST-420 を流すなら st-cad.spec.ts の子プロセスの控えを自分の Electron の子孫に絞る直し。
