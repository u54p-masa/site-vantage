---
id: 20261106-site-vantage-hide-volume-outline
type: feature-add
title: SiteVantage — スペースクリアの立体の枠線を 3D 表示に常時描き、2D フロアマップのドラッグを E2E にする
feature: site-vantage
target: site-vantage/(renderer の 3D 表示の立体の枠線の層、偽 IVION の 2D マップを持つサイト、E2E)
status: doing
created: 2026-11-06
issue: "2026-11-06 のスペースクリアの移植(20261106-site-vantage-hide-volume)と結合(20261106-site-vantage-hide-volume-link)で後回しにしたもの"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — スペースクリアの枠線と 2D フロアマップのドラッグの E2E(機能の追加)

## 1. やりたいこと

- スペースクリアの立体の枠線を 3D 表示に常時描く(mmview2 の `VolumeLayer` 相当。今は平面図で直している間の重ねだけ。機能設計 §62.10 の「3D の枠線は後のタスク」と §62.12 の既知の制約)。
- 2D フロアマップの立体のドラッグ(FT-4404)を、2D マップを持つ偽のサイト(地図棟)で E2E にする(今は Alpha 現場に 2D マップが無いため単体 UT-6862・UT-6865 だけで見ている)。

## 2. 決定事項

- 枠線の色・線の太さ・入切と選択の見た目は、2D フロアマップの断面(機能設計 §62.7)に合わせることを起点に、移植元の `VolumeLayer` の描き方を詳細設計で確かめて決める。
- 偽 IVION の地図棟の 2D マップの上で、選んだ立体を押して動かし、離すと保存され、3D 表示で描かない点の位置が動くことを見る。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件・機能設計・詳細設計 — `requirements/hide-volume.md`・`functional-design/hide-volume.md`・`detailed-design/hide-volume.md`(REQ-990〜REQ-996 の帯の続き)
- [ ] 2. 単体試験仕様と機能試験仕様 — `test-unit/hide-volume.yml`(UT-6850〜UT-6899)・`test-functional/hide-volume.yml`(FT-4404 を E2E へ)
- [ ] 3. 実装 → 単体試験
- [ ] 4. E2E — `e2e/hide-volume.spec.ts` に地図棟のドラッグを足す

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
