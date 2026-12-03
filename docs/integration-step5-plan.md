# 統合の手順 5: bundle-editor のアプリを消し、設計書を 1 つにまとめる — 実装の計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 編集の機能を SiteVantage へ移し終えた(手順 4 の段 4a〜4f)ので、bundle-editor のアプリ(`packages/bundle-editor-app`)をリポジトリから消す。設計書は、SiteVantage のアプリの設計書(`docs/features/site-vantage/`)と、その下のライブラリ(core・CLI)の設計書(`docs/features/bundle-editor/`。アプリの部分を抜いたもの)の 2 つにする。

**Architecture:** 利用者が 2026-12-04 に案 A を選んだ: bundle-editor の設計書からアプリの部分を抜き、core・CLI の要件・機能設計・詳細設計・試験を残す。残す節の番号と試験の ID は今のまま(振り直さない)。消した節を指していた参照は、移した先の SiteVantage の節か、残した core・CLI の節へ指し替える。指す先が無いものは、節の番号を外して「bundle-editor のアプリ(手順 5 で消した)の … から移した」と書く。アプリにあった試験のうち core の決まりを見ているもの(階と地図の読み手)は core へ移す。

**Tech Stack:** npm の workspace(直下)、vitest、TypeScript、文書(Markdown・YAML)。`packages/app` の作りは変えない。

**Spec:** [integration-plan.md](integration-plan.md) §3 の手順 5 の行と §6 の「階と地図の読み手の試験の置き場」・「手順 3 から残したもの」の M2-1・M2-2。仕分けの調べ(どのファイル・節・試験がアプリか)は、controller が各タスクの依頼書に写す。

## Global Constraints

- **消すのは `packages/bundle-editor-app/` と、アプリだけを書いた文書と試験。** `packages/core`・`packages/cli` のソースの動きは変えない(コメントの参照の直しと、試験の移し・足しだけ)。`packages/app` の動きも変えない(コメント・試験 UT-338 の 3 番だけ)。
- `packages/app` は直下の workspace に入れないまま。直下の workspace は `packages/core`・`packages/cli` の 2 つ。導入は 2 つ(直下と `packages/app`)のまま(§4.4 の理由は変わらない)。
- 操作は SiteVantage に合わせる(2026-11-29 の決まり)。bundle-editor のアプリにしか無かった操作を持ち込まない。
- 残す bundle-editor の設計書の節の番号・試験の ID・要件の ID は振り直さない。SiteVantage の ID も変えない。
- 試験のケースを消すのは、試験のコードを消したケース(アプリの `spec_file`)だけ。結果の yml(`test-*-results.yml`)から同じ ID の行を消す。core・CLI のケースは残す。
- `docs/features/*/INDEX.md` は手で書かない。`python3 /home/dev/.claude/plugins/cache/rvc-dev-model/rvc-dev-model/0.2.56/scripts/build_doc_index.py docs/features/<feature>` で作り直す。
- 設計書とコードのコメントは日本語。コミットのメッセージは日本語で、`chore: …(統合の手順 5)`・`test(core): …`・`docs: …` の形。末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` を付ける。
- 作業ツリーは別のセッションと共有。ブランチ `integration-step4` から替えない。`git add -A`・`git stash`・`git clean` を使わない(消すのは `git rm -r` で名指し)。`packages/app/inference/`・`docs/idea-*.md`・`.claude/`・`temp/`・直下の `bundle-editor/`・`site-vantage/`(追跡していない古い置き場)に触らない。

確かめのコマンド:

```bash
cd /workspace && npm run typecheck && npx vitest run
cd /workspace/packages/app && npm run typecheck && npx vitest run && npm run build
```

既に揺らぐと分かっている試験は [integration-step4f-plan.md](integration-step4f-plan.md) の Global Constraints のまま(UT-2046 b・UT-2477 d・UT-1906・UT-1902 ほか)。落ちたら単独で流し直して確かめる。

## Review Focus

1. **消した後に誰かがアプリのパスを読む。** 試験・設定・スクリプトが `packages/bundle-editor-app` を読むと、消した後に落ちる(UT-338 の 3 番が例)。→ Task 2 の終わりに `git grep -n 'bundle-editor-app'` が、履歴の記録(`docs/integration-*.md`・`docs/tasks/done/`)と文字列だけの試験(`bundle-tools.test.ts:130`・`export-cleanup.test.ts`)のほかに当たらないこと。
2. **直下の `npm ci` が通る。** workspace を外した `package-lock.json` で、devcontainer を作り直したときの `npm ci` が落ちない。→ Task 2(`npm ci --dry-run` か、実際に `npm ci`)。
3. **残す core・CLI の節を指す参照が切れない。** アプリの名前のファイル(`08-app-edit.md`・`33-nvd.md` など)にある core の節(§1.9・§1.37・§2.9・§3.8・§3.12・§2.21・§4.50・§4.51・§2.22・§3.20・§4.55・§2.31・§2.34・§3.21.1・§4.75.1〜4)を消さない。core・CLI のコードと yml の `design_ref` が指す節が、全部残った文書の中にあること。→ Task 3 の終わりに、指している節の番号を全部挙げて見出しを探す確かめ。
4. **core へ移した試験が、アプリにあったときと同じ決まりを見る。** 移すときに断言を弱めない(アプリの包みを外して core の関数を直接呼ぶだけ)。→ Task 1。
5. **SiteVantage の文書の「BE から移した」の参照が、消した節を指したまま残らない。** → Task 5 の終わりに、SiteVantage の文書と `packages/app` のコメントが指す bundle-editor の節が、全部残った文書の中にあること。

---

### Task 1: 階と地図の読み手の試験を core へ移す

**Files:**
- Create: `packages/core/test/site-model.test.ts`・`site-map.test.ts`・`map-assets.test.ts`(と、`parseQuadtree` の試験。`site-map.test.ts` に入れてよい)
- Create or Modify: `packages/core/test/synth/` の見本の作り手(アプリの `test/synth/viewer.ts` の `makeSiteModel`・`makeInfoXml`・`makeSiteMapNvr`・`makeMapPng`・`makeMapYaml` のうち、移す試験が使うもの)
- Modify: `packages/core/test/read.test.ts`(UT-2080 に場合を足す)
- Modify: `docs/features/bundle-editor/test-unit/*.yml` の移したケースの `spec_file`

**Interfaces:**
- Consumes: core の `site/site-model.ts`・`site/site-map.ts`・`site/map-assets.ts`・`geometry` の `parseQuadtree`(今のまま)。
- Produces: Task 2 がアプリを消しても、これらのケース ID の試験が core に残る。

- [ ] **Step 1:** アプリの `test/reader/site-model.test.ts`(UT-453・UT-454・UT-W121・UT-1300)・`test/reader/site-map.test.ts` の core の決まりの所(UT-732〜UT-734・UT-W231・UT-W241)・`test/reader/map-assets.test.ts`(UT-455)・`test/shared/site-map.test.ts`(UT-730・UT-731)を、core の関数を直接呼ぶ形で `packages/core/test/` へ写す。ケース ID と断言は変えない。アプリの `SiteMapStore` を見るケース(UT-735・UT-736・UT-W230・UT-W242・UT-1326・UT-1327)は移さない(Task 2 でアプリと一緒に消える)。
- [ ] **Step 2:** 見本の作り手で core に無いものを `packages/core/test/synth/` へ移す(アプリの側は Task 2 で消えるので、写しでなく移す先を正にする)。
- [ ] **Step 3:** UT-2080(M2-2)に場合を足す: 「2. 建物が 2 つなら各階の `buildingName` はそれぞれの建物の名前」「3. 建物の無い木なら `buildingName` は null」(期待値は `parseSiteModelFloors` の今の動きを読んで決め、動きを変えない。今の動きが別なら、その動きを断言し、報告に書く)。
- [ ] **Step 4:** yml の移したケースの `spec_file` を core のパスへ、UT-2080 の場合を書き足す。
- [ ] **Step 5:** `cd /workspace && npm run typecheck && npx vitest run packages/core` が通る。アプリの元の試験もまだ通る(消すのは Task 2)。
- [ ] **Step 6:** コミット `test(core): 階と地図の読み手の試験をアプリから core へ移し、UT-2080 に場合を足す(統合の手順 5)`。

M2-1(UT-432 が `@bundle-editor/core/read` を見ていない)は、UT-432 がアプリの依存の向きの試験で、アプリと一緒に消えるので直さない。SiteVantage の側の同じ守り(core の入口を 3 つに限る)は既にある。報告に書く。

### Task 2: アプリを消し、リポジトリの設定とコードの参照を直す

**Files:**
- Delete: `packages/bundle-editor-app/`(`git rm -r`)、`tools/make_splash.py`(アプリの配布物の画像を作る。SiteVantage は `packages/app/scripts/package/make_splash.py` を持つ)
- Modify: `package.json`(`workspaces` から外す、`typecheck` の `&& npm run typecheck -w @bundle-editor/app` を外す、`package:win` を消す)、`package-lock.json`(`npm install` で作り直す)、`vitest.config.ts`(`ALL`・`HEAVY`・`coverage` の include・exclude からアプリを外し、コメントを合わせる)、`.devcontainer/docker-compose.yml` のコメント(`node_modules_be` は core・cli の分)、`CLAUDE.md` の 10 行目、`README.md`(パッケージの表・導入の段落・ビルドのコマンド)、`docs/bundle-editor-usage.md`(§3 の Windows の配布物を消し、§1 のアプリの tsconfig・ビルドの行を消す。§2 の CLI の使い方は残す)
- Modify: `packages/app/test/scripts/package-json.test.ts`(UT-338 の 3 番)と `docs/features/site-vantage/test-unit/scripts.yml` の UT-338
- Modify(コメントだけ): `packages/cli/src/output/progress-json.ts:2`(読み手は `packages/app/src/main/mask/export-lines.ts`、突き合わせは UT-9452)、`packages/app/src/shared/tiled-map.ts:2`・`src/renderer/view/floor-map-tiles.ts:2`・`test/main/bundle/overlap-cache.test.ts:143`(アプリのソースのパスを「bundle-editor のアプリ(手順 5 で消した)の …」にし、`tiled-map.ts` の「BE の側と一緒に直す」は core の `parseQuadtree` があればそれを指す)、`src/main/mask/export-host.ts:120`・`export-lines.ts:46,48`(BE 詳細設計 §3.15 → SiteVantage の §73 の該当節)、`src/main/bundle/reader/project-ops.ts:1`(§3.10 → §72 の該当節)、`src/renderer/view/model3d/draw-controller.ts:224`・`draw-layer.ts:3`(§2.19 → SiteVantage の該当節)

- [ ] **Step 1:** UT-338 の 3 番「共通の依存の版が同じ値」を、比べる相手を直下の `package.json` の `devDependencies` と `packages/core/package.json`・`packages/cli/package.json` の依存を合わせたものに替える。共通の数の下限は、替えた後に実際に共通する数(3 以上)に合わせる。題を「core・CLI と共通の依存の版が同じ値」にし、yml を合わせる。
- [ ] **Step 2:** `git rm -r packages/bundle-editor-app tools/make_splash.py`。上の設定を直し、直下で `npm install` を流して `package-lock.json` を作り直す(`node_modules` の `@bundle-editor/app` のリンクも消える)。
- [ ] **Step 3:** コメントを直す。
- [ ] **Step 4:** `git grep -n 'bundle-editor-app\|@bundle-editor/app'` が、`docs/integration-*.md`・`docs/tasks/done/`・`docs/features/`(Task 3〜5 で直す)・文字列だけの試験(`bundle-tools.test.ts`・`export-cleanup.test.ts`)のほかに当たらない。
- [ ] **Step 5:** 確かめのコマンドが全部通る。加えて直下で `npm ci` が通る(別のセッションの作業を止めないよう、流す前に controller が sv-pc15-00 に知らせる。依頼書で言われたときだけ流す)。
- [ ] **Step 6:** コミット `chore: bundle-editor のアプリを消し、直下の workspace を core・cli にする(統合の手順 5)`。

### Task 3: bundle-editor の設計書(要件・機能設計・詳細設計・図・画面)からアプリの部分を抜く

**Files:** `docs/features/bundle-editor/` の `requirements/`・`functional-design/`・`detailed-design/`・`diagrams/`・`ui/`・`requirements.md`・`functional-design.md`・`detailed-design.md`・`README.md`。core・CLI のソースと試験のコメントのうち、消す節を指す 27 か所。

- [ ] **Step 1:** アプリだけのファイルを `git rm` する(依頼書の一覧: 要件 `s03-app.md`、機能設計 02・04-app-viewer・05・07〜21、詳細設計 `04-05-app`・`09-package`・`10`〜`17`・`21`〜`23`・`26`〜`28`・`30`〜`32`、図 `app-processes`・`app-screen-*`・`edit-processes`、`ui/` の全部)。
- [ ] **Step 2:** 混ざったファイルから、アプリの節を消す(依頼書の節の一覧)。core の節は番号もファイルも変えずに残す。ファイルの名前は変えない(`08-app-edit.md` などの名前に「app」が残っても、指している参照を壊さない方を取る)。`s04-s06.md` の受入れ条件・非機能はアプリの行を消す。`components` の図はアプリの箱を消す。
- [ ] **Step 3:** 目次(`requirements.md`・`functional-design.md`・`detailed-design.md`)と `README.md` を残ったファイルに合わせる。`README.md` の頭に「アプリは手順 5 で消した。アプリの設計は SiteVantage の設計書(`docs/features/site-vantage/`)にある」と書く。
- [ ] **Step 4:** core・CLI のコメントで消した節を指すもの(依頼書の 27 か所)を直す。SiteVantage に移した節があればその節(`SiteVantage 詳細設計 §7x.y`)、core の決まりを書いた残す節があればその節、どちらも無ければ節の番号を外す。
- [ ] **Step 5:** 確かめ: core・CLI のソースと試験、`docs/features/bundle-editor/test-*/*.yml` の `design_ref` が指す bundle-editor の節の番号を全部挙げ、残った文書に見出しがあること(スクリプトで。結果を報告に書く)。`npm run typecheck` が通る(コメントだけなので試験は要らない)。
- [ ] **Step 6:** コミット `docs: bundle-editor の要件・機能設計・詳細設計からアプリの部分を抜く(統合の手順 5)`。

### Task 4: bundle-editor の試験の文書からアプリの部分を抜く

**Files:** `docs/features/bundle-editor/test-unit.yml`・`test-unit.md`・`test-unit/*.yml`・`test-unit-results.yml`、`test-functional*`・`test-functional/`、`test-system*`・`test-system/`・`test-system-evidence/`、`INDEX.md`。

- [ ] **Step 1:** 単体試験: `spec_file` がアプリのケースを消す(アプリだけの yml は `git rm` し `meta.parts` から外す。混ざった yml は依頼書の ID の帯でアプリの所を消す)。`test-unit.yml` の `meta.framework`・`command_scoped`・`coverage_target` からアプリを外す。`test-unit.md` を合わせる。`test-unit-results.yml` から消した ID の行を消す。
- [ ] **Step 2:** 機能試験・総合試験: 依頼書の仕分けのとおり、アプリのパーツを `git rm` して `meta.parts` から外し、`nvd.yml` はアプリのケースを消す(FT-223〜FT-227 と総合試験の core・CLI のケースは残す)。`test-functional.md`(§2.11〜§2.24)・`test-system.md`(§2.9〜§2.11・§2.13 以降)のアプリの節、`test-system/overlay-match.md`・`topview-background.md`・`test-functional/cloud-list-volume.md` を消す。結果の yml を合わせる。
- [ ] **Step 3:** 確かめ: 残った yml のケースの `spec_file` が全部実在するファイル(`ls`)、結果の yml の ID が全部残ったケースにある、`meta.parts` が全部実在する(スクリプトで)。`build_doc_index.py docs/features/bundle-editor` で `INDEX.md` を作り直す。
- [ ] **Step 4:** コミット `docs: bundle-editor の試験の文書からアプリの部分を抜く(統合の手順 5)`。

### Task 5: SiteVantage の文書の参照を直し、計画書を書く

**Files:** `docs/features/site-vantage/`(`functional-design.md:254`、`functional-design/`・`requirements/`・`detailed-design/` の `cloud-settings.md`・`crop.md`・`crop-view.md`・`projection.md`・`model3d-draw.md`・`top-view.md`・`overlap.md`・`nvd.md` ほか、`detailed-design.md:78,90,92` の「BE」の略の表)、`docs/integration-plan.md`、`README.md`、`INDEX.md`(作り直す)。

- [ ] **Step 1:** SiteVantage の文書が bundle-editor の消した節(機能設計 §2.10.x・§2.11・§2.17〜§2.19・§2.29・§2.32・§2.34.7〜§2.34.13 と、詳細設計のアプリの節)を指す所を、「bundle-editor のアプリ(手順 5 で消した)の …から移した」にする(節の番号を外す。消す前の文書は git の `cba4f35f` で読めると略の表に 1 度だけ書く)。core・CLI の残す節(§1.37・§3.9・§4.75.3・§2.34.1〜6 など)を指す所はそのまま。略の表の「BE = packages/bundle-editor-app/」の行を「bundle-editor のアプリ(手順 5 で消した)」に直す。
- [ ] **Step 2:** 確かめ: SiteVantage の文書と `packages/app` のコメントが指す bundle-editor の節の番号を全部挙げ、残った bundle-editor の文書に見出しがあること(Task 3 のスクリプトを使い回す)。`build_doc_index.py docs/features/site-vantage` で作り直す。
- [ ] **Step 3:** `docs/integration-plan.md`: §3 の手順 5 の行を「済」、§2 の構成の表(アプリが残っている書き方があれば)、§4 に §4.16(手順 5 の記録: 消したもの、残した設計書の形、移した試験、決めたこと、残したこと)、§6 の「階と地図の読み手の試験の置き場」「次」「M2-1・M2-2」の行を書き換える。§6 の「rvc の開発の仕組み」の「手順 5 まではプラグインの流れを通さず」の次の動き(一区切りついたので、流れに乗せる時期を決める)を「次」に書く。この計画書の末尾に「設計との対応」の表を足す。
- [ ] **Step 4:** コミット `docs: SiteVantage の設計書の参照を直し、計画書に手順 5 の記録を書く(統合の手順 5)`。

## 設計との対応

この手順には設計書が無いので、計画の元([integration-plan.md](integration-plan.md) §3 の手順 5 の行と §6 の項目)と Review Focus をタスクと確かめに対応させる。記録は [integration-plan.md](integration-plan.md) §4.16。

| 計画の元 | タスク | 試験・確かめ |
|---|---|---|
| §3 の手順 5: bundle-editor のアプリを消す | 2 | 直下の型検査・単体試験、`npm ci --dry-run`・`npm ls --workspaces`(core・cli だけ)、`packages/app` の型検査・単体試験・ビルド。UT-338 の 3 番(`package-json.test.ts`)。`git grep -n 'bundle-editor-app'` が記録と文字列だけの試験のほかに当たらない(Review Focus 1・2) |
| §3 の手順 5: 設計書を 1 つにまとめる(SiteVantage のアプリと、bundle-editor の core・CLI の 2 つにする) | 3・4・5 | `check-be-refs.py`(core・CLI・`packages/app` のコメント、bundle-editor の単体試験の `design_ref`、SiteVantage の設計書が指す bundle-editor の節に見出しがあり、指すファイルが在る。Review Focus 3・5)。`check-be-tests.py`(部品・`spec_file`・結果の ID・要件の ID・節。残りは単体試験 377・機能試験 62・総合試験 55)。どちらも外れ 0 件 |
| §6 の「階と地図の読み手の試験の置き場」 | 1 | core へ移した UT-453・UT-454・UT-W121・UT-1300・UT-730〜UT-734・UT-W231・UT-W241・UT-455(断言は core の決まりのまま。Review Focus 4) |
| §6 の M2-1(UT-432 が core の読む入口を見ていない) | 1・4 | 直さずに閉じた(UT-432 はアプリと一緒に消した。SiteVantage は core を読む口を 3 つのファイルに限る) |
| §6 の M2-2(UT-2080 の場合が 1 通り) | 1 | UT-2080 の場合 2・3(`packages/core/test/read.test.ts`) |
| 計画書の記録(§3・§4.16・§6) | 5 | — |

E2E は流していない(`packages/app` の動きを変えていない)。書き直した総合試験 ST-68・ST-77・ST-100・ST-104・ST-109・ST-111・ST-123 は流していない(§6 の「手順 5 から残したもの」)。
