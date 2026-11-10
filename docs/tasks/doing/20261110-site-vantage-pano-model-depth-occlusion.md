---
id: 20261110-site-vantage-pano-model-depth-occlusion
type: feature-modify
title: SiteVantage — パノラマの表示で壁の向こうの 3D モデルを奥行きの画像で隠し、再配置のモードからもパノラマの表示へ入れるようにする
feature: site-vantage
target: site-vantage/src/renderer/view/pano-view-controller.ts、site-vantage/src/renderer/view/site-view-controller.ts、site-vantage/src/renderer/app/viewport.ts
status: doing
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「デプス画像を使って壁の向こうのモデルは見えなくしてほしいです。これもmmview2と同様にしたいです。」「再配置のモードの間は、パノラマの表示へ入れません。この制約は外してください」"
---

# SiteVantage — パノラマの表示で壁の向こうの 3D モデルを隠す

## 1. 要望

- パノラマの表示で、写真の奥行き(デプス画像)より奥にある 3D モデルを描かない。mmview2(IVION の描画)と同じ見え方にする。
- 3D モデルの再配置のモードの間でもパノラマの表示へ入れるようにする(REQ-310 の制約を外す)。

## 2. 決めたこと(推奨で決定)

- 隠す対象と隠し方(どの物を隠すか・境目の寄せ・半透明にするか消すか)は IVION 12.1.6 の描画(mmview2 で見える形)に合わせる。
- 選んでいるモデルのギズモは隠さない(点群の表示と同じく常に手前)。
- クリックの当たりは見え方と一致する(隠れた所は当たらない)。

## 3. フェーズ

- [ ] 要件・機能設計・詳細設計の更新
- [ ] 実装 + 単体試験
- [ ] 機能試験(E2E)
- [ ] 取り込み・記録

## 4. 記録
