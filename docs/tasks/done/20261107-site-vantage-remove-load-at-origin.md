# 3D 表示のメニューから「原点を合わせて CAD モデル読込」を除く

- ID: 20261107-site-vantage-remove-load-at-origin
- 種別: feature-modify
- 機能: site-vantage
- 起票: 2026-11-07(ユーザー指示「原点を合わせて CAD モデルを読み込みは不要」)
- 状態: done

## 1. 要望

3D 表示の右クリックのメニューの「原点を合わせて CAD モデル読込」を無くす。

## 2. 前提・判断

- メニューの項目・`ViewMenuItem` の `loadAtOrigin`・辞書 `model3d.menu.loadAtOrigin`(ja / en)を除いた。「CAD モデル読込」(指した点に置く)と「ライブラリから追加」は変えない。
- ユーザー指示により、E2E(`e2e/model3d.spec.ts` など)と機能試験仕様(`test-functional/model3d-clone.yml` の文言の照合)の更新は後でまとめて行う。

## 3. 変更

- コード: `src/renderer/app/model3d/view-menu.ts`、`src/renderer/app/viewport.ts`(`menuChosen`)、`src/renderer/i18n/{ja,en}.json`。
- 文書: `requirements/model3d.md`・`requirements/pano-map.md`(REQ-1042)、`functional-design/model3d-2.md` §13.11.1、`detailed-design/model3d-3.md` の辞書の対応表。
- テスト: `test/renderer/app/model3d/model3d-clone-sources.test.ts`(辞書の対応)。

## 4. 確認

- `tsc --noEmit`(renderer)、関係する vitest、`check_i18n_key_refs.py --feature site-vantage`・`check_docs_yaml.py --feature site-vantage`・`check_doc_links.py` を実行。
