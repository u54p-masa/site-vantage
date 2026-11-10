---
id: 20261110-site-vantage-pano-model-click-select
type: feature-modify
title: SiteVantage — パノラマの表示で 3D モデルをクリックして選び、Ctrl + 左クリック・ダブルクリックで再配置できるようにする
feature: site-vantage
target: site-vantage/src/renderer/view/pano-view-controller.ts、site-vantage/src/renderer/view/site-view-controller.ts、site-vantage/src/renderer/view/model3d/model3d-controller.ts
status: done
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「パノラマ表示でモデルをクリックして選べるようにして」「Ctrl + 左クリック・ダブルクリックの再配置はパノラマ表示にいれて」"
---

# SiteVantage — パノラマの表示で 3D モデルをクリックして選ぶ

## 1. 要望

- パノラマの表示で、写真に重ねた 3D モデルを左クリックして選べるようにする(点群の表示のクリックの選択と同じ結果にする)。
- パノラマの表示でも、再配置のモードで Ctrl + 左クリックかダブルクリックした位置へ選んだモデルを移せるようにする(点群の表示と同じ)。

## 2. 決めたこと(推奨で決定)

- 左ボタンを押した位置から 3 px 以内で離したクリックだけを選択にする。ドラッグは今までどおり見回し。
- 当たりは写真に見えているモデルだけとする(奥行きの画像より奥で隠れている所は当たりにしない。描画の遮蔽と同じ)。
- 優先は パノラマの印 > ギズモのハンドル > 3D モデル > 既存のクリック(面のクリック・POI)とする。POI とモデルの順は点群の表示に合わせる。
- 選んだ結果(操作パネル・ギズモの表示)は点群の表示と同じ。モデルの外のクリックで選択を外すかどうかも点群の表示に合わせる。
- 再配置の指した位置は、今のパノラマの奥行きの画像の面(右クリックのメニューの配置と同じ)とし、見えているモデルの面が手前ならそちらとする。奥行きが無い方向では動かさない。再配置のモードの外では、ダブルクリックは今までどおり POI へ移る。

## 3. 影響する層

- [x] 要件(pano-map.md REQ-316・AC-646・§6.20.4)
- [x] 機能設計(§20.3.5 ほか)
- [x] 詳細設計(§21.4.3 ほか)
- [x] 実装・単体試験・機能試験

## 4. フェーズ

- [x] 要件・機能設計・詳細設計の更新
- [x] 実装 + 単体試験
- [x] 機能試験(E2E)
- [x] 取り込み・記録

## 5. 記録

### 5.1. 点群の表示に合わせたこと

- POI の印の上のクリックは POI を選び、モデルは選ばない。モデルの外のクリックでは選択を外さない(点群の表示の `#selectAt` と同じ)。
- 再配置のモードの間はパノラマの印を当たりにしない(点群の表示の `blocked()` と同じ)。ダブルクリックの 1 回目で隣のパノラマへ移らないため。
- 再配置のモードで POI の上をダブルクリックすると、再配置と POI への移動の両方が起きる(点群の表示と同じ)。

### 5.2. 対処

- 担当(opus)が別の作業ツリーで実装し(67fa84547)、調整役が site-vantage へ取り込んだ(ba9365c9d)。
- 要件: pano-map.md REQ-316 に選択と再配置の例外、AC-646 の手直し、AC-1610 を足した。model3d.md REQ-108 にパノラマでの再配置、model3d-2.md に AC-1611 を足した。
- 機能設計 pano-map.md §20.3.5、model3d-2.md §13.11.2、model3d-3.md §13.19.3。詳細設計 pano-map.md §21.4.3・§21.4.4、model3d-2.md §14.7.1。
- 実装: `Model3dController.panoClick`、`gizmoClaim` が再配置の Ctrl + 左も受ける、`SiteViewController.panoClick`・`panoHides`・`setPanoSurface`・`groundPickable`、`PanoViewController` の配線。単体試験 UT-1538〜UT-1541、機能試験 FT-2212・FT-2213。
- 取り込みのついでに、`collision-points.test.ts` の型の誤り(`onBeforeRender` の group に null)を直した。

### 5.3. 確認

- 担当: `site.panoClick` の呼び出しを外すと FT-2212・FT-2213 が、Ctrl の分岐を外すと FT-2213 が落ち、戻すと pass することを確かめた。
- 取り込んだ後: `tsc --noEmit`(renderer・test)と本番ビルド(`--test-hooks`)は exit 0。`test/renderer` 266 ファイル 3,201 件 pass(1 回目は 1 件落ち、流し直すと全件 pass。どのケースかは出力に残らなかった)。pano-occlusion・pano-map の E2E 14 件 pass(FT-2212・FT-2213 を含む)。
- 文書の検査(`check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_code_refs`・`check_i18n_key_refs`・`check_doc_links`・`check_test_results`)は exit 0。

### 5.4. 残した課題

- 3D モデルは写真の上に描かれて奥行きで隠れないが、クリックの当たりは奥行きの画像より奥を外す。壁の向こうに置いたモデルは、見えていてもパノラマの表示ではクリックで選べない(機能設計 §20.3.5 に記載)。
- 再配置のモードの間はパノラマの表示へ入れない(REQ-310)。先にパノラマへ入ってから再配置のモードにする。
- パノラマの表示では部材を拾わない。
