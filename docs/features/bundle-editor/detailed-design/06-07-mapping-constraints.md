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
| §4.2 並列化・メモリ・進捗 | `workers/pool.ts` ThreadPool・InlinePool・`workers/tasks.ts`・`workers/worker-entry.ts`・`pipeline/progress.ts`・本書 §3.4・§4.9 | (同上) |
| §4.3 非破壊の守り方 | `pipeline/output-guard.ts`(本書 §2.7・§4.10・§5.5) | (同上) |
| §4.4 異常系の扱い | `errors.ts` BundleEditorError・本書 §3.2・§3.3 | (同上) |
| §3.8 書き出し設定 | `project/schema.ts`(`export` の検査)・`mask/plan.ts`(既定値)・本書 §2.6・§4.12 | (同上) |
| §3.9 方向と画素の対応 | `mask/projection.ts`・`nvr/depth.ts`(インデックスカラー)・本書 §2.3・§4.13 | (同上) |
| §3.10 3D ボリュームの判定 | `mask/geometry.ts`・本書 §4.14 | (同上) |
| §3.11 パノラマのマスク | `mask/pano-mask.ts`・本書 §4.15・§5.9 | (同上) |
| §3.12 タイルのぼかし | `mask/tile-blur.ts`・本書 §4.16 | (同上) |
| §3.13 点群への適用 | `mask/cloud-mask.ts`・`potree/potree-cloud.ts`(`boundingBox`・`rgb` の `max`)・本書 §2.4・§4.17・§5.10 | (同上) |
| §3.14 書き出しのレポート | `mask/report.ts`・`pipeline/output-guard.ts`・本書 §2.7・§3.6・§4.18 | (同上) |
| §4.6 マスクを当てる書き出しの流れ | `mask/plan.ts`・`pipeline/plan.ts`・`pipeline/pipeline.ts` exportBundle・`pipeline/cloud-group.ts`・本書 §4.8・§4.12・§5.8 | (同上) |
| §4.7 並列化・メモリ・進捗(マスクの適用) | `workers/tasks.ts`(`nvrMask` ほか)・`pipeline/progress.ts`(`aggregate`)・本書 §3.4・§4.19 | (同上) |
| §4.8 マスクの適用の警告・§4.4 の追加分 | `errors.ts`・本書 §3.2・§3.3 | (同上) |
| §2.5 export の表示 | `cli/src/commands/export.ts`・`cli/src/i18n/ja.json`・本書 §3.6・§3.7 | (同上) |
| §2.1〜§2.4 CLI | `cli/src/main.ts`・`cli/src/commands/*`・`cli/src/output/*`・`cli/src/i18n/*`(本書 §3.5〜§3.7・§4.11・§5.6) | (同上) |
| §4.5 単体試験の持ち方 | `core/test/synth/*`(本書 §5.7) | (同上) |

## 7. 既知の制約

- 詰め直しは octree.bin のノードを隙間なく前から並べる。元の octree.bin にノードの間の隙間やどのノードも指さないバイトがあると、roundtrip はそれを octree.bin・hierarchy.bin の不一致として報告する(IVION の読み方には影響しない)。
- `--recompress` の Brotli は品質 11 で、八分木全体を圧縮し直すため所要時間の目安(機能設計 §4.2)の対象外とする。
- 書き出し設定の仮の既定(σ 0.5°・モザイク 1.0°・余裕 2 px・τ 0.1 m)は実物レビューで見直す前提の値(機能設計 §3.8)。
- 強さ(`strengthDeg`)の上限は 5°(機能設計 §3.8)。VLX の最上段で σ 5° なら縁は約 540 px で、worker 1 本は約 180 MB に収まる見込み(§4.19)。
- sharp の処理は libuv のスレッドプール(既定 4 本)で動くので、`--jobs` を 4 より大きくしても画像の処理の並列は 4 で頭打ちになる。
- 変えたタイルは品質を固定して符号化し直すので、変えないタイルより画質がわずかに落ち、大きさも変わる(機能設計 §3.12)。
- 平均色・塗りは八分木と PLY を別に扱う。PLY の頂点は平均に含めず、レポートでも八分木の点と別の項目で数える(§3.6)。
