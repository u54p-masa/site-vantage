---
id: 20261109-site-vantage-hide-volume-stripe-fill
type: feature-modify
title: SiteVantage — スペースクリアの塗りを mmview2 と同じにする(底面の黄黒の縞と、塗る範囲「底面のみ / 全面」のトグル)
feature: site-vantage
target: site-vantage/(renderer の view/hide-volume-layer・hide-volume-handles、右パネル「スペースクリア」のコマンドバー、設定 panels.hideVolume、設計書 §62、単体試験 UT-7250 番台、E2E FT-4430 番台)
status: doing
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

- [ ] 1. 要件・機能設計を修正(REQ / AC の追加、§62 の「持たない」の行を外す)
- [ ] 2. 詳細設計 + 単体試験仕様
- [ ] 3. 実装 → 単体試験
- [ ] 4. 機能試験仕様 → E2E → デバッグ
- [ ] 5. 完了処理(チェック群・README/INDEX・タスクを done へ)

## 4. 記録

### 4.1. 方針

- flow は impl-first(見え方の機能で、実物レビューは省略の指示)。総合試験仕様は SiteVantage では後回し(メモリ「SiteVantage の試験の順」)。

### 4.2. 実施記録

(フェーズごとに追記)
