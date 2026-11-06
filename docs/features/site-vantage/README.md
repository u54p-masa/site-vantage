---
feature: site-vantage
title: SiteVantage
target: site-vantage/
status: 開発中
---

# SiteVantage

IVION の点群・パノラマ・POI(将来は 3DGS)をデータソースにして、ローカル PC で分析するデスクトップツール(Electron + Angular 22)。今の範囲は、選んだインスタンスの選んだサイトの点群表示まで。

## 1. ドキュメント

| V字 | ドキュメント |
|---|---|
| 要件 | [requirements.md](requirements.md) |
| 機能設計 | [functional-design.md](functional-design.md) |
| 詳細設計 | [detailed-design.md](detailed-design.md) |
| 総合試験 | [test-system.md](test-system.md) |
| 機能試験(E2E) | [test-functional.md](test-functional.md) |
| 単体試験 | [test-unit.md](test-unit.md) |
| 索引 | `INDEX.md`(生成物。§ → ファイル → 要約。読む § をここで決める。雛形には無く、機能フォルダを作ってから生成する) |

試験ケースの定義は `test-*.yml`、実行結果は `test-*-results.yml`。レビュー記録・実施記録はタスクファイルにある(下表)。

## 2. 関連タスク

1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。

| タスク | 変更の要点 | レビュー | 実施 |
|---|---|---|---|
| [20261106-site-vantage-model-physics-lite](../../tasks/done/20261106-site-vantage-model-physics-lite.md) | 3D モデルの簡易物理(§65。クロップの箱の中の占有の索引で、落として置く・当たったら止まる) | なし | 単体・機能 |
| [20261106-site-vantage-gizmo-redraw](../../tasks/done/20261106-site-vantage-gizmo-redraw.md) | 3D モデルのロック解除・選び直し・モード切替・座標系・参照の変更で描き直しを頼む(ギズモが次の描画まで出なかった) | なし | 単体・機能 |
| [20261106-site-vantage-hide-volume-outline](../../tasks/done/20261106-site-vantage-hide-volume-outline.md) | スペースクリアの立体の枠線を 3D 表示に常時描く(§62.14)。2D フロアマップのドラッグを地図棟で E2E に | なし | 単体・機能 |
| [20261104-site-vantage-mesh-bim-followups](../../tasks/done/20261104-site-vantage-mesh-bim-followups.md) | 導入のダイアログに CPU のみの形の申し出(§17.7.12)。UT-1845 の blocked の解消、同梱の 43 件の結果の記録、ID の名乗り | なし | 単体 |
