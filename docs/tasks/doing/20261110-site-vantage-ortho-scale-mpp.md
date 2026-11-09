---
id: 20261110-site-vantage-ortho-scale-mpp
type: feature-modify
title: SiteVantage — 平行投影の縮尺を IVION と同じく 1 px あたりの m で持ち、窓の大きさを変えても縮尺を保つ
feature: site-vantage
target: site-vantage/src/renderer/view/view-engine.ts、site-vantage/src/renderer/view/cloud-camera.ts、site-vantage/src/renderer/view/cloud-navigator.ts
status: doing
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「確かめて違っていたら、初めの縮尺(約 0.067 m/px)と一緒にそろえて」"
---

# SiteVantage — 平行投影の縮尺を 1 px あたりの m で持つ

## 1. 要望

- 平行投影の縮尺の持ち方と初めの縮尺を IVION 12.1.6 にそろえる。

## 2. IVION 12.1.6 で確かめたこと(バンドル chunk-G4AIR2UO)

- 表示範囲は `updateOrthographicCameraParameters` で、左右 = ±画面の幅(px) / 2 × 縮尺、上下 = ±画面の高さ(px) / 2 × 縮尺。zoom は使わない。
- メインビューの縮尺(m/px)は 注視点までの距離 × `DISTANCE_TO_RESOLUTION_FACTOR`(= 1 / 300)。距離の範囲は 0.25e-3 × 300 〜 1000(縮尺 0.00025〜3.33 m/px)。
- 窓の大きさを変えると縮尺は変わらず、見える範囲が変わる。SiteVantage は見える高さ(m)を保つので、窓の高さで絵が拡大・縮小する(違い)。

## 3. フェーズ

- [ ] 要件・機能設計・詳細設計の更新
- [ ] 実装 + 単体試験
- [ ] 機能試験(E2E)
- [ ] 取り込み・記録

## 4. 記録
