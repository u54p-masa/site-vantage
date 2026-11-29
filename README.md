# SiteVantage

IVION の点群・パノラマ・POI をローカル PC で分析するデスクトップツール(SiteVantage)と、NavVis の bundle を編集するツール(bundle-editor)を、1 つのエディタ「SiteVantage」へ統合するためのリポジトリ。どちらも Electron + Angular + three.js。

rvc リポジトリの `site-vantage` ブランチから、履歴つきで切り出した(2026-11-28。元のコミット `59b1ebf8d`)。統合の計画と今の状態は [docs/integration-plan.md](docs/integration-plan.md)。

## 1. フォルダ

| フォルダ | 中身 |
|---|---|
| [packages/app/](packages/app/) | SiteVantage のアプリ(統合の土台)。IVION のサイトに加えて、手元の bundle を開いて見られる(統合の手順 3。左パネルの「bundle を開く」)。独立した導入で、自分の `package-lock.json` と `node_modules` を持つ |
| [packages/core/](packages/core/) | bundle-editor の core ライブラリ(`@bundle-editor/core`) |
| [packages/cli/](packages/cli/) | bundle-editor の CLI(`@bundle-editor/cli`) |
| [packages/bundle-editor-app/](packages/bundle-editor-app/) | bundle-editor のアプリ(`@bundle-editor/app`)。編集の機能を SiteVantage へ移植し終えたら消す(統合の手順 5) |
| [tools/](tools/) | bundle-editor の見本のデータを作るスクリプト |
| [docs/features/](docs/features/) | 2 つの機能の要件・設計・試験の文書 |
| [docs/tasks/done/](docs/tasks/done/) | rvc での作業の記録(2 つの機能に関わる分) |
| [ng-apps/](ng-apps/) | rvc の `ng-apps/` から SiteVantage が参照している分だけの写し(CAD 変換の tgz、共有のスタイル、単体試験が期待値として読む mmview2 の辞書とソース)。書き換えない。詳しくは [ng-apps/README.md](ng-apps/README.md) |

core・cli・bundle-editor-app の 3 つは、直下の npm の workspace([package.json](package.json))でまとめて導入する。`packages/app` はこの workspace に入れていない(依存の置き場を `packages/app/node_modules` と決めて読む所が多く、巻き上げると壊れるため)。bundle-editor のコマンドと配布物の使い方は [docs/bundle-editor-usage.md](docs/bundle-editor-usage.md)。

## 2. 開発環境

標準の環境は devcontainer(Ubuntu 24.04)。ビルド・型検査・単体試験・E2E・配布物の作成はコンテナで行う。

1. Docker と、VS Code の拡張 Dev Containers を入れる。
2. このフォルダを VS Code で開き、「コンテナーで再度開く(Reopen in Container)」を選ぶ。

WSL2・Linux(amd64)と、Apple Silicon の Mac(arm64)のどちらでも同じ Dockerfile でビルドする。`node_modules` はコンテナの名前付きボリュームに置くので、ホストで入れた `node_modules` とは混ざらない。

構成は 2 つある。マウント・環境変数・起動の引数は、両方が読む [.devcontainer/docker-compose.yml](.devcontainer/docker-compose.yml) にまとめてある。

| 構成 | 選ぶとき | GPU |
|---|---|---|
| [.devcontainer/devcontainer.json](.devcontainer/devcontainer.json)(既定) | Mac・GPU の無い PC | 渡さない。WebGL はソフトウェア描画 |
| [.devcontainer/gpu/devcontainer.json](.devcontainer/gpu/devcontainer.json)(GPU) | WSL2・Linux で GPU を使いたいとき | ホストを調べて、実在する分だけ渡す(§2.1) |

「コンテナーで再度開く」のときに、どちらかを選ぶ。ホストの `~/.ssh` は `~/.ssh-host` に読み取り専用で入り、コンテナを作るときに `~/.ssh` へ写す(git の push などに使う。鍵はイメージに入れない)。どちらの構成も、Claude Code から Playwright MCP でブラウザを動かせる(§2.2)。

GPU の構成でも、**Electron の E2E は SwiftShader に固定してある**(`packages/app/e2e/support/app.ts` の `CHROMIUM_ARGS`)。結果を PC で変えないため。Mac では GPU を渡せないので、Mac で画面の見た目と性能を確かめるときはホストで直接起こす。ホストには [.nvmrc](.nvmrc) の版の Node を入れる。

### 2.1. GPU の構成

rvc の `.devcontainer/gpu/` から写した仕組みで、経緯と調べた記録は rvc の README.md の項目 7 にある。

1. コンテナを作る前に、ホストで [detect-host-gpu.sh](.devcontainer/gpu/detect-host-gpu.sh) が走り(`initializeCommand`)、ホストに実在する GPU の装置だけを書いた `gpu/docker-compose.devices.yml` を作る(gitignore 済み)。実在しない装置や、居ないベンダのランタイムを書くとコンテナが起動しないので、固定では書けない。
   - WSL2: `/dev/dxg` と `/usr/lib/wsl` を渡し、`LD_LIBRARY_PATH=/usr/lib/wsl/lib` と `GALLIUM_DRIVER=d3d12` を付ける。Mesa の d3d12 のドライバを通って Windows の D3D12 に届く。NVIDIA なら(`/usr/lib/wsl/lib/libcuda.so` がある)、`/dev/dxg` は NVIDIA のランタイムが渡す
   - ネイティブ Linux: `/dev/dri` を渡し、そのノードの GID を `group_add` に書く。NVIDIA のカーネルモジュールが載っていれば、NVIDIA のランタイムの予約も書く
   - 分け方の試験は `bash .devcontainer/gpu/detect-host-gpu.test.sh`(偽のホストを作って試す。実際のホストには触れない)
2. コンテナを作った後に、[post-create.sh](.devcontainer/post-create.sh) が [probe-gpu.sh](.devcontainer/gpu/probe-gpu.sh) を走らせる。Chromium を ANGLE の各経路(vulkan・gl-egl・既定)で起こして WebGL の名乗りを読み、ハードウェアに届く経路を Playwright MCP の設定(`gpu/playwright-mcp.config.generated.json`。gitignore 済み)に書く。届かなければ、SwiftShader より速い Mesa の llvmpipe を選ぶ。WSL2 で届くのは gl-egl だけ(Ubuntu の Mesa には D3D12 の上の Vulkan が無い)。
3. いま GPU で描画されるかは `bash .devcontainer/gpu/check-gpu.sh` で確かめる(0 ならハードウェア)。届かないときの見方は、このスクリプトの出力にある。Mesa の側か Chromium の側かは `python3 .devcontainer/gpu/egl-probe.py` で分ける。

Chromium は `WAYLAND_DISPLAY` と `DISPLAY` を外して起こす。VS Code はターミナルと拡張の子プロセスへ両方を入れるが、`WAYLAND_DISPLAY` があると ANGLE が Wayland を選んで GPU に届かない。`DISPLAY` は、転送のソケットが消えた後も値だけ残り、GPU のプロセスを落とす。

### 2.2. Playwright MCP

[.mcp.json](.mcp.json) が [playwright-mcp.sh](.devcontainer/playwright-mcp.sh) を通して `@playwright/mcp` を起こす。版はこのスクリプトだけに書いてある。ブラウザは Playwright の Chromium で、`post-create.sh` が `~/.cache/ms-playwright`(名前付きボリューム)へ入れる。Google Chrome の deb は amd64 にしか無いので使わない。設定は §2.1 の生成物を読み、生成物が無ければ既定値([gpu/playwright-mcp.config.json](.devcontainer/gpu/playwright-mcp.config.json)。llvmpipe)で起こす。

```bash
cd packages/app
npm ci
npm start
```

## 3. ビルドと試験

```bash
# SiteVantage
cd packages/app
npm ci
npm run typecheck
npm test
npm run build

# bundle-editor の core・CLI・アプリ(リポジトリの直下で)
npm ci
npm run typecheck
npm test
npm run build                          # CLI
npm run build -w @bundle-editor/app    # アプリ
```

コンテナの中でアプリを起こすときは `xvfb-run -a` の下で起こす(詳しくは [docs/bundle-editor-usage.md](docs/bundle-editor-usage.md) §1)。
