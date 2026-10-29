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
| §2.1〜§2.4 CLI | `cli/src/main.ts`・`cli/src/commands/*`・`cli/src/output/*`・`cli/src/i18n/*`(本書 §3.5〜§3.7・§4.11・§5.6) | (同上) |
| §4.5 単体試験の持ち方 | `core/test/synth/*`(本書 §5.7) | (同上) |

## 7. 既知の制約

- 詰め直しは octree.bin のノードを隙間なく前から並べる。元の octree.bin にノードの間の隙間やどのノードも指さないバイトがあると、roundtrip はそれを octree.bin・hierarchy.bin の不一致として報告する(IVION の読み方には影響しない)。
- `--recompress` の Brotli は品質 11 で、八分木全体を圧縮し直すため所要時間の目安(機能設計 §4.2)の対象外とする。
- 2D マスクの方向(緯度・経度)の基準軸は 01 では定めず、値を保持するだけにする。cam_head の座標系とパノラマの画像の向きの対応はマスクの適用のタスクで決め、本書 §2.6 に書き足す。
