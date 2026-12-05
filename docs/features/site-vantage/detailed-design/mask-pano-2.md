<!-- detailed-design.md のパーツ(§73 マスクの続き 6。§73.24〜§73.25 パノラマの 2D マスク(統合の手順 4c)の続きと E2E)。節番号(§)は通し番号。§73.18〜§73.23 は mask-pano.md。目次: ../detailed-design.md -->

### 73.24. 区画「マスク」の追加のメニューと、パノラマのマスクの一覧

段 4c(設計 `docs/integration-step4-design.md` §5.11 の「入口」「一覧」)のうち、右パネルの区画「マスク」(`src/renderer/app/mask-panel.ts`。§73.5)に足す部分。コマンドバーの「追加」をメニューにし、一覧の 3D の区画の後にパノラマのマスクを並べ、2D のマスクの件数の 1 行(4a の `mask-masks2d`)を消す。

| ファイル | 持つもの |
|---|---|
| `src/renderer/app/mask-pano-rows.ts`(新規) | 行の純粋な組み立て(`maskPanoRows`・`maskPanoSummary`・`maskPanoPlaceText`) |
| `src/renderer/app/mask-panel.ts` | 「追加 ▾」のメニュー、パノラマのマスクの行、両方に効く絞り込み・並び・まとめての操作 |
| `src/renderer/services/mask.service.ts` | `removeMany` の 2D のマスクの分、輪郭・ホバーのパノラマのマスクの id、`viewPano` |

#### 73.24.1. 行(`mask-pano-rows.ts`)

```ts
type MaskPanoPlace = { kind: 'ok'; label: string } | { kind: 'missing' } | { kind: 'hidden' };
interface MaskPanoRow { id; name; summary: string; pano: MaskPanoPlace; canOpen: boolean }
interface MaskPanoRowsCtx { shown: ReadonlySet<number>; datasets: readonly { id; label }[]; t }
function maskPanoRows(masks: readonly MaskPanoView[], ctx: MaskPanoRowsCtx): readonly MaskPanoRow[];
```

- 並びは `MaskService.masks2d` の順。
- `name` は `maskPanoDisplayName(順の番号, name, t)`(§73.19.3)。名前の無いマスクは一覧の順で 1 から「パノラマのマスク N」。表示だけで、保存では書かない(§73.21.3)。
- `summary`(`maskPanoSummary`)は「方式 強さ°」(ぼかす・モザイク。強さを省けば core の `defaultStrengthDeg`。小数 1 桁)か「べた塗り」。
- `pano`: `imageId` が null なら `missing`(「(パノラマが見つかりません)」)、開けるパノラマ(`PanoViewService.panos()` の imageId。非表示と、表示していないデータセットのものを除く)に無ければ `hidden`(「(表示していないパノラマ)」)、あれば `ok` で、ラベルは 4b の当たるパノラマの一覧と同じ `maskHitRows`(§73.13.4)の「データセットの名前 #番号」(データセットの行が無ければ `mask.attr.hits.dataset`)。
- `canOpen` は `pano.kind === 'ok'`。

#### 73.24.2. 「追加 ▾」のメニュー

`mask-add` を押すとメニュー(`mask-add-menu`、`role="menu"`)を開け閉めする。作りと見た目は計測の区画の書き出しのドロップダウン(`measure-panel.ts` の `.export-menu`)と同じ値で、右寄せのコマンドバーの中なので右端に揃える。ボタンには ▾ を添え、`aria-haspopup="menu"`・`aria-expanded` を持つ。

| 項目(`data-testid`) | 文言 | 押すと | 押せない |
|---|---|---|---|
| `mask-add-volume` | 区画(3D) | 今の追加(`add()` → `startCreate(null)`。§73.5.2) | `canEdit` が偽 |
| `mask-add-pano-rect` | パノラマに描く(矩形) | `startPanoCreate('rect')`(§73.21.1) | `canEdit` が偽か、パノラマの表示でない(`PanoViewService.kind() !== 'pano'`) |
| `mask-add-pano-polygon` | パノラマに描く(多角形) | `startPanoCreate('polygon')` | 同上 |

- パノラマの 2 つは、パノラマの表示でないときツールチップに「パノラマの表示で使えます」(`mask.add.panoOnly`)。
- `canEdit` が偽のとき `mask-add` は押せない姿のままで、押してもメニューを開かない(押せない条件は 3D の区画と同じ: セッションの間・書き出しの間・プロジェクトが読めていない)。
- 項目を押すとメニューを閉じる。押せない項目の押下は捨て、メニューは開いたまま。外の押下(`document:pointerdown` で `.add-menu-wrap` の外)と Esc で閉じる。
- 開いている間に `canEdit` が替わる(セッションを始めた・書き出しを始めたなどで偽になる)と閉じる(`addMenu` は `canEdit` を源にした `linkedSignal`。押せない `mask-add` の下にメニューを残さない)。
- 3D ビューの右クリックのメニューは変えない(設計 §5.11)。

#### 73.24.3. 一覧と操作

- 3D の区画の行の後に、見出し「パノラマのマスク」(`mask-pano-heading`)と行(`mask-pano-row`)。見出しは見せる行(絞り込みの後)が 1 件以上のときだけ出す。行は チェック(`mask-pano-row-check`)・名前・編集中の印・要約(`mask-pano-summary`)・パノラマの欄(`mask-pano-place`。開けない行は誤りの色)・輪郭の目(`mask-pano-outline-toggle`)・編集(`mask-pano-edit`)。見た目の class は 3D の区画の行と同じ。
- 「マスクはありません」は 3D の区画とパノラマのマスクがどちらも 0 件のとき、「条件に合うマスクはありません」は見せる行がどちらも 0 件のとき。まとめての削除のボタンは、どちらかが 1 件以上で出す。
- 行のダブルクリック(チェック・ボタンの上は除く): `canOpen` なら `MaskService.viewPano(id)`。描いたパノラマを `#openPano(imageId, centerOf(shape))` で開く。中心は `ViewPano.quaternion` で回した向きのサイトの点(`latLonTarget`。§73.19.4)で、`PanoViewService.open(imageId, { target })` は視野角を今のまま保つ(`look` は画角も替えるので使わない)。今のパノラマでも向きを替えるために開き直す。見つからない・開けないなら偽。
- 編集: `panoEditDisabled(row)` は `!canOpen`・`canEdit` が偽・セッションで直している行(`panoSession().start.id`)で真。押すと `startPanoEdit(id)`(描く先のパノラマへ移ってから始める。§73.21.1)。開けない行のツールチップは「描いたパノラマを開けないため使えません」(`mask.panoRow.cannotOpen`)。
- 輪郭の目・ホバー: 3D の区画と同じ `MaskService.outlined`・`hoverId` を使う(id はどちらも uuid で重ならない)。`setOutlined`・`setOutlinedMany`・`setHover` は 3D の区画とパノラマのマスクの両方の id を受ける。読み込んだ直後は輪郭を出さない(新しく読んだ 3D の区画と同じ)。保存の後は、残る 3D の区画とパノラマのマスクの id に絞る(`#applySaved` は `masks2d` を替えた後に呼ぶ)。写真の上の輪郭は §73.23.4 の層がこの値を読む。
- 名前の絞り込み・並び: 3D の区画とパノラマのマスクのそれぞれに同じ `visibleHideVolumes(rows, query, sort)` を当てる(グループの順は 3D が先のまま)。
- すべて選ぶ: 見せている行の両方の id を足す。`checkedIds` は 3D の区画、続けてパノラマのマスクの、一覧に残る id。表示・隠すは `setOutlinedMany(checkedIds, on)`。
- まとめての削除: 見せている行のうちチェックした行から、直している 3D の区画(`editingId`)と直しているパノラマのマスク(`panoEditingId`)を除いた id を、混ぜて `removeMany(ids)` に渡す。

`MaskService.removeMany(ids)`(§73.4.3 を広げた):

1. 消せるもの(`#removable`) = 3D の区画のうち客のセッションで直していないもの + 2D のマスクのうちパノラマのマスクのセッションで直していないもの(一覧の順、区画が先)。0 件なら確かめずに偽。
2. 確認(`confirmRemoveMany`)は両方を合わせた件数で 1 回。
3. 確認を待つ間に読み直した・書き出しを始めたら偽。始まったセッションの区画・マスクは外し直す。
4. `savePano` で 1 回の `mask:save` にまとめる。両方の列を関数で渡し、書き始めるときの区画と `masks2d` から消す(2D のマスクを消さないときは今の値のまま書き戻す。§73.18.5)。残すマスクは読んだ値のまま(知らない項目も残す)。

#### 73.24.4. 埋め込みの操作パネル

メニューか行の編集からパノラマのマスクのセッションを始められたら(`startPanoCreate` が真・`startPanoEdit` が真で解けた)、`panels.hideVolume.dock` が `embed` で、右パネルが閉じているか区画が `mask` でなければ、`panels.right` を `{ open: true, section: 'mask' }` にする(3D の区画の右クリックの「マスクを追加」と同じ。§73.6.2)。区画から始めるので普通は開いているが、行の編集はパノラマへ移るのを待つ間に区画が替わることがある。開いていれば書かない。埋め込みの宿は、よそのセッションの区画が `mask` のときに出る(§62.28.7)。

#### 73.24.5. 書き出しを押せない理由

`exportBlock` の `mask2dTarget`(§73.18.5。見つからないマスクが 1 つでもある)のツールチップは「パノラマが見つからないマスクがあります」(`mask.export.block.mask2dTarget`)。区画の「書き出し…」は `exportBlock` が null でないので押せない(§73.9.3)。行を消すか、合う bundle で開くと押せる。

#### 73.24.6. 文言

`mask.add.volume`・`mask.add.panoRect`・`mask.add.panoPolygon`・`mask.add.panoOnly`・`mask.panoRow.heading`・`mask.panoRow.missing`・`mask.panoRow.hidden`・`mask.panoRow.cannotOpen` を `ja.json`・`en.json` に足し、件数の行の `mask.panel.masks2d` を消した。

#### 73.24.7. 単体試験

test-unit/mask-8.yml の UT-9698〜UT-9704。区画の試験(`test/renderer/app/mask-panel.test.ts`)は作り物の `MaskService`・`PanoViewService`・`SiteService` の上で部品を TestBed なしで作り、テンプレートは原文で見る。

| ID | 対象 | 方法 |
|---|---|---|
| UT-9698 | `maskPanoRows`・`maskPanoSummary`・`maskPanoPlaceText`(§73.24.1) | 純粋な関数と日本語の辞書 |
| UT-9699 | 「追加 ▾」のメニュー(§73.24.2) | 押下の口と原文 |
| UT-9700 | 見出し・行・開けない行(§73.24.3) | 押下の口と原文 |
| UT-9701 | 両方に効く絞り込み・並び・まとめての操作(§73.24.3) | 押下の口 |
| UT-9702 | `MaskService` の `removeMany`・輪郭・ホバー・`viewPano`(§73.24.3) | 本物の `HideVolumeService` と作り物の bridge・パノラマの表示(`mask-pano-session.test.ts`) |
| UT-9703 | 書き出しを押せない理由(§73.24.5) | 押下の口と辞書 |
| UT-9704 | 埋め込みの区画を開いたままにする(§73.24.4) | 設定の patch を数える |

書き直した 4a の試験: UT-9425(「追加」の押下は `toggleAddMenu()`、`add()` はメニューの `mask-add-volume`)、UT-9428(件数の行が無いこと)。

統合の残りの直し(段 4c から残したもの。test-unit/mask-8.yml の UT-9990〜UT-9999):

| ID | 対象 | 方法 |
|---|---|---|
| UT-9990 | `lonDelta`・`centerOf`・`outlineOf` のちょうど 180° の向き、`removeVertex` の範囲の外の番号(§73.19.1・§73.19.3) | 純粋な関数と core の `unwrapLongitudes` |
| UT-9991 | `latLonToScreen` の平行投影とカメラの面に近い向き(§73.19.4) | 純粋な関数 |
| UT-9992 | 名前の前後の空白・移りの知らせ(§73.21.2・§73.21.3) | 本物の `HideVolumeService` と `MaskService`(`mask-pano-session.test.ts`) |
| UT-9993 | `savePano` の関数の渡し方と、まとめての削除と保存の重なり(§73.18.5・§73.24.3) | 同上 |
| UT-9994・UT-9995 | `maskPanoReadable` と、プレビューに添えるマスク(main・レンダラ。§73.18.2・§73.18.4) | 純粋な関数、作り物のホスト・bridge |
| UT-9996 | 「追加 ▾」のメニューを `canEdit` の替わりで閉じる(§73.24.2) | 押下の口 |
| UT-9997 | 輪郭の色の定数の共有と、処理の欄の文字の大きさ(§73.23.5・§73.22) | 原文 |
| UT-9998 | 共有のモードの欄 `sv-mode-shortcuts`(§14.14.7) | 部品を注入の文脈で作り、入力を signal の原始の口で入れる。原文 |
| UT-9999 | 置き方の状態機械の試験の穴(自己交差かつ極を囲む形を閉じる・矩形の確かめの枝・矩形の `onFirst`・矩形の 2 回目がダブルクリックの間。§73.20) | 純粋な関数 |

UT-9431 には、共有の部品への切り出しで失った「下書きが null なら欄を出さない」の確かめを戻した。

### 73.25. パノラマの 2D マスクの E2E

段 4c(§73.18〜§73.24)を、作ったアプリと本物の CLI で通して見る(機能試験 FT-5065〜FT-5071・FT-5150、`test-functional/mask-pano.yml`)。見本と前提は 4b の E2E(§73.17.1)と同じ(`makeSampleBundle({ panoLevels: 'doubling' })`。地点 3 つ、正距円筒、データセット 1 つ)。キューブのパノラマは見本に無いので、キューブの上の描き方は単体試験(画面の球は正距円筒の 1 枚。§73.23.6)だけで見る。

| ファイル | 中身 |
|---|---|
| `packages/app/e2e/mask-pano.spec.ts`(新規) | FT-5065〜FT-5071・FT-5150(統合の残りの直しで足した) |
| `packages/app/e2e/support/mask.ts` | 段 4c の部品(§73.25.2)を足す |
| `src/shared/test-probe.ts`・`src/renderer/app/viewport.ts` | レンダラの試験の口(§73.25.1。`__SV_TEST_HOOKS__` のビルドだけ) |

#### 73.25.1. レンダラの試験の口

`RendererProbe` に `MaskPanoRendererProbe` を足す(main の口は通さず、E2E がページの中で直に呼ぶ)。

| 口 | 中身 |
|---|---|
| `maskPano()` | `{ panos, masks, session }`。`panos` は開けるパノラマの `imageId`(`PanoViewService.panos` の順)。`masks` は `MaskService.masks2d` の `id`・`name`(持つマスクだけ。無ければ null)・`imageId`・`shape`。`session` は `panoSession()` の `kind`・`start.tool`・`imageId()`・`points`(置いている途中の点の数。矩形の 1 つ目の隅の後は 1)・`shape()`・`mode()`・`notice()`・`away()`・`saveBlock()`(セッションが無ければ null)。3D 表示ができる前は null |
| `maskPanoScreen(lat, lon)` | 今のパノラマの緯度・経度が写る描く面の CSS px(`latLonToScreen`。§73.19.4)。パノラマの表示でない・カメラの後ろ・有限でない値は null。E2E は、押した画面の位置と保存した形の頂点・隅を、この口で突き合わせる(画素の色から推し量らない) |
| `panoOpen(imageId)` | `PanoViewService.open(imageId)`(向きは今のまま)。置いている間の左クリックは印の上でもマスクの点になる(§73.23.2)ので、置いている途中にパノラマを移るのはこの口で行う |

#### 73.25.2. 試験の部品(`e2e/support/mask.ts`)

| 口 | 中身 |
|---|---|
| `maskPano(a)`・`panoScreen(a, lat, lon)`・`openPanoById(a, imageId)` | 上の 3 つの口。`openPanoById` は `currentId` が替わり `loading` が偽になるまで待つ |
| `pickAddMenu(a, item)`・`startPanoMask(a, tool)` | 「追加 ▾」を開いて項目を押す。パノラマの 2 つは、置く前のセッション(`points` 0・`shape` null)と案内文が出るまで待つ |
| `clickView(a, dx, dy)` | 描く面の中央からのずれの位置を押し、500 ms 待つ(続くクリックをダブルクリックにしない) |
| `panoMode(a, m)`・`savePanoMask(a)` | 操作パネルの `mask-pano-mode-*`(見えなければ「すべて表示」を開く)、`mask-pano-save` を押してセッションが終わるまで待つ |
| `maskPanoRows(a)` | 行の `data-id`・名前・要約・パノラマの欄 |

#### 73.25.3. ケースの作り

- 描く所は、パノラマの表示に入って yaw 0°・pitch 0° へ向けた画面の中央の近く(極から遠く、±180° の継ぎ目に掛からない)。継ぎ目と極の扱いは単体試験(§73.19・§73.20)だけで見る(見本は単色の部屋で、継ぎ目と極の近くで押した位置の写りを画面から確かめる手掛かりが無い)。
- 置いた後の向きの替えは見回しのドラッグで行う(`turnTo`)。動きが 3 px 以内のドラッグはクリックになり、置いている間なら点を置く(§73.23.2)。FT-5069 は、パノラマを移った後に向きを替えずにクリックする(`panoOpen` は向きを保つ)。
- **FT-5065**: 置いた矩形の 4 隅を `maskPanoScreen` で画面へ写し、押した 2 点がどれかの隅から 3 px 以内。名前を替えて保存した後、ファイルの `masks2d[0]` の `target.dataset` が見本のフォルダ名(`map-room`。レンダラへは出さず、main が書く)、`panorama.method` が `gaussian`(core の `newMaskPanorama()`)、`shape` がセッションの形と同じ。起こし直し(`AppHandle.close()`・`launch()`・入口の行の `instance-open`)の後も行・口・ファイルが同じ。
- **FT-5066**: 4 点を置いた時点では閉じず、Enter で閉じる。i 番目の頂点が i 番目のクリックから 3 px 以内。
- **FT-5067**: 別のパノラマへ移って yaw 150°・pitch 20° を見た後、行の名前をダブルクリックする。描いたパノラマへ戻り、矩形の中心(緯度・経度の中点)が描く面の中央から 4 px 以内、視野角は前のまま(§73.24.3 の `{ target }` で開く)。
- **FT-5068**: 矩形と多角形を 1 つずつ保存して書き出す。レポートの `masks2d` は行と同じ id の順の 2 件で、`panoramas` がどちらも 1(描いたパノラマだけに当たる)。
- **FT-5069**: 多角形の 2 点の後に別のパノラマへ移ると、`points` 0・`imageId` null・`notice` `panoChanged` と知らせの行。移った先のクリックで描く先が移った先になり、知らせが消える。
- **FT-5070**: 置く前のセッションの間、マスクの「追加」とスペースクリアの「追加」が `aria-disabled`(よそのセッション。§62.28.7)。キャンセルで両方押せる。逆に、スペースクリアのセッションの間はマスクの「追加」がメニューを開かない。
- **FT-5150**: 置いた矩形の、2 回目に押した位置に最も近い隅を 8 歩で (+40, +30) px ドラッグする(形状編集の持ち手。§73.23.3)。形が替わり、離した位置がどれかの隅から 3 px 以内、`notice` は null。別のパノラマへ移ると `away` が真で「このマスクは別のパノラマにあります」、形は残る。[そのパノラマへ戻る]で描く先へ戻り `away` が偽。区画を「計測」に替えてもセッションは続き、計測の道具(`measure-kind-point`)を選ぶとセッションが保存せずに閉じる(app.config.ts の排他の effect。§62.22)。
- **FT-5071**: 点群の表示でメニューを開くと、区画(3D)は押せ、パノラマの 2 つは `aria-disabled` でツールチップ「パノラマの表示で使えます」。押しても始まらず、メニューは開いたまま、Esc で閉じる。パノラマの表示では始まる。
