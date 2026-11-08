---
id: 20261108-site-vantage-ft-mesh-bim-fixes
type: bugfix
title: SiteVantage — メッシュ化・タイル化メッシュ・部材の当てはめ・オブジェクト化の機能試験(FT-1100〜FT-1411)で見つかった実装と設計の食い違い 11 件の是正
feature: site-vantage
target: site-vantage/src/renderer/app/mesh/(mesh-section.ts・tiled-confirm.ts・tiled-progress.ts・保存した .svtiles の名前の行)、site-vantage/src/renderer/app/bim/(bim-objectify-section.ts・再実行の置き換えの範囲判定)、site-vantage/src/renderer/app/app.config.ts(confirmReplace)、site-vantage/inference/(壁の上端・開口・残りの点のオブジェクト化・捨てる塊の閾値)、site-vantage/src/shared/test-probe.ts(口 P・口 T)、docs/features/site-vantage/test-functional/{mesh,mesh-tiled,bim,bim-residual}.yml
status: doing
created: 2026-11-08
issue: "2026-11-08 にメッシュ化・BIM の機能試験のケース ID を名乗る E2E(タスク 20261108-site-vantage-ft-mesh-bim-specs)を環境 I で流し、active 55 件のうち 11 件が fail(実装と機能設計・機能試験仕様の食い違い)、4 件が blocked(CUDA の GPU が無い)。結果は test-functional-results.yml に記録済み。コードは直していない"
interactive: false
flow: design-first
---

# SiteVantage — メッシュ化・BIM の機能試験の不合格 11 件の是正

## 1. 症状

タスク `20261108-site-vantage-ft-mesh-bim-specs` §4.1 の不合格 11 件。証跡は `temp/site-vantage-ft/_pw-out-ft*/` の error-context(worktree `agent-ae1bd06cc12d0b647`)と `test-functional-results.yml` の各 note。

### 1.1. 実装の不具合とみなせるもの(設計が明確)

- **FT-1103** 統計に機能設計 §16.8.2 の「条件」(データセットの名前・推論の部品の形・実行した日時)と「飛ばしたパノラマ」が無い(`mesh-section.ts` の `statsLines`)。
- **FT-1109** クロップを切ってから「やり直す」を押すと `rangeMismatch` で失敗する。機能設計 §16.8.2 は結果の箱で作り直す決まり。
- **FT-1301** 閾値に収まる階の全体でも「1 × 1 = 1 タイル」のタイル化の流れになり `mesh-run` が出ない(`mesh-section.ts` の `useTiled` が階の全体をいつもタイル化にする)。機能設計 §18.2.1 は 1 つの箱として流す。
- **FT-1302** 見積もりの確認の範囲にデータセットの名前が無い(`tiled-confirm.ts`)。
- **FT-1303** `mesh-tiled-counts` の状態ごとの数の和がタイル数を超える。待ちが実行中のタイルを含む(`tiled-progress.ts` が `counts().wait` をそのまま出す)。
- **FT-1307** 保存した .svtiles を再起動の後に一覧から開くと、名前の行が「(保存していません)」のまま。
- **FT-1213** 同じ範囲の再実行で範囲の候補の床が置き換わらずに残り、新しい床の候補と二重になる(床の厚みの箱の中心が階の下端 zMin の下にあり範囲の外と見なされる)。
- **FT-1409** 「残りをオブジェクト化」の再実行で確かめが 2 回出る(`bim-objectify-section.ts` の `run` の確かめの後に `app.config.ts` の `confirmReplace` も確かめる)。

### 1.2. 精度・閾値の見直し(設計か試験仕様の判断が要る)

- **FT-1201** Room 棟 1 cm で北の壁の上端が 2.61 m(期待 2.8 ± 0.05)。定義の 5 mm では南の壁の開口(幅 0.9・高さ 2.1)が作られない。
- **FT-1401** 箱 A〜C のほかに壁の開口の脇などの残りの点からもオブジェクトができる(2 cm で 6 件、1 cm では箱 A〜C が出ずに 5 件)。
- **FT-1410** 捨てる塊の点の数 100,000 は残るが、5 mm でも 100,000 点以上の塊が無く「まとまりが見つかりませんでした」で失敗して実行の記録に条件が残らない。閾値の見直しか、全部捨てたときの扱い(記録を残すか)を決める。

### 1.3. 試験の口の不足(仕様どおりに手順を行えない)

- 口 P の `pickAt` がメッシュ化の層の面を返さない(手順 MP の代わりに面を削るモードで画素を探している。FT-1106・FT-1108・FT-1109)。
- 口 T の `meshTiledRun` が途中の結果が無いとき・開き直した直後に null を返す(`test-probe.ts` の説明は state idle)。
- `test-functional.md` §2.9 の「削除は `dialog-remove`」が、メッシュ化の一覧の削除では `dialog-confirm`(FT-1108 の手順は直してある。§2.9 の文を直すか、実装をそろえる)。

## 2. 進め方

- §1.1 は設計を正として実装を直す(詳細設計・単体試験仕様・単体テストを同じコミットで合わせる)。
- §1.2 は 1 件ずつ、推論の部品を直すか、機能設計・機能試験仕様の期待(間隔・閾値・許容)を見直すかを判断して記録する。
- §1.3 は口を設計(詳細設計の test-probe の節)に合わせて足し、spec の代替の手順を元の手順 MP に戻す。
- 直したら環境 I で該当の spec(`e2e/ft-mesh.spec.ts`・`ft-mesh-tiled.spec.ts`・`ft-bim.spec.ts`・`ft-bim-residual.spec.ts`)を 1 本ずつ流し、`test-functional-results.yml` の該当エントリだけを書き換える。E2E は同時に 1 本。
- blocked の 4 件(FT-1100・FT-1104・FT-1110・FT-1402)は CUDA の GPU のあるホストで流し直す(このタスクの範囲外)。
