---
id: 20261104-site-vantage-mesh-bim-followups
type: feature-modify
title: SiteVantage — メッシュ化・部材の当てはめの 4 機能の統合で残った、機能をまたぐ残件
feature: site-vantage
target: site-vantage/(推論の部品の導入のダイアログ、AI ラベル付けと文字の読み取りの単体試験)
status: doing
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

- [ ] 1. 導入のダイアログの `continueCpu` のボタン(詳細設計 → 単体試験仕様 → 実装 → 単体試験)
- [ ] 2. 振り直した ID の申し送りと突き合わせ
- [ ] 3. UT-1845 の blocked の解消と、AI ラベル付けのライフサイクルの試験への ID の付与

## 4. 記録
