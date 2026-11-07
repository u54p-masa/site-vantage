# 干渉チェックに高精度(メッシュ形状)のモードを足し、簡易(外接ボックス)と切り替えて使えるようにする

- ID: 20261107-site-vantage-collision-mesh-mode
- 種別: feature-modify
- 機能: site-vantage
- 起票: 2026-11-07(ユーザー指示「origin/moha-devel-main ブランチで melco 用に実装されている、メッシュモードの干渉チェックをできるようにして。」「今実装されているバウンディングボックスと切り替えて使えるようにして」)
- 状態: done

## 1. 要望

1. origin/moha-devel-main の mmview2 の melco 用の干渉チェック(docs/features の melco-collision。以下 melco)の「高精度(メッシュ形状)」の判定を、SiteVantage の干渉チェックで使えるようにする。
2. 今の「簡易(外接ボックス)」と切り替えて使えるようにする。
3. melco の結果の見せ方(判定の帯・クラスターの一覧と強調・クラスターへのカメラ移動)も写す。

## 2. 前提・判断

- 移植元は作業ツリーに無いので `git show origin/moha-devel-main:<パス>`(`git archive` で取り出し)で読んだ: 設計 `docs/features/melco-collision/{functional-design,detailed-design}.md`、コード `melco-shared/collision-math.ts`・`collision-engine.service.ts`、`melco-collision/melco-collision-panel.ts`・`melco-collision-session.service.ts`・辞書 `melco-collision/i18n/{ja,en}.json`・`melco-shared/i18n/{ja,en}.json`。
- 方式の切り替えは melco の KS-P01 と同じ文言・並び(「簡易モード」「高精度モード」の横並びのボタン、`.seg` の CSS)で操作モードの中身の先頭に置いた。既定は簡易で、今までの判定・結果の文言・見た目は変えない。方式は判定に効く条件として扱う(替えると結果を捨て、自動実行なら判定し直す)。
- 高精度の判定は melco と同じ規則: 表面からの距離が表面マージン(0 以下なら 0.005 m)以内の点を干渉とし、底面を除外なら最下点より下を外し、接地面マージンは最下点から ±の水平な帯を外す。描く点は 2 cm の升目に 1 点・200,000 点まで(打ち切ったら帯に全数と描いた数を添える)。表面マージンは今の「BBoxマージン」の欄の値を使い、高精度のあいだ欄の名前とツールチップを melco の「表面マージン(m)」に替えた。
- メッシュの表面は、簡易物理がすでに作っている `ModelShape`(three-mesh-bvh の BVH。外側の局所 × 尺度の座標 = 干渉チェックの J と同じ)を使い、`ModelShape.near` を足した。形の版と尺度で控えて作り直さない(`ShapeCache`)。
- 判定はこれまでどおりレンダラの全解像度の読み取りの受け手で行い(worker には出さない)、高精度はノードの点を 16,384 点ずつに区切って 12 ms を超えたら譲る(melco と同じ間隔)。進み具合・中止(結果クリア)・自動実行の扱いは今と同じ。
- クラスター(0.25 m の升目の 26 近傍)と行(重ねると黄色の強調、⌖ で視点の移動)は簡易・高精度の両方で出す(簡易は今の結果の文の下に一覧を足す)。判定の帯の 3 色(干渉があり(N クラスター)/ 判定できた範囲では干渉なし / 干渉なし)は高精度の結果の行に出し、読めないノードを欠けとして扱う。
- melco との意図的な差:
  - BVH は部品ごとでなくモデル 1 つに 1 本(尺度を三角形に当ててあるので距離は m のまま正しい。melco は部品ごとの BVH を S3 に索引として置き、許容距離を部品の最大の尺度で割る近似をする)。索引の保存・初回の準備のダイアログ(E-KAN-004)は無い(ローカルで作る)。
  - 三角形の無いモデルは高精度で失敗「高精度モードのデータを準備できませんでした(…)」にした(melco の E-KAN-007 は索引の準備の失敗の文言なので、SiteVantage の文言にした)。
  - クラスターの所属する点は連結成分そのもので決めた(melco は最寄りの重心へ割り当て直すので、隣り合うクラスターで点がずれることがある)。
  - ⌖ はパノラマへ移らず、点群の 3D 表示で今の向きのまま重心を中央に見る位置へ寄る(見る距離は melco の `preferredViewingDistance`)。パノラマの選び方(同じ階・距離)は写していない。
  - 高精度の判定の帯には読めないノードの数(E-KAN-010)を続けない(SiteVantage の付記の行が出す)。走査量の打ち切り(E-KAN-008)は SiteVantage がノードの上限を持たないので出ない。
  - 2 cm の升目は origin(モデルの位置)からの相対の座標で切る(melco はワールド座標)。
  - 簡易の接地面マージンは今までどおり(箱の底面からの帯)。高精度だけ melco の水平な帯にした。
- 写さないもの(理由): 保存済みチェックの一覧・保存と再現(KS-S04・§2.5。SiteVantage には干渉チェックの記録を置く保存先が無い)、モデル表示の 3 択(P12。今の「モデルを非表示」のまま)、melco のゲート(プロファイルごとの出し分けが SiteVantage に無い)。
- 側面除外(P06〜P09)と側面マージン(P10)は今回は写さなかった(作業量の都合。後で足す。§6.61・機能設計 §61.12 に書いた)。
- ユーザー指示により、E2E の実行・UI 画像の撮り直し(`ui/model-collision.png`)・機能試験仕様・総合試験仕様の更新は後でまとめて行う。
- 作業ツリーは起動時に main から切られていて `site-vantage/` が無かったので、clean を確かめてからブランチを site-vantage の HEAD(30f8d936c)に付け直した。

## 3. 変更

- 要件: `requirements/model-collision.md`(§3.61 の導入、REQ-1070〜REQ-1074、§4.61、AC-1540〜AC-1543、§6.61)。
- 機能設計: `functional-design/model-collision.md`(§61 導入・§61.1 の高精度の表面・§61.4.2 の方式と表面マージン・§61.5.4 高精度の判定・§61.6.1 クラスターの一覧・§61.6.2 高精度の判定の帯・§61.7・§61.8・§61.9・§61.11 の対応と melco-collision との対応・§61.12)。
- 詳細設計: `detailed-design/model-collision.md`(§61 導入・§61.1・§61.2・§61.5・§61.6・§61.7・§61.8・§61.10・§61.11、§61.12 高精度の判定・§61.13 クラスター・判定の帯・視点の移動を新設)。
- 単体試験仕様: `test-unit/model-collision.yml`(UT-6800 の既定値に方式を足し、UT-6818〜UT-6829 を足す)、`test-unit.yml` の `meta.parts` の注記。
- コード(renderer): `model-collision/collision-judge.ts`(`CollisionConditions.meshMode`)、`model-collision/collision-mesh-judge.ts` 新規(`meshSurfaceThreshold`・`meshJudgeBox`・`judgeMeshPoints`・`HitThinner`)、`model-collision/collision-clusters.ts` 新規(`clusterPoints`・`verdictKind`・`verdictLine`・`preferredViewingDistance`・`clusterFocusRadius`)、`model-collision/collision-run.ts`(高精度の受け手・譲り・`mesh`・`clusters`)、`physics/model-shape.ts`(`ModelShape.near`)、`services/model-collision.service.ts`(`setMeshMode`・表面の口・失敗 `mesh`・高精度のプレビュー・`hoverCluster`・`focusCluster`・`attachView`)、`view/model3d/collision-points.ts`(`createCollisionHighlight`)、`view/model3d/model3d-layer.ts`(`setCollisionHighlight`・`collisionHighlightCount`)、`app/model3d/model-collision-panel.ts`(方式のボタン・表面マージンの名前・判定の帯・クラスターの行)、`app.config.ts`(表面の口と `ShapeCache`)、`app/viewport.ts`(`attachView` の 2 行)、`i18n/{ja,en}.json`(`model3d.collision` に 12 キーと `failedReason.mesh`)。
- テスト: `test/renderer/model-collision/collision-mesh-judge.test.ts` 新規、`test/renderer/model-collision/collision-clusters.test.ts` 新規、`test/renderer/model-collision/collision-run.test.ts`、`test/renderer/model-collision/collision-judge.test.ts`、`test/renderer/services/model-collision.service.test.ts`、`test/renderer/view/model3d/model3d-layer-collision.test.ts`、`test/renderer/app/model-collision-panel.test.ts`。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`: エラー 0。
- `node scripts/build.ts`: 成功。
- `npx vitest run test/renderer/model-collision test/renderer/services test/renderer/physics test/renderer/view/model3d test/renderer/app`: 127 ファイル・1214 件すべて合格。全体の `npx vitest run` は 6660 件中 6658 件合格で、落ちた 2 件は `test/inference/bim-ifc-webifc.test.ts`(web-ifc の wasm の読み込み。作業ツリーの `node_modules` を本体へのシンボリックリンクにしている環境の問題で、本件の変更とは関係しない)。
- `python3 tests/check_docs_yaml.py --feature site-vantage`・`check_design_refs.py --feature site-vantage`・`check_code_doc_refs.py --feature site-vantage`・`check_i18n_key_refs.py --feature site-vantage`・`check_unit_test_ids.py --feature site-vantage`: エラー 0。`check_spec_source_paths.py` のエラー 6 件は ng-apps の `node_modules` が作業ツリーに無いことによるもの(本件と無関係)。
- E2E・実機の確認はユーザー指示により後で行う。
