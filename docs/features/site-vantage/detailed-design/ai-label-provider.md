<!-- detailed-design.md の分割パーツ(15. パノラマの物の切り出しと点群のラベル付けのうち 15.17。推論の口)。§15〜§15.5 は ai-label.md、§15.6〜§15.16 は ai-label-run.md。目次: ../detailed-design.md -->

### 15.17. 推論の口

上位は機能設計 §14.16([`functional-design/ai-label-provider.md`](../functional-design/ai-label-provider.md))で、境界・操作・失敗の種別の振る舞いはそちらが正。ここには型と、local の写しと、アプリの側の使い方を書く。

#### 15.17.1. ファイルと依存の向き

| ファイル | 責務(持たないもの) |
|---|---|
| `src/main/ai/provider/inference-provider.ts` | 口の型 `InferenceProvider` と、要求・能力・状態・結果・失敗の種別の型、要求の種類の列挙 `REQUEST_KINDS`、失敗の種別の列挙 `FAILURE_KINDS`、能力に対する要求の確かめ `checkRequest`。実装を持たない |
| `src/main/ai/provider/provider-registry.ts` | 実装の表 `PROVIDERS`(種類 → 作り方)と、設定の種類から 1 つを作る `createProvider`。今の行は `local` だけ |
| `src/main/ai/provider/local-provider.ts` | `LocalProvider`。`InferenceProcess`・`InferenceClient`・`ai-judge.ts`・調べを使って口を実装し、ジョブの控えを持つ(§15.17.4)。導入・token の管理 `LocalAdmin` も返す |

- 依存の向き: アプリの側(`ai-service.ts`・`pano-source.ts`・`pano-worker.ts` と `pano-protocol.ts`・幾何と結合のファイル・`cloud-version.ts`・`label-repository.ts`・`src/shared/`・`src/renderer/`)は `inference-provider.ts` の型だけを import する。`provider-registry.ts` を import してよいのは `main/main.ts` の配線だけとする。
- local の部品(`local-provider.ts`・`inference-process.ts`・`inference-client.ts`・`hmac.ts`・`frames.ts`・`listen-check.ts`・`wsl.ts`・`install-job.ts`・`install-check.ts`・`inference-record.ts`・`inference-paths.ts`・`manifest.ts`・`hf-token-store.ts`・`ai-judge.ts`)をアプリの側から import しない。単体試験が原文の import を読んで確かめる。

#### 15.17.2. 型

`InferenceProvider`:

| メンバ | 形 | 備考 |
|---|---|---|
| `kind` | `ProviderKind`(今は `'local'`) | `AiStatus.provider` に写す |
| `capabilities(preferredTier)` | `(TierSetting) => Promise<Capabilities>` | `TierSetting` は `'auto'` か段の番号 |
| `state()`・`onState(listener)` | `ProviderState` を返す・変化を知らせる | 解除の関数を返す |
| `submit(request)` | `(JobRequest) => Promise<{jobId: string}>` | 同じ `requestId` には同じ `jobId` を返す |
| `onJob(listener)` | `JobEvent` を知らせる | 解除の関数を返す |
| `status(jobId)` | `Promise<JobStatus>` | 知らない ID は `{state: 'unknown'}` |
| `cancel(jobId)` | `Promise<void>` | 受けた時点で解ける |
| `result(jobId)` | `Promise<JobResult>` | 済み・失敗のジョブにだけ。受け取ったら控えを消す |
| `rest(reason)` | `('idle' \| 'quit' \| 'tierChange' \| 'recordReload') => Promise<void>` | 機能設計 §14.16.2 の休ませる |

| 型 | 中身 |
|---|---|
| `RequestKind` | `REQUEST_KINDS = ['segment', 'translate'] as const` の要素。種類を足すときはこの列挙に足す(機能設計 §14.16.6) |
| `JobRequest` | `{requestId, kind, tier, payload}`。`requestId` は `crypto.randomUUID()` の小文字の UUID。`payload` は種類ごとの判別の共用体: `segment` は `{method, text, threshold, faceSize, faces: {face, rgb}[]}`(`rgb` は 1,008 × 1,008 × 3 バイトの `Uint8Array`)、`translate` は `{text}` |
| `Capabilities` | `{available, reasons, requestKinds, methods, tiers, autoTier, tier, tierFallback, models: {id, revision, licenseName}[], precision, limits: {faceSizeMax, facesPerJobMax, wordMax, sentenceMax}, notices, languages: {word: string[], sentence: string[], translateFrom: string[]}, place}`。`languages` は BCP 47 の言語の列で、`'*'` は問わない。`place` は担い手の表示で、local は `{form, gpu: {name, totalMiB, freeMiB}}`。`notices` は知らせの理由のコード(使えるが注意の要るもの。local は §15.5.5 の `samSlow`) |
| `ProviderState` | `{state, stage}`。`state` は `unavailable`・`stopped`・`preparing`・`idle`・`busy`・`stopping`・`failed`、`stage` は `preparing` のときだけ `starting`・`verifying`・`loading`・`connecting` |
| `JobEvent` | `{jobId, state, done, total}`。`state` は `queued`・`running`・`done`・`failed`・`cancelled` |
| `JobStatus` | `JobEvent` の `jobId` を除いたもの、または `{state: 'unknown'}` |
| `JobResult` | 成功は `{ok: true, kind, value}`。`segment` の `value` は `{faces: {face, status, objects: {score, box?, mask}[], boxesInvalid, boxesOverLimit}[], tier, precision, models}`(`status` は `ok`・`badFormat`・`timeout`・`modelFailed`、`mask` は 127,008 バイトの 1 ビットの格子)、`translate` は `{phrase}`。失敗は `{ok: false, failure: FailureKind, reason?, retryAfterMs?}` |
| `FailureKind` | `FAILURE_KINDS = ['cancelled', 'unavailable', 'badResponse', 'resource', 'authRequired', 'rateLimited', 'quotaExceeded']`。`reason` は §15.9.2 の理由のコードで、実装が細かい理由を添えるときだけ |

- プレートの読み取り(§16.4.1)で、`REQUEST_KINDS` に `plateDetect`・`readText`、`Capabilities` に `readers`(使える読み手 `vlm`・`ocr` の列)と `lanes`(通り道ごとに同時に投入してよい数 `{gpu: 1, cpu: n}`。`cpu` は `meshBuild` を持てば `concurrentMax`、無ければ 1)、`limits` に `readTextLongSideMax`、関数 `laneOf(request)`(要求の通り道 `gpu`・`cpu`。`readText` の `ocr` と面張りの `meshBuild`・`meshLod` が `cpu`)を足す。形と決めごとは §16.4.1 が正で、メッシュ化の種類・入力の操作・席の数は §17.3.3 が足す。
- 型にパス・ポート・pid・鍵・資格情報・GPU の番号を持たせない。`place` は表示のための値だけとする。
- `checkRequest(capabilities, request)`: 種類が `requestKinds` に無い、方式が `methods` に無い、`faceSize` が `faceSizeMax` を超える、面の数が `facesPerJobMax` を超える、指示が上限を超える、のどれかで理由を返す。`AiService` は投入の前にこれを通す。

#### 15.17.3. アプリの側の使い方(`AiService`)

- 作り方: `main.ts` が設定の `aiLabel.provider` を読んで `createProvider` で 1 つ作り、`AiService` に `InferenceProvider` と、在れば `LocalAdmin` を渡す。`AiService` は `kind` で分岐しない。`LocalAdmin` が無い実装では `ai:install` 系の口が `unsupported` を返す(今は起きない)。
- `AiStatus`: 能力の問い合わせの結果(`judgement`・`reasons`・`modes`・`tiers`・`autoTier`・`tier`・`tierFallback`・`models`・`precision`・`form`・`gpu`)と、`state()`(`process`)と、`LocalAdmin` の値(`installed`・`version`・`tokenSaved`・`job`)から合成する(§15.9.1)。能力は §15.5.5 の調べの時期と、`onState` の変化と、設定の段の変更で問い直す。
- `ai:prepare`: 能力の `requestKinds` に `translate` があり、語が ASCII の印字できる文字以外を含むときだけ `translate` を投入する。無ければ `noTier` で拒む。
- `ai:segment-pano`: 面 6 枚を `facesPerJobMax` ごとの組に分け、組ごとに新しい `requestId` で投入し、`onJob` の `done`・`failed`・`cancelled` を待って `result` を受け、面の番号でまとめる。組は順に投入し、同時に 1 つとする。結果の形(面の数・`faceSize`・塊の長さ)を確かめ、合わなければ `responseShape` で飛ばす。
- 失敗の種別から理由のコードへの写し(`reason` があればそれを使う):

| `FailureKind`・面の `status` | `Result` | 理由のコード |
|---|---|---|
| 面の `badFormat`・`timeout`・`modelFailed` | `skipped` | `faceFormat`・`faceTimeout`・`faceModel` |
| `cancelled` | `aborted` | |
| `unavailable` | `inference` | `inferenceDown`(local は `startFailed`・`wslNetwork`・`portConflict` を添える。remote は `providerUnavailable`) |
| `badResponse` | `inference` | `inferenceResponse` |
| `resource` | `inference` | `gpuMemory` |
| `authRequired`・`rateLimited`・`quotaExceeded` | `inference` | `providerAuth`・`providerRateLimit`・`providerQuota` |

- 取り消し: `ai:cancel` は `.nvr` の取得を切り、未完のジョブに `cancel` を呼んだ時点で返す。その後の `onJob` と `result` は世代で捨てる。
- 休ませ: 10 分の無操作・アプリの終了・段の変更・記録の読み直しで `rest` を呼ぶ。`busy` の間の段の変更と記録の読み直しは実行の後に呼ぶ(§15.3.1)。

#### 15.17.4. local の写し(`LocalProvider`)

| 口 | local の中 |
|---|---|
| `capabilities` | §15.5.5 の調べと `ai-judge.ts` の判定を返す。`requestKinds` は `segment` と、文の指示が使えるときの `translate`。`limits` は `faceSizeMax` 1,008・`facesPerJobMax` 6・`wordMax` 64・`sentenceMax` 500、`languages` は `word: ['en']`・`sentence: ['*']`・`translateFrom: ['*']` |
| `state`・`onState` | `InferenceState`(§15.3.1)を写す: `stopped` → `stopped`、`starting` → `preparing`/`starting`、`hello` → `preparing`/`verifying`、`loading` → `preparing`/`loading`、`idle` → `idle`、`busy`・`cancelling` → `busy`、`stopping` → `stopping`、`failed` → `failed`。判定が使えないときは `unavailable` |
| `submit` | 控え `Map<requestId, Job>` に同じ ID があればその `jobId` を返す。無ければ `jobId` を `requestId` と同じ値にし、HTTP の要求 ID(正の安全な整数。§15.2.1)を通し番号で振って控え、ジョブを待ち行列に入れる。ジョブは 1 つずつ順に、`ensureReady(tier)`(段が違えば止めて起動し直す)→ `POST /v1/segment` か `POST /v1/translate` で行う |
| `onJob`・`status` | 待ち行列に入れた・送った・応答を受けた・取り消したときに知らせる。`done` は応答の面の数(1 要求なので 0 か全数) |
| `cancel` | 待ち行列のジョブは外して `cancelled`。送ったジョブは `POST /v1/cancel`(HTTP の要求 ID)を送り、§15.3.3 の取り消しの期限に任せる |
| `result` | 下の写しで `JobResult` にする |
| `rest` | `idle`・`quit` は §15.3.3 の停止の順、`tierChange`・`recordReload` は §15.3.1 の止め方 |

| HTTP と状態 | `JobResult` |
|---|---|
| 200 | 成功。面の `status` はそのまま |
| 503 `loading` | 結果にせず、読み込みを待って送り直す |
| 503 `gpuMemory` | `resource` |
| 503 `cancelled` | `cancelled` |
| 503 `modelFailed`・クライアントの時間切れ | 全部の面を `modelFailed`・`timeout` にした成功(そのパノラマを飛ばす) |
| 400・409・署名の無い応答・署名や形の不正 | `badResponse`(推論の部品を `failed` にする) |
| 子の終わり・健康確認の途絶・起動の失敗 | `unavailable`。`reason` に `inferenceDown`・`startFailed`・`wslNetwork`・`portConflict` |

- 控えは `result` を受けたら消し、取り消したジョブは 60 秒で消す。推論の部品が `failed` になったら、未完のジョブを全部 `unavailable` にする。
- local は `authRequired`・`rateLimited`・`quotaExceeded` を返さない。

#### 15.17.5. 実装を足すとき

1. `ProviderKind` に種類を足し、`InferenceProvider` を満たす実装を `src/main/ai/provider/` に置く。
2. `provider-registry.ts` の `PROVIDERS` に 1 行足す。
3. `settings-store.ts` の `aiLabel.provider` の受ける値に足す(§15.9.3)。

`ai-service.ts`・幾何・写し・保存・renderer は変えない。remote の HTTP の API・TLS・資格情報の保管は remote を足すタスクで設計する(機能設計 §14.16.5)。要求の種類を足すときは `REQUEST_KINDS` と `payload` の共用体と結果の `value` に足し、既存の種類の形を変えない。
