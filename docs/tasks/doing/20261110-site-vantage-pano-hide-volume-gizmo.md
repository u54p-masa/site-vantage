---
id: 20261110-site-vantage-pano-hide-volume-gizmo
type: feature-modify
title: SiteVantage — パノラマの表示でスペースクリアの移動・回転・スケールのギズモを操作できるようにする
feature: site-vantage
target: site-vantage/src/renderer/view/site-view-controller.ts、site-vantage/src/renderer/view/hide-volume-handles.ts、site-vantage/src/renderer/view/pano-view-controller.ts、site-vantage/src/renderer/app/viewport.ts
status: doing
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「パノラマ表示のときに、スペースクリアの移動・回転・スケールギズモが操作できない。操作できるようにして」"
---

# SiteVantage — パノラマの表示でスペースクリアのギズモを操作できるようにする

## 1. 要望

- パノラマの表示で、スペースクリアの編集中に出ている移動・回転・スケールのギズモをドラッグで操作できるようにする。

## 2. 決めたこと(推奨で決定)

- 原因: パノラマの表示の間は PanoViewController が押下を `site.panoClaim` にしか問わず、`panoClaim` は 3D モデルのギズモの持ち手(`useModel3d` の `gizmoClaim`)だけを指す。スペースクリアのセッションの持ち手(`useHideSession`)は問われない。
- パノラマの表示で効かせるのはスペースクリアのギズモ(移動・回転・スケール)のハンドルの押下・ドラッグ・ホバーだけとする(3D モデルのギズモと同じ扱い)。点群のクリックによる配置・頂点の取っ手などその他のセッションの操作はパノラマの表示では今までどおり受けない。
- 3D モデルのギズモとスペースクリアのギズモが重なるときの優先は点群の表示と同じ順(§62.18)に従う。

## 3. フェーズ

- [ ] 要件・機能設計・詳細設計の更新
- [ ] 実装 + 単体試験
- [ ] 機能試験(E2E)
- [ ] 取り込み・記録

## 4. 記録
