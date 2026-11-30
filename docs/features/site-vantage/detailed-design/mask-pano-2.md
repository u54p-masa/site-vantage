<!-- detailed-design.md のパーツ(§73 マスクの続き 6。§73.24〜 パノラマの 2D マスク(統合の手順 4c)の続き)。節番号(§)は通し番号。§73.18〜§73.23 は mask-pano.md。目次: ../detailed-design.md -->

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
4. `#write` で 1 回の `mask:save` にまとめる。3D の区画は書き始めるときの列から消し、2D のマスクを消すときは `#write` の `panoNext` に関数を渡して書き始めるときの `masks2d` から消す(消さないときは今の値のまま書き戻す。§73.18.3)。残すマスクは読んだ値のまま(知らない項目も残す)。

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
