<!-- detailed-design.md のパーツ(§62.26 スペースクリアの作成・編集中の点群の見せ方)。節番号(§)は通し番号。§62.1〜§62.14 は hide-volume.md、§62.15〜§62.23 は hide-volume-session.md、§62.24 は hide-volume-fill.md、§62.25 は hide-volume-orientation.md。目次: ../detailed-design.md -->

### 62.26. 作成・編集中の点群の見せ方

機能設計 §62.4.11(パーツ hide-volume-session.md)と、そこから直した §62.4.2・§62.4.10・§62.5・§62.8・§62.9。手本は mmview2 の `pc-hide-volume-point-display.service.ts`・`pc-hide-volume-shader.ts`(編集中の行と見せ方の分岐)・`pc-hide-volume-op-body.html`・`.scss`(区画 `.point-display`)と pointcloud-hide-volume 詳細設計 §4.23。作成・編集中の立体を形の表の除去の行の後の 1 行に詰め、除去の判定の後に同じ式で中か外かを見て、外の点を描かない・中の点の色を置き換える。値は表示設定の `panels.hideVolume` に持つ。

#### 62.26.1. 設定(`src/shared/bridge-api.ts`・`src/main/settings-store.ts`)

- `HideVolumePanelSettings` に `pointsInsideOnly: boolean`(「クリア領域内の点群のみ描画」)と `pointsHighlight: boolean`(「クリア領域の点群をハイライト表示」)を足す。`DEFAULT_SETTINGS.panels.hideVolume` はどちらも `false`。
- `parseHideVolumePanelPatch`: 知るキーに 2 つを足し、どちらも `undefined` か真偽でなければ全体を拒む(null)。受けたキーだけを返す。
- `readHideVolumePanel`: 真偽ならその値、ほかは既定(`false`)へ落とす。読んだだけでは書き戻さない(`fill` と同じ)。
- 重ね方は既存の `panels.hideVolume` と同じ(`SettingsStore.patch` と `mergeSettings` がキーごとに重ねる)ので、片方だけの変更でもう片方は変わらない。

#### 62.26.2. 形の表と材質(`view/hide-volume.ts`・`view/cloud-material.ts`)

| 名前 | 中身 |
|---|---|
| `HIDE_TABLE_HEIGHT` | `HIDE_MAX_VOLUMES + 1`(65)。行 0〜63 が除去の立体、行 64 が作成・編集中の立体 |
| `HIDE_EDIT_ROW` | `HIDE_MAX_VOLUMES`(64) |
| `HIDE_HIGHLIGHT_RGB` | `[1, 0, 1]`(マゼンタ #ff00ff。mmview2 と同じ) |
| `HidePointDisplay` | `{ insideOnly, highlight }` |
| `hideOrigin(shapes, edit = null)` | 先頭の上限の立体に edit(あれば)を加えた全部の隅の最小を 1 m に切り下げる。どちらも無ければ原点 |
| `packHideTable(shapes, origin, out?, edit = null)` | 除去の行の詰め方(§62.25.4)のまま、edit を行 `HIDE_EDIT_ROW` に同じ形で詰める。edit が null なら行 64 は 0 |
| `hidePointOutcome(p, shapes, edit, display)` | 頂点シェーダと同じ順の CPU の写し(単体試験の基準)。`hiddenByShapes` が真なら `'removed'`、edit が null か見せ方が 2 つとも偽なら `'normal'`、`shapeContains(edit, p)` が偽で `insideOnly` なら `'outside'`、真で `highlight` なら `'highlight'`、ほかは `'normal'` |

- 共有の uniform に `uHideEditInside`(bool、既定 偽)と `uHideEditHighlight`(bool、既定 偽)を足す。ノードの uniform は足さない(作成・編集中の行も `uHideMatrix` で移した同じ p で判定するため)。
- 頂点シェーダ: 立体 1 行の判定を `bool svInside(vec3 p, int i)`(写像の 3 列で局所へ戻し、高さ → 外接矩形 → 偶奇。§62.5 の式そのもの)に切り出し、`svHidden(p)` は除去の行のループで `svInside(p, i)` を呼ぶ。
- `main` の順: `vec3 hideP = (uHideMatrix * vec4(position, 1.0)).xyz;` を求め、`uHideCount > 0 && svHidden(hideP)` で描かない(今までどおり)。続いて `uHideEditInside || uHideEditHighlight` のときだけ `bool inEdit = svInside(hideP, 64)` を求め、`uHideEditInside && !inEdit` なら切り取りの空間の外へ置いて戻り、`uHideEditHighlight && inEdit` なら `vColor` をマゼンタに置き換える。その後に範囲の判定(`uRangeFar`)。`vColor` は main の先頭で色の選び方から決めた後なので、色の選び方によらず置き換わる。
- ピックの条件(`isPointHidden`・`cloudPickable`・`hiddenAt`)には足さない(見た目だけを変える。機能設計 §62.4.11)。

#### 62.26.3. `CloudView.setHideEdit`

- `setHideEdit(edit: HideShape | null, display: HidePointDisplay)`: 控えて `#applyHide()` を呼ぶ。`setHideShapes(shapes)` も控えてから同じ `#applyHide()` を呼ぶ。
- `#applyHide()`: 当てる edit を「edit があり、見せ方のどちらかが真」のときの edit、ほかは null とする(2 つとも偽の間は表に入れず、原点を動かさない)。`hideOrigin(除去, 当てる edit)` で原点を求めて `packHideTable(除去, 原点, テクスチャの配列, 当てる edit)` を書き、`needsUpdate`、`uHideCount` を除去の数、`uHideEditInside`・`uHideEditHighlight` を「当てる edit があり、その見せ方が真」にする。除去の数が 0 でないか当てる edit があり、原点が変わったら載っているノードの `uHideMatrix` を全部書き直す(選び直さない。§62.6 と同じ)。
- `hideEditApplied`: 今の `uHideEditInside`・`uHideEditHighlight` の値(試験の口)。

#### 62.26.4. `HideVolumeService`

| 持つもの・操作 | 中身 |
|---|---|
| `pointDisplay` | `computed`。設定の `panels.hideVolume` の `pointsInsideOnly`・`pointsHighlight` を `{ insideOnly, highlight }` にする(2 つの値が同じなら同じとみなす) |
| `editShape` | `computed`。セッションの `shape`(置く前・セッションが無ければ null)を `HideShape`(基準の点・向き・局所の頂点・底面・上面)にする。形が変わるたび(ドラッグの途中を含む)に変わる |
| `togglePointsInsideOnly()`・`togglePointsHighlight()` | 今の値を反転して `settings.patch({ panels: { hideVolume: { <その鍵>: 値 } } })` を 1 回呼ぶ(押した側の鍵だけ)。セッションの有無を見ない。`SettingsService` の楽観の重ねで `pointDisplay` がすぐ変わる |

- セッションの開始・置く・終わり・保存では設定を書かない(`#put` の `hideVolume` の書き込みは今までどおり)。

#### 62.26.5. 3D 表示の配線(`viewport.ts`)

- effect: `hide.editShape()` と `hide.pointDisplay()` を読み、`controller.view.setHideEdit(edit, display)` を呼んで描き直しを頼む(`setHideShapes` の effect と同じ形)。見せ方は `CloudView` の共有の uniform なので、下段のペインの点群にも同じに効く(§62.1)。主の 3D 表示がパノラマの表示かは見ない(点群を描かないので見た目に出ない)。

#### 62.26.6. 操作パネル(`app/hide-volume-ops-panel.ts`)と辞書

- `pointDisplayBlock(kind: 'cloud' | 'pano')`(`view/hide-volume-session.ts`): `'pano'` なら `'panorama'`、`'cloud'` なら null。
- 部品は `PanoViewService` を注入し、`pointDisplayReason = computed(() => pointDisplayBlock(kind()) === null ? null : i18n.t('hideVolume.editor.reason.pointDisplayPanorama'))`。
- 原文の置き場: 知らせの行の `@if` の後、`.save-row` の前に、セッションの中の `@if`・`@switch` の外で置く。

| 要素 | 原文 |
|---|---|
| 区画 | `<div class="point-display" role="group" data-testid="hide-volume-point-display">`。`aria-labelledby` は見出しの ID(`reasonId('pointDisplayLabel')`) |
| 見出し | `<span class="point-display-label">` に `hideVolume.editor.pointDisplay.title` |
| 2 つを包む要素 | `<div class="point-display-checks" data-testid="hide-volume-point-display-checks" [svTooltip]="pointDisplayReason()">` |
| チェック | `<label class="point-display-row" [class.disabled]>` の中に `<input type="checkbox" class="point-display-check">`(`data-testid` は `hide-volume-points-inside-only`・`hide-volume-points-highlight`、`[checked]` は `hide.pointDisplay()` の値、押せないときは `aria-disabled="true"` と `aria-describedby` で `reasonId('pointDisplay')` を指す)と文字の `<span class="point-display-text">`(`hideVolume.editor.pointDisplay.insideOnly`・`.highlight`) |
| 理由の要素 | `pointDisplayReason()` があるとき、ほかの理由と並べて `<span class="float-btn-reason" [id]="reasonId('pointDisplay')">` |

- 押せないボタンを `aria-disabled` で描いてハンドラの先頭で捨てる規則(§62.20.2)をチェックにも当て、ネイティブの `disabled` は使わない。`toggleInsideOnly(e)`・`toggleHighlight(e)` は `pointDisplayReason()` が null のときだけサービスの toggle を呼び、どちらの場合も `e.target.checked` を `hide.pointDisplay()` の値へ戻す(押せないときに四角だけが変わらないように)。
- CSS は mmview2 の `.point-display` の値: `.point-display { display: flex; flex-direction: column; gap: 5px; }`・`.point-display-label { font-size: 13px; line-height: 19px; color: var(--muted); }`・`.point-display-checks { display: flex; flex-direction: column; }`・`.point-display-row { display: flex; align-items: center; gap: 6px; min-height: 23px; font-size: 13px; cursor: pointer; }`・`.point-display-row.disabled { opacity: 0.4; cursor: default; }`・`.point-display-check { flex: none; margin: 0; cursor: inherit; }`・`.point-display-text { min-width: 0; }`。区画の上に線を引かない。
- 辞書(名前空間 `hideVolume`、ja / en とも mmview2 の `pcHideVolume.editor.pointDisplay.*`・`pcHideVolume.editor.reason.pointDisplayPanorama` と同じ文言): `hideVolume.editor.pointDisplay.title`・`hideVolume.editor.pointDisplay.insideOnly`・`hideVolume.editor.pointDisplay.highlight`・`hideVolume.editor.reason.pointDisplayPanorama`。mmview2 の `pointDisplayUnavailable` は持たない。

#### 62.26.7. 試験の口

- `HideVolumeProbe` に `points: HidePointsProbe` を足す: `{ insideOnly, highlight, blocked: 'panorama' | null, applied: { insideOnly, highlight } }`。`viewport.ts` の `#probeHideVolume` は `{ ...hide.pointDisplay(), blocked: pointDisplayBlock(panoView.kind()), applied: controller.view.hideEditApplied }` を返す。
- `parseHideVolumeProbe` は `points` のキーの過不足・真偽でない値・知らない理由(`'panorama'` か null でない)を全体の null にする。

#### 62.26.8. 単体試験の分け方

単体試験は test-unit/hide-volume-8.yml の UT-8690〜UT-8697 に置く。

| ケース | 対象 | 試し方 |
|---|---|---|
| UT-8690 | 設定の既定・変更の検証・読み直し・保存と重ね(§62.26.1) | 実物の `SettingsStore` を一時フォルダで、`mergeSettings` |
| UT-8691 | `HIDE_TABLE_HEIGHT`・`HIDE_EDIT_ROW`・`packHideTable` の行 64・`hideOrigin` の edit(§62.26.2) | 純関数の値 |
| UT-8692 | `hidePointOutcome` の 4 通り・除去の先・edit が無いとき・高さの外(§62.26.2) | 純関数の値 |
| UT-8693 | 頂点シェーダの `svInside` の共有と main の順、2 つの uniform の既定と共有(§62.26.2) | 原文の照合、実物の材質 |
| UT-8694 | `CloudView.setHideEdit` の uniform・表の行 64・原点とノードの行列(§62.26.3) | WebGL なしの実物の `CloudView` |
| UT-8695 | `HideVolumeService` の `pointDisplay`・`editShape`・toggle の書き込み(§62.26.4) | 偽の bridge の上の実物の `SettingsService` |
| UT-8696 | `pointDisplayBlock`・操作パネルの原文・CSS・ハンドラ・辞書(§62.26.6) | 原文と辞書の照合 |
| UT-8697 | 口 `points` の検証と `viewport.ts` の配線の原文(§62.26.5・§62.26.7) | `parseHideVolumeProbe`、原文の照合 |
