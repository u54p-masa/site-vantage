# パノラマの表示の右クリックのメニュー(点は奥行きの画像から)と、IVION と同じ法線の向きのカーソルの円盤

- ID: 20261107-site-vantage-pano-cursor-menu
- 種別: feature-add
- 機能: site-vantage
- 起票: 2026-11-07(ユーザー指示「パノラマ表示でも右クリックメニューきくようにして。点はデプスマップからとって。あと法線をしめすディスクを出して。これは IVION と同じようにして。」)
- 状態: done

## 1. 要望

1. パノラマの表示でも右クリックのメニュー(3D モデル読込など)が効くようにする。指した点はパノラマの奥行きの画像(デプスマップ)から取る。
2. カーソルの位置の面に、面の法線を示す円盤を出す。見た目と振る舞いは IVION と同じにする。

## 2. 前提・判断

- IVION の円盤の見た目は、ワークスペース内に写しが無かったので、dev04 の IVION が指す CDN のバンドル(12.1.5)を取得して `CursorLayer` の定義を読み、同じ値にした: 半径 0.15 m・24 分割の白い円(不透明度 0.5、深度を比べない)と高さ 0.05 m の側面の筒(`cursor_side.png` と同じ 1 × 8 の 3 本の輪の模様)、画面での直径の上限 50 px(`CURSOR_MAX_PX_SIZE`)、`lookAt(位置 + 法線)` で向ける、法線の無い当たりはカメラの側を向く。NavVis の画像ファイルは配布物に入れず、同じ画素の値を `DataTexture` で作る。
- IVION は点群・メッシュの当たりで法線を得るが、SiteVantage のパノラマの表示は点群を隠しているので、法線も位置も奥行きの画像(1,024 × 512 の正距円筒、mm。遮蔽 §20.5.12 と同じもの)から求める。法線は隣の画素(左右・上下 2 px)の位置の差の外積で、物の縁(距離の差が 20%・最小 5 cm を超える)と値なしの側は中心で代え、両側とも無ければ視線の逆向き(IVION の既定と同じ)にする。
- 右クリックは点群の表示の調停と同じく「3 px 以内で離したとき」に開く。`PickSource` に `pano` を足し、配置の手がかりと再配置の面合わせは `cloud` のときだけ点群の面の当てはめを行い、`mesh`・`pano` は当たりの法線を使う。「パノラマで見る」は出さない。メニューが開いている間の押下・Escape・ホイールはメニューを閉じるだけにする(Escape で点群の表示へ戻らない)。
- 円盤は印の重ね(`mark-overlay.ts`)に描くので写真を描き直さず、ドラッグの間も追う。副ペインのパノラマは奥行きを読まないので出さない。点群の表示の円盤は IVION にもあるが、今回の指示はパノラマの表示なので足していない(残した課題)。
- ユーザー指示により、E2E の実行・UI 画像の撮り直し・機能試験 / 総合試験仕様の更新は後でまとめて行う。試験の口 `panoView` にカーソルの面を足すのは `test-probe.ts` が別セッションの作業中なので、E2E を直すときに行う(`PanoViewController.cursor` のゲッターは用意した)。
- exe のビルドと実機の確認は別の Windows PC で行う(コミット・push まで)。

## 3. 変更

- 要件: `requirements/pano-map.md`(REQ-316 を改め、REQ-1041・REQ-1042・AC-1010・AC-1011・§6.20.2 を足す)、`functional-design.md` の REQ → § の表。
- 機能設計: `functional-design/pano-map.md`(§20.3.5 を改め、§20.3.8 カーソルの円盤・§20.3.9 右クリックのメニューを足す)、`functional-design/model3d-2.md` §13.11.1。
- 詳細設計: `detailed-design/pano-map.md`(§21.1 の表、§21.4.3 の口と入力、§21.4.8 のメニュー、§21.4.18 新設、§21.5 の定数、§21.6)、`detailed-design/model3d-2.md` §14.6.3(`PickSource` の `pano`)。
- 単体試験仕様: `test-unit/pano-marks.yml` に UT-4346〜UT-4349。
- コード: `src/renderer/view/pano-surface.ts`(新規)、`src/renderer/view/pano-cursor.ts`(新規)、`src/renderer/view/pano-view-controller.ts`(カーソル・右ボタン・メニューの開閉・`surfaceAt`)、`src/renderer/view/pick.ts`(`PickSource` に `pano`)、`src/renderer/view/model3d/model3d-controller.ts`(法線の取り方)、`src/renderer/app/viewport.ts`(`PanoViewController` への `menu`・`closeMenu`・`menuOpen` の配線、`#dropHint`)。
- テスト: `test/renderer/view/pano-surface.test.ts`(新規)、`test/renderer/view/pano-cursor.test.ts`(新規)。

## 4. 確認

- `tsc --noEmit`(renderer / node / test)、`node scripts/build.ts`、関係する vitest を実行して合格。
- `check_docs_yaml.py --feature site-vantage`・`check_design_refs.py --feature site-vantage`・`check_unit_test_ids.py --feature site-vantage`・`check_code_doc_refs.py --feature site-vantage`・`check_i18n_key_refs.py --feature site-vantage`・`check_spec_source_paths.py`・`check_doc_links.py` を実行。
- 実機(Windows の exe)の見た目の確認はユーザー。
