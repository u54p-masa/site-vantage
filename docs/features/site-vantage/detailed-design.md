---
feature: site-vantage
title: SiteVantage — IVION のサイトの点群表示
updated: 2026-11-22
---

# 詳細設計書 — SiteVantage — IVION のサイトの点群表示

> V字の下段。上位: [`functional-design.md`](functional-design.md) / 対になる試験仕様: [`test-unit.md`](test-unit.md)(単体試験)。
>
> この文書は地図であり、正はコードとテスト。主題は移植の地図で、各ファイルの移植元と変更点、移植元に無い契約だけを書く。

本文は下表のファイルへ分けてある。**節番号(§)は通し番号**なので、「detailed-design.md §n.m」への参照は下表で該当ファイルを引いてから § を辿る。**節を追加・修正するときは該当ファイル側を編集する**。

| 節 | ファイル |
|---|---|
| 1. ファイル構成設計 | 本ファイル |
| 2. データ詳細設計 | 本ファイル |
| 3. I/F 詳細設計 | 本ファイル |
| 4. 関数・クラス等プログラムレベル設計 | 本ファイル |
| 5. 主要な処理のプログラムレベル処理フロー | [detailed-design/base-s05.md](detailed-design/base-s05.md) |
| 6. 対応関係 | 本ファイル |
| 7. 既知の制約 | 本ファイル |
| 8. ディスクキャッシュとサイトの PIN | [detailed-design/cache.md](detailed-design/cache.md) |
| 9. POI の表示 | [detailed-design/poi.md](detailed-design/poi.md) |
| 10. 点群のクロップ表示 | [detailed-design/crop.md](detailed-design/crop.md) |
| 11. 体積の計算 | [detailed-design/volume.md](detailed-design/volume.md) |
| 12. 点群のドールハウス表示・オービット・階の切り取り・点の描き方 | [detailed-design/dollhouse.md](detailed-design/dollhouse.md) |
| 13. 点をピックして測る計測 | [detailed-design/measure.md](detailed-design/measure.md)(〜§13.15)・[detailed-design/measure-2.md](detailed-design/measure-2.md)(§13.16・§13.18)・[detailed-design/measure-map.md](detailed-design/measure-map.md)(§13.17)・[detailed-design/measure-units.md](detailed-design/measure-units.md)(§13.19)・[detailed-design/measure-map-edit.md](detailed-design/measure-map-edit.md)(§13.21)・[detailed-design/measure-coords.md](detailed-design/measure-coords.md)(§13.22) |
| 14. 3D モデルの配置とライブラリ | [detailed-design/model3d.md](detailed-design/model3d.md)(〜§14.4)・[detailed-design/model3d-2.md](detailed-design/model3d-2.md)(§14.5〜)・[detailed-design/model3d-3.md](detailed-design/model3d-3.md)(§14.14) |
| 15. パノラマの物の切り出しと点群のラベル付け | [detailed-design/ai-label.md](detailed-design/ai-label.md)(15.1〜15.5)・[ai-label-run.md](detailed-design/ai-label-run.md)(15.6〜) |
| 16. プレートの読み取り | [detailed-design/plate.md](detailed-design/plate.md)(16.1〜)・[plate-run.md](detailed-design/plate-run.md)(16.8〜) |
| 17. 箱の中の点群のメッシュ化とパノラマによる修正 | [detailed-design/mesh.md](detailed-design/mesh.md)(§17〜§17.3)、[detailed-design/mesh-main.md](detailed-design/mesh-main.md)(§17.4〜§17.6)、[detailed-design/mesh-infer.md](detailed-design/mesh-infer.md)(§17.7〜§17.13) |
| 18. 部材の当てはめによるモデル化 | [detailed-design/bim.md](detailed-design/bim.md)(§18〜§18.5)・[detailed-design/bim-infer.md](detailed-design/bim-infer.md)(§18.6〜§18.13) |
| 19. 広い範囲のタイル化メッシュ | [detailed-design/mesh-tiled.md](detailed-design/mesh-tiled.md)(§19〜§19.4)、[detailed-design/mesh-tiled-2.md](detailed-design/mesh-tiled-2.md)(§19.5〜§19.13) |
| 20. 部材の残りの点群のオブジェクト化 | [detailed-design/bim-residual.md](detailed-design/bim-residual.md)(§20〜§20.6)・[detailed-design/bim-residual-infer.md](detailed-design/bim-residual-infer.md)(§20.7〜§20.13) |
| 21. パノラマの表示と 2D フロアマップ | [detailed-design/pano-map.md](detailed-design/pano-map.md) |
| 22. 右パネルの右ツールバー | [detailed-design/right-toolbar.md](detailed-design/right-toolbar.md) |
| 24. 左パネルの左ツールバー | [detailed-design/left-toolbar.md](detailed-design/left-toolbar.md) |
| 29. Ubuntu 向けの実行形式 | [detailed-design/linux-package.md](detailed-design/linux-package.md) |
| 26. 右パネルの POIツール | [detailed-design/poi-tools.md](detailed-design/poi-tools.md) |
| 31. パノラマの切り替わりの演出 | [detailed-design/pano-wipe.md](detailed-design/pano-wipe.md) |
| 33. POI の表示の木 | [detailed-design/poi-tree.md](detailed-design/poi-tree.md) |
| 35. キャッシュのインスタンス単位・サイト単位の削除 | [detailed-design/cache-delete.md](detailed-design/cache-delete.md) |
| 39. POI のダブルクリックで見えるパノラマへ移る | [detailed-design/poi-jump.md](detailed-design/poi-jump.md) |
| 37. 2D フロアマップの速い表示 | [detailed-design/map-fast.md](detailed-design/map-fast.md) |
| 45. クロップ中の視点と向きのボタン | [detailed-design/crop-view.md](detailed-design/crop-view.md) |
| 41. 2D フロアマップの POI | [detailed-design/map-poi.md](detailed-design/map-poi.md) |
| 43. パノラマの速い移動と、写真と地図のタイルのキャッシュ | [detailed-design/pano-fast.md](detailed-design/pano-fast.md) |
| 47. 点群の表示の設定 | [detailed-design/cloud-settings.md](detailed-design/cloud-settings.md) |
| 49. サイトごとのダウンロード | [detailed-design/cache-download.md](detailed-design/cache-download.md) |
| 53. 点群の表示の透視と平行投影の切り替え | [detailed-design/projection.md](detailed-design/projection.md) |
| 57. 左パネルの選択と開く・情報のサブパネル | [detailed-design/left-select.md](detailed-design/left-select.md) |
| 58. 中央パネルの分割レイアウトとペインの選択 | [detailed-design/center-layout.md](detailed-design/center-layout.md) |
| 59. トップバーの利用者名とユーザーメニュー | [detailed-design/top-bar.md](detailed-design/top-bar.md) |
| 60. ビューの固定(トップ・ボトム・サイド・バード) | [detailed-design/view-lock.md](detailed-design/view-lock.md) |
| 61. 3D モデルと点群の干渉チェック | [detailed-design/model-collision.md](detailed-design/model-collision.md) |
| 62. スペースクリア(立体の中の点群を描かない) | [detailed-design/hide-volume.md](detailed-design/hide-volume.md)(〜§62.14)・[detailed-design/hide-volume-session.md](detailed-design/hide-volume-session.md)(§62.15〜§62.23)・[detailed-design/hide-volume-fill.md](detailed-design/hide-volume-fill.md)(§62.24)・[detailed-design/hide-volume-orientation.md](detailed-design/hide-volume-orientation.md)(§62.25)・[detailed-design/hide-volume-point-display.md](detailed-design/hide-volume-point-display.md)(§62.26)・[detailed-design/hide-volume-map.md](detailed-design/hide-volume-map.md)(§62.27)・[detailed-design/hide-volume-guest.md](detailed-design/hide-volume-guest.md)(§62.28) |
| 63. プロジェクトエクスプローラー | [detailed-design/project-explorer.md](detailed-design/project-explorer.md) |
| 64. 3D モデルの操作パネルの切り離し | [detailed-design/model3d-floating.md](detailed-design/model3d-floating.md) |
| 65. 3D モデルの簡易物理 | [detailed-design/model-physics.md](detailed-design/model-physics.md)(§65〜§65.2・§65.6〜§65.13・§65.16〜§65.19)・[detailed-design/model-physics-index.md](detailed-design/model-physics-index.md)(§65.3〜§65.5)・[detailed-design/model-physics-ui.md](detailed-design/model-physics-ui.md)(§65.14〜§65.15・§65.24)・[detailed-design/model-physics-ground.md](detailed-design/model-physics-ground.md)(§65.20〜§65.23) |
| 66. Python の環境(共通の作り方) | [detailed-design/python-env.md](detailed-design/python-env.md) |
| 67. CAD 変換の部品(STEP・IGES・BREP のネイティブ変換) | [detailed-design/cad-convert.md](detailed-design/cad-convert.md) |
| 68. パノラマの画質調整と切り替えの設定の副ボタン | [detailed-design/pano-adjust.md](detailed-design/pano-adjust.md) |
| 69. 3D 表示で描く多角形・矩形の立体 | [detailed-design/model3d-draw.md](detailed-design/model3d-draw.md) |
| 70. ビュープリセット | [detailed-design/view-preset.md](detailed-design/view-preset.md) |
| 71. 2D フロアマップのギズモ | [detailed-design/map-gizmo.md](detailed-design/map-gizmo.md) |
| 72. 手元の bundle を開く | [detailed-design/bundle-source.md](detailed-design/bundle-source.md)(〜§72.9)・[detailed-design/bundle-source-2.md](detailed-design/bundle-source-2.md)(§72.10。統合の手順 6) |
| 73. マスク(統合の手順 4a・4b・4c) | [detailed-design/mask.md](detailed-design/mask.md)(〜§73.6)・[detailed-design/mask-export.md](detailed-design/mask-export.md)(§73.7〜§73.11)・[detailed-design/mask-preview.md](detailed-design/mask-preview.md)(§73.12〜§73.13)・[detailed-design/mask-preview-2.md](detailed-design/mask-preview-2.md)(§73.14〜§73.16)・[detailed-design/mask-preview-3.md](detailed-design/mask-preview-3.md)(§73.17)・[detailed-design/mask-pano.md](detailed-design/mask-pano.md)(§73.18〜§73.23)・[detailed-design/mask-pano-2.md](detailed-design/mask-pano-2.md)(§73.24〜) |
| 74. 重なりの整理(統合の手順 4d) | [detailed-design/overlap.md](detailed-design/overlap.md) |
| 75. NVD を開く・編集する・書き出す(統合の手順 4e) | [detailed-design/nvd.md](detailed-design/nvd.md) |
| 76. 上面図(統合の手順 4f) | [detailed-design/top-view.md](detailed-design/top-view.md) |

## 1. ファイル構成設計

### 1.1. 全体

`packages/app/` は単独の npm パッケージで、bundle-editor のワークスペースにも ng-apps にも入れない。略号は BE = bundle-editor のアプリ(`packages/bundle-editor-app/`。手順 5 で消した。消す前のソースと設計書は git の `cba4f35f` で読める)、MM = `ng-apps/projects/mmview2/src/app/carryin-route/point-cloud-collision/`。

```text
site-vantage/
  package.json  package-lock.json  .gitignore  angular.json  vitest.config.ts  playwright.config.ts
  tsconfig.base.json  tsconfig.node.json  tsconfig.renderer.json  tsconfig.test.json
  src/main/  src/preload/  src/shared/  src/renderer/
  scripts/  test/  e2e/
```

| ファイル | 移植元 | 変更点 |
|---|---|---|
| `package.json` | ルートの `package.json` の devDependencies と core・cli の dependencies | 版は同じ値に固定する(UT-338 が比べる)。`@bundle-editor/core` を除く。名前は `site-vantage`。scripts は BE と同じ名前で、`test` `test:coverage` を足す |
| `angular.json` | BE `angular.json` | prefix は `sv`。`styles` は `src/renderer/styles.scss`。辞書の資産は `src/renderer/i18n` を直接配る |
| `tsconfig.*.json` | `tsconfig.base.json` と BE の 3 本 | ひとつの階層へ畳み、`@bundle-editor/core` の paths を除く |
| `vitest.config.ts` | `vitest.config.ts` | 対象は `test/**/*.test.ts`。除外は入口と描画のクラス(`main.ts`・`view-engine.ts`・`cloud-view.ts`・`cloud-material.ts`・`crop-layer.ts`・`volume-layer.ts`・`measure-overlay.ts`・`renderer/app/**`・worker の入口) |

### 1.2. メインプロセス `src/main/`

| ファイル | 移植元 | 変更点・責務 |
|---|---|---|
| `main.ts` | BE `src/main/main.ts` | 読み取りプロセス・書き出し・Node 探索・スプラッシュ・閉じる確認を除き、設定・トークン・IVION の部品を配線する |
| `window.ts` | BE `src/main/window.ts` | `windowOptions`・`hardenWebContents`・`hardenSession` だけを写す。`CloseGuard` など保存の確認は除く |
| `app-protocol.ts` | BE `src/main/app-protocol.ts` | host を `site-vantage` にする。CSP は同じ値で、`connect-src 'self'` を保つ |
| `network-guard.ts` | BE `src/main/network-guard.ts` | `NetworkGuard` はそのままでレンダラの `defaultSession` に掛ける。通信専用セッションの許可の判定 `OriginAllowlist` を足す(§5.9) |
| `ipc.ts` | BE `src/main/ipc.ts` | `isTrustedSender` に主フレームの検査を足し(機能設計 §1.3)、引数の検証の形を写し、チャネルを §3.2 へ替える |
| `test-hooks.ts` | BE `src/main/test-hooks.ts` | 口の中身を §3.4 へ替える |
| `ivion-client.ts` | 新規。要求の組み立ては MM `point-cloud-streaming.service.ts`、ログインは `ng-apps/projects/home/src/app/ivion-user-count.service.ts` | 1 インスタンス 1 個。トークンの保持と更新、認証付き要求、エラーの分類を持つ |
| `auth-flow.ts` | 新規 | mandate の状態機械(§5.1) |
| `site-session.ts` | MM `point-cloud-streaming.service.ts` | 1 サイト 1 個。取り回し番号・データセットごとの署名付き URL・metadata を持つ。Angular の DI と X-Authorization の直 URL の段を除く |
| `node-fetcher.ts` | 新規。Range の扱いは MM `point-cloud-streaming.service.ts` の `readRangeBody` | 検証済みの範囲の Range 取得・再試行・解凍(§5.5)。可視性の判断と属性の解釈は持たない |
| `instance-store.ts`・`settings-store.ts`・`token-store.ts`・`json-file.ts` | 新規 | 永続化(§2。クロップの箱は §10.2.2)。`json-file.ts` は一時ファイルと rename での書き込み |
| `safe-log.ts` | 新規 | ログの唯一の出口(§5.8) |
| `address-policy.ts` | 新規 | 署名付き URL の先の検証(§5.3) |
| `dataset-compat.ts` | 新規 | metadata の適合判定(§5.4) |
| `cache/` | 新規 | ディスクキャッシュと PIN。既存のファイルの変更も §8.1 |
| `volume-store.ts` | 新規 | 体積の測定の保存(§11.9) |
| `measure-store.ts` | 新規 | 計測の保存(§13.3) |

POI の表示で足す・変えるファイルは §9.1。

### 1.3. プリロードと共有 `src/preload/`・`src/shared/`

| ファイル | 移植元 | 変更点・責務 |
|---|---|---|
| `preload/preload.ts` | BE `src/preload/preload.ts` | 公開名は `window.siteVantage`。MessagePort の受け渡しは除く |
| `shared/bridge-api.ts` | BE `src/shared/bridge-api.ts` | チャネル名・DTO・引数の検証関数。main と preload の両方が使う |
| `shared/result.ts` | 新規 | §3.3 の結果型とエラー種別 |
| `shared/node-box.ts` | BE `src/shared/node-box.ts` | そのまま |
| `shared/build-info.ts` | BE `src/shared/build-info.ts` | そのまま |
| `shared/test-probe.ts` | 新規 | 試験の口のレンダラの側(§3.4) |

### 1.4. レンダラ `src/renderer/`

| ファイル | 移植元 | 変更点・責務 |
|---|---|---|
| `main.ts`・`app.config.ts`・`index.html` | BE の同名 | 言語の既定を実行時に決める。CSP の meta は `app-protocol.ts` と同じ値 |
| `styles.scss` | `ng-apps/projects/mmview2/src/styles.scss` の先頭 | `../../../ng-apps/projects/lib/styles/tokens` と `base` を `@use` する。値を写さない。`.panel-head` は 13px・600、`.cmd-btn` は 26 × 26px(機能設計 §1.2) |
| `i18n/ja.json`・`i18n/en.json` | 新規 | メインはエラー種別だけを返すので、文言はここにしかない |
| `services/bridge.service.ts` | BE の同名 | 結果型のまま返す。`AbortSignal` を `cloud:cancel` へつなぐ |
| `services/i18n.service.ts` | BE の同名 | `ja` 固定をやめ、`ja` / `en` を切り替える |
| `services/theme.service.ts` | 新規 | `:root.dark` の付け外しと、3D の背景への通知 |
| `services/settings.service.ts` | 新規 | 設定の写しの signal と `settings:update` |
| `services/instance.service.ts` | 新規 | 一覧・選択・ログインの状態の写し。正はメインで、`auth:changed` で追従する |
| `services/site.service.ts` | 新規 | サイトの選択・セッションの世代・データセットの表示の状態 |
| `services/notice.service.ts` | 新規 | 知らせの重複の抑止(§5.7) |
| `services/node-decoder.service.ts`・`view/node-decoder.worker.ts`・`view/node-decode.ts` | MM `morton-decoder.ts`。色は `packages/core/src/potree/morton.ts` の `readWord`・`decodeColor` | worker プールと純関数の復号とマスクの適用(§2.4)。BROTLI の位置と色の語だけで、平文の分岐は持たない |
| `app/app-shell.ts`・`app/splitter.ts` | BE `app-shell.ts`・`split-ratio.ts` | 3 ペインと左右のツールバーの配置。幅と開閉は設定へ保存する |
| `app/right-toolbar.ts`・`app/right-toolbar-layout.ts`・`app/right-panel.ts` | mmview2 の右ツールバー | 右ツールバーと右パネルの区画の切り替え(§22) |
| `app/left-toolbar.ts`・`app/left-toolbar-layout.ts`・`app/left-panel.ts` | 右ツールバー(§22)の鏡写し | 左ツールバーと左パネルの節の切り替え(§24) |
| `app/top-bar.ts` | `ng-apps/projects/lib/src/lib/app-header/app-header.ts` | 帯 26px・`--surface`・下端の内側の影・文字 12px を写す。部品は取り込まない(機能設計 §1.2)。ユーザーメニューは mmview2 の `#userMenuTpl` を写す(§59.5) |
| `app/app-logo.ts`・`assets/fonts/Anton-Regular.woff2`・`assets/fonts/OFL.txt` | 新規 | 起動直後のロゴ `<sv-logo>`(機能設計 §2.5)。インライン SVG(`viewBox` 600 × 240、`data-testid="app-logo"`、`role="img"`)で板・添え書き・主の文字を描く。荒い縁は `feMorphology`(dilate 1.2)→ `feTurbulence`(fractalNoise 0.03、seed 7)と `feDisplacementMap`(6)→ `feTurbulence`(fractalNoise 0.08、seed 11)と `feDisplacementMap`(8)で、seed を固定して毎回同じ形にする。主の文字は `textLength` 572 で幅を決める。フォントは OFL の Anton(Google Fonts。woff2 に変えて同梱し `OFL.txt` を添える)を部品の styles の `@font-face`(`'SV Logo Anton'`、`url('/assets/fonts/Anton-Regular.woff2')`)で読み、読めないときは `Impact, "Arial Black", sans-serif`。`angular.json` の `assets` で `src/renderer/assets/fonts` を `assets/fonts` へ写す。`viewport.ts` はサイトを開いていない間の `.guide` を縦並びの `.splash` にし、`<sv-logo>`(幅 50 %・最大 520px)と `view-guide` の文を置く |
| `app/instance-panel.ts`・`app/login-section.ts`・`app/site-list.ts`・`app/dataset-list.ts`・`app/settings-panel.ts`・`app/site-info.ts`・`app/viewport.ts`・`app/status-line.ts`・`app/notice-bar.ts`・`app/instance-add-dialog.ts`・`app/confirm-dialog.ts` | 新規。`viewport.ts` と `dataset-list.ts` は BE の同名の形 | 画面の要素は機能設計 §2.2〜§2.8。ダイアログはレンダラで出す |

### 1.5. 描画 `src/renderer/view/`

| ファイル | 移植元(BE `src/renderer/view/`) | 変更点 |
|---|---|---|
| `lod-selector.ts` | `lod-selector.ts` | 重みの式と打ち切りはそのまま。オルソ・データセットの重みを除く。proxy の扱いを足す(§5.5)。クロップは §10.6 |
| `node-cache.ts` | `node-cache.ts` | 上限の 2 倍で LRU、子孫ごと捨てるのはそのまま。バイトの予算での解放を足す(§4.1) |
| `cloud-material.ts` | `cloud-material.ts` | 固定 px と頂点の色とクロップ(§10.5)だけにする。重なり・プレビュー・強調・データセットの色・不透明度を除く。`modelViewMatrix` で変換する(§5.6) |
| `cloud-view.ts` | `cloud-view.ts` | `setSummary` を `setDatasets` へ、`client.request` を `NodeLoader` へ替える。失敗をノード単位にする(§5.7)。除いた機能のメソッドを写さない |
| `node-tree.ts`・`shared/potree-hierarchy.ts` | MM `potree-hierarchy-reader.ts`・`interfaces/octree-node.interface.ts` | 塊 1 つを読む純関数とノードの木(§5.4)。three の `Box3` と `level` を除く。proxy は後続の塊へ辿らず、結果に分けて返す。解析は worker で行う |
| `cloud-camera.ts` | `cloud-camera.ts` | `cloud-navigator.ts` が依存する。一人称の量の計算だけを写し、移動の倍率と箱までの距離を足す(§5.6) |
| `cloud-navigator.ts` | `cloud-navigator.ts` | ポインタは canvas に直接付ける。オービットは §12.4。地点への移動・ホイールの画角の変更・矢印キーの委譲を除く(機能設計 §2.5.1) |
| `cloud-gesture.ts` | `cloud-gesture.ts` | 左 = 見回し、右・Shift + 左 = 平行移動。中ボタンと Ctrl は割り当てない。キーは入力欄・選択欄・スライダのフォーカスとダイアログの間は受けない |
| `point-size.ts` | `point-size.ts` | 固定 px の範囲(1〜5)と、IVION の attenuated にそろえた減衰の式(§12.13)。アダプティブの式と `nodeSpacings` は除く |
| `view-engine.ts` | `view-engine.ts` | `FrameScheduler` はそのまま。`CloudDepthPass`・描画の差し替え・オルソを除く。`setBackground` とコンテキスト喪失の通知を足す |
| `constants.ts` | `constants.ts` | レンダラの定数の置き場(§4.4) |
| `load-budget.ts` | 新規 | 読み込み途中と保持のバイトの予算(§4.1) |
| `site-fit.ts` | 新規。外接箱は `cloud-view.ts` の `siteBox` | サイトを収める視点の計算 |
| `fit-box.ts` | 新規(2026-11-06) | 「全体を表示」で箱の 8 頂点を今の向きのまま画面にちょうど収める視点の計算(§5.6.1) |
| `site-view-controller.ts` | 新規(BE `view-controller.ts` は写さない) | エンジン・ビュー・ナビゲータの配線、選び直しの間引き、遠平面の更新、GPU のメモリ不足の処理(§5.7) |

### 1.6. ビルド・配布・試験

| ファイル | 移植元 | 変更点 |
|---|---|---|
| `scripts/build.ts` | BE `scripts/build.ts` | esbuild は main と preload の 2 つ。辞書の合成と CLI の tsc を除く。external は `electron` だけ。`--test-hooks` で定数 `__SV_TEST_HOOKS__` を真にし、レンダラは `angular.json` の構成 `testHooks` の define で同じ定数を受ける |
| `scripts/package-win.ts` | BE `scripts/package-win.ts` | アプリの依存は束ねるので、アプリの置き場(`resources/app/`)に置くのは `dist/` だけ。ほかに置くのは `build-info.json` と、推論の部品の配布物とガイド(`resources/inference/`。§15.5.6)と、同梱の uv(`resources/uv/`。配置の段の `stageUv` が `fetch-uv` の `ensureUv` を呼ぶ。§66.5)と、マスクの書き出しの道具(`resources/bundle-tools/`。同梱の Node・CLI と、CLI の依存を `npm ci` で入れたもの。配置の段の `stageBundleTools`。§73.10)。`node_modules` を置くのは `resources/bundle-tools/node_modules` だけ |
| `scripts/package/{fetch,builder-config,launcher,options,stage,verify}.ts`・`launcher.nsi`・`splash.bmp` | BE の同名 | 名前を `site-vantage` へ替え、アプリの置き場の Node と依存の検査を除く(書き出しの道具の Node と依存の検査は `bundle-tools.ts` の `verifyBundleTools`。§73.10.4)。上限の環境変数は `SITE_VANTAGE_PACKAGE_MAX_MB`。`verify` に試験の口の文字列が main・preload・renderer の束に無いことの検査を足す。`splash.bmp`(NSIS の BgImage が読む 24 ビット・無圧縮の 420 × 200 の BMP)は `scripts/package/make_splash.py` で `app/app-logo.ts` のロゴから作ってコミットする(機能設計 §1.5・§2.5。2026-11-06): `app-logo.ts` の原文からテンプレートの SVG と styles を切り出し(`logo_html`)、同梱のフォントの `url('/assets/fonts/…')` を `assets/fonts/Anton-Regular.woff2` の file URI に替え、地を黒(`#000000`。`launcher.nsi` の `.onGUIInit` が `FindWindow "NSISBGImage"` で BgImage の全画面の窓を見つけて `WS_EX_LAYERED` にし、`ShowAlphaSplash` で 420 × 200 に縮めて画面の中央に置き(`SetWindowPos`)、`splash.bgra`(同じ絵の premultiplied BGRA、上の行から 336,000 バイト。`make_splash.py` が透明の地の RGBA から `RGBa` 変換で作る)を上の行からの 32 ビットの DIB(`CreateDIBSection`)へ `ReadFile` で読み、`UpdateLayeredWindow(hwnd, 0, 0, SIZE, hdcMem, POINT(0, 0), 0, BLENDFUNCTION(AC_SRC_OVER, 0, 255, AC_SRC_ALPHA), ULW_ALPHA)` で出す(2026-11-07。縁と影がなめらかに抜ける)。途中で失敗したら 0 を積んで、呼び手が `SetLayeredWindowAttributes(hwnd, 0, 0, LWA_COLORKEY)` の黒の色キーの透過に落とす。窓が見つからなければ黒の地のまま。makensis へ `-DSPLASH_ALPHA` で渡す)にして幅 80 % の中央にロゴを置いた HTML を、ヘッドレスの Chrome(引数 → 環境変数 `SITE_VANTAGE_CHROME` → PATH の google-chrome / chromium / chromium-browser / chrome の順。`--virtual-time-budget` でフォントの読み込みを待つ)で 420 × 200 の PNG に描き(`render`)、PIL で RGB の BMP にする。NSIS は字を描かないので字は作った環境で焼く。ロゴを変えたら流し直す |
| `scripts/package-linux.ts`・`scripts/package/{linux-config,linux-launcher}.ts`・`site-vantage-launcher.sh` | 新規 | Ubuntu(x64)向けの AppImage と .deb(§29)。取得・配置・確かめは上の部品を OS の引数で使い回す |
| `test/{main,renderer,shared,scripts}/` | BE `test/` の分け方と `test/main/fake-electron.ts` | vitest。IVION は偽の `fetch` で差し替える |
| `e2e/` | 新規 | Playwright の electron。実 IVION への接続は §3.4 の口を使う |

### 1.7. 既存コードとの結合点

- 実行時の結合は無い。`ng-apps/projects/lib/styles/` はビルド時に Sass が取り込み、配布物からは参照しない。

## 2. データ詳細設計

### 2.1. `settings.json`

置き場は `app.getPath('userData')`。メインだけが読み書きする。

| キー | 型 | 既定 | 備考 |
|---|---|---|---|
| `version` | number | 1 | 新しい版は読めないものとして扱う |
| `language` | `'ja'`・`'en'`・null | null | null は OS の言語(`app.getPreferredSystemLanguages()` の先頭が日本語なら `ja`、他は `en`) |
| `theme` | `'light'`・`'dark'`・null | null | null は OS の設定。切り替えて初めて値を持つ |
| `panels` | 左右の `{open, width}`。右は `section` も持つ | 開。左 280・右 360 px・区画は表示 | 幅の範囲は左 220〜480・右 280〜560 px。`section` は §22.2 |
| `pointBudget` | number | 8,000,000 | 200 万・400 万・800 万・1,600 万・2,400 万・4,000 万・6,000 万・1 億のいずれか |
| `pointSize` | number | 2 | 1〜5 の整数(固定の px) |
| `pointSizeMode` | `'fixed'`・`'attenuated'` | `'attenuated'` | 点の大きさの方式(§12.13) |
| `attenuatedPointSize` | number | 0.7 | 減衰の大きさ。0.01〜1 の 0.01 刻み(§12.13) |
| `background` | `#rrggbb` | `#000000` | 3D 表示の背景色(§12.14) |
| `instances` | `{id, url, name}` の配列 | 空 | `id` はメインが発番する UUID。不正な行は読み飛ばす |
| `crops` | 行の配列 | 空 | サイトごとのクロップの箱(§10.2.2) |
| `cropMode`・`cropFloor`・`cropDepth` | §10.15.1 | 矩形・`{floor: null, height: null}`・`{near: 0, far: 20}` | クロップのモードとフロア・奥行きの値(アプリ全体で 1 組。2026-11-07) |
| `dollhouses` | 行の配列 | 空 | §12.2.3 |
| `cacheLimits` | `{cloud, pano}`(GB) | 10・1 | §8.3。記録と索引の置き場は §8.2 |
| `measureDigits` | 計測の桁 | §13.3.2 | |
| `measureDisplay` | 計測の表示の設定(名前・区間の長さ・カーソルの座標・拡大鏡・補助平面) | §13.18.1 | |
| `measureUnits` | 計測の単位系 | §13.19.1 | |

- 不変条件: `instances` はレンダラの `settings:update` で変えられない。`instances:add` と `instances:remove` だけが書く。
- JSON として読めないとき・`version` が新しいときは `settings.json.broken` へ退避し(1 世代)、既定で起動して `settings:get` の `loadFailed` を真にする。
- 読んだ項目の値だけが範囲の外なら、その項目を既定にして知らせない。`settings:update` の範囲外の値は拒む。
- 中央パネルの下限 320 px を保てないときに詰めるのは表示の幅だけで、保存した幅は変えない。
- 体積の測定はここに入れず、サイトごとのファイルに置く(§11.9)。

### 2.2. `tokens.json`

形は `{version: 1, refreshTokens: {<instanceId>: <base64>}}`。値は `safeStorage.encryptString` の結果で、`settings.json` と分ける(設定の破損でログインを失わず、設定ファイルにトークンの痕跡を置かないため)。

- 暗号化できるとは、`safeStorage.isEncryptionAvailable()` が真で、かつ `getSelectedStorageBackend()` を持つ環境では `basic_text` でないこととする。`basic_text` は固定の鍵で、暗号化とみなさない。
- 暗号化できない環境ではファイルを作らず書かない。すでにあるファイルは読まず、消す。`settings:get` の `encryptionAvailable` を偽にする。
- アクセストークン・mandate のトークン・署名付き URL は永続化しない。

### 2.3. メモリの持ち方とライフサイクル

| データ | 持ち主 | 捨てる時機 |
|---|---|---|
| アクセス・refresh token | `IvionClient` | ログアウト・更新の拒否・インスタンスの削除 |
| 署名付き URL・metadata・通信先の許可 | `SiteSession` | `site:close`・`site:open`・`instances:select`・ログイン状態の喪失 |
| 読み込んだバイト列 | メインは持たない | IPC で返したら手放す(書き込みの列は §8.6.1)。世代が古ければ返さず捨てる(§5.7) |
| 階層の木 | レンダラの `node-tree.ts` | サイトを閉じるまで |
| ジオメトリ | `CloudView` の `NodeCache` | 点の合計が `pointBudget` の 2 倍、または保持の予算を超えたら古い順(§4.1)。サイトの切り替えで全部 |

ノードとマスクをメインのメモリに持たないのは、保持の上限が 2 か所に分かれるためである。

### 2.4. ノードのデータ形式

| 段 | 形式 |
|---|---|
| `octree.bin` の範囲 | Brotli の塊。解凍後は `attributes` の順の属性の連続配置で、1 点の実サイズは `position` 16・`rgb` 8・他は `size` |
| メイン → レンダラ | `cloud:read-node` の解凍済みの Uint8Array。点群と可視性で別の要求になる |
| worker への入力 | 点群のバイト列・マスク(部分可視でなければ null)・`points`・`attributes`・`scale`・`offset`・`origin`(ノードの箱の最小の角)・`colorDivisor`。ArrayBuffer は transfer する |
| worker の出力 | `points`(マスクの後)・`positions`(Float32Array)・`colors`(Uint8Array、正規化前提) |
| GPU | `position` と正規化の `color` の `BufferAttribute`。`Points` を箱の最小の角に置き、データセットの `Group` に行列を当てる |

- 色は `min(255, floor(値 ÷ colorDivisor))`。`colorDivisor` は `rgb` の `max` の最大が 255 以下なら 1、それ以外は 256(BE `src/reader/cloud-store.ts` の `readCloudExtras`)。
- マスクは 0 が可視で、それ以外は捨てる。
- 長さの契約: 点群のバイト列は `points × 1 点の実サイズの和`、マスクは `points` と一致しなければ `invalid`。その点は描かない(REQ-12)。`position` と `rgb` 以外の属性は読み飛ばす。

## 3. I/F 詳細設計

### 3.1. IVION の API

事実の正は [Point Streaming API Usage Guide](https://knowledge.navvis.com/docs/point-streaming-api-usage-guide)。すべて `ses.fetch`(§4.3)で、`credentials: 'omit'`・`cache: 'no-store'` を付ける。リダイレクトは追い、先の判定は §5.9 に従う。時間切れは §4.4。

口の一覧は機能設計 §3.2。読む項目と本文は次のとおり。

| 口 | 本文 | 読む項目 |
|---|---|---|
| `{instance}/version.json` | | 版(§5.4) |
| `mandate/request` | なし | `authorization_token`・`exchange_token`・`expiration`(UNIX 秒) |
| `mandate/validate?authorization_token=` | | `authorized`・`exchanged`・`expired` |
| `mandate/exchange` | `{exchange_token}` | `access_token`・`refresh_token`・`principal` |
| `refresh_access_token`・`update_refresh_token` | `{refresh_token}` | `access_token`・`refresh_token` |
| `user` | | `username`・`first_name`・`last_name`・`email`(§59.3。POIツールは `site_permissions` も読む) |
| `sites` | | `id`・`name`・`description` |
| `site/{id}/datasets` | | `id`・`name`・`title`・`storage_prefix`・`point_cloud_type`・`reference_system_id` |
| `storage/download/prefix/signed/url` | `{prefix_in_site}` | `url`・`expires_at_millis` |
| `affine_ref_sys/{ref}?include_site_transform=true` | | `site_transform` の 12 項目 |
| `site/{id}/site_model` | | §12.2.1 |

### 3.2. IPC

口の一覧の正は機能設計 §1.3。すべて `ipcRenderer.invoke` で、戻りは §3.3 の `Result`。送り手の検査は `isTrustedSender`。引数の型と範囲が合わないときは処理せず `invalidArgument` を返す。ここには機能設計に無い値の形だけを書く。

| チャネル | 引数 | 成功の値 |
|---|---|---|
| `settings:get` | なし | `{settings, osLanguage, encryptionAvailable, loadFailed}`。`settings` は `instances` を除く |
| `instances:list` | なし | `InstanceView[]`(`id`・`url`・`name`・`auth`)と選択中の `selectedId` |
| `instances:add` | `url`・`name?` | `InstanceView`。失敗は `invalidUrl`・`notHttps`・`duplicate` |
| `instances:select` | `instanceId`・null | `AuthView` |
| `auth:start`・`auth:reopen`・`auth:cancel`・`auth:retry`・`auth:logout` | なし | なし。対象は選択中のインスタンスで、状態が合わなければ `invalidArgument` |
| `site:open` | `siteId` | `{handle, datasets: DatasetView[]}`。`DatasetView` は `id`・`label`(タイトル、無ければ名前)・`streamable`・`reason`(`oldVersion`・`notPotree2`・`noReferenceSystem`) |
| `site:model` | `handle` | `{floors}`(§12.3.1) |
| `dataset:open` | `handle`・`datasetId` | `{metadata, visibility, matrix}`(§5.4) |
| `cloud:read-hierarchy` | `handle`・`datasetId`・`layer`・`offset`・`size`・`requestId` | Uint8Array。`size` は 64 MiB まで |
| `cloud:read-node` | 同上と `expectedBytes` | 解凍済みの Uint8Array。`size` は 64 MiB まで。`expectedBytes` は 256 MiB までで、解凍の上限と予算の見積もりに使い、解凍後の長さと一致しなければ `invalid` |

`layer` は `cloud`・`visibility`。`offset` と `size` は安全な範囲の非負の整数で、`size` は正。`requestId` は正の整数で、未完了の ID と重なれば拒む。`cloud:cancel` の列は 1,024 件まで。`instances:add` の URL は 2,048 字、表示名は 200 字まで。計測の口は §13.4。

POI の口(`pois:list`・`poi:icon`)は §9.3。

キャッシュと PIN の口と `cache:changed` は §8.4。メイン → レンダラのイベントは他に `auth:changed` で、`{instanceId, state, refresh?, reason?, username?, user?, remainingSeconds?, confirmFailing?}`(`user` は §59.2) を運ぶ。

- `state`: `loggedOut`・`awaitingApproval`・`exchanging`・`restoring`・`loggedIn`。`refresh` は `loggedIn` の中の `fresh`・`refreshing`・`stalled`。
- `reason`: `cancelled`・`denied`・`expired`・`refreshRejected`・`failed`。
- 不変条件: 戻りと `auth:changed` にトークンと署名付き URL を載せない。`InstanceView.url` は利用者が入力したインスタンスの URL だけで秘密を含まない。
- 不変条件: レンダラが URL・ヘッダ・ストレージのパスを指定できる口を置かない。ファイルは `layer` と口の種類でメインが決める。

体積の測定の口 `volume:*` は §11.10。

### 3.3. 結果とエラー

`Result<T>` は `{ok: true, value}` か `{ok: false, error: {kind, status?}}`。例外で返さないのは、`ipcRenderer.invoke` の拒否が独自のプロパティを落とし、メッセージに内部の文字列を混ぜるためである。

| `kind` | 機能設計 §2.10 の種別 | 条件 |
|---|---|---|
| `network` | 通信できない | fetch の失敗(証明書以外)・時間切れ |
| `tls` | 証明書 | fetch の失敗のメッセージが `net::ERR_CERT` を含む |
| `forbidden` | 権限が無い | 更新の後の 401、再発行の後も 403、未ログインでの要求 |
| `notFound` | 見つからない | 404 |
| `server` | サーバのエラー | 429・5xx |
| `invalid` | 応答が不正 | 形・長さの不一致、Range の契約違反(§5.5)、解凍の失敗、署名付き URL の先の拒否(§5.3) |
| `unsupported` | 非対応 | metadata が適合しない(§5.4)。行に「表示できません」と出し、再試行を出さない |
| `busy` | 混雑 | §4.1 の待ち行列の上限を超えた。画面に出さない |
| `aborted` | 取り消し済み | 取り消し・閉じたサイトの `handle`・更新の拒否でサイトが閉じた。画面に出さない |
| `invalidArgument`・`invalidUrl`・`notHttps`・`duplicate` | 入力の拒否 | §3.2 の検証 |

`status` は HTTP の状態だけで、URL・ヘッダ・本文は持たない。

### 3.4. テストの差し込み口

BE `test-hooks.ts` の形を写す。有効になるのは次の 3 つがすべて成り立つときだけで、どれかが欠ければ何も置かない。

1. `scripts/build.ts --test-hooks` でビルドした(定数 `__SV_TEST_HOOKS__`。`--production` だけのビルドと `package:win` では偽で、esbuild が分岐ごと落とす)。
2. `app.isPackaged` が偽。
3. 環境変数 `SITE_VANTAGE_TEST_HOOKS` がちょうど `1`。

| 口 | 内容 |
|---|---|
| `globalThis.__siteVantageTest.setTokens(url, {accessToken?, refreshToken?, persist?})` | インスタンスを無ければ追加し、トークンをメモリへ入れて `loggedIn` にする。`persist` が真でなければファイルへ書かない。戻りはない |
| `takeOpenedUrls()` | `shell.openExternal` の代わりに控えた URL を取り出す。有効な間は既定のブラウザを開かず、E2E が Playwright のブラウザで承認画面を操作する |
| `blocked()` | `NetworkGuard`・`OriginAllowlist` の遮断の和 |
| `memoryBudget()` | 総合試験 §2.7 の 7 項目。レンダラの値は `executeJavaScript` で `shared/test-probe.ts` の口を読む。口は `CloudView` の読み取り専用の `inFlightBytes`・`retainedBytes`(載せたノードと階層の木の保持)・`evictedNodes`(捨てたノードの累計)・`deferredRequests`(予約できずに待った回数の累計)を写し、3D 表示の前は null |
| `tokenStats(url)` | アクセストークンの更新の成功の回数と `exp`(ミリ秒)。登録が無ければ null |
| `ipcLog()` | 全チャネルの呼び出しと `auth:changed` の向き・引数・応答。受け取った秘密を `[secret:<種類>]` へ伏せて控え、バイト列は長さと目印だけにする |
| `secretProbe(input)` | 文字列・バイト列の中の、受け取った秘密(アクセス・refresh token、署名付き URL の全体とクエリ)と目印の一致の件数と、種類ごとの受け取りの件数 |
| `allowlist()` | `OriginAllowlist` の許可のオリジン(昇順) |
| 環境変数 `SITE_VANTAGE_TEST_USER_DATA` | `userData` の置き場 |
| 環境変数 `SITE_VANTAGE_TEST_NO_ENCRYPTION` | 値が `1` なら暗号化できない環境として扱う |
| 環境変数 `SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP` | 値が `1` なら `http://127.0.0.1` を接続先に許す(偽の IVION 用)。§5.3 の検証は緩めない |

読み取りの口はトークンと署名付き URL の値を返さない。秘密の控え(`SecretLedger`)と記録(`IpcLog`)は有効なときだけ作り、`IvionClient`・`SiteSession` へ `onSecret` を渡す。

トークンは環境変数やコマンドライン引数に載せず、Playwright の `electronApp.evaluate` の引数で渡す(プロセスの一覧に出ないため)。`setTokens` は値をログへ渡さない。E2E 側はこの呼び出しを trace に残さない。

## 4. 関数・クラス等プログラムレベル設計

### 4.1. 同時実行の上限とメモリの予算

読み込み 1 本は `cloud:read-hierarchy` か `cloud:read-node` の要求 1 つで、部分可視のノードは 2 本に数える。

| 対象 | 上限 | 置き場と理由 |
|---|---|---|
| 読み込み(レンダラ) | アプリ全体で 32 本 | `MAX_NODE_LOADS`。選択の順に出す(機能設計 §4.6) |
| 読み込み(メイン) | 実行 32 本、待ち行列 256 本 | `node-fetcher.ts`。レンダラの不具合で要求が増えても HTTP を増やさない。超えたら `busy`。取り消された待ちは走らせない |
| `dataset:open`(レンダラ) | 4 データセット | `site.service.ts`。署名付き URL の発行 API を詰まらせない |
| `dataset:open`(メイン) | 実行 4 本、待ち行列 256 本 | 同じ待ち行列の形で、超えたら `busy` |
| 解凍 | zlib の非同期の既定(libuv のプール) | メインのイベントループを止めない |

メモリの予算(読み込み途中 1 GiB・保持 4 GiB)の数え方と解放の順は機能設計 §4.6.2。実装の決めごとは次のとおり。

- `expectedBytes` は `点数 × 1 点の実サイズの和`、マスクは `点数`。
- 階層の木は保持に `ノード数 × 128` で数える。
- 1 要求の上限が読み込み途中の予算より小さいので、待ちで詰まらない。

### 4.2. 主な責務と境界

- `IvionClient` はトークンを持つ唯一のクラスで、認証付きの要求はすべて `authorizedFetch` を通す。`SiteSession` はトークンを見ない。署名付き URL の組み立ては `SiteSession` だけが行い、URL をクラスの外へ返さない。
- `AuthFlow` は `IvionClient` に成功のトークンを渡して終わる。`authorization_token` と `exchange_token` は `AuthFlow` の外へ出さない。待ちはインスタンスごとに持ち、選択を変えても続く。
- 選択中のインスタンスはメインが持つ。`sites:list` と `auth:*` はそれを対象にし、レンダラが別のインスタンスを指せない。
- `SiteSession` は `handle` と開いたデータセットを持ち、`node-fetcher.ts` はそこから署名付き URL を受ける。`AbortController` は `SiteSession` が親を持ち、`requestId` ごとの子を `cloud:cancel` で切る。
- レンダラの状態は signal で持つ。`instance.service.ts` は `auth:changed` を唯一の入力にし、ログイン状態を自分で推測しない。`site.service.ts` は `handle` を持ち、古いサイトの応答を捨てる。
- `CloudView` は Angular を知らない。`NodeLoader`(データセットとノード名と signal から復号済みの点を返す)を受け取り、`bridge.service.ts` と `node-decoder.service.ts` をつなぐのは `site.service.ts` である。

### 4.3. なぜその構造か

方式の選択と理由は機能設計 §4.1。

| 判断 | 採らなかった案と理由 |
|---|---|
| メインの通信は専用の非永続セッション `session.fromPartition('ivion')` の `ses.fetch` | Node の `fetch` は OS の証明書ストアとプロキシの設定を見ない。`defaultSession` で通すと `NetworkGuard` に例外が要り、レンダラの守りが弱まる |
| 許可の判定を `webRequest` に置く | `fetch` の前の検査だけではリダイレクトの先を見られない。`redirect: 'error'` は機能設計 §1.4 の「リダイレクトも同じ判定」と異なる |
| GPU の写しのほかに CPU の配列を残す | `onUpload` で捨てると、コンテキストの喪失から復帰できず読み直しになる。保持の数え方を 2 倍にして受ける |
| proxy を選択が当たったときに読む | 全体を先に取ると、大きなサイトで最初の点が遅れる。選択は同期のまま、塊の到着で選び直す |

### 4.4. 定数の一覧

| 定数 | 値 | 置き場 |
|---|---|---|
| 見回し | 移動量 ÷ ビューの幅 × 100°、仰角 ±89.99° | `cloud-camera.ts` |
| 慣性 | 最後の移動から 100 ms 以内に離すと 750 ms で止まる | `cloud-camera.ts` |
| 右ドラッグの始めの閾値 | 3 px | `cloud-gesture.ts` |
| ホイール | deltaY ÷ 80 m × 倍率 | `cloud-camera.ts` |
| キーの移動 | 1/60 秒あたり 0.06 m × 倍率、Shift で 5 倍 | `cloud-camera.ts` |
| 移動の倍率・平行移動の奥行き | `max(1, 箱までの距離 ÷ 20 m)`・箱までの距離(箱の中は 5 m) | `cloud-camera.ts` |
| 選び直しの間隔 | カメラが動く間は 100 ms に 1 回 | `constants.ts`(`RESELECT_INTERVAL_MS`) |
| GPU へ載せる数 | 1 フレーム 20 ノード | `constants.ts`(`MAX_NODE_UPLOADS`) |
| worker の数 | 1〜4(`min(4, max(1, hardwareConcurrency − 2))`) | `node-decoder.service.ts` |
| 失敗の読み直しの間隔 | 30 秒 | `constants.ts` |
| 時間切れ | API 30 秒・データ 60 秒 | `ivion-client.ts`・`node-fetcher.ts` |
| データの再試行 | 1・3・9 秒の後の計 3 回 | `node-fetcher.ts` |
| 読む大きさの上限 | 塊と圧縮のノード 64 MiB・解凍後 256 MiB・metadata 16 MiB・API の応答 64 MiB | `shared/bridge-api.ts`・`node-fetcher.ts`・`ivion-client.ts` |
| 承認の確認 | 3 秒ごと。期限を読めなければ 10 分 | `auth-flow.ts` |
| トークン・署名付き URL の更新の時期 | 期限の 60 秒前(署名付き URL は、受け取った時点の有効な長さの半分が 60 秒より短ければその半分。§5.3) | `ivion-client.ts`・`site-session.ts` |
| `update_refresh_token` の再試行 | 10 分 | `ivion-client.ts` |

## 6. 対応関係

単体試験のケースは単体試験仕様の各パーツの `design_ref` から引く。

| 機能設計 § | 実装対象 |
|---|---|
| §1.3 | `shared/bridge-api.ts`・`shared/result.ts`・`ipc.ts`・`preload.ts` |
| §1.4(署名付き URL の先) | `address-policy.ts` |
| §1.4 | `window.ts`・`app-protocol.ts`・`network-guard.ts`・`safe-log.ts`・`test-hooks.ts` |
| §1.5 | `scripts/build.ts`・`scripts/package-win.ts`・`scripts/package/` |
| §2.2・§2.3・§2.7 | `app-shell.ts`・`splitter.ts`・`top-bar.ts` |
| §2.4.1・§2.8 | `instance-store.ts`・`normalizeInstanceUrl`・`instance-panel.ts`・`instance-add-dialog.ts`・`confirm-dialog.ts` |
| §2.4.2・§2.9.2・§4.2 | `auth-flow.ts`・`login-section.ts`・`instance.service.ts` |
| §2.4.3・§2.4.4・§2.9.3 | `site.service.ts`・`site-list.ts`・`dataset-list.ts` |
| §2.5.1 | `cloud-camera.ts`・`cloud-navigator.ts`・`cloud-gesture.ts`・`site-fit.ts`・`fit-box.ts` |
| §2.5・§2.5.2 | `viewport.ts`・`status-line.ts`・`view-engine.ts`・`cloud-material.ts`・`site-view-controller.ts`・`point-size.ts` |
| §2.6 | `display-panel.ts`・`clip-panel.ts`(2026-11-07 に削除。§10.15.5)・`settings-panel.ts`・`right-panel.ts`(区画への振り分けは §22.9)。サイトの情報 `site-info.ts` は左パネルのサブパネル(§57.5) |
| §2.10 | `shared/result.ts`・`notice.service.ts`・`notice-bar.ts` |
| §2.11 | `i18n.service.ts`・`theme.service.ts` |
| §3.2・§3.4・§4.3 | `ivion-client.ts` |
| §3.3 | `settings-store.ts`・`token-store.ts`・`json-file.ts`・`settings.service.ts` |
| §4.4 | `site-session.ts`・`dataset-compat.ts`・`site.service.ts`・`site-fit.ts` |
| §4.5 | `node-fetcher.ts`・`potree-hierarchy.ts`・`node-tree.ts`・`node-decode.ts`・`node-decoder.service.ts` |
| §4.6 | `lod-selector.ts`・`node-cache.ts`・`load-budget.ts`・`cloud-view.ts` |
| §7(キャッシュと PIN) | §8.8 |
| §8(POI の表示) | §9.7 |
| §9(クロップ表示) | §10.10 |
| §10(体積の計測) | §11.14 |
| §11(ドールハウス表示・オービット・階の切り取り) | §12.10 |
| §12(計測) | §13.12 |
| §13(3D モデルの配置とライブラリ) | §14.12 |
| §69(3D 表示で描く多角形・矩形の立体) | §69.11 |

## 7. 既知の制約

### 7.1. mandate の拒否の検知

機能設計 §6 のとおり。

### 7.2. 無い可視性のファイルの応答

可視性の `metadata.json` が無いことは 404 でだけ判定する。無いオブジェクトへの署名付き URL の応答が配信元の設定で 403 になる環境では、可視性を持たないデータセットが「権限が無い」の失敗になり、描かれない。非表示の点を誤って描くより安全な側に倒している。

### 7.3. 点の大きさ

点の大きさは固定か減衰(機能設計 §2.5.2・§12.13)。固定は距離で変わらず、近づくと点の間が空いて見える。減衰は点の幅が段に依らないので、粗い段だけを読んだ所では点の間が空いて見える(段に応じて大きくするアダプティブは持たない)。

### 7.4. 署名付き URL の先の検証

私設ネットワークの CDN を使う環境では、インスタンスと別のオリジンの署名付き URL が拒まれて読めない。`ses.resolveHost` の結果と実際の接続のアドレスは別の解決なので、DNS を切り替える攻撃を完全には防げず、プロキシ経由では手元の解決が実際の接続先と異なりうる。
