# 統合の計画と今の状態

SiteVantage と bundle-editor を 1 つのエディタ「SiteVantage」にまとめる。SiteVantage を土台にし、bundle-editor の core と CLI はパッケージとしてそのまま持ち、アプリの部分(編集の UI)を SiteVantage の上へ移植する。

## 1. なぜこの形か

- 規模が違う。SiteVantage の `src` は約 14.6 万行、bundle-editor はアプリ 2.7 万行 + core 1.1 万行 + CLI 0.2 万行。
- 技術スタックは同じ(Electron 44.7.2・Angular 22.2.1・three 0.187.0・TypeScript 6.0.3・vitest 5.0.4)。
- SiteVantage の 16 ファイルが bundle-editor のコードを写して持っている(コメントに「写した。変えるときは BE の側と一緒に直す」。写した元の内訳は §4.5)。統合でこの二重管理を無くす。
- bundle-editor の core は UI に依らない Node のライブラリで、手を入れずに持ち込める。

## 2. 目指す構成

```
packages/core/   ← bundle-editor の core
packages/cli/    ← bundle-editor の CLI
packages/app/    ← SiteVantage(ここへ編集の機能を移植する)
docs/
```

bundle-editor のアプリ(`packages/bundle-editor-app/`)は手順 5 で消した(§4.16)。設計書は、SiteVantage のアプリの設計書(`docs/features/site-vantage/`)と、その下のライブラリの core・CLI の設計書(`docs/features/bundle-editor/`)の 2 つ。今の構成は [README.md](../README.md) §1。

### 2.1. 操作体系は SiteVantage に合わせる(2026-11-29 に利用者が決めた)

統合したエディタの操作体系は、mmview2、つまり SiteVantage の側に合わせる。bundle-editor の操作体系は持ち込まない。

- 対象(こちらの読み): 3D とパノラマの視点の操作、選択とギズモ、ショートカット、パネルとツールバーの並び、文言・アイコン・スタイル。
- 手順 4 で編集の機能(マスクのぼかし・切り取り、重なりの数え上げ、プレビュー、書き出し)を移植するときは、機能の中身(core の処理)を持ち込み、画面の操作は SiteVantage の今の決まりの上に作り直す。bundle-editor のアプリの画面の操作(例: 点群のカメラの操作。bundle-editor の詳細設計 `10-cloud-camera.md`)は写さない。
- 手順 3(bundle を開いて見る)は、SiteVantage の今の画面に入口を足しただけで、新しい操作を持ち込んでいない。

## 3. 手順

| # | 手順 | 状態 |
|---|---|---|
| 1 | 履歴つきで切り出し、devcontainer を用意して、2 つのアプリを並べたままビルドと試験を通す | 切り出し・devcontainer・型検査・ビルド・単体試験は済み。E2E はコンテナで動き、480 件が通る。落ちる 56 件は組み替えの前の基準として残した(§4.2。うち 12 件は原因を言い切れていない) |
| 2 | `packages/` の構成へ組み替え、SiteVantage が写して持っているコードを core か共有のモジュールの参照に置き換える | 済み。フォルダの組み替え(§4.4)と、core の写しの置き換え(§4.5)。bundle-editor のアプリの写しは手順 5 でアプリごと無くなった |
| 3 | データの入口を 2 つにする(IVION のインスタンスと、ローカルの bundle)。ビューアの読み込みの層を抽象化する | 済み(2026-11-29。設計 [integration-step3-design.md](integration-step3-design.md)、計画 [integration-step3-plan.md](integration-step3-plan.md)、ブランチ `integration-step3`)。段 1〜6(§4.6〜§4.9)。左パネルの「bundle を開く」で手元の bundle を開き、点群・パノラマ・フロアマップ・階が IVION のサイトと同じ画面に出る。E2E 9 件(FT-5035〜FT-5043)が通る。ブランチ全体のレビューを受けて直した(§4.9)。残りは、実物の bundle での確かめ(手元に無い。利用者に頼む。§4.9) |
| 4 | 編集の機能(マスクのぼかし・切り取り、重なりの数え上げ、プレビュー、書き出し)を SiteVantage のビューアへ移植する | 段 4a〜4f は済み(4a は 2026-11-29、4b・4c・4d は 2026-11-30、4e は 2026-12-01、4f は 2026-12-02。設計 [integration-step4-design.md](integration-step4-design.md)(了承済み 2026-11-29。4c の画面の §5.11 と 4d の作りの §5.12 は 2026-11-30)、計画 [integration-step4a-plan.md](integration-step4a-plan.md)・[integration-step4b-plan.md](integration-step4b-plan.md)・[integration-step4c-plan.md](integration-step4c-plan.md)・[integration-step4d-plan.md](integration-step4d-plan.md)・[integration-step4e-plan.md](integration-step4e-plan.md)・[integration-step4f-plan.md](integration-step4f-plan.md)、ブランチ `integration-step4`)。6 つの段(4a: 区画の編集と書き出し、4b: プレビューと数え上げ、4c: 2D のマスク、4d: 重なりの整理、4e: NVD、4f: 上面図)に分けた。4a〜4f は済み。4a(§4.10): bundle を開くと右の区画「マスク」で区画を置き・整え・保存し(bundle の隣の `<名前>.mask.json`。bundle-editor と同じ形)、マスクを当てた bundle を同梱の Node と CLI で書き出せる。E2E 12 件(FT-5044〜FT-5055)が通る。4b(§4.11): main が起こすマスクのヘルパー(CLI の `mask-service`)で、行に写るパノラマの数、当たるパノラマの一覧、パノラマのプレビュー(正距円筒・キューブ)、当たる範囲の重ね表示、点群のプレビューを、区画「マスク」を開いている間(とマスクの編集のセッションの間)だけ出す。E2E 9 件(FT-5056〜FT-5064)が通る。ブランチ全体のレビューを受けて直した(§4.11)。Linux の配布物(展開済みのフォルダと AppImage)から、同梱の Node で書き出せること・数えられることを確かめた(`e2e/packaged/mask-export.spec.ts`。Windows の配布物では未。§6)。4c(§4.12): パノラマの表示で「追加 ▾」→「パノラマに描く(矩形・多角形)」からパノラマのマスク(`masks2d`)を描き・整え・保存し、一覧(3D の区画の後の「パノラマのマスク」)から描いたパノラマへ移り、書き出しとプレビュー・当たる範囲に当てる。スペースクリア・3D の区画のセッションと同時に 1 つ。E2E 7 件(FT-5065〜FT-5071)が通る。4d(§4.13): 点群の表示の吹き出しのチェック「重なりの整理」(bundle のときだけ。既定は入、アプリ全体で 1 つ)で、データセットの点群が重なる所を 5 cm の升ごとに 1 つのデータセットに決め、ほかの点を描かない(表示だけ)。数えるのは読み取りプロセスの worker スレッド(bundle-editor から移した本体)、点の印はレンダラ。結果は bundle の隣の `.overlap.bin`(bundle-editor と同じ形)。E2E 7 件(FT-5072〜FT-5078)が通る。段 4e(NVD)・4f(上面図)を 2026-12-01 に足した(設計 §5.13・§5.14)。4e(§4.14): 「bundle を開く」で NVD(`.nvd`。中身で見分ける)を開き、階 0 のサイトとして見せ、マスクと重なりの整理を bundle と同じに使い、`<名前>_masked.nvd` へ書き出す(結果の行に注記と「この NVD を開く」)。E2E 5 件(FT-5079〜FT-5083)が通る。4f(§4.15): 占有地図の無いデータセット(NVD のほとんど、地図の無い bundle のデータセット)で、読み取りプロセスの worker スレッドが開いた後に点群から上面図(白黒。bundle-editor から移した計算)を 1 つずつ作り、占有地図と同じ道で地図のペインに出す(レンダラは変えない。NVD の地図のペインは「地図がありません」から上面図になった)。E2E 4 件(FT-5084〜FT-5087)が通る。残りはブランチ全体の確かめ |
| 5 | bundle-editor のアプリの部分を消し、設計書を 1 つにまとめる | 済み(2026-12-04。計画 [integration-step5-plan.md](integration-step5-plan.md)、ブランチ `integration-step4`)。§4.16。`packages/bundle-editor-app/` を消し、直下の workspace を core・cli の 2 つにした。階と地図の読み手の試験を core へ移した。設計書は SiteVantage のアプリと、bundle-editor の core・CLI の 2 つにした(bundle-editor の設計書・試験からアプリの部分を抜いた)。書き直した総合試験 7 件は 2026-12-05 に合成の見本で流した(6 件が pass、ST-100 は blocked。§4.19)。残りは、実物の見本で流し直すこと(§6) |
| 6 | IVION にしか無かった機能のうち、手元で動くもの(AI のラベル付け・メッシュ化とタイル化メッシュ・BIM・プレート・3D モデルの配置とライブラリと簡易物理)を bundle でも使えるようにする | 済み(2026-12-05。設計 [integration-step6-design.md](integration-step6-design.md)、計画 [integration-step6-plan.md](integration-step6-plan.md)、ブランチ `integration-step6`)。§4.17。bundle(NVD を含む)を開いているとき、6 つの機能が IVION のサイトと同じ操作で動き、結果は bundle の記録の鍵ごとに手元に残る。bundle で押せないのは POI・地理座標・キャッシュだけになった。E2E 9 件(FT-5088・FT-5089〜FT-5096)と書き直した FT-5040 が通る。ブランチ全体の最後のレビューの指摘(Important 1 件・Minor 4 件)を直した(§4.17)。残りの直し(2026-12-05。設計 [integration-step6-followup-design.md](integration-step6-followup-design.md)、計画 [integration-step6-followup-plan.md](integration-step6-followup-plan.md)、ブランチ `step6-fix`。§4.18): bundle も点群の版を持ち、簡易物理の索引をディスクに残す(FT-5097)。簡易物理の索引も重なりの整理の負けの点を除く。残りは、POI と地理座標を bundle で使うか(§6) |

手順 4〜6 の残りのうち判断の要らないもの(段 4b〜4f・手順 5・手順 6 の残りの直しから残した小さな穴・試験の穴・文書の誤り)は、2026-12-05 に直した(計画 [integration-leftovers-plan.md](integration-leftovers-plan.md)、ブランチ `leftovers`。§4.19)。残りは §6。

## 4. 手順 1〜6 の記録と残り

§4.1〜§4.3 は手順 1 のときの記録で、パスは組み替えの前の名前で書いてある(`site-vantage/` は今の `packages/app/`、`bundle-editor/` は今のリポジトリの直下と `packages/`。§4.4)。

### 4.1. 確かめたこと(2026-11-28。devcontainer のイメージ、amd64・12 コア)

| 対象 | `npm ci` | `npm run typecheck` | `npm run build` | `npm test` |
|---|---|---|---|---|
| `bundle-editor/` | 通る | 通る | 通る(直下の CLI と `packages/app` のアプリ) | 2,596 件すべて通る(重い試験を後で 1 ファイルずつ流す。§4.3)。`npm run test:coverage` も通る(行 97.85%) |
| `site-vantage/` | 通る | 通る | 通る(警告は `occt-import-js` が ESM でないことの 1 件) | 8,148 件すべて通る(先に `npm run test:inference` を流す。§4.3) |

`site-vantage/` の `npm run test:inference`(Python の推論の部品の試験)は 386 件すべて通る。GPU の構成のコンテナ(WSL2 + RTX 2060)で 45 分かかった。

`site-vantage/` の `npm run test:e2e`(2026-11-28〜29。GPU の構成のコンテナ、1 本ずつ、5.9 時間)は、570 件のうち 480 件が通り、56 件が落ち、25 件が飛ばされ、9 件が流れなかった。落ちた 56 件の内訳は §4.2。

### 4.2. 残っていること

E2E の落ちた 56 件(§4.1)の扱いを決める。rvc の試験の記録([test-functional-results.yml](features/site-vantage/test-functional-results.yml)・[test-system-results.yml](features/site-vantage/test-system-results.yml))と突き合わせると、次の 3 つに分かれる。rvc でも E2E は `npm run test:e2e` で一括には流さず、`e2e/run-ft.sh` で spec ごとに流していた。

1. **一括では通らない作りのもの(35 件)**: 専用の環境で流す。
   - `e2e/system/` の総合試験 31 件(ST-*)。作業フォルダへ写したアプリを、記録つきのプロキシの下で起こす(test-system-results.yml の `last_run.environment`)。記録の最後の実施は 2026-11-03〜07 で、その後の画面の変更に spec が追いついていない恐れもある。うち `st-cad` の 3 件は、Electron の起動が ENOENT で落ちた(実行ファイルはあるので、起動の作業フォルダが無いためと見ている。未確認)
   - `ft-envk`(FT-20)は `run-ft.sh --env-k`、FT-88 は `run-ft.sh --wm` で流す
   - `python-env` の 2 件(FT-4710・FT-4711)は Windows 専用で、rvc の記録でも blocked
2. **rvc の記録で pass になっていないもの(9 件)**: FT-4414・FT-4418・FT-4419・FT-4420・FT-4423・FT-3911・FT-3703 は「仕様を変えた。未実施」、FT-4706 は fail、FT-1402 は blocked。切り出した時点の状態を引き継いだもの。
3. **rvc の記録は pass だが、ここで落ちたもの(12 件)**: FT-4415・FT-4417・FT-4447(スペースクリアの立体)、FT-4700・FT-4749・FT-4755(簡易物理)、FT-3908、FT-29、FT-1400、見本と参考の 3 件(`pano-fast`・`right-toolbar`・`hide-volume-3` の参考)。コンテナの違いのせいと言える証拠は見つからなかったが、言い切れてもいない。分かったこと(2026-11-29):
   - `hide-volume-2`・`model-physics`・`model-physics-ops` は単独で流し直しても同じ試験が同じ値で落ちる。負荷や順番のせいではない。
   - 全体の E2E の流し直しは rvc では 2026-11-08 が最後で、その後 11-23 まで機能の追加が続いた。12 件のどれも、記録の pass の後に関係するコードが変わっている。`right-toolbar` は、11-22 に足したアイコン(`viewPreset`)が期待値に無いことが落ちた理由で、試験の側が古い。FT-1400 は、束ねた FT-1402(記録は blocked)の判定で落ちている。
   - rvc のイメージに在ってこちらに無い Liberation のフォント(Google Chrome の依存)を入れても、`hide-volume-2` の結果は変わらなかった(イメージには足していない)。
   - FT-4417 の pass を記録したコミット(`ea28682a`)を取り出して流しても、同じ値(上面 2.382。期待は 2.5 ± 0.05)で落ちた。同じ日に pass と記録された FT-4410・FT-4421・FT-4422 もそこでは落ちた(後のコミット `74e45416` で試験を直して通ったもの)。記録の pass はコミットの状態と 1 対 1 に対応しないので、コミットを取り出して比べる方法では基準を作れない。
   - 残る確かめ方は、rvc の devcontainer で同じ spec を流すこと(こちらからは流せない)か、試験を 1 件ずつ読んで直すこと。

落ちた 56 件は、組み替えの前の基準として [e2e-known-failures.md](e2e-known-failures.md) に残した。手順 2 より後は、この一覧と比べて、組み替えで壊したものを見分ける。

実 IVION(kke)を相手にする試験(`e2e/kke.spec.ts` など)は、`docs/testing/` の下の試験環境の設定を持ってきていないので飛ばされる。動かすには、その設定・パスワードの環境変数・Google Chrome(`e2e/support/kke.ts` が `/usr/bin/google-chrome` を名指しする。イメージには入れていない)が要る。

### 4.3. 済ませたこと

- **rvc の `ng-apps/` を読む試験(16 件)**: mmview2 と文言・アイコン・スタイルが同じことを見る試験と、依存の版が rvc と同じことを見る試験が、持ってきていないファイルを読んで落ちていた。読みにいく 16 ファイルを rvc のコミット `59b1ebf8d` から同じパスへ写し、試験の期待値として持つことにした(試験のコードは変えていない)。扱いの決まりは [ng-apps/README.md](../ng-apps/README.md)。

- **devcontainer の GPU の構成と Playwright MCP(2026-11-28)**: rvc の `.devcontainer/gpu/` の仕組みを写し、GPU を使う構成([.devcontainer/gpu/devcontainer.json](../.devcontainer/gpu/devcontainer.json))と Playwright MCP([.mcp.json](../.mcp.json))を足した。2 つの構成が同じ compose を読むよう、既定の構成も `runArgs`・`mounts` から [docker-compose.yml](../.devcontainer/docker-compose.yml) へ移した(ボリュームの名前は変えていない)。GPU の無いコンテナでは、プローブが llvmpipe を選び、MCP がその設定で起きることを確かめた。GPU の構成(WSL2 + NVIDIA GeForce RTX 2060)では、`check-gpu.sh` と、Claude Code から使った Playwright MCP の両方で `ANGLE (Microsoft Corporation, D3D12 (NVIDIA GeForce RTX 2060), OpenGL ES 3.1)` を名乗った(gl-egl の経路)。`WAYLAND_DISPLAY` と `DISPLAY` を外さずに起動すると(`check-gpu.sh --keep-env`)SwiftShader に落ちることも確かめた。仕組みは [README.md](../README.md) §2.1・§2.2。

- **SiteVantage の 2 件: 生成物が要る試験(2026-11-28)**: `test/inference/bim-ifc-webifc.test.ts` が読む `site-vantage/inference/tests/out/bim-room.ifc` と `bim-room-objects.ifc` は、Python の側の試験(`npm run test:inference`)が作る(gitignore 済み)。先にそちらを流すと通る。初めはイメージに `libgomp1`(open3d が読む OpenMP のランタイム)が無く、Python の側の試験が 97 件落ちていたので、[Dockerfile](../.devcontainer/Dockerfile) に足した。
- **`npm run build`(2026-11-28)**: `site-vantage/` と `bundle-editor/`(直下の CLI と `packages/app`)で通ることを確かめた(§4.1)。

- **bundle-editor のタイムアウト(2026-11-28)**: 全体を流すと、worker スレッドや子のプロセスを起こす 4 ファイル(UT-663・UT-W203・UT-W79・UT-310)が CPU を取り合って制限の時間を越えていた。vitest の `projects` で `heavy` に分け、ほかを流し終えた後で 1 ファイルずつ流すようにした(制限の時間は変えていない。bundle-editor の詳細設計 §1.3)。2 回続けて 2,596 件すべて通った。全体は 1 分 19 秒から 2 分 40 秒ほどに延びた。
- **bundle-editor のカバレッジの計測(2026-11-28)**: `npm run test:coverage` では、計測で試験が遅くなり、単独でも制限の時間を越える試験があった(UT-663 は 30 秒の制限に 30.4 秒、UT-304 は 5 秒の制限に 5.07 秒)。`--coverage` のときだけ制限の時間を 3 倍にした(試験の中で数を書いた制限も同じ倍率。bundle-editor の詳細設計 §1.3)。計測の負荷の下では、UT-504 が MessageChannel の行き来を 10ms と決め打ちで待っていて、届く前に読んで落ちることもあったので、届くまで待つ形に直した。2 回続けて 2,596 件すべて通った。

### 4.4. 手順 2 の前半: フォルダの組み替え(2026-11-29。ブランチ `integration-step2`)

動かしたもの(履歴は `git mv` で引き継いだ):

| 前 | 後 |
|---|---|
| `site-vantage/` | `packages/app/` |
| `bundle-editor/packages/core/`・`cli/` | `packages/core/`・`packages/cli/` |
| `bundle-editor/packages/app/` | `packages/bundle-editor-app/` |
| `bundle-editor/` の `package.json`・`package-lock.json`・`tsconfig.base.json`・`tsconfig.test.json`・`vitest.config.ts`・`tools/` | リポジトリの直下 |
| `bundle-editor/README.md` | `docs/bundle-editor-usage.md` |

決めたこと:

- **導入は 2 つのまま**にした。直下の npm の workspace は core・cli・bundle-editor-app の 3 つで、`packages/app`(SiteVantage)は独立した導入(自分の `package-lock.json` と `node_modules`)。なぜ: SiteVantage は、ソース(`src/main/ai/image-decode.ts`)・`angular.json`・試験の 10 か所以上が、依存の置き場を `packages/app/node_modules/…` と決めて wasm などを読む。1 つの workspace にすると依存が直下へ巻き上げられて、これらが壊れる。巻き上げない入れ方(`install-strategy=nested`)も試したが、依存の木が今と大きく変わるのでやめた。1 つにまとめるのは、bundle-editor のアプリを消す手順 5 で考える。
- **依存の版は変えていない**。2 つのロックファイルは、パスの書き換え(bundle-editor の側は `packages/app` → `packages/bundle-editor-app`、SiteVantage の側は `../ng-apps/` → `../../ng-apps/`)だけを当てた。
- `ng-apps/` は直下に置いたまま(§6)。
- 配布物の出自の記録(`build-info.json`)の「未コミットの変更の有無」は、見るパスを改めた。SiteVantage は `packages/app`、bundle-editor は `packages/core`・`packages/cli`・`packages/bundle-editor-app` と直下の `package.json`・`package-lock.json`。
- コードのコメントと設計書(`docs/features/`)の中のパスは、新しい構成に書き換えた(約 300 ファイル)。`docs/tasks/done/` は過去の作業の記録なので、書き換えていない(中のパスは rvc のときのまま)。

確かめたこと(devcontainer。組み替えの前と同じ結果):

| 対象 | `npm ci` | `npm run typecheck` | `npm run build` | `npm test` |
|---|---|---|---|---|
| 直下(core・cli・bundle-editor-app) | 通る | 通る | 通る(CLI と、`-w @bundle-editor/app` のアプリ) | 2,596 件すべて通る。`test:coverage` も通る(行 97.85%) |
| `packages/app/` | 通る | 通る | 通る | 8,148 件すべて通る |

気をつけること:

- 制限の時間のある単体試験は、同じ PC でほかの重い処理(別のセッションの GPU の測定など)が走っていると、時間切れで落ちる。組み替えの確かめの間に何度か起き、静かな状態で流し直すと通った。
- コンテナを作り直すまで、空になった `bundle-editor/` が残る(前の `node_modules` のボリュームの載る先。gitignore の下)。作り直した後に消してよい。作り直した後は、直下と `packages/app` の両方で `npm ci` を流す(ボリュームの載る先を変えたため)。
- bundle-editor の `npm run package:win`(Windows の配布物の組み立て)は、パスを直して単体試験は通るが、組み替えの後に実際には流していない。

### 4.5. 手順 2 の後半: core の写しの置き換え(2026-11-29)

SiteVantage が bundle-editor のコードを写して持つ所を調べ直すと、写した元は 2 種類だった。

| 写した元 | SiteVantage の側 | 扱い |
|---|---|---|
| core(`mask/projection.ts`・`nvr/layout.ts`) | `shared/pano-geometry.ts` の方向と画素の式 7 つと面の番号、`main/ai/nvr.ts` の型と定数 | **置き換えた**。core の同じ関数・定数を使う |
| core(`nvr/nvr-archive.ts` の `parse`、`nvr/layout.ts` の `slotOf`) | `main/ai/nvr.ts` の分解と、段の中の順の割り当て | 写しのまま。形が違う(SiteVantage は例外を投げず null を返し、段の中の順で引く) |
| bundle-editor のアプリ(`site-map.ts` の `parseQuadtree`、`map-model.ts` の `mapPlacement`、`look-controls.ts`、`cloud-material.ts`、`cloud-depth.ts` のエッジの強調、`window.ts`・`ipc.ts`・`test-hooks.ts` など) | `shared/tiled-map.ts`、`renderer/view/floor-map-geom.ts`・`floor-map-tiles.ts`・`pano-look.ts`・`cloud-material.ts`・`cloud-edl.ts`、`main/window.ts`・`ipc.ts` など | **置き換えない**。写した元のアプリは手順 5 で消すので、そのとき SiteVantage の側が唯一の実装になる。それまでに両方で要るものが出たら、手順 4 の移植のときに扱う |

したこと:

- core を読む口を `packages/app/src/shared/be-core.ts` の 1 ファイルにした。core の Node に依らない幾何の入口(`packages/core/src/geometry.ts`)を、相対パスで読む。別名(alias)にしなかったのは、ビルドのスクリプトと E2E が `src` を Node でそのまま読み、別名を解決できないため。`packages/app/package.json` の依存には足していない(単体試験 UT-338 のまま)。
- core の幾何の入口に `FACE`・`wrapEquirectPixel`・`wrapCubePixel`・`NVR_ENTRY_COUNT` を足した(値は 50 個から 54 個。bundle-editor の詳細設計 §1.9、単体試験 UT-550)。core の式は変えていない。
- SiteVantage の配布物の出自の記録が見る git のパスに `packages/core` を足した。
- 設計書: SiteVantage の詳細設計 §15.13 と AI のラベル付けのファイルの表、bundle-editor の詳細設計 §1.9。

確かめたこと: 型検査とビルドは両方で通る。単体試験は `packages/app` が 8,148 件、直下が 2,596 件すべて通る。`shared/pano-geometry.test.ts` の期待値は core の試験の値を写したもので、本体の式を通さないので、置き換えの前後で同じ値を返すことを確かめられている。

### 4.6. 手順 3 の段 1: `SiteSource` の切り出し(2026-11-29。ブランチ `integration-step3`)

動きを変えずに、main の `SiteSession` の公開の関数のうち出所に依らず使うものを、型 `SiteSource`(`packages/app/src/main/site-source.ts`)として切り出した。SiteVantage の詳細設計 §72.1。

- 出所で使える機能を `SiteCapabilities`(`shared/bridge-api.ts`)で表す。`IVION_CAPABILITIES` は全部 true、`BUNDLE_CAPABILITIES` は全部 false。`SiteSession.capabilities` は前者。
- `Backend` は開いているサイトを `#session: SiteSource` で持ち、IVION のサイトのときだけ同じものを `#ivion: SiteSession` にも入れる。POI の書き込みとグループ・PIN・オフラインの切り替え・AI ラベル・メッシュ・BIM・プレートは `#ivion` から呼び、`#ivion` が無ければ `unsupported` で断る(今は IVION のサイトしか開けないので、この道は通らない)。

確かめたこと: 型検査とビルドは通る。単体試験は `packages/app` で 8,149 件のうち 8,148 件が通る(足したのは UT-9261 の 1 件)。落ちる 1 件(UT-2822、`test/scripts/package-inference.test.ts`)は段 1 より前からで、コミット `aaad529f` が `inference/manifest-base.json` の `samFastMiB` を 4,608 にしたのに、試験の期待値が 7,680 のまま残っている。

### 4.7. 手順 3 の段 2: core の読むだけの入口(2026-11-29。ブランチ `integration-step3`)

SiteVantage の bundle の読み取りプロセスが core を読めるよう、sharp を辿らない入口 `packages/core/src/read.ts`(`@bundle-editor/core/read`)を足し、bundle-editor のアプリが持っていた階と地図の読み手(`reader/site-model.ts`・`site-map.ts`・`map-assets.ts`、`shared/site-map.ts`)の本体を core の `site/` へ移した。bundle-editor の詳細設計 §1.37。

- bundle-editor のアプリの 3 ファイルは core を包むだけにし、今の関数の名前と戻りの型を保った。`shared/site-map.ts` は幾何の入口の再 export(`parseQuadtree` を幾何の入口に足した。UT-550 は 55 個)。アプリの試験は書き換えずに通る。
- 階に `buildingName`(建物が 1 つでも親の建物の名前)を足した。`floor.building` は今のまま。
- SiteVantage が core の読むだけの入口を読む口は `packages/app/src/main/bundle/reader/be-read.ts` の 1 ファイル(相対パス。SiteVantage の詳細設計 §72.2)。まだどこからも読まれていない(段 3 で使う)。
- 節の番号: 計画は core の新しい節を「§1.12」としていたが、§1.12 は配布物の節(`09-package.md`)が使っていたので、空いている §1.37 にした(置き場は計画どおり `08-app-edit.md`。今の名前は `08-core-edit-entry.md`。§4.19)。

確かめたこと: 型検査は直下と `packages/app` で、ビルドは直下で通る。単体試験は直下が 2,600 件すべて通る(足したのは UT-2079〜UT-2081 の 3 ケース・4 件。全体で流すと別の作業の重い処理と重なって制限の時間で落ちる試験が 4 件出たが、どれも段 2 に関わらず、1 ファイルずつ流し直すと通った)。`packages/app` は型検査と `test/shared` だけを流した(足したのは be-read.ts だけ)。

### 4.8. 手順 3 の段 3 の前半: 読み取りプロセスの中身(2026-11-29。ブランチ `integration-step3`)

bundle の zip を読む読み取りプロセスの中身(`BundleReader`。Electron に依らない)、作業フォルダ(`WorkStore`)、main との間の型(`reader-protocol.ts`)、入口(`dist/main/bundle-reader.mjs`)と、試験用の見本の bundle(`e2e/fake-ivion/sample-bundle.ts`。偽の IVION の地図棟と同じ部屋)を足した。SiteVantage の詳細設計 §72.3・§72.4・§72.8・§72.9。main から起こす側は段 3 の後半(タスク 4)。

決めた値と置き方:

| 項目 | 値 |
|---|---|
| `BUNDLE_WORK_LIMIT_BYTES`(作業フォルダの全体の上限) | 20 GiB。開いている bundle のフォルダは越えても消さない |
| `WORK_FREE_MARGIN_BYTES`(空きの余裕) | 512 MiB。まだ解凍していない点群の合計 + これが空きより大きければ開かない |
| `NVR_KEEP`(メモリに持つ `.nvr`) | 4 本(パノラマとカラーの地図で共通) |
| `EXTRACT_NOTIFY_MS`(解凍の進み具合の通知の間隔) | 200 ms |
| 作業フォルダ | `<workRoot>/<sha256(パス・大きさ・更新時刻) の先頭 32 字>/` に `meta.json` と `d<位置>-hierarchy.bin`・`d<位置>-octree.bin`。`.part` へ書いてから名前を替える。開くたびに全部の `.part` を消し、上限を越えたら `lastUsed` の古いフォルダから消す |

確かめたこと: `packages/app` の型検査とビルドは通り、`dist/main/bundle-reader.mjs` ができる(束に sharp は入らない。UT-9280)。単体試験は 8,170 件のうち 8,169 件が通る(足したのは UT-9262〜UT-9280 の 19 ケース・21 件。UT-330 のビルドの数は 4 から 5 へ直した)。落ちる 1 件は前からの UT-2822(§4.6)。

**段 3 の後半(タスク 4)**: main の側に、読み取りプロセスとの話し口(`BundleReaderClient`。`src/main/bundle/reader-client.ts`)、要約から IVION と同じ形の本文(`images`・`tiled_maps`・`site_model`・データセットの行)を作る所(`bundle-rows.ts`)、`SiteSource` を満たす `BundleSession`(`bundle-session.ts`)を足した。SiteVantage の詳細設計 §72.5。今の読み手(パノラマ・カラーの地図・グリッドマップ・階)と点群の解凍は、IVION のサイトと同じ関数をそのまま通る。`Backend` への配線と画面は段 4(タスク 5・6)。

| 項目 | 値 |
|---|---|
| `BUNDLE_SITE_ID` | 1 |
| データセットの ID | 要約の位置 + 1 |
| 画像の ID | データセットの ID × 1,000,000(`IMAGE_ID_STRIDE`)+ パノラマの番号。番号が 1,000,000 以上のパノラマは行にしない |
| `READER_CLOSE_TIMEOUT_MS` | 3 秒。`closed` か子の `exit` が来なければ `kill` する |
| カラーの地図の `scs_location` の z | 階の `zMin`(`info.xml` は高さを持たない。読み手と画面は xy だけを使う) |

確かめたこと: `packages/app` の型検査とビルドは通る。単体試験は 8,206 件のうち 8,205 件が通る(足したのは UT-9281〜UT-9297 の 17 ケース・35 件)。全体で流したときに落ちた 1 件(UT-477。`pin-job.test.ts`。このタスクで触れていない)は、そのファイルだけを 3 回流し直すと 3 回とも通った。前から落ちていた UT-2822 は今回の全体の実行では通った。

**段 4 の main の側(タスク 5)**: bundle の行の一覧(`BundleStore`。`settings.json` の `bundles`)、記録の鍵、`Backend` のサイトを開く道の入口の種類での分岐、`bundles:add` と `bundle:progress` の IPC と preload、`main.ts` で読み取りプロセスを `utilityProcess` で起こす所を足した。SiteVantage の詳細設計 §72.6。IVION のサイトを開く動きは変えていない(`SiteOpened` に `recordKey`・`capabilities`、`InstanceView` に `kind` を足しただけ)。画面は次のタスク(タスク 6)。

| 項目 | 決めたこと |
|---|---|
| 記録の鍵 | IVION はインスタンスの ID、bundle は `bundle-` + serial の SHA-256 の 16 進の先頭 32 字(`bundleRecordKey`)。開くたびに要約の serial から求める。同じ serial はパスが違っても記録を共有する。行を消しても記録は消さず、設定の読み込みと `setInstances` は鍵の形(`isBundleRecordKey`)の行を残す |
| 行の上限 | `MAX_BUNDLE_ROWS` = 50。越えたら一番古い行を落とす(記録は残る)。同じパスは同じ行 |
| `openReader` の形 | `(hooks: { onExtract, onExit }) => BundleReaderClient`(計画の `(onExtract) => …` から、子の終了の通知を足した)。セッションを作る前に届いた解凍の通知と子の終了は `Backend` が控え、作った後に順に渡す |
| 開く途中の取り消し | `siteClose` が開いている途中の読み取りプロセスも閉じる(別の `siteOpen`・選択・行の削除・アプリの終了)。開いている途中の `siteOpen` は `aborted` |

確かめたこと: `packages/app` の型検査とビルドは通る。単体試験は 8,233 件すべて通る(足したのは UT-9298〜UT-9314・UT-9327〜UT-9329 の 20 ケース。今の試験は、足した項目(`kind`・`recordKey`・`capabilities`・`bundles:add`)のために期待とチャネルの数だけを直した)。`main.ts` の配線(ダイアログと `utilityProcess`)は単体試験の対象外で、起動できることは次のタスクの手での確かめと E2E(タスク 8)で見る。

**段 4 の画面(タスク 6)**: 左パネルの入口の一覧に「bundle を開く」と bundle の行(名前の下にパス、ファイルが無ければその印)を足し、bundle の行を選ぶとログインの節とサイトの一覧の節を出さずに、サイトが 1 件ならそのまま開く。解凍の進み具合をデータセットの行と左パネルに出し、開けなかった理由(空きの不足は必要と空きの GB、NVD、bundle として読めない、ファイルが無い)を辞書の `bundle.*` で出す。SiteVantage の詳細設計 §72.7。画面の図(`docs/features/site-vantage/ui/`)は足していない(§72.7 の文章と表が説明)。

| 項目 | 決めたこと |
|---|---|
| 設定とプロジェクトの鍵 | `site.settingsKey()`: 開き終えた後は `recordKey`。IVION は開き終える前もインスタンスの ID(今までの「サイトを選んだ時点で引く」動きを保つ)、bundle は開き終えるまで null |
| `DatasetRow.extract` | 省ける項目にした(計画では必須)。今の試験の `toEqual` の期待を変えないため |
| `missing` の行 | 選べて接続できる。自動で開こうとして `notFound`(ファイルが見つかりません)を出し、ファイルを置き直せば「再試行」で開く |
| 上端の帯 | bundle の行を選んでいる間は「ログイン中」のユーザーメニューでなく、言語とテーマのボタン |

手での確かめ(試験用のビルドを Playwright の Electron の起動で動かし、`SITE_VANTAGE_TEST_BUNDLE_PICK` に見本の bundle を渡した):

- **読み取りプロセスが起きずに開けなかった**: `dist/main/bundle-reader.mjs` が読み込みの時点で `Dynamic require of "fs" is not supported` で落ちていた(core の依存の yauzl が CommonJS で `fs` を `require` し、ESM の束には `require` が無い)。単体試験は読み取りプロセスを Electron の外で動かすので見えていなかった。`scripts/build.ts` で読み取りプロセスの束の先頭にだけ `createRequire` で `require` を置いて直した(§72.6.6。UT-9336・UT-9337)。
- 直した後: 点群が描かれ(22,325 点、データセット 1 件)、パノラマの印が 3D と地図に 3 つ出て、フロアマップにカラーの地図(壁の色が点群と同じ並び)と階(1F)が出た。カラーの地図を抜いた bundle ではグリッドマップが部屋に重なって出た。見本の地図の向きは 0 なので、向きの符号は確かめられていない(タスク 8 で実物の bundle で見る)。`tiled_maps` の行の式は直していない。
- 読み取りプロセス(Electron の `--utility-sub-type=node.mojom.NodeService` の子)は開いている間だけ 1 つあり、行を外したときとアプリを閉じたときに残らなかった。画面の console に誤りは無く、main の出力は dbus の接続の警告(コンテナに dbus が無い。今までの E2E と同じ)だけ。
- NVD・zip でないファイル・無いファイルで、それぞれ「この形式(NVD)は開けません」「bundle として読めません」「ファイルが見つかりません」が出た。空きの不足は手では起こしていない(単体試験 UT-9334 で見る)。

確かめたこと: `packages/app` の型検査とビルドは通る。単体試験は 8,261 件すべて通る(足したのは UT-9315〜UT-9318・UT-9331〜UT-9337 の 11 ケース)。

直しの 1 回目(レビューの後): (1) 読み取りプロセスが起動したまま応答しない(試験では中身の無い入口。`exit` も `error` も来ない)と `siteOpen` が返らなかったので、入口が起動の合図 `ready` を送り、main は 10 秒(`READER_START_TIMEOUT_MS`)待って来なければ `kill` して `invalid` にする(§72.5.1)。読み込みで落ちる入口(例外・束の不具合・ファイルが無い)は前から `exit` が数十ミリ秒で来て、理由が出ていた(1 回目の起動で「止まった」と見たのは、確かめのスクリプトの待ち方の誤り)。(2) 解凍中の行が失敗・完了しても「解凍中 n%」が残った所を直した。(3) 配布物の確かめに `bundle-reader.mjs` を足した(配布物は asar にまとめないので、`fork` のパスは配布物の中の普通のファイル)。(4) bundle の入口の情報から接続・ダウンロード・キャッシュの行を外した。UT-9338〜UT-9343。今の試験は、偽の bridge に `bundlesAdd` と `settingsKey` を足しただけで期待は変えていない。

**段 5(タスク 7)**: bundle を開いている間、IVION にしか無い機能(POI・キャッシュ・3D モデルとライブラリ・AI のラベル付け・プレート・メッシュ・BIM・計測の地理座標)の入口を `disabled` にし、ツールチップに「{機能の名前} — bundle では使えません」(辞書の `bundle.unsupported`)を出す。プロジェクトエクスプローラーは計測・体積・スペースクリア・ビュープリセットの枝だけにした。SiteVantage の詳細設計 §72.7.6。IVION のサイトとサイトを開いていないときの画面は変えていない。

| 項目 | 決めたこと |
|---|---|
| `SiteService.capabilities` | `site:open` の戻りの値。bundle の入口でサイトを開いている途中は `BUNDLE_CAPABILITIES`(計画では「開いていないときは IVION」。開き終える前に押せない区画が一瞬押せるのを避けた) |
| 覚えた区画・節 | 設定は書き換えず、出すときだけ押せるものへ寄せる(右は既定の `poi` も押せなければ並びで最初の `measure`)。bundle を閉じて IVION のサイトを開けば元の区画に戻る |
| プロジェクトの木の「枝」 | 実体の種類(POI・3D モデル・スペースクリア・ビュープリセット・計測・体積)のうち、`poi`・`model3d` が偽のものを出さない。視点と関連プロジェクトは機能の一覧ではないので残す。アイテムを足すダイアログの種類のタブも同じに絞る |
| 指示書の表の外で塞いだ所 | 3D 表示の右クリックのメニューの 3D モデルの項目とライブラリからのドロップ(`canPlace` に `model3d` を足した) |
| 原文の照合の試験 | ツールバーのボタンの `title` を関数にしたので、UT-3020・UT-3220 の照合する文字列を直した(動きの期待は変えていない) |

手での確かめ(試験用のビルドを Playwright の Electron の起動で動かし、偽の IVION の Alpha 現場と、`SITE_VANTAGE_TEST_BUNDLE_PICK` に見本の bundle を渡した): IVION のサイトでは右と左のツールバーが全部押せ、右パネルは覚えた `poi`。bundle を開くと右の poi・3D モデル・ライブラリ・AI のラベル付け・BIM と左の POI・キャッシュが押せず(プレートとメッシュはもともと出ていない)、`title` が「… — bundle では使えません」、右パネルは計測。計測・体積・スペースクリア・ビュープリセットは押して開く。計測の座標系の「地理座標」は押せず理由が出る。右クリックのメニューはスペースクリアとビューの保存だけ。足すダイアログのタブはスペースクリア・ビュープリセット・計測・体積と関連。IVION のサイトへ戻すと全部押せて右パネルは `poi` に戻った。画面の console に誤りは無く、main の出力は dbus の警告だけ(POI などの読み込みの失敗が繰り返し出ることは無かった)。

確かめたこと: `packages/app` の型検査とビルドは通る。単体試験は 8,283 件すべて通る(足したのは UT-9319〜UT-9323・UT-9344〜UT-9346)。

### 4.9. 手順 3 の段 6: E2E・配布物・設計書のまとめ(2026-11-29。ブランチ `integration-step3`)

見本の bundle(`e2e/fake-ivion/sample-bundle.ts`。偽の IVION の地図棟と同じ部屋)を「bundle を開く」で開く E2E を足し(`packages/app/e2e/bundle-open.spec.ts`・`e2e/support/bundle.ts`)、Linux の配布物に読み取りプロセスが入ることを確かめ、設計書をまとめた(SiteVantage の要件 §3.78・機能設計 §72・詳細設計 §72・機能試験の一覧 `test-functional/bundle-source.yml`)。

手順 3 で決めた値(どれも作る人に任せた値。理由は SiteVantage の詳細設計 §72):

| 項目 | 値 |
|---|---|
| `BUNDLE_SITE_ID`(bundle のサイトの ID) | 1 |
| 記録の鍵 | `bundle-` + serial の SHA-256 の 16 進の先頭 32 字 |
| `BUNDLE_WORK_LIMIT_BYTES`(作業フォルダの全体の上限) | 20 GiB |
| `WORK_FREE_MARGIN_BYTES`(空きの余裕) | 512 MiB |
| `NVR_KEEP`(メモリに持つ `.nvr`) | 4 本 |
| `MAX_BUNDLE_ROWS`(bundle の行の上限) | 50 |
| `READER_START_TIMEOUT_MS`(読み取りプロセスの起動の合図を待つ時間) | 10 秒 |
| `READER_CLOSE_TIMEOUT_MS`(閉じるのを待つ時間) | 3 秒 |
| 通信の型 | `utilityProcess` の `postMessage`(main ↔ 子)だけ |

E2E(`npm run test:e2e -- e2e/bundle-open.spec.ts`。devcontainer の GPU の構成、Electron は SwiftShader):

| ケース | 見ること | 結果 |
|---|---|---|
| FT-5035 | 「bundle を開く」でサイトの選択を経ずにデータセット 1 件と点群(22,325 点)が出る | 通る |
| FT-5036 | パノラマの印 3 つ、印のクリックで撮影位置へ動き、パノラマの中央の画素が壁の色(偽の IVION の地図棟と同じ期待) | 通る |
| FT-5037 | カラーの地図の部屋の中が床の色。カラーの地図を除いた bundle ではグリッドマップ(中が白・壁が黒) | 通る |
| FT-5038 | 階の一覧に 1F | 通る |
| FT-5039 | 計測が serial の鍵で保存され、起こし直して行から開くと戻る | 通る |
| FT-5040 | 右の poi・models・library・aiLabel・plate・mesh・bim と左の poi・cache、計測の地理座標が押せず、ツールチップに理由 | 通る |
| FT-5041 | 行を外しても記録は消えず、開き直すと計測が戻る | 通る |
| FT-5042 | zip でないファイルで「bundle として読めません」、その後 IVION にログインできる | 通る |
| FT-5043 | bundle を開いている間、偽の IVION(127.0.0.1)・遮断・レンダラ・main の Node のどれにも通信が 0 件。読み取りプロセスの束は通信のモジュールを読まない | 通る |

最後の形で 9 件がそろって通った実行は 3 回(最後は `npm run test:e2e` の作り直しから)。書いている途中の失敗は、どれも試験の側の誤りだった: 選んでいる行の「開く」は接続し直さないこと(FT-5037)、計測の点を置く前に落ち着くのを待っていなかったこと(FT-5039)、レンダラから外への要求は CSP が要求の前に断つので遮断の数に出ないこと(FT-5043 の口の確かめ)。製品の不具合は見つからなかった。FT-5043 は、読み取りプロセス(`utilityProcess`)の中の通信を main から数えられないので、子の束の中身で見ている。解凍の進み具合の表示と空きの不足は、見本の bundle が小さく E2E では起こせないので、単体試験で見ている。

今の E2E(手順 3 で触った所に近い spec を 1 つずつ): `ft-shell` 16・`ft-instance` 18・`ft-site` 9・`ft-view` 18・`pano-map` 7・`measure` 1・`crop` 1・`project-explorer` 2・`left-toolbar` 2・`cache` 2 がすべて通り、`right-toolbar` は 5 件のうち 1 件(右ツールバーの見本。基準の一覧にあり、理由も同じ `viewPreset` の期待の欠け)が落ちた。基準([e2e-known-failures.md](e2e-known-failures.md))に無い失敗は無い。基準の FT-29(`ft-instance`)は今回は通った。ほかの spec は流していない。

配布物(`npm run package:linux`): AppImage まで組み立てたが、.deb の組み立てで止まった(electron-builder の fpm が `ar` を要し、devcontainer のイメージに binutils が無い)。そのため配布物の確かめ(`verify.ts`)は流れず、release/ は変わっていない。`--keep-work` で作業フォルダを残し、確かめのうち .deb の分を除いた全部(展開済みフォルダ・推論の部品・uv・CAD・AppImage)を同じ関数で当てると外れは 0 件だった。展開済みフォルダと AppImage の元に `dist/main/bundle-reader.mjs` が入り、ビルドの出力と同じ中身だった。試験の口の無い展開済みの配布物を起こし、main の `dialog.showOpenDialog` を Playwright から差し替えて見本の bundle を選ばせると、読み取りプロセスが起きて点群(22,325 点)が出た。Windows の配布物(`package:win`)は作っていない。.deb を作るには、イメージ([Dockerfile](../.devcontainer/Dockerfile))に binutils を足す必要がある(足していない)。

**実物の bundle での測定は未実施**: 実物の bundle での測定(初回と 2 回目に点群が出るまでの時間、パノラマが出るまでの時間、作業フォルダの大きさ、カラーの地図の向きが点群と合うこと)は未実施。実物の bundle が手元に無いため(この機械に 100 MB を越える `.bundle`・`.zip` は無い)。利用者に頼む。値は作っていない。カラーの地図の向き(`info.xml` の向き)の符号は、見本の向きが 0 なので確かめられていない(`bundle-rows.ts` の `scs_orientation` の式は、偽の IVION の地図と同じ読み手で戻ることだけを単体試験 UT-9282 で見ている)。待ち時間の合格の線は、測った値を見て決める(設計 §6)。実物の bundle での確かめには、次も入れる: 違う現場の bundle 2 本で、`bundle_<serial>.json` の serial が違うこと(記録の鍵は serial から作る。同じ値になるなら、別の現場の記録が混ざるので、鍵の作りを見直す)。

設計書で直したこと: 詳細設計 §72.7.1 の表の列のずれ、§72.6.4 の手順 4 の句点、§72.6.6 と `main.ts` のコメントの「子には通信の権限を与えない(既定のまま)」(`utilityProcess` は既定で Node の通信を使える。読み取りプロセスが通信に出ないのは、読み取りの側のコードに通信の口が無いから、と事実に合わせた)、§72.6.6 の `fork` の引数。設計 [integration-step3-design.md](integration-step3-design.md) は状態を「実装済み」にし、実装で変わった点を §10 に並べた(本文は変えていない)。

**ブランチ全体のレビューを受けて直したこと**(判定は「直せば取り込める」。重大 0、重要 4。単体試験 UT-9347〜UT-9356 を足した。詳細設計 §72 と設計 [integration-step3-design.md](integration-step3-design.md) §10 を合わせた):

- 入口の一覧(`instances:list`)・`bundles:add`・bundle を開く道のファイルの確かめを、同期の `statSync` から、時間切れ(`BUNDLE_STAT_TIMEOUT_MS` = 2 秒)付きの非同期の `stat` にした。届かないネットワークの置き場の行があっても main を止めない。`instancesList`・`bundlesAdd` の戻りは Promise になった(IVION の行の中身と順は変えていない。今の試験は `await` を足しただけ)。
- 書きかけ(`.part`)の名前に読み手ごとの値を入れ、読み手が閉じるときは自分の `.part` だけを消すようにした。同じ bundle を選び直したとき、前の読み取りプロセスの後始末が新しい読み取りプロセスの書きかけを消して `invalid` になっていた。
- 空きが足りないとき、開く bundle のもの以外の作業フォルダを古い順に消して空きを確かめ直すようにした。全部消しても足りなければ `noSpace` で、開こうとして作ったフォルダも残さない。
- serial が空の bundle を開かない(`invalid`、`code: 'SERIAL'`)。空の serial は全部が同じ記録の鍵になる。
- 読み取りの要求の `file` が知らない値なら `invalid`(`internal` になっていた)。
- 開けた bundle の警告の件数とコードだけを main の記録に 1 行出す(`safeLog` の `bundleWarnings`)。使っていない要約の `name` を外した。
- 途中で止まった解凍の `.part` を、アプリの起動のときにも消す(設計 §5.3 のとおり。開くときの掃除も残す)。
- bundle を開いている間は、簡易物理の索引を作らない(3D モデルを使えないサイトでは簡易物理へサイトを渡さない)。
- 追いの直し(直しの確かめ直しで見つかった): 入口の一覧の IVION の行と選択を、bundle の行の確かめを待った後に取るようにした(待つ間に届いたログインと通信の変化が、古い写しで上書きされていた。UT-9356)。
- 片付け: `be-read.ts` の使っていない再 export、記録の鍵の頭の二重持ち、左パネルの冗長な条件。試験の一覧の見出し(FT-5035〜FT-5043)と、機能設計 §72.8 の対応の表(AC-1842 の後半は UT-9305)。

### 4.10. 手順 4 の段 4a: マスクの区画の編集と書き出し(2026-11-29。ブランチ `integration-step4`)

設計 [integration-step4-design.md](integration-step4-design.md)(了承済み 2026-11-29)の段 4a を、計画 [integration-step4a-plan.md](integration-step4a-plan.md) の 8 つのタスクで実装した。bundle を開くと、右の区画「マスク」(スペースクリアの隣)で区画を置き・整え・保存し、マスクを当てた bundle を書き出せる。区画の編集はスペースクリアの編集のセッションを「客」として借り、操作パネル・浮かせる窓・ハンドル・地図・点の見せ方はスペースクリアの部品がそのまま働く。設計書は SiteVantage の要件 §3.79、機能設計 §73、詳細設計 §73(`detailed-design/mask.md`・`mask-export.md`)と §62.28(`detailed-design/hide-volume-guest.md`)、試験の一覧は `test-unit/mask.yml`・`mask-2.yml`・`mask-3.yml`(UT-9357〜UT-9499)と `test-functional/mask.yml`(FT-5044〜FT-5055)。設計から変わった点は設計の §10。

| タスク | 中身 | コミット |
|---|---|---|
| 1 | スペースクリアの編集のセッションを客に貸す口(`HideGuest`)、輪郭の層の名前と色(詳細設計 §62.28) | `28269457` |
| 2 | 区画の形の換算(`shared/mask-volume.ts`。水平・垂直・自由 ↔ 姿勢と局所の多角形)と、読み取りプロセスのプロジェクトの読み書き(§73.1・§73.2) | `f299308a` |
| 3 | 機能の口 `capabilities.mask`、`mask:load`・`mask:save`・`mask:reset`、`MaskService`(§73.3・§73.4)。書き込みを 1 つずつ順に流す直し | `c8312463`(試験の競り合いの直し)・`3d09df39`・`9a2fe82a` |
| 4 | 区画「マスク」・属性編集の処理の欄・3D 表示の輪郭(橙)・右クリックの「マスクを追加」(§73.5・§73.6)。区画に埋め込む操作パネルの枠を共通の部品にした | `1836b96f`・`a5034140` |
| 5 | 書き出しに使う Node と CLI の見つけ方(`SITE_VANTAGE_NODE`)、書き出しの子プロセスと IPC(§73.7・§73.8) | `3c0b7a2b`・`5cc2e9a9` |
| 6 | 書き出しの画面(「書き出し…」・進み具合の行・結果の行・「この bundle を開く」。§73.9) | `eaa47043` |
| 7 | 配布物に Node 22.23.4・CLI・sharp を `resources/bundle-tools/` として同梱し、配布物の確かめの決まりを変えた(§73.10) | `4d067cd5` |
| 8 | 書き出しが通る見本の bundle、E2E、試験の口 `mask()` の確かめ、設計書のまとめ(§73.11) | この節を書いたコミット |

計画で決めた値は計画の末尾の表(IPC のチャンネル、区画の数の上限 10,000、`SITE_VANTAGE_NODE`、`resources/bundle-tools/{node,cli,node_modules}`、試験の口 `SITE_VANTAGE_TEST_MASK_OUTPUT`、向きを選ぶ許し 1e-4° ほか)。

**見本の bundle**: core の書き出しは、パノラマの 4 つの段のタイルが段ごとに 2 倍であることを要る。手順 3 の見本の `.nvr` は段 0 だけが中身なので、`makeSampleBundle({ panoLevels: 'doubling' })`(段 0〜3 を一辺 64〜512 px のタイル)を足した。省けば今の見本のまま。本物の CLI(`node packages/cli/dist/main.js export … --json`)で、区画 1 つ(パノラマはぼかす 1.0°、点群は切り取り)のプロジェクトが終了コード 0、レポートの `volumes` 1 件・`panoramas` 3 件で通った(約 5 秒)。

E2E(`npx playwright test e2e/mask.spec.ts`。devcontainer、Electron は SwiftShader、試験の口つきのビルド):

| ケース | 見ること | 結果 |
|---|---|---|
| FT-5044 | bundle で区画が押せて空の一覧。IVION のサイトでは押せず、title が「マスク — bundle を開くと使えます」、`mask:` の IPC が 0 件 | 通る |
| FT-5045 | 追加 → クリック → 保存で行が増え、`sample-office.mask.json`(版 3、区画 1、serial が見本) | 通る |
| FT-5046 | 起こし直して行が残り、名前・パノラマ(モザイク)・点群(べた塗り)の変更だけがファイルに出て、形の項目は替わらない | 通る |
| FT-5047 | 片方のセッションの間、もう片方の「追加」と編集が押せない | 通る |
| FT-5048 | まとめての削除で行とファイルの区画が消える | 通る |
| FT-5049 | bundle-editor の形の 3 つの向きを読んで輪郭が 3 つ、1 つの名前だけ直しても 3 つとも形が元のまま | 通る |
| FT-5050 | 別の serial のファイルで「別の bundle のプロジェクトです」、追加が押せずファイルは元のまま。「新しく始める」で空になる | 通る |
| FT-5051 | 書き出しで進み具合と結果の行、出力とレポート(区画 1)。間は追加が押せない | 通る |
| FT-5052 | 「この bundle を開く」で書き出した bundle が入口に足されて開く | 通る |
| FT-5053 | 取り消しで「書き出しを取りやめました」、出力・レポート・`.partial`・子が残らない | 通る |
| FT-5054 | 書き出しの途中でアプリを終えると、出力・`.partial`・子(`node … export`)が残らない | 通る |
| FT-5055 | `SITE_VANTAGE_NODE` に無いパスで「書き出し…」が押せず理由が出て、追加と保存は使える | 通る |

12 件が通った実行は 2 回(1 回は `bundle-open.spec.ts` と一緒に)。書いている途中の失敗は、どれも試験の側の誤りだった(区画は隠して置いてあるので数でなく見え方で見る、閉じたアプリを後片付けで閉じ直していた)。製品の不具合は見つからなかった。

近い spec: `bundle-open.spec.ts`(手順 3。見本の既定の形は変えていない)は 9 件すべて通る。スペースクリアの spec 全部(`hide-volume*.spec.ts` の 8 つ、57 件)は、このブランチで 48 件が通り 9 件が落ちた。落ちた 9 件は、手順 1 の基準([e2e-known-failures.md](e2e-known-failures.md))のスペースクリアの 9 件とちょうど同じ(FT-4414・FT-4415・FT-4417・FT-4418・FT-4419・FT-4420・FT-4423・FT-4447・`hide-volume-3` の参考)。main(`e3679517`)を `git worktree` で取り出して同じ spec を流した結果とも、通る・落ちるの組が 57 件すべてで同じだった。(FT-4447 はその後、両側で揺らぐと分かった。下の「確かめの穴を埋めた」)

確かめたこと: `packages/app` の型検査とビルドは通る。単体試験は 8,549 件すべて通る(全体の実行で揺らぐ試験は今回は落ちなかった)。タスク 8 で足した単体試験は UT-9488・UT-9489(試験の口 `mask()` の値の確かめと main の口)、書き直した既存の試験は UT-372(main の試験の口の数が 29 から 30)。

全体のレビューの直し(2026-11-30): 行に載せた輪郭はマスクでもマゼンタで強調する、書き出しの始め(出力先を選ぶ・上書きを確かめる間)も編集の錠を掛ける、保存・「新しく始める」・「この bundle を開く」・取り消しの約束の失敗を画面に出す(取り消しは押し直せる)、上書きの確かめを Linux の保存のダイアログに頼らない(`MaskExportTarget.confirmed`)、配布物では `SITE_VANTAGE_NODE` を見ない、読み込みの失敗の行は「読み直す」だけ、`INTERNAL` の文に書き込みの権限を足す、配布物の確かめで `@img/sharp` も見る。単体試験は UT-9490〜UT-9499 を足し、8,576 件すべて通る。`mask.spec.ts` の 12 件が通る(FT-5049 に載せたときの色、FT-5051 にレポートの区画の効き、FT-5053・FT-5054 に一時フォルダの作業フォルダを足した)。設計から変わった点は設計の §10。

**確かめの穴を埋めた(2026-11-30。全体のレビューの I-3・I-4)**

- 配布物からの書き出し(I-3): HEAD `e6b4e404` で `npm run package:linux -- --keep-work`(.deb の段で止まるのは今までどおり。展開済みのフォルダと AppImage はできる。`build-info.json` の commit は HEAD、`dirty: false`)。手での確かめ `e2e/packaged/mask-export.spec.ts`(詳細設計 §73.11.4。`SITE_VANTAGE_PACKAGED_APP` があるときだけ流れる)を `xvfb-run -a` で流し、`linux-unpacked/site-vantage`(23.9 秒)と AppImage(FUSE が無いので `APPIMAGE_EXTRACT_AND_RUN=1`。26.0 秒)の両方で通った。試験の口の無い配布物で、ダイアログを main の `dialog` の差し替えで答え、画面の操作だけで、見本(`panoLevels: 'doubling'`)を開いて区画を 1 つ置いて保存し、書き出して結果の行が「書き出しました: masked.bundle」、レポートの区画が置いた 1 つで点 441 を除きパノラマ 3 枚に当たった(FT-5051 と同じ判定)。同梱の Node が書き出したことは 2 つで見た: `SITE_VANTAGE_*` を外し node の無い PATH で起こした(その PATH で `node --version` が `ENOENT`)。書き出しの間の `pgrep -af` の子のコマンド行が `<resourcesPath>/bundle-tools/node/node <resourcesPath>/bundle-tools/cli/dist/main.js export … -o …/masked.bundle --json --progress-json` だった(AppImage では `/tmp/appimage_extracted_…/resources/…`)。Windows の配布物では流していない(§6)。
- スペースクリアの、このコンテナで落ちる 9 件(I-4): 落ちる所の前後で、ブランチの変えたセッションの処理(`#apply`・`cancel()`・`removeMany`・× を `sv-hide-volume-embed` へ移したこと)が見えているかを確かめた。試験の口つきのビルドで 9 件だけを、ブランチ(`e6b4e404`)と main(`e3679517` の worktree)で流した。
  - 8 件(FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423・`hide-volume-3` の参考)は、落ちた確かめの行と受け取った値が両側で同じだった(FT-4417 の上面のずれ 0.118 なども同じ)。参考を除く 7 件は、値を集めてから終わりに `expect.soft` で見る作りで、落ちたのはどれも soft だけなので、手順は最後まで流れ、途中の待ち(セッションが始まる・終わるなど)と、落ちていない soft の確かめは両側で通っている。試験が書き出す値の行(`[FT-44xx] {…}`)も、ID を除いて 7 件とも両側で一字一句同じだった。
  - 参考は 520 行(1 行目の除去を切って `aria-pressed` が `false` になるのを待つ。受け取りは `true`)で、待ちが 120 秒で切れて止まる。両側で同じ。その後の編集のセッション・Z の移動・保存は両側とも流れていない。
  - FT-4447 は、すべてを選んだ直後に読む「まとめての削除」の `aria-disabled`(451 行。期待は偽)だけで揺らぐ: main は 4 回中 3 回が `true` で落ち、ブランチは 4 回とも通った(タスク 8 の全体の実行ではブランチでも落ちた)。クリックの直後に変更の検出を待たずに読む試験の側の競り合いで、そのほかの値(確認の題・本文・件数・Esc と背景で閉じない・取り消し・削除の後に直している立体が残る・セッションが `edit` のまま)は両側で同じだった。
  - 見えた手順と見えない手順は §6。

### 4.11. 手順 4 の段 4b: プレビューと数え上げ(2026-11-30。ブランチ `integration-step4`)

設計 [integration-step4-design.md](integration-step4-design.md) §5.7 の段 4b を、計画 [integration-step4b-plan.md](integration-step4b-plan.md) の 8 つのタスクで実装した。main が bundle ごとにマスクのヘルパー(CLI の `mask-service` を同梱の Node で起こす子プロセス)を 1 つ持ち、区画「マスク」の行に写るパノラマの数、属性編集のモードに当たるパノラマの一覧、パノラマのプレビュー(書き出しと同じ処理を当てた見え方。正距円筒とキューブ)、当たる範囲の重ね表示、点群のプレビュー(切り取りの点を描かず、塗る点を書き出しと同じ色にする)を出す。どれも区画「マスク」を開いている間(全体のレビューの直しの後は、マスクの編集のセッションの間も)だけ動く。設計書は SiteVantage の要件 §3.79(REQ-1224〜REQ-1230・AC-1854〜AC-1861)、機能設計 §73.8〜§73.11、詳細設計 §73.12〜§73.17(`detailed-design/mask-preview.md`・`mask-preview-2.md`・`mask-preview-3.md`)、試験の一覧は `test-unit/mask-4.yml`・`mask-5.yml`・`mask-6.yml`(UT-9500〜UT-9639)と `test-functional/mask-preview.yml`(FT-5056〜FT-5064)。設計から変わった点は設計の §10(「段 4b」の行)。

| タスク | 中身 | コミット |
|---|---|---|
| 1 | ヘルパーの土台を main へ移す: 区画の鍵(`maskShapeKey`・`maskPaintKey`)、数え上げの台帳と順、ヘルパーのホスト(起こす・起こし直す・あきらめる・止める)(§73.12.1〜§73.12.3) | `65a11966` |
| 2 | 要約とプロジェクトから渡すもの、`MaskServiceBackend` と IPC、数え上げの口、止めるときと試験の口(§73.12.4〜§73.12.6)。数え上げの区画をホストの計算まで先に確かめる直し | `e3b860e7`・`7da7e9c8` |
| 3 | 行の数・ヘルパーの知らせ・当たるパノラマの一覧、設定 `panels.mask`(§73.13) | `8fe738e4` |
| 4 | パノラマのプレビュー(正距円筒)と入切の行(§73.14.1〜§73.14.4)。区画を開いている間だけ出し、地点の替わりで前の覚えをすぐ捨てる直し | `14b39942`・`d603f21b` |
| 5 | キューブのパノラマのプレビュー(worker で差し替えてから正距円筒へ直す。§73.14.5) | `08e72afb` |
| 6 | 当たる範囲の重ね表示(§73.15) | `6b008669` |
| 7 | 点群のプレビュー(点の属性 `svMask` と頂点のシェーダ。§73.16)。止めたら走っている集めを取り消す直し | `f4be8ba8`・`0697359a` |
| 8 | E2E、配布物の確かめ、設計書と計画書のまとめ(§73.17) | この節を書いたコミット |
| 直し | ブランチ全体のレビューの指摘の直し(下の「全体のレビューの直し」) | 「全体のレビューの直し」の段落を書いたコミット |

計画で決めた値は計画の表(起こし直しの数え方、地点の番号 `imageId`、数え上げの間引き 500 ms、出し直しの静かな間 400 ms、重ね表示の段と色、点の印 `svMask`、入切の既定 入・切・切、設定 `panels.mask` ほか)。

E2E(`npx playwright test e2e/mask-preview.spec.ts`。devcontainer、Electron は SwiftShader、試験の口つきのビルド、本物のヘルパー):

| ケース | 見ること | 結果 |
|---|---|---|
| FT-5056 | 区画を開くまでヘルパーを起こさず、開くと「数え中…」→「数え中 0 / 3」…→「写る 3 枚」(約 1.7 秒)。同じ区画で書き出したレポートの `panoramas` も 3 | 通る |
| FT-5057 | 属性編集のモードの一覧(3 行、数え上げの順)の行を押すとそのパノラマへ移る。データセットを隠すと全部の行が押せず理由が出て、戻すと押せる | 通る |
| FT-5058 | べた塗りの区画で中央が赤 → 緑、切で赤、入で緑。区画を閉じると赤(入切は入のまま)、開き直すと緑 | 通る |
| FT-5059 | 重ね表示を入れると色の乗った画素が約 5 万(外接矩形が画面の中央を含む)、切で 0 | 通る |
| FT-5060 | 点群のプレビューで切り取りの区画の中の赤い画素 4,535 → 0、切で戻る。べた塗り `#00ffff` で中の点が水色(約 6,000 画素) | 通る |
| FT-5061 | 数え上げの途中で子を止めても別の子で数え終わる。続けて 2 回(2 つ目は起こした子が何も応えないうち)止めると `stopped`、知らせと「もう一度試す」、数は「—」、入切は押せず、追加は押せる。押すと戻り、新しい区画も数える | 通る |
| FT-5062 | bundle の行を外す・アプリを閉じると、ヘルパーの子が残らない | 通る |
| FT-5063 | `SITE_VANTAGE_NODE` に無いパスで、数が「—」、3 つの入切が押せず理由、追加と保存は使え、数え上げ・プレビューの IPC が 0 件 | 通る |
| FT-5064 | 1 地点を数えた所で書き出しを始めると、書き出しの間は「数え中 1 / 3」のまま、終わると 2 / 3 から続けて「写る 3 枚」(レポートと同じ) | 通る |

9 件は spec ごとに流して通った後、`mask-preview.spec.ts`・`mask.spec.ts`・`bundle-open.spec.ts` を一緒に流して 30 件すべて通った(7.4 分)。書いている途中の失敗は、どれも試験の側の誤りだった(データセットの切り替えは左パネルの節 dataset に在る、閉じた bundle の口は null でなく `{ idle, null }`、閉じたアプリを後片付けで閉じ直していた)。FT-5064 は最初、Playwright から待って押すと 1 地点を数え終える前(0 / 3)にしか書き出しを始められず「続きから」が見えなかったので、ページの中で行の文の替わりと同じ時に押す形にした(3 回とも 1 / 3 で始まった)。FT-5061 の 2 回続けて止める所は、起こし直した子の pid の替わりを待ってから止め、その時の状態が `starting` であることも確かめる(数え終えた後で送る頼みが無いので、時機の競り合いは無い)。製品の不具合は見つからなかった。

**スペースクリアが変わっていないこと**: 段 4b は点群の頂点のシェーダ(`svMask`)と `CloudView`(`setMaskJudge`・`flushUploads`)に手を入れ、スペースクリアのどのケースもそこを通るので、これを主な証拠にした。§4.10 と同じやり方で、試験の口つきのビルドで `hide-volume*.spec.ts` の 8 つ(57 件)を、ブランチ(`0697359a`)と main(`15dfb9c1` の `git worktree`)で流した。

- ブランチは 50 件が通り 7 件が落ち(35.8 分)、main は 48 件が通り 9 件が落ちた(35.6 分)。両側で落ちた 7 件は §4.10 の 9 件のうちの FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423 で、落ちた確かめの行と受け取った値が両側で一字一句同じ(FT-4417 の上面 2.382 なども同じ)。試験が書き出す値の行(`[FT-44xx] {…}`、41 行)も、UUID を除いて、FT-4411 の視点のドラッグの後の yaw(通るケース。ドラッグの量の時機の差)と FT-4447 の `delDis` を除き一字一句同じだった。
- 違いの 2 件はどちらも main の側だけの揺らぎ: FT-4447 は §4.10 の 451 行(すべてを選んだ直後の `aria-disabled`。試験の側の競り合い)。FT-4851 は 140 行(キャンセルの直後に読む `applied` が `true` のまま)で、main とブランチで 3 回ずつ流し直すと 6 回とも通った。
- `hide-volume-3` の参考(520 行で 120 秒の待ちが切れていたもの)は、今回は両側で通った。

**配布物**: HEAD `0697359a` の上で(この節の E2E と設計書は未コミットなので `build-info.json` は `dirty: true`。製品のコードは HEAD のまま)`npm run package:linux -- --keep-work`。.deb の段で止まるのは今までどおりで(`ar` が無い)、展開済みのフォルダと AppImage はできる。`e2e/packaged/mask-export.spec.ts` に段 4b の確かめを足し(詳細設計 §73.17.4)、`linux-unpacked/site-vantage`(25.1 秒)と AppImage(`APPIMAGE_EXTRACT_AND_RUN=1`。28.7 秒)の両方で通った。区画を保存した後、行に「写る 3 枚」が出て、書き出したレポートの `panoramas` も 3(点 441 を除く)。数えたヘルパーの子のコマンド行は `<resourcesPath>/bundle-tools/node/node <resourcesPath>/bundle-tools/cli/dist/main.js mask-service <bundle>`(AppImage では `/tmp/appimage_extracted_…/resources/…`)で、書き出しの子と同じく同梱の Node だった。Windows では流していない(§6)。

確かめたこと: `packages/app` の型検査とビルドは通る。単体試験は 8,825 件すべて通る(タスク 8 では足していない。試験の口と main の口は変えていないので、`UT-9623` からの番号は使っていない)。E2E の部品(`e2e/support/mask.ts`)に、ヘルパーの口・子の数え方・行の数の文の覚え・パノラマの向き・画素の数え方を足した(詳細設計 §73.17.2)。設計書は §73.12〜§73.16 をコードと読み比べ、`registerMaskServiceIpc` のチャネルの数(5 → 7 本。`mask:overlay`・`mask:cloud-preview` の行)、`MaskPreviewService` の deps(`settings`・`pano`)、試験の口の鍵(後の段の 3 つ)、ヘルパーを止め始める時機、`PanoViewService.all` に読み手が無いこと、各節の確かめから E2E への参照を直した。

**全体のレビューの直し**(ブランチ全体のレビューの指摘を 1 度にまとめて直した。依頼書は `.superpowers/sdd/integration-step4b-plan/final-fix-brief.md`): 集めが要らなくなった(区画を消す・ぼかしを切り取りに替える)のに走り続ける点群の集めを取り消す。main がヘルパーの形の合わない行で捕まえない例外を出さない(行の形を確かめて捨て、失敗の `res` は誤りが読めなくても頼みを断る)。重ね表示の大きさ・矩形・区分の長さを main が確かめ、上限を正距円筒 4,096 × 2,048・キューブの面 1,024 にして、下げる段を最初の応えから 1 度に決める。変わる所の無いプレビューで画像を読み直さない。重ね表示・点群のプレビューにも失敗の印を出し、パノラマのプレビューの失敗では main がその地点の覚えを捨てて元の画像へ戻す。ヘルパーの止まりの知らせを「数え上げとプレビューを使えません」に直す。頼む条件を「区画「マスク」を開いているか、マスクの編集のセッションの間」に広げる。判定を替えたら見えていないノードの古い点の印も外す。失敗した数え上げを開き直し・書き出しの後に試し直す。英語の単数(「In 1 panorama」)。試験は UT-9623〜UT-9639 を足し(17 件。機能をまたぐ `sync` の試験 2 件を含む)、FT-5061(起こし直した子にまだ数える地点があること)と FT-5064(書き出しの間の標本が 1 つ以上で、どれも始めの数 + 1 を越えないこと)の確かめを強めた。単体試験は 8,847 件すべて通り、E2E は `mask-preview.spec.ts`・`mask.spec.ts` の 21 件が通り(5.8 分)、FT-5061・FT-5064 をさらに 2 回ずつ流して通った。設計の §10 に、重ね表示の大きさの上限、ヘルパーの応えの確かめ、失敗の印、頼む条件の広げを足した。

### 4.12. 手順 4 の段 4c: パノラマの 2D マスク(2026-11-30。ブランチ `integration-step4`)

設計 [integration-step4-design.md](integration-step4-design.md) §5.11(4c の画面の節。2026-11-30 に足して了承)を、計画 [integration-step4c-plan.md](integration-step4c-plan.md) の 8 つのタスクで実装した。パノラマの表示で、区画「マスク」の「追加 ▾」から矩形(2 回のクリック)か多角形(クリックで頂点、最初の点・ダブルクリック・Enter で閉じる)を置き、スペースクリアと同じ並びの操作パネルで移動・形状編集・属性編集(名前とパノラマの処理)をして保存する。プロジェクトのファイルの `masks2d`(bundle-editor と同じ形)に書き、触っていないマスクは読んだまま書き戻す。レンダラはパノラマを `imageId` で扱い、データセットのフォルダ名は main だけが持つ。一覧は 3D の区画の後に「パノラマのマスク」を並べ、ダブルクリックで描いたパノラマへ移って形の中心を向く。写真の上に輪郭・置いている線・ハンドル・(当たる範囲を入れているとき)塗りを出し、パノラマのプレビューはセッションの途中の形も当てる。セッションはスペースクリアの「よそのセッション」(§62.28.7)の枠に入り、スペースクリア・3D の区画と同時に 1 つ。

| タスク | 中身 | コミット |
|---|---|---|
| 1 | データの通り道: レンダラへ渡す形(`target` を除き `imageId` を付ける)、保存と main の確かめ、プレビューに添える(§73.18)。㊙ の色・読んだままの形の確かめを省く・保存の後の `imageId` の直し | `021d8e9a`・`b8c9028d` |
| 2 | 形の操作(矩形・ハンドル・ドラッグ・頂点の削除・多角形へ・輪郭・中心・名前)と画面 ↔ 緯度・経度(§73.19)。幅の広い矩形を多角形にしても補集合にならない直し | `ad732087`・`dc0c2cce`・`cc30da63` |
| 3 | 置き方の状態機械(§73.20) | `cf1fd1c4` |
| 4 | セッションとスペースクリアとの排他(よそのセッション。§73.21・§62.28.7)。「描画を編集」・パノラマの右クリックのメニューを止め、プレビューを頼む直し | `eebbe1b0`・`356377c3` |
| 5 | 操作パネルの中身と、パノラマの処理の欄を 3D の属性の欄と共有(§73.22)。CSS をスペースクリアの定数の共有にする直し | `d60d291b`・`3e51a86d` |
| 6 | 写真の上の見せ方(輪郭・置いている線・ハンドル・塗り)と、パノラマの表示の持ち手(§73.23)。重ね表示の面の部品の共有、閉じたセッションへのドラッグとドラッグ中の頂点の削除を止める直し | `39def986`・`5e11e421` |
| 7 | 区画の「追加 ▾」のメニュー、パノラマのマスクの一覧、両方に効く絞り込み・まとめての操作、書き出しを押せない理由(§73.24) | `7a2d3c9b` |
| 8 | E2E とレンダラの試験の口(§73.25)、設計書と計画書のまとめ | `df1ec44d` |
| 最終レビュー | 頂点を除いた形が自己交差などになるなら除かずに知らせる(§73.21.3。UT-9705)、`mask-attributes.ts` の使わない枝・関数・import を除く、設計書の参照の直し | この行を書いたコミット |

計画で決めた値は計画の表(頂点 3〜64、最小の幅 0.2°、クリック 3 px・ダブルクリック 400 ms・閉じる 8 px・ハンドル 12 px、経度の連続の取り方、塗りの 1,024 × 512 と色、新しいマスクの名前と処理、置いている途中・置いた後のパノラマの移り ほか)。計画と違えた所は設計の §10 の「段 4c」の行(操作パネルの並び、領域をポリゴンにする、プレビューを出す間、行のダブルクリックの視野角、塗りの濃さ、受け付けない形の経度の幅)。

E2E(devcontainer、Electron は SwiftShader、試験の口つきのビルド、本物の CLI):

| spec | 結果 |
|---|---|
| `e2e/mask-pano.spec.ts`(新規。FT-5065〜FT-5071) | 7 件すべて通る(2.1 分) |
| `e2e/mask.spec.ts`(FT-5044〜FT-5055。タスク 7 で「追加」をメニューにした所を書き直した) | 12 件すべて通る(3.3 分) |
| `e2e/mask-preview.spec.ts`(FT-5056〜FT-5064) | 9 件すべて通る(3.0 分) |
| `e2e/hide-volume*.spec.ts` の 8 つ(57 件) | 48 件が通り 9 件が落ちた(38.3 分)。下の「スペースクリアが変わっていないこと」 |

| ケース | 見ること |
|---|---|
| FT-5065 | 2 回のクリックで矩形。押した 2 点が隅に写る(3 px 以内)。名前を替えて保存すると行(「ぼかす 1.0°」「… #番号」)とファイルの `masks2d`(`target.dataset` が `map-room`、`panorama.method` が `gaussian`)。起こし直しても同じ |
| FT-5066 | 多角形を 4 点置いて Enter。各頂点が押した位置に写る |
| FT-5067 | 別のパノラマで yaw 150° を見て行をダブルクリックすると、描いたパノラマへ戻り、矩形の中心が画面の中央(4 px 以内)。視野角は同じ |
| FT-5068 | 矩形と多角形を書き出すと、レポートの `masks2d` が 2 件で `panoramas` がどちらも 1 |
| FT-5069 | 多角形の 2 点の後にパノラマを移ると、点が捨てられ知らせ。移った先で置ける |
| FT-5070 | セッションの間、マスクとスペースクリアの「追加」が押せず、キャンセルで押せる。逆も |
| FT-5071 | 点群の表示で「パノラマに描く」が押せず、ツールチップ「パノラマの表示で使えます」 |

写真の上の位置は、レンダラの試験の口 `maskPanoScreen`(緯度・経度 → 画面の px)で読む(画素の色から推し量らない)。置いている間のクリックは印の上でもマスクの点になるので、置いている途中にパノラマを移るのは試験の口 `panoOpen` で行う(詳細設計 §73.25)。書いている途中の失敗は試験の側の誤りだった(処理の方式の名前は `blur` でなく `gaussian`、見本のパノラマの `imageId` は番号と違う、向きを替えるドラッグが 3 px 以内だと点になる)。

**スペースクリアが変わっていないこと**: 段 4c は `HideVolumeService`(よそのセッションの枠)・操作パネルの宿(`hide-volume-ops-panel.ts`・`hide-volume-embed.ts`・`hide-volume-floating.ts`)・パノラマの表示の持ち手の列に手を入れた。§4.11 と同じやり方で、試験の口つきのビルドで `hide-volume*.spec.ts` の 8 つをブランチ(`7a2d3c9b` + 試験の口)で流し、落ちたものを main(`a8a7a509` の `git worktree`)で流した。

| ケース(落ちた行) | ブランチ | main |
|---|---|---|
| FT-4414(`hide-volume-2.spec.ts:263`・`265`) | 落ちる: true を待って false | 同じ行・同じ値 |
| FT-4415(311) | 落ちる: true を待って false | 同じ |
| FT-4417(393) | 落ちる: ≤ 0.05 を待って 0.118 | 同じ(0.11799999999999988) |
| FT-4418(466・468) | 落ちる: 0 を待って 2、true を待って false | 同じ |
| FT-4419(495・499・500) | 落ちる: false を待って true、true を待って false | 同じ |
| FT-4420(575・576) | 落ちる: true を待って false、「スペースクリアはいつも水平です」を待って "" | 同じ |
| FT-4423(699) | 落ちる: true を待って false | 同じ |
| 参考(`hide-volume-3.spec.ts:520`) | 3 回とも落ちる: `aria-pressed` "false" を待って "true"(行の除去の入切を押しても替わらない) | 1 回目は通り、続く 2 回は同じ行・同じ値で落ちた(main でも揺らぐ) |
| FT-4447(`hide-volume-4.spec.ts:451`) | 一緒に流すと落ち、流し直すと 1 回通り 1 回落ちた: false を待って true | 1 回目は通り、2 回目は同じ行・同じ値で落ち、3 回目は通った(§4.10・§4.11 と同じ揺らぎ) |

- 7 件(FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423)は 4b(§4.11)と同じ所・同じ値で、両側で落ちる。
- 参考と FT-4447 は main でも同じ行・同じ値で落ちることがあり、どちらも揺らぎ。参考の 520 行は §4.10 でも両側で落ちていた所(4b では両側で通った)。
- ほかの 48 件はブランチで通った。

確かめたこと: `packages/app` の型検査・単体試験・ビルドは通る(タスク 8 では単体試験を足していない。試験の口だけを足した)。設計書は、機能設計 §73.12〜§73.17(4c の画面)と §73.7 の表の REQ-1231〜REQ-1235 の行、要件 REQ-1231〜REQ-1235・AC-1862〜AC-1867、機能試験 `test-functional/mask-pano.yml`、詳細設計 §73.25(E2E)、設計の §10 の「段 4c」の行、計画の「設計との対応」を書いた。機能設計 §73.2 の区画の絵の、4a の 2D の件数の行を「パノラマのマスク」の行に直した。`test-functional/mask.yml` の手順 MA を「追加 ▾」のメニューに合わせた。配布物の組み立ては、この段では流していない(書き出しの通り道は 4a・4b と同じ CLI で、パノラマのマスクは CLI がもともと扱う)。

### 4.13. 手順 4 の段 4d: 重なりの整理(2026-11-30。ブランチ `integration-step4`)

設計 [integration-step4-design.md](integration-step4-design.md) §5.12(4d の作りの節。2026-11-30 に足した)を、計画 [integration-step4d-plan.md](integration-step4d-plan.md) の 6 つのタスクで実装した。bundle を開いた画面の点群の表示の吹き出しに、チェック「重なりの整理」(既定は入、アプリ全体で 1 つの設定 `cloudOverlap`。IVION のサイトでは出さない)を足した。入のとき、読み取りプロセスの中の worker スレッドが全部の点を 1 度ずつ読み、5 cm の升(階ごとの四角柱)ごと・データセットごとに数えて勝ちを決める(bundle-editor の `overlap-engine` ほかを `packages/app` へ移し、移した先を正にした)。勝ちの表は変わったときだけ main へ送り、main は最後の表を持ってレンダラへ「世代が進んだ」と知らせ、レンダラが引く。点ごとの印(なし・勝ち・負け)はレンダラが付け、頂点の属性 `svOverlap` と共有の uniform `uOverlapOn` で、負けの点を描かず勝ちの点を 1.5 倍で描く(計測とクリックの拾いも負けの点を飛ばす)。数えている間はチェックの横に「数え中 N %」。データセットを隠すと数え直さずに決め直す。結果は bundle の隣の `<名前>.overlap.bin`(bundle-editor と同じ版 4)に、数え終えたときと閉じるときに書き、次に開くと続きから数える。閉じると 2 秒の内に止める。設計書は要件 §3.80(REQ-1236〜REQ-1241・AC-1868〜AC-1875)、機能設計 §74(`functional-design/overlap.md`)、詳細設計 §74(`detailed-design/overlap.md`)、試験の一覧は `test-unit/overlap.yml`・`overlap-2.yml`(UT-9706〜UT-9794)と `test-functional/overlap.yml`(FT-5072〜FT-5078)。

| タスク | 中身 | コミット |
|---|---|---|
| 1 | 数える本体を bundle-editor から移す(格子・勝ちの表・点数と勝者・段ごとの数え・キャッシュ。§74.1)。bundle-editor が書いた `.overlap.bin` の固定のバイト列を読める | `5e0cda00` |
| 2 | 読み取りプロセスの worker で数える(`OverlapHost`・worker の入口と束・キャッシュの書き時・閉じるときの 2 秒の打ち切り。§74.2) | `00883280` |
| 3 | main の中継(最後の表・表の確かめ)・IPC・設定 `cloudOverlap`・機能の口 `overlap`(§74.3) | `07aea211` |
| 4 | レンダラの点の印・描き分け・拾い方(§74.4)。先に、見せているノードの組み立てを `cloud-view-nodes.ts` へ出した(`cloud-view.ts` を 1,000 行に収める) | `dfa13194`・`d80eb989` |
| 5 | レンダラのサービス・吹き出しのチェックと進み具合・試験の口 `overlap()`(§74.5) | `c169d327` |
| 6 | 重なる見本の bundle・E2E(§74.6)、設計書と計画書のまとめ | `d6b3ed11`・この行を書いたコミット |

計画で決めた値は計画の表(5 cm の升・階の四角柱・3 点未満と同数は勝ちなし・データセット 254 まで・勝ちの点 1.5 倍・送る間隔・版 4・1 コマ 100 万点・表の枠の上限 2^26・閉じるときの 2,000 ms ほか)。計画と違えた所・計画の後に決めた所は設計の §10 の「段 4d」の行(表はレンダラが知らせの後に引く、候補が 2 つ未満なら数えない、隠すだけでは始めない、前の印を当て直すまで残す、拾いは点の拾いだけ、キャッシュを書く条件と閉じるときの打ち切り、表の確かめ、レンダラは表を作らない、E2E の見本)。

E2E(devcontainer、Electron は SwiftShader、試験の口つきのビルド):

| spec | 結果 |
|---|---|
| `e2e/overlap.spec.ts`(新規。FT-5072〜FT-5078) | 7 件すべて通る(1.7〜1.8 分。2 回流した) |
| `e2e/cloud-settings.spec.ts`・`bundle-open.spec.ts`・`mask.spec.ts`・`mask-preview.spec.ts`・`mask-pano.spec.ts`(38 件) | 38 件すべて通る(10.5 分) |
| `e2e/hide-volume*.spec.ts` の 8 つ(57 件) | 47 件が通り 10 件が落ちた(38.2 分)。下の「スペースクリアが変わっていないこと」 |

| ケース | 見ること |
|---|---|
| FT-5072 | 重なる見本を開くとチェックが入で、`done`・100 %、負けの印(`dropped` > 0)、bundle の隣に `.overlap.bin`、`overlap:start` は 1 つ |
| FT-5073 | 切で白(2 つ目の点群の壁)の画素が増え(実測 3,944 → 5,641)、入に戻すと減る。読み直さず(`overlap:start` は 1 つ)、世代も同じ。シェーダが Electron で動くことの確かめ |
| FT-5074 | 1 つ目のデータセットを隠すと世代が進んで `dropped` が 0、その間の知らせはどれも `done`・100 %(数え直さない)。戻すとまた負けの点 |
| FT-5075 | 入口の行を消して閉じると、その後 4 秒 `overlap:` の IPC が無く、`.tmp` が無く、`.overlap.bin` を書き直さない。開き直すと `resumedLevels` = `levelsTotal` |
| FT-5076 | 切のまま起こし直して開くと `overlap:start` を出さない(口は `state: 'off'`)。入にすると始まって数え終える |
| FT-5077 | IVION のサイトの吹き出しにチェックが無く、`overlap:` の IPC が 1 つも無い |
| FT-5078 | データセット 1 つの見本では、チェックが出て数えずに `done`、`.overlap.bin` を書かない |

見本は段が 1 つで数えるのが速く(1 秒ほど)、「数え中 N %」と数えている途中に閉じるときは E2E では捉えられない(単体試験だけ。§6)。

**スペースクリアが変わっていないこと**: 段 4d はスペースクリアの部品に触れていないが、頂点のシェーダ(`cloud-material.ts`)・`CloudView` の描くノードの組み立て(`cloud-view-nodes.ts` へ出した)・点の拾い(`pick.ts`)・マスクの点群のプレビューの付け外し(`cloud-mask-preview.ts` を一般にした)に手を入れた。§4.12 と同じやり方で、試験の口つきのビルドで `hide-volume*.spec.ts` の 8 つをブランチ(`c169d327` + タスク 6)で流し、落ちた spec を main(`7b752a85` の `git worktree`)で流した。

| ケース(落ちた行) | ブランチ | main |
|---|---|---|
| FT-4414(`hide-volume-2.spec.ts:263`・`265`) | 落ちる: true を待って false | 同じ行・同じ値 |
| FT-4415(311) | 落ちる: true を待って false | 同じ |
| FT-4417(393) | 落ちる: ≤ 0.05 を待って 0.118 | 同じ(0.11799999999999988) |
| FT-4418 | 一緒に流すと 443 行で `TypeError`(ギズモのハンドルが無い)。単独で流し直すと §4.12 と同じ 466・468(0 を待って 2、true を待って false) | 466・468 で同じ値 |
| FT-4419(495・499・500) | 落ちる: false を待って true、true を待って false | 同じ |
| FT-4420(575・576) | 落ちる: true を待って false、「スペースクリアはいつも水平です」を待って "" | 同じ |
| FT-4423(699) | 落ちる: true を待って false | 同じ |
| 参考(`hide-volume-3.spec.ts:520`) | 落ちる: `aria-pressed` "false" を待って "true" | 同じ行・同じ値 |
| FT-4447(`hide-volume-4.spec.ts:451`) | 一緒に流すと落ちる: false を待って true。`hide-volume-4.spec.ts` を流し直すと通る | 同じ行・同じ値で落ちた(揺らぎ) |
| FT-4445(`hide-volume-4.spec.ts:291`) | 一緒に流すと落ちる: 「ギズモのハンドル x がありません([])」。単独でも `hide-volume-4.spec.ts` 全体でも流し直すと通る | 通る |

- 7 件(FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423)と参考は §4.12 と同じ所・同じ値で、両側で落ちる。FT-4447 は両側で揺らぐ。
- FT-4445 と FT-4418 の 443 行は、同じ 1 回の流しで、試験の口のギズモのハンドルが空だった(どちらも 38 分の通しの後半)。流し直すと FT-4445 は 2 回とも通り、FT-4418 は既知の行に戻った。段 4d はギズモに触れていないので揺らぎと見ているが、既知の一覧の外なので記録する(§6)。
- ほかの 47 件はブランチで通った。

確かめたこと: `packages/app` の型検査・単体試験・ビルドは通る(単体試験は 610 ファイル・9,252 件。`backend-bundle` の時間の試験 UT-9347 が 1 回落ち、流し直しで通った。既知の揺らぎ)。単体試験は見本の試験 UT-9794 を足した。設計書は、要件 §3.80(REQ-1236〜REQ-1241・AC-1868〜AC-1875)、機能設計 §74(`functional-design/overlap.md`)、詳細設計 §74.6(試験の見本と E2E)、機能試験 `test-functional/overlap.yml`、索引の §74 の行(詳細設計・機能設計・要件・機能試験の一覧・機能設計の要件の表)、点群の表示の設定(要件 §6.47・機能設計 §47.1・§47.2)の「重なりの整理は置かない」を「bundle のときだけ出す」に、設計の状態の行と §10 の「段 4d」の行、計画の「設計との対応」の単体試験の番号と見本の行を書いた。INDEX.md は `build_doc_index.py` で作り直した。配布物の組み立ては、この段では流していない(`overlap-worker.mjs` が配布物の置き場に要ることは `verify` の試験 UT-9757 で見る)。

### 4.14. 手順 4 の段 4e: NVD を開く・編集する・書き出す(2026-12-01。ブランチ `integration-step4`)

設計 [integration-step4-design.md](integration-step4-design.md) §5.13(4e の節。2026-12-01 に足して了承された)を、計画 [integration-step4e-plan.md](integration-step4e-plan.md) の 4 つのタスクで実装した。core は NVD を既に読み書きできるので、core と CLI は変えていない。読み取りプロセスの NVD の断り(`bundle.kind === 'nvd'` → `unsupported`)を外し、要約(`BundleSummary`)に中身の種類 `kind`(`'bundle' | 'nvd'`。拡張子でなく中身で決める)を足した。「bundle を開く」のダイアログで `.nvd` も選べ、NVD は階 0 のサイト(地図のペインは「地図がありません」、占有地図があれば出す)として開く。マスクの区画・2D のマスク・プレビュー・数え上げ・重なりの整理は作りを変えずに NVD で動く(プロジェクトのファイルは `<名前>.mask.json`、bundle-editor と同じ)。書き出しは、main が開いた入力の種類で保存のダイアログの絞り込み(`.nvd`)と既定の名前(`<名前>_masked.nvd`)を替え、種類を出力先の答え(`MaskExportTarget.kind`)でレンダラへ渡す。レンダラは結果の行に注記(上面の図は元のまま写した)と「この NVD を開く」を出す。開けない理由の `unsupported` は消した。設計書は要件 §3.81(REQ-1242〜REQ-1244・AC-1876〜AC-1880)、機能設計 §75(`functional-design/nvd.md`)、詳細設計 §75(`detailed-design/nvd.md`)、試験の一覧は `test-unit/nvd.yml`(UT-9795〜UT-9808)と `test-functional/nvd.yml`(FT-5079〜FT-5083)。

| タスク | 中身 | コミット |
|---|---|---|
| 1 | 読み取りプロセスで NVD を開き、要約に `kind` を足す。開くダイアログの絞り込み(`BUNDLE_OPEN_FILTERS`)、`unsupported` を消す、見本の NVD(`makeSampleNvd`。§75.1) | `34f89f1d` |
| 2 | 書き出しの絞り込みと既定の名前を種類で替え(`maskOutputDialog`・`exportPick`)、結果の行の文言と注記を種類で替える(§75.2) | `2c6f54a6` |
| 3 | E2E(`e2e/nvd.spec.ts`)と、マスクの E2E の起こし方に `nvd` を足す(§75.3)。階の無いサイトで直す所は無かった | `e81c5746` |
| 4 | 要件 §3.81・機能設計 §75・機能試験の一覧、設計の §10・計画書の §3/§4/§6 と「設計との対応」 | この行を書いたコミット |

計画で決めた値は計画の表(`BundleKind` の置き場、`BUNDLE_OPEN_FILTERS`、`MaskBundle.kind`、ダイアログの絞り込み、既定の名前、`MaskExportTarget.kind`、注記は種類で出す、文言の鍵、上書きの確かめの文言は替えない、見本 `makeSampleNvd`)。計画と違えた所・計画の後に決めた所は設計の §10 の「段 4e」の行(種類の渡し方、注記は種類で出す理由、開くボタンの文「この NVD を開く」、`unsupported` を消した、上書きの確かめ、階 0 で直す所が無かった、E2E の見本)。書き直した単体試験: タスク 1 で UT-9275(NVD を断る → 開く)・UT-9309(NVD の行を外した)・UT-9262(見本の NVD の確かめを UT-9795 へ移した)・UT-9286(`unsupported` の行を外した)・UT-9334(試験の文だけ)、タスク 2 で署名を替えた UT-9456・UT-9465・UT-9470・UT-9490・UT-9497(作り物に `kind`・`format` を足しただけのものは `test-unit/nvd.yml` の頭に挙げた)。

E2E(devcontainer、Electron は SwiftShader、試験の口つきのビルド):

| spec | 結果 |
|---|---|
| `e2e/nvd.spec.ts`(新規。FT-5079〜FT-5083) | 5 件すべて通る(4 回流した) |
| `e2e/cloud-settings.spec.ts`・`bundle-open.spec.ts`・`mask.spec.ts`・`mask-preview.spec.ts`・`mask-pano.spec.ts`・`overlap.spec.ts`・`pano-map.spec.ts`(52 件) | 52 件すべて通る(16.7 分) |
| `e2e/hide-volume*.spec.ts` の 8 つ(57 件) | 46 件が通り 11 件が落ちた(42.1 分)。下の「スペースクリアが変わっていないこと」 |

| ケース | 見ること |
|---|---|
| FT-5079 | 「bundle を開く」で `sample-site.nvd` を開くと行の名前が `sample-site`、理由が出ず、データセットの行 1 つで点群が描かれる。地図のペインは `noMap`(階 0)、クロップの階の選びは「階なし」1 つで押せない。ドールハウス・パノラマが例外なく動き、コンソールに `error` が無い |
| FT-5080 | 占有地図のある NVD で、地図のペインに占有地図 1 つとパノラマの印 3 つ |
| FT-5081 | 区画を置いて保存すると `sample-site.mask.json`(serial は `dataset_uuid`)ができ、行に「写る N 枚」。起こし直して開くと行が残る |
| FT-5082 | 重なりの整理は入で、数えずに `done`・100 %、`.overlap.bin` を書かない |
| FT-5083 | 書き出すと `masked.nvd`(最上位のフォルダは元の 1 つだけ、`bundle_` なし)、結果の行に注記と「この NVD を開く」。押すと書き出した NVD が開く |

**スペースクリアが変わっていないこと**: 段 4e はスペースクリアの部品に触れていない。§4.13 と同じやり方で、試験の口つきのビルドで `hide-volume*.spec.ts` の 8 つをブランチ(タスク 3 まで)で流し、`hide-volume-2`・`-3`・`-4`・`-grips` を main(`c4a71a9a` の `git worktree`)で流した(main は 34 件が通り 8 件が落ちた。28.3 分)。

| ケース(落ちた行) | ブランチ | main |
|---|---|---|
| FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423 | 落ちる(§4.13 と同じ所) | 同じ 7 件が落ちる |
| FT-4447(`hide-volume-4.spec.ts`) | 落ちる(既知の揺らぎ) | 落ちる |
| 参考(`hide-volume-3.spec.ts:511`。§4.13 の `:520` と同じ試験で、行が動いた) | 落ちる | この回は通った |
| FT-4445(`hide-volume-4.spec.ts:299`) | 一緒に流すと落ちる: 「ギズモのハンドル x がありません([])」。単独で 5 回流すと 1 回同じ誤りで落ち、4 回通る | 一緒に流すと通った。単独で 3 回流すと通る・通る・落ちる(同じ誤り)。別の回でも落ちた |
| FT-4845(`hide-volume-grips.spec.ts:116`) | 一緒に流すと落ちる(柔らかい確かめの `grip2` が null)。単独で 2 回流すと 2 回とも通る | 通る |

- 既知の一覧の 9 件(FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423、FT-4447、`hide-volume-3` の参考)は、両側で同じ所で落ちる(参考はこの回の main では通った)。
- FT-4445 は両側で同じ誤りで揺らぐ(§4.13 でもブランチで 1 回見た)。段 4e のせいではないので、既知の揺らぎに足した([integration-step4e-plan.md](integration-step4e-plan.md) の Global Constraints)。
- FT-4845 はブランチの 57 件の通しの中でだけ落ち、単独では 2 回とも通り、main では落ちていない。段 4e はスペースクリアのギズモに触れていない(タスク 1・2 は bundle の読み取り・マスクの書き出し・マスクの区画、タスク 3 は E2E と文書だけ)ので揺らぎと見た。段 4e の最後の確かめ(2026-12-01)では、nvd・mask・overlap と一緒に流した通し(27 件)でまた FT-4845 だけが落ちたので、`hide-volume-grips.spec.ts` を main(c4a71a9a)とブランチで単独に 2 回ずつ流し、どちらも 3/3 で 2 回とも通った。重い通しの中でだけ落ちる揺らぎとして、既知の一覧に足す(FT-4445 と同じ扱い)。
- ほかの 46 件はブランチで通った。

確かめたこと: `packages/app` の型検査・単体試験・ビルドは通る(単体試験は 610 ファイル・9,266 件)。タスク 2 の通しで `pin-job` の UT-477 b(既知の揺らぎ)と、`mesh-pano.test.ts` の UT-2046 b(既知の一覧の外。単独で流し直すと通る。段 4e はメッシュに触れていない)が 1 回ずつ落ちた。UT-2046 b も既知の揺らぎに足した。設計書は、要件 §3.81(`requirements/nvd.md`)、機能設計 §75(`functional-design/nvd.md`)、機能試験 `test-functional/nvd.yml`(タスク 3 で書いた)、索引の §75・§3.81 の行と機能設計の要件の表、手元の bundle を開く(要件 §3.78・§5.78・§6.78、機能設計 §72.4・§72.8)の NVD を断る行を「§3.81 で開く」に、マスクと重なりの整理の要件の制約(§6.79・§6.80)の「NVD は開かない」を「NVD でも同じに使える」に、マスクの書き出し(要件 REQ-1220、機能設計 §73.5、詳細設計 §73.8.1・§73.8.2・§73.9.3)に NVD の節への参照を、詳細設計 §75.1.1 の serial の書き方(空白だけの `dataset_uuid` は通って `invalid` になる)を直し、設計の状態の行と §10 の「段 4e」の行、計画の「設計との対応」の単体試験の番号を書いた。INDEX.md は `build_doc_index.py` で作り直した。配布物の組み立ては、この段では流していない(配布物に足したファイルは無い)。

### 4.15. 手順 4 の段 4f: 上面図(2026-12-02。ブランチ `integration-step4`)

設計 [integration-step4-design.md](integration-step4-design.md) §5.14(4f の節。2026-12-01 に足して了承された)を、計画 [integration-step4f-plan.md](integration-step4f-plan.md) の 4 つのタスクで実装した。core と CLI は変えていない。bundle-editor の上面図の計算(`top-view.ts`)・worker の起こし方(`top-view-host.ts`)・worker の入口(`top-view-worker.ts`)を `packages/app/src/main/bundle/reader/` へ移し、色の図を消して白黒の 1 枚にし、画素の RGB を黒にした(SiteVantage の墨の式が黒の不透明度を墨にするため)。読み取りプロセスは要約のデータセットに印 `topView`(占有地図が無い・点群がある・パノラマが 1 枚以上)を載せ、開いた後に印のあるデータセットを 1 つずつ作ってメモリに持ち(`TopViewQueue`。ファイルに残さない)、main の新しい要求 `topView` に PNG と YAML を 1 回の往復で返す。main の `BundleSession` は印のあるデータセットの地図のパスを占有地図と同じにし、`probe`・`fetchTo` を上面図で答えるので、レンダラ・`viewer-service`・`gridmap.ts` は変えていない。作れなかったデータセットは地図なしで、記録(`safeLog` の `topViewFailed`)にだけ出す。閉じるときは重なりの整理と上面図の worker を並べて止める。設計書は要件 §3.82(REQ-1245〜REQ-1247・AC-1881〜AC-1884。`requirements/top-view.md`)、機能設計 §76(`functional-design/top-view.md`)、詳細設計 §76(`detailed-design/top-view.md`)、試験の一覧は `test-unit/top-view.yml`(UT-9809〜UT-9849)と `test-functional/top-view.yml`(FT-5084〜FT-5087)。

| タスク | 中身 | コミット |
|---|---|---|
| 1 | 上面図の計算と worker を移す(白黒だけ。RGB を黒、`cloudSpacing`・`topViewYaml` を足す)。`dist/main/top-view-worker.mjs` の束と配布物の確かめ(§76.1) | `9b438215` |
| 2 | 要約の印 `topView`、作る順(`TopViewQueue`)、要求 `topView`・知らせ `topViewFailed`、閉じるときに並べて止める、`BundleSession` の占有地図の口で返す(§76.2) | `77790b3b` |
| 3 | E2E(`e2e/top-view.spec.ts`。FT-5084〜FT-5087)と、NVD の FT-5079 の地図のペインの判定を `noMap` から上面図へ(§76.3)。本体を直した所は無かった | `f6651aa4` |
| 4 | 要件 §3.82・機能設計 §76・機能試験の一覧、NVD の要件・機能設計・機能試験の「地図がありません」の書き換え、設計の §10・計画書の §3/§4/§6 と「設計との対応」 | この行を書いたコミット |

計画で決めた値は計画の表(計算の置き場、黒の画素、`cloudSpacing`、`topViewYaml`、worker、作る条件、床の高さ、作る順、結果の形、記録、要求、main の口、閉じる、E2E の見本)。計画と違えた所・計画の後に決めた所は設計の §10 の「段 4f」の行(画素の色、点の間隔、出し方の 1 往復と控え、記録は `safeLog`、列を作る時と床の座標、並べて止める、束と配布物の確かめ、単体試験の PNG の読み方、E2E の見方、直した所が無かった)。計画の前の確かめ(プリフライト。`.superpowers/sdd/integration-step4f-plan/preflight.md`)の F1〜F12 を計画に足して進めた。書き直した単体試験: タスク 1 で UT-330・UT-9464 a(束の数 6 → 7)と UT-9337(banner を持つ束を 3 つに)。どれも `test/scripts/build.test.ts`。タスク 2 は書き直していない(UT-9290(続き)と UT-9521 の固定データに `topView: false` を足しただけ)。書き直した機能試験: FT-5079。bundle-editor から移した単体試験は新しい番号に `移した元` を書き、色の試験(bundle-editor の UT-2067〜UT-2071)は移していない。

E2E(devcontainer、Electron は SwiftShader、試験の口つきのビルド。タスク 3 で流した):

| spec | 結果 |
|---|---|
| `e2e/top-view.spec.ts`(新規。FT-5084〜FT-5087)・`e2e/nvd.spec.ts`(FT-5079 を書き直した) | 9 件すべて通る(2 回流した。2.8 分・2.7 分) |
| `e2e/bundle-open.spec.ts`(9)・`mask.spec.ts`(12)・`overlap.spec.ts`(7)・`pano-map.spec.ts`(7)・`cloud-settings.spec.ts`(1) | 36 件すべて通る(12.6 分) |

| ケース | 見ること |
|---|---|
| FT-5084 | 占有地図の無い NVD で、地図のペインに上面図が 1 つ(`reason: null`・`drawn.maps` 1・`tiles` 0)とパノラマの印 3 つ。部屋の中の画素が点群の外より暗い(見た値は中 53,53,53・外 250,251,252)。`viewerStats().map.bytes` が 0 より大きい。記録に `topViewFailed` が無い |
| FT-5085 | 占有地図のある NVD は今のまま。地図のバイト数が見本の `map.2cm.png` と `.yaml` の和(579) |
| FT-5086 | 占有地図を外した bundle で、カラーの地図のある 1F には上面図を描かない。カラーの地図も外すと上面図がサイト座標の部屋に描かれる |
| FT-5087 | 地図を待っている間に閉じ、占有地図のある NVD を開くと、次の地図だけが出る(地図のバイト数の増え方が占有地図の 2 つのファイルの和) |
| FT-5079 | NVD の地図のペインが上面図(`reason: null`・`drawn.maps` 1)。ほかの判定は段 4e のまま |

**スペースクリアが変わっていないこと**: 段 4f はスペースクリアの部品に触れていない(タスク 1・2 は読み取りプロセス・main の bundle の読み・記録・ビルドの束、タスク 3 は E2E と文書だけ)ので、段 4f の間は `hide-volume*.spec.ts` を main と比べて流していない。ブランチ全体の最後の確かめ(2026-12-02)でブランチの `hide-volume*.spec.ts` の 8 本を通しで流し、46 件が通り 11 件が落ちた。落ちた 11 件のうち 9 件は既知の一覧(FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423、参考の `hide-volume-3.spec.ts:511`、FT-4845)。一覧の外の FT-4431(`hide-volume-3.spec.ts:268`)と FT-4896(`hide-volume-map.spec.ts:151`)は、通しが単体試験の全体の実行 2 本と重なって重かったときに落ちたもので、最後のビルド(ba6b9951)で単独に 2 回ずつ流すとどちらも通った。FT-4896 の地図は IVION の道で上面図に関わらないので、重いときだけ落ちる揺らぎと見る。最後の確かめの残り: 型検査は通り、単体試験は 9322 件のうち既知の揺らぎの UT-2046 b・UT-2477 d だけが落ち(単独で通る)、E2E の top-view・nvd・mask・overlap・bundle-open・pano-map・cloud-settings は 45/45。

確かめたこと: `packages/app` の型検査・単体試験・ビルドは通る(タスク 2 の通しで 613 ファイル・9,321 件)。タスク 1 の通しで `plate-store.test.ts:91`(UT-1906)ともう 1 件(出力が切れて名前が読めなかった)が落ち、流し直すと 612 ファイル・9,295 件すべて通った。タスク 2 の通しで UT-2046 b(既知の揺らぎ)が落ち、単独で流すと通った。UT-1906 は既知の揺らぎに足した(計画の Global Constraints)。設計書は、要件 §3.82(`requirements/top-view.md`)、機能設計 §76(`functional-design/top-view.md`)、機能試験 `test-functional/top-view.yml`、索引の §76・§3.82 の行と機能設計の要件の表、NVD の要件 REQ-1242・AC-1876・§6.81、機能設計 §75.1・§75.3・§75.7、機能試験 `test-functional/nvd.yml` の「地図がありません」(`noMap`)を上面図に書き換え(詳細設計 §75 はタスク 3)、設計の状態の行と §10 の「段 4f」の行、計画の「設計との対応」の単体試験の番号を書いた。INDEX.md は `build_doc_index.py` で作り直した。配布物の組み立ては、この段では流していない(配布物の確かめの `APP_FILES` に worker を足し、その試験 UT-9835 は通る)。

### 4.16. 手順 5: bundle-editor のアプリを消し、設計書を 2 つにする(2026-12-04。ブランチ `integration-step4`)

計画 [integration-step5-plan.md](integration-step5-plan.md) の 5 つのタスクで進めた。利用者が 2026-12-04 に案 A を選んだ: bundle-editor の設計書からアプリの部分を抜き、core・CLI の要件・機能設計・詳細設計・試験を残す。残した節の番号と試験・要件の ID は振り直していない。`packages/core`・`packages/cli` のソースの動きと `packages/app` の動きは変えていない(コメント・試験の置き場・UT-338 の 3 番だけ)。

**消したもの**:

- `packages/bundle-editor-app/`(アプリのソース・試験・配布物の手順)と、`tools/make_splash.py`(アプリの配布物の画像を作るもの。SiteVantage は `packages/app/scripts/package/make_splash.py` を持つ)。
- 直下の `package.json` の workspace のアプリ・`typecheck` のアプリの分・`package:win`、`vitest.config.ts` のアプリの分、`package-lock.json` のアプリの項目。直下の workspace は core・cli の 2 つ。導入は直下と `packages/app` の 2 つのまま(§4.4)。
- `docs/bundle-editor-usage.md` の §3(Windows の配布物の作り方と使い方)と、§1 のアプリの tsconfig・ビルドの行。§2(CLI の使い方)は残した。
- bundle-editor の設計書のアプリだけのファイル: 要件 1(`s03-app.md`)、機能設計 17、詳細設計 19、図 5 組(`.drawio` と `.png`)、画面の見本(`ui/`)14。混ざったファイルからはアプリの節だけを抜いた。
- bundle-editor の試験の文書のアプリの分: 単体試験の部品 32(と、混ざった部品 10 からアプリのケース。合わせて 889 件)、機能試験の部品 13 と `cloud-list-volume.md`、総合試験の部品 10 と `overlay-match.md`・`topview-background.md`。結果の yml から同じ ID の行を消した。

**残した設計書の形**: 設計書は 2 つ。SiteVantage のアプリの設計書(`docs/features/site-vantage/`。アプリの要件・設計・試験の正)と、その下のライブラリの core・CLI の設計書(`docs/features/bundle-editor/`。アプリの部分を抜いたもの。`README.md` の頭に、アプリは手順 5 で消し、アプリの設計は SiteVantage の設計書にあると書いた)。残した試験は単体試験 377 件・機能試験 62 件・総合試験 55 件。アプリの名前のファイル(`08-app-edit.md`・`01-03-app.md`・`test-unit/app-*.yml` など)は、core・CLI の節やケースが混ざっていて、core の試験のコメントがファイル名を指すので、名前を変えずに残した(2026-12-05 に中身に合う名前へ替えた。§4.19)。消した節を指していた参照は、残した core・CLI の節か SiteVantage の節へ指し替え、指す先が無いものは節の番号を外して「bundle-editor のアプリ(手順 5 で消した)の … から移した」と書いた。消す前の文書とソースは git の `cba4f35f` で読める(SiteVantage の詳細設計 §1.1 の略の表に 1 度だけ書いた)。

**移した試験**: 階と地図の読み手の試験(アプリの `test/reader/site-model.test.ts`・`site-map.test.ts`・`map-assets.test.ts`、`test/shared/site-map.test.ts`)を `packages/core/test/` へ移した(UT-453・UT-454・UT-W121・UT-1300・UT-730〜UT-734・UT-W231・UT-W241・UT-455)。アプリの包み(`openViewer` の要約)を外し、core の関数(`parseSiteModelFloors`・`readSiteModel`・`readSiteMaps`・`mapEntries`・`parseMapYaml`・`parseQuadtree`・`matchInfoFloors`)を直接呼ぶ。core の決まりの断言は変えていない。見本を作る関数は `packages/core/test/synth/site.ts` に置いた。アプリの `SiteMapStore` の試験(UT-735・UT-736・UT-W230・UT-W242・UT-1326・UT-1327)はアプリと一緒に消した。

**決めたこと**:

- M2-1(UT-432 が `@bundle-editor/core/read` を見ていない)は、直さずに閉じた。UT-432 はアプリの依存の向きの試験で、アプリと一緒に消えた。SiteVantage は core を読む口を 3 つのファイル(`shared/be-core.ts`・`main/bundle/reader/be-read.ts`・`be-project.ts`)に限っている。
- M2-2(UT-2080 の場合が 1 通り)は済ませた。`packages/core/test/read.test.ts` に場合 2・3 を足した(建物が 2 つなら建物ごとの `buildingName` と同じ名前の `floor.building`、建物の無い木なら `buildingName` は null)。
- アプリのケースは「廃止」の印を付けずに消した(アプリのコードが無いため。git に残る)。

| タスク | 中身 | コミット |
|---|---|---|
| 1 | 階と地図の読み手の試験を core へ移し、UT-2080 に場合を足す | `f3db9843` |
| 2 | アプリと `tools/make_splash.py` を消し、直下の workspace・lock・`vitest.config.ts`・README・CLAUDE.md・`bundle-editor-usage.md`・UT-338 とコードのコメントの参照を直す | `b7178063`・`3d16f27f` |
| 3 | bundle-editor の要件・機能設計・詳細設計・図・画面からアプリの部分を抜く | `814bc837` |
| 4 | bundle-editor の試験の文書からアプリの部分を抜き、索引を作り直す。要件 REQ-10・REQ-13 に自由の向きと㊙のべた塗りを足す | `78290551`・`cc951f52` |
| 5 | SiteVantage の設計書の bundle-editor の消した節・ファイルへの参照を直し、索引を作り直す。この記録と計画の「設計との対応」 | この行を書いたコミット |

確かめたこと: 直下の型検査と単体試験(core・cli)は通る。`npm ci --dry-run` が通り、`npm ls --workspaces` は core・cli だけ。`packages/app` の型検査・単体試験(613 ファイル・9,322 件)・ビルドは通る(タスク 2 の木で)。参照の確かめ(使い捨てのスクリプトで、コミットしていない。core・CLI・`packages/app` のコメント、bundle-editor の単体試験の `design_ref`、SiteVantage の設計書が指す bundle-editor の節に、残った文書の見出しがあること。SiteVantage の設計書が指す bundle-editor のファイルが在ること)と、試験の文書の確かめ(これも使い捨てのスクリプトで、コミットしていない。部品・`spec_file`・結果の ID・要件の ID・節)は、どちらも外れ 0 件。E2E は流していない(SiteVantage の動きを変えていない)。

**残したこと**:

- 書き直した総合試験 ST-68・ST-77・ST-100・ST-104・ST-109・ST-111・ST-123(アプリの手順を CLI の手順に替えた)は流していない(結果は `untested`)。2026-12-05 に合成の見本で流した(§4.19)。
- bundle-editor の `diagrams/bundle-editor-components.png` は、コンテナに drawio が無いので、`.drawio` の直しに合わせて画素を手で直した。drawio のある所で `.drawio` から書き出し直す。
- 機能試験・総合試験の結果の yml の `last_run` と `common_causes` の文は、アプリのケースの名前を含んだまま(要約の数は直した)。2026-12-05 に、消したケースの項目へ印を付けた(§4.19)。
- アプリの名前のファイル(上の「残した設計書の形」)の名前は変えていない。2026-12-05 に替えた(§4.19)。
- このコンテナでは `packages/app/node_modules` のボリュームが空(root の持ち物)だったので、持ち主を直して `npm ci` を流し直した。devcontainer を作ったときに `post-create.sh` が流れなかった見込み。作り直すときに確かめる。
- 段 4d・4e の「bundle-editor のアプリと `.overlap.bin`・NVD・プロジェクトのファイルを実物で行き来すること」(§6)は、アプリが無くなったので確かめようがない(読む側は固定のバイト列の UT-9742・UT-9799 で見る)。
- `docs/integration-step*-plan.md`・`docs/integration-step*-design.md`・`docs/tasks/done/` の、消した bundle-editor のファイルへのリンクは、過去の手順の記録なので直していない。

### 4.17. 手順 6: IVION にしか無かった機能を bundle で使う(2026-12-05。ブランチ `integration-step6`)

設計 [integration-step6-design.md](integration-step6-design.md)(利用者が案 A を選んだ。2026-12-05)、計画 [integration-step6-plan.md](integration-step6-plan.md) の 6 つのタスクで進めた。利用者の指示(「可能な限り並列ですすめて」)で、土台(タスク 1)の後、機能ごとの確かめ(タスク 2〜5)を別々の作業ツリーで並べて進め、4・5・2・3 の順に取り込んだ。台帳とレビューは `.superpowers/sdd/integration-step6-plan/`(`progress.md`・`task-1-report.md`〜`task-5-report.md`・`task-1-review.md`〜`task-5-review.md`)。設計書は SiteVantage の詳細設計 §72.10(`detailed-design/bundle-source-2.md`)、要件 REQ-1248・AC-1885〜AC-1887、機能設計 §72.3。

**足したもの**:

- 土台(タスク 1): bundle を開くと、`Backend` が IVION のサイトと同じく置き場所の範囲(`#scope`。URL は通信しない `https://bundle.invalid/<記録の鍵>`、`bundleScopeUrl`)を置き、AI のラベル付け・メッシュ・タイル化メッシュ・BIM・プレートと 3D モデルの聞き手に知らせる(`source` は `BundleSession`、プレートの `instanceId` は記録の鍵)。`placementScope` は bundle でも範囲を返す。`BUNDLE_CAPABILITIES` の `aiLabel`・`mesh`・`bim`・`plate`・`model3d` を真にした。E2E の通信の見張り `watchTraffic`(`e2e/support/bundle.ts`)を足した。
- AI のラベル付けと BIM(タスク 2): 見本の bundle でラベルを作って保存し、起こし直しても残る(FT-5088)。パノラマの無い bundle は空の一覧(FT-5088 b。§4.18 で FT-5096 に改めた)。BIM の部屋を bundle に詰めて当てはめ・承認(FT-5089)。
- メッシュ化・タイル化メッシュ(タスク 3): 合成の部屋の bundle で最後まで流し、保存した結果が開き直しても残る(FT-5090)、2 × 2 のタイルが出来上がる(FT-5091)。
- プレート(タスク 4): 置き場所のパスが記録の鍵を受ける(`plate-paths.ts` の `isPlateInstanceId`)。読み取りの記録が起こし直しても残る(FT-5092)、パノラマの無い bundle は対象 0 件(FT-5093)。
- 3D モデル・ライブラリ・簡易物理(タスク 5): コードの直しは要らなかった(コメントだけ)。同じ serial の別のパスの写しから開いても置いたモデルが残る(FT-5094)、IVION のサイトには出ず、簡易物理で床に止まる(FT-5095)。
- 文書(タスク 6): 詳細設計 §72.10 を足し、§72.1.3・§72.1.4・§72.5.3・§72.6.4・§72.7.4・§72.7.6 を直した(bundle で使えないのは POI・地理座標・キャッシュだけ)。§74.4.4 に負けの点の決まりを足した。要件 REQ-1248・AC-1885〜AC-1887 と REQ-1215・REQ-1216・AC-1845・AC-1846 の直し、機能設計 §72.3・§72.7・§72.8、単体試験(`test-unit/bundle-source-2.yml` に 30 件、`bundle-source.yml` の 9 件の期待を直した)、機能試験(`test-functional/bundle-source.yml` の FT-5040 と FT-5088〜FT-5095)、INDEX.md を作り直した。

**確かめで見つけて直したもの**(設計 §5.2・§5.4):

- `BundleSession` が点群の `metadata.json`(`{ prefixPath: 'cloud/metadata.json' }`)を引けず `notFound` を返していたので、AI のラベル付けが「点群を読めません」で止まっていた(タスク 1 の偽の source では見えなかった)。要約の中身を返すように直した(UT-9874。タスク 2。`bundle-session.ts` はタスク 2 の範囲の外だが、作る人が受けた)。
- 重なりの整理が入のとき、AI のラベル付け・メッシュ化・タイル化メッシュ・BIM の全解像度の読みに負けの点が入っていた(表示が保持しているノードの写しも、読み直したノードも、`svOverlap` の印を見ていなかった)。AI・メッシュ・タイル化メッシュ・BIM・プレートの点から負けの点を除く。除くのは共通の helper `withoutOverlapLosers`(`packages/app/src/renderer/volume/overlap-drop.ts`)で、点の元の番号は保つ。`app.config.ts` が各工場に判定を渡す(タスク 2・3。UT-9870〜UT-9873・UT-9880〜UT-9883)。タスク 2 と 3 で同じ除き方を 2 か所に書いたので、fix round 1 で 1 つにまとめ、プレートの位置の推定も同じく負けの点を除くようにした(UT-9863・UT-9864)。重なりの整理を入にすると、プレートの 3D の位置は切のときと違うことがある。

**最後のレビューで直したもの**(`.superpowers/sdd/integration-step6-plan/final-review.md`):

- I1: 文書がプレートを負けの点の除きの外としていた(fix round 1 の前のまま)。詳細設計 §72.10.1・§72.10.5・§72.10.6・§72.10.7、§74.4.4、機能設計 §72.3、設計 §9、この節を直し、`test-unit/bundle-source-2.yml` に UT-9863・UT-9864 を足した。
- M1: 古いコメントと文(「bundle の POI・3D モデル」「bundle はスペースクリア」「簡易物理は bundle で null」「`IVION_CAPABILITIES` は `mask` のほか全部真」)を直した。
- M2: コードと試験のコメントが `統合の手順 6 の設計 §5.x` を指していたのを、詳細設計 §72.10.2・§72.10.5 に替えた。
- M3: AiRun・BimRun の `sink` が負けの点を除くことを見る単体試験 UT-9875〜UT-9878 を足した。
- M4: `#openBundle` は `listDatasets` を読んでからサービスへ知らせる(IVION と同じ順)。

**試験**(作る人の報告のまま。ブランチ全体を通した確かめは下):

- タスク 1: 型検査は通る。単体試験の全体 9,334 件のうち落ちは 4 件(UT-9280・UT-9395 は作業ツリーの `node_modules` が `/workspace` への symlink のため、UT-2394・UT-2784 は `inference/tests/out/*.ifc` が作業ツリーに無いため。どれも環境による)。E2E `bundle-open.spec.ts` の FT-5035〜FT-5043 の 9 件が通る(FT-5040 は書き直した)。
- タスク 2: 型検査は通る。単体試験(`test/main/bim`・`test/renderer`・`test/main/bundle`)4,914 件が通る(落ちは環境による UT-9395 だけ)。E2E `bundle-ai-bim.spec.ts` の 3 件が通る。
- タスク 3: 型検査は通る。単体試験の全体 351 ファイル・4,717 件が通る。E2E FT-5090・FT-5091 が通る。
- タスク 4: 型検査は通る。単体試験(`test/main/plates`・`test/renderer`)340 ファイル・4,572 件が通る。E2E `bundle-plate.spec.ts` の 2 件が通る。
- タスク 5: 型検査は通る。単体試験(`test/main/model3d`・`test/renderer`)343 ファイル・4,628 件が通る。E2E `bundle-model3d.spec.ts` の 2 件が通る。
- タスク 6 は文書だけで、試験は流していない。

**ブランチ全体を通した確かめ**(2026-12-05、最後の直しの後):

- 型検査は通る。単体試験の全体 9,358 件のうち落ちは 4 件で、どれも作業ツリーの環境による(UT-9280・UT-9395・UT-2394・UT-2784。上のタスク 1 と同じ理由)。
- E2E(bundle、`620e3e89`): `bundle-open`・`bundle-ai-bim`・`bundle-mesh`・`bundle-plate`・`bundle-model3d`・`overlap`・`nvd`・`mask` の 42 件が全部通る。
- E2E(IVION の退行、`9908882f`。最後の直しは bundle の道とコメントだけ): `mesh`・`ft-mesh`・`mesh-tiled`・`ft-mesh-tiled`・`plate`・`pano-map`・`ai-label`・`bim`・`ft-bim`・`model3d`・`model-physics` の 50 件のうち 47 件が通る。落ちた 3 件のうち、`model-physics.spec.ts:57`(FT-4700〜FT-4705)と `:307`(FT-4706〜FT-4709)は既知の一覧([e2e-known-failures.md](e2e-known-failures.md))にある。FT-1201(`ft-bim.spec.ts:110`。画面の写しの大きさが合わない)は、bundle の E2E と同時に流していたときに落ち、最新のビルドで単独に流すと通った。

**決めたこと**(`progress.md` の Ruling):

- タスク 2〜5 は、タスク 1 の後の別々の作業ツリーで並べて進め、4・5・2・3 の順に取り込む(共有の描画側のファイルの衝突は取り込むときに解く)。
- bundle を開いている間も、手元の推論の部品(127.0.0.1 の推論のポート)への通信は許す(推論の部品はアプリの一部)。違っていれば、要件にもっと厳しいオフラインの形が要る。FT-5043(開くだけ)は 0 件のまま。
- タスク 1 のレビューで見つけた描画側の古いコメント(`bundle-entry.ts` の `physicsSite`・`viewport.ts` の `canPlace`)と、点群の版が null のときの簡易物理の索引は、3D モデルを受け持つタスク 5 へ回した。
- bundle では簡易物理の索引をディスクに残さない(`datasetVersionOf` が null なので、開くたびにメモリで作り直す)。制約として詳細設計 §72.10.5 に書いた。
- タスク 3 の `app.config.ts` の配線(範囲の外)と、タスク 2 の `bundle-session.ts` の直し(範囲の外)は受けた(どちらも要る最小の直し)。

**気づいたこと**:

- 同じ serial の bundle を別のパスから開くと、入口の一覧には別の行が足される(行はパスごと)が、記録の鍵は同じなので結果は共有する(FT-5094)。
- `/workspace` の `packages/app/inference/.venv` の editable の `.pth` が、無いパス `/workspace/site-vantage/inference/src` を指している(手順 2 のフォルダの組み替えの前の置き場)。この形では推論の部品が「meshing 非対応」になり、IVION の FT-1200(BIM)も落ちる。タスク 2・3 は自分の作業ツリーに `.venv` を作り直して通した(`/workspace` は触っていない)。

### 4.18. 手順 6 の残りの直し(2026-12-05。ブランチ `step6-fix`)

利用者の指示(「判断なしで進められる直しを進めて」)で、§6 の「手順 6 から残したもの」のうち判断の要らないものを直した。設計は [integration-step6-followup-design.md](integration-step6-followup-design.md)、計画は [integration-step6-followup-plan.md](integration-step6-followup-plan.md)。タスク 1〜3 は別々の作業ツリーで並べて進め、タスク 4 はまとめた後に進めた。

- **bundle の点群の版(タスク 1)**: `Backend.#openBundle` が開いたファイルの `stat`(大きさ・更新の時刻)と serial から種を作り、`BundleSession.datasetVersionOf` がデータセットごとの版を返す。点群のファイルの `probe`・`fetchTo` は `etag` に `"bv-<版>"` を返す。簡易物理の索引がディスクに残り、点群の版の覚え(§15.8.3)も効く(詳細設計 §72.5.3・§72.10.5。UT-9910〜UT-9915)。設計は NVD をフォルダとしていたが、NVD も 1 つのファイルなので bundle と同じく版を持たせた。
- **簡易物理の索引と重なりの整理(タスク 2)**: 索引を作る読みから負けの点を除き、鍵に `overlap`(判定の表と格子の中身の SHA-256)を足して `PHYSICS_INDEX_FORMAT` を 4 にした(IVION の索引も一度だけ作り直しになる)。重なりの整理が入で表ができ上がっていない間は、鍵を作らず待つ(タスクのレビューで、開き直したときに表の届く前の索引が置き場を上書きする穴を見つけて直した。詳細設計 §65.5.1・§72.10.5・§74.4.4。UT-9920〜UT-9929)。
- **M5・M6(タスク 3)**: AI・BIM・メッシュ・タイル化メッシュ・プレートの実行は判定を初めに 1 回だけ取る(タイル化メッシュは各タイルへ同じ判定を渡す)。メッシュ化の読みの進みは読んだノードの点を数える(UT-9930〜UT-9935)。
- **試験(タスク 4)**: M7〜M11 と UT-9856・UT-9858。`FT-5088 b` を FT-5096 に改めた。FT-5097(bundle で索引を作り、起こし直して同じ bundle を開くと、作り直さずにディスクから読む)を足した。IVION の FT-4701 が「構築中」の文で作り直しを見ていて、ディスクから読む間(同じ文を出す)に揺らいでいたので、状態行の `data-state` で見るように直した。

**確かめ**:

- 型検査は通る。単体試験の全体 9,409 件のうち落ちは 4 件で、どれも作業ツリーの環境による(UT-9280・UT-9395・UT-2394・UT-2784)。1 回目の通しで落ちた UT-2477 d(タイル化メッシュ)は流し直しで通った。
- E2E(bundle): `bundle-open` 9 件・`bundle-plate` 2 件・`bundle-model3d` 3 件(FT-5097 を含む)・`bundle-ai-bim` 3 件・`bundle-mesh` 2 件が全部通る。FT-5097 は置き場を消して起こし直すと落ちることも見た。
- E2E(IVION): `model-physics.spec.ts` の FT-4701 の段は 3 回とも通る(その後の FT-4703 以降の既知の落ちは変わらない)。

**決めたこと**:

- NVD にも版を持たせた(設計の誤りの直し)。
- 重なりの整理が入のときは、表ができ上がる(`done`・`stopped`・`tooMany`、または始めの失敗)まで索引の鍵を作らない。切・IVION(旗が偽)では待たない。
- 後に回した小さな指摘は §6 の「手順 6 の残りの直しから残したもの」。

### 4.19. 判断の要らない残りの直し(2026-12-05。ブランチ `leftovers`)

利用者の指示(「判断なしで進められるものを進めて」)で、§6 の「手順 4 の段 4b〜4f から残したもの」「手順 5 から残したもの」「手順 6 の残りの直しから残したもの」のうち、利用者の判断・実物・Windows・GPU の要らないものを直した。計画は [integration-leftovers-plan.md](integration-leftovers-plan.md)。6 つのタスクを別々の作業ツリーで並べて進め、タスクごとに新しいレビュワーのレビューを受けて直してから `leftovers` へ取り込み、最後に INDEX.md を作り直した。直さなかったもの(判断・新しい見本・新しい IPC が要るもの、決めた違いとして残したもの)は、§6 の各段の項目に理由と一緒に残した。

**したこと**:

- **手順 5 の文書(タスク 1)**: アプリの名前のまま残したファイルを中身に合う名前へ替えた(bundle-editor の詳細設計 `01-03-app.md` → `02-03-core-data-api.md`・`08-app-edit.md` → `08-core-edit-entry.md`、機能設計 `06-app-edit-flow.md` → `06-core-edit-entry.md`、単体試験の `test-unit/app-*.yml` 9 つ → `core-*.yml`・`cloud-process-preview.yml`)。目次・`test-unit.yml` の parts・`design_ref`・core と CLI の試験のコメントの参照も直した。機能試験・総合試験の結果の yml の `last_run`・`common_causes` の、消したアプリのケースの項目に「(手順 5 で消したケースの記録。履歴として残す)」の印を付けた。最終のレビューの小さな指摘 4 件(機能設計の対応表の要件 §6.1 と詳細設計 §3.8 の行、詳細設計 §5.7 の site の合成データの行、消した節の番号を持つ参照 3 か所、`bundle-tools.test.ts` の古い `workspaces`)を直した。
- **手順 5 の総合試験(タスク 2)**: ST-68・ST-77・ST-100・ST-104・ST-109・ST-111・ST-123 を流した。コンテナに実物の見本(M6・VLX・NVD)が無いので、core の合成の bundle と CLI で流した(足場と出力は bundle-editor の `test-system-evidence/st-cli-synthetic-run.ts`・`.out.txt`)。6 件が pass、ST-100 は blocked(mosaic のマスごとの標準偏差 4 以下が 99 % 以上という判定が 43/44 = 97.7 %。合成の最上段が小さく 44 マスでは判定できない。外れた 1 マスの原因は確かめていない)。bundle-editor の総合試験の結果は pass 48・blocked 7・untested 0 になった。ST-100 の手順の書き方を実際の出力(読み替えの警告は標準エラー出力のコード `PROJECT_LEGACY_MIGRATED`)に合わせた。
- **段 4e・4f と手順 6 の残り(タスク 3)**: `BundleSession` は失敗した上面図の頼みの控えを捨て、次の読みで頼み直す(null の答えは控えたまま)。上面図の `fetchTo` はパスと範囲を確かめてから `sink` を空ける。`TopViewQueue` は `failed` の知らせが投げても列を止めない。書き出しの `running` の状態に入力の種類 `format` を持たせ、届かない `?? 'bundle'` の枝を除いた。E2E の起こし方は `nvd` と `panoLevels` を一緒に渡すと投げる。簡易物理の判定の要約の求め直しの待ち(`setTimeout`)と求めている途中の印を、切・サイトの替わりで消す。試験: 白黒の PNG のバイト列を固定の値で留める、UT-9848 の待ちの確かめを強める、UT-9807 に bundle → NVD の向き、上面図・NVD の E2E の補助(`mapProbe`・`mapColorAt`・`removeBundle`)を `e2e/support/` へ寄せる、起こす途中のコンソールの誤りも見る(`AppHandle.consoleErrors`)、FT-5079 で階の選びの文「階がありません」を見る(文書の「階なし」も直した)、FT-4701 で索引のファイルが書き直されないことを見る(FT-5097 と同じ `physicsIndexFiles`)、`watchTraffic` の `stop()` でソケットの聞き手を外す。UT-9970〜UT-9975。
- **段 4d(タスク 4)**: `test-unit/right-toolbar.yml` の UT-3020 の行を YAML として読めるようにした。`overlapStart`・`overlapHidden` が失敗したら次の `sync()` で頼み直す。進み具合の文をチェックの `<label>` の外へ出した。英語の「Counting {percent}%」の % の前の空白を除いた。`parseOverlapTableView` は格子の階の数が `dims[2]` と違えば断る。閉じるときに打ち切った後、止めた worker へ `stop` を送らない。一時ファイルの名前を `overlapTempPath` の 1 か所で作る。worker へ渡す置き方は core の行優先の列をそのまま使う。置き場の型を 1 つにし、ノードの列と置き場を要るときだけ求める。試験の穴(UT-9741 の 0 でない升の高さ、`#pull` の拒まれた枝 UT-9986、UT-9757 の原文の正規表現の代わりのビルドの試験 UT-9987、UT-9706・UT-9729 の元の番号の書き方とヘッダ)。UT-9980〜UT-9988。
- **段 4c(タスク 5)**: 経度の差がちょうど ±180° のときは core の `wrapDelta` と同じく東に取り、継ぎ目をまたぐ形の中心も合わせた。`removeVertex` は範囲の外の番号で形を変えない。`latLonToScreen` は平行投影とカメラの面に近い向きを null にする。まとめての削除も `savePano` を通り、列は書き始めるときの値から作る(削除の途中の[保存]で消したマスクが戻らない。最終レビューの N1)。名前の欄は前後の空白を除いて比べる。「パノラマを移った」の知らせが同じクリックの内に消えない。`canEdit` が替わると「追加 ▾」のメニューを閉じる。マスクの輪郭の色を 1 つの定数 `MASK_OUTLINE_COLOR` にした。パノラマの処理の欄の文字を 13 px から 12 px にした。モードの欄の糊を共有の部品 `sv-mode-shortcuts`(`src/renderer/app/mode-shortcuts.ts`)に切り出し、3D モデル・スペースクリア・パノラマのマスクの操作パネルが使う(見た目・testid・押せる条件は変えていない。欄が作り直されても、すべて表示・送った行は残る)。プレビューの確かめ(最終レビューの N2): 下の「決めたこと」。試験の穴(UT-9999、UT-9431 の下書きの無いとき、E2E FT-5150: 隅のドラッグ・away と戻る・計測の欄を開いてもセッションが続く・点の計測で保存せずに閉じる)。UT-9990〜UT-9999・FT-5150。
- **段 4b(タスク 6)**: 「もう一度試す」が `unavailable` からも戻す(道具の確かめの IPC の失敗も `unavailable` にし、押すと確かめ直す)。「数え中…」は数えを待っているときだけ出し、それ以外は「—」(ツールチップ無し)。`ok` が真偽でない `res` は、その頼みを `INTERNAL` で断る。数え上げは同じ id の区画を最初の 1 つにまとめる。パノラマの worker は形の崩れた `viewPano` に失敗を返す。2 のべきと base64 の長さの守り。送る前の確かめで断ったプレビューも、その地点の覚え(タイル)を捨て、同じ地点の待っている頼みを取り消す。詳細設計 §73.17.1 の動く間(編集のセッションの間も動く)を直した。E2E の子プロセスの探し方を `e2e/support/processes.ts` の `processesMatching` にまとめ(書き出しの子とヘルパーの子で共有)、Windows では PowerShell の `Get-CimInstance Win32_Process` のコマンドラインで探す(UTF-8 の出力、大文字と小文字を区別しない、問い合わせの失敗と 0 件は投げる)。UT-10000・UT-10002〜UT-10009(UT-10001 は欠番)。

**途中で見つけて直した不具合**(タスク 4): 階の無い bundle(サイトのモデルが無い・階が無い)では、重なりの整理の格子が −∞〜+∞ の 1 段になる。main の表の確かめが有限でない高さを断っていたので、重なりの表を全部捨て、重なりの整理が一度も当たっていなかった。高さは NaN でなければ受けるようにした(UT-9983。詳細設計 §74.3.2)。E2E の見本に、データセット 2 つで階の無い bundle が無いので、単体試験だけで見ている(§6)。

**決めたこと**(作る人の判断。利用者が違うと言えば戻すのは小さい):

- **ヘルパーの時間切れは置かない**: タスク 6 の初めの形は、ヘルパーの `ready` と急ぐ頼みに 60 秒の時間切れを置き、過ぎたら SIGKILL して落ちたと数えた。外した。`ready` は bundle を開き終えてから来て、点群のプレビューは全部の点を集めるので、どちらも bundle の大きさで延び、GB 級の bundle では 60 秒を越えうる(越えると落ちたと数えて `stopped` になる)。測った値が要るので §6 に残した。
- **重なりの整理の始めが失敗したときの「止まった」**: `overlapStart` が失敗すると、行に「止まった」を次の `sync()` まで出す(前は何も出なかった)。今の handle の知らせが来れば消す(UT-9988)。試験の口の `state` はそのとき `off` のまま(詳細設計 §74.5.2)。
- **パノラマのマスクのプレビューの確かめを書き出しに合わせた**(最終レビューの N2): `maskPanoReadable`(`src/shared/mask-pano.ts`)を、main の `checkedPanoMasks` とレンダラのプレビューの選びにだけ使う。`mask.json` の読み書きには使わず、メモリからもファイルからも何も落とさない。core の形の決まりに合わせたので前のプレビューの確かめより緩く、0.2° より細い・64 点を越える・360° の矩形のマスクもプレビューに出る(書き出しはもともと当てていた)。
- 床の高さを解凍を待つ前に求める件(段 4f)は、詳細設計 §76.2.1 がもともとそう書いていたので、穴でないとした。

**利用者に見える変化**:

- 階の無い bundle で、重なりの整理が点を隠すようになった(前は何も起きなかった)。
- 重なりの整理の始めが失敗すると、行に「止まった」が次の入切・隠し方の替わりまで出る。進み具合の文を押しても入切が替わらない。英語の文は「Counting 40%」(空白なし)。
- パノラマのマスクのプレビューに、0.2° より細い・64 点を越える・360° の矩形の古いマスクも出る(書き出しと同じ)。
- マスクの区画で、ヘルパーが `unavailable` のときと道具の確かめが失敗したときにも「もう一度試す」が出て戻せる。数えていない間は「数え中…」でなく「—」。
- パノラマのマスク: 経度の差がちょうど 180° の形の向きと中心が書き出しと同じになる。名前の後ろへ空白だけを足しても名前を書かない。まとめての削除の途中に[保存]を押しても消したマスクが戻らない。「パノラマを移った」の知らせがすぐ消えない。編集を押せなくなると「追加 ▾」のメニューが閉じる。パノラマの処理の欄の文字が 12 px。
- 上面図を作れなかったデータセットは、次の読みで頼み直す(読み取りプロセスが生きていれば地図が出る)。

**試験**:

- 単体試験: まとめのブランチ(`c073f213`)で全部を流した。直下(core・cli)は 63 ファイル・1,051 件がすべて通る。`packages/app` は 618 ファイル・9,483 件のうち 9,478 件が通り、5 件が落ちた。落ちた 5 件はどれも作業用のフォルダ(`/home/dev/wt/leftovers`)の環境のせいで、`/workspace` で同じ 4 つのファイルを流し直すとすべて通る: UT-9280・UT-9395(`node_modules` がリンクなので、束ねた入力のパスが直下の `node_modules` で始まらない)、UT-2394・UT-2784(Python の試験が作る見本の IFC が、そのフォルダに無い)、UT-41(一時フォルダの片付けが、重い実行の最中に `ENOTEMPTY` で失敗した)。型の検査は直下・`packages/app` とも通る。
- E2E: 試験の口を入れて作り直した後、触った所の 16 本(`mask`・`mask-preview`・`mask-pano`・`overlap`・`top-view`・`nvd`・`bundle-open`・`bundle-model3d`・`model-physics`・`hide-volume`・`hide-volume-2`〜`4`・`model3d`・`model3d-floating`・`map-gizmo`)を 1 本ずつ流した。120 件のうち 109 件が通り、11 件が落ちた(47.7 分)。落ちた 11 件はどれも基準([e2e-known-failures.md](e2e-known-failures.md))にある: FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423(落ちた行と受け取った値が §4.12 の表と同じ)、`hide-volume-3` の参考(520 行)、FT-4447(451 行の `aria-disabled`。§4.10 の揺らぎ)、FT-4705(286 行。赤の割合 0.452)、FT-4706〜FT-4709(374 行。赤の割合 0.169)。新しく足した FT-5150 と、直した FT-5079・FT-5097 は通る。直した FT-4701 は FT-4700〜FT-4705 の 1 本の中の段で、その段は通り過ぎている(落ちたのは後ろの FT-4705 の段)。
- タスクごとに、触った spec とその機能の spec を流した(ほかのタスクと重ならないよう 1 つずつ)。

**確かめていないこと**:

- E2E の子プロセスの探し方の Windows の枝は、実機で流していない(Windows のセッションに FT-5054・FT-5062 で試してもらうよう渡した)。
- 総合試験 7 件は合成の見本だけで、実物の見本(M6・VLX・NVD)では流していない(§6)。
- 階の無い bundle の直しは単体試験だけ(データセット 2 つで階の無い見本が無い。§6)。

**前からの落ち**(このブランチのせいでない):

- FT-4705(`model-physics.spec.ts`。赤の画素の割合 0.452、期待 0.5): `test-functional-results.yml` に 2026-11-08・2026-11-22 の落ちとして記録があり、既知の一覧([e2e-known-failures.md](e2e-known-failures.md))にもある。
- 既知の一覧の 8 件(FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423、`hide-volume-3.spec.ts:511` の参考)。
- UT-9395(`project-ops.test.ts`)は、`node_modules` が symlink の作業ツリーでだけ落ちる(`/workspace` では通る。§4.17 と同じ)。

## 5. 切り出したもの

rvc の `site-vantage` ブランチ(コミット `59b1ebf8d`)から、次のパスに触れた 1,122 コミットを、パスを変えずに取り出した。取り出した 3,108 ファイルが元と同じ中身であることを確かめてある。

- `site-vantage/`、`bundle-editor/`
- `docs/features/site-vantage/`、`docs/features/bundle-editor/`
- `docs/idea-navvis-bundle-editor.md`、`docs/diagrams/idea-navvis-bundle-editor/`
- `docs/tasks/` のうち、名前に `site-vantage` か `bundle-editor` を含むもの(197 件)と、設計書から参照されている `20261115-occt-import-js-4gb3-merge.md`
- `ng-apps/occt-import-js-0.0.23-4gb.3.tgz`、`ng-apps/projects/lib/styles/`(SiteVantage が相対パスで参照している)

rvc の `main` にだけあるコミット(201 件)は、上のパスに触れていない。`origin/site-vantage-*` のブランチはすべて `site-vantage` に取り込み済みだった。

## 6. まだ決めていないこと

- **rvc の開発の仕組み**: 設計書の検査のスクリプト(rvc の `tests/check_*.py`)、rvc の `CLAUDE.md` の規則、開発フローのプラグイン(rvc-dev-model)は持ってきていない。統合の手順 5 まではプラグインの流れを通さずに進め、一区切りついてから流れに乗せる(2026-11-29 に決めた)。手順 5 が済んで一区切りついたので、乗せる時期を決める(「次」)。検査のスクリプトと規則をどこまで持ってくるかは、そのときに決める。設計書には rvc のほかの文書(`docs/testing/README.md` など)へのリンクが少し残っている。
- **`ng-apps/` の置き場**: `occt-import-js` の tgz と共有のスタイル(ビルドに要る)、mmview2 の辞書とソースの写し(試験の期待値)は、rvc と同じパスに置いてある。手順 2 の組み替えでは動かさなかった。このリポジトリの中の置き場(例: `vendor/`)へ移すかを決める。移すなら、参照している `package.json`・`styles.scss`・試験のパスを一緒に直す。
- **プロセスの構成**: 手順 3 の設計(§5.3)と計画で決め、実装した(§4.8・§4.9)。bundle の読み込みは main から起こす読み取りプロセス(`utilityProcess`)で動かす。Linux の展開済みの配布物と AppImage に `bundle-reader.mjs` が入り、配布物で見本の bundle が開くことは確かめた(§4.9)。.deb(イメージに binutils が無く組み立てられない)と Windows の配布物(`package:win`)では確かめていない。
- **次**: 手順 6 は済んだ(§4.17)。前の「次」の (2)(bundle では押せなくした IVION にしか無い機能を bundle で使えるようにするか)は、手順 6 で AI のラベル付け・メッシュ・BIM・プレート・3D モデルを使えるようにした。次に決めること: (1) rvc の開発の仕組み(この節の最初の項目)の流れに乗せる時期と、検査のスクリプトと規則をどこまで持ってくるか。(2) 手順 6 から残したもの(下の「手順 6 から残したもの」): POI と地理座標を bundle で使うか。判断の要らない残り(簡易物理の索引と点群の版の覚え・索引と重なりの整理・M5〜M11)は §4.18 で直した。手順 4〜6 の残りのうち判断の要らないものは §4.19 で直した。手順 5 から残したもの(総合試験 7 件を実物の見本で流し直す、図の書き出し直しほか)は下の「手順 5 から残したもの」。
- **手順 6 から残したもの**(§4.17):
  - **POI を bundle で使うか**: POI は IVION のサーバへ書き込む機能。bundle で使うには POI を手元に置く仕組みを新しく作ることになる。要ると分かってから決める(今は押せない)。
  - **地理座標を bundle で使うか**: bundle に座標系の情報が入っているかを、実物の bundle で確かめていない(手元に無い。利用者に頼む)。確かめてから決める(今は押せない)。
  - **bundle での簡易物理の索引と点群の版の覚え**: §4.18 で直した(bundle・NVD のファイルの `stat` と serial から版を作る。`stat` に失敗したときだけ前の形(開くたびに作り直す)に戻る)。
  - **環境**: `/workspace` の `packages/app/inference/.venv` の `.pth`・起動スクリプトが無いパスを指していた件は、2026-12-05 に `/workspace/packages/app/inference` へ書き換えて直した(作り直してはいない)。
  - 実物の bundle(GB 級)で 6 つの機能を流していない(見本の bundle は小さい。データセットが 1 つなので、重なりの整理の負けの点の除きも E2E では起きない)。
  - 最後のレビューで後に回した指摘 M5〜M11 と UT-9856・UT-9858 の期待は §4.18 で直した。
- **手順 6 の残りの直しから残したもの**(§4.18。判断の要らないものは §4.19 で直した。ここに残したのは §4.19 で直さなかったもの):
  - 重なりの整理を数えている途中に読み取りプロセスが落ちると、簡易物理の索引はサイトを閉じるまで待ったままになる(読みもできない状態なので実害は無い)。
  - 重なりの表の取り込みが `done` の後に失敗すると、前の判定(か null)で索引の鍵を作り、取り直さない(閉じるときの競りでだけ起きる)。
  - 重なりの表を待っている間、簡易物理の欄は待ちを出さない(`off` か前の `ready` のまま)。待ちを出すと、model-physics の E2E が見本を取る状態の移りが変わるので、直さなかった。SHA-256 の失敗の取り直し(1 秒ごと)は、入のままなら止めない(切・サイトの替わりで消すのは §4.19 で直した)。
  - 重なりの整理を切→入→切にすると、置き場がサイトごとに最後の索引だけを持つので、切に戻すと作り直す(隠す立体を変えたときと同じ)。
  - FT-5097 は見本の 1 つのデータセットの bundle で流すので、重なりの判定は null で、判定の要約が開き直しても同じになることは単体試験(UT-9922・UT-9923)だけで見ている。重なる見本(`overlap: true`)での FT-5097 は無い(新しい見本が要る)。
- **手順 5 から残したもの**(§4.16。各タスクと全体のレビューで後に回した小さな指摘を含む):
  - 書き直した総合試験 ST-68・ST-77・ST-100・ST-104・ST-109・ST-111・ST-123 は、合成の見本で流しただけ(§4.19。6 件が pass、ST-100 は blocked)。実物の見本(M6・VLX・NVD)で 7 件とも流し直す。ST-100 は VLX の実物(`temp/level-scan_2026-10-29.bundle`)で手順 1〜2 を流し直す(合成の 44 マスでは 99 % の判定ができない)。手元(コンテナ)に実物が無い。
  - ST-111 の「VLX の 6 面」は、合成の見本で VA・M1 が写る面だけで判定した(全 6 面に当たる見本でない)。実物で流し直すときに見る。
  - `secret` の塗りのマスに、設計に書いていない最小の大きさ 12 px がある(`SECRET_CELL_MIN_PX`。`packages/core/src/mask/secret-pattern.ts`)。機能設計 §3.12 は 5° としか書いていない。設計に書くかを決める(総合試験 7 件を流して見つけた)。
  - mosaic のマスの大きさは整数の画素に丸めるが、設計は丸め方を書いていない(同じく)。
  - bundle-editor の `diagrams/bundle-editor-components.png` は画素を手で直した。drawio のある所で `.drawio` から書き出し直す。
  - `packages/app/node_modules` のボリュームが空だった(このコンテナで `post-create.sh` が流れなかった見込み)。devcontainer を作り直すときに、直下と `packages/app` の `npm ci` が流れることを確かめる。
- **手順 4 の段 4f から残したもの**(§4.15。各タスクのレビューで後に回した小さな指摘と、確かめていないこと。台帳とレビューは `.superpowers/sdd/integration-step4f-plan/`(`progress.md`・`preflight.md`・`task-1-review.md`〜`task-3-review.md`・`task-4-report.md`)):
  - 実物で確かめていないもの(見本はデータセット 1 つ・段 1 つの小さな点群。手元に実物が無い。利用者に頼む):
    - GB 級の点群・地図の無いデータセットが多い bundle での、作る時間・worker のメモリと、地図が出るまでの待ち(地図は全部の上面図ができてから出る)。
    - GPU のある画面での見た目(SiteVantage の墨の濃さで、bundle-editor の上面図より濃くなる)。
    - Windows と配布物(`top-view-worker.mjs` を束の隣から起こすこと)。
  - 動きの小さな穴と試験の穴のうち判断の要らないもの(失敗した頼みの頼み直し・`fetchTo` の順・`failed` の投げ・固定の PNG・UT-9848・E2E の補助の写し)は §4.19 で直した。床の高さを解凍を待つ前に求める件は、詳細設計 §76.2.1 のとおりで穴でないとした。
  - 試験の穴: UT-9845 の 3 秒の内の断言は 1 秒ほどの余裕で、負荷の高い機械で揺らぎうる(余裕は今のまま残した)。FT-5087 は閉じたときに作っている途中だったかを断言しない(地図は `idle` を記録に出すだけ。途中で閉じることは UT-9838・UT-9842・UT-9845)。FT-5085・FT-5086 の「上面図が出ない」は 3 秒・8 秒の固定の待ちに頼る(上面図ができたことを見る口が無い。口を足さないと直せない)。
  - 単体試験の揺らぎ(既知の一覧の外): `plate-store.test.ts:91`(UT-1906)が全体の実行で 1 回(流し直しで通る。既知の一覧に足した)。タスク 1 の最初の通しのもう 1 件は名前が読めなかった(流し直しで全部通った)。
- **手順 4 の段 4e から残したもの**(§4.14。各タスクのレビューで後に回した小さな指摘と、確かめていないこと。台帳とレビューは `.superpowers/sdd/integration-step4e-plan/`(`progress.md`・`task-1-review.md`〜`task-3-review.md`・`task-4-report.md`)):
  - 実物で確かめていないもの(見本は見本の bundle の 1 つ目のデータセットを詰めた小さな NVD。手元に実物が無い。利用者に頼む):
    - 実物の NVD(GB 級)を開く・解凍する・書き出す時間と、空きの確かめが実物の大きさで働くこと。
    - bundle-editor のアプリと、実物の NVD・プロジェクトのファイル(`<名前>.mask.json`)・書き出した NVD を行き来すること(bundle-editor の形のプロジェクトのファイルを読むのは単体試験 UT-9799 だけ)。
    - Windows と配布物で NVD を開く・書き出すこと(保存のダイアログの `.nvd` の絞り込みと上書きの確かめを含む)。
  - 動きの小さな穴:
    - 空白だけの `dataset_uuid` の NVD は、bundle-editor は開けるが SiteVantage は「bundle として読めません」で断る(core は空の文字のときだけフォルダ名にする。詳細設計 §75.1.1。実物では起きにくいので違いのまま残す。タスク 1)。
    - 書き出しの `?? 'bundle'` の届かない枝と、E2E の起こし方の `nvd` と `panoLevels` は §4.19 で直した。
  - 試験の穴: UT-9801 は UT-9286 と一部重なる(重なりのまま残した)。UT-9802 は辞書を `process.cwd()` から読む(`packages/app` から流すときだけ通る。試験の組の決まりで、UT-9335 と同じ作り)。UT-9806 だけ時間の上限を自分で持つ(タスク 1・2)。タスク 2 は本体を試験より先に書いた(RED は本体を戻して見せた)。UT-9807 の向き、FT-5079 の起こす途中の誤りと階の選びの文は §4.19 で直した。
  - E2E の揺らぎ(既知の一覧の外): FT-4845(`hide-volume-grips.spec.ts:116`)がブランチの 57 件の通しで 1 回落ちた(単独では main・ブランチとも 2 回ずつ通る。重い通しの中でだけ落ちる揺らぎとして既知の一覧に足した)。FT-4445 と単体試験の UT-2046 b(`mesh-pano`)は揺らぎとして既知の一覧に足した(§4.14)。
- **手順 4 の段 4d から残したもの**(§4.13。各タスクのレビューで後に回した小さな指摘と、確かめていないこと。台帳とレビューは `.superpowers/sdd/integration-step4d-plan/`(`progress.md`・`task-1-review.md`〜`task-5-review.md`・`task-6-report.md`)):
  - 実物で確かめていないもの(見本は同じ部屋の 2 つのデータセット、段は 1 つ。手元に実物が無い。利用者に頼む):
    - GB 級・多数のデータセットの bundle での数える時間・worker のメモリ・表の大きさ(IPC の写し)と、描き分けの見た目。
    - GPU のある画面での見た目(E2E は SwiftShader)。勝ちの点の 1.5 倍の大きさが実物で目障りでないか。
    - bundle-editor と `.overlap.bin` を実物で行き来すること(固定のバイト列の試験 UT-9742 だけ)。
    - 数えている途中に閉じる・切り替える・アプリを終えること(見本は 1 秒ほどで数え終える。単体試験 UT-9749・UT-9750・UT-9755 だけ)。「数え中 N %」・254 を超えるとき・止まったときの表示(単体試験だけ)。
    - Windows と配布物(`overlap-worker.mjs` を束の隣から起こすこと)。
  - 見本の無いもの: 階の無い bundle で重なりの整理が当たるようにした直し(§4.19)は単体試験(UT-9983)だけで見ている。データセット 2 つでサイトのモデルの無い E2E の見本が無い(新しい見本が要る)。
  - 動きの小さな穴(ほかは §4.19 で直した): 閉じるときに worker を止めるのと書き込みが競ると、消した後に `.tmp` が残りうる(害は無い。詳細設計 §74.2.5 に書いた)。
  - 書き方: 共有のモジュールの小さな助けの関数(`isRecord`・有限の確かめなど)の写しは、コードベース全体の作りなので今のまま残した。
  - 試験の穴: タスク 4・5 は本体を試験より先に書いた(RED は「読めない」だけで、振る舞いは変異で確かめた)。E2E は読み取りプロセスが閉じた後に残らないことを直に見ていない(知らせが来ないことと `.tmp` で見る)。ほかの試験の穴は §4.19 で埋めた。
  - E2E の揺らぎ(既知の一覧の外): `hide-volume-4.spec.ts` の FT-4445 と `hide-volume-2.spec.ts` の FT-4418 の 443 行が、38 分の通しの 1 回でギズモのハンドルが空で落ちた(流し直すと通る・既知の行に戻る。main では通った。§4.13)。単体試験では `unsaved-guard` の UT-1385 が 1 回(タスク 2。流し直しで通る)。
- **手順 4 の段 4c から残したもの**(§4.12。各タスクのレビューで後に回した小さな指摘と、確かめていないこと。台帳は `.superpowers/sdd/integration-step4c-plan/progress.md`):
  - 実物で確かめていないもの(見本は正距円筒の単色の部屋。手元に実物が無い。利用者に頼む):
    - 実機の見た目: 写真の上の輪郭・置いている線・ハンドル・塗りを、実物の写真の上と、GPU のある画面(E2E は SwiftShader)で見ていない。
    - キューブのパノラマ: 画面の球は正距円筒の 1 枚に直したものなので同じ操作で描けるはずだが、見本にキューブが無く、描いたマスクがキューブの書き出しで画面と同じ所に当たるかを見ていない。
    - GB 級の bundle(と大きな写真)での塗りの時間: 塗りは正距円筒 1,024 × 512 の画素ごとに core の `mask2dContains` を当て、ドラッグの間は描くたびに作り直しうる(1 枚で最大 52 万回)。見回しの間も、線の列の比べに毎フレーム `JSON.stringify` を使う(タスク 6)。
    - Windows: パノラマのマスクの保存と書き出し(配布物を含む)。
  - 動きの小さな穴(判断の要らないもの・作りの重なり・見た目は §4.19 で直した。ここは直さなかったもの):
    - main の確かめで断られた理由の符号(頂点の数・形など)を、レンダラは見分けず「保存できませんでした」の 1 つにする(タスク 1)。見分けるには新しい文言が要り、画面の決めになるので直さなかった。
    - 保存の応えを待つ間も[キャンセル]を受ける(スペースクリアの客のセッションと同じ決まりなので残した。タスク 4)。
    - パノラマのマスクのセッションの間も、行のダブルクリックで別のパノラマへ移れる(置いた後なら away になる。3D の行と同じ away と戻りの流れで、作りどおり。タスク 7)。
    - スペースクリアの E2E「参考(判定なし)」(`hide-volume-3.spec.ts:520`。今は `:511`)は、保存の直後に「除去」の入切を押しても `aria-pressed` が真のまま。main(`a8a7a509`)でも 3 回のうち 2 回同じ行・同じ値で落ち、段 4c は入切の道を変えていないので、段 4c からの後退でなく元からある時間の競りと見ている(保存の書き込みが入切を上書きする疑い。ブランチでは 8 回とも落ちた)。§4.19 でも元は見つからなかった(既知の一覧にある)。
    - 合わないハンドルの指定は形をそのまま返す(渡す呼び手が無いので残した。タスク 2)。
  - 試験の穴: E2E は ±180° の継ぎ目・極の近くを通していない(見本の部屋が単色なので単体試験だけ)。ほかの試験の穴は §4.19 で埋めた(UT-9999・UT-9431・FT-5150)。
  - 単体試験の揺らぎ(既知の一覧の外): `plate-store` の UT-1906 が 1 回(流し直しで通る。タスク 7)。
- **手順 4 の段 4b から残したもの**(§4.11。各タスクのレビューで後に回した小さな指摘と、実行の間に決めたこと・見たこと):
  - 動きの小さな穴(判断の要らないものと守りの強化は §4.19 で直した。ここは直さなかったもの):
    - 追加のセッションの区画の id が固定の `sv-mask-draft` なので、同じ id の区画が保存してあると、ヘルパーへ同じ id が 2 つ渡る(数え上げは §4.19 から最初の 1 つにまとめる。手で書き換えたファイルでだけ起きる。タスク 4)。
    - 状態の知らせが新しい bundle の handle を見る前に届くと、`reset` が `idle` で上書きする(今の main の作りでは届かない。タスク 3)。
    - 重ね表示に取り消しの IPC が無い(切・区画を閉じた後も、ヘルパーが 1 件を最後まで計算する。新しい IPC が要る。タスク 6)。
    - ボクセルの表が 1 つ崩れていると、点群のプレビューの応え全体が `invalid` になる(良い塗りも捨てる。鍵ごとの `invalid` にすると頼み直しが止まり、動きが変わる。タスク 7)。
    - 新しく載った見えるノードは、1 フレームの点の上限の外で同期に判定する(最大 20 ノード。重さの項目。タスク 7)。
    - `PanoViewService.all` は作ったが読み手が無い(移れるかは `panos()` で決める。タスク 3)。
  - 重さ: 重ね表示の落ち着いた応えのたびに W × H × 4 の画素(正距円筒は最大 32 MB、キューブは 6 面で最大 24 MB。main が大きさを確かめる)をレンダラの主スレッドで作り、全部の濃さを見直す(タスク 6)。キューブはプレビューを覚えている間、どの段の頼みでも一番細かい段の 48 枚を復号する(詳細設計 §73.14.5。タスク 5)。
  - 試験の穴: RED の記録はタスク 2 で UT-9516・UT-9517 だけ、タスク 7 の UT-9597・UT-9598 は無い。タスク 4・6 の main の側の試験は実装の後に書いた。UT-9619 は viewport の effect を原文の正規表現で確かめる。「(読めないパノラマ N 枚)」、キューブのプレビューと重ね表示の面、重ね表示の段の決め方は E2E に無く単体試験だけ(詳細設計 §73.17.5。キューブの見本が無い)。`host.preview` の同期の throw の試験は §4.19 で足した(UT-10008)。
  - ファイルの大きさ(§4.19 でも分けていない): `mask-preview.service.ts` が 933 行(全体のレビューの直しの後)、`cloud-view.ts` がちょうど 1,000 行。点群の塊は次に触るときに別ファイルへ。`cloud-mask-preview.ts` は依頼書の「純粋」から外れ、three を読むノードの付け外しも持つ(タスク 7)。
  - 設計書: 詳細設計 §73.12.3 の「読み取りプロセスが bundle を閉じる前に止める」を「同じ時に」に書き換えた(実際は読み取りのセッションを閉じた後に止め始める)。設計の §10 に載せた(タスク 2)。
  - 実物で確かめていないもの(見本は正距円筒の単色の部屋。手元に実物が無い。利用者に頼む):
    - キューブのパノラマ: プレビューのタイルの並び(ヘルパーの `index` と SiteVantage の `level × 48 + m` は同じ書庫の並びを指すことは確かめた)と、重ね表示の面の向きが worker の `buildEquirect` の正距円筒と合うか。粗い段で一番細かい段を 1,024 へ縮めるときのぎざつき。キューブの各段の復号の時間。
    - GB 級の bundle での、プレビューと数え上げの所要時間とヘルパーのメモリ。大きな重ね表示の応え(数十 MB の 1 行)を main の主スレッドで読む重さ。
    - Windows: ヘルパーの起動と止め方、ヘルパーが bundle を開いている間のファイルの錠(閉じる・書き出すときに放れるか)、配布物の確かめ(`e2e/packaged/mask-export.spec.ts`。数が出る確かめを含む)。E2E の子プロセスの探し方(`e2e/support/processes.ts`)の Windows の枝(PowerShell の `Win32_Process`。§4.19)を実機で流していない(Windows のセッションに FT-5054・FT-5062 で試してもらう)。
  - 全体のレビューの直しの後に残したもの(「数え中…」の出方・`unavailable` からの「もう一度試す」・送る前の確かめで断ったプレビュー・`ok` の無い `res`・§73.17.1 の書き方は §4.19 で直した):
    - 応えないヘルパー(`ready` が来ない、急ぐ頼みに応えない)を待ち続ける。時間切れは §4.19 で一度置いて外した(`ready` は bundle を開き終えてから来て、点群のプレビューは全部の点を集めるので、どちらも bundle の大きさで延びる)。置くには、GB 級の bundle で測った時間と、時間切れを落ちた回数(`MASK_SERVICE_MAX_CRASHES`)に数えるかの決めが要る。
    - 副の画面は、プレビューを切にした・区画を閉じた後も、プレビューを当てたパノラマを、そのパノラマを読み直すまで出し続ける。
    - 点群のプレビューで隠した点も拾える(計測・区画を置くクリック)。スペースクリアの除去とは違う。
    - 重ね表示は透明の描画で描くので、bundle でモデル・メッシュ・BIM の機能を使えるようにすると、パノラマの表示で 3D モデルに色が乗る。
    - IVION のサイトで入切を入のまま `mask:` の IPC が 0 件であることを、E2E では見ていない(単体試験だけ)。
    - 重ね表示の失敗の印は、別のパノラマへ移っても次の頼みまで(約 400 ms)残る。
    - 必ずヘルパーを落とすパノラマがあると、数え上げは止まったままになる(「もう一度試す」も同じ落ち方を繰り返す。その地点を飛ばす決まりが要る)。
  - 単体試験の揺らぎ(既知の一覧の外): 全体の実行の負荷で UT-9293 が時間切れで 1 回(タスク 2)、`backend-bundle.test.ts` の時間に頼る 1 件が 1 回落ちた(タスク 4 の直し。どちらも単独では通る)。
  - E2E の前提: ヘルパーの E2E は、書き出しの E2E と同じく `packages/cli/dist` と PATH の Node(22.18 以上)を使う。
- **手順 4 の段 4a から残したもの**(§4.10。各タスクのレビューで後に回した小さな指摘は、ブランチ全体のレビューで扱う。ここには 4a を終えた時点で残っている分を並べる):
  - 動きの小さな穴: 並んだ書き込みが始まるとき状態が `none`・`ready` でなければ黙って偽を返す(世代の確かめで実際には届かない)。書き出しが `done` の後も main が覚えた出力先の「既にあるもの」が古いまま(画面は毎回選び直すので届かない)。`ExportHost.abort()` は起こしている途中では何もしない(元の bundle-editor と同じ)。
  - 見た目: [取り消し] だけ `disabled` を使う(区画のほかのボタンは `aria-disabled`)。bundle を開く途中に右ツールバーのマスクのボタンが一瞬押せる(区画の中は押せない)。
  - 試験の穴: UT-9400 は即時の reject だけ(落ちた・応えない読み取りプロセスは時間切れに頼る)。開く途中の区画の姿は作り物の `canEdit` だけ。UT-9428(2D の件数の行)と区画の部品の試験の多くは原文の正規表現。UT-6864 の並びの確かめが 1 つの目印になった。UT-9450 は CLI の原文から値を取り出せないと `TypeError` で落ちる(分かりにくい落ち方)。操作パネルの題は、E2E が埋め込みの姿で見る(FT-5045 で「マスクを追加」、FT-5046・FT-5049 で「マスクを編集」、FT-5047 でスペースクリアのセッションが「スペースクリアを追加」のまま)。浮かせた窓の題は、E2E でも DOM を描く単体試験でも見ていない(UT-9371 は原文と `textKey` だけ)。
  - 小さな直し: `patchMaskPanorama` は patch の明示の `undefined` で値を消す(bundle-editor の `set` は無視する。今の呼び手は渡さない)。
  - 全体のレビューの直しの後に残したもの:
    - `exportStart` はパスを得るためだけに `projectLoad()` を呼ぶので、ファイルを読み直し、読み取りプロセスの基(触っていない区画を残すための元)を替える(`src/main/mask/mask-backend.ts:164` の `exportStart`)。
    - 書き出しの道具が無いという答えは、レンダラが起こし直すまで覚えている(`mask.service.ts:255` の `#askTools`。ソースから起こすときだけ)。
    - 保存の失敗の知らせはマスクの区画の中にしか出ない。操作パネルを浮かせて区画を閉じていると、[保存] が何もしないように見える。
    - 読み取りプロセスへのプロジェクトの頼みに時間切れが無い(書き込みが応えないと、サイトを替えるまで保存が待ったままになる)。
    - 保存したばかりのマスクは、目を入れるまで 3D に描かれない(スペースクリアと同じ。4b のプレビューで見直す)。
    - `hide-volume-panel.ts:212` と `project-ports.ts:263/384` は `session.targetId` を、客かどうかを見ずに読む(ID がぶつかったときだけ効く)。
    - CLI が `--force` の出力を名前を替えて置いた後に取り消すと、古いものも新しいものも残らないことがある(bundle-editor の後片付けの決まりを引き継いだ)。
  - 配布物の確かめ: `verifyBundleTools` が `node_modules` の頭の点で始まる項目(`.bin`)とばらのファイルを見ない。パッケージの根でない深い `node_modules` が確かめを通る。lockfile のリンクの先が無いと `expectedToolPackages` が `PackageError` でなく `TypeError` で落ちる。
  - 配布物: .deb はコンテナで組み立てられない(イメージに `ar`(binutils)が無い。手順 3 と同じ)。Linux は残した作業フォルダで確かめを手で当てた(外れ 0 件。AppImage を含む)。Linux の展開済みのフォルダと AppImage からの書き出しは、同梱の Node で通ることを確かめた(§4.10 の「確かめの穴を埋めた」)。Windows の配布物(`package:win`)は組み立てと確かめまで通る(exe 141.7 MiB)が、Windows の上で起こしていない(書き出しの子プロセス・`node.exe`・sharp の native が Windows で動くことは未確認)。Windows の機械で確かめるには、リポジトリで `npm ci` を直下と `packages/app` で流し、外側の exe を 1 度起こして展開させ(`%LOCALAPPDATA%\site-vantage\app-<ID>\`)、SiteVantage を閉じてから、PowerShell で `cd packages\app; $env:SITE_VANTAGE_PACKAGED_APP = "$env:LOCALAPPDATA\site-vantage\app-<ID>\site-vantage.exe"; npx playwright test e2e/packaged/mask-export.spec.ts --reporter=list` を流す(外側の exe は中の exe を `ExecWait` で起こすだけで Playwright が中の出力を読めないので、中の exe を指す。userData は利用者の `%APPDATA%` のまま。詳細設計 §73.11.4)。展開済みのフォルダは Windows で 110.1 MiB(417.3 → 527.4 MiB)、Linux で 145.6 MiB(338.3 → 483.8 MiB)増えた(詳細設計 §73.10.5)。
  - 単体試験の揺らぎ: 時計に頼る既存の試験 3 件が、全体の実行の負荷で 1 回ずつ落ちた(単独では通る): `test/main/auth-flow.test.ts` の UT-41、`tiled-service.test.ts` の UT-2477 d、`model3d-backend.test.ts` の UT-1311 b。4a で試験の数が増えて負荷が上がったための揺らぎと見ている。
  - 実物の bundle での確かめ: GB 級の bundle での書き出しの所要時間と、bundle-editor のアプリで作ったプロジェクトのファイル(斜めに置いた自由の区画を含む)を開いて書き出した結果が bundle-editor と同じになること。手元に実物が無い。利用者に頼む。
  - スペースクリアの、このコンテナで落ちる 9 件で見えていない所(§4.10 の「確かめの穴を埋めた」。ブランチと main で落ち方が同じ):
    - 見えている: 追加のセッションの始まり(9 件すべて)、保存(FT-4414・FT-4415・FT-4423・FT-4447・参考)、追加の途中の[キャンセル](FT-4423。保存されない・セッションが消える・行が 0)、編集の途中の ×(FT-4423。ダイアログが出ない・セッションが消える・行の頂点 4・除去が切れたまま・保存した形が直す前のまま)、セッション中のまとめての削除(FT-4447。直している立体が残りセッションが `edit` のまま)、ドラッグの途中の Esc(FT-4417・FT-4419)。`#apply` を通る形の変更は 7 件のどれでも流れている。
    - 見えていない(落ちる確かめそのもの。両側で同じ値): 辺の中点のドラッグで足した頂点の位置とプレビュー(FT-4414)、頂点を消した後に保存した形(FT-4415)、垂直の取っ手の上面の高さ(FT-4417)、移動の欄と OBJECT の座標系(FT-4418)、回転のモードの X・Y の押せなさ(FT-4419)、再配置の「水平にする」の押せなさ(FT-4420)、× の後の輪郭の形(FT-4423 の 699 行)、すべてを選んだ直後の削除の押せる状態(FT-4447 の 451 行。揺らぐ)。
    - 流れていない: 参考の 520 行より後(除去を切った後の画素、2 度目の編集のセッション・Z の移動・保存)。
  - E2E の前提: 書き出しの E2E は、リポジトリの `packages/cli/dist`(SiteVantage のビルドが作る)と PATH の Node(22.18 以上)を使う。
- **手順 3 から残したもの**:
  - 実物の bundle での測定と確かめ(§4.9。違う現場の bundle の serial が違うことを含む)。利用者に頼む。
  - 開いた後に読み取りプロセスが落ちると、セッションは開いたままで読みは全部失敗し、データセットの行の「再試行」も失敗する(入口を選び直せば直る)。画面に「開き直してください」の知らせが無い。解凍の途中のディスク不足が `noSpace` でなく「bundle として読めません」になる(レビューの M-a・M-f)。
  - bundle を開いたとき、IVION にしか無い機能のレンダラのサービスが今までどおり IPC を投げ、区画の中が誤りの状態になる(区画は押せないので見えない)。手順 4 で区画を開ける前に、`capabilities` を見て読みに行かないようにする(M-e)。
  - 上端の題が「アプリ — 名前 / 名前」になる(bundle は入口の名前とサイトの名前が同じ)(M-h)。
  - 試験の穴: 読み取りプロセスが閉じる・行を外す・アプリを終えるで実際に消えることは手での確かめだけ。プロジェクトの木の絞り込みは E2E に無い。UT-9318 の「閉じた後の通知は入らない」は落ちようがない(M-i)。
  - `fetchTo` が読みの門(`ReadGate`)を通らない。手順 4 で AI・メッシュを bundle で開けるなら通す(M4-1)。`readApi` が同じ `Uint8Array` を返す(M4-2)。
  - 51 本目の bundle を足して選択中の行が押し出されると、選択が消えた行を指したまま残る(M5-1)。`BUNDLE_PROGRESS_EVENT` だけ `CHANNELS` の外にある(M5-5)。
  - 設計書の大きさ: SiteVantage の `detailed-design/bundle-source.md` が 50 KB を越えている(M2-3・M8-7。bundle-editor の `08-app-edit.md`(今の `08-core-edit-entry.md`)は手順 5 でアプリの節を抜いて 11 KB になった)。
  - 試験の小さな直し: UT-9327 b の順への依存、UT-9328 の `vi.waitFor` の時間、UT-9330 の root での動き、UT-9316 の切り替えの場合、E2E の後始末と FT-5043 の正規表現、yml の `spec_file`(M5-3・M5-4・M5-7・M6-3・M8-4・M8-5・M7-4 ほか)。
  - 空きが足りないときの掃除(`reclaim`)と上限の掃除(`evict`)は、閉じる途中のほかの読み取りプロセスの作業フォルダも消しうる。Linux では害は無いが、開いているファイルは消しても場所が空かないので、必要より多く消したり `noSpace` になったりしうる。Windows では削除が失敗して、内部の誤りで開けない見込み(未確認)(N2)。
  - ファイルの確かめを待つ間の「閉じる」は効かず、確かめの後に開く。今の画面からはほぼ届かない。アプリの終了と重なると、終える途中に読み取りプロセスが起きうる(書きかけは次の起動の掃除が消す)(N3)。
  - 応答しない置き場の `stat` は、時間切れの後も Node のスレッドプール(既定で 4 本)を握ったままになる。そういう行が 4 本以上あると、ほかの行の確かめも時間切れになり、在るのに「見つかりません」と出る。main のほかの非同期のファイル操作も詰まりうる。直すなら、同じパスの確かめの Promise を使い回す(N4)。
  - 起動の直後に bundle を開くと、起動のときの掃除が、その読み取りプロセスの書きかけを消しうる(起きにくい)(F7 の残り)。
  - 決めていないこと(全体のレビューが範囲の外とした点): 作業フォルダ(最大 20 GiB)を画面から見る・消す手段、Windows での実行時の動き(`utilityProcess`・開いている `.part` の削除・空きの確かめ)、押せないボタンのツールチップが実際に出ること(確かめたのは `title` 属性だけ)、開いている間に bundle のファイルが書き換えられた場合、古い版のアプリで設定を開くと bundle の鍵の行が落ちること、bundle の鍵の行がサイトごとの行の上限(500)を IVION の行と共有すること。
- **別に直すとよいもの**: `packages/app/test/main/ivion-client.test.ts` の UT-18 b は、手順 3 と関係なく main でも 10 回中 2 回ほど落ちるゆらぎ(タスク 6〜8 の確かめで何度か出て、流し直すと通った)。
- **Mac 向けの配布物**: 今あるのは Windows と Linux の配布物だけ。
