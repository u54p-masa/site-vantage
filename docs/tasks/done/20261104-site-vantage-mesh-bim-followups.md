---
id: 20261104-site-vantage-mesh-bim-followups
type: feature-modify
title: SiteVantage — メッシュ化・部材の当てはめの 4 機能の統合で残った、機能をまたぐ残件
feature: site-vantage
target: site-vantage/(推論の部品の導入のダイアログ、AI ラベル付けと文字の読み取りの単体試験)
status: done
created: 2026-11-04
issue: "2026-11-04 のユーザー指示「一旦ここで site-vantage にマージして打ち切り、実物レビューと試験などの残件はタスクとしてのこして」"
interactive: false
flow: impl-first
---

# SiteVantage — メッシュ化・部材の当てはめの 4 機能の統合で残った、機能をまたぐ残件

## 1. やりたいこと

メッシュ化・タイル化メッシュ・部材の当てはめ・残りの点群のオブジェクト化の 4 機能を `site-vantage` へ統合したときに見つけた残件のうち、4 機能のどのタスクにも属さないものを片付ける。4 機能そのものの残件(実物レビュー・総合試験・異常系)は、それぞれの doing のタスクの「中断時の残件」節にある。

- [20261103-site-vantage-mesh-reconstruction](../doing/20261103-site-vantage-mesh-reconstruction.md)
- [20261103-site-vantage-mesh-tiled-floor](../doing/20261103-site-vantage-mesh-tiled-floor.md)
- [20261103-site-vantage-bim-elements](../doing/20261103-site-vantage-bim-elements.md)
- [20261103-site-vantage-bim-residual-objects](../doing/20261103-site-vantage-bim-residual-objects.md)

## 2. 残件

- 推論の部品の導入のダイアログに、GPU の無い PC で「CPU のみの形で入れる」に答えるボタン(`continueCpu`)が無い。GPU の無い PC では導入が先へ進まない。実物レビューの前に足すのが望ましい。
- 推論の部品の同梱(`20261104-site-vantage-inference-bundle`)の単体試験の ID を、4 機能との衝突を避けるため UT-2800〜2849・UT-W1500〜W1519 へ振り直した。同梱のタスクの担当へ伝え、そのタスクの記録と食い違っていないかを確かめる。
- 文字の読み取り(plate)の UT-1845 が blocked のまま。
- AI ラベル付けのライフサイクルの試験に、ケース ID を名乗る `describe` / `it` が無い。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 導入のダイアログの `continueCpu` のボタン(詳細設計 → 単体試験仕様 → 実装 → 単体試験)
- [x] 2. 振り直した ID の申し送りと突き合わせ
- [x] 3. UT-1845 の blocked の解消と、AI ラベル付けのライフサイクルの試験への ID の付与

## 4. 記録

### 4.1. 進め方

- 2026-11-07 に再開(ユーザーの問い「mesh-bim-followups は進められないの?」を再開の指示と解釈。後回しにしていた 4 機能の実物レビューは再開していない)。`interactive: false`・`flow: impl-first` で、detailed-designer・unit-test-spec-author・implementer を同時に起動し(いずれも opus)、実装が終わった時点で unit-test-runner(sonnet)を起動した。Codex レビューは通していない(feature-modify で要件層を変えないため)。

### 4.2. フェーズ 1: 導入のダイアログの `continueCpu`

- 設計: `detailed-design/mesh-infer.md` §17.7.12 の表に `renderer/app/inference-dialog.ts` の行(段 `askCpu` の枠 `inference-ask-cpu`・文言 `aiLabel.install.askCpu`・主のボタン `inference-continue-cpu`・やめる `inference-stop-cpu`・待つ間は失敗文を出さない・判定は純関数)を足し、`detailed-design/ai-label.md` §15.5.3 の段の一覧と「導入」の行に `check` の後の `askCpu` の待ちを足した。機能設計 `functional-design/ai-label-run.md` §14.5.7 の設定画面の項目に CPU のみの形の申し出の行が無かったので 1 行足した(mesh.md §16.2.1 と IPC 表の `continueCpu` に合わせただけで、振る舞いは変えていない)。
- 単体試験仕様: `test-unit/mesh-shared.yml` に UT-2029(a. 段 askCpu で busy → 申し出と 2 つのボタン、失敗文なし b. busy でない → 出ない c. 段 askWsl → askCpu の箱は出ない d. 続ける = `install('continueCpu')`・やめる = `cancelInstall()`)。
- 実装: `inference-dialog.ts` に純関数 `askStage(progress, busy)`('askWsl' | 'askCpu' | 'askOlder' | null)を足し、`askWsl`・`askOlder` の computed もこれを通す形に寄せた(挙動は同じ)。段 `askCpu` の `notice-box` と 2 つのボタン、`errorText()` は askCpu の待ちでも失敗文を出さない。辞書 ja / en に `aiLabel.install.askCpu` を足した。テスト `test/renderer/app/inference-dialog.test.ts` に UT-2029(4 件)。
- 決定: 同意は「CPU のみで導入する」を押すこと自体で得る(別のチェック欄は置かない。機能設計 §16.2.1 の「同意を得て続ける」の読み)。main が送る `askCpu` の進みは `checks` を含まないので、申し出の文言は点検の行に頼らない。

### 4.3. フェーズ 2: 振り直した ID の突き合わせ

- 同梱タスク `20261104-site-vantage-inference-bundle` の記録(帯 UT-2800〜2849・UT-W1500〜W1519)と `test-unit/ai-label-bundle.yml`(UT-2800〜2822・2830〜2847・W1500・W1501 の 43 件)とテストコードの名乗りは一致し、`check_unit_test_ids` は帯の中の重複・曖昧 0 件。申し送りは要らない。
- 食い違い 1 件: この 43 件は `test-unit-results.yml` に結果が 1 件も記録されていなかった(同梱タスクの単体試験のフェーズは済みとされているが、結果ファイルに書かれていない)。本タスクの単体試験の実行で一緒に流して記録した(§4.5)。

### 4.4. フェーズ 3: UT-1845 と ID の名乗り

- UT-1845(`test-unit/plate-geometry.yml`): blocked の理由だった `plate-work.ts` の置く・読む・消すは実装済み(`PlateWork.write / read / remove`)だったので、`spec_file` を `test/main/plates/plate-work.test.ts` へ移し `implemented: true` にし、符号化(`createJpegEncoder`)→ `write`(crop・context)→ `read` → `remove` のテストを足した。`image-decode.test.ts` の符号化だけの UT-1845 は残した。
- ID の名乗り: 「AI ラベル付けのライフサイクルの試験」(`inference-process.test.ts` の UT-1630〜1645)は起票の後に `it` で ID を名乗る形になっていて、`check_unit_test_ids` の「名乗りのない受け皿」に AI の帯の ID は UT-2820(`builder-config.test.ts`)と UT-2841(`inference-paths.test.ts`)の 2 件だけだった。この 2 件に題で名乗らせた。残る 28 件(UT-W610・UT-1201〜1226・UT-4043)は 3D モデル・点群の機能のもので本タスクの範囲外。

### 4.5. 単体試験の結果

- 2026-11-07、unit-test-runner(sonnet)。vitest 15 ファイル 197 件・`install-sh.test.sh` 91 件・`install-ps1.test.sh` 32 件がすべて pass。記録した対象は 49 ケース(UT-2029・UT-1845・UT-2028・UT-2815・UT-1908・UT-W1048・UT-1705 と同梱の 43 件)で pass 49 / fail 0 / blocked 0。UT-1845 は blocked から pass へ。
- UT-2838(PowerShell のインストールスクリプト)は pwsh が無く構文解析と `-DryRun` を skip した字句の確かめだけの pass(note と `meta.last_run.not_executed` に記載)。
- 全体回帰とカバレッジは取っていない(対象 49 件以外の結果は前回のまま)。

### 4.6. 実施しなかったこと

- 実物レビュー(`interactive: false` のため省略)。GPU の無い PC での導入の通しは、4 機能の実物レビュー(各 doing タスクのフェーズ 5)で見る。
- 総合試験仕様・機能試験仕様は、要件・機能設計の振る舞いを変えていない(§14.5.7 の 1 行は既存の mesh.md §16.2.1 の写し)ので修正していない。

