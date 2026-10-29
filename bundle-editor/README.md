# bundle-editor

NavVis bundle 編集ツール(core ライブラリと CLI)。設計は [docs/features/bundle-editor](../docs/features/bundle-editor/README.md)。

## 1. 導入・ビルド・試験

Node 22.18.0 以上が要る。

```bash
cd bundle-editor
npm ci                  # 依存の導入(package-lock.json の版で固定)
npm run build           # tsc -b(core → cli)で各パッケージの dist/ へ出す
npm run typecheck       # 型検査(build と同じ tsc -b)
npm test                # 単体試験(vitest)
npm run test:coverage   # カバレッジ付き
```

## 2. コマンドの使い方

コマンド(`inspect`・`roundtrip`・`export`・`init`)は実装中。使い方は実装の完了時にここへ書く。
