# 統合の手順 6: IVION にしか無かった機能を bundle でも使う Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** bundle(NVD を含む)を開いているとき、AI のラベル付け・メッシュ化・タイル化メッシュ・BIM・プレート・3D モデル(配置・ライブラリ・簡易物理)を、IVION のサイトと同じ操作で使えるようにする。

**Architecture:** `Backend`(`packages/app/src/main/ipc.ts`)が bundle を開いたときも置き場所の範囲 `#scope`(合成の URL `https://bundle.invalid/<記録の鍵>`)を置き、各サービスの `siteOpened` に `BundleSession` を渡す。プレートの置き場所は記録の鍵を受ける。`BUNDLE_CAPABILITIES` の 5 つの旗を真にする。土台(Task 1)の後、機能ごとの確かめ(Task 2〜5)を別々の作業ツリーで並べて進め、最後に文書(Task 6)。

**Tech Stack:** TypeScript、Electron、Angular、vitest、Playwright(Electron)。

**Spec:** [docs/integration-step6-design.md](integration-step6-design.md)

## Global Constraints

- 作業はすべて `packages/app` の中。`packages/core`・`packages/cli` は触らない。
- IVION のサイトを開く動き、IVION のサイトでの 6 つの機能の動き、マスク・重なりの整理・上面図の動きは変えない。
- `IVION_CAPABILITIES` は変えない。`BUNDLE_CAPABILITIES` は `aiLabel`・`mesh`・`bim`・`plate`・`model3d` を `true`、`poi`・`geoRef`・`cache` を `false`、`mask`・`overlap` は今のまま `true`。
- bundle の置き場所の URL は `https://bundle.invalid/<記録の鍵>`、`siteId` は `BUNDLE_SITE_ID`。この URL へ通信してはならない。
- bundle を開いている間、偽の IVION のポートと 127.0.0.1 の外への通信は 0 件。手元の推論の部品(127.0.0.1 の推論のポート)への通信だけは許す。FT-5043 は変えない。
- bundle の行を消しても記録は消さない(詳細設計 §72.6.1)。bundle 版の `instanceRemoved` は作らない。
- コードのコメントと設計書は日本語で、設計書の節番号を指す(`詳細設計 §72.6.4`)。この手順の節は詳細設計 §72.10(Task 6 が書く)。コードのコメントは `詳細設計 §72.10` を指してよい。
- コミットのメッセージは日本語で `feat(site-vantage): …(統合の手順 6)` の形。末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- 試験の ID はタスクごとの範囲だけを使う: Task 1 は UT-9851〜UT-9869、Task 2 は UT-9870〜UT-9879・FT-5088〜FT-5089、Task 3 は UT-9880〜UT-9889・FT-5090〜FT-5091、Task 4 は UT-9890〜UT-9899・FT-5092〜FT-5093、Task 5 は UT-9900〜UT-9909・FT-5094〜FT-5095。Task 6 は REQ-1248 から、AC は今の最大の次から。
- 並べるタスク(2〜5)は、自分の「Files」に挙げたファイルだけを変える。`src/main/ipc.ts`・`src/main/ai/**`・`src/shared/bridge-api.ts`・`e2e/bundle-open.spec.ts`・`e2e/support/bundle.ts`・`docs/**` は Task 1・6 のもの。並べるタスクがそれらに直しが要ると分かったら、変えずに報告に書く。
- E2E は `node scripts/build.ts --production --test-hooks` の後に `xvfb-run -a npx playwright test <spec>`(`packages/app` で)。

## Review Focus

1. パノラマを含まない bundle・NVD で区画を開く → IVION でパノラマの無いサイトと同じく空の一覧・パノラマの段を飛ばす。誤りで止まらない(設計 §5.1)。各機能のタスクの E2E か単体試験で 1 件ずつ見る。
2. bundle を開いて機能を使った後で IVION のサイトへ切り替える(またはその逆) → 前のサイトの結果が出ない・混ざらない。置き場所が別の鍵であることを Task 1 の単体試験で、IVION へ戻したときに bundle の結果が出ないことを Task 5 の E2E で見る。
3. 同じ serial の bundle を別のパスから開く → 前の結果が出る(設計 §2.1)。Task 5 の E2E で見る。
4. 仕事(ラベル付け・メッシュ化など)の途中で bundle を閉じる → 仕事が止まり、次に開いたサイトへ結果が書かれない。各サービスは `siteClosed` で止める今の作りなので、Task 1 で `siteClose` が bundle でも全部の `siteClosed` を呼ぶことを単体試験で見る。
5. 重なりの整理が入のとき、AI・メッシュ・BIM が受け取る点 → 描かれていない負けの点を含まない(設計 §5.2)。Task 3 が描画側の点の集め方を確かめ、報告に書く(直しが要れば Task 3 の Files の中で直す。範囲の外なら報告)。

---

### Task 1: 土台 — bundle の置き場所の範囲、サービスへの知らせ、旗

**Files:**
- Modify: `packages/app/src/main/bundle/bundle-store.ts`(`bundleScopeUrl` を足す)
- Modify: `packages/app/src/main/ipc.ts`(`#openBundle`・`#emitSite`・`placementScope`)
- Modify: `packages/app/src/shared/bridge-api.ts`(`BUNDLE_CAPABILITIES`)
- Modify(要るときだけ): `packages/app/src/main/ai/**`
- Modify: `packages/app/e2e/bundle-open.spec.ts`(FT-5040 を新しい旗に合わせる)、`packages/app/e2e/support/bundle.ts`(通信の見張りの補助を足す)
- Test: `packages/app/test/main/bundle/backend-bundle.test.ts`、`packages/app/test/main/bundle/bundle-store.test.ts`、`packages/app/test/shared/bridge-api.test.ts`、旗で落ちる描画側の試験(`test/renderer/app/right-toolbar-layout.test.ts`・`test/shared/project-tree.test.ts`・`test/renderer/services/bundle-entry.test.ts` ほか)

**Interfaces:**
- Produces:
  - `bundleScopeUrl(recordKey: string): string`(`bundle-store.ts`)。`https://bundle.invalid/${recordKey}` を返す。
  - `Backend` が bundle を開いた後: `placementScope(handle)` が `{ instanceUrl: bundleScopeUrl(recordKey), siteId: BUNDLE_SITE_ID }` を返す。`ai`・`mesh`・`tiled`・`bim` の `siteOpened` が `source` に `BundleSession` を受け、`plates.siteOpened` が `instanceId: recordKey` と `source: BundleSession` を受ける。`viewer.siteOpened` は 1 回だけ、今と同じ値(`pinned: null, offline: false, disk: null`)。`onSiteChanged` の聞き手に `{ handle, scope }` が届く。
  - `e2e/support/bundle.ts` の `watchTraffic(a: AppHandle, forbiddenPorts: readonly number[]): Promise<TrafficWatch>`。`TrafficWatch.offenders(): Promise<string[]>` は、見張りを始めてからの、main の Node の通信(`http.client.request.start`・`net.client.socket`・`undici:request:create`)のうち宛先が 127.0.0.1・localhost でないもの、または宛先のポートが `forbiddenPorts` に入るもの、遮断の数の増え、レンダラの `app:|blob:|data:|devtools:` 以外の要求を、1 件ごとの文字列で返す。

- [ ] **Step 1: 落ちる試験を書く**(`backend-bundle.test.ts`)
  - UT-9851: bundle を開くと `placementScope(handle)` が `{ instanceUrl: 'https://bundle.invalid/' + bundleRecordKey(serial), siteId: BUNDLE_SITE_ID }`。
  - UT-9852: bundle を開くと、`ai`・`mesh`・`tiled`・`bim` の `siteOpened` が 1 回ずつ呼ばれ、`source` が開いた `BundleSession`、`scope` が UT-9851 と同じ。
  - UT-9853: bundle を開くと `plates.siteOpened` が `instanceId === bundleRecordKey(serial)` で呼ばれる。
  - UT-9854: bundle を開くと `viewer.siteOpened` は 1 回だけ、`pinned: null, offline: false, disk: null`。
  - UT-9855: bundle を開いて `siteClose()` すると、`ai`・`plates`・`mesh`・`tiled`・`bim`・`viewer` の `siteClosed` が 1 回ずつ呼ばれ、`placementScope` は `aborted`。
  - UT-9856: bundle の `siteOpen` の戻りの `capabilities` が新しい `BUNDLE_CAPABILITIES`。IVION のサイトの `placementScope` と各 `siteOpened` の引数は今と同じ(既存の試験が通ることでも見る)。
  - UT-9857: BIM の `siteName()` が bundle の行の名前を返す。
  - UT-9858: bundle を開いた後に IVION のサイトを開くと、`placementScope` が IVION のインスタンスの URL を返す(置き場所が混ざらない。Review Focus 2)。
- [ ] **Step 2: 落ちる試験を書く**(`bundle-store.test.ts`・`bridge-api.test.ts`)
  - UT-9859: `bundleScopeUrl(k)` が `https://bundle.invalid/${k}` で、`normalizeInstanceUrl(…, true)` が `ok` で同じ値を返す。
  - UT-9860: `BUNDLE_CAPABILITIES` が Global Constraints の値。
- [ ] **Step 3: 流して落ちることを見る** — `cd packages/app && npx vitest run test/main/bundle/backend-bundle.test.ts test/main/bundle/bundle-store.test.ts test/shared/bridge-api.test.ts`。
- [ ] **Step 4: 作る**(設計 §4.1・§4.2・§4.4)
  - `#openBundle` は `#scope` を置き、`viewer.siteOpened` を直接呼ぶのをやめて `#emitSite({ handle, scope })` を呼ぶ。
  - `#emitSite` の各サービスへの知らせは `this.#session` を `source` に渡す。ビューアの枝は `#bundle !== null` なら bundle の値を送り、そうでなければ今の枝。プレートの `instanceId` は `#recordKey`。
  - BIM の `siteName` は bundle なら bundle の行の名前。
  - `placementScope` の bundle の `unsupported` をやめる。
  - コメントの「AI・メッシュ・BIM・プレートと 3D モデルの聞き手には知らせない(§72.6.4)」などの古い説明を直す。
- [ ] **Step 5: AI のサービスが bundle のサイトで動くことを見る**
  - UT-9861: `AiService` に `BundleSession` の形の `source`(パノラマ 2 枚の `readApi('images')`、`probe`・`fetchTo` が `etag: null`)で `siteOpened` すると、`siteImages(handle)` がパノラマ 2 枚を返す。
  - UT-9862: 同じ `source` で点群の版(`cloudVersion`)が求まり、覚えのファイルに書かない(ETag が無いので。§15.8.3 の今の決まり)。
  - 落ちたら `src/main/ai/**` を直す。直したことは報告に書く。
- [ ] **Step 6: 旗で落ちる描画側の試験を直す** — `npx vitest run test/renderer test/shared` で落ちたものを、新しい旗の期待に直す(押せない区画が `poi` だけ、左は `poi`・`cache`、地理座標は押せない)。試験の ID は変えず、期待だけを直す。
- [ ] **Step 7: E2E の補助と FT-5040 を直す**
  - `watchTraffic` を `e2e/support/bundle.ts` に足す(Interfaces)。
  - FT-5040: 押せない右の区画を `['poi']` に、押せる区画に `models`・`library`・`aiLabel`・`plate`・`mesh`・`bim` を足す(`title` に理由が出ない)。試験名も合わせる。左と地理座標は今のまま。
- [ ] **Step 8: 流して通ることを見る**
  - `npx vitest run`(全体。既知の揺らぎは計画の末尾)と `npm run typecheck`。
  - `node scripts/build.ts --production --test-hooks && xvfb-run -a npx playwright test e2e/bundle-open.spec.ts`。FT-5035〜FT-5043 が通る。
- [ ] **Step 9: コミット** — `feat(site-vantage): bundle でも AI・メッシュ・BIM・プレート・3D モデルの区画を開けるようにする(統合の手順 6)`。

### Task 2: AI のラベル付けと BIM を bundle で確かめる

並べて進める(Task 3〜5 と同時)。

**Files:**
- Create: `packages/app/e2e/bundle-ai-bim.spec.ts`
- Modify(要るときだけ): `packages/app/src/main/bim/**`、`packages/app/src/renderer/app/ai-label*.ts`・`packages/app/src/renderer/services/ai-label.service.ts`・`label.service.ts`・`packages/app/src/renderer/app/bim/**`・`packages/app/src/renderer/services/bim.service.ts`・`packages/app/src/renderer/bim/**`
- Test: `packages/app/test/main/bim/**`(足すなら)

**Interfaces:**
- Consumes: Task 1 の `watchTraffic`、`launchWithBundle`・`pressBundleOpen`・`waitBundleOpened`(`e2e/support/bundle.ts`)、偽の推論(`e2e/fake-inference`、既存の `ai-label.spec.ts`・`bim.spec.ts` の起こし方)。

- [ ] **Step 1: 確かめる** — 設計 §5.4 の「旗を見ずに IVION を前提にしている所」を、AI のラベル付けと BIM の描画側・main 側(`src/main/bim/**`)で探す。見つけたものを報告に書く。
- [ ] **Step 2: E2E を書く**(`bundle-ai-bim.spec.ts`。今の `ai-label.spec.ts`・`bim.spec.ts` の流れを見本の bundle の上でなぞる)
  - FT-5088: 見本の bundle を開き、AI のラベル付けでラベルを 1 つ作って保存し、アプリを起こし直して同じ bundle を開くとラベルが一覧に残っている。動かしている間 `watchTraffic(a, [])` の `offenders()` が `[]`。
  - FT-5089: 見本の bundle を開き、BIM で 1 つの部材を当てはめて確定し、一覧に出る。`offenders()` が `[]`。
- [ ] **Step 3: 流す** — ビルドして `xvfb-run -a npx playwright test e2e/bundle-ai-bim.spec.ts`。落ちたら原因を Files の中で直し、範囲の外なら報告に書いて止まる(`DONE_WITH_CONCERNS`)。
- [ ] **Step 4: パノラマの無い bundle**(Review Focus 1) — パノラマを抜いた見本(`bundle-open.spec.ts` の FT-5037 の `omit` の作り方を見本に、パノラマのエントリを抜く)で AI のラベル付けの区画を開き、誤りが出ず空の一覧になることを FT-5088 の中か単体試験(UT-9870〜)で見る。
- [ ] **Step 5: 全体の単体試験と型検査** — `npx vitest run test/main/bim test/renderer` と `npm run typecheck`。
- [ ] **Step 6: コミット** — `test(site-vantage): bundle で AI のラベル付けと BIM が動くことを確かめる(統合の手順 6)`。

### Task 3: メッシュ化・タイル化メッシュを bundle で確かめる

並べて進める。

**Files:**
- Create: `packages/app/e2e/bundle-mesh.spec.ts`
- Modify(要るときだけ): `packages/app/src/main/mesh/**`、`packages/app/src/main/mesh-tiled/**`、`packages/app/src/renderer/services/mesh*.ts`、`packages/app/src/renderer/mesh/**`、`packages/app/src/renderer/mesh-tiled/**`
- Test: `packages/app/test/main/mesh/**`・`test/main/mesh-tiled/**`(足すなら)

**Interfaces:**
- Consumes: Task 2 と同じ補助。既存の `mesh.spec.ts`・`mesh-tiled.spec.ts` の起こし方。

- [ ] **Step 1: 確かめる** — 設計 §5.4 をメッシュ・タイル化メッシュで。加えて Review Focus 5: 重なりの整理が入のとき、メッシュ化に渡る点が負けの点を含まないか(描画側の点の集め方、`svOverlap` の扱い)。結果を報告に書く。負けの点が入っていて、直しが Files の中で済むなら直し、単体試験 UT-9880〜 を足す。
- [ ] **Step 2: E2E を書く**(`bundle-mesh.spec.ts`)
  - FT-5090: 見本の bundle を開いてメッシュ化を最後まで流し、メッシュが一覧に出て、起こし直して同じ bundle を開くと残っている。`offenders()` が `[]`。
  - FT-5091: 見本の bundle でタイル化メッシュを最後まで流し、出来上がる。`offenders()` が `[]`。
- [ ] **Step 3: 流す** — Task 2 の Step 3 と同じ。
- [ ] **Step 4: 全体の単体試験と型検査** — `npx vitest run test/main/mesh test/main/mesh-tiled test/renderer` と `npm run typecheck`。
- [ ] **Step 5: コミット** — `test(site-vantage): bundle でメッシュ化とタイル化メッシュが動くことを確かめる(統合の手順 6)`。

### Task 4: プレートを bundle で使えるようにする

並べて進める。

**Files:**
- Modify: `packages/app/src/main/plates/plate-paths.ts`
- Modify(要るときだけ): `packages/app/src/main/plates/**`、`packages/app/src/renderer/app/plate*.ts`、`packages/app/src/renderer/services/plate*.ts`
- Create: `packages/app/e2e/bundle-plate.spec.ts`
- Test: `packages/app/test/main/plates/plate-paths.test.ts`

**Interfaces:**
- Consumes: Task 1 の後、`plates.siteOpened` は `instanceId` に記録の鍵(`bundle-` + 小文字の 16 進 32 字)を受ける。`isBundleRecordKey` は `src/main/bundle/bundle-store.ts`。
- Produces: `isPlateInstanceId(v: unknown): v is string`(`plate-paths.ts`)。UUID か記録の鍵なら真。`instanceDbDir`・`siteDbPath`・`removedMarkPath`・`instanceIdOfMark` がこれで確かめる。`isPlateUuid` を他の所が使っていれば、意味が「UUID」のまま要る所だけ残す。

- [ ] **Step 1: 落ちる試験を書く**(`plate-paths.test.ts`)
  - UT-9890: `siteDbPath(u, 'bundle-' + '0'.repeat(32), 1)` が `ok(join(u, 'plates', 'db', 'bundle-000…', '1.sqlite'))`。
  - UT-9891: `instanceDbDir`・`removedMarkPath` も記録の鍵を受け、`instanceIdOfMark('bundle-…0.removed')` が鍵を返す。
  - UT-9892: `'bundle-'`+大文字の 16 進、31 字、`'bundle-../x'`、`'../bundle-…'` はどれも `invalidArgument`(`instanceIdOfMark` は null)。
- [ ] **Step 2: 流して落ちることを見る** — `npx vitest run test/main/plates/plate-paths.test.ts`。
- [ ] **Step 3: 作る** — 設計 §4.3。
- [ ] **Step 4: 確かめる** — 設計 §5.4 をプレートで(プレートの DB の meta が `instanceUrl` で照らす所など)。結果を報告に書く。
- [ ] **Step 5: E2E を書く**(`bundle-plate.spec.ts`。今の `pano-map.spec.ts` のプレートの起こし方を見本に)
  - FT-5092: 見本の bundle を開いてプレートの読み取りを流し、結果が一覧に出て、起こし直して同じ bundle を開くと残っている。`offenders()` が `[]`。
  - FT-5093: パノラマを抜いた見本の bundle でプレートの区画を開くと、誤りが出ず読み取りの対象が 0 件(Review Focus 1)。
- [ ] **Step 6: 流す** — ビルドして E2E、`npx vitest run test/main/plates test/renderer` と `npm run typecheck`。
- [ ] **Step 7: コミット** — `feat(site-vantage): プレートの置き場所が bundle の記録の鍵を受けるようにする(統合の手順 6)`。

### Task 5: 3D モデル・ライブラリ・簡易物理を bundle で確かめる

並べて進める。

**Files:**
- Create: `packages/app/e2e/bundle-model3d.spec.ts`
- Modify(要るときだけ): `packages/app/src/main/model3d/**`、`packages/app/src/main/physics-index-store.ts`、`packages/app/src/renderer/app/model3d/**`、`packages/app/src/renderer/services/model3d-*.ts`・`model-*.ts`・`library-catalog.service.ts`
- Test: `packages/app/test/main/model3d/**`(足すなら)

**Interfaces:**
- Consumes: Task 1 の `placementScope` が bundle で `{ instanceUrl: 'https://bundle.invalid/<鍵>', siteId: BUNDLE_SITE_ID }` を返す。既存の `model3d.spec.ts`・`model-physics.spec.ts` の起こし方。

- [ ] **Step 1: 確かめる** — 設計 §5.4 を 3D モデル・ライブラリ・簡易物理で(画面にインスタンスの URL を出す所、`instanceId` を UUID として扱う所など)。結果を報告に書く。
- [ ] **Step 2: E2E を書く**(`bundle-model3d.spec.ts`)
  - FT-5094: 見本の bundle を開いて 3D モデルを 1 つ置き、起こし直して同じ bundle を別のパス(同じ中身を別の名前で書いた写し)から開くと、置いたモデルが残っている(Review Focus 3)。`offenders()` が `[]`。
  - FT-5095: 見本の bundle で 3D モデルを置いた後、偽の IVION のサイトを開くとそのモデルが出ない。bundle へ戻すと出る(Review Focus 2)。簡易物理を入にして、置いたモデルが落ちて床で止まる。
- [ ] **Step 3: 流す** — ビルドして E2E、`npx vitest run test/main/model3d test/renderer` と `npm run typecheck`。
- [ ] **Step 4: コミット** — `test(site-vantage): bundle で 3D モデルの配置と簡易物理が動くことを確かめる(統合の手順 6)`。

### Task 6: 文書

Task 2〜5 を取り込んだ後。

**Files:**
- Modify: `docs/features/site-vantage/requirements*`(§3.78 の bundle の節)、`functional-design/bundle-source.md`(§72)、`detailed-design/bundle-source.md`(§72.1.3・§72.6.4・§72.7.6 と、新しい §72.10)、`test-unit/*.yml`(Task 1〜5 が足した UT)、`test-functional/bundle-source.yml`(FT-5040 の書き直しと FT-5088〜FT-5095)、`INDEX.md`(作り直す)
- Modify: `docs/integration-plan.md`(§3 に手順 6 の行、§4 に記録、§6 の「次」)、`docs/integration-step6-design.md`(状態と、実装で変わったこと)

- [ ] **Step 1: 詳細設計 §72.10「IVION にしか無かった機能を bundle で使う」を書く** — 設計 §4 の作り、置き場所の URL、通信の決まり(推論の部品だけ許す)、§5 の気を付ける所と、Task 2〜5 の報告の結果。§72.1.3・§72.6.4・§72.7.6 の「bundle では使えない」の並びを POI・キャッシュ・地理座標だけに直し、§72.10 を指す。
- [ ] **Step 2: 要件と機能設計** — 要件に REQ(REQ-1248 から)と AC を足す。機能設計 §72 に bundle で使える機能の並びを書く。
- [ ] **Step 3: 試験の一覧** — Task 1〜5 の UT・FT を yml に足し、FT-5040 の行を書き直す。
- [ ] **Step 4: INDEX を作り直す** — `python3 /home/dev/.claude/plugins/cache/rvc-dev-model/rvc-dev-model/0.2.56/scripts/build_doc_index.py docs/features/site-vantage`。
- [ ] **Step 5: integration-plan** — §3 に手順 6 の行(済み・日付・設計・計画・ブランチ `integration-step6`)、§4 に記録(何を足したか、試験の結果、作る人が決めたこと)、§6 の「次」の (2) を済みにし、POI・地理座標を残りに書く。
- [ ] **Step 6: 参照の点検** — 書き換えた節番号を指すコードのコメント・設計書の参照が切れていないことを grep で見る。
- [ ] **Step 7: コミット** — `docs(site-vantage): bundle で使える機能の設計書と計画書を直す(統合の手順 6)`。

## 既知の揺らぎ(落ちても単独で通れば先へ進む)

単体試験: UT-2046 b、UT-2477 d、UT-1906、UT-1902、UT-41、UT-1311 b、UT-18 b/c、UT-477、UT-9293。E2E: `docs/e2e-known-failures.md` の一覧。

## 設計との対応

| 設計 | タスク |
|---|---|
| §4.1 置き場所の範囲 | 1 |
| §4.2 Backend のつなぎ | 1 |
| §4.3 プレートの置き場所 | 4 |
| §4.4 旗 | 1 |
| §5.1 パノラマの無い bundle | 2・4 |
| §5.2 重なりの整理 | 3 |
| §5.3 点群の版の覚え | 1(UT-9862) |
| §5.4 IVION を前提にしている所 | 2〜5 |
| §6 確かめ方 | 1〜5 |
| §7 進め方 | 全部 |
