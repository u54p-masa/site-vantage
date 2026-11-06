<!-- detailed-design.md の分割パーツ(11. 体積の計算)。目次: ../detailed-design.md -->

## 11. 体積の計算

上位は機能設計 §10([`functional-design/volume.md`](../functional-design/volume.md))で、方式の選択と理由・画面・操作・失敗の振る舞いはそちらが正。単体試験は `test-unit/volume.yml`(UT-900〜999・UT-W500〜)の `design_ref` が本章の § を指す。表示の読み込み(§5.5)・座標変換(§5.6)・世代(§5.7)は本体の決めごとをそのまま使い、ここには体積に固有のプログラムの契約だけを書く。

### 11.1. ファイル構成

| ファイル | 区分 | 責務(持たないもの) |
|---|---|---|
| `src/main/volume-store.ts` | 新規 | 記録の索引と上面の格子のファイルの読み書き(§11.9)。点群もトークンも見ない。サイト ID は数と文字列のどちらでも受ける(鍵へ文字列にしてから入れ、パスには入れない) |
| `src/main/safe-log.ts` | 変更 | 体積の記録の事象 `volumeIndexReset`(索引を読めず退避した)・`volumeWriteFailed`(書けない・退避できない)を足す。引数は事象名だけで、パス・記録の名前・トークンを渡さない(§5.8 の規則どおり) |
| `src/main/ipc.ts` | 変更 | `volume:*` の受け口。`Backend` が `site:open` の成功時に取り回し番号・インスタンス ID・サイト ID の組を控え、`site:close` で捨てる。`instancesRemove` で `VolumeStore.removeInstance` を呼ぶ |
| `src/main/main.ts`・`preload/preload.ts`・`test-hooks.ts` | 変更 | 配線と口の公開。試験の口 `volumeResult()` はレンダラの口を `memoryBudget()` と同じ形で読む |
| `src/main/site-session.ts`・`node-fetcher.ts`・`settings-store.ts` | 変更なし | 読み取りは既存の `cloud:read-*` を通す(§11.4)。記録は `settings.json` に入れない |
| `src/shared/bridge-api.ts`・`result.ts`・`test-probe.ts` | 変更 | チャネル・DTO・`parseVolumeSave`(§11.10)、種別 `storage`(この PC に書けない)、レンダラの口 `volumeResult()`(丸める前の結果と状態) |
| `src/renderer/volume/polygon.ts`・`base-surface.ts`・`quantile.ts`・`volume-grid.ts` | 新規 | §11.3 の純関数 |
| `src/renderer/volume/volume-accumulator.ts`・`volume-protocol.ts`・`volume.worker.ts` | 新規 | 体積の worker の状態(点の振り分けと保持・確定)と 1 通の処理 `handleVolumeMessage`(§11.5)。入口はそれを呼ぶだけ。DOM も three も知らない |
| `src/renderer/volume/volume-reader.ts`・`volume-constants.ts` | 新規 | 階層の展開・読むノードの選択と見積もり・読み込みの待ち行列と予算・進捗(§11.4)。Angular を知らない |
| `src/renderer/view/node-decode.ts` | 変更 | `NodeDecodeInput` に色を作らない指定を足す。指定すると `colors` を長さ 0 で返し、位置は指定なしと同じ |
| `src/renderer/view/view-engine.ts`・`lod-selector.ts` | 変更 | 平面図の `OrthographicCamera` と、描く・大きさを合わせる対象の `activeCamera`。LOD は正射影も受ける(画面上の半径は BE `lod-selector.ts` のオルソの分岐) |
| `src/renderer/view/plan-camera.ts`・`plan-input.ts`・`polygon-editor.ts` | 新規 | 平面図の視点、入力の配線(振り分けは純関数 `planPointerAction`)、ポリゴンの操作の状態機械(§11.7) |
| `src/renderer/view/volume-overlay.ts`・`volume-layer.ts` | 新規 | 重ね表示・ポリゴン・凡例の配列と色の純関数と、three のオブジェクト(§11.8) |
| `src/renderer/view/cloud-view.ts` | 変更 | `update` が両方のカメラを受ける。`loadBudget`(読み込み途中の予算の参照)、`retainedPositions(dataset, name)`(保持しているノードの位置の写し)、`drawnNodes()`(描いているノードの箱・行列・原点・位置。BE `point-pick.ts` の `PickNode` の形)を足す |
| `src/renderer/view/site-view-controller.ts` | 変更 | `setPlan(on)`・重ね表示の差し替え。平面図の間は `CloudNavigator` の `active()` を偽にして `plan-input.ts` に入力を渡す |
| `src/renderer/services/site.service.ts` | 変更 | `readNodeBytes`(`#loadNode` の読み取りの部分を切り出し、復号しない)・`volumeSources()`・`setSiteListener` |
| `src/renderer/services/volume.service.ts` | 新規 | 計測の状態機械(機能設計 §10.4.6)・記録の口・体積の worker の生成と立て直し。状態は signal |
| `src/renderer/app/volume-panel.ts`・`viewport.ts`・`app-shell.ts`・`app.config.ts`・`i18n/{ja,en}.json` | 新規・変更 | 右パネルの節(高さの上限の入力を含む)、平面図と 3D の切り替え・凡例・入力と重ね表示の配線。辞書の名前空間は `volume`。条件の範囲の判定と結果の表し方は `volume-panel.ts` の純関数に置く |
| `e2e/fake-ivion/shapes.ts`・`catalog.ts` | 新規・変更 | 体積が既知の形の点群と、それを置くサイト(§11.13)。製品のコードを読み込まない |
| `vitest.config.ts` | 変更 | 数えない対象に `volume.worker.ts`・`volume-layer.ts` を足す |

### 11.2. 座標と数値精度

- 計算は倍精度で行う。単精度は、復号の位置(ノードの箱の最小の角からの相対。§5.6 の段 3)、worker が持つ点の高さ、重ね表示の頂点と上面の格子のファイルだけとする。
- 計算の原点 `O`: x・y はポリゴンの外接矩形の中心を格子の大きさの倍数へ切り下げた値、z は仮の頂点の高さの中央値を 1 m に丸めた値(仮の高さが 1 つも無ければサイトの箱の下端)。worker の中の量は `O` からの相対で持つ。`O` は `volume.service.ts` が `begin` を作る時点で求める。
- 点の経路: 復号の位置 `l`(単精度)→ ノードの最小の角 `nodeMin`(倍精度)を足してデータセット座標 → `S`(12 項)を倍精度で当ててサイト座標 → `O` を引く。three の行列は通さない。
- 誤差の見積もり: 復号の位置の丸めは根の箱の最長の辺 × 2^-24(1 km で 6e-5 m)以下。サイト座標の絶対値が 1e7 m までなら倍精度の丸めは 2e-9 m 以下。持つ高さは `O` から ±1,000 m の範囲で 6.1e-5 m 以下。格子は 1,000 万までなので、体積は倍精度の素朴な和で足りる。
- 最小二乗は頂点の重心を引いてから正規方程式を作る(サイト座標のまま二乗すると桁が落ちる)。
- 格子の線はサイト座標の格子の大きさの倍数に置く。`O` も倍数なので、相対でも同じ線になる。

### 11.3. 計算の定義

#### 11.3.1. ポリゴン(`polygon.ts`)

- 受け付ける形は機能設計 §10.4.4: 頂点 3〜200、辺どうしが交わらない、頂点どうしと頂点と隣でない辺が 0.01 m 以上離れる、面積 0.01 m² 以上。判定は相対座標の向きの判定(外積の符号)と点と線分の距離の総当たりで行う(200 頂点で足りる)。
- 内外: 偶奇の判定。辺の上の点は内とする。
- 面積: 相対座標の靴紐の公式の絶対値。
- 格子の重み: 格子 1 つとポリゴンの共通部分の面積と重心。ポリゴンを格子の正方形で Sutherland–Hodgman で切って求める(切る側が凸なので、凹のポリゴンでも面積と重心は正しい)。辺が通らない格子は中心の内外で、重み 0 か格子の面積・重心は中心とする。
- ノードとの交わり: ノードの箱(`nodeBox`)を `siteBox` でサイトへ移した外接箱の x・y を 0.3 m 広げた矩形が、ポリゴンと交わるか(矩形の角がポリゴンの内・頂点が矩形の内・辺が交わる)。z は見ない。
- 柱の中の割合(見積もり用): 上の外接箱の x・y を 0.3 m 広げた矩形とポリゴンの共通部分の面積 ÷ その矩形の面積。頂点の円の分は数えない(持つ点の大半はポリゴンの中の点なので)。

#### 11.3.2. 底面(`base-surface.ts`・`quantile.ts`)

- 分位点は順位で取る。昇順で、下位 10% は `ceil(0.10 n) − 1` 番目、上位 5% の値は `ceil(0.95 n) − 1` 番目。その場の選択で求め、整列しない。
- 頂点の高さ: 頂点から水平距離 0.3 m 以内の点の z の下位 10% の値。点が無い頂点は失敗 `vertexNoPoints`(頂点の番号を添える)。
- 頂点の面: 頂点の (x, y, 高さ) に `z = a x + b y + c` を最小二乗で当てる。係数は `O` からの相対で持つ。
- 水平面: `a = b = 0`、`c` は最も低い頂点の高さか入れた数値。

#### 11.3.3. 高さの上限(`base-surface.ts`)

条件 `ceiling` は null(既定。上限なし)、`{ref: 'base', height}`(底面からの高さ。正の数)、`{ref: 'site', z}`(サイト座標の高さ)のいずれか。点の位置での上限の高さ `c(x, y)` を超える点は、上面にも頂点の高さにも使わない。境界の値ちょうどの点は使う。

- `site`: `c = z` で底面に依らないので、worker は点を振り分ける時点で捨てる。
- `base`: `c = 底面(x, y) + height`。底面が決まっていれば(数値の水平面)振り分ける時点で捨てる。底面が頂点の高さで決まるとき(頂点の面・最も低い頂点)は振り分けでは捨てずに持ち、確定で次の順に当てる。
  1. 上限を当てない頂点の候補から頂点の高さと底面を仮に求める。
  2. その底面で `c` を求め、頂点の候補を `c` で落として頂点の高さと底面を求め直す(求め直しは 1 回だけ。下位 10% は上限の近くの点にほぼ依らないので、繰り返さずに確定とする)。
  3. 確定の底面の `c` で格子の点を落としてから上面を取る。
- 上限で候補が無くなった頂点は `vertexNoPoints`、格子の点が無くなれば `noPoints` になる。
- 使った点の数・最大の高さ・補いは、上限で落とした後の点で数える。

#### 11.3.4. 格子と上面(`volume-grid.ts`)

- 格子は外接矩形を格子の線へ広げた範囲の列・行で表し、重みが正の格子だけを使う。列 × 行が 1,000 万を超えたら、`volume.service.ts` が「計算」の時点で `tooLarge` として始めない。
- 点はポリゴンの内のものだけを格子へ振り分ける。頂点の円の内の点は、ポリゴンの内外によらず頂点の候補にも入れる。
- 上面 `t`: 格子の点の z の上位 5% の値。

#### 11.3.5. 補い・体積・高さ

- 補い: 点の無い格子を、8 近傍の値のある格子の平均で埋める。1 回の走査は前の走査の値だけを読み(順序に依らない)、埋まらない格子が無くなるまで繰り返す。点のある格子が 1 つも無ければ失敗 `noPoints`。
- 補った割合 = 補った格子の数 ÷ 重みが正の格子の数。
- 底面の高さ `b` は格子の重みの重心で取る(底面が平面なので、共通部分の上の積分と一致する)。盛り = Σ max(0, t − b) × 重み、掘り = Σ max(0, b − t) × 重み。
- 最大の高さ: 点のある格子の `t − b` の最大(補った格子を含めない)。
- 面積: 靴紐の公式の値。重みの和との差は丸めの範囲で、単体試験で突き合わせる。
- 使った点の数: ポリゴンの内の点の数。

### 11.4. 全解像度の読み取り(`volume-reader.ts`)

対象は、計算を始めた時点で表示しているデータセットの写し(`SiteService.volumeSources()`。ID・名前・木・根の箱・行列・`metadata` の属性と `scale`・`offset`)。表示しているデータセットに準備の済んでいないものがあれば「計算」を押せない。始めた後の表示の切り替えは計算に効かない。

階層の段階:

- 根から木(`NodeTree.nodes`)を辿り、§11.3.1 で柱に交わるノードだけを降りる。子は名前に 0〜7 を足した名前が木にあるもの。段の上限(`MAX_NODE_DEPTH`)は当てない。
- proxy は `SiteService.nodeLoader.loadProxy` で読み、`NodeTree.insert` で表示と共有の木を広げてから同じ名前を辿り直す。表示が先に広げていれば読まない。
- ノードの扱いは `planNode` に従う。`read` を読む一覧に入れる。`skip`(全不可視・点数 0)は読まずに子を辿る。`invalid` は計算の失敗。非表示の点を落とすのは `read` の `mask` だけである。
- 高さの上限で柱を切る: 振り分けで捨てられる上限(`site`、または数値の水平面の `base`)のときは、`siteBox` で移したノードの箱の z の下端が上限の高さより上のノードとその子孫を辿らない(子孫は親の箱に含まれる)。底面が頂点の高さで決まる `base` では切らない(読む前に上限の高さが決まらないため)。
- 見積もり = Σ(`read` のノードの点数 × 柱の中の割合)。見積もり × 8 バイトが 2 GiB を超えたら `tooLarge` で止める。

点の段階:

- 順は段の浅い順、同じ段は見つけた順。結果は順序に依らない。
- 表示が保持しているノード(`CloudView.retainedPositions` が写しを返す)は読まずにその写しを渡す。マスクの後の点なので読んだものと同じになる。
- それ以外は `SiteService.readNodeBytes`(表示と同じ `cloud:read-node`)で読み、`NodeDecoderService.decode` で色を作らずに復号する。
- 同時数: 体積の要求は 8 本まで(部分可視のノードと可視性のある proxy は 2 本)。HTTP の同時数はメインの `ReadGate` が表示と合わせて抑える。
- 予算: `CloudView.loadBudget`(表示と共有の 1 GiB)と体積だけの上限 256 MiB の両方から予約する。見積もりは `nodeLoadBytes` と同じ式。返すのは体積の worker が受け取りを返したとき・失敗・取り消し。予約できなければ次の受け取りを待つ。
- 予算より大きいノード: 体積の読み込みが 0 本のときは、どちらの予算を超えるノードでも 1 本だけ出す(予算より大きいノードや表示の予約で、読み込み途中が 0 のまま控え続けないため)。このとき共有の予算から予約できなければ、そのノードは共有の予算に数えずに出し、返すときも共有の予算へは返さない。
- 失敗: `busy` は 1 秒待って出し直し、失敗に数えない。他の種別(メインの再試行の後)は計算全体の失敗とする。
- 進捗: 機能設計 §10.8 の 3 つの量(塊の数、渡した点の数 ÷ 見積もり、終えた行の数)を `volume.service.ts` へ返す。
- 使い手: 体積の計測のほか、3D モデルと点群の干渉チェック(§61.5)が `FullResReader` を判定の箱の交わり `boxFilter` で使う。読めないノードは口の包みで点 0 のノードにして流す(2026-11-06)。

### 11.5. 体積の worker との受け渡し

体積の worker は 1 本で、`volume.service.ts` が最初の計算で作り、取り消し・失敗では `terminate` して次の計算で作り直す(持たせた点を確実に捨てるため)。表示の復号のプールとは別である。

| 向き | 種類 | 中身 |
|---|---|---|
| → | `begin` | 計算の世代、`O`、相対のポリゴン、格子の起点・大きさ・列・行、底面の条件、高さの上限、データセットごとの行列 12 項、持つ点の上限 |
| → | `node` | 世代、ノードの番号、データセットの番号、`nodeMin`(倍精度)、点数、位置(transfer) |
| → | `finish` | 世代 |
| ← | `ack` | ノードの番号、ポリゴンの内に振り分けた点の数 |
| ← | `progress` | 終えた行の数 |
| ← | `result` | §11.9 の結果の数値(高さの上限で除いた点の数を含む)・頂点の高さ・底面の係数、格子の上面(`O.z` からの相対の単精度。重み 0 は NaN)と補いの印。配列は transfer |
| ← | `failure` | 理由(`noPoints`・`vertexNoPoints` と頂点の番号・`tooLarge`・`invalid`) |

- 世代が今の計算と違う通知は、worker も `volume.service.ts` も捨てる。
- 保持: 点は行ごとの塊の列に(列番号 32 ビット・`O.z` からの高さ単精度)の 8 バイトで持つ。確定は行ごとに、その行の点を列で数え上げて並べ、格子ごとに上位 5% を取る(一時の領域は 1 行分で済む)。頂点の候補は頂点ごとの単精度の列で、同じ上限に数える。
- 上限: 持つ点のバイト数が 2 GiB に達したら、その時点で `tooLarge` を返して点を捨てる。
- worker の例外・`error` イベントは計算の失敗とし、`volume.service.ts` が worker を立て直す。

### 11.6. 状態と取り消し(`volume.service.ts`)

状態と遷移は機能設計 §10.4.6 のとおりで、ここには実装の決めごとだけを書く。

- 計算ごとに世代と `AbortController` を持つ。取り消しは世代を進め、`AbortController` を切り(読み取りは `bridge.service.ts` が `cloud:cancel` を送り、復号の待ちは `NodeDecoderService` が捨てる)、予約を返し、体積の worker を `terminate` する。遅れて届いた応答は世代の照合で捨てる。
- サイトの世代: `SiteService.setSiteListener` がサイトを閉じた・開き直した時点を知らせる。取り回し番号の照合は §5.7 のとおりで、閉じたサイトの読み取りは `aborted` で返る。どちらでも取り消してから「計測していない」へ戻す。
- 条件の signal は底面・高さの上限・格子の大きさをまとめて持つ。結果が古くなる操作(頂点・条件の変更。高さの上限を含む)では、結果と重ね表示を捨てる。開いた記録も同じ。
- 「保存していない結果」は、最後に計算か保存か開いた後に保存していない結果があることとする。

### 11.7. 平面図とポリゴンの操作

- `view-engine.ts` は平面図のカメラを持ち、`activeCamera` を描画・大きさの変更・LOD に使う。カメラの z はサイトの箱の上端 + 1 m、far は箱の高さ + 2 m、near は 0.1 m。
- `plan-camera.ts` の状態は中心の x・y と表示の高さ(m)。初めの当て方・収める・カーソルを保った拡大縮小・平行移動・表示の高さの範囲は機能設計 §10.4.3 で、画面とサイトの座標の変換とあわせて純関数で持つ。
- 透視の視点(`CloudCamera`)と前の平面図の視点は `site-view-controller.ts` が持ち、切り替えで当て直す。計測を終えたら透視の視点へ戻す。
- 置いている間に頂点が 3 つ未満で始点の印をクリックしたときは、閉じず頂点も足さない(何もしない)。
- `planPointerAction` は、押した位置・動いた量(4 px)・ボタン・修飾キー・クリックの回数・当たり(頂点・辺の中点の印・始点の印、8 px)・編集の状態から、機能設計 §10.4.4 の操作を 1 つに決める。`plan-input.ts` は DOM の配線だけを持つ。
- `polygon-editor.ts` の操作は新しい状態か拒否の理由(`intersect`・`tooClose`・`tooMany`・`tooSmall`)を返す。ドラッグの間は仮の形と判定を返し、離した時点で拒否なら操作の前の状態を返す。
- 仮の高さ: 頂点を置いた・動かした時点で、`CloudView.drawnNodes()` の点のうち水平距離 0.3 m 以内の z の下位 10% の値(§11.3.2 と同じ関数)。点が無ければ null(高さ未定の印)。

### 11.8. 重ね表示(`volume-overlay.ts`・`volume-layer.ts`)

- `volume-layer.ts` はポリゴン・上面の格子を 1 つの `Group` に持ち、`Group` を `O` に置いて中身を相対の単精度で持つ(§5.6 の段 4 と同じ理由)。
- ポリゴンは深度の判定をせず、点群の後に描く。平面図では頂点を z に依らず描き、3D では頂点を求めた高さ(未定は仮の高さ)に置く。
- 色分けの「0 付近は白」は、底面からの高さの絶対値が盛りの最大と掘りの最大の大きいほうの 1% 以内のものとする。
- 上面の格子は重みが正の格子ごとの四角形を上面の高さに置く。色の段(盛り・掘り・0 付近)と補った格子の薄さは `volume-overlay.ts` の純関数が持ち、凡例の両端の値も同じ関数から出す。
- 格子が 100 万を超えるときは、表示だけ k × k(k = ⌈√(格子数 ÷ 100 万)⌉)をまとめる(上面は重みで重み付けした平均、補いはまとめた中に補った格子があれば補ったとする)。数値は元の格子で求める。
- 上面の格子の配列は `volume-overlay.ts` の `overlayFor`(結果と色分けの出す・消す → 四角形の配列か null)が作り、`viewport.ts` はその null で格子を外す。
- 結果を捨てたら GPU の資源を返す。

### 11.9. 保存形式(`volume-store.ts`)

置き場は `userData/volumes/<インスタンス ID>/` で、サイトごとに索引 `<サイトの鍵>.json` と、記録ごとの上面の格子 `<サイトの鍵>/<記録 ID>.grid` を置く。サイトの鍵はインスタンス ID と改行とサイト ID をつないだ文字列の SHA-256 の 16 進(サイト ID は数でも文字列でも、その文字列表現をつなぐ)。インスタンス ID と記録 ID はメインが発番した UUID なので、IVION から届く値はパスに入らない。

索引は `{version: 1, records: [...]}` で、記録の項目は次のとおり(数値はすべて有限)。

- `id`・`name`(1〜100 字)・`savedAt`・`computedAt`(ISO 8601。`savedAt` はメインが付ける)。
- `vertices`: `{x, y, z}` の配列(3〜200)。x・y はサイト座標、z は確定の高さか null(数値の水平面で求まらなかった頂点)。
- `conditions`: `base`(`surface`・`horizontal`)、`height`(水平面の数値。最も低い頂点なら null)、`cellSize`(0.05・0.1・0.2・0.5)、`ceiling`(null か `{ref: 'base', height}`・`{ref: 'site', z}`。`height` は正)。
- `datasets`: `{id, name}` の配列。
- `result`: `fill`・`cut`・`area`・`maxHeight`・`points`・`excluded`(高さの上限で除いた点の数。REQ-67)・`filledRatio`(0〜1)・`plane`(`a`・`b`・`c`。`grid` の `origin` からの相対)。
- `grid`: `origin`(`O` の x・y・z)・`x0`・`y0`(格子の起点。`origin` からの相対)・`cellSize`・`cols`・`rows`。

上面の格子のファイルは little-endian で、先頭 16 バイトが目印 `SVVG`・版 1・列・行(各 32 ビット)、続いて `O.z` からの上面の単精度 × 格子数、補いの印 1 バイト × 格子数。長さと列・行が索引と合わなければ、その記録を読めないものとする。

- 読めない記録: 索引の行の形が合わない、格子のファイルが無い・合わない。一覧に `readable: false` で出し、`volume:load` は `invalid` を返し、`volume:delete` だけを受ける。
- 索引そのものを読めない・版が新しいときは `<サイトの鍵>.json.broken` へ退避し(1 世代)、空の一覧と `reset: true` を返す。
- 書き込みは格子のファイルを先に、索引を後に、どちらも `writeJsonAtomic` と同じ一時ファイルと rename で行う。上書きでは古い格子のファイルを索引の書き込みの後に消す。失敗は `storage` で返す。
- `removeInstance` はインスタンスの置き場を丸ごと消す。

### 11.10. IPC

| チャネル | 引数 | 成功の値 |
|---|---|---|
| `volume:list` | `handle` | `{items, reset}`。`items` は `{id, name, fill, savedAt, readable}` を `savedAt` の新しい順 |
| `volume:load` | `handle`・`id` | `{record, top: Float32Array, filled: Uint8Array}` |
| `volume:save` | `handle`・`record`(`id`・`savedAt` を除く)・`top`・`filled`・`overwrite` | `{saved: id}` か `{exists: true}` |
| `volume:delete` | `handle`・`id` | なし |

- `handle` が開いているサイトの番号でなければ `aborted`。ファイルはメインが `handle` とインスタンス ID から決め、レンダラはパスも鍵も渡さない。
- 保存: 同じ名前の記録があり `overwrite` が偽なら `{exists: true}` を返して書かない。真ならその記録の ID を保って置き換える。無ければ新しい ID を発番する。
- `parseVolumeSave` は §11.9 の形と範囲、`top` と `filled` の長さが `cols × rows` と一致すること、格子数が 1,000 万までを確かめ、合わなければ `invalidArgument`。`id` が無い記録の `load`・`delete` は `notFound`。
- 送り手の検査・結果型は §3.2・§3.3 と同じ。戻りに URL とトークンを載せない。

### 11.11. 定数

本文と機能設計 §10 に値を書いたもののほかは次のとおり。置き場は `volume-constants.ts`(保存の検証に使う上限は `shared/bridge-api.ts`)。

| 定数 | 値 |
|---|---|
| 行ごとの塊の大きさ | 65,536 点 |
| 重ね表示の格子の上限 | 100 万 |
| 計算の原点の z の丸め | 1 m |

### 11.12. なぜその構造か

方式の選択(経路・worker・点の持ち方・置き場)の理由は機能設計 §10.1。ここにはプログラムの構造の判断だけを書く。

| 判断 | 採らなかった案と理由 |
|---|---|
| 点を行ごとの塊に持ち、確定を行ごとに数え上げで並べる | 全点を格子の番号で並べ替えると、並べ替えの写しで 1 点 4 バイト以上が増え、2 GiB の数え方が崩れる。格子ごとの可変長の配列は格子 1,000 万で管理の量が点より大きくなる |
| 取り消しと失敗で体積の worker を `terminate` する | 捨てる通知を送る形は、処理中の 1 通が終わるまで点を抱え、例外の後の状態も信用できない |
| サイト座標への移しを worker で倍精度の 12 項で行う | 復号の位置を three の行列で移すと単精度へ落ちる(§5.6 と同じ理由) |
| 置き場をインスタンス ID のフォルダに分ける | インスタンスの削除で記録を消すときに索引を全部読まずに済む |
| 格子のファイルを索引と別に、記録ごとに置く | 一覧を出すたびに格子(最大で 50 MB)を読まない。上書きで他の記録の格子を書き直さない |

### 11.13. 精度の試験に使う既知の形

`e2e/fake-ivion/shapes.ts` が、要件 §4.5 の形の点を作り、`potree-encode.ts` で Potree 2 のノードに組む。単体試験(`decodeNode` の出力を `VolumeAccumulator` へ直接渡す)と偽 IVION のサイトの両方が使う。

- 点の置き方: 地面(z = 0)と形の表面に 0.05 m の間隔の格子点で置き、雑音を加えない。格子点は格子の線から間隔の半分ずらす(点が格子の境に乗ると振り分けが丸めで揺れるため)。地面は頂点を置く外側まで覆う。
- 形: 箱(上面と 4 つの側面。格子に揃えた向きと 30° 傾けた向き)、円錐(側面 `z = H (1 − r ÷ R)`)、逆さの円錐の穴。
- 補い: 箱の上面から円板の領域の点を抜いたもの。
- 高さの上限: 箱の上に、上限より高い位置に別の板(屋根に当たる)を置いたもの。上限を指定すると箱だけの体積になり、指定しなければ板まで上面になる。
- 非表示: 部分可視のノードと全不可視のノードに、山の上に浮く点を入れてマスクで隠す(マスクを当てなければ体積が大きく狂う)。
- 段: 各点を種で決まる段(0〜最深)へ振り、その段で点を含むノードに入れる。一部のノードを proxy の塊に置く。全段を読まないと点が欠ける。
- サイトへの変換: 単位行列と、z 軸まわりの回転と大きな平行移動(サイト座標が原点から 1e6 m 級)の 2 通りで同じ形を置き、結果が一致することで §11.2 を確かめる。
- 期待値は解析解で、許容の幅は要件 §4.5。境界の格子の偏りの見積もりは spec ファイルのコメントに置く。

### 11.14. 対応関係

| 機能設計 | 実装対象 | 本章 |
|---|---|---|
| §10.3・§10.9 | `volume-store.ts`・`ipc.ts`・`bridge-api.ts`・`result.ts`・`volume.service.ts` | §11.9・§11.10 |
| §10.4.2・§10.4.5・§10.4.6 | `volume-panel.ts`・`volume.service.ts`・`viewport.ts` | §11.6 |
| §10.4.3 | `plan-camera.ts`・`view-engine.ts`・`lod-selector.ts`・`site-view-controller.ts` | §11.7 |
| §10.4.4 | `polygon-editor.ts`・`plan-input.ts`・`polygon.ts` | §11.3.1・§11.7 |
| §10.4.5(色分け・凡例) | `volume-overlay.ts`・`volume-layer.ts` | §11.8 |
| §10.5(高さの上限を含む) | `base-surface.ts`・`quantile.ts`・`cloud-view.ts`・`volume-reader.ts` | §11.3.2・§11.3.3・§11.4・§11.7 |
| §10.2・§10.6 | `volume-reader.ts`・`site.service.ts`・`cloud-view.ts`・`node-decode.ts` | §11.2・§11.4 |
| §10.7 | `volume-grid.ts`・`volume-accumulator.ts`・`volume-protocol.ts` | §11.3.4・§11.3.5・§11.5 |
| §10.8・§10.10 | `volume.service.ts`・`volume-reader.ts` | §11.5・§11.6 |
| 要件 §4.5 | `shapes.ts`・`catalog.ts`・`test-probe.ts`・`test-hooks.ts` | §11.13 |

### 11.15. 既知の制約

- 見積もりは外接箱の矩形で柱の中の割合を取るので、データセットが回っていると多めに出る。見積もりで止まらなくても、持つ点が 2 GiB に達すれば止まる。
- 格子 1,000 万のとき、確定の間は重み・上面・補いの印などの格子ごとの配列で数百 MB を別に使う。この分は 2 GiB に数えない。

### 11.16. 単体試験の分け方

単体試験は次の単位で分け、DOM・WebGL・worker の起動を要さずに入力 → 出力で確かめられるようにしてある。

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| ポリゴンと底面と上限 | `polygon.ts`・`base-surface.ts`・`quantile.ts` | 座標と値の配列を直接渡す。原点から遠い座標と近い座標で同じ結果になること |
| 格子と集計 | `volume-grid.ts`・`volume-accumulator.ts`・`volume-protocol.ts` | 点の配列を直接渡す。§11.13 の形は `decodeNode` の出力から渡す。上限の 3 通り(なし・`base`・`site`)と、`base` の確定の順(§11.3.3)を含む |
| 読み取り | `volume-reader.ts` | 偽の木と `NodeLoader`・`readNodeBytes`・予算で、列挙・proxy・`skip`・上限で切るノード・同時数・予算の返し・失敗・取り消しを見る |
| 平面図と操作 | `plan-camera.ts`・`polygon-editor.ts`・`planPointerAction`・`lod-selector.ts` の正射影 | 状態と入力の値だけを渡す |
| 状態と保存 | `volume.service.ts`・`volume-store.ts`・`parseVolumeSave`・`ipc.ts` | 偽の bridge・worker、一時のフォルダ。`ceiling` の検証と保存・読み出しの往復を含む |
| 重ね表示 | `volume-overlay.ts` | 格子の配列から色と配列とまとめ方を見る(`volume-layer.ts` は数えない) |
