---
id: 20261110-site-vantage-ortho-scale-mpp
type: feature-modify
title: SiteVantage — 平行投影の縮尺を IVION と同じく 1 px あたりの m で持ち、窓の大きさを変えても縮尺を保つ
feature: site-vantage
target: site-vantage/src/renderer/view/view-engine.ts、site-vantage/src/renderer/view/cloud-camera.ts、site-vantage/src/renderer/view/cloud-navigator.ts
status: done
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
- 一人称から平行投影へ切り替えると、注視点を一人称の位置の 10 m 先に置き、距離を 10 + 10 = 20 m にする(`enableOrthographicMode`・`applyPositionFromFirstPersonCameraController`、`ORBITING_DISTANCE_FOR_ORTHOGRAPHIC_CAMERA` = 10)。初めの縮尺は 20 ÷ 300 = 1/15 m/px(約 0.0667)。クロップ表示の間は距離を変えない。
- 平行投影のホイールは 1.1 ^ (deltaY ÷ 40) 倍(`ORTHOGRAPHIC_WHEEL_STEP` = 0.1)。

## 3. フェーズ

- [x] 要件・機能設計・詳細設計の更新
- [x] 実装 + 単体試験
- [x] 機能試験(E2E)
- [x] 取り込み・記録

## 4. 記録

### 4.1. 対処

- 担当(opus)が別の作業ツリーで実装し(e4cac3713)、調整役が site-vantage へ取り込んだ(7354cd801。INDEX.md の食い違いは作り直して解消)。
- `CloudCamera.orthoHeight` を `orthoMpp`(m/px)に替え、`writeOrthoCamera` は 縮尺 × 描く面の px で範囲を決める。`ViewCameras.resize` は縮尺を変えず範囲だけを当て直す。
- 初めの縮尺・ホイールの倍率・範囲(0.00025〜3.333 m/px)を IVION に合わせた。平行投影のオービットの縮尺は 距離 ÷ 300。
- プロジェクトの視点のアイテムは `orthoMpp` を書き、前の版の `orthoHeight` は開くときの描く面の高さで割って読み替える。
- 要件 projection.md: REQ-920・REQ-921 を改め、REQ-924・AC-1344 を足した。切り替えの瞬間に画面の中央の物の大きさを変えない決まりはやめ、IVION の初めの縮尺にした。機能設計・詳細設計 §53 と、view-lock・crop-view・dollhouse・base-s05・project-explorer の関連箇所を改めた。
- 単体試験 UT-6319〜UT-6323 を足し、UT-6300 ほかと他の機能の受け皿を書き直した。機能試験 FT-3705 を足し、FT-3700・FT-3701・FT-3703・FT-3704・FT-4100・FT-4104 を改めた。

### 4.2. 確認

- 担当: FT-3705 が直す前の版で落ちる(窓を縮めると箱の高さ 205 → 163 px)ことを確かめた。
- 取り込んだ後(パノラマのクリックの選択の取り込みと合わせた状態): `tsc --noEmit`(renderer・test)と本番ビルド(`--test-hooks`)は exit 0。`test/renderer` 266 ファイル 3,205 件 pass。E2E は projection 6・center-layout 6・view-lock 5・model3d 12・crop-view 5・pano-occlusion 7・pano-map 7 の 48 件 pass。
- 文書の検査(`check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_code_refs`・`check_doc_links`・`check_test_results`・`check_i18n_key_refs`)は exit 0。
- 結果ファイルには、このタスクで書き直した site-vantage の projection の UT と FT を記録した。他の機能の受け皿の UT は全件の pass で確かめ、個別には記録していない。

### 4.3. 残した課題

- IVION の W/S キーでの平行投影の縮尺の変更は入れていない(SiteVantage の一人称の平行投影は W/S で前後に動く)。
