<!-- detailed-design.md のパーツ(§65.14〜§65.15 3D モデルの簡易物理の区画と処理の流れ、§65.24 判定の表示の残り方と色)。節番号(§)は通し番号。§65〜§65.13・§65.16〜§65.19 は model-physics.md、§65.3〜§65.5 は model-physics-index.md、§65.20〜§65.23 は model-physics-ground.md。目次: ../detailed-design.md -->

§65 の区画と処理の流れ、判定の表示の残り方と色の部分。全体は [detailed-design/model-physics.md](model-physics.md)。

### 65.14. 区画(`model-physics-panel.ts`)

- 部品 `sv-model-physics-panel`。入力は無く、`ModelPhysicsService`・`CropService`・`I18nService` を読む。`model3d-panel.ts` が区画の最下部に置き、サイトを開いている間はモデルを選んでいなくても出す。見た目は操作パネルの `.op-block` に揃える。
- 節の形: 見出しの帯に畳む矢印と題のボタン `model-physics-collapse`(`aria-expanded` が signal `expanded`。既定 false)と入切 `model-physics-toggle` を置き、クロップの案内 `model-physics-need-crop` は帯のすぐ下(畳んでいても出す)。状態行・判定の行・作り直す / 中止・「下に落とす」・詳細設定は `@if (expanded())` の中。`expanded` と詳細設定の `open` はどちらも部品の signal で保存しない(部品を作り直すと畳む)。
- 入切の行: 「下に落とす」と詳細設定の壁ずり・積み重ね・当たりの相手 2 つは `.row`(左に `.name` のラベル、右に `.switch` の中の `input type=checkbox role=switch` と `.track`)。形と色はクロップの欄(`crop-popover.ts`)のスイッチと同じ。「下に落とす」は `checked`・`disabled`・`aria-disabled="true"` に固定し、`aria-labelledby` でラベルを指す(落とす向きは `down` だけで、値を変える口を持たない)。
- 判定の行の当たり(`j.kind === 'hit'`)はクラス `hit` を付け、文字 `var(--app-fg)`・太さ 600、地 `color-mix(in srgb, var(--state-danger-text) 16%, var(--panel-bg))`、左の帯 `inset 3px 0 0 var(--state-danger-text)` にする(mmview2 の判定の行と同じ組)。
- テスト ID(機能設計 §65.4・§65.9.1): `model-physics`(枠)・`model-physics-collapse`・`model-physics-toggle`・`model-physics-status`(`data-state` に `indexState`、`data-points` に `indexCount` の数。方式によらず同じ属性)・`model-physics-rebuild`・`model-physics-cancel`・`model-physics-settings`(折りたたみ。開閉は保存しない)・`model-physics-voxel`・`model-physics-mode`(v の隣の選択欄。値は `points`・`bitmap`)・`model-physics-occupancy`・`model-physics-clearance`・`model-physics-step`・`model-physics-grid`・`model-physics-support`・`model-physics-fallback`・`model-physics-slide`・`model-physics-stack`・`model-physics-target-cloud`・`model-physics-target-models`・`model-physics-drop-down`・`model-physics-outside`。判定の結果は状態に `model-physics-judgement`(`data-kind`・`data-contacts`)で添える。
- 数値の欄は打った都度、受けられる値だけをサービスへ渡し、受けない値では欄の文字を残す(§61.8 と同じ)。v・クリアランス・段差・格子は cm、割合は % で見せ、保存は m と 0〜1。
- 辞書 `modelPhysics` のキー: `title`・`toggle`・`needCrop`・`status.off`・`status.building`(`{percent}`)・`stage.hierarchy`・`stage.points`・`stage.voxel`・`stage.tile`(`{stage}`・`{i}`・`{n}`。「{stage}・タイル {i} / {n}」)・`status.ready`(`{count}`・`{v}`。`points`)・`status.readyBitmap`(`{count}`・`{v}`。`bitmap`。「索引: 構築済み({count} ボクセル・v {v} cm・ビットマップ)」)・`unreadable`(`{n}`)・`status.stale`・`status.noCrop`・`rebuild`・`cancel`・`settings`・`voxel`・`mode.points`・`mode.bitmap`・`occupancy`・`clearance`・`step`・`grid`・`support`・`fallback.boxBottom`・`fallback.floorZ`・`slide`・`stack`・`targetCloud`・`targetModels`・`direction.down`・`outside.stop`・`outside.free`・`judgement.hit`・`judgement.edge`・`judgement.outside`・`failed.hierarchy`・`failed.invalid`・`failed.tooMany`・`failed.tooLarge`(「索引が大きすぎます(上限 1 GiB)。v を大きくするか、箱を小さくしてください。」)・`failed.memory`。`mode.*`・`fallback.*`・`outside.*`・`targetCloud`・`targetModels` の値は見出しを含む文(例「支持面が無いときの落下先: 箱の底面」)で、見出しだけのキーは持たない。`settings` は「詳細設定」、`direction.down` は「下に落とす」のスイッチのラベル「下に落とす」。文言の正は機能設計 §65.4・§65.9.1・§65.10。ja と en の両方に足す。
- 方式の選択欄は v と同じく開いているサイトの値を見せ、変えたら `setMode` を呼ぶ。状態行の構築済みの文言は索引の方式(`stats` の方式)で `status.ready`・`status.readyBitmap` を選ぶ(設定の値でなく、出来ている索引の方式で選ぶ。作り直しの間に古い索引の文言が設定と食い違わないため)。
- 構築中の状態行: `progress` に `tile` があれば段階を `stage.tile` で包み(i は終えたタイルの数 + 1 で n を超えない)、% は (`tile.done` + 今のタイルの割合) / `tile.total` で出す(タイルを等分する。今のタイルの割合は `voxel` 以外の段の `done` / `total`、`hierarchy` の段は 0)。`voxel` の段は今までどおり。 % の式は純関数 `physicsBuildPercent(progress)` として export し、値で試験する。
- 試験の口: `shared/test-probe.ts` の `PhysicsProbe` に `index: { kind, count } | null`(索引が無ければ null)を足し、`viewport.ts` の `physics()` がサービスの索引から埋める。E2E が方式とボクセルの数を確かめる。
- 試験の口 `physicsTuning({tile?, chunk?})`: `Model3dRendererProbe` に置き(test-hooks のビルドだけ)、`viewport.ts` が `ModelPhysicsService.setTuning` へ渡す。値はサービスが持ち、再起動で既定(`PHYSICS_TILE_M`・`PHYSICS_INDEX_CHUNK_BYTES`)に戻る。渡さない項目は今の値のまま。受けるのは `tile` が 1 m 以上の有限の数、`chunk` が 64 KiB 以上 `PHYSICS_INDEX_CHUNK_BYTES` 以下の整数で、範囲の外の項目は無視する。サイトを開く前に呼んでも効き、次の構築(タイルの一辺)と次の保存・読み込み(`-put-chunk` の塊と `-read` の 1 回の `length`)から使う。走っている構築と読み書きは替えない。

### 65.15. 処理の流れ

#### 65.15.1. 配置のクリック

- 置く: 3D 表示のメニューの「3D モデルを追加」「3D モデルライブラリから追加」と、ライブラリのドロップで配置ダイアログを開くとき、`viewport.ts` は当たり(点・源・法線・視線の向き)を手がかりとして要求に添える。「原点を合わせて 3D モデル読込」は手がかりを添えない(落とさない)。ダイアログは置いた行の ID が返ったら、手がかりがあれば `queueDrop` に渡す(位置の欄を変えていれば法線を外して上向きとして扱う)。表示の読み込みが済んで層に載ったら、コントローラが `takeQueued` → `dropAt` → 位置を当てて `#commit` する(未保存の変形になる。機能設計 §65.6.1)。
- 再配置(`#relocateAt`): 移動制限が「垂直のみ」なら落とさず、位置を当てた後に `judge` で当たりだけを示す。それ以外で対象が 1 件なら、再配置の計画(移動制限・基準点・姿勢補正)で xy と姿勢を決めた後、当たりを手がかりにして `dropAt` を `keepXY` で呼び、返った位置を当てて `#commit` する。xy は §13.19 の計画のままで、横向きの面だけ壁に最も近い面がクリアランスだけ離れるまでずらす(§65.10 の 1)。基準点が面で壁に付けたモデルが半分の幅ぶん浮かず、原点が中心に無いモデルもずれないためである。
- `dropAt` が `outside` を返したら位置を変えず、判定なしの上掛けにする。

#### 65.15.2. ドラッグと変形の確定

- `#gizmoBegin`: `active()` で対象が 1 件なら `dragBegin`(高さマップと相手の候補を用意し、p0 = 押した時の位置。移動・回転では当たったまま始まる移動の規則 `startContactRule` を押した時の姿勢で 1 回作って持つ。§65.12.2)。同時変形では呼ばない。
- `#gizmoChanged`: 尺度でなければ、ギズモが外側へ書いた姿勢を to として `dragMove` を呼び、返った位置と四元数を外側へ書き戻して from を更新する。尺度は姿勢を変えずに当たりだけを求める。どちらも返った判定で上掛けと接触点を当てる。
- `#gizmoEnd`: 取り消しなら上掛けと接触点を消して今までどおり押した時へ戻す。確定なら、自由移動・Z の軸だけ・回転・尺度の後は `settle` で落とし直した位置を当て(尺度なら先に形を作り直す)、判定を当ててから `#commit` する。
- 数値の入力・± のボタン・同時変形の後: 位置は変えず、`judge` の結果を上掛けと接触点に当てる。同時変形ではいっしょに動かしたモデル全部(`[drag.id, ...drag.others]`)をそれぞれ塗る。

```mermaid
sequenceDiagram
    participant G as TransformGizmo
    participant C as Model3dController
    participant S as ModelPhysicsService
    participant W as sweep
    participant L as Model3dLayer
    G->>C: onChange(外側の姿勢 = to)
    C->>S: dragMove(id, from, to)
    S->>W: 刻みごとに 落とし直し + 当たり
    W->>W: 当たれば 二分探索 → 壁ずり(接線 → 向きの探索)
    W-->>S: 通れる姿勢・当たり
    S-->>C: 位置・判定
    C->>L: 外側の姿勢を書き戻す・上掛け・接触点
    C->>C: from = 返った姿勢
```

### 65.24. 判定の表示の残り方と色

- `dragMove`(`model-physics.service.ts`): `sweepMove` の戻りが `free`(当たったまま始まった移動で、規則 B が悪くならないとした)で、当たりがあり種類が `edge` でなければ、当たり無し(null)として `#outcome` に渡す。`judgement` は null、`PhysicsOutcome` の `kind`・`contacts` は null、`models` は空になり、コントローラは上掛けと接触点を外す。`stopped`・`slid` の当たりと `edge` は今のまま出す。
- `settle(id)`: 呼んだ時の `judgement` が同じ `id` の `edge` なら、落とし直す前の外側の位置を控える。`#drop` の戻りの位置が null(支持が無い・落とす向きが下でない)か、控えとの距離が `SETTLE_MOVED_EPS`(1e-6 m)以下なら、`judgement` を元の `edge` に戻し、戻りの `kind` を `edge`・`contacts` を null・`models` を空にして返す(位置は `#drop` の戻りのまま)。それ以外は `#drop` の戻りのまま。手がかりの無い `#drop` は `outside` を返さない。接地の控え(§65.22)は `#drop` が書いたまま。
- 色(`physics-marks.ts`): 上掛けと接触点の材質の色は `displayColor(hex)`(`new Color().setHex(hex, LinearSRGBColorSpace)`)で作る。材質はモジュールを読んだ時に作るので、`view-engine.ts` が色の管理を切る前に作られても 16 進の値を linear へ直さない。`PHYSICS_OUTSIDE_COLOR` は `0xe0e0e0`。
