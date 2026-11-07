# 3D 表示の右クリックから多角形・矩形(+ 高さ)の立体を水平 / 垂直で描き、3D モデルとして保存・管理し、保存後も頂点と高さを直せるようにする

- ID: 20261107-site-vantage-model3d-draw
- 種別: feature-add
- 機能: site-vantage
- 起票: 2026-11-07(ユーザー指示「右クリックで 多角形を追加(描画) と 矩形を追加(描画)をできるようにして。スペースクリアを追加するときのように多角形(プラス高さ)と矩形(+ 高さ)を追加できるようにしてほしい。水平と垂直が欲しい。描画したオブジェクトは 3D モデルの一つとして管理できるようにして。ただし、描画は保存後も頂点や高さを編集できるようにして。」、続けて「bundle-editor で点群のマスク領域を指定しているときのやり方の方がいいかも」)
- 状態: done

## 1. 要望

1. 3D 表示の右クリックのメニューに「多角形を追加」「矩形を追加」を足し、多角形 / 矩形 + 高さの立体を描けるようにする。
2. 描く面の向きに水平と垂直を持つ。
3. 描いた立体を 3D モデルの 1 つとして保存・管理する。
4. 保存後も頂点と高さを直せるようにする。
5. 描き方の作法は bundle-editor の点群マスク(ボリューム)の指定に合わせる。

## 2. 前提・判断

- 設計: 要件 `requirements/model3d-draw.md`(§3.69〜§6.69。REQ-1060〜REQ-1069・AC-1520〜AC-1527)、機能設計 `functional-design/model3d-draw.md`(§69)、詳細設計 `detailed-design/model3d-draw.md`(§69)、単体試験仕様 `test-unit/model3d-draw.yml`(UT-7600〜UT-7653)を新設し、目次と §13.11.1(メニュー)・§13.10.1(行)・§14.5.1(読み込み)・§19.3.4(配置の記録)に追記した。§69 は目次の末尾(§68)の次。
- 保存の形: ファイル名 `draw.svdraw`。中身は mmview2 cad-draw の `draw.json` と同じ three.js の `Object3D.toJSON()` の JSON(面の `Mesh` と辺の `LineSegments`、頂点は範囲の中心が原点)で、根の `userData.svDraw` に `{ format: "sv-draw", version: 1, shape: "polygon" | "rect", orientation: "horizontal" | "vertical", points: [[x, y], ...], height }` を置く。points は局所の XY(m)、高さは局所の +Z。SiteVantage は `userData.svDraw` から組み直し、JSON の中のジオメトリは読まない。
- 拡張子を `.json` にしなかった理由: SiteVantage は `.json` を 3D モデルの形式として受けず(REQ-99)、STEP の変換結果の兄弟のファイル名(`<名前>.json`)に使っているため。中身の形は `draw.json` と同じなので three の `ObjectLoader` で読める(試験 UT-7611 で確かめた)。
- 配置の記録: 位置は描く面の上の形の範囲の中心、向きは描く面の向き(水平は回転なし)、スケール 1。属性は配置ダイアログからのほかの配置と同じものに `mmviewSourceType` = `draw`、`mmviewCadFilename` = `draw.svdraw`。
- 既定の高さ: 水平 1.0 m(床から上へ)、垂直 0.2 m(壁から手前へ。bundle-editor の垂直のボリュームの厚みの既定と同じ値)。範囲は 0.01〜100 m、0.001 m に丸める。
- 向きの決め方: 水平は最初にクリックした点を通る水平面。垂直は最初にクリックした点の面の法線(点群は周りの点の当てはめ `fitPlaneAt`、メッシュ・モデルは当たりの法線。3D モデルの配置の手がかりと同じ式)を水平に倒し、カメラの側へ向けた向きを n にする鉛直面で、u = 真上 × n、v = 真上。水平の成分が 0.3 未満なら視線の逆を水平に倒す。向きは頂点 0 個のときだけ操作パネルで替えられる。
- 描き方(bundle-editor に合わせた所): 閉じる距離 10 px、頂点の上限 64、自己交差の拒否と赤の破線、矩形のドラッグ / 2 回のクリック(5 px 未満はクリック、辺 0.05 m 未満は待ち)、Enter・ダブルクリック・最初の頂点で閉じる、Backspace・Escape、頂点・中点・角・高さの取っ手(当たり 12 px)、頂点のドラッグが交わる形なら離した時点で戻す、立体の線は点群の手前を実線・裏を点線、色(橙 #ff9a2e・赤 #ff4040・水色 #29b6f6)。
- bundle-editor との意図的な差: 道具の列とマスクの一覧を持たず右クリックから入って 3D モデルとして管理する。垂直は 2 点でなく最初の点の面の向きで面を決め、多角形も描ける。高さは描く面から片側(上・手前)へだけ伸ばす(bundle-editor は面を厚みの中央にする)。回転と本体の取っ手を持たない(保存後のギズモで行う)。線は 1 px(画面で一定の太さの線を使わない)。多角形の頂点のクリックは 3D 表示の既存の 3 px の判定(見回しは 5 px を超えてから)。
- mmview2 cad-draw との意図的な差: ポリラインを持たない(立体だけ)、最初の 3 点で面を決めず向きを先に選ぶ、頂点の追加の一時停止を持たず左ドラッグを見回しにする、配置ダイアログで位置・補正の節を出さず検証もかけない、保存後も編集できる、3D 表示に頂点の番号を出さない(操作パネルの頂点の一覧に出す)。配置ダイアログの題「描画モデル作成」と確定「作成」は mmview2 の辞書と同じ値。
- 保存後の編集: 一覧の描画モデルの行の「描画を編集」(属性編集の左)で、配置の置き場のファイルを読んで行の今の位置・向き・スケールで面に戻し、そのモデルを 3D 表示で隠して直す。保存は目録の新しい操作 `saveDrawing` で同じ記録のファイル(役 model・同じ名前)と位置・向きを読んだ版を条件に上書きし、表示中なら読み直す。直した後の位置は形の範囲の中心へ合わせ直し、局所の値はスケールで割り戻す。未保存の移動・回転・スケールがあれば一緒に保存される。
- 3D モデルとしての扱い: 読み込みの入口(`ModelLoader.load`)が `.svdraw` を読むので、一覧・表示・ロック・ギズモ・再配置・干渉チェック・簡易物理・保存・複製・削除・属性編集はほかのモデルと同じ処理がそのまま働く。ライブラリへの登録とファイルの選択からの配置は対象外(`.svdraw` は 13 の拡張子に入れない)。属性編集で補正を替えると描いた位置からずれる(描画モデルでは補正を替えない前提)。
- 入力の取り合い: 描画の持ち手は持ち手の列の先頭(`SiteViewController.useDraw`)。描画の間は 3D モデルの持ち手を計測の道具を選んだ間と同じく退かせる(`measureTool` の判定に描画中を足した)。パノラマの表示では描かない(メニューに出さない)。
- 衝突への配慮: `viewport.ts` は `menuChosen` の分岐・`#startDraw` の追加・`measureTool` の 1 行・テンプレートの `[draw]` と `<sv-model3d-draw-panel />` だけで、帯のテンプレートと `#startPano` は触っていない。辞書は新しい名前空間 `model3dDraw` と `model3d.menu.drawPolygon`・`model3d.menu.drawRect`・`model3d.row.drawEdit` の追加だけ。`bridge-api.ts` の設定は触らない(描画の状態は設定に保存しない)。
- 後回し(ユーザー指示): E2E の実行・UI 画像の撮り直し・機能試験仕様 / 総合試験仕様の更新(AC-1520〜AC-1527 の総合試験は「未定」)。
- 残した課題: 描いた立体の線の太さ(1 px)と頂点の番号の 3D 表示、斜めの面(bundle-editor の自由のボリューム)、描いた後の向きの変更、回転の取っ手、ライブラリへの登録、属性編集で補正の節を描画モデルに出さないこと。実物での見え方と操作感(とくに垂直の面の向きと高さの取っ手)は実物レビューで確かめる。

## 3. 変更

- コード(新規): `src/renderer/view/model3d/draw-geometry.ts`・`draw-model.ts`・`draw-session.ts`・`draw-controller.ts`・`draw-layer.ts`、`src/renderer/services/model3d-draw.service.ts`、`src/renderer/app/model3d/draw-panel.ts`。
- コード(変更): `view/model3d/model-loader.ts`(svdraw)、`view/model3d/model3d-layer.ts`(`setDrawHidden`)、`view/site-view-controller.ts`(`useDraw`・`applyDrawCursor`)、`services/placement-catalog.service.ts`(`saveDrawing`・`NOTICE_DRAW`)、`app/model3d/view-menu.ts`・`model3d-ui.ts`・`model3d-row.ts`・`model3d-panel.ts`・`place-dialog.ts`、`app/viewport.ts`、`app.config.ts`、`i18n/{ja,en}.json`。
- 文書: 上の §2 の設計の新設と追記、`test-unit.yml`(`meta.parts` と実行の行)。
- テスト(新規): `test/renderer/view/model3d/draw-geometry.test.ts`・`draw-model.test.ts`・`draw-session.test.ts`・`draw-controller.test.ts`、`test/renderer/services/model3d-draw.service.test.ts`、`test/renderer/app/model3d/draw-sources.test.ts`。変更: `test/renderer/app/model3d/model3d-ui.test.ts`(アイコンの名前)。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`: いずれも exit 0。
- `node scripts/build.ts`: 成功。
- `npx vitest run`(描画の 6 ファイル): 69 件 pass。`test/renderer test/shared` の全体: 301 ファイル 3,630 件 pass。
- `check_docs_yaml.py`・`check_design_refs.py`・`check_code_doc_refs.py`・`check_i18n_key_refs.py`・`check_unit_test_ids.py`(いずれも `--feature site-vantage`): exit 0。`check_spec_source_paths.py` のエラー 6 件は worktree に `ng-apps/node_modules` が無いことによる mmview2 の spec の分で、本タスクと無関係。
