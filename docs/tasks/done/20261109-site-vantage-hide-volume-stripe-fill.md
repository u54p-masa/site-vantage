---
id: 20261109-site-vantage-hide-volume-stripe-fill
type: feature-modify
title: SiteVantage — スペースクリアの塗りを mmview2 と同じにする(底面の黄黒の縞と、塗る範囲「底面のみ / 全面」のトグル)
feature: site-vantage
target: site-vantage/(renderer の view/hide-volume-layer・hide-volume-handles、右パネル「スペースクリア」のコマンドバー、設定 panels.hideVolume、設計書 §62、単体試験 UT-7250 番台、E2E FT-4430 番台)
status: done
created: 2026-11-09
issue: "2026-11-09 ユーザー指示「やって」(前タスク 20261108-site-vantage-hide-volume-mmview2-ops で先送りした底面の縞の塗りと塗る範囲)"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — スペースクリアの塗りを mmview2 と同じにする(機能の修正・改造)

## 1. やりたいこと

スペースクリアの立体の見え方を mmview2 と同じにする。底面を黄色と黒の斜めの縞で半透明に塗り、コマンドバーのトグルで塗る範囲を「底面のみ」と「全面」(底面・側面・上面)で切り替える。前タスク [20261108-site-vantage-hide-volume-mmview2-ops](../done/20261108-site-vantage-hide-volume-mmview2-ops.md) で先送りした分である。

## 2. 決定事項(interactive: false。仕様は mmview2 と同じ。2026-11-08 ユーザー「実物レビュー不要で可能な限り推奨で最後まで進めて」)

- 仕様の元は mmview2 の [pointcloud-hide-volume 機能設計 §2.17](../../features/pointcloud-hide-volume/functional-design/s02c-fill-mode.md)(塗る範囲)と §2.6 の「底面の塗り」「上面の塗り」の行([s01-s02.md](../../features/pointcloud-hide-volume/functional-design/s01-s02.md))、詳細設計は [s04e-fill-mode.md](../../features/pointcloud-hide-volume/detailed-design/s04e-fill-mode.md)。
- 底面の塗り: 形状を表示した立体・ホバーの立体・セッションのプレビューの底面を、黄色と黒の 45 度の縞(不透明度 0.3、縞の幅は m 単位で一定)で塗る。凹形の多角形は形どおり。
- 塗る範囲: 右パネルのコマンドバーのトグル 1 つ(題「側面・上面も塗る」、オン = 全面)。全ての立体にまとめて効き、いつも押せる。側面は辺ごとの縦の長方形に、周に沿った長さと高さで縞を貼る。上面は底面の真上にそろえる。
- 高さのドラッグ中の上面は、今の水色の面(topFill)のまま。全面のときは縞の上面の代わりにこの面を描く。
- 隠れ: 点群の手前だけ塗り、深度は書かず、両面を塗る。SiteVantage は IVION の深度を持たないので、自前の点群の深度と比べる(枠線と同じ扱い)。
- 覚え方: mmview2 の localStorage に当たるものとして、SiteVantage の設定 `panels.hideVolume` に `fill: 'bottom' | 'all'` を足す(既定 bottom。読めない値は bottom)。
- ID の帯: 単体試験 UT-7250〜UT-7279、機能試験 FT-4430〜FT-4439(使用済みでないことを確かめてから使う)。

## 3. フェーズ(impl-first。上から順に。完了したら [x])

- [x] 1. 要件・機能設計を修正(REQ / AC の追加、§62 の「持たない」の行を外す)
- [x] 2. 詳細設計 + 単体試験仕様
- [x] 3. 実装 → 単体試験
- [x] 4. 機能試験仕様 → E2E → デバッグ
- [x] 5. 完了処理(チェック群・README/INDEX・タスクを done へ)

## 4. 記録

### 4.1. 方針

- flow は impl-first(見え方の機能で、実物レビューは省略の指示)。総合試験仕様は SiteVantage では後回し(メモリ「SiteVantage の試験の順」)。

### 4.2. 実施記録

(フェーズごとに追記)
- 要件(opus): §3.62 に REQ-1102(底面の縞の塗り)・REQ-1103(塗る範囲の切り替え)、§5.62 に AC-1598〜AC-1603、§6.62 の「持たない」の行を設定 `panels.hideVolume.fill` の行へ改めた。補った点(塗りにピックが当たらない・トグルの細かい位置は機能設計へ)は推奨どおり採用。lint error 0。
- 機能設計(opus): hide-volume-3d.md に §62.14.11(底面の塗り)・§62.14.12(塗る範囲)を足し、§62.14.1・§62.14.6・§62.14.7・§62.14.10 を改めた。hide-volume.md の §62.1・§62.3(トグル `hide-volume-fill`。「選択した除去を OFF」と「削除」のあいだ)・§62.8(`panels.hideVolume.fill`)・§62.9(口 `hideVolume().fill` = mode と faces)・§62.10〜§62.12、UI イメージを更新。lint error 0。
- 詳細設計(opus): 新パーツ `detailed-design/hide-volume-fill.md`(§62.24.1〜§62.24.11)。新ファイル `view/hide-volume-fill.ts`(縞のテクスチャ・面の幾何の純関数)、`HideVolumeLayer` の子の群に塗りを置き立体ごとに使い回す、設定 `HideVolumePanelSettings.fill`、トグル `hide-volume-fill`、辞書 `hideVolume.command.fillAllFaces`、口 `HideVolumeProbe.fill`。hide-volume.md・hide-volume-session.md・detailed-design.md は参照だけ足した。lint error 0、check_code_refs 0。
- 単体試験仕様(opus): 新パーツ `test-unit/hide-volume-4.yml`(UT-7250〜UT-7279 の 30 件)、既存の UT-6864・6874・6876・6877・6879・7244・7249 の期待を fill に合わせて直した。UT-7262 e は実装の報告で「遠い立体は負の側へ」に改めた(原点は x・y の最小で決まるため)。
- 実装(opus): `view/hide-volume-fill.ts`(新規)、`hide-volume-layer.ts` の塗りの子の群、`viewport.ts` の配線、`bridge-api.ts`・`settings-store.ts` の `fill`、右パネルのトグル `hide-volume-fill` と絵柄、辞書、試験の口。UT-7259 b は三角形 0 枚でも側面を辺から立てる読み。typecheck と関係の vitest が通り、検査はすべて exit 0。
- 単体試験(opus): 対象 42 件すべて pass(新規 30・期待を直した 12)。全件 7,266 件のうち 11 件が負荷の時間切れで落ち、単独で流し直して pass(本件と無関係)。hide-volume-fill.ts の分岐が 86.36 で未達だったため、オーケストレータが UT-7259 f・UT-7279 f を足して 100(22/22)にした。
- 機能試験仕様(opus): 新パーツ `test-functional/hide-volume-3.yml`(FT-4430〜FT-4436)、§2.20 に口 HL・手順 HY / HU を追記。AC-1601 と立体の中からの見え方は単体試験に任せた。
- E2E(opus): `e2e/hide-volume-3.spec.ts` を新設し 7 件すべて pass(SwiftShader。縞は単色の材質で陰影に依らないので既存の運用どおり画素で判定)。しきい値は仮の値のまま足りた。参考: 底面を床にじかに置くと、除去 OFF で浮かせたときの約 84% の黄が見える(床の点とのちらつきで 1〜2 割欠ける)。

### 4.3. 結果

- 単体 42 件・E2E 7 件すべて pass。カバレッジの目標を満たした。
- 積み残し: なし。操作と表示の残りの違いは [20261109-site-vantage-hide-volume-mmview2-parity](../doing/20261109-site-vantage-hide-volume-mmview2-parity.md) で扱う。
