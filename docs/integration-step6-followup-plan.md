# 統合の手順 6 の残りの直し — 計画

**設計:** [integration-step6-followup-design.md](integration-step6-followup-design.md)

## Global Constraints

- 作業は `packages/app`。型検査 `npm run typecheck`、単体試験 `npx vitest run <ファイル>`(`packages/app` で流す)。
- 設計書(`docs/features/site-vantage/`)とコードのコメントは日本語。コメントは設計書の節番号を指す。節を足したら参照を直す。
- コミットは日本語で `fix(site-vantage): …(統合の手順 6)` の形。最後の行は `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- `git add -A`・`git stash`・`git clean` を使わない。`packages/app/inference/`・`temp/` に触れない。
- 試験の ID の範囲: Task 1 は UT-9910〜9919、Task 2 は UT-9920〜9929、Task 3 は UT-9930〜9939、Task 4 は UT-9940〜9949 と FT-5096〜5099。単体試験の仕様は `docs/features/site-vantage/test-unit/bundle-source-2.yml`(Task 2 は簡易物理の yml でもよい)、機能試験は `test-functional/bundle-source.yml`。
- IVION のサイトでの動きを変えない(Task 2 の鍵の形の変更で IVION の索引が一度作り直しになるのは許す)。

## Review Focus

- 同じ bundle を開き直すと版が同じで、zip を置き換えると版が変わること。
- 版が null のとき(`stat` の失敗。NVD は bundle と同じく版を持つ)に今までの動き(作り直し)へ戻ること。
- 重なりの整理を切→入→切にしたとき、索引の鍵が替わり、切に戻すと最初の索引が使われる(鍵が同じになる)こと。
- 判定の取り直しをやめた後も、実行の初めに判定が null なら何も除かないこと。

### Task 1: bundle の点群の版と ETag

設計 §3.1。`src/main/ipc.ts`(`#openBundle`)、`src/main/bundle/bundle-session.ts`、その単体試験。詳細設計 `bundle-source-2.md` の §72.10.5 の「点群の版」「簡易物理の索引」と、§72.5.3(`datasetVersionOf`・`etag` の書き方)を直す。E2E は書かない(Task 4)。

### Task 2: 簡易物理の索引から負けの点を除く

設計 §3.2。`src/renderer/physics/**`、`src/shared/model-physics.ts`(鍵の形・`PHYSICS_INDEX_FORMAT` を 4)、`src/renderer/app.config.ts` の簡易物理の工場のつなぎ、その単体試験。詳細設計 §65.5 の鍵の節、§72.10.5、`overlap.md` §74.4.4 を直す。

### Task 3: M5・M6

設計 §3.3。`src/renderer/ai/ai-run.ts`・`bim/bim-run.ts`・`mesh/mesh-run.ts`・`plates/plate-run.ts`、その単体試験。詳細設計 §72.10.5 の重なりの整理の段落に「判定は実行の初めに 1 回取る」を足す。

### Task 4: 試験の直し(Task 1〜3 をまとめた後)

設計 §3.4。`packages/app/e2e/**`、`test/main/backend-bundle.test.ts` ほか。M7〜M11、UT-9856・UT-9858。加えて FT-5097: bundle で簡易物理の索引を作り、アプリを閉じて開き直し、同じ bundle で索引が作り直されずに読まれること(IVION の FT-4701 の見方に合わせる)。
