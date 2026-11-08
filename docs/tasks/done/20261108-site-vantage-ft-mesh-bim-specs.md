---
id: 20261108-site-vantage-ft-mesh-bim-specs
type: regression
title: SiteVantage — メッシュ化・タイル化メッシュ・部材の当てはめ・オブジェクト化の機能試験のケース ID を名乗る E2E の spec を書き、環境 I で流す
feature: site-vantage
target: site-vantage/e2e/ft-mesh.spec.ts、site-vantage/e2e/ft-mesh-tiled.spec.ts、site-vantage/e2e/ft-bim.spec.ts、site-vantage/e2e/ft-bim-residual.spec.ts、site-vantage/e2e/support/mesh-ft.ts、site-vantage/e2e/support/bim-ft.ts、docs/features/site-vantage/test-functional/{mesh,mesh-tiled,bim,bim-residual}.yml
status: done
created: 2026-11-08
issue: "2026-11-08 ユーザー指示「E2E をすすめて」。mesh・mesh-tiled・bim・bim-residual の見本の spec は各節の正常系をなぞるだけで、機能試験のケース(FT-1100〜FT-1114・FT-1200〜FT-1215・FT-1300〜FT-1311・FT-1400〜FT-1411)を ID で名乗る spec が無く、ケースごとの合否を記録できなかった"
interactive: false
flow: test-only
---

# SiteVantage — メッシュ化・BIM の機能試験の spec

## 1. 要望

- 機能試験仕様 `test-functional/{mesh,mesh-tiled,bim,bim-residual}.yml` の active のケースを ID で名乗る E2E の spec を書き、環境 I(`site-vantage/inference/.venv` の本物の推論の部品)で 1 本ずつ流す。yml を今の UI と設計に合わせ、`spec_file` と `implemented: true` を付ける。

## 2. 前提・判断

- 見本の spec(`mesh.spec.ts` ほか 4 本)は触らず、`ft-` を冠した 4 本の spec と、共通の補助 `e2e/support/mesh-ft.ts`・`e2e/support/bim-ft.ts` を足した(`e2e/support/app.ts` は触らない)。
- 重い処理(面張り・タイル化・当てはめ・オブジェクト化)は 1 本の test で 1 回起こし、同じ結果で見られるケースを束ねた。test の題は主のケースの ID で、束ねたケースを題の末尾と test の前のコメントに書いた。束ねた test では、後のケースを判定できるよう、先のケースの期待のうち実装と食い違うものを `expect.soft` にした(落ちたことは test の失敗として残る)。
- 時間を抑えるため点の間隔を定義より粗くした: Mesh 部屋 3 cm・Mesh 大部屋 5 cm・ボクセル 5 cm(見本と同じ)、Room 棟 1 cm(定義 5 mm。FT-1201 は 5 mm でも流した)、Room+ 棟 2 cm(見本と同じ。FT-1410 は 5 mm)。間隔は環境変数 `SV_FT_BIM_SPACING` で変えられる。
- devcontainer に CUDA の GPU が無いので、gpu の形の導入でも推論の部品の調べが機器を返さず、穴の補完と指摘が noGpu・noSentenceTier で飛ぶ。それに依る期待は spec が annotation の blocked に残して確かめない。
- 実効のレンダラは `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`(機能試験仕様 §2.1 の起動の形)。画の比較(D)は SwiftShader の画で判定した。
- 口 P の `pickAt` はメッシュ化の層の面を `mesh` と返さない(3D モデルだけ)ので、手順 MP の代わりに、面を削るモードで 64 px の格子の画素を押して `mesh-selected` が出る画素を使った(yml の note に書いた)。
- 口 T の `meshTiledRun` は途中の結果が無いと null を返す(`test-probe.ts` の説明は state idle と書く)。spec は null を idle と読む。
- コードは直していない(見つけた食い違いは §5 に残し、直すかどうかは呼び手に任せる)。`test-functional-results.yml` と `test-functional.yml` の `meta.parts` は触らない。
- 実 IVION(kke)にログインする spec は流していない。E2E は同時に 1 本だけ流した。push はしない。

## 3. 変更

- spec: `site-vantage/e2e/ft-mesh.spec.ts`(10 本の test で FT-1100〜FT-1114)、`ft-mesh-tiled.spec.ts`(8 本で FT-1300〜FT-1311)、`ft-bim.spec.ts`(7 本で FT-1200〜FT-1215)、`ft-bim-residual.spec.ts`(8 本で FT-1400〜FT-1411)。
- 補助: `e2e/support/mesh-ft.ts`(起動と手順 MB・口 R / T / P・面を削る画素・手順 SD・PLY の読み(箱の角を考える)・画の半分)、`e2e/support/bim-ft.ts`(起動・部屋の座標と呼び名・行と詳細の操作・確かめのダイアログ・保存のダイアログ・IFC と GLB の読み)。
- yml: 4 ファイルの active の 55 件に `implemented: true` と `spec_file` を足した。手順・期待を改めたケース: FT-1102(進捗の分母を「行う段階の数」に。機能設計 §16.10.2)、FT-1108(一覧の削除の確かめは dialog-confirm)、FT-1112(カテゴリの無いライブラリでは新しいカテゴリの名前を入れる)、FT-1301(階の全体の範囲はサイトの軸にそろえた矩形で 6.9 × 5.6 × 3.0。機能設計 §18.2.1)、FT-1210・FT-1211・FT-1407(プロパティセットの MemberId・GLB の extras の memberId)、FT-1404(詳細の「消す」は確かめを出さない)。note を足したケース: FT-1106・FT-1108・FT-1109(手順 MP の代わり)、FT-1302(口 T の null)、FT-1202(手順 C と D の代わりに同じ箱を手順 CB で置く)。

## 4. 確認

- `node scripts/build.ts --production --test-hooks` の後、`xvfb-run -a npx playwright test e2e/<spec> -g '<ID>' --output ../temp/site-vantage-ft/_pw-out-*` で 1 本ずつ流した。ケースごとの判定は §4.1。
- `python3 tests/check_docs_yaml.py --feature site-vantage`・`check_design_refs.py --feature site-vantage`・`check_unit_test_ids.py --feature site-vantage` は exit 0。

### 4.1. ケースごとの判定

55 件: 合格 40・不合格 11・実施不能 4。

| 部品 | 合格 | 不合格 | 実施不能 |
|---|---|---|---|
| メッシュ化(FT-1100〜FT-1114) | FT-1101・FT-1102・FT-1105・FT-1106・FT-1107・FT-1108・FT-1111・FT-1112・FT-1113・FT-1114 | FT-1103・FT-1109 | FT-1100・FT-1104・FT-1110 |
| タイル化メッシュ(FT-1300〜FT-1311) | FT-1300・FT-1304・FT-1305・FT-1306・FT-1308・FT-1309・FT-1310・FT-1311 | FT-1301・FT-1302・FT-1303・FT-1307 | — |
| 部材の当てはめ(FT-1200〜FT-1215) | FT-1200・FT-1202・FT-1203・FT-1204・FT-1205・FT-1206・FT-1207・FT-1208・FT-1209・FT-1210・FT-1211・FT-1212・FT-1214・FT-1215 | FT-1201・FT-1213 | — |
| オブジェクト化(FT-1400〜FT-1411) | FT-1400・FT-1403・FT-1404・FT-1405・FT-1406・FT-1407・FT-1408・FT-1411 | FT-1401・FT-1409・FT-1410 | FT-1402 |

- 実施不能の理由: FT-1100(飛ばす段階が無い)・FT-1104(補完の面が 0 より多い・指摘の一覧)・FT-1110(飛ばす理由が「条件で切った」)は GPU(CUDA)の無いホストで判定できない。FT-1402(補完の面の印の入切で画が変わる)は cpu の形で補完の面が無く、S2 と S3 の差が雑音の大きさ(D 0.000)。どれも他の期待は合格。
- 不合格の事象(実装と機能設計・機能試験仕様の食い違い):
  - FT-1103: 統計に機能設計 §16.8.2 の「条件」(データセットの名前・推論の部品の形・実行した日時)と「飛ばしたパノラマ」が無い(`mesh-section.ts` の `statsLines`)。
  - FT-1109: クロップを切ってから「やり直す」と「範囲がクロップの箱と合いません」(rangeMismatch)で失敗する。機能設計 §16.8.2 は結果の箱で作り直す。
  - FT-1301: 閾値に収まる階の全体(Mesh 部屋 6.9 × 5.6 m)でも「タイルに分けます: 1 × 1 = 1 タイル」とタイル化の流れになり、mesh-run が出ない(`mesh-section.ts` の `useTiled` が階の全体をいつもタイル化にする)。機能設計 §18.2.1 の振り分けは 1 つの箱として流す。
  - FT-1302: 見積もりの確認の範囲にデータセットの名前(mesh-room-tiled)が無い(`tiled-confirm.ts`)。
  - FT-1303: mesh-tiled-counts の和が 4 を超える(例「済み 0・失敗 0・飛ばした 0・実行中 1・待ち 4」)。待ちが実行中のタイルを含んでいる(`tiled-progress.ts` が `counts().wait` をそのまま出す)。
  - FT-1307: 保存した .svtiles を再起動の後に一覧から開くと、名前の行が「(保存していません)」で「タイル 保存」にならない。タイル・面の数・状態は合う。
  - FT-1201: 1 cm では北の壁の上端が 2.61 m(期待 2.8 ± 0.05)。定義の 5 mm では南の壁の開口(幅 0.9・高さ 2.1)が作られない。他(壁 4・東の壁の厚み 120 mm・北の開口・床と天井・柱 3・配管 2・runs)は合う。
  - FT-1213: 同じ範囲の再実行で、範囲の候補の床が置き換わらずに残り(床の厚みの箱の中心が階の下端 zMin の下にあるため範囲の外と見なされる)、新しい床の候補と二重になる。結果も「置き換えた候補 7 件」(期待は R0 の候補の数 8)。
  - FT-1401: 箱 A〜C のほかに、壁の開口の脇などの説明されない点からオブジェクトができる(2 cm で 6 件・塊 6、1 cm では箱 A〜C が無く 5 件)。箱 A の外接箱は角が約 90° で x と y の辺が入れ替わって表される(同じ箱として合格と読んだ)。
  - FT-1409: 「残りをオブジェクト化」の再実行で確かめが 2 回出る(1 回目はオブジェクトの文、2 回目は部材の当てはめの文「承認・人が直した・却下の部材 2 件は変えず…」)。`bim-objectify-section.ts` の `run` の確かめに続いて、`app.config.ts` の `confirmReplace` も確かめる。他の期待(確定のオブジェクトが残り、箱 C の候補だけが置き換わり、部材の当てはめの再実行でオブジェクトが変わらない)は合う。
  - FT-1410: 捨てる塊の点の数 100,000 は再起動後も残るが、5 mm でも 100,000 点以上の塊が無く、オブジェクト化が「まとまりが見つかりませんでした」で失敗して実行の記録に条件が残らない(試験仕様の閾値の見直しか、全部捨てたときの扱いを決める必要がある)。

## 5. 残した課題

- §4.1 の不合格 11 件は、実装を直すか試験仕様・設計を見直すかの判断を呼び手に任せる(このタスクではコードを直していない)。
- 試験の口の不足: 口 P の `pickAt` がメッシュ化の層の面を返さない(手順 MP が書いたとおりには行えない)。口 T の `meshTiledRun` が途中の結果の無いとき・開き直した直後に null を返す(`test-probe.ts` の説明と違う)。
- `test-functional.md` §2.9 の「削除は `dialog-remove`」は、メッシュ化の一覧の削除では `dialog-confirm` だった(FT-1108 の手順は直したが §2.9 の文は残した)。
- GPU のある環境(環境 I に CUDA の機器)で FT-1100・FT-1104・FT-1110 を、補完を行う形で FT-1402 を流し直す。
- FT-1303 の「和が 4」の判定を 1 回だけ記録する形に直した後は流し直していない(tsc は通る)。
- `test-functional-results.yml` は調整役が書いた(2026-11-08。55 件を pass 40・fail 11・blocked 4 で記録し、是正は `../doing/20261108-site-vantage-ft-mesh-bim-fixes.md` に起票)。
