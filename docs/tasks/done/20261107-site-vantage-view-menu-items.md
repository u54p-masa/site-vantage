# 3D 表示のメニューの項目を「3D モデルを追加」「3D モデルライブラリから追加」にしてアイコンを付け、「パノラマで見る」を除く

- ID: 20261107-site-vantage-view-menu-items
- 種別: feature-modify
- 機能: site-vantage
- 起票: 2026-11-07(ユーザー指示「CAD モデル読込ではなく 3D モデルを追加にして。あと CAD モデルライブラリから追加ではなく 3D モデルライブラリから追加にして。メニューの先頭にアイコン付けて。右クリックメニューのパノラマで見るは不要」)
- 状態: done

## 1. 要望

1. メニューの文言を「3D モデルを追加」「3D モデルライブラリから追加」にする。
2. 各項目の先頭にアイコンを付ける。
3. 「パノラマで見る」を除く。

## 2. 前提・判断

- 文言は辞書 `model3d.menu.load` / `fromLibrary`(ja / en)を変えた。mmview2 の「CADモデル読込」「CADモデルライブラリから追加」との意図的な差なので、辞書の照合の試験(UT-1584)の対応表から外した。
- アイコンは `model3d-ui.ts` に `addModel`(立方体 + 右下の「+」)と `library`(本棚)を足し、`sv-m3d-icon` で 16 px で描く。
- 「パノラマで見る」は項目・`ViewMenuItem` の `'pano'`・`MenuState.pano`・最寄りのパノラマを探す `nearestPano` の呼び出し・辞書 `panoView.menu` を除いた。パノラマの表示へ入るのは上部の切り替え・印・プレートからだけになる。メニューは 3D モデルを置けるときだけ開く。
- 文書の「3D モデル読込」「ライブラリから追加」の項目名は要件・機能設計・詳細設計・単体試験仕様で新しい文言に置き換えた。機能試験 / 総合試験仕様・E2E・UI 画像はユーザー指示で後回し。

## 3. 変更

- コード: `src/renderer/app/model3d/view-menu.ts`、`src/renderer/app/model3d/model3d-ui.ts`、`src/renderer/app/viewport.ts`、`src/renderer/i18n/{ja,en}.json`。
- 文書: `requirements/pano-map.md`(REQ-310・REQ-1042・AC-640・AC-1011)、`functional-design/pano-map.md` §20.2・§20.3.1・§20.3.9、`functional-design/model3d-2.md` §13.11.1、`detailed-design/pano-map.md` §21.4.8、`detailed-design/model3d-3.md` §14.14.4、ほか項目名の置き換え。
- テスト: `test/renderer/view/pano-cursor.test.ts`、`test/renderer/app/model3d/model3d-clone-sources.test.ts`。

## 4. 確認

- `tsc --noEmit`(renderer)、`node scripts/build.ts`、関係する vitest、`check_i18n_key_refs.py`・`check_docs_yaml.py`・`check_design_refs.py`・`check_code_doc_refs.py`・`check_doc_links.py` を実行。
