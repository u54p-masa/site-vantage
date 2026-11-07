# パノラマの表示へ切り替えるボタンのアイコンを地球儀からパノラマの絵にする

- ID: 20261107-site-vantage-pano-icon
- 種別: feature-modify
- 機能: site-vantage
- 起票: 2026-11-07(ユーザー指示「パノラマのアイコンは地球儀ではなくパノラマっぽくして」。帯の地球儀のアイコンのスクリーンショット付き)
- 状態: done

## 1. 要望

帯の「点群 / パノラマ」の切り替えのうち「パノラマ」(`view-kind-pano`)のアイコンが経線と赤道の球(地球儀)なので、パノラマと分かる絵にする。

## 2. 前提・判断

- パノラマ写真の定番の絵(上下のふちが内へ反った横長の枠)に山の稜線を入れた 16 × 16 の線画にし、線幅・丸い端は帯の他のアイコンと同じ(`.icon-toggle svg` の 1.4 px)にした。
- プライマリビューの帯(`viewport.ts`)とサブペインの帯(`view-toolbar.ts`)の両方を同じ絵にした。テスト ID・文言・動きは変えない。
- ユーザー指示により、E2E の実行・UI 画像の撮り直し・機能試験 / 総合試験仕様の更新は後でまとめて行う(この変更は絵だけで、試験の判定は変わらない)。
- exe のビルドと実機の確認は別の Windows PC で行う(コミット・push まで)。

## 3. 変更

- 機能設計: `functional-design/pano-map.md` §20(切り替えのアイコンの説明)。
- コード: `src/renderer/app/viewport.ts`・`src/renderer/app/view-toolbar.ts`(`view-kind-pano` の svg)。

## 4. 確認

- `tsc --noEmit -p tsconfig.renderer.json`、`node scripts/build.ts`、`vitest run test/renderer/app/center-layout-sources.test.ts`(帯の並びの照合)を HEAD 由来の index の内容から作った隔離ツリーで実行して合格。
- `check_docs_yaml.py --feature site-vantage`・`check_doc_links.py` を実行。
- 実機の見た目の確認はユーザー。
