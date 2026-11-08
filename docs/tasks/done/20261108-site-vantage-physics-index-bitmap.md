---
id: 20261108-site-vantage-physics-index-bitmap
type: feature-modify
title: SiteVantage — 簡易物理の占有の索引の方式を、今の「ボクセルの平均の代表点」と新しい「疎なビットマップ」から設定で選べるようにする
feature: site-vantage
target: site-vantage/(renderer の physics/occupancy-index.ts・index-build.ts・index-run.ts・index-cache.ts・contact.ts、shared/model-physics.ts、main の settings-store.ts・physics-index-store.ts、区画 model-physics-panel.ts、設計書 §65.3〜§65.5・§65.9、単体試験 UT-7000 周辺、E2E FT-4700 周辺)
status: done
created: 2026-11-08
issue: "2026-11-08 のユーザーとの問答(代表点の上限 4,194,304 とは何か → 上限を上げるとどうなるか → 単純なボクセルより効率のよい方法は無いか → 疎ビットマップの欠点 → 誤差の話)を受け、ユーザー指示「では 2 種類選べるようにできますか?」「いまのと、推奨の大規模対応の方法と」(今の方式と、推奨した疎ビットマップ方式を選べるようにする)"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 簡易物理の索引の方式を 2 種類から選べるようにする

## 1. やりたいこと

[20261106-site-vantage-model-physics-lite](../done/20261106-site-vantage-model-physics-lite.md) で作った簡易物理の占有の索引(機能設計 §65.5、詳細設計 §65.3〜§65.5)は、ボクセル(辺 v)ごとに点の平均の位置を 1 つの代表点(12 B)として持つ。代表点の数は箱の中の表面積 ÷ v² で、既定の v = 1 cm では部屋 1 つ(10 m × 10 m × 3 m)で約 400 万点に達し、上限 `PHYSICS_POINTS_MAX`(4,194,304)に近い。より大きな箱では利用者が v を上げるしかなく、v を上げると判定が粗くなる。

これに、ボクセルの占有を 1 ビットで持つ**疎なビットマップ**の方式を足し、サイトごとの設定で選べるようにする。ビットマップは占有されたボクセルの位置を格子から復元するので位置を持たず、粗いセル(数十 cm)単位で占有のあるセルだけにビット列を確保する。v = 1 cm の部屋 1 つで約 10 MB(代表点では約 48 MB)、構築の途中の表も要らない。代わりに、ボクセルの中心で代表するので面に垂直な方向の位置が最大 v/2 ずれる(平均の代表点は平らな面の上に乗る)。この誤差はボクセルを点でなく箱として距離を取ることで「少し手前で止まる」側だけに揃える(突き抜ける側には出さない)。

今の方式は既定のまま残す(`points`)。ビットマップ(`bitmap`)は v が粗いときや代表点の上限に当たる大きな箱で選ぶ位置づけとする。

## 2. 決定事項(オーケストレータの決定。interactive: false。ユーザーへは問答の中で方式・欠点・誤差の性質を示し、「いまのと、推奨の大規模対応の方法と」の指示を受けた)

### 2.1. 設定

- 項目「索引の方式」(`model-physics-mode`)を足す。値は `points`(代表点。既定)と `bitmap`(ビットマップ)。表示は「代表点(平均)」「ビットマップ」。
- 置き場は **v と同じサイトごとの行**(キー `physicsVoxels` の行に `mode` を足す。行に無ければ `points`)。箱の大きさで選ぶ値なので v と同じ扱いにする。変えると索引を作り直す(v と同じ契機)。
- 区画(機能設計 §65.4)の設定の折りたたみに、v の隣に選択欄として出す。
- 直す場所: 要件 REQ-1025(代表点にする → 方式を 2 つ持つ)・REQ-1026(設定の項目)・REQ-1031(鍵に方式)、AC を 1 件足す(方式を変えると作り直され、どちらの方式でも壁の手前で止まり床に置かれる)。機能設計 §65.5.2(間引きの 2 方式)・§65.9.1(表の行)・§65.9.2(鍵)・§65.10(上限の文言)・§65.13(誤差の制約)。詳細設計 §65.2(定数と設定)・§65.3〜§65.5(索引の形・構築・キャッシュ)・§65.9(箱としての距離)・§65.14(区画)・§65.18・§65.19。

### 2.2. 索引の形(詳細設計 §65.3)

- `OccupancyIndex` に方式の札 `kind: 'points' | 'bitmap'` を足す。`points` は今のまま(`cellStart`・`positions`)。
- `bitmap` は、粗いセルごとに (cell / v)³ ビットのブロックを、占有のあるセルだけに持つ。`cellBlock`(セルの数の `Int32Array`。ブロックの番号、無ければ −1)と `bits`(ブロック × 語数の `Uint32Array`)。ボクセルの番号はセルの中で x が最も速く回る。ブロックは全体で 1 本の配列に詰め、`cellBlock` で引く。**構造はこれ以上細かくしない**(2026-11-08 ユーザー「あまり複雑にしたくない」。2 段の疎な構造の案は採らない)。
- セルの一辺はビットマップでは **v の整数倍**でなければならないので、`cell = v × ceil(PHYSICS_CELL_M / v)`(v = 1 cm なら 25 cm、3 cm なら 27 cm、20 cm なら 40 cm)。`points` は今のまま `PHYSICS_CELL_M`。セルの一辺は鍵に入っているので、方式で変わっても鍵で区別できる。
- 占有されたボクセルの数 `count` を持ち、状態行の「{count} 点」の代わりに「{count} ボクセル」として出す(§2.6)。
- 見積り: 面は 25 cm のセルの中で 25/15,625 を占めるので、v = 1 cm の部屋 1 つ(表面 約 400 m²)で約 10 MB(代表点は約 48 MB)。100 m 四方の箱(表面 約 25,000 m²)は約 800 MB で上限を超えて作れない(2026-11-08 ユーザーが 100 m の要望を取り下げたので対象外)。
- 不変条件は今と同じ(範囲の中・スペースクリアの立体の外・点の数が `occupancyMin` 以上のボクセルだけ)。

### 2.3. 問い合わせ(詳細設計 §65.3.2・§65.9)

- 読む側(contact / sweep / drop)が索引に触る口は `forEachPointInBox`・`columnTop`・`rangeOutwardNormal` の 3 つだけなので、この 3 つを両方式で実装し、読む側は方式を知らない形を保つ。
- `forEachPointInBox`: ビットマップでは重なるセルのブロックを辿り、立っているビットのボクセルの**中心**を (x, y, z) として受け手に渡す。受け手の口に**ボクセルの半幅 h**(`points` は 0、`bitmap` は v/2)を足す(`visit(x, y, z, h)`)。
- 当たりの距離(contact.ts): 代表点への距離は今のまま。ビットマップでは、中心からモデルの表面への最短の距離から h√3(ボクセルを包む球の半径)を引いた値(負なら 0)を当たりの距離にする。ボクセルは球の中にあるので、この値は表面とボクセルの最短の距離を超えず、真の表面より手前で止まり、突き抜けない(軸に平行な壁では h(√3 − 1) だけ余分に手前に止まる)。`closestPoint` の `maxDistance` には h√3 を足して問う。接触点として示す位置は中心のまま。(最初の案「最近点から箱までの距離」は、最近点がモデルの辺・頂点に来ると表面と箱の最短の距離より大きくなり手前止まりを保証しないと詳細設計者が指摘したので、球に改めた。)
- `columnTop`: ビットマップでは最も高い立っているボクセルの**包む球の頂**(中心 + h√3)を返す(当たりの距離と同じ球で見るので、接地した位置の床との距離がちょうどクリアランスになり当たりにならない。最初の案の上面(中心 + h)では接地した位置が当たりになると単体試験仕様の作成者が指摘したので改めた)。
- `rangeOutwardNormal`: 箱(`CropBox`)だけから求めるので変えない。
- 壁ずりの法線の直線の当てはめ(sweep.ts の `wallNormal`)は中心の列で当てはめる(変えない)。

### 2.4. 構築(詳細設計 §65.4)

- `IndexBuildParams` に `mode` を足す。`points` は今の `VoxelAccumulator` の経路のまま。
- `bitmap` の経路: セルごとに占有の数の配列(ボクセルごと 1 B。255 で飽和。`occupancyMin` の上限は 100)をセルに最初の点が来たときに確保し、`finish` で `occupancyMin` 以上のボクセルをビットに落として `cellBlock`・`bits`・`count` を作る。`occupancyMin` が 1 のときも同じ経路でよい(数えずにビットを立てる最適化はしない。分岐を増やさない)。
- 上限: 占有の数の配列の合計が `PHYSICS_VOXEL_TABLE_LIMIT_BYTES`(1 GiB)を超えたら `memory`(今の表と同じ扱い)。出来上がりの `bits` + `cellBlock` が `PHYSICS_INDEX_MAX_BYTES`(128 MiB。IPC の上限)を超えたら `tooLarge`。文言は「索引が大きすぎます(上限 128 MiB)。v を大きくするか、箱を小さくしてください。」(辞書に `tooLarge` を足す。`tooMany` の 4,194,304 の文言は `points` のまま)。
- 失敗の理由 `tooMany` に方式で文言を替えるのでなく、理由を `tooLarge` として分ける(§65.10 の表に行を足す)。

### 2.5. キャッシュ(詳細設計 §65.5)

- `PHYSICS_INDEX_FORMAT` を 2 に上げる(1 の控えは鍵が合わず作り直す。既存の利用者の索引は 1 回作り直しになる)。
- 鍵に `mode` を足す。本体は先頭の固定の長さに方式と `count` を足し、`points` は `cellStart`・`positions`、`bitmap` は `cellBlock`・`bits` を続ける。復号は方式で読み分け、長さが合わなければ null。
- main の置き場(`physics-index-store.ts`)は本体を解かないので変えない(鍵の形の検証 `shared/model-physics.ts` に `mode` を足す)。

### 2.6. 区画と表示(機能設計 §65.4・§65.9.1)

- 設定の折りたたみに選択欄「索引の方式」(`model-physics-mode`)。v の隣。サイトを開いていないときは v と同じく出さない(または無効)。
- 状態行の構築済み: `points` は「索引: 構築済み({count} 点・v {v} cm)」のまま、`bitmap` は「索引: 構築済み({count} ボクセル・v {v} cm・ビットマップ)」。辞書 ja / en に足す。
- 試験の口 `__siteVantageTestRenderer.physics()` に索引の方式と数を足す(E2E が方式を確かめるため)。

### 2.7. 変えないもの

- 落とす・止まる・滑るの規則(§65.6・§65.7・§65.10・§65.11)、表示(§65.8)、他の設定の項目と既定、`points` の構築・形・上限(`PHYSICS_POINTS_MAX`)。
- クリアランスの自動の補正はしない(ビットマップで手前に止まる分 ≤ v/2 は、利用者がクリアランスを下げて相殺できる。§65.13 に書く)。
- モデルの形(BVH)・高さマップ・干渉チェックとの関係。

### 2.8. 文書の分割

詳細設計 `detailed-design/model-physics.md` は 50 KB の上限まで 14 B しか無いので、**§65.3〜§65.5(索引の形・構築・キャッシュ)を `detailed-design/model-physics-index.md` へ移してから**書き足す(`detailed-design.md` の表に行を足す。節番号は変えない。`functional-design/bim-run.md` が §17.8 以降を持つのと同じ形)。移した後に `python3 tests/check_design_refs.py --feature site-vantage` と `check_code_doc_refs.py` で参照が切れていないことを確かめる。

### 2.9. 試験

- 単体試験(`test-unit/model-physics-2.yml` の予備 UT-7061〜UT-7099 を使う): 占有の索引の 3 つの口のビットマップ版(セルの境・空のセル・箱の半幅・上面)、構築のビットマップの経路(数え・飽和・`occupancyMin`・`memory`・`tooLarge`・セルの一辺の整数倍)、キャッシュの符号化と復号の両方式(版 1 の控えは読まない)、設定の行の `mode`(無ければ `points`・不正な値は `points`)、鍵の検証、当たりの球化(最短の距離 − h√3・h√3 の問い合わせ・接地の位置で当たらない)、`columnTop` の球の頂、区画の選択欄と状態行の文言、試験の口。既存の `points` のケースは期待を変えずに通ること。
- 機能試験(新しいパーツ `test-functional/model-physics-mode.yml`。帯 FT-4781〜FT-4799): 方式を替えると作り直されて状態行が「{count} ボクセル・ビットマップ」になる、別のサイトの方式は変わらない、開き直しで作り直さない(鍵に方式)、ビットマップで壁の手前で止まる(FT-4702 相当)・斜めの壁で滑る(FT-4706 相当)・床に置かれる(FT-4701 相当)・段差を乗り越える(FT-4704 相当)、v 5 cm のビットマップで手前に止まる量が v/2 以内、`points` へ戻すと今のとおり。既存の FT-4700〜FT-4780 は `points` のまま回帰(代表の FT-4700〜FT-4709 だけ流す)。
- 総合試験仕様と Codex レビュー: SiteVantage の試験の順(当面 E2E の主なケースだけで早く実物レビューへ、総合試験仕様・Codex は後で。2026-11 ユーザー指示)に従い、このタスクでは総合試験仕様を書かず Codex も通さない(要件層の変更は REQ の文言と AC 1 件)。

## 3. フェーズ(impl-first。上から順に。完了したら [x])

- [x] 1. 要件(REQ-1025・1026・1031・AC 追加)→ 機能設計 §65.4・§65.5.2・§65.9・§65.10・§65.13 → 詳細設計の分割(§2.8)と §65.2・§65.3〜§65.5・§65.9・§65.14・§65.18・§65.19 → 単体試験仕様(§2.9)
- [x] 2. 実装(`occupancy-index.ts`・`index-build.ts`・`index-run.ts`・`physics-protocol.ts`・`index-cache.ts`・`contact.ts`・`shared/model-physics.ts`・`settings-store.ts`・`model-physics.service.ts`・`model-physics-panel.ts`・辞書・試験の口)→ 単体試験(対象 + 簡易物理の回帰)
- [x] 3. 機能試験仕様(`test-functional/model-physics-mode.yml`。実装と並行して先に書いた)→ E2E(新規 + FT-4700〜FT-4709 の回帰)→ デバッグ
- [x] 4. 完了処理(チェック群・README/INDEX・タスクを done へ)

## 4. 記録

### 4.1. 方針(2026-11-08、オーケストレータの決定)

- 方式は §2 のとおり。ユーザーには問答で「ビットマップは面に垂直な方向で最大 v/2 の偏りが出る。衝突判定は最近点を取るので平均では消えない。箱としての距離にすれば手前に止まる側だけに揃う」まで示したうえで指示を受けた。
- 総合試験仕様と Codex レビューは SiteVantage の試験の順の指示に従って省く(§2.9)。
- 2026-11-08 ユーザー「実物レビュー不要で可能な限り推奨で最後まで進めて」。実物レビューは行わず(interactive: false)、以後の判断は推奨で進める。

### 4.2. 実施記録

- 2026-11-08 ユーザー「1 cm で 100 m 位やりたいのだけど、2 でオッケイ?」→ 25 cm の密なブロック(約 800 MB)では届かないため、いったん 2 段の疎な構造(約 200 MB)・上限 1 GiB へ改めたが、続く「いやいいや」「あまり複雑にしたくない」で 100 m の要望は取り下げ、§2.2・§2.4 を最初の単純な形(密なブロック・常に数える・上限 128 MiB)に戻した。要件・機能設計も同じく戻した。

(フェーズごとに追記)

- 設計(opus。3 体並行): 要件 REQ-1025・REQ-1026・REQ-1031・§4.65・AC-1584(新規)・§6.65。機能設計 §65.4・§65.5.2・§65.5.3・§65.7.1・§65.9.1・§65.9.2・§65.10・§65.12・§65.13。詳細設計は §65.3〜§65.5 を `detailed-design/model-physics-index.md` へ分割(49.3 KB + 15.8 KB)したうえで §65.1・§65.2・§65.9・§65.12・§65.14・§65.16〜§65.19 を更新。lint error 0、`check_design_refs`・`check_code_doc_refs` 0 件。
- 詳細設計者の指摘で当たりの距離を「最近点から箱までの距離」(辺・頂点で手前止まりを保証しない)から「中心からの最短の距離 − h√3(包む球)」に改め、要件・機能設計・詳細設計・タスク §2.3 を揃えた。選択欄の文言は既存の選択欄に合わせて見出しを含める形(詳細設計者の判断)。
- 単体試験仕様(opus): 新パーツ `test-unit/model-physics-3.yml` に UT-7061〜UT-7077(17 件)、既存 UT-7001・7002・7009・7010・7037 の期待を見直し。作成者の指摘で (a) v = 20 cm のセルの一辺は式どおり 40 cm、(b) `columnTop` の bitmap を上面から包む球の頂(中心 + h√3)に改めた(上面では接地の位置が当たりになる)、(c) `IndexBuildParams.indexBytesLimit` を足した。実装者の指摘で走査の広げ幅を h から h√3 に改め(球がクリアランスに入るボクセルを落とさない)、UT-7061・UT-7062 f を直した。
- 機能試験仕様(opus。実装と並行): 新パーツ `test-functional/model-physics-mode.yml` に FT-4781〜FT-4790(10 件)。作成者の指摘で AC-1457 が hide-volume と重複していたため AC-1584 に付け直し、AC-1455 に方式を足し、機能設計 §65.13 の手前に止まる量を 0.37〜1.37 v(斜めの面は最大 1.73 v)に訂正した。
- 実装(opus): `occupancy-index.ts`(判別の共用体 `PointsIndex | BitmapIndex`・`indexCount`・`indexCellSize`・受け手 `visit(x, y, z, h)`・bitmap の走査と `columnTop`)、`index-build.ts`(`BitmapAccumulator`・`indexBytesLimit`・`tooLarge`)、`index-run.ts`・`physics-protocol.ts`(`mode`・`tooLarge`)、`index-cache.ts`(版 2・方式で読み分け)、`contact.ts`(`hitDistance`。h > 0 は最短 − h√3)、`shared/model-physics.ts`(`PhysicsIndexMode`・`PhysicsVoxelRow.mode`・`findPhysicsMode`・鍵の `mode`)、`model-physics.service.ts`(`setMode`・`index()`・`indexCount`)、区画の選択欄 `model-physics-mode`・辞書 ja / en・試験の口 `PhysicsProbe.index`。実装者の指摘で走査の広げ幅を h√3 に是正。typecheck 0、回帰 4,905 件 pass。
- 単体試験(opus): 対象 23 件(新規 UT-7061〜UT-7077・既存 UT-7001/7002/7009/7010/7037/7038)pass。scoped 25 ファイル 790 件 pass、全件 6,983 件のうち対象外の 6 件(ivion-client UT-18 c の ENOTEMPTY、mesh-pano UT-2046 b・label-candidates UT-1745/1747/W951 の 5 秒タイムアウト)が負荷の間欠で落ち、単独の流し直しで 148 件 pass。分岐カバレッジ: occupancy-index・index-build・contact・index-cache・shared/model-physics 100、index-run 97.4、サービス 97.5、physics-protocol 92.0(前タスクから残る 2 分岐。実装者が UT-7067 の補として it を 2 本足し、25/25 の 100 に)。npm ci・OCR の pytest(uv が PATH に無い)は流していない。
- 機能試験(opus): 新規 FT-4781〜FT-4790 と回帰 FT-4700〜FT-4709 の 20 件すべて pass(偽 IVION・SwiftShader・ローカル)。FT-4788 の床の浮きの下限 0.039 → 0.038(最小の浮きは (√3 − 1)/2 v = 0.366 v)を spec で補正し、仕様・機能設計 §65.13・詳細設計 §65.17 を 0.37〜1.37 v に揃えた。製品の不具合は無し。`e2e/physics-helpers.ts` に方式の補助を足した。

### 4.3. 完了処理

- 実物レビューと総合試験仕様・Codex レビューは行っていない(§4.1)。実施しなかった試験: 単体の `npm ci`・OCR の pytest(uv が PATH に無い)。E2E の 100 m 級の箱(偽 IVION の見本では作れない)。blocked のケースは無し。
- lint: 今回触ったファイルは error 0。リポジトリに残る E001 / E002(ai-label・crop・pano-map・plate・functional-design.md・test-functional.md・test-unit/pano-map.yml・test-unit.yml の大きさ超過)はすべて HEAD 時点からの既存で、このタスクでは増やしていない(test-unit.yml は 53,368 → 53,631 B で、パーツ 1 行の追加分)。
- ドキュメント量: 機能フォルダ 27,180 → 27,248 KB(+68 KB。うち索引 INDEX.md の再生成と結果ファイルを含む)。新規ファイルは詳細設計のパーツ `model-physics-index.md` 17 KB(§65.3〜§65.5 の移動 15 KB + 2 方式の追記)・単体試験仕様 `model-physics-3.yml` 20 KB(17 件)・機能試験仕様 `model-physics-mode.yml` 12 KB(10 件)で、増分の大半は試験仕様(規約 §5 の「書くもの」)。削れるものは無いと判断した。
- 検査: check_docs_yaml・check_test_results・check_unit_test_ids・check_design_refs・check_code_doc_refs・check_code_refs・check_spec_source_paths・check_i18n_key_refs・check_test_env_features・check_doc_links(--fix-task-links の後 0 件)はすべて exit 0。
- 既知の制約(機能設計 §65.13): ビットマップは面から 0.37〜1.37 v 手前で止まり、0.37〜1.37 v 浮いて置かれる(クリアランスを下げて相殺できる)。v = 1 cm のビットマップは上限 128 MiB で約 35 m 四方(2 cm なら約 100 m 四方)。100 m 四方を 1 cm で扱うには 2 段の疎な構造か上限の引き上げが要る(2026-11-08 ユーザーが「複雑にしたくない」として今回は見送り)。
- 版 1 の索引のキャッシュは鍵が合わず、既存の利用者は 1 回作り直しになる。
