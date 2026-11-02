---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-11-02
---

# 機能設計書 — NavVis bundle 編集ツール

> V字の中段。要件をどう実現するかを機能レベルで設計する。上位: [`requirements.md`](requirements.md) / 対になる試験仕様: [`test-functional.md`](test-functional.md)(機能試験 = E2E)。

## 本文の分割(目次)

本文は下表のファイルへ分けてある(規約: rvc-dev-model の `docs/writing-conventions.md` §4)。節番号(§)は通しで振ってあるので、「functional-design.md §n.m」への参照は下表で該当ファイルを引いてから § を辿る。節を追加・修正するときは該当ファイル側を編集する(このファイルへ書き戻さない)。

| 節 | ファイル |
|---|---|
| 1. アーキテクチャ設計(1.1.〜1.6.) | [01-02-architecture-cli.md](functional-design/01-02-architecture-cli.md) |
| 2. フロントエンド・UI 機能設計のうち CLI(2.1.〜2.5.) | [01-02-architecture-cli.md](functional-design/01-02-architecture-cli.md) |
| 2. フロントエンド・UI 機能設計のうちデスクトップアプリ(2.6.〜2.16。2.8. を除く) | [02-app-ui.md](functional-design/02-app-ui.md) |
| 2. フロントエンド・UI 機能設計のうちデータセットとパノラマの一覧(2.8.) | [09-dataset-list.md](functional-design/09-dataset-list.md) |
| 2. フロントエンド・UI 機能設計のうち点群のクロップ(2.10.8.) | [11-cloud-crop.md](functional-design/11-cloud-crop.md) |
| 2. フロントエンド・UI 機能設計のうち点群の品質(2.10.10.) | [12-cloud-quality.md](functional-design/12-cloud-quality.md) |
| 2. フロントエンド・UI 機能設計のうち 2D 地図の回転(2.13.3.) | [13-map-rotate.md](functional-design/13-map-rotate.md) |
| 2. フロントエンド・UI 機能設計のうちアプリの編集(2.17.〜2.27.) | [05-app-edit-ui.md](functional-design/05-app-edit-ui.md) |
| 2. フロントエンド・UI 機能設計のうちパノラマの正距円筒の表示(2.28.) | [07-pano-equirect.md](functional-design/07-pano-equirect.md) |
| 2. フロントエンド・UI 機能設計のうち点群表示のマーカーの遮蔽と高さ(2.11.4.) | [15-marker-occlusion.md](functional-design/15-marker-occlusion.md) |
| 2. フロントエンド・UI 機能設計のうち点群表示と 2D 地図の背景色(2.13.4.) | [16-view-background.md](functional-design/16-view-background.md) |
| 2. フロントエンド・UI 機能設計のうち左右の列の大きさとパノラマの全周(2.6.1.) | [17-panel-layout.md](functional-design/17-panel-layout.md) |
| 2. フロントエンド・UI 機能設計のうちデータセットごとの点群の表示(2.11.3.) | [08-cloud-dataset-visibility.md](functional-design/08-cloud-dataset-visibility.md) |
| 2. フロントエンド・UI 機能設計のうち垂直のボリューム(2.29.) | [10-vertical-volume.md](functional-design/10-vertical-volume.md) |
| 2. フロントエンド・UI 機能設計のうち自由の点群マスク(2.30.) | [18-free-volume.md](functional-design/18-free-volume.md) |
| 2. フロントエンド・UI 機能設計のうちパノラマ表示での点群マスクの遮蔽(2.31.) | [19-pano-depth-occlusion.md](functional-design/19-pano-depth-occlusion.md) |
| 2. フロントエンド・UI 機能設計のうち点群の重なりの整理(2.32.) | [20-cloud-overlap-winner.md](functional-design/20-cloud-overlap-winner.md) |
| 2. フロントエンド・UI 機能設計のうちマスクのサムネイル(2.33.) | [21-mask-thumbnails.md](functional-design/21-mask-thumbnails.md) |
| 2. フロントエンド・UI 機能設計のうち NVD(2.34.) | [22-nvd.md](functional-design/22-nvd.md) |
| 3. サーバサイド機能設計(3.1.〜3.14.) | [03-core.md](functional-design/03-core.md) |
| 3. サーバサイド機能設計のうち編集から使う core の口(3.15.〜3.16.) | [06-app-edit-flow.md](functional-design/06-app-edit-flow.md) |
| 4. 主要な処理の処理方式・シーケンスのうち書き出し(4.1.〜4.8.) | [04-05-sequence-mapping.md](functional-design/04-05-sequence-mapping.md) |
| 4. 主要な処理の処理方式・シーケンスのうちアプリの閲覧(4.9.〜4.16.) | [04-app-viewer.md](functional-design/04-app-viewer.md) |
| 4. 主要な処理の処理方式・シーケンスのうちアプリの編集(4.17.〜4.27.) | [06-app-edit-flow.md](functional-design/06-app-edit-flow.md) |
| 4. 主要な処理の処理方式・シーケンスのうち正距円筒の表示(4.28.) | [07-pano-equirect.md](functional-design/07-pano-equirect.md) |
| 5. 対応関係 | [04-05-sequence-mapping.md](functional-design/04-05-sequence-mapping.md) |
