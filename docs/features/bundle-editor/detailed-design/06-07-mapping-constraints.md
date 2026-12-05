<!-- detailed-design.md の分割パーツ(6. 対応関係 / 7. 既知の制約)。目次: ../detailed-design.md -->

## 6. 対応関係

| 機能設計 § | 実装対象(ファイル/クラス/関数) | 単体試験(test-unit.yml のケースID) |
|---|---|---|
| §3.1 zip の読み書き | `zip/reader.ts` ZipReader・`zip/writer.ts` ZipWriter・`zip/records.ts`・本書 §2.1・§4.1・§4.2 | (単体試験仕様の作成時に割り当てる) |
| §3.2 サイトの構造 | `bundle/bundle.ts` Bundle・本書 §2.2・§4.3 | (同上) |
| §3.3 座標系 | `bundle/transform.ts` siteTransformOf・toSitePose・本書 §4.3 | (同上) |
| §3.4 パノラマ(nvr) | `nvr/nvr-archive.ts` NvrArchive・`nvr/layout.ts`・`nvr/depth.ts`・本書 §2.3・§4.4 | (同上) |
| §3.5 点群の八分木 | `potree/hierarchy.ts`・`potree/morton.ts`・`potree/node-codec.ts`・`potree/metadata-text.ts`・`potree/potree-cloud.ts` PotreeCloud・本書 §2.4・§4.5 | (同上) |
| §3.6 間引き点群(PLY) | `ply/ply-cloud.ts` PlyCloud・本書 §2.5・§4.6 | (同上) |
| §3.7 プロジェクトファイル | `project/schema.ts`・`project/mask-project.ts` MaskProject・本書 §2.6・§4.7 | (同上) |
| §4.1 書き出しの流れ | `pipeline/plan.ts`・`pipeline/pipeline.ts` roundtrip・exportBundle・`pipeline/cloud-group.ts`・`pipeline/compare.ts`・`pipeline/verify.ts`・本書 §4.8・§5.1〜§5.4 | (同上) |
| §4.2 並列化・メモリ・進捗 | `workers/pool.ts` ThreadPool・InlinePool・`workers/tasks.ts`・`workers/worker-entry.ts`・`pipeline/progress.ts`・`pipeline/pipeline.ts` peakRssBytes(最大 RSS の読み方。§3.6)・本書 §3.4・§4.9 | (同上) |
| §4.3 非破壊の守り方 | `pipeline/output-guard.ts`(本書 §2.7・§4.10・§5.5) | (同上) |
| §4.4 異常系の扱い | `errors.ts` BundleEditorError・本書 §3.2・§3.3 | (同上) |
| §3.8 書き出し設定 | `project/schema.ts`(`export` の検査)・`mask/plan.ts`(隠れの既定値)・本書 §2.6・§4.12 | (同上) |
| §3.9 方向と画素の対応 | `mask/projection.ts`・`nvr/depth.ts`(インデックスカラー)・本書 §2.3・§4.13 | (同上) |
| §3.10 3D ボリュームの判定 | `mask/geometry.ts`・本書 §4.14 | (同上) |
| §3.11 パノラマのマスク | `mask/pano-mask.ts`・本書 §4.15・§5.9 | (同上) |
| §3.12 タイルのぼかし | `mask/tile-blur.ts`・本書 §4.16 | (同上) |
| §3.13 点群への適用 | `mask/cloud-mask.ts`・`potree/potree-cloud.ts`(`boundingBox`・`rgb` の `max`)・本書 §2.4・§4.17・§5.10 | (同上) |
| §3.14 書き出しのレポート | `mask/report.ts`・`pipeline/output-guard.ts`・本書 §2.7・§3.6・§4.18 | (同上) |
| §4.6 マスクを当てる書き出しの流れ | `mask/plan.ts`・`pipeline/plan.ts`・`pipeline/pipeline.ts` exportBundle・`pipeline/cloud-group.ts`・本書 §4.8・§4.12・§5.8 | (同上) |
| §4.7 並列化・メモリ・進捗(マスクの適用) | `workers/tasks.ts`(`nvrMask` ほか)・`workers/pool.ts`(`WORKER_YOUNG_GENERATION_MB`)・`mask/tile-blur.ts`(`TILE_CACHE_BYTES`・`buildCanvas`)・`cli/src/main.ts`(`MALLOC_ENV`・`reexecWithMallocEnv`)・`pipeline/progress.ts`(`aggregate`)・本書 §3.4・§4.11・§4.19 | (同上) |
| §4.8 マスクの適用の警告・§4.4 の追加分 | `errors.ts`・本書 §3.2・§3.3 | (同上) |
| §2.5 export の表示 | `cli/src/commands/export.ts`・`cli/src/i18n/ja.json`・本書 §3.6・§3.7 | (同上) |
| §2.1〜§2.4 CLI | `cli/src/main.ts`・`cli/src/commands/*`・`cli/src/output/*`・`cli/src/mask-service/*`・`cli/src/i18n/*`(本書 §3.5〜§3.7・§4.11・§5.5・§5.6) | (同上) |
| §4.5 単体試験の持ち方 | `core/test/synth/*`(本書 §5.7) | (同上) |
| §3.8・§3.8.1・§3.12〜§3.14・§4.4・§4.6〜§4.8 ぼかしの設定・塗りつぶしの色・点群の 4 つの処理・前の形の読み替え(core) | `project/schema.ts`・`project/migrate.ts`・`project/mask-project.ts`(`migration`)・`mask/settings.ts`・`mask/plan.ts`・`mask/tile-blur.ts`・`mask/pano-mask.ts`・`mask/pano-session.ts`(`preview`)・`mask/cloud-mask.ts`・`mask/voxel.ts`・`mask/report.ts`・`pipeline/cloud-group.ts`・`pipeline/pipeline.ts`・`workers/tasks.ts`(`octreeNodeCollect`・`plyCollect`)・`errors.ts`(`VOXEL_LIMIT`・`PROJECT_LEGACY_MIGRATED`)・CLI の `i18n/ja.json`(本書 §2.6・§3.2〜§3.4・§3.6・§3.7・§4.12・§4.16〜§4.19・§5.8〜§5.10) | (単体試験仕様の作成時に割り当てる) |
| §3.7・§3.8.1・§3.11〜§3.14 ボリュームごとの処理の方式・強さ・色(読み替え・重なりの規則・レポートの形・新しいボリュームの既定) | core の `mask/settings.ts`(`resolveVolumePanorama`・`resolveVolumePointCloud`・`newVolumeProcesses`・`comparePanoramaProcess`・`compareCloudProcess`・`overlapRanks`)・`project/schema.ts`・`project/migrate.ts`・`mask/pano-mask.ts`(`panoRanking`・`panoFillColors`・`blurTile`)・`mask/pano-session.ts`・`mask/cloud-mask.ts`(`cloudRanks`)・`mask/report.ts`・CLI の `commands/export.ts`(本書 §2.6・§2.21・§4.15〜§4.18) | UT-1100〜UT-1108・UT-882・UT-883・UT-W320 |
| §3.7・§3.8.1・§3.12・§3.14・§2.1 2D マスクごとの処理(版 3・読み替え・レポートの `masks2d[]`) | 本書 §2.6・§3.6 に挙げたファイル | UT-1650〜UT-1657 |
| §3.2 サイトの構造(footprint) | core の `bundle/bundle.ts`(本書 §3.8) | (同上) |
| —(core の公開 API に足す口: 機能設計 §3.2 の footprint のほか、`MaskProject.fromValue`・`save` の `inputPath`・`defaultProjectPath`・`NvrArchive.parseContainer`。詳細設計 §3.8 の全部) | core の `bundle/bundle.ts`・`project/mask-project.ts`・`nvr/nvr-archive.ts`(本書 §3.8) | UT-400〜UT-404・UT-W100・UT-746・UT-747 |
| —(手順 3 で core へ移した階と地図の読み手) | core の `site/`(`site-model.ts`・`site-map.ts`・`map-assets.ts`・`quadtree.ts`)・`read.ts`(本書 §1.37・§2.9) | (同上) |
| §3.15 幾何の口 | core の `geometry.ts`・`mask/normalize.ts`・`mask/settings.ts`(本書 §1.9) | (同上) |
| §3.16 パノラマのマスクの分け方 | core の `mask/pano-mask.ts`(3 段)・`mask/pano-session.ts` PanoramaMaskSession・`pipeline/output-guard.ts` checkExportOutput(本書 §3.12) | (同上) |
| §3.13 点群への適用(プレビューの判定と塗り方の集計) | core の `mask/cloud-preview.ts`(`CloudPreviewJudge`・`needsCloudCollect`・`localCloudPaint`)・`pipeline/cloud-preview-collect.ts`(`collectCloudPreview`)・CLI の `mask-service`(op `cloudPreview`・`cloudPaintLine`)(本書 §1.22・§4.50・§4.51) | UT-1060〜UT-1065 |
| §3.7・§3.10・§3.14 垂直のボリューム(向きと面・局所座標の判定・レポートの向き) | core の `mask/frame.ts`(`frameOf`・`volumeOrientation`・`toLocal`・`fromLocal`・`dirToLocal`・`volumeCorners`)・`project/schema.ts`・`project/migrate.ts`・`mask/geometry.ts`(`pointInPrism`・`rayEntry`)・`mask/normalize.ts`・`mask/report.ts`・cli の `commands/export.ts`(本書 §2.22・§3.20・§4.55) | UT-1160〜UT-1176 |
| §2.34.1〜§2.34.3 NVD の判定・サイトへの写像・型の名前 | core の `bundle/bundle.ts`(`Bundle.kind`・`StructureReader.readSite`・`readDataset`・`#readSiteTransform`・`#readVisibility`)(本書 §2.34.1・§2.34.2・§4.75.1・§4.75.2・§5.58.1) | UT-1968〜UT-1973 |
| §2.34.4〜§2.34.6 NVD の書き出し・既定の名前・注記・CLI | core の `pipeline/pipeline.ts`(`runExport`)・`mask/report.ts`(`reportPathFor`)・`project/mask-project.ts`(`defaultProjectPath`)・`errors.ts`・cli の `commands/export.ts`(`renderExport`)(本書 §2.34.3・§3.21.1・§4.75.3・§4.75.4・§5.58.2) | UT-1974〜UT-1983、直したもの UT-158 |

## 7. 既知の制約

- 詰め直しは octree.bin のノードを隙間なく前から並べる。元の octree.bin にノードの間の隙間やどのノードも指さないバイトがあると、roundtrip はそれを octree.bin・hierarchy.bin の不一致として報告する(IVION の読み方には影響しない)。
- `--recompress` の Brotli は品質 11 で、八分木全体を圧縮し直すため所要時間の目安(機能設計 §4.2)の対象外とする。
- 既定のうち、σ 1.0° は 2026-10-30 の実物レビューで決めた値(0.5° から上げた)。モザイク 1.0°・余裕 2 px・τ 0.1 m は実物レビューで見直す前提の仮の値(機能設計 §3.8)。
- 強さ(`strengthDeg`)の上限は 5°(機能設計 §3.8)。VLX の最上段で σ 5° なら縁は約 540 px で、キャンバス・sharp の出力・引き先の表が 既定の σ 1.0° より約 35 MB 増え、worker 1 本は約 190 MB の見込み(未実測。§4.19)。
- RSS の抑えのうち malloc の閾値(§4.11 の `MALLOC_ENV`)は CLI が自分を execve し直して当てる。core を CLI の入口を通さずに使うと効かない(付けないと VLX の export で最大 RSS が約 370 MB 増え、1 GB を超える)。画面(SiteVantage)からの書き出しとマスクのヘルパーも CLI の入口を Node で起こすので当たる。Electron の中(utilityProcess・`ELECTRON_RUN_AS_NODE`)は malloc を自前の割り当て器に差し替えていてこの環境変数が効かず、sharp も Linux で落ちるので、sharp を辿る処理を置かない(§3.12)。この環境変数を読むのは Linux の glibc だけで、他の環境(macOS・Windows・musl)では何も変わらない(それらの環境での RSS は未実測)。
- sharp の処理は libuv のスレッドプール(既定 4 本)で動くので、`--jobs` を 4 より大きくしても画像の処理の並列は 4 で頭打ちになる。
- 変えたタイルは品質を固定して符号化し直すので、変えないタイルより画質がわずかに落ち、大きさも変わる(機能設計 §3.12)。
- 平均色・塗りは八分木と PLY を別に扱う。PLY の頂点は平均に含めず、レポートでも八分木の点と別の項目で数える(§3.6)。
- 垂直のボリュームの境界ちょうどの点を中とするのは、面の向きが 90° の倍数のときだけ確かに成り立つ。ほかの向きでは局所座標への写しの丸め(1 ulp 程度)で、境界の上の点が中にも外にもなりうる(§4.55)。
- 自由の点群マスク(`orientation: free`)を保存したプロジェクトファイルは、版が 3 のままなので、`free` を知らない古い版の読み手では検査で開けない(§2.31)。
- 同じフォルダの `a.bundle` と `a.nvd` は隣のファイルの名前(`a.mask.json`・`a.overlap.bin`・`a.thumbs.bin`)と出力の `a.report.json` を共有する。プロジェクトは識別の照合で食い違いとして止まるが、自動では分けない(§4.75.4)。
