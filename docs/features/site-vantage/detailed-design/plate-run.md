<!-- detailed-design.md の分割パーツ(16. パノラマのプレートの読み取りとデータベース化のうち 16.8〜16.18。保存・IPC・CSV・画面の部品・実行の段取り・試験の口・単体試験の対象)。§16〜§16.7 は plate.md。目次: ../detailed-design.md -->

### 16.8. 保存(SQLite)

#### 16.8.1. 置き場と部品

- ファイル: `userData/plates/db/<インスタンスの ID>/<サイト ID>.sqlite`(と `-wal`・`-shm`)。インスタンスの ID は `instance-store.ts` の UUID、サイト ID は安全な非負の整数の 10 進だけを受け、他はパスに使わない(`plate-paths.ts`)。
- 部品: Node の組み込みの `node:sqlite`(`DatabaseSync`)を使う。`site-vantage/package.json` の Electron 44.7.2 は Node 24.21.0・SQLite 3.53.4 を持ち、`node:sqlite` をフラグなしで、実験の警告を出さずに、main と worker thread の両方で読める。WAL・JSON の関数・BLOB・`VACUUM INTO` も使える。使う口は `DatabaseSync`・`prepare` と文の `run`・`get`・`all`・`iterate`・`exec`・`enableDefensive` に限り、`plate-db-core.ts` の外から import しない(better-sqlite3 へ替えるときに直すのはこのファイルだけになる。§16.15)。
- 開き方: `new DatabaseSync(path, {enableForeignKeyConstraints: true})` の後に `journal_mode=WAL`・`synchronous=NORMAL`・`temp_store=MEMORY`・`enableDefensive(true)`。接続はサイトを開いている間の 1 本だけで、`site:close`・別のサイトの `site:open`・インスタンスの削除で `wal_checkpoint(TRUNCATE)` の後に閉じる。
- ファイルが無ければ、最初の書き込み(`plates:commit`)で作る。読むだけの口(`plates:query` など)はファイルが無ければ空の結果を返し、ファイルを作らない。
- インスタンスの削除: worker の `dropInstance` がそのインスタンスのフォルダの接続を閉じ、その後に `PlateStore`(main の主スレッド)が削除の印 `userData/plates/db/<ID>.removed` を置いてフォルダごと消す。消せなかったフォルダは次の起動で `PlateStore` が消す。
- 開いていないサイトへの要求(取り回し番号が今の開いたサイトのものでない)は `aborted`。

#### 16.8.2. 表と索引

形の版 1 の DDL。正は `plate-schema.ts` で、ここには契約(列の意味と制約)を示す。

```sql
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
-- key: instanceUrl・siteId・createdAt(形の版は PRAGMA user_version)
CREATE TABLE group_snapshot (
  id INTEGER PRIMARY KEY, group_id TEXT NOT NULL, rev INTEGER NOT NULL,
  name TEXT NOT NULL, color INTEGER NOT NULL, def TEXT NOT NULL,      -- def は GroupDef の JSON
  UNIQUE (group_id, rev)) STRICT;
CREATE TABLE run (
  id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT NOT NULL,
  ending TEXT NOT NULL CHECK (ending IN ('done', 'early')),
  snapshots TEXT NOT NULL, target_count INTEGER NOT NULL, searched_count INTEGER NOT NULL,
  models TEXT NOT NULL, tier INTEGER, precision TEXT, form TEXT, conditions TEXT NOT NULL,
  skipped TEXT NOT NULL, place_mismatch INTEGER NOT NULL, read_failed INTEGER NOT NULL,
  new_records INTEGER NOT NULL, merged_records INTEGER NOT NULL) STRICT;
CREATE TABLE record (
  id TEXT PRIMARY KEY, snapshot_id INTEGER NOT NULL REFERENCES group_snapshot(id), group_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('normal', 'excluded')),
  confidence TEXT NOT NULL CHECK (confidence IN ('high', 'mid', 'review', 'unreadable')),
  review TEXT NOT NULL CHECK (review IN ('unconfirmed', 'confirmed', 'edited')),
  text TEXT NOT NULL, machine_text TEXT NOT NULL, normalized TEXT NOT NULL, match_key TEXT NOT NULL,
  model TEXT, product TEXT, maker TEXT, location TEXT, symbol TEXT, guidance TEXT, items TEXT NOT NULL,
  cx REAL NOT NULL, cy REAL NOT NULL, cz REAL NOT NULL, nx REAL NOT NULL, ny REAL NOT NULL, nz REAL NOT NULL,
  width REAL NOT NULL, height REAL NOT NULL, shape TEXT NOT NULL,     -- shape は PlateShape の JSON
  cell_x INTEGER NOT NULL, cell_y INTEGER NOT NULL, cell_z INTEGER NOT NULL,
  dir_kind TEXT NOT NULL, dir_class TEXT NOT NULL, dir_x REAL, dir_y REAL, dir_z REAL, dir_confidence TEXT,
  place TEXT NOT NULL, floor_height REAL, ceiling_distance REAL, unknown TEXT NOT NULL, near_panos TEXT,
  representative_id TEXT, conflict INTEGER NOT NULL DEFAULT 0,
  label_ref TEXT, label_missing INTEGER NOT NULL DEFAULT 0, equipment_key TEXT, poi_id TEXT, external TEXT,
  search TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_run_id TEXT REFERENCES run(id)) STRICT;
CREATE TABLE reading (
  id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES record(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES run(id), image_id INTEGER NOT NULL, dataset_id INTEGER NOT NULL,
  pano_x REAL NOT NULL, pano_y REAL NOT NULL, pano_z REAL NOT NULL, box TEXT NOT NULL,
  distance REAL NOT NULL, view_angle REAL NOT NULL, apparent_px REAL NOT NULL, quality REAL NOT NULL,
  vlm TEXT NOT NULL, ocr TEXT NOT NULL, confidence TEXT NOT NULL, adopted TEXT NOT NULL, direction TEXT NOT NULL,  -- direction は {class, vector} の JSON
  shape TEXT NOT NULL, outline TEXT, created_at TEXT NOT NULL) STRICT;
CREATE TABLE reading_image (
  reading_id TEXT NOT NULL REFERENCES reading(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('crop', 'context')), jpeg BLOB NOT NULL,
  PRIMARY KEY (reading_id, kind)) STRICT, WITHOUT ROWID;
CREATE TABLE edit_log (
  id INTEGER PRIMARY KEY, record_id TEXT NOT NULL REFERENCES record(id) ON DELETE CASCADE,
  at TEXT NOT NULL, field TEXT NOT NULL, before TEXT, after TEXT) STRICT;
CREATE INDEX record_updated ON record (updated_at DESC, id);
CREATE INDEX record_group_updated ON record (group_id, updated_at DESC, id);
CREATE INDEX record_cell ON record (group_id, cell_x, cell_y, cell_z);
CREATE INDEX reading_record ON reading (record_id, quality DESC);
CREATE INDEX edit_log_record ON edit_log (record_id, at);
```

- 時刻は UTC の ISO 8601(ミリ秒まで、`Z`)。`updated_at` は書くたびに前の値より大きくする(同じミリ秒なら 1 ms 足す)。楽観の確かめ(§16.8.4)の印に使うため。
- `machine_text` は機械の代表の採った文字列で、人の直しで変えない。`text` は記録の文字列(人の直しを含む)、`normalized`・`match_key` は `text` から作る。
- 共通の列 `model`〜`guidance` はグループの読む項目の `column` の値の写しで、`items` は全部の項目(共通の列を含む)の JSON。
- `cell_*` は中心を 1 m で切り捨てた格子(§16.7.3 の候補の索引)。
- `search` は `text`・共通の列・共通の列に写さない項目(`column` が null)の値を U+001F でつないで NFKC と小文字にしたもの(§16.8.5)。
- 読みの `direction` は照合した読みの向き `{class, vector}`(§16.6.2)の JSON。
- `representative_id` は記録の読みの ID で、外部キーにしない(読みが記録を指すので輪になる)。書くときに `plate-db-core.ts` がその記録の読みであることを確かめる。
- `label_ref` は §15.8 のラベルの ID、`external` は外部の項目の JSON で、今は書く口を持たない(要件 REQ-183)。
- 直しの記録 `edit_log` の `before`・`after` は列の値の JSON。

#### 16.8.3. 形の版と移行

- 形の版は `PRAGMA user_version`。アプリが知る版は `SCHEMA_VERSION`(今は 1)で、移行は「版 v → v + 1」の段の列 `MIGRATIONS` で持つ。
- 開くとき: 版が 0 で表が無ければ空とみなして、1 つのトランザクションで DDL を流して版を書く。版がアプリより新しければ閉じて `storage` の `dbNewer`。古ければ、`VACUUM INTO '<名前>.v<旧版>.bak'` で写してから(非同期の `backup()` を使わないのは、worker の 1 通ずつの順を守るため)、1 つのトランザクションで段を順に流して版を書く。途中で失敗すれば巻き戻して `dbWrite`(写しは残す)。
- `meta` の `instanceUrl`・`siteId` が開いたサイトと違うファイルは `dbCorrupt` とし、書かない。
- SQLite の `SQLITE_CORRUPT`・`SQLITE_NOTADB` は `dbCorrupt`、`SQLITE_FULL` は `dbFull`、他の書き込みの失敗は `dbWrite`。どれも理由のコードだけを返し、SQLite の文言・パスを返さない。

#### 16.8.4. トランザクション

全部 `BEGIN IMMEDIATE` から `COMMIT` で、失敗は `ROLLBACK` して種別を返す。

| 操作 | 1 つのトランザクションで行うこと |
|---|---|
| 実行の保存(`commit`) | グループの写し(無い `(group_id, rev)` だけ)→ 実行 → 候補の記録を読む → `plate-merge.ts` で計画 → 記録・読み・画像・消す読みを書く → 実行の数を書く。画像は main が作業の置き場から読んで要求に載せる |
| 人の直し(`update`) | 記録の `updated_at` が引数と同じときだけ、直す列と `normalized`・`match_key`・`search`・`review`・`conflict`・`updated_at` を書き、項目ごとに `edit_log` を足す。違えば何も書かずに `conflict` |
| 代表を替える | 同じ確かめの後、`representative_id` と記録の文字列・項目・向きを替えた読みのものにし、`review` を `edited`・`conflict` を 0 にする |
| 確認済み・除外・除外を戻す | 同じ確かめの後、`review` か `state` を書き、`edit_log` を足す |
| 消す(`delete`) | 対象(グループか全部)の記録を消す(読み・画像・直しの記録は外部キーで消える) |

- 人の直しの `review` は `edited`、確認済みにするは `confirmed`。人が直した記録・確認済みにした記録の `conflict` は 0 に戻す。
- 人の直しの `items` は項目の全体の置き換えで、`edit_log` は変わった項目ごとに `field` を `items.<キー>` として足す。向きを `one` 以外にすると 3D の向き(`dir_x`〜`dir_z`)を消す。`groupId` を変えると、そのグループのデータベースにある最新の写しへ移し、写しが無ければ `invalidArgument`。
- 実行の保存の間に届いた直しは、worker の 1 本の待ち行列で保存の後に流れる。保存は保存の時点の状態を読んで合わせるので、保存より前に書かれた直しは上書きされない(機能設計 §15.7.3)。保存で `updated_at` が変わった後に届く直しは `conflict` になり、renderer が読み直して出し直す。
- 保存の後に、ファイルの大きさ(`page_count × page_size`)が 1 GiB を超えれば、`plates:commit` の値に `sizeWarning` を立てる。

#### 16.8.5. 一覧の問い合わせ(`plate-query.ts`)

- 条件: グループ(1 つか全部)、`state`(既定は `normal`。「除外したものを出す」で両方)、確度・確認の状態・場所の区分の集合(空はその条件なし)、食い違いあり、語。
- 語: 前後の空白を除き、NFKC と小文字にした語を `search LIKE '%' || ? || '%' ESCAPE '\'` で探す(`%`・`_`・`\` を逃がす)。取り違えやすい字の寄せは当てない(人が打った字のとおりに探すため)。
- 並び: `updated`(`updated_at DESC, id`)・`text`(`normalized`、同じなら `id`)・`confidence`(高 → 読めない、同じなら `updated_at DESC`)。
- 範囲: `LIMIT 500 OFFSET n`。総数は同じ条件の `COUNT(*)`。
- `offset` が 0 の問い合わせだけ、データベースにある全部のグループの写しの最新の版の `{groupId, name, color}` を値に足す(削除したグループを切り替えに出すため)。
- SQL は条件から決まった形の文と束縛の値の組で作り、利用者の値を SQL の文字列に埋めない。

#### 16.8.6. worker thread との受け渡し

`PlateStore` が最初の要求で `new Worker(dist/main/plate-db-worker.mjs)` を 1 本作る。

| 向き | 中身 |
|---|---|
| → | `{id, op, args}`。`op` は `open`・`close`・`query`・`get`・`image`・`commit`・`update`・`delete`・`exportRows`・`dropInstance`・`stats`・`failNextDbWrite`(試験の口。次の書き込みのトランザクションを `dbWrite`・`dbFull` で失敗させる。§16.13)の 12 個 |
| ← | `{id, ok: true, value}` か `{id, ok: false, kind, reason}` |

- worker は受けた順に 1 つずつ処理する(同期の口なので、自然に順になる)。`exportRows` は 1,000 行ずつの値を `{id, chunk}` で続けて返し、最後に `ok` を返す。
- worker の例外・`error` イベントは、待っている要求を全部 `storage` の `dbWrite` にし、worker を作り直す。作り直した worker は次の要求で接続を開き直す。
- アプリの終了(`before-quit`)で `close` を送り、最大 2 秒待って `terminate` する(WAL は次に開いたときに戻る)。

### 16.9. IPC

#### 16.9.1. 口の値の形と検証

口の一覧と役割の正は機能設計 §15.10。送り手の検査と `Result` は §3.2・§3.3 のとおり。対象のサイトは取り回し番号で決め、その時点の開いたサイトでなければ `aborted`。

| チャネル | 引数の検証 | 成功の値 |
|---|---|---|
| `plates:groups` | なし | `{groups: GroupDef[], loadFailed}` |
| `plates:groups-save` | `parseGroup`(§16.3.1) | `{rev}` |
| `plates:groups-delete`・`plates:groups-reset` | ID の形。削除は初めのグループでない、戻しは初めのグループ | なし |
| `plates:groups-export` | ID の列(1〜64 個、在るもの)か null(全部) | `{written}`(書いたグループの数)。ダイアログを取りやめたら `aborted` |
| `plates:groups-import` | なし、または `{token, choices}`(§16.3.3) | 1 回目は `{token, groups, duplicates}`、2 回目は `{added, replaced}` |
| `plates:prepare` | 取り回し番号、グループの ID の列(1〜8 個、有効で重ならない)、対象の枚数(1〜100,000)、条件(§16.9.3 の範囲) | `{runId, snapshots, panoramas}`。錠が持たれていれば `busy`、使えなければ `inference` と理由、作業の置き場の空きが 2 GiB 未満なら `inference` の `disk` |
| `plates:detect-pano` | 実行の ID(今の実行)、画像 ID(一覧にあるもの)、要求 ID(正の安全な整数で未完了と重ならない)。同時に 1 つ | `{sightings, pose: {position, quaternion}}` |
| `plates:crop` | 実行の ID、画像 ID(探し終えたもの)、64 個までの `{sightingId, shape}`。`shape` の数値が有限、`n`・`e1`・`e2`・`axis` が単位(誤差 1e-3)で互いに直交(1e-3)、`w`・`h` が 0.005〜5 m、半径が 0.005〜2 m。円筒は `tRange` の長さと `ρ × phiRange` の幅がそれぞれ 0.005〜5 m、`phiRange` の幅が 2π まで、`tRange`・`phiRange` が小さい順 | `CropInfo` の列 |
| `plates:read` | 実行の ID、切り出しの ID(今の実行で `unreadable` でないもの)、要求 ID | `Reading`。`readText` の RGB は、作業の置き場の切り出しの JPEG を main が復号して作る(読めなければ `inference` の `workFile`)。読むグループは、切り出しの写りの候補のうち実行の写しにある最初のもの |
| `plates:cancel` | 要求 ID の列(64 個まで) | なし。推論のジョブの取り消しを呼んだ時点で返す |
| `plates:discard` | 実行の ID | なし。作業の置き場を消し、実行を捨てて錠を返す |
| `plates:commit` | 実行の ID、終え方、まとめの列(20,000 個まで)。まとめの読みは 4 つまでで今の実行の切り出しの ID、文字列は 1 行 500 字・全体 2,000 字まで、グループの写しは実行の写し。形の大きさの下限は 0(`fitted` 偽の仮の面を受けるため) | `{newRecords, mergedRecords, excludedHits, sizeWarning}`。読みの画像が作業の置き場に無ければ `storage` の `workFile` で、何も書かずに状態を戻す |
| `plates:query` | 取り回し番号、§16.8.5 の条件(語は 100 字まで)、並び、`offset`(0 以上)、`limit`(1〜500) | `{rows: RecordSummary[], total, groups?}` |
| `plates:get` | 取り回し番号、記録 ID(UUID) | `RecordDetail`(読みの列と直しの記録の新しい 50 件。画像を除く) |
| `plates:image` | `{handle, readingId, kind}` か `{runId, cropId, kind}`。`kind` は `crop`・`context` | JPEG の `Uint8Array`(4 MiB まで) |
| `plates:update` | 取り回し番号、記録 ID、`expectedUpdatedAt`、操作 `edit`(`text` 1〜2,000 字・`items` はグループの項目のキーだけで各 500 字まで・`groupId`・`direction`)・`confirm`・`exclude`・`unexclude`・`representative`(読みの ID)のどれか 1 つ | 更新した `RecordDetail`。先に変わっていれば `conflict` |
| `plates:delete` | 取り回し番号、`{groupId}` か `'all'` | `{deleted}` |
| `plates:export-csv` | 取り回し番号、`'all'` か §16.8.5 の条件 | `{written}`(書いた行の数)。`'all'` の並びは `updated`。ダイアログを取りやめたら `aborted` |

- M→R の `plates:changed` は `{handle, ids, all}`(`all` は消す・保存のときに一覧を読み直させる)。
- `plates:commit` は実行の ID ごとに 1 回だけ通り、通った後は作業の置き場を消して錠を返す。失敗のときは結果と作業の置き場を残し、同じ実行の ID で `plates:commit` をやり直せる(保存し直す)。
- 不変条件: どの戻りにも、パス・鍵・ポート・署名付き URL・パノラマの画像(切り出しと周りの見えの JPEG を除く)を載せない。`plates:image` だけが画像を返す。

`AiStatus` に足すもの(§15.9.1):

| キー | 中身 |
|---|---|
| `running` | 実行の錠の持ち主 `label`・`plate`・null |
| `plates` | `{usable, reasons, ocr: {installed, version}}`。`reasons` は §16.9.2 の判定のコード |

#### 16.9.2. 理由のコード

`shared/plate-api.ts` の次のコードに限る。文言は辞書の `plates` にだけ置く。§15.9.2 のコードはそのまま使う。

| 区分 | コード |
|---|---|
| 判定(`plates.reasons`) | §15.9.2 の判定のコード、`noSentence`(文の指示を使えない)・`ocrNotInstalled`・`ocrBroken` |
| 飛ばす(パノラマ) | §15.9.2 の飛ばすのコード |
| 読みの失敗(数える) | `readFormat`・`readTimeout`・`readModel`・`readFailed`(読める写りが尽きた) |
| 場所 | `placeMismatch` |
| 止める | §15.9.2 の止めるのコード、`ocrStartFailed` |
| `storage` | `dbNewer`・`dbCorrupt`・`dbWrite`・`dbFull`・`workFile`(`workFile` は §15.9.2 の止めるのコードと同じ名前で、区分の間の重なりはこれだけ) |
| グループ | `groupsBroken`・`importTooLarge`・`importFormat`・`importVersion`・`importTooMany`・`importInvalid`・`importDuplicateId`・`importExpired`・`tooMany` |

#### 16.9.3. 設定

`settings.json` に `plates: {radius, fine, readCount, mergeDistanceCm, lastGroups}` を足す(既定と範囲は機能設計 §15.14。`radius` は 3〜15 の整数、`mergeDistanceCm` は 10〜100 の 5 刻み、`lastGroups` は ID の 8 個まで)。キーが無い・値が範囲の外なら既定にし、`lastGroups` の無い ID は読むときに外す。`settings:update` の `plates` は部分ごとに受け、範囲の外は `invalidArgument`。

### 16.10. CSV の書き出し(`plate-csv.ts`)

- 書き方: 先頭に BOM(EF BB BF)、改行は CRLF、文字列の値は全部 `"` で囲み、中の `"` を `""` にする。数値は囲まず、位置と大きさは小数 3 桁、法線と向きは小数 4 桁、null は空(囲まない)。
- 式の注入の防ぎ: 文字列の値の先頭が `=`・`+`・`-`・`@`・タブ・CR のとき、値の前に `'` を付ける(数値の列には当てない。負の座標は数値として書くので変わらない)。
- 列(見出しは英語の決まった名前): `id`・`group_id`・`group_name`・`text`・`normalized`・`model`・`product`・`maker`・`location`・`symbol`・`guidance`・`items_json`・`center_x`・`center_y`・`center_z`・`normal_x`・`normal_y`・`normal_z`・`width_m`・`height_m`・`floor_height_m`・`place`・`direction_kind`・`direction_x`・`direction_y`・`direction_z`・`direction_class`・`confidence`・`review`・`representative_image_id`・`equipment_key`・`poi_id`・`updated_at`。
- 範囲: `state` が `normal` の記録だけ(条件の「除外したものを出す」を無視する)。並びは画面の並びと同じ。
- 書き込み: main が OS の保存のダイアログ(既定の名前 `plates-<サイト ID>-<YYYYMMDD>.csv`)を出し、同じフォルダの一時ファイルへ `exportRows` の塊ごとに書いて、終わりに rename する。失敗は一時ファイルを消して `storage` の `dbWrite`。

### 16.11. サービスと画面の部品

#### 16.11.1. 状態の持ち方

| 状態 | 持ち主 | 備考 |
|---|---|---|
| 使えるか・錠の持ち主 | main の `AiService`。renderer は `ai-status.service.ts` の写し | `ai:changed` の `plates`・`running` |
| 節の状態(機能設計 §15.11.8) | `plate.service.ts` | `AiStatus`・実行の状態・保存の失敗・データベースの有無(サイトを開いたときの `plates:query` の総数が 1 以上か)から算出する `computed` |
| 条件・最後に選んだグループ | `settings.service.ts` の写し | 変えた時点で `settings:update` |
| 実行 | `PlateRun` の 1 個 | 世代・`AbortController`・進捗・結果(保存の失敗の間はメモリに残す) |
| 一覧の条件・行・総数・選んだ記録・詳細 | `plate-records.service.ts` | サイトごと。閉じると捨てる |
| 印の表示の入切 | `plate-records.service.ts` | グループの ID の集合。保存しない。印の記録は全部のグループを読み、入切は手元で絞る |
| 対象のパノラマの選び | AI のラベル付けの選んだパノラマ(§15.10.4)を共有する | プレートの読み取りに別の選びを持たない |
| グループの一覧と編集中の写し | `plate-groups.service.ts` | 保存していない変更の有無を持つ |

#### 16.11.2. 一覧と詳細(`plate-records.service.ts`)

- 検索の欄の入力は 300 ms 待ってから `plates:query`(offset 0)を送り、前の待ちを捨てる。返った問い合わせが今の条件のものでなければ捨てる(条件ごとの通し番号)。
- 末尾まで巻いたら次の 500 件を `offset` で足す。条件が変わったら行を捨てて 0 から。
- `plates:changed`: `all` が真なら今の条件で読み直す。他は読み込んだ行のうち ID の合う行だけを `plates:get` で読み直し、選んだ記録なら詳細も読み直す。
- `plates:update` の `conflict` は、詳細を読み直して理由を出し、直す欄の入力を捨てる。
- 直しの `edit` は、項目を 1 つでも変えたら項目の全部を送る(main は `items` を全体で置き換える。§16.8.4)。
- 画像は `plates:image` の JPEG から `Blob` の URL を作り、記録を替えたら `revokeObjectURL` する。
- 印のための記録の位置は、全部のグループの記録を `plates:query` で 500 件ずつ 20,000 件まで読み、中心・法線・大きさ・向き・色・確度だけを持つ(一覧の行と別に持つ)。表示の入切はこの写しを手元で絞り、読み直さない。

#### 16.11.3. グループの編集(`plate-groups.service.ts`・`plate-groups-dialog.ts`)

- 欄の確かめは `shared/plate-group.ts` の `parseGroup` を欄ごとに呼び、理由のコードを欄の下に出す。保存は `parseGroup` が通るときだけ押せる。
- 実行の写しに含まれるグループは、`plate.service.ts` の実行の状態から読みだけにする。
- 読み込みの答えは、グループの編集のダイアログの中で、1 回目の値の `duplicates` ごとに選ばせ、2 回目の `plates:groups-import` を送る。答えの途中で閉じたら 2 回目を送らない(控えは 10 分で消える)。

#### 16.11.4. 印と飛ぶ(`plate-markers.ts`・`plate-pick.ts`・`plate-fly.ts`)

- 印: 記録ごとの四角は全部のグループで 1 つの `InstancedMesh` とし、色はインスタンスごとに持つ。面の軸は `planeAxes(n, center, center + n)`(§16.5.3)で求め、面の大きさに合わせた行列と、画面の上の 10 px の下限(頂点のシェーダで距離から伸ばす)を持つ。確度が高・中は塗り、要確認・読めないは枠の `LineSegments`。向きは 0.5 m の線と矢じり(両向きは両端)。位置は §5.6 と同じく描画の原点からの相対で置く。除外した記録は持たない。
- 押した印の判定 `pickPlate(印の画面の四角の列, 押した位置, 深さ)`: 押した位置を含む四角(下限の 10 px を当てた後)のうち最も手前のもの。押してから離すまでの移動が 3 px 以内のときだけ選ぶ(§15.10.4 と同じ)。
- 飛ぶのは、一覧で記録を選んで詳細が読めた時点とする。3D の印を押したときは選ぶだけで飛ばない。
- 飛ぶ先 `flyTarget(center, n, longSide)`: 視点を `center + n × max(1.5, 3 × longSide)` に置き、注視点を `center` とする。円筒は `n` を中心の外向きとする。`n` が上下に近く(|n_z| > 0.95)視点がプレートの真上・真下になるときは、上の向きを `ẑ` の代わりに `e2` にする。視点の移りは §2.5.1 の補間を使う。
- 飛ぶと同時に詳細の画像(代表の読みの切り出しと周りの見え)を出す。パノラマの表示(§21)では、`plate-records.service.ts` の飛ぶの要求 `PlateFlyRequest` に代表の読み(無ければ最初の読み)の画像 ID を `pano` として載せ、Viewport がそのパノラマをプレートの中心へ向けて開く(開けなければ飛ぶ。§21.4.8)。

### 16.12. 実行の段取り・進捗・取り消し・失敗

#### 16.12.1. 段取り(`PlateRun`)

1. 準備: `plates:prepare` → `PlateRun` がプレートの worker に `begin`(§15.7.4 の形。§15.16.1 の `runId` には `plates:prepare` の `runId` を入れる)を送る。`plates:prepare` の返す `panoramas` は、main が §15.6.1 の画像の一覧(`scs_location`・`scs_orientation` を `parseImageRow` で読む)から、`SiteSession.datasetViews()` の準備できたデータセットに属し非表示でないものに絞って作る(`SiteSession.listDatasets` を呼ばない。§15.16.1)。
2. 探す: 対象を `pano-order.ts` で並べ、パノラマ i の `plates:detect-pano` の応答の後に i + 1 の `plates:detect-pano` を出してから(先読み 1 枚)、i の点の読み込み(`plate-nodes.ts` の判定で `need` → `cloud:read-node` → `node`)→ `platePano` → `plateShapes` → `plates:crop`(属させた写りだけ)→ `plateCrops` を行う。写りが 0 のパノラマは点を読まない。
3. まとめる: 全部の後に `cluster` → `clusters`。
4. 読む: まとめを順に 1 つずつ、§16.7.2 の写りの順に `plates:read` を出す。main は 1 回の `plates:read` で `vlm` と `ocr` の 2 つのジョブを別の通り道で同時に投入し、両方を待って照合する。
5. 決める: `decide` → `decided`。
6. 保存: `plates:commit`。まとめが 0 でも送り、実行の記録を残す。成功で `plates:changed` が来て一覧が読み直される。

- 点の保持・予算・読み込みの待ち行列は §15.7.1・§15.10.2 と同じ。点の見積もりが上限を超えたら r を 0.8 倍ずつ縮め、下限は 3 m(`PLATE_RADIUS_MIN_M`。下限でも超えれば `memory`)。
- `plateShapes` の形のうち `plates:crop` の形の範囲(§16.9.1)に入らないものは、切り出さずに外す。
- まとめと読むの段階の間も、切り出しの画像は main の作業の置き場にあり、renderer は画像を持たない。

#### 16.12.2. 進捗・取り消し・ここまでで終える

- 進捗: `{stage, panosDone, panosTotal, clustersRead, clustersTotal, skipped: 理由 → 数, placeMismatch, readFailed}` を `PlateRun` の signal で持つ。段階は `prepare`・`detect`・`cluster`・`read`・`decide`・`commit`。
- ここまでで終える: 探すの段階の間だけ受け、今のパノラマの切り出しの済みを待ってから先読みの要求を `plates:cancel` し、段階 3 へ進む。終え方を `early` にする。
- 取り消し: 世代を進め、`AbortController` を切り(点の読み込みは `cloud:cancel`、推論は `plates:cancel`)、プレートの worker に 2 秒の猶予で `terminate`、`plates:discard` を送る。保存(段階 6)を送った後は取り消しを受けない。
- 破棄: サイトの世代の変化・`auth:changed` のログアウトと更新の拒否で取り消す。main は `site:close` と開いたサイトの変化で、今の実行の推論のジョブを取り消して作業の置き場を消し、錠を返す。
- main の `plates:cancel` は、要求 ID のジョブ(`plates:read` では 2 つ)の取り消しを呼び、`.nvr` の取得を切った時点で返す。後から届いた結果は世代で捨てる。

#### 16.12.3. 失敗

| 失敗 | 返し方 | `PlateRun` の振る舞い |
|---|---|---|
| パノラマの失敗(§15.9.2 の飛ばす) | `plates:detect-pano` が `skipped` と理由 | 理由ごとに数えて次へ。持っていた `.nvr` は main が捨てる |
| 読み手の失敗(`status` が `badFormat`・`timeout`・`modelFailed`) | `plates:read` の `Reading` の読み手ごとの `status` | 片方なら残りの 1 本で確度を付ける(高にならない)。両方なら `vlm` の状態で `readFormat`・`readTimeout`・`readModel` に数えて進捗の `skipped` に入れ、次の写りを読む。読める写りが尽きたまとめは `readFailed` に数えて保存しない |
| 実行を止める失敗(§15.9.2 の止める、`ocrStartFailed`) | `inference` と理由 | 取り消しと同じ片付けをして結果の行に理由を出す。main は錠を `plates:discard` まで持つ |
| 保存の失敗 | `plates:commit` が `storage` と理由 | 結果を残し、「保存し直す」で同じ `plates:commit` を送る。「捨てる」で `plates:discard` |

- 確度の「片方だけが読めたとき」は機能設計 §15.6.4 の表のとおり要確認になる。
- 知らせと理由は、鍵・トークン・URL・パス・SQLite の文言を含めない。

### 16.13. 試験の読み取りの口と偽の推論の部品

§3.4 の有効の条件に従い、口を足す。

| 口 | 内容 |
|---|---|
| `plates()` | 実行の状態と段階、推論の口へ投入した数(`plateDetect`・`readText` の `vlm`・`ocr`)、通り道ごとの同時の投入の最大、作業の置き場のファイルの数と合計の大きさ、開いたデータベースの `{schema, records, readings, images, bytes}`(開いていなければ null)、保存のトランザクションの回数。パスは返さない |
| `failNextDbWrite(reason)` | 次の書き込みのトランザクションを、`dbWrite`・`dbFull` の失敗にする(要件 AC-408)。`PlateStore` が worker の op `failNextDbWrite` を送る(§16.8.6) |
| `plateRun()`(renderer の口を `memoryBudget()` と同じ形で読む) | 進捗(§16.12.2)、写りの数、まとめの数、worker が持つバイト数の最大 |

偽の推論の部品(§15.11 の `e2e/fake-inference/`)に足すもの:

- `plate-detect`: 筋書きがグループの ID → RGB と許す差と確からしさを持ち、面の画像のその色の画素の連結成分をプレート、外接矩形を箱、連結成分をマスクとして返す。偽の IVION のパノラマに、点群の板と同じ位置にグループの色の四角を描いて組む。
- `read-text`: 切り出しの中央の 1/3 の平均の色で筋書きの表を引き、`vlm` と `ocr` の応答(文字列・項目・矢印・行と確からしさ)を返す。表に無い色は `readable` 偽と空の行。
- 筋書きで、読み手ごとの N 回目の `badFormat`・`timeout`・`modelFailed`、OCR の起動の失敗の回数(`ocrStart` の 503)、通り道ごとの遅れを起こせる。通り道ごとの同時の受け付けの最大を控え、§15.11 の `ai()` の要求のパスごとの回数に `plate-detect`・`read-text` を足す。

推論の部品の pytest は、モデルの部品を §15.11 の偽の実装に替え、OCR の子は `tests/fake_ocr_child.py`(枠を話す偽の子。筋書きは `--models` のフォルダの `scenario.json` で受け(子の環境は許した変数だけなので環境変数では渡らない)、遅れ・終わり・形の不正・準備の失敗を起こす)に替える。`sv_ocr` の pytest は `engine.py` を偽の読み手に替えて `worker.py` と `frames.py` を確かめる。

### 16.14. 定数

機能設計で決めた値(距離・角・割合・上限・時間)は機能設計 §15 が正で、置き場だけを示す。

| 定数 | 置き場 |
|---|---|
| 場所の判定(柱 0.5 m・層 2 cm・密 5%・円筒 0.3 m と 60% と 3 cm・壁 0.75 m と 2 cm と 0.3 m)、RANSAC(200 回・τ) | `plate-place.ts`・`plate-fit.ts` |
| 円錐の広げ 2°、読む距離の既定 | `plate-nodes.ts`・`shared/plate-api.ts` |
| 切り出し(広げ 15%・長辺 1,600・短辺 32・見かけ 16 px・見る角 70°・周りの見え 60° と 640 × 480・JPEG 85)、`.nvr` の保持 2 枚 | `plate-crop.ts`・`pano-protocol.ts` |
| 照合(OCR の行 0.5・採る 0.8・中 0.8・鍵の長さ 1,000) | `shared/plate-text.ts`・`plate-collate.ts` |
| まとめ(法線 45°・軸 20°・IoU 0.2・良さの 64 px・読む写り 4・分け 0.5 と 0.8・向き 30°・残す読み 4・近いパノラマ 3) | `shared/plate-cluster.ts` |
| 上限(グループ 64・読み込み 256 KiB と 32 個・選ぶ 8・まとめ 20,000・一覧 500・語 100 字・印 20,000) | `shared/plate-api.ts`・`shared/plate-group.ts` |
| 時間(`plateDetect` 5 分・`vlm` 60 秒・`ocr` 30 秒・OCR の準備 120 秒・検索の待ち 300 ms・読み込みの控え 10 分・データベースの終わりの待ち 2 秒) | `plate-service.ts`・`ocr_proc.py`・`plate-records.service.ts`・`plate-groups.ts`・`plate-store.ts` |
| OCR のスレッド 4・起動の失敗 2 回 | `ocr_proc.py` |

### 16.15. なぜその構造か

方式の選択と理由は機能設計 §15.1。ここにはプログラムの構造の判断だけを書く。

| 判断 | 採らなかった案と理由 |
|---|---|
| `node:sqlite` を使い、`plate-db-core.ts` だけが import する | better-sqlite3(native なので Electron の ABI ごとに作り直しが要り、esbuild で束ねられず配布物に `node_modules` が要る。§15.13 の `sharp` と同じ理由)、sql.js(wasm でメモリに全体を載せ、WAL とファイルへの逐次の書き込みが無い) |
| 読み書きを main の専用の worker thread で行う | main の主スレッドで同期の口を呼ぶ(保存と検索の間、IPC とウィンドウの処理が止まる)、非同期の部品(同期の口しか無い `node:sqlite` を包むだけになる) |
| 接続を 1 本にし、worker の待ち行列で順にする | 読みと書きの 2 本(WAL なら並べられるが、保存の間の直しの順の約束を待ち行列 1 本で守るほうが単純で、1 サイトの量では読みの待ちが目立たない) |
| 画像をデータベースの BLOB に置く | 画像をファイルに置いて ID で指す(保存のトランザクションと画像の書き・消しがずれて、巻き戻しで画像が残る・消える。消すと除外の扱いも 2 か所になる) |
| 合わせの計画を純関数にし、トランザクションの中で書く | SQL を読みながら合わせる(試験にデータベースが要り、状態の表の組み合わせを網羅しにくい) |
| 検索は `search` の列の `LIKE` の走査 | FTS5 の trigram(3 字未満の語に索引が効かず、記録の書き換えのたびに索引の同期が要る。1 万件の走査は要件の 1 秒に十分収まる) |
| まとめと場所の判定をプレートの worker で行う | main で行う(点は renderer の worker にしかなく、main へ送ると保持が 2 か所になる) |
| 切り出しを main のパノラマの worker thread で行う | renderer で行う(パノラマの画素が renderer へ出る。機能設計 §15.1 の持たないもの) |
| 照合を main で行い、renderer へは照合した読みだけを返す | renderer で行う(2 本の生の応答を IPC で運ぶことになり、確度の決めごとが 2 か所になりうる) |
| 並べての投入を能力の `lanes` で表す | プレートの読み取りだけの例外として `PlateService` が推論の部品の性質を知る(remote の実装で同時の数が変わったときに、アプリの側を直すことになる) |
| OCR の子と標準入出力の枠で話す | ループバックの HTTP(ポートと鍵と待ち受けの確かめがもう 1 組要る)、推論の部品の中で import(PaddlePaddle と PyTorch の依存がぶつかる) |
| グループの読み込みを `token` の 2 回にする | renderer がファイルを読んで中身を送る(renderer にファイルの口とパスの扱いが要る)、1 回の呼び出しの中で main がダイアログで訊く(文言と状態が main に入り、画面の確かめのダイアログの意匠と分かれる) |
| RANSAC の乱数を写りから決まる種にする | `Math.random`(同じ入力で結果が変わり、単体試験とまとめの再現が取れない) |

### 16.16. 単体試験の対象とカバレッジの除外

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| グループ | `shared/plate-group.ts`・`plate-groups.ts`・`default-groups.ts` | 各キーの境界の値。一時のフォルダの `groups.json` の壊れ・新しい版・初めのグループの欠け。読み込みのファイルを試験の中で作る |
| 幾何 | `plate-fit.ts`・`plate-place.ts`・`plate-nodes.ts`・`shared/plate-frame.ts`・`pano-geometry.ts` の `fineFaceDirection` | 合成の点(平面・円筒・床と天井の層・壁の広がり・雑音と外れ点)。期待は式を通さず、作った形の値と比べる |
| 切り出し | `plate-crop.ts`・`face-merge.ts` の 24 面・`cube-faces.ts` | 格子の模様を描いた小さな正距円筒の `.nvr`。切り出しの画素の位置と模様の位置を比べる |
| 照合とまとめ | `shared/plate-text.ts`・`plate-collate.ts`・`shared/plate-cluster.ts`・`plate-merge.ts` | 文字列の組、2 本の応答の組、写りと読みの列、既存の記録の状態の組 |
| 保存 | `plate-db-core.ts`・`plate-schema.ts`・`plate-query.ts`・`plate-store.ts`・`plate-paths.ts`・`plate-work.ts` | 一時のフォルダの実際の SQLite(`node:sqlite`)。版の違うファイルを試験の中で作る。worker thread は `plate-store.ts` の試験だけで起こす |
| CSV | `plate-csv.ts` | 式の先頭の字・引用符・改行・null・負の数 |
| 窓口と IPC | `plate-service.ts`・`shared/plate-api.ts`・`ipc.ts`・`run-lock.ts`・`settings-store.ts` | 偽の推論の口・偽のパノラマの worker・偽の `PlateStore` |
| renderer | `plate-run.ts`・`plate-core.ts`・`plate-protocol.ts`・3 つのサービス・`plate-pick.ts`・`plate-fly.ts` | 偽の bridge・worker・`NodeLoader`。取り消しの各段、ここまでで終える、世代の破棄 |
| 推論の部品(pytest) | `plate_detect.py`・`plate_boxes.py`・`read_vlm.py`・`ocr_proc.py`・`lanes.py`・`server.py` と `protocol.py` の足した口、`sv_ocr` の `worker.py`・`frames.py` | §16.13 の偽の子と偽のモデル |

数えないもの(`vitest.config.ts` の除外に足す): `src/main/plates/plate-db-worker.ts`・`src/renderer/plates/plate.worker.ts`(worker の入口。中身は `handleDbMessage`・`handlePlateMessage` で数える)、`src/renderer/view/plate-markers.ts`(three のオブジェクトを作るだけ。判定は `plate-pick.ts`・`plate-fly.ts` で数える)。pytest のカバレッジから `sv_ocr/__main__.py`・`sv_ocr/engine.py`(PaddleOCR の薄い包み)を除き、GPU の PC の確かめ(機能設計 §15.6.2)で見る。

### 16.17. 対応関係

| 機能設計 § | 実装対象 | 本章 |
|---|---|---|
| §15.1・§15.2 | 全体の分け方、`plate-run.ts` | §16.1・§16.12 |
| §15.3 | `shared/plate-group.ts`・`plate-groups.ts`・`default-groups.ts`・`plate-groups.service.ts`・`plate-groups-dialog.ts` | §16.3・§16.11.3 |
| §15.3.3・§15.5.1・§15.5.2 | `plate-fit.ts`・`plate-place.ts`・`plate-nodes.ts`・`shared/plate-frame.ts`・`plate-core.ts` | §16.5.1〜§16.5.3 |
| §15.4 | `plate_detect.py`・`plate_boxes.py`・`cube-faces.ts`・`face-merge.ts`・`pano-protocol.ts` | §16.4.3・§16.5.5・§16.5.6 |
| §15.5.3 | `plate-crop.ts`・`image-decode.ts` | §16.5.4 |
| §15.6 | `read_vlm.py`・`ocr_proc.py`・`sv_ocr`・`shared/plate-text.ts`・`plate-collate.ts` | §16.4.4・§16.4.5・§16.6 |
| §15.7 | `shared/plate-cluster.ts`・`plate-merge.ts` | §16.7 |
| §15.8 | `plate-store.ts`・`plate-db-core.ts`・`plate-schema.ts`・`plate-query.ts`・`plate-paths.ts`・`plate-work.ts` | §16.8 |
| §15.9 | 推論の口の足し、`server.py`・`lanes.py`・`protocol.py` | §16.4.1・§16.4.2 |
| §15.10・§15.14 | `shared/plate-api.ts`・`plate-service.ts`・`ipc.ts`・`settings-store.ts`・`run-lock.ts` | §16.9 |
| §15.11 | 3 つのサービス・画面の部品・`plate-markers.ts`・`plate-pick.ts`・`plate-fly.ts` | §16.11 |
| §15.11.7 | `plate-csv.ts` | §16.10 |
| §15.12 | `plate-run.ts`・`plate-service.ts` | §16.12 |
| §15.6.2(導入) | `fetch.py`・`probe.py`・`verify.py`・`install-job.ts`・`manifest.ts` | §16.4.6 |

### 16.18. 既知の制約と未決

- 吊り下げた案内の上向きの矢印は、描かれた向き(面の上の `e2` の向き)のまま 3D の向きとして記録し、前方などの意味に読み替えない(要件 §6.15.3)。
- 選んだ記録の代表の切り出しと周りの見えの画像を詳細に出す。パノラマを開いて向ける動きは §21.4.8 で §16.11.4 の口へつないだ。
- 並べての投入: 推論の口の「投入を同時に 1 つ」(機能設計 §14.16.2)と推論の部品の「同時に 1 つ」(§14.3.3)は、「CPU の要求は GPU の要求と並べてよい」(通り道ごとに 1 つ。能力の `lanes`)へ直した。
- `node:sqlite`: Node の文書の安定度は確定版の前の段階である。版の上げで口が変わったときは `plate-db-core.ts` の中で直し、続けられなければ better-sqlite3 へ替える(§16.15 の理由の不利を受け入れる)。
- 検索は走査なので、記録が 10 万件を大きく超えるサイトでは 1 秒を超えうる。そのときは FTS5 の trigram を足す(形の版の移行で足せる)。
- 判定・当てはめ・まとめ・確度の値は仮置きで、固定の試験データ(機能設計 §15.15)で決め直す。値は §16.14 の置き場の定数だけを変える。
- 未決(実装の前に実物で決める):
  - PaddlePaddle の CPU 版が Windows の実機で直接動くか(依存は win_amd64・cp312 の wheel で解決できた。動かなければ §16.4.6 の ONNX Runtime の形)。WSL2 の Linux の CPU の 1 枚の時間とメモリは確かめた(0.25〜0.76 秒、起動込みの 1 枚目 7.5 秒、RSS 約 1.1 GB。機能設計 §15.6.2)。server と mobile の組は既定の組で始め、固定の試験データで見直す。
  - libjpeg-turbo の wasm の部品が符号化の口を持つか(§15.16 の部品の選びと合わせて決める)。
