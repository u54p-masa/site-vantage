# CLAUDE.md

SiteVantage と bundle-editor を 1 つのエディタへ統合するリポジトリ。概要と開発環境は [README.md](README.md)、統合の計画・今の状態・次にやることは [docs/integration-plan.md](docs/integration-plan.md) にある。作業を始める前に後者を読む。

## 守ること

- 統合の手順を進めたら、[docs/integration-plan.md](docs/integration-plan.md) の §3 の状態と §4・§6 を書き換える。
- `temp/` は gitignore してある作業用の置き場。`temp/rvc.main/` は切り出し元の rvc のクローンで、参照するだけにする(書き換えない・push しない)。
- フォルダの構成を変えたら、[.devcontainer/docker-compose.yml](.devcontainer/docker-compose.yml) の `volumes`(`node_modules` のボリューム)と [.devcontainer/post-create.sh](.devcontainer/post-create.sh) の所有者を直す対象を合わせる。既定と GPU 用の 2 つの `devcontainer.json` は、どちらもこの compose を読む。
- `packages/app`(SiteVantage)は独立した導入のままにし、直下の npm の workspace(core・cli・bundle-editor-app)に入れない。理由は [docs/integration-plan.md](docs/integration-plan.md) §4.4。`npm ci` は直下と `packages/app` の両方で流す。
- Node の版を変えるときは、[.nvmrc](.nvmrc) と [.devcontainer/Dockerfile](.devcontainer/Dockerfile) の `NODE_VERSION` を一緒に変える。
- コミットのメッセージは rvc からの流れに合わせて日本語で、`feat(site-vantage): …` のように種類と対象を頭に付ける。
- 設計書(`docs/features/`)とコードのコメントは日本語。コードのコメントは設計書の節番号(`詳細設計 §4.2`)を指している。節を動かすときは参照も直す。
