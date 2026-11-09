---
id: 20261109-site-vantage-pano-gizmo
type: bugfix
title: SiteVantage — パノラマの表示で 3D モデルの移動などのギズモを操作できない
feature: site-vantage
target: site-vantage/src/renderer/view/pano-view-controller.ts、site-vantage/src/renderer/view/site-view-controller.ts、site-vantage/src/renderer/view/model3d/model3d-controller.ts
status: done
created: 2026-11-09
issue: "2026-11-09 ユーザー報告「パノラマ表示の時に、移動等のギズモで操作できない」"
interactive: false
---

# SiteVantage — パノラマの表示でギズモを操作できない

## 1. 症状

- パノラマの表示で、選んでいる 3D モデルのギズモ(移動・回転・拡大縮小)をドラッグしても動かない。

## 2. 原因

- `PanoViewController.attach` は、パノラマの表示の間は canvas のポインタを window の捕捉の段で止め、左ドラッグを見回しに使う。押下が `CloudNavigator` の持ち手の列(`Model3dController.before`)まで届かない。
- ギズモそのものは、パノラマの表示でも描かれ、位置も合っていた。

## 3. 対処

- `Model3dController.gizmoClaim` を足した。左ボタンでギズモのハンドルに当たる押下だけを受け、移動・離す・取り消し・ホバーと、ドラッグ中のキーを渡す。再配置・クリックの選択・メニューは受けない。
- `SiteViewController.panoClaim` と `PanoViewController` の配線を足した。見回しと右ボタンのメニューより先に問い、受けた押下の移動・離す・取り消しをそちらへ渡す。Escape はドラッグ中なら取り消すだけで、点群の表示へ戻らない。ハンドルに当たらない押下は今までどおり見回す。
- 要件 pano-map.md の REQ-316(パノラマの表示では選択・編集をしない)に「選んだモデルのギズモは操作できる」の例外を足し、AC-646 も合わせた。機能設計 §20.3.5、詳細設計 §21.4.3・§21.4.4・§14.7.1 に書き足した。単体試験 UT-1535〜UT-1537、機能試験 FT-2211 を足した。
- デバッグ担当(opus)が別の作業ツリーで直し(01f3cd2d6)、調整役が site-vantage へ取り込んだ(ca364efee)。

## 4. 確認

- デバッグ担当: 持ち手を問う 1 行を一時的に効かなくしたビルドで FT-2211 が「ギズモのドラッグでモデルが動かない」で落ち(z 1 のまま)、直した後に pass することを確かめた。
- 取り込んだ後: `tsc --noEmit -p tsconfig.renderer.json` と本番ビルド(`--test-hooks`)は exit 0。`test/renderer` の 266 ファイル 3,197 件 pass。FT-2211 pass(Z のハンドルを上へドラッグすると z 1 → 1.26、その間の見回しの向きは変わらず、ハンドルの外のドラッグは今までどおり見回す)。パノラマの E2E(`pano-occlusion` 5 件・`pano-map` 7 件)はすべて pass。
- 文書の検査(`check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_code_refs`・`check_doc_links`)は exit 0。

## 5. 残した課題

- パノラマの表示で 3D モデルをクリックして選ぶことは入れていない(要件の変更になるので、要るなら別のタスクにする)。
- 回転・拡大縮小のハンドルをパノラマの表示で試す機能試験は足していない。
