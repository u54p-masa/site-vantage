---
id: 20261110-site-vantage-pano-model-click-select
type: feature-modify
title: SiteVantage — パノラマの表示で 3D モデルをクリックして選べるようにする
feature: site-vantage
target: site-vantage/src/renderer/view/pano-view-controller.ts、site-vantage/src/renderer/view/site-view-controller.ts、site-vantage/src/renderer/view/model3d/model3d-controller.ts
status: doing
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「パノラマ表示でモデルをクリックして選べるようにして」"
---

# SiteVantage — パノラマの表示で 3D モデルをクリックして選ぶ

## 1. 要望

- パノラマの表示で、写真に重ねた 3D モデルを左クリックして選べるようにする(点群の表示のクリックの選択と同じ結果にする)。

## 2. 決めたこと(推奨で決定)

- 左ボタンを押した位置から 3 px 以内で離したクリックだけを選択にする。ドラッグは今までどおり見回し。
- 当たりは写真に見えているモデルだけとする(奥行きの画像より奥で隠れている所は当たりにしない。描画の遮蔽と同じ)。
- 優先は パノラマの印 > ギズモのハンドル > 3D モデル > 既存のクリック(面のクリック・POI)とする。POI とモデルの順は点群の表示に合わせる。
- 選んだ結果(操作パネル・ギズモの表示)は点群の表示と同じ。モデルの外のクリックで選択を外すかどうかも点群の表示に合わせる。
- 右クリックのモデルのメニュー・修飾キーつきの選択は入れない。

## 3. 影響する層

- [x] 要件(pano-map.md REQ-316・AC-646・§6.20.4)
- [x] 機能設計(§20.3.5 ほか)
- [x] 詳細設計(§21.4.3 ほか)
- [x] 実装・単体試験・機能試験

## 4. フェーズ

- [ ] 要件・機能設計・詳細設計の更新
- [ ] 実装 + 単体試験
- [ ] 機能試験(E2E)
- [ ] 取り込み・記録

## 5. 記録
