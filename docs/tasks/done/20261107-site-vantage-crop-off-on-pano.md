# パノラマの表示へ入ったらクロップを切る

- ID: 20261107-site-vantage-crop-off-on-pano
- 種別: feature-modify
- 機能: site-vantage
- 起票: 2026-11-07(ユーザー指示「パノラマ表示にしたらクロップは OFF にする」)
- 状態: done

## 1. 要望

パノラマの表示へ入ったら、クロップを OFF にする。

## 2. 前提・判断

- それまでは、パノラマの表示へ入っても箱を保ち、点群の表示へ戻るとクロップのオービットへ戻していた(要件 crop-view の「パノラマの表示へ入った後に点群の表示へ戻ってもクロップ中のまま続ける」)。この要件を改め、入るときに `CropService.setEnabled(false)`(箱も消える)とした。
- 置き場は Viewport の effect(`panoView.kind()` が `pano` になったとき)。入る経路(帯の切り替え・右クリックの「パノラマで見る」・印からの移動・プレートから)のすべてで `kind` が `pano` になるので 1 か所で足りる。点群の表示の印の押下(撮影位置へ動く)は `kind` が `cloud` のままなので切らない(2026-11-06 の指示「クロップ中に 2D マップでロケーションマーカー選択で飛ぶと、クロップが外れるのやめて」はそのまま)。
- ユーザー指示により、E2E の実行・機能試験 / 総合試験仕様の更新は後でまとめて行う(`e2e/crop-view.spec.ts` などの「パノラマから戻ってもクロップ中」のケースはそのときに改める)。
- exe のビルドと実機の確認は別の Windows PC で行う。

## 3. 変更

- 要件 `requirements/crop-view.md`(REQ の 2 文と AC-1245)、機能設計 `functional-design/crop-view.md` §45.2・`functional-design/pano-map.md` §20.3.1、詳細設計 `detailed-design/crop-view.md` §10 の表。
- 単体試験仕様 `test-unit/crop-view.yml` UT-884、テスト `test/renderer/app/crop-edit-sources.test.ts`。
- コード `src/renderer/app/viewport.ts`(constructor の effect)。

## 4. 確認

- `tsc --noEmit`(renderer)、関係する vitest、`check_docs_yaml.py --feature site-vantage`・`check_design_refs.py --feature site-vantage`・`check_unit_test_ids.py --feature site-vantage`・`check_doc_links.py` を実行。
