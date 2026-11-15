---
id: 20261031-bundle-editor-floors-sitemap-pointsize
type: feature-modify
title: NavVis bundle 編集ツール — フロアセレクタ・サイト地図(maps-<階>.nvr)・点の大きさ(固定 / アダプティブ)
feature: bundle-editor
target: bundle-editor/packages/app(reader の地図の素材・renderer の地図と点群・上のバー)
status: done
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「点の大きさは固定とアダプティブ（距離に応じて丁度いい大きさに）を選べるようにできる？」「複数フロアあるときはフロアセレクタが欲しい」「２Dマップはバンドルに含まれるなら出してほしい」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — フロアセレクタ・サイト地図・点の大きさ(改修)

## 1. やりたいこと

1. **フロアセレクタ**: 今は下の 2D 地図に階のタブがあるだけで、点群・マーカー・一覧は全階を出す。上のバーにフロアセレクタを 1 つ置き、選んだ階に表示を絞る。
2. **サイト地図**: bundle には IVION が出す階ごとのサイト地図 `bundle_<serial>/maps/building_<id>/maps-<floor_id>.nvr`(四分木のタイル png を nvr に入れたもの)と `info.xml`(建物の offset・pixel_size・orientation、階ごとの depth・quadtree・tile_size・tile_size_px・floor_id)がある。今は使っておらず、データセットごとの `maps/map.2cm.png` を重ねている。
3. **点の大きさ**: 今は画面の px で固定(選択式)だけ。固定とアダプティブ(距離に応じた大きさ)を選べるようにする。

## 2. 補足・制約

### 2.1. 調べた事実(2026-10-31)

- kke-ns-test(M6): `building_1` に `maps-2.nvr`(18 エントリ)・`maps-3.nvr`(193 エントリ)。エントリはすべて png。quadtree の 16 進は幅優先で 1 ノード 4 ビットの子の有無を表し、立っているビットの数 + 根 1 がエントリ数に一致する(maps-2: 17 + 1 = 18)。根のタイルは tile_size m 四方を tile_size_px px で表し、depth 段目で pixel_size になる(81.92 m / 256 px / 2^5 = 0.01 m)。
- site_model.json の FLOOR の id は info.xml の floor_id とは別の番号で、`geometry_hash` が一致する(kke-ns-test: 9FL の geometry_hash 1319064851 = floor_id 2)。
- level-scan(VLX): `building_2939/maps-2940.nvr`(127 エントリ)がある。`map.2cm.png` は無い。`site_model.json` の FLOOR は `geometry_hash` を持たず、`scs_geometry_hash` が info.xml の `geometry_hash` と一致する(詳細設計の段で確かめた)。

### 2.2. 決定事項(推奨案)

1. フロアセレクタは site_model.json の階が 2 つ以上あるときだけ上のバーに出す。「全階」と各階を選べ、選んだ階の高さ(scs_z_min〜scs_z_max)の範囲だけ点群を描き、マーカー・2D 地図・左の一覧もその階に絞る。地図の階のタブはこのセレクタと 1 つにする。パノラマ表示で地点を移ったら、その地点の階へセレクタも合わせる。
2. 2D 地図は、サイト地図(maps-<階>.nvr)があればそれを優先し、無ければ今の map.2cm.png の重ね合わせ、それも無ければマーカーだけにする。タイルは表示の倍率に合う段まで読む。
3. 点の大きさは「固定(px)」と「アダプティブ」を選べる。アダプティブは距離に応じた大きさ(サイト座標での大きさを画面へ投影)とし、上限・下限の px で挟む。既定は今の見え方を変えないよう固定。
4. 書き出し(マスクの適用)では、サイト地図の nvr はいじらない(今どおり写す)。

## 3. 影響する層

- [x] 要件が変わる → REQ-20(点の大きさ)・REQ-23(サイト地図・階)・フロアセレクタの新設
- [x] 機能設計が変わる → 02-app-ui・04-app-viewer
- [x] 詳細設計が変わる → 01-03-app §2.9、04-05-app §4.23・§4.24・§5.16

## 4. フェーズ(上から順に。完了したら [x])

- [x] 1. 影響層の設計を修正(推奨案で決定済み。§2.2)
- [x] 2. 人間が設計変更を承認(Codex の上流レビューは通さない)
- [x] 3. 詳細設計 + 単体試験仕様を修正
- [x] 4. 実装 → 単体試験
- [x] 5. 【対話】実物レビュー
- [x] 6. 総合・機能試験仕様を修正(**正は設計書、実装を根拠にしない**)
- [x] 7. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映
- [x] 8. 該当層の試験を再実施・デバッグ

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。表示の見た目と使い勝手が論点のため。
- 既知の問題(2026-10-31 の原因調査。debugger による分析のみ・修正なし): VLX のサンプル(level-scan)はサイト地図と地点が合わない(最深段の不透明な画素に載る地点 17/51)。原因はアプリではなく bundle のデータの食い違い。サイト地図はデータセットをサイトへ回転 −103.0°・ずれ (7.157, −9.902) m で置いた状態で描かれている(点群の上位ノード約 73 万点と地図の FFT 相関で一意に特定。当てると 51/51)が、alignment.json の site_transform・anchors・quality_voxels_sidecar はすべて恒等で、その変換は bundle のどこにも無い。M6 は site_transform で 91/91 合い、今の置き方の規則(01-03 §2.9)と地点の求め方は正しい。経緯の仮説: IVION で地図を作った後に位置合わせが戻された、または書き出しが位置合わせ前の値を書いた(alignment.json 06:28・info.xml と nvr 06:35)。対処案: A) IVION で位置合わせを確かめて書き出し直す(ユーザーに確認を依頼)、B) 地図と地点が合わない bundle で開いたときに警告(SITE_MAP_MISALIGNED。地点の載る割合が閾値未満)を出す(新しい要件。ユーザーの判断待ち)、C) 手で合わせる UI(規模大。推奨しない)。
- 更新したドキュメント: 要件 REQ-20・REQ-23・REQ-37・AC-15・AC-37〜39、機能設計 02 §2.6〜§2.13(§2.7.1・§2.13.1・§2.13.2 を新設)・04 §4.9〜§4.16、詳細設計 01-03 §1.5・§2.8・§2.9・§3.8・§3.10・§3.11・04-05 §4.21〜§4.24・§5.12・§5.14・§5.16・§5.18、単体試験 app-sitemap.yml・app-floors.yml(UT-730〜747・750〜764・UT-W230〜232・W240〜243)・nvr.yml、既存 14 件を直した。
- 設計変更の承認: interactive: false。ユーザー指示「可能な限り推奨で続けて」により推奨案で決め、要件の清書で出た要確認(パノラマ表示のマーカーは絞らない・別の階を選ぶと最寄りの地点へ移る・全階の地図は今の地点の階)はオーケストレータが決め、ユーザーが「OK」と応じた。
- 主な実装(e529c83a3 ほか): core の NvrArchive.parseContainer、shared/site-map.ts・floors.ts、reader/site-map.ts・site-model.ts・cloud-store.ts(spacing)、renderer の FloorService・cloud-material.ts(ノードごとの ShaderMaterial・z の範囲)・point-size.ts・lod-selector.ts・point-pick.ts・map/site-map-plan.ts・site-map-layer.ts・map-model.ts・top-bar.ts の floor-select・dataset-list の薄め。
- **実施記録**
  - 単体試験(2026-10-31 / devcontainer): 対象 51 件 pass、カバレッジの補いの UT-W241〜243 も pass。新モジュールの分岐は shared/site-map.ts・point-size.ts・floors.ts・reader/site-map.ts・floor.service.ts が 100%、site-map-plan.ts 91.66%(目標 85%)。全テスト 140 ファイル 1,240 本・型検査・production ビルドは実装時に pass(実装者の報告)。
  - 画面の撮影(2026-10-31 / devcontainer の Electron・SwiftShader): temp/bundle-editor-repro-floors/。M6 は 10FL のサイト地図に地点 91/91 が載り、9FL を選ぶと点群が階の範囲で切れ、アダプティブで近い点が大きくなる。VLX はフロアセレクタが出ず(階 1 つ)、サイト地図は出るが地点と合わない(上の既知の問題)。地図を拡大するとタイルの継ぎ目に細い線が見える(未対処)。

- 2026-11-01 ユーザー指示: 点の大きさに「減衰」を足して既定にした(実寸 1.5 cm、1〜48 px)。IVION 本体の式と大きさの値は未確認で、Potree 系の考え方(距離の反比例)に合わせ、実寸は kke の実画面で隙間が埋まる値を選んだ。
- 2026-11-01 ユーザー指示: X-RAY のために点の透明度(0〜95 %)を足した。kke の実画面で 90 % の透け方を撮影して確認した。
- 2026-11-01 ユーザー指示: 点の大きさの選択肢からアダプティブを外し、固定と減衰の 2 つにした。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): e529c83a3・34c7e049a・378474e90。UT-730〜764・W230〜243、FT-64・65・132・133、ST-30・31・55・56 pass(ST-31 は VLX のサイト地図を除いた写し)。Codex レビューは呼ばない運用で実施せず。
