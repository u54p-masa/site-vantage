# 干渉チェックの UI と 3D モデルのフローティングパネルを mmview2 とまったく同じにする

- ID: 20261107-site-vantage-collision-ui-mmview2
- 種別: feature-modify
- 機能: site-vantage
- 起票: 2026-11-07(ユーザー指示「干渉チェックの UI は mmview2 とまったく同じにして。」「3D モデルのフローティングパネルのデザインも全く同じにして」)
- 状態: done

## 1. 要望

1. 干渉チェックの UI を mmview2 の操作パネルの操作モード「干渉チェック」とまったく同じにする。
2. 3D モデルの操作パネルのフローティングパネル(浮いた窓)のデザインを mmview2 の 3D モデルの枠とまったく同じにする。

## 2. 前提・判断

- mmview2 と SiteVantage の差分は Explore エージェント 2 本で洗い出し(構造・順・class・CSS の値・アイコン・辞書・片側だけにあるもの)、その一覧に沿って写した。
- 干渉チェックは「操作パネルの下の別枠」から「操作モードの 1 つ」へ移した。ショートカット「干渉チェック」(重なった四角の絵)、中身(実行・結果クリア → 結果 → 付記 / 判定中 → 接地面マージン・球半径・BBox マージン → 底面をマージンから除外・マージンプレビュー・モデルを非表示・干渉球を点滅表示)、下の段の「干渉チェックの自動実行」、文言とツールチップ(title)、CSS の値をすべて mmview2 の原文から写した。
- SiteVantage にだけあった「中止」ボタン・進み具合の棒・見出し「干渉チェック」・「干渉した点を表示」・箱の大きさ / 処理の時間 / 間引きの要約の行・理由の見える行は、mmview2 に無いので外した(判定を止めたいときは「結果クリア」か選択の解除で止まる。理由は「実行」のツールチップに出す)。
- mmview2 の「球半径」は干渉球の大きさ(可視化)なので、赤い点の大きさ(直径 = 2 × 半径、距離で変わる)に写した。判定は箱のまま。
- 「マージンプレビュー」(前後の箱と接地面のガイドの破線)、「干渉球を点滅表示」(500 ms)、「干渉チェックの自動実行」(300 ms の間引き、控えている間は「判定中」の行)を新しく実装した。mmview2 の「表示中の点で先に判定し、残りを API で取得する」段階的な結果と、モデルごとの条件の記憶(POI の属性)は写さない(SiteVantage は全解像度を 1 本で読み、記録の属性に書かない)。
- 操作モード「干渉チェック」は mmview2 と同じく、ロックを外した表示中のモデルで同時変形が OFF で判定中でないときだけ選べる(SiteVantage は前はロックに依らず実行できた)。判定中は全ショートカットを押せなくする。同時変形を ON にすると「移動」へ移して黄色の行を出す。モードを離れると「モデルを非表示」を戻し、自動実行が OFF なら結果も消す。
- 操作パネルは mmview2 と同じく、ショートカットを 1 行(既定の幅で 4 つ)だけ見せて ▲▼・ホイール・「すべて表示」で送る形にし(`mode-shortcut-layout.ts`・`svFitText` を写した)、変形できない(ロック・非表示)ときはショートカット・座標系・入力を描かない。見出しは mmview2 の埋め込みの見出し(26 px・`--surface`・13 px の太くない題)に改め、ロック・表示は `sv-model3d-head-actions` に切り出して窓と共有した。
- 浮いた窓は mmview2 の枠の写し: 幅 280 px(前は 340)・角丸 8 px・影 `0 2px 10px rgba(0,0,0,.18)`、26 px の移動ハンドル(移動の印 + モデルの名前。題「3D モデルの操作」は廃止)の右端にロック・表示・「右パネルへ埋め込む」・閉じる(選択を外す)を重ね、ふちで伸縮できる(最小 280 × 64。幅を設定 `panels.model3d.width` に覚え、高さは覚えない)。窓の中では操作パネルの見出しを描かない。「切り離す」「パネルに戻す」の文言は mmview2 の「フローティング表示にする」「右パネルへ埋め込む」に、切り替えのアイコンも mmview2 の `popOut`・`dockIn` に改めた。
- mmview2 のリボン由来のアイコン(移動・回転・スケール・再配置・座標系)は線の端と角を丸めるので、`M3D_ICON_ROUND` で同じにした。
- mmview2 との残る差(意図的): ツールチップは吹き出し(libTooltip)でなく title。ボタン・入力のフォントは SiteVantage の `font: inherit`(mmview2 は UA 既定)。移動ハンドルの POI のアイコンは配置に画像が無いので移動の印で固定。窓の既定の位置(中央パネルの左上 16・16)は変えない。
- ユーザー指示により、E2E の実行・UI 画像の撮り直し(`ui/model-collision.png`・`ui/model3d-floating.png`)・機能試験仕様(`test-functional/model-collision.yml` は旧い `model-collision-summary` などを指す)・総合試験仕様の更新は後でまとめて行う。既存の E2E `e2e/model-collision.spec.ts`・`e2e/model3d-floating.spec.ts`・`e2e/model3d.spec.ts` は旧い UI を前提にしているので、そのときに直す。
- exe のビルドと実機の確認は別の Windows PC で行う(コミット・push まで)。

## 3. 変更

- 要件: `requirements/model-collision.md`(§3.61 導入・REQ-980・982〜985・§4.61・§5.61・§6.61)、`requirements/model3d-floating.md`(§3.64 導入・REQ-1020・1023・AC-1443・§6.64)。
- 機能設計: `model-collision.md`(§61 導入・§61.2・§61.3 注記・§61.4(操作モードへ書き直し、§61.4.1〜§61.4.4)・§61.6・§61.7・§61.9・§61.10・§61.11)、`model3d-floating.md`(§64.4・§64.5・§64.6・§64.8)、`model3d-2.md` §13.10.2。
- 詳細設計: `model-collision.md`(§61 導入・§61.1・§61.2・§61.3・§61.6・§61.7・§61.8・§61.10・§61.11)、`model3d-floating.md`(§64.1・§64.2・§64.3・§64.4・§64.5)、`model3d-3.md`(§14.14.1・§14.14.3・§14.14.7・§14.14.9)。
- 単体試験仕様: `test-unit/model-collision.yml`(UT-6800・6810・6811・6812・6814 を改め、UT-6815〜6817 を足す)、`test-unit/model3d-ui.yml`(UT-1572・1577・1582 を改め、UT-1591 を足す。帯を UT-1599 まで)、`test-unit/model3d-floating.yml`(UT-6950〜6953 を改め、UT-6954 を足す)。
- コード(renderer): `model-collision/collision-judge.ts`(条件 6 項目・`parseSphereRadius`・`previewBoxes`)、`collision-summary.ts` 削除、`services/model-collision.service.ts`(書き直し: 自動実行・モードの出入り・隠し・プレビュー)、`view/model3d/collision-points.ts`(球半径の直径)、`view/model3d/collision-preview.ts` 新規、`view/model3d/model3d-layer.ts`(大きさ・点滅・プレビュー)、`app/model3d/model-collision-panel.ts`(mmview2 の写しへ書き直し)、`app/model3d/model3d-ops-panel.ts`(見出し・ショートカットの行送り・干渉チェックの枝・自動実行・showOps・movedNotice)、`app/model3d/mode-shortcut-layout.ts`・`fit-text.ts`・`model3d-head-actions.ts` 新規、`app/model3d/model3d-floating.ts`(書き直し)、`app/model3d/model3d-ops-host.ts`、`app/model3d/model3d-icon.ts`(round・線ごとの幅)、`app/model3d/model3d-ui.ts`(アイコン・`M3D_ICON_ROUND`・`modeShortcuts`)、`model3d-dock/floating-layout.ts`(280・26・64・幅)、`services/model3d-scene.service.ts`(`OperationMode` に `collision`)、`app.config.ts`(`mode` の口と effect)、`i18n/{ja,en}.json`(`model3d.collision` を mmview2 の文言へ書き直し、`model3d.ops.shortcut*`・`model3d.dock.move`、`dock.undock`/`dock` の文言)。
- コード(shared/main): `shared/bridge-api.ts`(`Model3dPanelSettings.width`・`SETTINGS_LIMITS.model3dPanelWidth`・`isModel3dPanelWidth`・既定 280)、`main/settings-store.ts`(`readModel3dPanel` の幅)。
- テスト: `test/renderer/services/model-collision.service.test.ts`、`test/renderer/view/model3d/model3d-layer-collision.test.ts`、`test/renderer/app/model-collision-panel.test.ts`、`test/renderer/model-collision/collision-judge.test.ts`、`test/renderer/app/model3d/model3d-ui.test.ts`、`test/renderer/app/model3d/mode-shortcut-layout.test.ts` 新規、`test/renderer/app/model3d/model3d-clone-sources.test.ts`、`test/renderer/app/model3d-floating-sources.test.ts`、`test/renderer/model3d-dock/floating-layout.test.ts`、`test/main/model3d-panel-settings.test.ts`、`test/main/settings-store.test.ts`、`test/shared/bridge-api.test.ts`。

## 4. 確認

- `tsc --noEmit`(renderer / node / test)、`node scripts/build.ts`、関係する vitest を HEAD 由来の index の内容から作った隔離ツリーで実行して合格。
- `check_docs_yaml.py --feature site-vantage`・`check_design_refs.py --feature site-vantage`・`check_unit_test_ids.py --feature site-vantage`・`check_code_doc_refs.py --feature site-vantage`・`check_i18n_key_refs.py --feature site-vantage`・`check_spec_source_paths.py` を実行。
- 実機(Windows の exe)の見た目の確認はユーザー。
