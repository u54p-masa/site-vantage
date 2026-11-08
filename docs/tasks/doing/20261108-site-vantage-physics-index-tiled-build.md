---
id: 20261108-site-vantage-physics-index-tiled-build
type: feature-modify
title: SiteVantage — 簡易物理の索引をタイル単位で構築し、キャッシュを塊に分けて読み書きして、v 1 cm・100 m 四方の箱でもビットマップの索引を作れるようにする
feature: site-vantage
target: site-vantage/(renderer の physics/index-run.ts・index-build.ts・physics-protocol.ts・index-cache.ts、main の physics-index-store.ts・ipc、shared の bridge-api.ts・model-physics.ts、設計書 §65.4・§65.5・§65.10・§65.13、単体試験 UT-7078 以降、E2E FT-4791 以降)
status: doing
created: 2026-11-08
issue: "2026-11-08 のユーザーとの壁打ち(「1 cm で 100 m 位やりたい」→ 密なビットマップは構築中の数える配列 約 6 GB・索引 約 800 MB で、壁は構築中のメモリ →「構築の時間が十分あれば索引をストレージに置けばいい?」→ 推奨の順「タイル単位の構築 + 塊に分けた丸ごと読み」を先に、「先読みの窓」「2 段の疎な構造」は後から)。ユーザー指示「推奨の順で進めて」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 簡易物理の索引をタイル単位で構築し、キャッシュを塊で読み書きする

## 1. やりたいこと

[20261108-site-vantage-physics-index-bitmap](../done/20261108-site-vantage-physics-index-bitmap.md) で足したビットマップの索引(詳細設計 §65.3〜§65.5、`detailed-design/model-physics-index.md`)は、v = 1 cm で 100 m × 100 m × 3 m の箱(表面 約 25,000 m²)だと出来上がりが約 800 MB、構築中の数える配列(1 B/ボクセル)が約 6 GB になり、数える配列の上限 1 GiB と索引の上限 128 MiB の両方で作れない。

量を分けると、本当の壁は構築中の数える配列で、出来上がりの 800 MB はレンダラのメモリに持てる(1〜2 GB まで)。そこで、

- **構築をタイル単位にする**: 範囲を一辺 10 m 程度のタイルに切り、タイルと交わるノードだけを読んで数え、タイルのブロックを索引へ書き出してから次のタイルへ進む。数える配列はタイル 1 つ分(数十 MB)しか要らない。
- **キャッシュを塊に分けて読み書きする**: 索引のバイト列を 32 MiB 程度の塊で main と受け渡し、索引の上限を 1 GiB に上げる。丸ごと読む時間は NVMe で 1 秒以下、HDD でも 10 秒程度。

判定(contact / sweep / drop)と索引の形(§65.3)は変えない。「先読みの窓」(モデルの周りだけ常駐)と「2 段の疎な構造」(200 MB)は後の段とし、このタスクでは行わない。

## 2. 決定事項(オーケストレータの決定。interactive: false。ユーザーへは壁打ちで 3 つの量・タイル構築・塊の読み書き・先読みの窓の順を示し「推奨の順で進めて」の指示を受けた)

### 2.1. タイル単位の構築(詳細設計 §65.4)

- タイルは索引の座標 I の軸に沿った立方体で、一辺は `PHYSICS_TILE_M`(10 m)をセルの一辺の整数倍に丸めた値(`cell × round(PHYSICS_TILE_M / cell)`。`points` は 25 cm で 10 m、`bitmap` の v 1 cm は 25 cm で 10 m、v 3 cm は 27 cm で 9.99 m)。範囲(広げた有向の箱)の I での外接箱を、格子の原点からタイルの一辺で切る(x・y・z とも)。セルの境に揃うので、1 つのボクセル・1 つのセルは必ず 1 つのタイルに入る(タイルの境は半開区間 [lo, hi) で、境の点を 2 度数えない)。
- タイルごとに、`FullResReader` を「ノードの箱がタイルの箱と範囲(有向の箱)の両方と交わる」`NodeFilter` で作って読み、worker へ `tileBegin(タイルの番号・箱)` → `node`(複数)→ `tileEnd` の順で流す。ノードはタイルの外の点も含むので、worker はタイルの箱の外の点を捨てる(範囲の外・スペースクリアの中を捨てる判定の前に置く)。タイルの境をまたぐノードは複数のタイルで読まれる(読む量が 1〜2 割増える。ノードの箱と交わらないタイルは読まない)。
- worker の溜め先はタイルごとに作って `tileEnd` で片付ける: `bitmap` はタイルのセルごとの数える配列を `tileEnd` でビットに落として索引の `bits` に足し(`cellBlock` に番号を書く)、配列を手放す。`points` は `VoxelAccumulator` をタイルごとに作り、`tileEnd` で代表点を得て全体の配列に足す。全体の `finish` で `points` はセルの番号で数え上げの並べ替え(今の `sortIntoCells`。一時に positions の写しがもう 1 本要る。4,194,304 点 × 12 B = 48 MB で問題ない)、`bitmap` は何もしない(`cellBlock` が対応を持つので順に依らない)。
- 上限: `bitmap` の数える配列はタイル 1 つ分なので `PHYSICS_VOXEL_TABLE_LIMIT_BYTES`(1 GiB)に実質当たらなくなる(タイルの中が全部占有でも 10 m 四方・25 cm のセル 64,000 個 × 15,625 B = 1 GB。当たったら今までどおり `memory`)。出来上がりの索引は `PHYSICS_INDEX_MAX_BYTES` を **128 MiB → 1 GiB** に上げ、超えたら `tooLarge`(文言の数字も 1 GiB に)。`points` の点の数の上限 4,194,304 は変えない(代表点の方式は部屋 1 つ向けのまま。大きな箱はビットマップで)。
- 進み具合: 状態行の構築中は「タイル i / n」を段階に添える(`IndexRunProgress` に `tile: {done, total}` を足す。% は全タイルを通した点の数の見積りで出す)。中止はタイルの間でもノードの途中でも効く(今の `AbortSignal` と `cancel`)。
- 一度に 1 つのタイルしか読まない(並列にしない。読み取りの予算と worker のメモリを増やさないため)。構築の時間は 100 m 四方の全解像度で数分〜10 分の見込み(キャッシュがあれば 2 回目以降は読むだけ)。この見込みは要件 §4.65 の非機能に書く。

### 2.2. キャッシュの塊の読み書き(詳細設計 §65.5)

- IPC を塊の形に替える。`physics:index-open(handle, key)` → 一致するファイルの本体のバイト数(無い・鍵が違う・壊れていれば null)、`physics:index-read(handle, offset, length)` → その範囲の `ArrayBuffer`(開いていなければ `invalidArgument`)、`physics:index-put-begin(handle, key, bytes)` → 一時のファイルを作る、`physics:index-put-chunk(handle, offset, chunk)` → 書く、`physics:index-put-end(handle)` → 名前を替えて置き換える(`-begin` の後に `-end` が来ないまま次の `-begin`・サイトを閉じる・アプリ終了が来たら一時のファイルを消す)。`physics:index-delete` は今のまま。今の `index-get` / `index-put` は消す(呼び手は renderer の `index-cache.ts` だけ)。
- 塊の大きさは `PHYSICS_INDEX_CHUNK_BYTES`(32 MiB)。`index-read` / `-put-chunk` が受ける 1 回の長さの上限も同じ(`shared/model-physics.ts` の検証)。索引全体の上限は `PHYSICS_INDEX_MAX_BYTES`(1 GiB)で `-put-begin` の `bytes` を検証する。
- renderer(`index-cache.ts`): 読むときは `-open` でバイト数を得て `ArrayBuffer` を確保し、`-read` を順に呼んで詰め、`decodeIndex` する(途中で null・例外なら「無い」として作り直す。壊れたファイルは main が消す)。書くときは `encodeIndex` のバイト列を塊に切って `-put-begin` → `-put-chunk` × n → `-put-end`(待たない。失敗したら黙って止める。今と同じく知らせない)。
- `encodeIndex` / `decodeIndex` の本体の並び(§65.5.5)と鍵は変えない(形式の版 2 のまま)。
- main の置き場(`physics-index-store.ts`): ファイルの形は今のまま(識別・版・鍵・本体)。`open` で鍵を照合して本体の先頭の位置とバイト数を控え、`read` は `fs.read` で範囲を読む。`put` は一時のファイルに書き、`end` で名前を替える。全体の上限(2 GiB)と古いものから消す規則は今のまま(1 GiB の索引 2 つで上限に当たる。§65.13 に書く)。

### 2.3. 変えないもの

- 索引の形(§65.3)・問い合わせの 3 つの口・判定(§65.6〜§65.11)・設定の項目(新しい設定は無い)・鍵と形式の版・`points` の点の数の上限・区画の見た目(状態行の構築中の段階に「タイル i / n」が足されるだけ)。
- 先読みの窓(モデルの周りだけ常駐)・2 段の疎な構造は後のタスク。

### 2.4. 試験

- 単体試験(`test-unit/model-physics-3.yml` の予備 UT-7078〜UT-7099): タイルの切り方(一辺の丸め・範囲の外接箱の分割・半開区間)、`NodeFilter`(タイルと範囲の両方と交わる)、worker の `tileBegin` / `node` / `tileEnd`(タイルの外の点を捨てる・溜め先の片付け・`bitmap` の `cellBlock` と `bits` の追記・`points` の全体の並べ替え)、タイル構築の結果が 1 タイルの構築と等しいこと(同じ点群を 1 タイルと複数タイルで作って `cellBlock`・`bits`・`count` / `cellStart`・`positions` が一致。両方式)、進み具合の `tile`、タイルの途中・間の中止、`tooLarge` の 1 GiB、キャッシュの塊の読み書き(`-open` / `-read` の順と範囲・`-put-begin/chunk/end`・途中の失敗・`-end` の無い一時のファイルの片付け・塊の長さの検証・1 GiB の検証)、main の置き場の `open` / `read` / `put` と IPC の登録。
- 機能試験(`test-functional/model-physics-mode.yml` の予備 FT-4791〜FT-4799): 偽 IVION のドールハウス棟では 100 m の箱を作れないので、**試験の口でタイルの一辺と塊の大きさを小さくして**タイル・塊の経路を通す。(1) タイルの一辺を 3 m にして構築した索引のボクセル数・方式がタイル無しと同じ(FT-4781 の 86,801)で、構築中の状態行に「タイル i / n」が出る。(2) 塊の大きさを 1 MiB にして構築・保存し、開き直すと作り直さずに構築済みになる(塊の読み)。(3) 代表点の方式でも同じ(点の数が n0 と同じ)。試験の口は `__siteVantageTestRenderer.physicsTuning({tile?, chunk?})` のような 1 つの口(`shared/test-probe.ts`。test-hooks ビルドだけで効く)。
- 100 m 級の実物は利用者の現場で確かめる(要件 §4.65 に見込みの時間を書き、既知の制約に残す)。
- 総合試験仕様・Codex レビューは SiteVantage の試験の順の指示に従って省く(要件層の変更は非機能の数値と上限の文言)。実物レビューは行わない(2026-11-08 ユーザー指示「実物レビュー不要で可能な限り推奨で最後まで進めて」)。

## 3. フェーズ(impl-first。上から順に。完了したら [x])

- [ ] 1. 要件 §3.65(REQ-1025 の上限 1 GiB・REQ-1031)・§4.65(構築の時間と索引の大きさ)・§6.65 → 機能設計 §65.4(状態行の段階)・§65.5.3(タイル単位の流れ)・§65.9.2(塊の読み書き)・§65.10(上限)・§65.13 → 詳細設計 §65.2(定数)・§65.4(タイル)・§65.5(塊の IPC・置き場)・§65.12.1(進み具合)・§65.14・§65.18・§65.19 → 単体試験仕様(§2.4)
- [ ] 2. 実装(`index-run.ts`・`index-build.ts`・`physics-protocol.ts`・`index-cache.ts`・`physics-constants.ts`・`shared/{model-physics,bridge-api,test-probe}.ts`・main の `physics-index-store.ts`・ipc・preload・`model-physics.service.ts`(進み具合)・区画の状態行・辞書・試験の口)→ 単体試験(対象 + 簡易物理の回帰)
- [ ] 3. 機能試験仕様(FT-4791〜)→ E2E(新規 + FT-4781〜FT-4790・FT-4700〜FT-4709 の回帰)→ デバッグ
- [ ] 4. 完了処理(チェック群・README/INDEX・タスクを done へ)

## 4. 記録

### 4.1. 方針(2026-11-08、オーケストレータの決定)

- 推奨の順の第 1 段(§1)。判定のコードは変えない。
- 総合試験仕様・Codex レビュー・実物レビューは省く(§2.4)。

### 4.2. 実施記録

(フェーズごとに追記)
