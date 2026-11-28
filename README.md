# SiteVantage

IVION の点群・パノラマ・POI をローカル PC で分析するデスクトップツール(SiteVantage)と、NavVis の bundle を編集するツール(bundle-editor)を、1 つのエディタ「SiteVantage」へ統合するためのリポジトリ。どちらも Electron + Angular + three.js。

rvc リポジトリの `site-vantage` ブランチから、履歴つきで切り出した(2026-11-28。元のコミット `59b1ebf8d`)。統合の計画と今の状態は [docs/integration-plan.md](docs/integration-plan.md)。

## 1. フォルダ

| フォルダ | 中身 |
|---|---|
| [site-vantage/](site-vantage/) | SiteVantage のアプリ(統合の土台) |
| [bundle-editor/](bundle-editor/) | bundle-editor(core ライブラリ・CLI・アプリ)。使い方は [bundle-editor/README.md](bundle-editor/README.md) |
| [docs/features/](docs/features/) | 2 つの機能の要件・設計・試験の文書 |
| [docs/tasks/done/](docs/tasks/done/) | rvc での作業の記録(2 つの機能に関わる分) |
| [ng-apps/](ng-apps/) | rvc の `ng-apps/` から SiteVantage が参照している分だけの写し(CAD 変換の tgz、共有のスタイル、単体試験が期待値として読む mmview2 の辞書とソース)。書き換えない。詳しくは [ng-apps/README.md](ng-apps/README.md) |

フォルダの構成は rvc のときのまま。`packages/` への組み替えは統合の手順 2 で行う。

## 2. 開発環境

標準の環境は devcontainer(Ubuntu 24.04)。ビルド・型検査・単体試験・E2E・配布物の作成はコンテナで行う。

1. Docker と、VS Code の拡張 Dev Containers を入れる。
2. このフォルダを VS Code で開き、「コンテナーで再度開く(Reopen in Container)」を選ぶ。

WSL2・Linux(amd64)と、Apple Silicon の Mac(arm64)のどちらでも同じ Dockerfile でビルドする。`node_modules` はコンテナの名前付きボリュームに置くので、ホストで入れた `node_modules` とは混ざらない。

コンテナの中は GPU が使えず、WebGL がソフトウェア描画になる。**画面の見た目と性能は、ホストで直接起こして確かめる**。ホストには [.nvmrc](.nvmrc) の版の Node を入れる。

```bash
cd site-vantage
npm ci
npm start
```

## 3. ビルドと試験

```bash
# SiteVantage
cd site-vantage
npm ci
npm run typecheck
npm test
npm run build

# bundle-editor
cd bundle-editor
npm ci
npm run typecheck
npm test
npm run build
```

コンテナの中でアプリを起こすときは `xvfb-run -a` の下で起こす(詳しくは [bundle-editor/README.md](bundle-editor/README.md) §1)。
