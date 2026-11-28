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
| §1.4・§1.5 アプリの構成と技術 | `packages/bundle-editor-app` の `main/`・`preload/`・`reader/`・`shared/`(本書 §1.5〜§1.7・§3.9・§3.10・§4.20・§4.21) | (同上) |
| §2.6〜§2.8・§2.14 画面・一覧・状態の欄 | `renderer/app/`・`renderer/services/`(本書 §2.8・§4.22・§4.46) | (同上) |
| §2.9〜§2.12 ビューと地点の移動 | `renderer/view/`・`shared/pano-geometry.ts`・NavigationService(本書 §4.23・§5.12〜§5.14) | (同上) |
| §2.13 2D 地図 | `renderer/map/`・`reader/site-model.ts`・`reader/map-assets.ts`・`shared/floors.ts`(本書 §2.9・§4.24・§5.16) | (同上) |
| §2.7・§2.7.1 フロアセレクタ | FloorService・`shared/floors.ts`(`floorNames`・`floorsNamed`・`floorOptions`・`nearestOnFloor`・`followFloor`・`displayFloor`)・`reader/site-model.ts`・ViewBar・`renderer/app/dataset-open.ts`(本書 §2.23・§4.46・§4.60・§5.12・§5.46) | (同上) |
| §2.13.1 サイト地図 | `reader/site-map.ts`(`parseInfoXml`・SiteMapStore)・`shared/site-map.ts`(`parseQuadtree`)・`renderer/map/site-map-plan.ts`・`renderer/map/site-map-layer.ts` SiteMapLayer・MapPanel・core の `NvrArchive.parseContainer`(本書 §2.9・§3.8・§3.10・§4.21・§4.24・§4.61・§4.62・§5.16) | (同上) |
| §2.10・§4.11 点の大きさ | `renderer/view/cloud-material.ts`・`renderer/view/point-size.ts`・CloudView・LodSelector・CloudSettings(本書 §4.23・§5.14) | (同上) |
| §2.10.10・§4.11 点群の品質 | CloudSettings(`CLOUD_QUALITY_PRESETS`・`normalizeQualityValue`・`parseQualityValue`)・LodSelector・`datasetWeights`・CloudView(`setQuality`)・ViewController(`refreshCloudSettings`・遠平面)・MarkerLayer(`pick`)・Viewport・`app/strength-input.ts`(本書 §1.25・§2.24・§4.63・§5.47) | (同上) |
| §2.10.1〜§2.10.4・§2.12.3 点群表示のカメラと地点の移動 | `renderer/view/cloud-camera.ts`(CloudCamera・操作の量・慣性・移動の補間・`metersPerPx`)・`cloud-gesture.ts`(`dragKind`・`dragStartPx`・`keyAccepted`)・`cloud-hop.ts`(`arrowNeighbor`・`dblclickTarget`)・`cloud-navigator.ts` CloudNavigator・`edit-pointer.ts`(修飾キーとクロップの行き先)・ViewEngine(オルソのカメラ)・ViewController(`moveTo` の振り分け・ダブルクリック)(本書 §1.13・§2.16・§4.32・§4.35・§5.30・§5.32) | (同上) |
| §2.10.5〜§2.10.7 投影・向きのボタン・回り込み | `renderer/view/cloud-preset.ts`(`rotationCenter`・`switchProjection`・`orientButton`・`placeAround`・`orbitRowApply`・`orbitRowKeyAction`)・CloudViewService・`app/view-bar.ts` ViewBar・AppShell(覆い)・`cloud-material.ts`(オルソの点の大きさ)・LodSelector(本書 §2.16・§4.23・§4.33・§5.14・§5.31) | (同上) |
| §2.10.8・§2.10.9・§2.11・§2.13 クロップと押した点 | `renderer/view/crop-box.ts`(`cropInverse`・`boxesIntersect`・`cropContains`・`cropOutline`・`cropHandles`・`pickCropHandle`・`dragCropBox`)・`crop-layer.ts` CropLayer・`cloud-material.ts`・`point-pick.ts`・LodSelector・MapModel・MapRenderer(本書 §4.23・§4.24・§4.34・§4.35・§5.14・§5.31) | (同上) |
| §2.8・§2.11.1・§2.11.2・§2.13 データセットの色とパノラマの番号 | `renderer/services/dataset-style.ts`(`defaultColorOf`・`normalizeColor`・`parseStoredColors`・`storedColorsText`・`resolveDatasetColors`・`numberedLabels`)・DatasetStyleService・`view/number-labels.ts`(`drawNumberLabels`・`projectLabel`)・`view/number-label-layer.ts` NumberLabelLayer・MarkerLayer・`app/dataset-color-picker.ts` DatasetColorPicker・DatasetList・MapRenderer・MapPanel・ViewController(`refreshStyle`)(本書 §1.14・§2.17・§3.11・§4.22〜§4.24・§4.36・§4.37・§5.33) | (同上) |
| §2.28・§4.28 パノラマの正距円筒の表示 | `renderer/view/equirect-plane.ts`(平面の状態・画面と緯度経度・読む段・見えている区画・継ぎ目の写し・枠・中心の合わせ直し)・`view/pano-plane.ts`(区画の長方形と材質)・`view/equirect-view.ts` EquirectView・`shared/pano-geometry.ts`(区画の外接)・PanoNode・OverlayLayer・EditLayer・ViewEngine・ViewController・`edit/placement.ts`・`edit/handles.ts`・EditStore・NavigationService(本書 §1.15・§2.18・§4.38〜§4.40・§5.34〜§5.36) | (同上) |
| §3.8・§3.8.1・§3.12〜§3.14・§4.4・§4.6〜§4.8 ぼかしの設定・塗りつぶしの色・点群の 4 つの処理・前の形の読み替え(core) | `project/schema.ts`・`project/migrate.ts`・`project/mask-project.ts`(`migration`)・`mask/settings.ts`・`mask/plan.ts`・`mask/tile-blur.ts`・`mask/pano-mask.ts`・`mask/pano-session.ts`(`preview`)・`mask/cloud-mask.ts`・`mask/voxel.ts`・`mask/report.ts`・`pipeline/cloud-group.ts`・`pipeline/pipeline.ts`・`workers/tasks.ts`(`octreeNodeCollect`・`plyCollect`)・`errors.ts`(`VOXEL_LIMIT`・`PROJECT_LEGACY_MIGRATED`)・CLI の `i18n/ja.json`(本書 §2.6・§3.2〜§3.4・§3.6・§3.7・§4.12・§4.16〜§4.19・§5.8〜§5.10) | (単体試験仕様の作成時に割り当てる) |
| §2.21.1・§2.22・§2.23・§2.26 道具の行の選択中のマスクの処理・属性の欄・書き出しのダイアログ・読み替えの知らせ(アプリ) | `renderer/edit/blur-settings.ts`・`edit/export-form.ts`・`app/pano-blur-settings.ts` PanoBlurSettings・`app/color-swatch-picker.ts` ColorSwatchPicker・EditToolbar・MaskAttributes・ExportDialog・`reader/project-ops.ts`・ProjectStore・BundleSession(本書 §1.16・§2.19・§4.41・§4.42・§5.37) | (同上) |
| §3.7・§3.8.1・§3.11〜§3.14・§2.18・§2.21〜§2.23・§2.26 ボリュームごとの処理の方式・強さ・色(読み替え・重なりの規則・レポートの形・属性の欄・強さの入力・一覧の表記・新しいボリュームの既定) | core の `mask/settings.ts`(`resolveVolumePanorama`・`resolveVolumePointCloud`・`newVolumeProcesses`・`comparePanoramaProcess`・`compareCloudProcess`・`overlapRanks`)・`project/schema.ts`・`project/migrate.ts`・`mask/pano-mask.ts`(`panoRanking`・`panoFillColors`・`blurTile`)・`mask/pano-session.ts`・`mask/cloud-mask.ts`(`cloudRanks`)・`mask/report.ts`・CLI の `commands/export.ts`・アプリの `app/strength-input.ts` StrengthInput・`app/mask-attributes.ts`・`edit/mask-ops.ts`(`newVolume`・`patchPanorama`・`patchPointCloud`)・`edit/mask-list.ts`(本書 §2.6・§2.21・§4.15〜§4.18・§4.49) | UT-1100〜UT-1108・UT-1110〜UT-1112・UT-882・UT-883・UT-W320・UT-602・UT-913・UT-918 |
| §3.7・§3.8.1・§3.12・§3.14・§2.1・§2.18・§2.21.1・§2.22・§2.23・§2.26 2D マスクごとの処理(版 3・読み替え・レポートの `masks2d[]`・属性の欄・道具の行・処理を訊かない書き出しのダイアログ) | 本書 §2.6・§3.6・§4.42・§4.49 に挙げたファイル | UT-1650〜UT-1664 |
| §2.15 プロジェクトファイルの操作 | ProjectStore・`reader/project-ops.ts`・core の `MaskProject`・`defaultProjectPath`(本書 §3.8・§3.10・§5.17) | (同上) |
| §2.16 表示文言と辞書 | `renderer/i18n/ja.json`・`scripts/merge-i18n.ts`・`main/strings.ts`(本書 §3.11) | (同上) |
| §3.2 サイトの構造(footprint) | core の `bundle/bundle.ts`(本書 §3.8) | (同上) |
| §4.9〜§4.12 開く・読み込み・点群・マーカー | BundleSession・ReaderClient・`reader/scheduler.ts`・`nvr-cache.ts`・`cloud-store.ts`・`occlusion.ts`(本書 §4.21・§5.11・§5.13〜§5.15) | (同上) |
| §4.14・§4.15 異常系・非破壊とオフライン | 本書 §2.10・§3.10・§4.20・§4.25 | (同上) |
| §4.16 試験の流し方(閲覧) | `packages/bundle-editor-app/test/synth/*`・`main/test-hooks.ts`・`packages/bundle-editor-app/e2e/*`(本書 §5.18) | (同上) |
| §3.15 幾何の口 | core の `geometry.ts`・`mask/normalize.ts`・`mask/settings.ts`・アプリの `shared/pano-geometry.ts`(本書 §1.9・§1.10) | (同上) |
| §3.16 パノラマのマスクの分け方 | core の `mask/pano-mask.ts`(3 段)・`mask/pano-session.ts` PanoramaMaskSession・`pipeline/output-guard.ts` checkExportOutput(本書 §3.12) | (同上) |
| §2.17〜§2.20 道具・置く・直す | `renderer/edit/`(`placement.ts`・`handles.ts`・`mask-ops.ts`)・EditStore・`view/edit-layer.ts`・`edit-pointer.ts`・`point-pick.ts`・`highlight.worker.ts`(本書 §2.11・§4.26・§4.27・§5.19) | (同上) |
| §2.17〜§2.20 置いている途中の見え方・矩形の 2 回クリック・ハンドルの見た目・値の札 | `renderer/edit/placement.ts`(矩形の段階と離した時の遷移・クリックの閾値・置いている途中の図形)・`renderer/edit/edit-look.ts`(見た目の表・値の札)・`handles.ts`(回転の当たり 18 px)・`view/edit-layer.ts`・`view/edit-icons.ts`・`edit-pointer.ts`・ViewController(カーソル・ホバー)・`app/viewport.ts`(値の札)(本書 §2.11・§3.16・§4.26・§4.27・§5.19) | UT-706〜UT-716・UT-W220〜UT-W222、直したもの UT-608・UT-609・UT-610・UT-W165・UT-W171・UT-W177・UT-W191 |
| §2.21・§4.19・§4.21 重ね表示とプレビュー | OverlayService・PreviewService・`app/busy-clock.ts` BusyClock・Viewport・EditToolbar・`view/overlay-layer.ts`・`renderer/edit/pano-mask-raster.ts`・`reader/mask-service-host.ts` MaskServiceHost・CLI の `mask-service/`(本書 §3.5.2・§3.13・§4.11.1・§4.22・§4.28・§5.22・§5.24) | (同上) |
| §2.22・§2.23・§4.20 一覧・属性・数え上げ | `renderer/edit/mask-list.ts`・HitCountService・`app/mask-list-panel.ts`・`mask-attributes.ts`・`reader/hit-ledger.ts` HitLedger・`reader/hit-counter.ts`・`shared/edit-keys.ts`(本書 §2.11・§2.12・§4.28・§5.23) | (同上) |
| §2.24・§2.25・§4.18 取り消し・未保存・編集の状態 | `renderer/edit/edit-history.ts` EditHistory・EditStore・ProjectStore(本書 §2.11・§5.20・§5.21) | (同上) |
| §2.26・§4.22 書き出しの操作 | ExportSession・`renderer/edit/export-form.ts`・`app/export-dialog.ts`・`main/export-host.ts` ExportHost・`main/export-cleanup.ts`・`main/progress-throttle.ts`・`shared/export-lines.ts`・CLI の `output/progress-json.ts`・core の `exportBundle` の `onCommitted`(本書 §3.5.1・§3.14・§3.15・§4.29・§5.25・§5.26) | (同上) |
| §2.27・§4.27 Node の実行ファイル | `main/node-locator.ts` NodeLocator・`reader/mask-service-host.ts`(状態 `unavailable`)・ExportSession(本書 §3.13・§3.14・§3.19・§4.29・§4.31・§5.25) | (同上) |
| §1.6 配布物(Windows x64)・§2.6 開く前のビューの版 | `scripts/package-win.ts`・`scripts/package/`(fetch・stage・builder-config・verify)・`shared/build-info.ts`・`main/build-info-reader.ts`・AppInfoService(本書 §1.11〜§1.12・§2.13〜§2.15・§3.17〜§3.19・§4.30・§5.28・§5.29) | (同上) |
| §4.17・§4.23〜§4.25 編集の構成・目安・異常系・非破壊 | 本書 §1.8・§2.12・§3.15・§4.28・§4.29・§5.26 | (同上) |
| §4.26 試験の流し方(編集) | core の `test/synth`・`main/test-hooks.ts`(本書 §5.27) | (同上) |
| §2.19 点群表示のボリュームの見え方(点群の裏の辺は点線・面の不透明度・裏の面は塗らない) | `renderer/view/cloud-depth.ts`(判定の純関数・GLSL・`CloudDepthPass`)・`view/edit-layer.ts`・`view/view-engine.ts`・ViewController・`edit/edit-look.ts`(`VOLUME_LOOK`・`CLOUD_HIDE`)(本書 §1.17・§4.43・§5.38) | UT-940〜UT-951 |
| §2.8・§2.11.3 データセットごとの点群の表示 | `renderer/services/dataset-style.ts`(`toggledClouds`・`allCloudsHidden`)・DatasetStyleService(`hiddenClouds`・`cloudsAllHidden`・`toggleCloud`)・`app/dataset-list.ts` DatasetList・`view/cloud-view.ts` CloudView(`setHidden`)・ViewController(`refreshCloudVisibility`)・Viewport(本書 §1.18・§4.44・§4.45・§5.39) | UT-995〜UT-999・UT-1000〜UT-1006 |
| §2.10・§2.11.1 点の色の選び方(カラー / データセットの色) | CloudSettings(`colorMode`・`setColorMode`)・`renderer/view/cloud-material.ts`(`uColorMode`・`uDatasetColor`・`aHighlight`・`datasetColorRgb`・`setMaterialDatasetColor`)・`view/cloud-view.ts` CloudView(`setColorMode`・`setDatasetColors`)・ViewController(`refreshCloudColor`・`refreshStyle`)・Viewport(本書 §1.20・§4.48・§5.41) | UT-1030〜UT-1037 |
| §2.11.4 点群表示のマーカーの遮蔽と高さ | `renderer/services/cloud-settings.service.ts`(`markerOcclusion`)・`renderer/view/marker-layer.ts`(`show`)・`renderer/view/view-controller.ts`(`#showCloudMarkers`・`refreshMarkerOcclusion`)・`renderer/view/constants.ts`(`CLOUD_MARKER_LIFT_M`)・`renderer/app/viewport.ts` | §4.68・§5.51 |
| §2.10 エッジの強調(Eye-Dome Lighting) | `renderer/view/cloud-depth.ts`(`CLOUD_EDL`・`edlDepth`・`edlOrthoRef`・`edlRadius`・`edlOffsets`・`edlResponse`・`edlShade`・`edlShadeAt`・`EDL_FRAGMENT_SHADER`・`CloudDepthPass.setEdl`)・CloudSettings(`edl`・`setEdl`)・ViewEngine(`setEdl`)・ViewController(`refreshEdl`)・Viewport(本書 §1.17・§4.43.1・§5.38) | UT-1040〜UT-1049 |
| §2.6・§2.7.1・§2.8 データセットとパノラマの一覧(左の列の上下 2 枠) | `renderer/app/dataset-open.ts`(`datasetOfKey`・`chosenDataset`・`isRowDimmed`・`offFloorDatasets`)・`app/dataset-list.ts` DatasetList・`app/panorama-list.ts` PanoramaList・`app/split-ratio.ts`(`readRatio`・`writeRatio`・`topPaneRatio`)・AppShell(左の列の格子と境目)(本書 §1.19・§2.20・§4.46・§4.47・§5.40) | UT-756・UT-1010〜UT-1018・UT-1231 |
| §2.21.2 点群の処理の切り替えとプレビュー | core の `mask/cloud-preview.ts`(`CloudPreviewJudge`・`needsCloudCollect`・`localCloudPaint`)・`pipeline/cloud-preview-collect.ts`(`collectCloudPreview`)・CLI の `mask-service`(op `cloudPreview`・`cloudPaintLine`)・`reader/mask-service-host.ts`(`maskCloudPreview`・`cloudPreviewValue`)・CloudPreviewService・`renderer/view/cloud-preview-apply.ts`(`previewNodeColors`)・`view/cloud-material.ts`(`aPreview`)・`view/cloud-view.ts` CloudView(`setCloudPreview`)・ViewController(`cloudPreviewSink`)・`app/cloud-process-settings.ts` CloudProcessSettings・EditToolbar・Viewport・AppShell(本書 §1.22・§4.50〜§4.54・§5.43) | UT-1060〜UT-1077 |
| §3.7・§3.10・§3.14 垂直のボリューム(向きと面・局所座標の判定・レポートの向き) | core の `mask/frame.ts`(`frameOf`・`volumeOrientation`・`toLocal`・`fromLocal`・`dirToLocal`・`volumeCorners`)・`project/schema.ts`・`project/migrate.ts`・`mask/geometry.ts`(`pointInPrism`・`rayEntry`)・`mask/normalize.ts`・`mask/report.ts`・cli の `commands/export.ts`(本書 §2.22・§3.20・§4.55) | UT-1160〜UT-1176 |
| §2.29 垂直のボリューム(置く・直す・描き方と 2D 地図・一覧と属性) | `renderer/edit/vertical-volume.ts`・`edit/placement.ts`・`edit/handles.ts`(`volumeHandles`・`faceW`・`heightAxis`)・`edit/mask-ops.ts`(`newVolume`・`finalizeVolume`・`thicknessToAttrs`)・`edit/edit-look.ts`・`edit/mask-list.ts`・`map/map-volumes.ts`・MapRenderer・MapPanel・`shared/edit-keys.ts`・`services/cloud-preview.service.ts`(`cloudPaintKey`)・EditStore・`view/edit-pointer.ts`・ViewController・EditLayer(`volumeEdgeSegments`・`volumeFaceTriangles`・`axisScreenAngle`)・EditToolbar・MaskAttributes・MaskListPanel(本書 §4.56〜§4.59・§5.44・§5.45) | UT-1180〜UT-1210 |
| §2.34.1〜§2.34.3 NVD の判定・サイトへの写像・型の名前 | core の `bundle/bundle.ts`(`Bundle.kind`・`StructureReader.readSite`・`readDataset`・`#readSiteTransform`・`#readVisibility`)・`reader/summary-builder.ts`(本書 §2.34.1・§2.34.2・§4.75.1・§4.75.2・§5.58.1) | UT-1968〜UT-1973・UT-2000〜UT-2002 |
| §2.34.4〜§2.34.6 NVD の書き出し・既定の名前・注記・CLI とダイアログ | core の `pipeline/pipeline.ts`(`runExport`)・`mask/report.ts`(`reportPathFor`)・`project/mask-project.ts`(`defaultProjectPath`)・`errors.ts`・cli の `commands/export.ts`(`renderExport`)・`main/dialogs.ts`・`main/ipc.ts`・`renderer/edit/export-form.ts`(`defaultOutputPath`)・ExportDialog・ExportSession(`exportKind`)・StatusPanel(本書 §2.34.3・§3.21.1・§3.21.4・§4.75.3〜§4.75.5・§5.58.2) | UT-1974〜UT-1983・UT-2003〜UT-2010、直したもの UT-158・UT-578 |
| §2.34.7〜§2.34.12 地図の代わりの上面図 | `reader/top-view.ts`・`reader/top-view-host.ts`・`reader/top-view-worker.ts`・ReaderService(op `topViewMap`)・`shared/protocol.ts`・`shared/summary.ts`・CloudSettings(`cloudStates`)・ViewController(`#startBackground`)・`renderer/map/map-model.ts`(`initialTopView`・`topViewOnGiveUp`)・MapPanel(`#syncTopViews`・`#placeMap`)・`scripts/build.ts`・`scripts/package/verify.ts`(本書 §2.34.4・§2.34.5・§3.21.2・§3.21.3・§4.75.6〜§4.75.9・§5.58.3) | UT-2011〜UT-2039・UT-W350〜UT-W353、直したもの UT-431・UT-539・UT-687 |

## 7. 既知の制約

- アプリ: 地点の階とデータセットの地図の階は高さだけで決める(機能設計 §2.7.1)。高さの範囲が重なる階では並びで先の階に入るので、名前の違う階が別の建物で同じ高さにあると、後の階の地点はその階の名に絞っても出ず、占有図は先の階の素材の選び方に従う。
- 詰め直しは octree.bin のノードを隙間なく前から並べる。元の octree.bin にノードの間の隙間やどのノードも指さないバイトがあると、roundtrip はそれを octree.bin・hierarchy.bin の不一致として報告する(IVION の読み方には影響しない)。
- `--recompress` の Brotli は品質 11 で、八分木全体を圧縮し直すため所要時間の目安(機能設計 §4.2)の対象外とする。
- 既定のうち、σ 1.0° は 2026-10-30 の実物レビューで決めた値(0.5° から上げた)。モザイク 1.0°・余裕 2 px・τ 0.1 m は実物レビューで見直す前提の仮の値(機能設計 §3.8)。
- 強さ(`strengthDeg`)の上限は 5°(機能設計 §3.8)。VLX の最上段で σ 5° なら縁は約 540 px で、キャンバス・sharp の出力・引き先の表が 既定の σ 1.0° より約 35 MB 増え、worker 1 本は約 190 MB の見込み(未実測。§4.19)。
- RSS の抑えのうち malloc の閾値(§4.11 の `MALLOC_ENV`)は CLI が自分を execve し直して当てる。core を CLI の入口を通さずに使うと効かない(付けないと VLX の export で最大 RSS が約 370 MB 増え、1 GB を超える)。アプリの書き出しとマスクのヘルパーは CLI の入口を Node で起こすので当たる(§3.15)。Electron の中(utilityProcess・`ELECTRON_RUN_AS_NODE`)は malloc を自前の割り当て器に差し替えていてこの環境変数が効かず、sharp も Linux で落ちるので、sharp を辿る処理を置かない(§1.8)。この環境変数を読むのは Linux の glibc だけで、他の環境(macOS・Windows・musl)では何も変わらない(それらの環境での RSS は未実測)。
- sharp の処理は libuv のスレッドプール(既定 4 本)で動くので、`--jobs` を 4 より大きくしても画像の処理の並列は 4 で頭打ちになる。
- 変えたタイルは品質を固定して符号化し直すので、変えないタイルより画質がわずかに落ち、大きさも変わる(機能設計 §3.12)。
- 平均色・塗りは八分木と PLY を別に扱う。PLY の頂点は平均に含めず、レポートでも八分木の点と別の項目で数える(§3.6)。
- アプリ: `footprint` の無い地点のマーカーは `cam_head` の位置(目の高さ)に浮く。深度の復号に失敗した地点では壁の向こうのマーカーも出る。
- アプリ: 読み取りプロセスからレンダラへのバイト列は構造化複製で 1 度写る(`MessagePortMain` が ArrayBuffer を移譲できないため)。
- アプリ: 一時作業領域の残りは pid の生死で判定するので、pid が再利用されていると次の起動まで残る。
- アプリ: 点群表示のカメラの遠い面は 10 km で、これより大きいサイトは遠くの点が切れる。
- アプリ: サイト地図の `orientation` は、ラジアンで +x から +y へ回る向きを正とみなして当てる。手元のサンプルはどれもほぼ 0 で、0 でない bundle での単位と向きは確かめていない(§2.9)。
- アプリ: devcontainer の E2E はソフトウェアの WebGL で動かし、OS の sandbox が使えないホストでは `--no-sandbox` で起こす(試験の起動だけの指定)。
- アプリ: 試験用の口を止める条件は `app.isPackaged` に頼る。配布物(§2.13)ではこれが真になる。
- アプリ: ソースから起こしたときは、重ね表示・数え上げ・プレビュー・書き出しは利用者の PC の Node 22.18 以上と、ビルドした `packages/cli/dist` を要る(§4.29)。macOS でデスクトップから起動したアプリはシェルの `PATH` を受け継がないことが多く、`node` が見つからないときは `BUNDLE_EDITOR_NODE` で指す。配布物は Windows x64 だけで、Node と CLI を同梱する(§2.13)。
- 配布物: その版を初めて起こすときだけ `%LOCALAPPDATA%\bundle-editor` へ展開するので初回の起動に数秒〜十数秒かかる(§5.28.1)。展開先は残り続け、アンインストールの手順は無い(不要になったら利用者がフォルダを消す)。exe は署名しない。
- 配布物: 展開した後に起こせること、Node の無い PC で重ね表示・数え上げ・プレビュー・書き出しが動くことは devcontainer では確かめられず、Windows の実機で見る(§5.28)。
- アプリ: 書き出しの CLI が出力を改名してから `renamed` の行がメインに届くまでの間に kill されると、その出力は残る(§3.5.1)。改名の後に CLI が止まらないことはほぼ無いので、この窓は閉じない。
- アプリ: マスクのヘルパーとの行は JSON で、重ね表示の区分とプレビューのタイルを base64 で載せる(段 2 の区分は 1 ボリュームで最大約 2.8 MB の行)。追従の目安(機能設計 §4.23)に足りるかは実物レビューで確かめる。
- アプリ: アプリと書き出しの CLI の両方が異常終了すると、出力先のフォルダの一時ファイル(`.<名前>.<pid>-*.partial`)は残る(起動時の掃除は一時フォルダだけを見る。アプリだけが落ちたときは CLI が標準入力の終わりで自分で消す)。CLI の異常終了と同じ扱い。
- アプリ: 重ね表示の区分は 1 px の広げを入れないので、書き出しでぼかす範囲より縁で 1 画素(段 2 で 0.2° 未満)狭く見える(§3.12)。
- 垂直のボリュームの境界ちょうどの点を中とするのは、面の向きが 90° の倍数のときだけ確かに成り立つ。ほかの向きでは局所座標への写しの丸め(1 ulp 程度)で、境界の上の点が中にも外にもなりうる(§4.55)。
- 自由の点群マスク(`orientation: free`)を保存したプロジェクトファイルは、版が 3 のままなので、`free` を知らない古いアプリでは検査で開けない(§2.31)。
- 自由の点群マスクの受け付けない形の閾値(0.05 m)とほぼ水平の判定(0.01)は仮の値で、実物レビューで直す(§4.71)。
- 垂直のボリュームの小さすぎる形の閾値(水平の距離 0.1 m・高さの差 0.05 m)は仮の値で、実物レビューで直す(§4.56)。
- 同じフォルダの `a.bundle` と `a.nvd` は隣のファイルの名前(`a.mask.json`・`a.overlap.bin`・`a.thumbs.bin`)と出力の `a.report.json` を共有する。プロジェクトは識別の照合で食い違いとして止まるが、自動では分けない(§4.75.4)。
