# 統合の計画と今の状態

SiteVantage と bundle-editor を 1 つのエディタ「SiteVantage」にまとめる。SiteVantage を土台にし、bundle-editor の core と CLI はパッケージとしてそのまま持ち、アプリの部分(編集の UI)を SiteVantage の上へ移植する。

## 1. なぜこの形か

- 規模が違う。SiteVantage の `src` は約 14.6 万行、bundle-editor はアプリ 2.7 万行 + core 1.1 万行 + CLI 0.2 万行。
- 技術スタックは同じ(Electron 44.7.2・Angular 22.2.1・three 0.187.0・TypeScript 6.0.3・vitest 5.0.4)。
- SiteVantage の 16 ファイルが bundle-editor のコードを写して持っている(コメントに「写した。変えるときは BE の側と一緒に直す」)。統合でこの二重管理を無くす。
- bundle-editor の core は UI に依らない Node のライブラリで、手を入れずに持ち込める。

## 2. 目指す構成

```
packages/core/   ← bundle-editor の core
packages/cli/    ← bundle-editor の CLI
packages/app/    ← SiteVantage(ここへ編集の機能を移植する)
docs/
```

## 3. 手順

| # | 手順 | 状態 |
|---|---|---|
| 1 | 履歴つきで切り出し、devcontainer を用意して、2 つのアプリを並べたままビルドと試験を通す | 切り出し・devcontainer・型検査は済み。**単体試験に落ちるものが残り、ビルドと E2E は未**(§4) |
| 2 | `packages/` の構成へ組み替え、SiteVantage が写して持っているコードを core か共有のモジュールの参照に置き換える | 未 |
| 3 | データの入口を 2 つにする(IVION のインスタンスと、ローカルの bundle)。ビューアの読み込みの層を抽象化する | 未 |
| 4 | 編集の機能(マスクのぼかし・切り取り、重なりの数え上げ、プレビュー、書き出し)を SiteVantage のビューアへ移植する | 未 |
| 5 | bundle-editor のアプリの部分を消し、設計書を 1 つにまとめる | 未 |

## 4. 手順 1 の残り(コンテナに切り替えてから行う)

### 4.1. 確かめたこと(2026-11-28。devcontainer のイメージ、amd64・12 コア)

| 対象 | `npm ci` | `npm run typecheck` | `npm test` |
|---|---|---|---|
| `bundle-editor/` | 通る | 通る | 2,596 件中 2,592 件が通り、4 件がタイムアウト(下の 1) |
| `site-vantage/` | 通る | 通る | 8,134 件中 8,116 件が通り、18 件が落ちる(下の 2・3) |

コンテナの中で Electron 44.7.2 が `xvfb-run` の下で起動し、足りない共有ライブラリが無いことも確かめた。`npm run build` と E2E は流していない。

### 4.2. 残っていること

1. **bundle-editor のタイムアウト 4 件**: 全体を流すと `mask-service-host.test.ts`(UT-663)・`mask-pano-session.test.ts`(UT-W203)・`pano-mask.test.ts`(UT-W79 b)・`pool.test.ts`(UT-310)が時間切れになる。この 4 ファイルだけを流すと 116 件すべて通る(UT-663 は制限 30 秒に対して単独で 20 秒、UT-W79 b は制限 5 秒に対して 4.1 秒)。並べて流したときの負荷で制限を越えている。落ちる試験は流すたびに入れ替わる。制限を延ばすか、並列の数を絞るかを決める。
2. **SiteVantage の 16 件: rvc の `ng-apps/` を読む試験**: mmview2 と文言・アイコン・スタイルが同じことを見る試験と、依存の版が rvc と揃っていることを見る試験が、持ってきていないファイルを読んで ENOENT で落ちる。読みにいくのは `ng-apps/package-lock.json`、`ng-apps/projects/lib/src/lib/tooltip/tooltip.ts`、`ng-apps/projects/mmview2/` の下の辞書(`public/i18n/ja.json`、`measurement`・`pc-hide-volume`・`carryin-route`・`cad-draw` の `i18n/ja.json`)とソース(`right-panel/model3d-view.ts`・`right-panel/list-command-icons.ts`・`pc-hide-volume/pc-hide-volume-icons.ts`・`floating-panel/floating-panel.scss`・`carryin-route/model-collision-panel.ts`)。落ちるファイルは `test/renderer/app/` の `gizmo-move-rotate-sources`・`hide-volume-sources`・`hide-volume-ui`・`model3d-floating-sources`・`model-collision-panel`・`tooltip`、`test/renderer/app/model3d/` の `draw-sources`・`model3d-clone-sources`・`model3d-ui`、`test/renderer/view/measure-ivion-tools`、`test/scripts/package-json`。mmview2 と揃える縛りをこのリポジトリでどう扱うか(試験を外す・期待値をこちらに写して持つ)を決めてから直す(§6)。
3. **SiteVantage の 2 件: 生成物が要る試験**: `test/inference/bim-ifc-webifc.test.ts` が `site-vantage/inference/tests/out/bim-room.ifc` と `bim-room-objects.ifc` を読む。Python の側の試験(`npm run test:inference`)が作るファイルで、先にそちらを流せば通る見込み(未確認)。
4. `site-vantage/` と `bundle-editor/` の `npm run build` を流す。
5. E2E(`npm run test:e2e`)がコンテナで動くことを確かめる。`site-vantage/e2e/support/kke.ts` は `docs/testing/` の下の試験環境の設定を読むが、持ってきていない。

## 5. 切り出したもの

rvc の `site-vantage` ブランチ(コミット `59b1ebf8d`)から、次のパスに触れた 1,122 コミットを、パスを変えずに取り出した。取り出した 3,108 ファイルが元と同じ中身であることを確かめてある。

- `site-vantage/`、`bundle-editor/`
- `docs/features/site-vantage/`、`docs/features/bundle-editor/`
- `docs/idea-navvis-bundle-editor.md`、`docs/diagrams/idea-navvis-bundle-editor/`
- `docs/tasks/` のうち、名前に `site-vantage` か `bundle-editor` を含むもの(197 件)と、設計書から参照されている `20261115-occt-import-js-4gb3-merge.md`
- `ng-apps/occt-import-js-0.0.23-4gb.3.tgz`、`ng-apps/projects/lib/styles/`(SiteVantage が相対パスで参照している)

rvc の `main` にだけあるコミット(201 件)は、上のパスに触れていない。`origin/site-vantage-*` のブランチはすべて `site-vantage` に取り込み済みだった。

## 6. まだ決めていないこと

- **rvc の開発の仕組み**: 設計書の検査のスクリプト(rvc の `tests/check_*.py`)、rvc の `CLAUDE.md` の規則、開発フローのプラグインは持ってきていない。どこまで持ってくるかを決める。設計書には rvc のほかの文書(`docs/testing/README.md` など)へのリンクが少し残っている。
- **`ng-apps/` の 2 つの依存の置き場**: `occt-import-js` の tgz と共有のスタイルは、rvc の mmview2 と共用のもの。手順 2 の組み替えのときに、このリポジトリの中の置き場(例: `vendor/` と `packages/app` の中)へ移し、rvc の側が変わったときにどう追従するかを決める。
- **プロセスの構成**: bundle-editor は読み込みを別プロセス(同梱の Node)で動かしている。SiteVantage のメインプロセスへどう収めるかは手順 3 で設計する。
- **Mac 向けの配布物**: 今あるのは Windows と Linux の配布物だけ。
