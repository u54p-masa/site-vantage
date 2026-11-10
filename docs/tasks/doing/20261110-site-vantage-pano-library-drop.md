---
id: 20261110-site-vantage-pano-library-drop
type: feature-modify
title: SiteVantage — パノラマの表示で 3D モデルのライブラリからドラッグ・ドロップで配置できるようにする
feature: site-vantage
target: site-vantage/src/renderer/app/viewport.ts、site-vantage/src/renderer/view/site-view-controller.ts
status: doing
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「パノラマ表示で３Dモデルライブラリからのドラッグドロップでの配置ができない」"
---

# SiteVantage — パノラマの表示でライブラリからドロップして配置する

## 1. 要望

- パノラマの表示で、3D モデルのライブラリのアイテムを画面へドラッグ・ドロップして配置できるようにする。

## 2. 決めたこと(推奨で決定)

- 置き場所は、パノラマの表示の間は今のパノラマの奥行きの画像の面(3D モデルの再配置と同じ `groundPickable` の面と法線)で拾う。奥行きの値が無い方向へ落としたときは点群の表示で当たりが無いときと同じ扱い。
- 置いた後の振る舞い(物理の落とし込み・選択・保存)は点群の表示と同じ。

## 3. フェーズ

- [ ] 要件・機能設計・詳細設計の更新
- [ ] 実装 + 単体試験
- [ ] 機能試験(E2E)
- [ ] 取り込み・記録

## 4. 記録
