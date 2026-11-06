---
id: 20261106-site-vantage-model-collision
type: feature-add
title: SiteVantage — 配置した 3D モデルと点群の干渉チェック(mmview2 のバウンディングボックスの方式)
feature: site-vantage
target: site-vantage/(renderer の 3D モデルの区画の干渉チェックの操作と結果、点群の点の読み出し、干渉した点の表示、設定の保存)
status: doing
created: 2026-11-06
issue: "2026-11-06 のユーザー指示「干渉チェックの機能を付けて、mmview2 に実装されているバウンディングボックスでやる方法で OK」"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — 3D モデルと点群の干渉チェック(機能の追加)

## 1. やりたいこと

配置した 3D モデル(機能 model3d)が現場の点群と干渉しているかを調べる。mmview2 の搬入経路の干渉チェック(docs/features の carryin-collision)のうち「CAD モデル単独の干渉チェック」と同じ、モデルのバウンディングボックスの中に入る点群の点を数えて示す方式で行う。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- 干渉チェックの機能を付ける。mmview2 に実装されているバウンディングボックスでやる方法でよい。

オーケストレータが置いた前提:

- 対象は配置済みの 3D モデル 1 つずつ(選んでいるモデル)。搬入経路(carryin-route)の経路一括(フレーム生成・実行制御)は SiteVantage に経路の機能が無いので対象外。
- 判定の箱は mmview2 と同じく、モデルの Mesh の有限な頂点から集めた局所の箱を、モデルの配置(位置・向き・尺度)で置いた有向の箱(carryin-collision の「判定に使うモデルの箱」の決定どおり)。床の点を除く地面の余裕(mmview2 の `DEFAULT_GROUND_MARGIN_METERS`)と、判定のパラメータは mmview2 の `COLLISION_CHECK_CONFIG` と同じ既定値にする(値は mmview2 の詳細設計から写し、SiteVantage の詳細設計に出所を書く)。
- 点の出所は SiteVantage のローカルのキャッシュ(ダウンロード済みの `.nvr` と普段使いの記録)。箱と交わるノードの点を、表示の LOD に依らず最も深い段まで読む(体積の計測が「計算のために持つ点」を読む口を使い回す。機能 volume の詳細設計 §10 の読み出し)。読めないノードがあれば件数を添えて結果に出す(失敗にしない)。
- 結果: 箱の中の点の数・箱の大きさ・読んだノード数と点の数・処理時間。干渉した点は 3D 表示で目立つ色(赤)で描き(点群の上に深度の判定なし。上限 20 万点まで描き、超えたら間引く)、結果の区画に「干渉した点を表示」「モデルを非表示」の切替を置く(mmview2 の結果側の操作に倣う)。モデルを動かす・消す・サイトを替えると結果を捨てる。
- UI: 右パネルの「3D モデル」の区画(model3d)に「干渉チェック」の操作(実行ボタンと、実行中の中止、結果の要約)を足す。mmview2 の操作モードの作り替え(model3d-collision-check-op-mode)の UI を参考にしつつ、SiteVantage の区画の流儀に合わせる。
- 計算はメイン(Node)側で行う(点の読み出しがメインにあるため)。進捗を IPC で renderer へ返し、中止できる。
- 保存: 判定のパラメータ(地面の余裕など)は表示設定に持たず、既定値で始めて区画で変えられるようにする(セッションの間だけ)。
- 正常系の基本だけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は不要。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件・機能設計・詳細設計 — `requirements/model-collision.md`(新規。REQ/AC は既存の最大の続き)、機能設計 `functional-design/model-collision.md`(新しい章番号。`functional-design.md` の目次とパーツの一覧に足す)、詳細設計 `detailed-design/model-collision.md`、UI イメージ `ui/model-collision.drawio`/`.png`。model3d(§13)と volume(§10)の該当の節に関係の行を足す(既存の節番号を変えない)
- [ ] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/model-collision.yml`・`test-functional/model-collision.yml`(新規。`test-unit.yml`・`test-functional.yml` に登録)
- [ ] 3. 実装 → 単体試験(有向の箱の判定の純関数、メインの読み出しと判定、IPC、区画、干渉した点の表示)
- [ ] 4. 正常系の E2E — 新規 `e2e/model-collision.spec.ts`(偽 IVION。モデルを点群に重ねて置いて実行すると箱の中の点の数が 1 以上で赤い点が描かれ、点群の外へ動かすと 0 になり、結果の切替が効く)

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
