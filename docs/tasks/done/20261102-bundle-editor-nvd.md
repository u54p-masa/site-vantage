---
id: 20261102-bundle-editor-nvd
type: feature-modify
title: bundle-editor で NVD(1 データセット)を開いて加工し NVD へ書き出す
feature: bundle-editor
target: bundle-editor(core・cli・app)
status: done
created: 2026-11-02
issue:
interactive: true
upstream_model: opus
flow: impl-first
---

# bundle-editor で NVD(1 データセット)を開いて加工し NVD へ書き出す(機能の修正・改造)

## 1. やりたいこと

IVION Processing が生成し IVION へアップロードできる NVD(1 データセット分の zip)を、bundle と同じようにパノラマ・点群を加工して NVD へ書き出せるようにする。2D マップを持たない NVD では、点群から作った上面図を地図の代わりに表示する。

### 1.1. サンプルで確かめた事実

サンプルは `temp/henjou-normal_-2-01-01_no_stickers_no_light_diff.nvd`(gitignore 済み。1.15 GB・228 エントリ・パノラマ 69・点 57,215,537)。

- 全エントリが 1 つのフォルダ `<uuid>=<dataset_id>/` の下にある。`bundle_*.json` と `alignment.json` と `panorama_visibility.json` と `pointcloud-pcs.ply` と `maps/map.*` が無い。
- `artifacts.panorama_format` が `equirectangular`。nvr は M6 と同じ正距円筒(160 エントリ・JPEG)。
- 点群の属性は VLX と同じ(position・rgb・intensity・normal_oct16)。
- 270° パノラマ(`pano_mode: 270`)で、`pano/pano_masks/` に 1 ビットの PNG がある。
- 他に `qualitymap.png`・`maps/qualitymap_small.png`・`mapped_space/`・`artifacts/trace.csv`・`logs/`・`sensor_frame.xml(.sig)` がある。

### 1.2. 試作で確かめた事実

定義を補って今の CLI の `export` を通し(45 秒。点 43,112 を切り取り、パノラマ 55 枚を加工)、元の 228 エントリの名前と順番に戻した `temp/henjou_masked_spike.nvd` を作った。ユーザーが IVION へ取り込み、ぼかしを確認した(2026-11-02)。切り取った点群と赤い塗りつぶしの地点の確認は報告に無い。

### 1.3. 決めたこと(推奨で確定)

1. **開く:** 最上位に `bundle_*.json` が無く、最上位のフォルダが 1 つで、その直下に `dataset.json` がある zip を NVD として開く。拡張子ではなく中身で判定する。開くダイアログに `.nvd` を足す。
2. **サイトの扱い:** データセット 1 件のサイトとして扱い、サイト名は `dataset.name`、serial は `dataset_uuid`。サイト座標はデータセット座標と同じ(単位変換)。`panorama_visibility.json` が無いのは正常なので、NVD では警告を出さない。
3. **型の名前:** `equirectangular` を `equirect` と同じものとして読む。`dataset.json` は書き換えない。
4. **書き出し:** 元のエントリの名前と順番を保ち、定義のファイルを足さない。既定の出力名は `<元の名前>_masked.nvd`。プロジェクトファイルは bundle と同じ形で、source の照合も同じ。
5. **加工しないファイル:** `qualitymap.png`・`maps/qualitymap_small.png`・`mapped_space/*`・`artifacts/trace.csv`・`logs/*` は元のまま写す。切り取った物の形が上面の図に残りうるので、NVD の書き出しの完了表示とレポートにその注記を出す。
6. **地図の代わり:** 表示するデータセットに地図の素材(サイト地図も `maps/map.2cm.*` も)が無いとき、点群の粗い段から上面図を作って地図の枠に表示する。床の上の一定の高さまでの点を使い天井を除く。作った図は書き出しに入れない。bundle でも素材が無ければ同じ動きにする。位置の変換は今の地図と同じ経路に乗せる。作るのに時間がかかる間は UI を止めない。`qualitymap.png` は記号が焼き込まれ座標の対応が無いので使わない。
7. **階:** NVD は階を持たないので 1 階として扱う。
8. **スコープ外:** 複数 NVD の同時編集、bundle と NVD の相互変換、`qualitymap.png` 等の加工、`pano_masks` の変更、IVION への自動の取り込み。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
- [x] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [x] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 影響層の設計の方針を決める(§1.3。ユーザーの指示は「推奨で進める」)
- [x] 2. 要件・機能設計の清書
- [x] 3. 詳細設計 + 単体試験仕様を修正
- [x] 4. 実装 → 単体試験 → exe
- [x] 5. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し → 確定
- [x] 6. 総合・機能試験仕様を修正(**正は設計書、実装を根拠にしない**)
- [x] 7. 該当層の試験を再実施・デバッグ(修正した層の試験は必ず、影響範囲も確認)

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。地図の代わりの見た目は実物を見ないと判断できないため。
- 壁打ちで合意したこと: §1.3。
- **レビュー記録**: Codex レビューは呼ばない(ユーザーの方針)。
- 積み残し・派生タスク:

- 完了時点の結果(2026-11-03): 機能試験 pass 225 / blocked 8、総合試験 pass 141 / blocked 25、fail 0。今回分で残る blocked は FT-242・FT-243(Windows 実機)、ST-117・ST-P26・ST-O18(IVION か Windows 実機)、ST-106(フロア外に 2 データセット以上の点がある bundle)、ST-107(押した点の下書きの位置を読む口)。REQ-45 の 3 点(フロア外の点は全部出る・ON で消した点を拾わない・数え始めが OFF と同じ見え方)と REQ-49 は未確認。
