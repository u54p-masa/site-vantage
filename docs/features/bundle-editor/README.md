---
feature: bundle-editor
title: NavVis bundle 編集ツール
target: packages/core・packages/cli(Node のコアと CLI)
status: 計画中
---

# NavVis bundle 編集ツール

> アプリ(`packages/bundle-editor-app`)は統合の手順 5 で消した。アプリの設計は SiteVantage の設計書(`docs/features/site-vantage/`)にある。この設計書に残るのはコア(`packages/core`)と CLI(`packages/cli`)の所で、節の番号は消す前のまま(番号は詰めない)。

NavVis の bundle(zip)を事務所の PC で開き、パノラマと点群に写った機密(文書・機器)を対話操作でぼかす・切り取って、IVION へ上げられる新しい bundle を書き出すツール。ここではその土台のコアと CLI を扱う(画面は SiteVantage)。壁打ちの結論は [idea-navvis-bundle-editor.md](../../idea-navvis-bundle-editor.md)。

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
| [20261029-01-bundle-editor-core](../../tasks/done/20261029-01-bundle-editor-core.md) | 新設。bundle(zip)・nvr・Potree 2.0・PLY・プロジェクトファイルの読み書きと CLI(inspect・roundtrip・export・init) | なし(Codex を呼ばない運用。人間の壁打ちで代替) | 単体・機能・総合 |
| [20261102-bundle-editor-exe-extract-once](../../tasks/done/20261102-bundle-editor-exe-extract-once.md) | exe を初回だけ `%LOCALAPPDATA%\bundle-editor` へ展開して残し、2 回目以降は展開せずに起動する(electron-builder の dir + 自前の NSIS)。 | なし | あり(単体。Windows の実機は未) |
