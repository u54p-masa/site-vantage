// preload が window.siteVantage に出す口とチャネル名・DTO・引数の検証(詳細設計 §3.2)。型の正はこのファイルで、main と preload の両方が使う。
// shared は Node も electron も import しない。
import { DEFAULT_CROP_DEPTH, DEFAULT_CROP_FLOOR, DEFAULT_CROP_MODE, isCropMode, parseCropDepth, parseCropFloor, type CropDepthSetting, type CropFloorSetting, type CropMode } from './crop-mode.ts';
import { parseCropPatch, parsePaneCropPatch, type CropPatch, type CropRow, type PaneCropPatch, type PaneCropRow } from './crop.ts';
import { parseHideVolumePatch, type HideVolumePatch, type HideVolumeRow } from './hide-volume.ts';
import { DEFAULT_MODEL_PHYSICS, parseModelPhysicsPatch, parsePhysicsVoxelPatch, type ModelPhysicsPatch, type ModelPhysicsSettings, type PhysicsIndexKey, type PhysicsVoxelPatch, type PhysicsVoxelRow } from './model-physics.ts';
import { parseDollhousePatch, type DollhousePatch, type DollhouseRow } from './dollhouse.ts';
import { parsePoiFilterPatch, type PoiFilterPatch, type PoiFilterRow } from './poi-filter.ts';
import { DEFAULT_PANO_ADJUST, PANO_ADJUST_LIMITS, parsePanoAdjustPatch, type PanoAdjustPatch, type PanoAdjustSettings } from './pano-adjust.ts';
import { CACHE_LIMITS, type CacheDeleteRequest, type CacheDeleteResult, type CacheDownloadRequest, type CacheKind, type CacheSiteUsage, type CacheView, isCacheLimit } from './cache-api.ts';
import type { MeasureExportBridge } from './measure-export-api.ts';
import type { SiteGeoRef } from './geo-ref.ts';
import { DEFAULT_MEASURE_COORDS, DEFAULT_MEASURE_DIGITS, DEFAULT_MEASURE_DISPLAY, DEFAULT_MEASURE_UNITS, type MeasureCoords, type MeasureDigits, type MeasureDisplay, type MeasureList, type MeasurePutResult, type MeasureRemoveResult, type MeasureUnits, type Measurement, isMeasureCoords, isMeasureDigit, isMeasureUnits, parseMeasureDisplay } from './measure.ts';
import { type AiBridge, type AiLabelSettings, DEFAULT_AI_LABEL_SETTINGS, parseAiLabelPatch } from './ai-api.ts';
import type { CadBridge } from './cad-api.ts';
import { type BimBridge, type BimSettings, type BimSettingsPatch, DEFAULT_BIM_SETTINGS, parseBimSettingsPatch } from './bim-api.ts';
import type { ViewerBridge } from './viewer-api.ts';
import { type MeshBridge, type MeshConditions, DEFAULT_MESH_CONDITIONS, parseMeshPatch } from './mesh-api.ts';
import { type MeshTiledBridge, type MeshTiledConditions, DEFAULT_TILED_CONDITIONS, parseTiledPatch } from './mesh-tiled-api.ts';
import type { Model3dBridge } from './model3d-api.ts';
import type { PoiBridge } from './poi-api.ts';
import type { ProjectBridge } from './project-api.ts';
import type { ViewPresetBridge } from './view-preset-api.ts';
import type { Volume } from './be-core.ts';
import type { MaskExportEvent, MaskExportRejected, MaskExportTarget, MaskProjectView, MaskToolsStatus } from './mask-api.ts';
import type { MaskPanoPreview, MaskPanoSave } from './mask-pano.ts';
import type { MaskCloudPaint, MaskOverlayValue, MaskPreviewResult, MaskServiceEvent } from './mask-service-api.ts';
import type { OverlapEvent, OverlapTableView } from './overlap-api.ts';
export { OVERLAP_EVENT } from './overlap-api.ts';
import { DEFAULT_PLATE_SETTINGS, type PlateBridge, type PlateSettings, parsePlateSettingsPatch } from './plate-api.ts';
import type { Box3, Vec3 } from './node-box.ts';
import type { Result, ResultError } from './result.ts';
import { DEFAULT_LEFT_SECTION, type LeftSectionId, isLeftSection } from './left-sections.ts';
import { DEFAULT_RIGHT_SECTION, type RightSectionId, isRightSection } from './right-sections.ts';
import { DEFAULT_CENTER_LAYOUT, parseCenterLayout } from './center-layout.ts';
import { isMapRotation } from './map-rotation.ts';
import { ATTENUATED_POINT_SIZE_LIMIT, DEFAULT_BACKGROUND, DEFAULT_PANE_DISPLAY, POINT_SIZE_LIMIT, type PaneDisplay, type PointSizeModeSetting, isAttenuatedPointSize, isBackground, isPointSize, isPointSizeMode } from './pane-display.ts';
export { ATTENUATED_POINT_SIZE_LIMIT, DEFAULT_BACKGROUND, DEFAULT_PANE_DISPLAY, POINT_SIZE_LIMIT, POINT_SIZE_MODES, isAttenuatedPointSize, isBackground, isPointSize, isPointSizeMode, mergePaneDisplay, paneDisplayOf, readPaneDisplay, type PaneDisplay, type PaneDisplayPatch, type PointSizeModeSetting } from './pane-display.ts';
import { CLOUD_PROJECTION_DEFAULT, type CloudProjection, type CloudQualitySettings, DEFAULT_CLOUD_QUALITY, EDL_DEFAULT, POINT_COLOR_MODE_DEFAULT, POINT_TRANSPARENCY, type PointColorMode, isCloudProjection, isPointColorMode, isPointTransparency, parseCloudQualityPatch } from './cloud-display.ts';

export const CHANNELS = {
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  instancesList: 'instances:list',
  instancesAdd: 'instances:add',
  instancesRemove: 'instances:remove',
  instancesSelect: 'instances:select',
  authStart: 'auth:start',
  authReopen: 'auth:reopen',
  authCancel: 'auth:cancel',
  authRetry: 'auth:retry',
  authLogout: 'auth:logout',
  sitesList: 'sites:list',
  siteOpen: 'site:open',
  siteClose: 'site:close',
  siteModel: 'site:model',
  siteGeoRef: 'site:geo-ref',
  datasetOpen: 'dataset:open',
  cloudReadHierarchy: 'cloud:read-hierarchy',
  cloudReadNode: 'cloud:read-node',
  cloudCancel: 'cloud:cancel',
  volumeList: 'volume:list',
  volumeLoad: 'volume:load',
  volumeSave: 'volume:save',
  volumeDelete: 'volume:delete',
  physicsIndexOpen: 'physics:index-open',
  physicsIndexRead: 'physics:index-read',
  physicsIndexPutBegin: 'physics:index-put-begin',
  physicsIndexPutChunk: 'physics:index-put-chunk',
  physicsIndexPutEnd: 'physics:index-put-end',
  physicsIndexDelete: 'physics:index-delete',
  measureList: 'measure:list',
  measurePut: 'measure:put',
  measureRemove: 'measure:remove',
  poisList: 'pois:list',
  poiIcon: 'poi:icon',
  authChanged: 'auth:changed',
  cacheGet: 'cache:get',
  cacheClear: 'cache:clear',
  cachePin: 'cache:pin',
  cacheResume: 'cache:resume',
  cacheCheck: 'cache:check',
  cacheCancelPin: 'cache:cancel-pin',
  cacheUnpin: 'cache:unpin',
  cacheUsage: 'cache:usage',
  cacheDeleteScope: 'cache:delete-scope',
  cacheDownload: 'cache:download',
  cacheRefresh: 'cache:refresh',
  cacheOpenLog: 'cache:open-log',
  cacheChanged: 'cache:changed',
  connectivityChanged: 'connectivity:changed',
  /** 手元の bundle の行を足す(詳細設計 §72.6.5)。パスは main がダイアログで決め、引数を取らない。 */
  bundlesAdd: 'bundles:add',
  /** マスクのプロジェクトの読み書き(詳細設計 §73.3)。開いている bundle の隣のファイルだけを扱い、パスを受け取らない。 */
  maskLoad: 'mask:load',
  maskSave: 'mask:save',
  maskReset: 'mask:reset',
  /** マスクの書き出し(詳細設計 §73.7・§73.8)。出力先は main の保存のダイアログで決めて main が覚え、レンダラからパスを受け取らない。 */
  maskTools: 'mask:tools',
  maskExportPick: 'mask:export-pick',
  maskExportStart: 'mask:export-start',
  maskExportAbort: 'mask:export-abort',
  maskExportReveal: 'mask:export-reveal',
  maskExportOpen: 'mask:export-open',
  /** マスクのヘルパーの数え上げと起こし直し(詳細設計 §73.12.5)。地点は imageId だけでやり取りする。 */
  maskCount: 'mask:count',
  maskCountCancel: 'mask:count-cancel',
  maskServiceRetry: 'mask:service-retry',
  /** パノラマのプレビュー(詳細設計 §73.14.1)。main が今の地点の分だけ覚え、viewer:pano-image の応えに添える。 */
  maskPreview: 'mask:preview',
  maskPreviewClear: 'mask:preview-clear',
  /** 当たる範囲の重ね表示(詳細設計 §73.15.1)。段は main が決める。 */
  maskOverlay: 'mask:overlay',
  /** 点群のプレビューの塗り方(詳細設計 §73.16.1)。集めの要る区画だけを鍵と組で渡す。 */
  maskCloudPreview: 'mask:cloud-preview',
  /** 点群の重なりの整理(詳細設計 §74.3.1)。始める・隠したデータセットの id・最後の表を引く。知らせは OVERLAP_EVENT(表を添えない)。 */
  overlapStart: 'overlap:start',
  overlapHidden: 'overlap:hidden',
  overlapTable: 'overlap:table',
} as const;

/** 解凍の進み具合の知らせ(詳細設計 §72.6.5)。 */
export const BUNDLE_PROGRESS_EVENT = 'bundle:progress';

// ---- 設定(詳細設計 §2.1) ----

export type Language = 'ja' | 'en';
export type Theme = 'light' | 'dark';

export interface PanelSettings {
  readonly open: boolean;
  /** CSS の px。 */
  readonly width: number;
}

/** 左パネルは最後に開いた節も持つ(詳細設計 §24.2)。 */
export interface LeftPanelSettings extends PanelSettings {
  readonly section: LeftSectionId;
}

/** 右パネルは最後に開いた区画も持つ(詳細設計 §22.2)。 */
export interface RightPanelSettings extends PanelSettings {
  readonly section: RightSectionId;
}

/** 中央パネルの下の地図の区画(詳細設計 §21.4.11)。 */
export interface MapPanelSettings {
  readonly open: boolean;
  /** CSS の px。 */
  readonly height: number;
  /** 2D フロアマップの回転(度。0.1° 刻みの (−180, 180]。詳細設計 §21.4.11)。 */
  readonly rotation: number;
}

/** 3D モデルの操作パネルの姿(詳細設計 §64.2。mmview2 の PanelDock と同じ 2 択)。 */
export type Model3dPanelDock = 'embed' | 'float';

/** 3D モデルの操作パネルの姿と、浮いた窓の位置(中央パネルの左上からの CSS の px)と幅(ふちで伸縮した値。mmview2 の `persistSize="width"` の写し)。 */
export interface Model3dPanelSettings {
  readonly dock: Model3dPanelDock;
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

/** スペースクリアの塗る範囲(底面だけか、全面か。詳細設計 §62.24.7)。 */
export const HIDE_FILL_MODES = ['bottom', 'all'] as const;
export type HideFillMode = (typeof HIDE_FILL_MODES)[number];

export function isHideFillMode(v: unknown): v is HideFillMode {
  return (HIDE_FILL_MODES as readonly unknown[]).includes(v);
}

/** スペースクリアの操作パネルの姿と浮いた窓の位置・幅(Model3dPanelSettings と同じ範囲と意味)と、埋め込みの高さ(px。null は既定の式。詳細設計 §62.21.1)と、塗る範囲(§62.24.7)。 */
export interface HideVolumePanelSettings {
  readonly dock: Model3dPanelDock;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly embedHeight: number | null;
  readonly fill: HideFillMode;
  /** セッションのあいだ、作成・編集中の立体の外の点を描かない(詳細設計 §62.26.1。既定 偽)。 */
  readonly pointsInsideOnly: boolean;
  /** セッションのあいだ、作成・編集中の立体の中の点をマゼンタで描く(詳細設計 §62.26.1。既定 偽)。 */
  readonly pointsHighlight: boolean;
}

/** マスクの区画のプレビューの入切(詳細設計 §73.13.1。統合の手順 4 の設計 §5.7・§8)。操作パネルの置き場は panels.hideVolume のまま。 */
export interface MaskPanelSettings {
  /** パノラマのプレビュー(既定 入)。 */
  readonly panoPreview: boolean;
  /** パノラマの重ね表示(既定 切)。 */
  readonly overlay: boolean;
  /** 点群のプレビュー(既定 切)。 */
  readonly cloudPreview: boolean;
}

/** ビュープリセットの保存・編集のパネルの姿と浮いた窓の位置・幅・埋め込みの高さ(HideVolumePanelSettings と同じ範囲と意味。詳細設計 §70.4)。 */
export interface ViewPresetPanelSettings {
  readonly dock: Model3dPanelDock;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly embedHeight: number | null;
}

/**
 * プライマリの「視点の操作」のフローティングの ON / OFF と位置(詳細設計 §58.17.4)。x・y は中央パネルの左上からの CSS の px で、
 * どちらも数(isModel3dPanelCoord の範囲)か、どちらも null(覚えた位置が無い = 既定の位置)。
 */
export interface ViewOpsPanelSettings {
  readonly open: boolean;
  readonly x: number | null;
  readonly y: number | null;
}

/** 中央パネルのペインの種類(プライマリビュー・地図・点群の立面。詳細設計 §58.2)。 */
export const PANE_KINDS = ['view3d', 'map'] as const;
export type PaneKind = (typeof PANE_KINDS)[number];
/** 立面の向き(見る向き)。 */
export const ELEVATION_FACINGS = ['north', 'east', 'south', 'west'] as const;
export type ElevationFacing = (typeof ELEVATION_FACINGS)[number];
/** ペインの設定。facing は種類が立面でなくても持つ(立面に替えたときに使う)。 */
/** 立面のペインのクロップ(詳細設計 §58.15)。linked はプライマリビューの箱、own はペインだけの箱、off は切り取らない。 */
export const PANE_CROPS = ['linked', 'own', 'off'] as const;
export type PaneCrop = (typeof PANE_CROPS)[number];
/** プライマリ以外の 3D 表示のペインの選択肢(詳細設計 §58.16)。viewLock は view-lock.ts の ViewLock と同じ値。 */
export const PANE_VIEW_LOCKS = ['none', 'top', 'bottom', 'side', 'bird'] as const;
export type PaneViewLock = (typeof PANE_VIEW_LOCKS)[number];
export const PANE_SOURCES = ['cloud', 'pano'] as const;
export type PaneSource = (typeof PANE_SOURCES)[number];
export const PANE_NAVS = ['firstPerson', 'orbit'] as const;
export type PaneNav = (typeof PANE_NAVS)[number];
export interface PaneView3dSetting {
  readonly source: PaneSource;
  readonly projection: CloudProjection;
  readonly nav: PaneNav;
  readonly dollhouse: boolean;
  readonly viewLock: PaneViewLock;
  /** ロケーションマーカーを出すか。 */
  readonly markers: boolean;
  /** そのペインの点群の表示設定(プライマリ以外。機能設計 §47.2)。 */
  readonly display: PaneDisplay;
}
/** 既定の 3D 表示(点群・平行投影・オービット・ドールハウスなし・サイドの固定・既定の表示設定。今までの立面と同じ見え方)。 */
export const DEFAULT_PANE_VIEW: PaneView3dSetting = { source: 'cloud', projection: 'ortho', nav: 'orbit', dollhouse: false, viewLock: 'side', markers: true, display: DEFAULT_PANE_DISPLAY };
export interface PaneSetting { readonly kind: PaneKind; readonly facing: ElevationFacing; readonly crop: PaneCrop; readonly view: PaneView3dSetting }
/** 段(上か下)。split は左右に分けるか、ratio は左の割合。 */
export interface RowLayout { readonly split: boolean; readonly ratio: number; readonly left: PaneSetting; readonly right: PaneSetting }
/** 中央パネルの分割レイアウト。split は上下に分けるか、ratio は上の割合。 */
/** split は上下に分けるか(2026-11-06 から常に真。前の版の偽は bottomVisible 偽へ写す)、bottomVisible は下の段を出すか(トップバーの入切。§58.16)。 */
export interface CenterLayout { readonly split: boolean; readonly bottomVisible: boolean; readonly ratio: number; readonly top: RowLayout; readonly bottom: RowLayout }

/** ライブラリの表示形式(大きいアイコン・小さいアイコン・リスト。機能設計 §13.13)。 */
export const LIBRARY_VIEWS = ['icon-l', 'icon-s', 'list'] as const;
export type LibraryView = (typeof LIBRARY_VIEWS)[number];

/** 3D モデルの設定(詳細設計 §14.8.5、機能設計 §13.16.1)。保存先の項目(storage)はレンダラへ出さないのでここに無い。 */
export interface Model3dSettings {
  readonly autoPreview: boolean;
  /** 選択の枠。color は # と英小文字の 16 進 6 桁、opacity は 0〜1 の不透明度。 */
  readonly selectionBox: { readonly visible: boolean; readonly color: string; readonly opacity: number };
  /** アンロックを同時変形する。 */
  readonly simultaneous: boolean;
  readonly libraryView: LibraryView;
  /** 移動のギズモに水平の回転を出す(機能設計 §13.19.5)。 */
  readonly gizmoMoveWithRotate: boolean;
}

/** 設定(instances を除く)。 */
export interface AppSettings {
  /** null は OS の言語。 */
  readonly language: Language | null;
  /** null は OS の設定。切り替えて初めて値を持つ。 */
  readonly theme: Theme | null;
  readonly panels: { readonly left: LeftPanelSettings; readonly right: RightPanelSettings; readonly map: MapPanelSettings; readonly model3d: Model3dPanelSettings; readonly hideVolume: HideVolumePanelSettings; readonly viewOps: ViewOpsPanelSettings; readonly viewPreset: ViewPresetPanelSettings; readonly mask: MaskPanelSettings };
  readonly pointBudget: number;
  /** 固定の px。 */
  readonly pointSize: number;
  /** 点の大きさの方式(詳細設計 §12.13)。 */
  readonly pointSizeMode: PointSizeModeSetting;
  /** 減衰の大きさ(0.01〜1。点の幅は値 ÷ 23 m)。 */
  readonly attenuatedPointSize: number;
  /** 3D 表示の背景色(#rrggbb の英小文字。詳細設計 §12.14)。 */
  readonly background: string;
  /** 点の色の選び方(詳細設計 §47.3)。 */
  readonly pointColorMode: PointColorMode;
  /** エッジの強調。 */
  readonly edl: boolean;
  /** 点群の表示の投影(詳細設計 §53.10)。 */
  readonly projection: CloudProjection;
  /** 点の透明度(%。0〜95 の 5 刻み)。 */
  readonly pointTransparency: number;
  /** 表示クオリティの状態と範囲・詳細度・最小ノードサイズ(上限は pointBudget)。 */
  readonly cloudQuality: CloudQualitySettings;
  /** パノラマの場所の印の遮蔽(真は隠れた印を描かず当たりにも使わない。既定は偽 = mmview2 の「遮蔽されたマーカーを非表示」の既定。詳細設計 §21.4.16)。 */
  readonly markerOcclusion: boolean;
  /** クロップの箱の XYZ 軸と回転のギズモ(軸の線・回転の円弧)を出すか(既定は偽。詳細設計 §10.14.4)。 */
  readonly cropGizmo: boolean;
  /** クロップのモード(矩形 / フロア / 奥行き。アプリ全体で 1 つ。詳細設計 §10.15.1)。 */
  readonly cropMode: CropMode;
  /** フロアのモードの階と高さ(詳細設計 §10.15.1)。 */
  readonly cropFloor: CropFloorSetting;
  /** 奥行きのモードのニアとファー(詳細設計 §10.15.1)。 */
  readonly cropDepth: CropDepthSetting;
  /** クロップ中のサイトの箱(書いた順。詳細設計 §10.2.2)。 */
  readonly crops: readonly CropRow[];
  /** 立面のペインだけの箱(書いた順。詳細設計 §58.15)。 */
  readonly paneCrops: readonly PaneCropRow[];
  /** サイトごとのスペースクリアの立体(書いた順。詳細設計 §62.2)。 */
  readonly hideVolumes: readonly HideVolumeRow[];
  /** サイトごとのドールハウス・オービット・階の切り取りの状態(書いた順。詳細設計 §12.2.3)。 */
  readonly dollhouses: readonly DollhouseRow[];
  /** キャッシュの上限(GB。0 は無効。詳細設計 §8.3)。 */
  readonly cacheLimits: { readonly cloud: number; readonly pano: number };
  /** 計測の桁(詳細設計 §13.3.2)。 */
  readonly measureDigits: MeasureDigits;
  /** 計測の単位系(詳細設計 §13.19.1)。 */
  readonly measureUnits: MeasureUnits;
  /** 計測の座標系(詳細設計 §13.22.4)。 */
  readonly measureCoords: MeasureCoords;
  /** 計測の表示の設定(詳細設計 §13.18.5)。 */
  readonly measureDisplay: MeasureDisplay;
  /** サイトごとの POI の表示の木の入切(書いた順。詳細設計 §33.2)。これまでの showPois は除いた。 */
  readonly poiFilters: readonly PoiFilterRow[];
  readonly model3d: Model3dSettings;
  /** AI のラベル付けの条件・段・推論の口の種類(詳細設計 §15.9.3)。 */
  readonly aiLabel: AiLabelSettings;
  /** メッシュ化の条件(詳細設計 §17.2.2)。 */
  readonly mesh: MeshConditions;
  /** タイル化の条件(詳細設計 §19.2.2)。 */
  readonly meshTiled: MeshTiledConditions;
  /** プレートの読み取りの条件と最後に選んだグループ(詳細設計 §16.9.3)。 */
  readonly plates: PlateSettings;
  /** 部材の当てはめの既定の厚み(詳細設計 §18.2.4)。 */
  readonly bim: BimSettings;
  /** 中央パネルの分割レイアウトとペインの選択(詳細設計 §58.2)。 */
  readonly center: CenterLayout;
  /** 3D モデルの簡易物理の全体の設定(v 以外。詳細設計 §65.12.4)。 */
  readonly modelPhysics: ModelPhysicsSettings;
  /** サイトごとの簡易物理の v(書いた順。詳細設計 §65.12.4)。 */
  readonly physicsVoxels: readonly PhysicsVoxelRow[];
  /** パノラマの画質調整のモード・値・プリセット(アプリ全体で 1 組。詳細設計 §68.3)。 */
  readonly panoAdjust: PanoAdjustSettings;
  /** 点群の重なりの整理の入切(アプリ全体で 1 つ。ペインごとに持たない。詳細設計 §74.3.3)。 */
  readonly cloudOverlap: boolean;
}

/** 重なりの整理の入切の既定(詳細設計 §74.3.3)。 */
export const CLOUD_OVERLAP_DEFAULT = true;

/** settings:update の 3D モデルの項目。どの項目も省いてよい。 */
export interface Model3dSettingsPatch {
  readonly autoPreview?: boolean;
  readonly selectionBox?: Partial<Model3dSettings['selectionBox']>;
  readonly simultaneous?: boolean;
  readonly libraryView?: LibraryView;
  readonly gizmoMoveWithRotate?: boolean;
}

/** settings:update の引数。パネルは片方・片方の項目だけでもよい。 */
export interface SettingsPatch {
  readonly language?: Language | null;
  readonly theme?: Theme | null;
  readonly panels?: { readonly left?: Partial<LeftPanelSettings>; readonly right?: Partial<RightPanelSettings>; readonly map?: Partial<MapPanelSettings>; readonly model3d?: Partial<Model3dPanelSettings>; readonly hideVolume?: Partial<HideVolumePanelSettings>; readonly viewOps?: Partial<ViewOpsPanelSettings>; readonly viewPreset?: Partial<ViewPresetPanelSettings>; readonly mask?: Partial<MaskPanelSettings> };
  readonly pointBudget?: number;
  readonly pointSize?: number;
  readonly pointSizeMode?: PointSizeModeSetting;
  readonly attenuatedPointSize?: number;
  readonly background?: string;
  readonly pointColorMode?: PointColorMode;
  readonly edl?: boolean;
  readonly projection?: CloudProjection;
  readonly pointTransparency?: number;
  /** 項目ごとに受ける(詳細設計 §47.3)。 */
  readonly cloudQuality?: Partial<CloudQualitySettings>;
  readonly markerOcclusion?: boolean;
  readonly cropGizmo?: boolean;
  /** 真偽値だけを受ける(詳細設計 §74.3.3)。 */
  readonly cloudOverlap?: boolean;
  readonly cropMode?: CropMode;
  /** 2 項目そろえて渡す(詳細設計 §10.15.1)。 */
  readonly cropFloor?: CropFloorSetting;
  readonly cropDepth?: CropDepthSetting;
  /** クロップの箱の 1 組の書きか消し(列の全体は運ばない。詳細設計 §10.3.1)。 */
  readonly crop?: CropPatch;
  /** 立面のペインだけの箱の 1 組の書きか消し(詳細設計 §58.15)。 */
  readonly paneCrop?: PaneCropPatch;
  /** スペースクリアの 1 組の立体の列の書き(空なら消す。詳細設計 §62.3)。 */
  readonly hideVolume?: HideVolumePatch;
  /** ドールハウスの表示の状態の 1 組の書き(詳細設計 §12.3.2)。 */
  readonly dollhouse?: DollhousePatch;
  readonly cacheLimits?: { readonly cloud?: number; readonly pano?: number };
  /** 3 項目を全部そろえて渡す(一部だけなら拒む)。 */
  readonly measureDigits?: MeasureDigits;
  readonly measureUnits?: MeasureUnits;
  readonly measureCoords?: MeasureCoords;
  /** 5 項目を全部そろえて渡す(一部だけなら拒む)。 */
  readonly measureDisplay?: MeasureDisplay;
  /** POI の表示の木の入切の 1 組の書き(詳細設計 §33.2)。 */
  readonly poiFilter?: PoiFilterPatch;
  readonly model3d?: Model3dSettingsPatch;
  /** 6 つの部分ごとに受ける(詳細設計 §15.9.3)。 */
  readonly aiLabel?: Partial<AiLabelSettings>;
  /** 項目ごとに受ける(詳細設計 §17.2.2)。 */
  readonly mesh?: Partial<MeshConditions>;
  /** 項目ごとに受ける。今の値と合わせた組み合わせ(タイルの大きさ ≤ 閾値)は main が確かめる(詳細設計 §19.2.2)。 */
  readonly meshTiled?: Partial<MeshTiledConditions>;
  /** 5 つの部分ごとに受ける(詳細設計 §16.9.3)。 */
  readonly plates?: Partial<PlateSettings>;
  /** 項目ごとに受ける(詳細設計 §18.2.4)。 */
  readonly bim?: BimSettingsPatch;
  /** 全体を渡す(一部だけの変更は受けない。詳細設計 §58.2)。 */
  readonly center?: CenterLayout;
  /** 簡易物理の全体の設定の部分の値(詳細設計 §65.12.4)。 */
  readonly modelPhysics?: ModelPhysicsPatch;
  /** 簡易物理の v の 1 組の書き(詳細設計 §65.12.4)。 */
  readonly physicsVoxel?: PhysicsVoxelPatch;
  /** パノラマの画質調整の部分の値(values は項目ごと。詳細設計 §68.3)。 */
  readonly panoAdjust?: PanoAdjustPatch;
}

/** settings:update の値。saved はファイルへ書けたか(書けなくてもメインのメモリの値は新しい。詳細設計 §10.3.1)。 */
export interface SettingsUpdated {
  readonly settings: AppSettings;
  readonly saved: boolean;
}

/** 既定値と範囲(機能設計 §2.6・§2.7)。main が丸めに使い、レンダラが入力の範囲に使う。 */
export const SETTINGS_LIMITS = {
  leftPanel: { min: 220, max: 480, default: 280 },
  rightPanel: { min: 280, max: 560, default: 360 },
  mapPanel: { min: 120, max: 2000, default: 320 },
  /** 3D モデルの操作パネルの浮いた窓の位置(詳細設計 §64.2)。 */
  model3dPanel: { min: 0, max: 20000 },
  model3dPanelWidth: { min: 280, max: 20000 },
  /** スペースクリアの操作パネルの埋め込みの高さ(px。詳細設計 §62.21.1)。 */
  hideVolumeEmbed: { min: 100, max: 20000 },
  pointBudget: { options: [2_000_000, 4_000_000, 8_000_000, 16_000_000, 24_000_000, 40_000_000, 60_000_000, 100_000_000], default: 8_000_000 },
  pointSize: POINT_SIZE_LIMIT,
  /** 減衰の大きさ(IVION の Attenuated の選択欄と既定にそろえる。詳細設計 §12.13)。値の正は pane-display.ts。 */
  attenuatedPointSize: ATTENUATED_POINT_SIZE_LIMIT,
  cacheLimits: CACHE_LIMITS,
  /** パノラマの画質調整の値の範囲(詳細設計 §68.3。値の正は pano-adjust.ts)。 */
  panoAdjust: PANO_ADJUST_LIMITS,
} as const;

/** 点の大きさの方式(既定は減衰)は pane-display.ts(PointSizeModeSetting・POINT_SIZE_MODES)。 */
/** 3D 表示の背景色の既定とプリセット(黒・濃い灰・灰・白。詳細設計 §12.14)。 */
export const BACKGROUND_PRESETS: readonly string[] = ['#000000', '#202020', '#808080', '#ffffff'];

/** 3D モデルの設定の既定(機能設計 §13.16.1 と mmview2 の cad-preview-settings.service.ts の値。透明度 50% は不透明度 0.5)。 */
export const DEFAULT_MODEL3D_SETTINGS: Model3dSettings = {
  autoPreview: true,
  selectionBox: { visible: true, color: '#1a73e8', opacity: 0.5 },
  simultaneous: false,
  libraryView: 'icon-l',
  // mmview2 の既定のビルドと kke・kke-demo のプロファイルの既定(cadGizmoMoveWithRotateDefault)と同じ ON。
  gizmoMoveWithRotate: true,
};

export const DEFAULT_SETTINGS: AppSettings = {
  language: null,
  theme: null,
  panels: {
    left: { open: true, width: SETTINGS_LIMITS.leftPanel.default, section: DEFAULT_LEFT_SECTION },
    right: { open: true, width: SETTINGS_LIMITS.rightPanel.default, section: DEFAULT_RIGHT_SECTION },
    map: { open: true, height: SETTINGS_LIMITS.mapPanel.default, rotation: 0 },
    model3d: { dock: 'embed', x: 16, y: 16, width: 280 },
    hideVolume: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null, fill: 'bottom', pointsInsideOnly: false, pointsHighlight: false },
    viewOps: { open: false, x: null, y: null },
    viewPreset: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null },
    mask: { panoPreview: true, overlay: false, cloudPreview: false },
  },
  pointBudget: SETTINGS_LIMITS.pointBudget.default,
  pointSize: SETTINGS_LIMITS.pointSize.default,
  pointSizeMode: 'attenuated',
  attenuatedPointSize: SETTINGS_LIMITS.attenuatedPointSize.default,
  background: DEFAULT_BACKGROUND,
  pointColorMode: POINT_COLOR_MODE_DEFAULT,
  edl: EDL_DEFAULT,
  projection: CLOUD_PROJECTION_DEFAULT,
  pointTransparency: POINT_TRANSPARENCY.default,
  cloudQuality: DEFAULT_CLOUD_QUALITY,
  markerOcclusion: false,
  cropGizmo: false,
  cropMode: DEFAULT_CROP_MODE,
  cropFloor: DEFAULT_CROP_FLOOR,
  cropDepth: DEFAULT_CROP_DEPTH,
  crops: [],
  paneCrops: [],
  hideVolumes: [],
  dollhouses: [],
  cacheLimits: { cloud: CACHE_LIMITS.cloud.default, pano: CACHE_LIMITS.pano.default },
  measureDigits: DEFAULT_MEASURE_DIGITS,
  measureUnits: DEFAULT_MEASURE_UNITS,
  measureCoords: DEFAULT_MEASURE_COORDS,
  measureDisplay: DEFAULT_MEASURE_DISPLAY,
  poiFilters: [],
  model3d: DEFAULT_MODEL3D_SETTINGS,
  aiLabel: DEFAULT_AI_LABEL_SETTINGS,
  mesh: DEFAULT_MESH_CONDITIONS,
  meshTiled: DEFAULT_TILED_CONDITIONS,
  plates: DEFAULT_PLATE_SETTINGS,
  bim: DEFAULT_BIM_SETTINGS,
  center: DEFAULT_CENTER_LAYOUT,
  modelPhysics: DEFAULT_MODEL_PHYSICS,
  physicsVoxels: [],
  panoAdjust: DEFAULT_PANO_ADJUST,
  cloudOverlap: CLOUD_OVERLAP_DEFAULT,
};

/** settings:get の値。 */
export interface SettingsInfo {
  readonly settings: AppSettings;
  /** OS の言語(先頭が日本語なら ja、他は en)。 */
  readonly osLanguage: Language;
  readonly encryptionAvailable: boolean;
  /** 保存した設定が読めず、既定で起動した。 */
  readonly loadFailed: boolean;
}

// ---- インスタンスとログイン(機能設計 §2.9.2) ----

export const AUTH_STATES = ['loggedOut', 'awaitingApproval', 'exchanging', 'restoring', 'loggedIn'] as const;
export type AuthState = (typeof AUTH_STATES)[number];
export const REFRESH_STATES = ['fresh', 'refreshing', 'stalled'] as const;
export type RefreshState = (typeof REFRESH_STATES)[number];
export const AUTH_REASONS = ['cancelled', 'denied', 'expired', 'refreshRejected', 'failed'] as const;
export type AuthReason = (typeof AUTH_REASONS)[number];

/** ログイン中の利用者の情報(GET /api/user。詳細設計 §59.2)。無い値は null。 */
export interface UserProfile {
  readonly username: string | null;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly email: string | null;
}

export function isUserProfile(v: unknown): v is UserProfile {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (['username', 'firstName', 'lastName', 'email'] as const).every((k) => o[k] === null || typeof o[k] === 'string');
}

/** 1 インスタンスのログインの状態。トークンを載せない。 */
export interface AuthView {
  readonly state: AuthState;
  /** loggedIn の中の状態。 */
  readonly refresh?: RefreshState;
  readonly reason?: AuthReason;
  readonly username?: string;
  /** 利用者の情報(loggedIn の間で、読めたときだけ。詳細設計 §59.2)。 */
  readonly user?: UserProfile;
  /** 承認の残り秒。 */
  readonly remainingSeconds?: number;
  /** 承認の確認に通信で失敗している間は真。 */
  readonly confirmFailing?: boolean;
}

/** メイン → レンダラの唯一のイベント。 */
export interface AuthChanged extends AuthView {
  readonly instanceId: string;
}

/** 入口の種類(詳細設計 §72.6.1)。ivion は IVION のインスタンス、bundle は手元の bundle の行。 */
export type EntryKind = 'ivion' | 'bundle';

export interface InstanceView {
  readonly id: string;
  readonly kind: EntryKind;
  /** 利用者が入力したインスタンスの URL(正規化後)で、秘密を含まない。 */
  readonly url: string;
  readonly name: string;
  readonly auth: AuthState;
  readonly connectivity: Connectivity;
  readonly reason: OfflineReason | null;
  /** 最後にオンラインだった時刻(ミリ秒)。無ければ null。 */
  readonly lastOnlineAt: number | null;
  /** bundle の行だけ: ファイルのパス(表示のため。レンダラから main へは渡さない)。 */
  readonly path?: string;
  /** bundle の行だけ: ファイルが無い。 */
  readonly missing?: boolean;
}

/** bundle の解凍の進み具合(詳細設計 §72.6.5)。done・total はバイト数。 */
export interface BundleProgress {
  readonly handle: number;
  readonly datasetId: number;
  readonly done: number;
  readonly total: number;
  readonly state: 'running' | 'done' | 'failed';
}

export function isBundleProgress(v: unknown): v is BundleProgress {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  const count = (x: unknown): boolean => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
  return count(o['handle']) && count(o['datasetId']) && count(o['done']) && count(o['total']) && (o['state'] === 'running' || o['state'] === 'done' || o['state'] === 'failed');
}

// ---- オフライン(詳細設計 §8.10) ----

export type Connectivity = 'online' | 'offline';
/** notLoggedIn はログインが無い、unreachable は接続できない。 */
export type OfflineReason = 'notLoggedIn' | 'unreachable';

/** connectivity:changed の値。closedSiteId は閉じたサイト、reopenDatasets は版が違うので開き直すデータセット。 */
export interface ConnectivityChanged {
  readonly instanceId: string;
  readonly connectivity: Connectivity;
  readonly reason: OfflineReason | null;
  readonly lastOnlineAt: number | null;
  readonly closedSiteId?: number;
  readonly reopenDatasets?: readonly number[];
}

export function isConnectivityChanged(v: unknown): v is ConnectivityChanged {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o['instanceId'] === 'string' &&
    (o['connectivity'] === 'online' || o['connectivity'] === 'offline') &&
    (o['reason'] === null || o['reason'] === 'notLoggedIn' || o['reason'] === 'unreachable') &&
    (o['lastOnlineAt'] === null || typeof o['lastOnlineAt'] === 'number') &&
    (o['closedSiteId'] === undefined || typeof o['closedSiteId'] === 'number') &&
    (o['reopenDatasets'] === undefined || (Array.isArray(o['reopenDatasets']) && o['reopenDatasets'].every((d) => typeof d === 'number')))
  );
}

/** instances:list の値。 */
export interface InstanceList {
  readonly instances: InstanceView[];
  readonly selectedId: string | null;
}

export function isAuthChanged(v: unknown): v is AuthChanged {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o['instanceId'] === 'string' &&
    (AUTH_STATES as readonly unknown[]).includes(o['state']) &&
    (o['refresh'] === undefined || (REFRESH_STATES as readonly unknown[]).includes(o['refresh'])) &&
    (o['reason'] === undefined || (AUTH_REASONS as readonly unknown[]).includes(o['reason'])) &&
    (o['username'] === undefined || typeof o['username'] === 'string') &&
    (o['user'] === undefined || isUserProfile(o['user'])) &&
    (o['remainingSeconds'] === undefined || typeof o['remainingSeconds'] === 'number') &&
    (o['confirmFailing'] === undefined || typeof o['confirmFailing'] === 'boolean')
  );
}

// ---- サイトとデータセット ----

export interface SiteView {
  readonly id: number;
  readonly name: string;
  readonly description: string;
}

export type DatasetUnavailableReason = 'oldVersion' | 'notPotree2' | 'noReferenceSystem';

export interface DatasetView {
  readonly id: number;
  /** タイトル、無ければ名前。 */
  readonly label: string;
  /** 表示できる。偽なら reason を持つ。 */
  readonly streamable: boolean;
  readonly reason?: DatasetUnavailableReason;
}

/** 開いているサイトの出所で使える機能(詳細設計 §72.1)。IVION のサイトは mask・overlap のほか全部、bundle は mask と overlap だけ。 */
export interface SiteCapabilities {
  /** POI の表示と書き込み。 */
  readonly poi: boolean;
  /** 地理座標。 */
  readonly geoRef: boolean;
  /** キャッシュ・PIN・オフライン。 */
  readonly cache: boolean;
  readonly aiLabel: boolean;
  /** メッシュ化とタイル化メッシュ。 */
  readonly mesh: boolean;
  readonly bim: boolean;
  readonly plate: boolean;
  /** 3D モデルの配置・ライブラリ・簡易物理。 */
  readonly model3d: boolean;
  /** マスクの編集と書き出し(bundle-editor のプロジェクト。詳細設計 §73.3)。 */
  readonly mask: boolean;
  /** 点群の重なりの整理(読み取りプロセスで数える。偽なら overlap: の IPC を出さない。詳細設計 §74.3.3)。 */
  readonly overlap: boolean;
}

export const IVION_CAPABILITIES: SiteCapabilities = Object.freeze({ poi: true, geoRef: true, cache: true, aiLabel: true, mesh: true, bim: true, plate: true, model3d: true, mask: false, overlap: false });

export const BUNDLE_CAPABILITIES: SiteCapabilities = Object.freeze({ poi: false, geoRef: false, cache: false, aiLabel: false, mesh: false, bim: false, plate: false, model3d: false, mask: true, overlap: true });

/** sites:list の値。offline はキャッシュ(PIN)から返したときの理由で、オンラインなら無し。 */
export interface SiteList {
  readonly sites: SiteView[];
  readonly offline?: OfflineReason;
}

/** site:open の値。 */
export interface SiteOpened {
  /** 取り回し番号。閉じたサイトの番号の要求は aborted で返る。 */
  readonly handle: number;
  readonly datasets: DatasetView[];
  /** キャッシュ(PIN)から開いたときの理由。 */
  readonly offline?: OfflineReason;
  /** 記録の鍵(詳細設計 §72.6.1)。IVION はインスタンスの ID、bundle は bundleRecordKey(serial)。計測・設定などはこの鍵とサイトの ID で引く。 */
  readonly recordKey: string;
  /** 出所で使える機能(§72.1.3)。 */
  readonly capabilities: SiteCapabilities;
}

/** site:model の階の 1 つ(詳細設計 §12.2.1)。高さはサイト座標 m。 */
export interface FloorView {
  /** 階の名前(文字列でなければ空。200 字で切る)。 */
  readonly name: string;
  /** 親の建物の名前。建物の無い階は null。 */
  readonly building: string | null;
  /** 床(scs_z_min)。 */
  readonly floor: number;
  /** 上端(scs_z_max)。床より大きい有限の数でなければ null。 */
  readonly top: number | null;
  /** 階の id を文字列にしたもの(数か 200 字までの空でない文字列)。他は null。 */
  readonly id: string | null;
  /** 区画(サイト座標 m)。階の scs_polygon の頂点、無ければ子の要素の頂点の全部を囲む矩形。どちらも無い・幅か奥行きが 0 なら null。 */
  readonly region: FloorRegion | null;
}

/** 階の区画の矩形(詳細設計 §12.2.1)。 */
export interface FloorRegion {
  readonly xMin: number;
  readonly yMin: number;
  readonly xMax: number;
  readonly yMax: number;
}

/** site:model の値。 */
export interface SiteModel {
  readonly floors: FloorView[];
}

export interface CloudAttribute {
  readonly name: string;
  /** metadata の size。1 点の実サイズは position 16・rgb 8・他はこの値(詳細設計 §2.4)。 */
  readonly size: number;
}

/** 点群の metadata の必要項目。encoding は BROTLI で position と rgb があることをメインが確かめてある。 */
export interface CloudMetadata {
  readonly points: number;
  readonly boundingBox: Box3;
  readonly scale: Vec3;
  readonly offset: Vec3;
  /** 正でなければ根の箱の最長の辺 ÷ 128。 */
  readonly spacing: number;
  readonly attributes: readonly CloudAttribute[];
  /** 階層の根の大きさ。cloud:read-hierarchy の offset 0 の size。 */
  readonly firstChunkSize: number;
  /** 1 か 256(詳細設計 §2.4)。 */
  readonly colorDivisor: number;
}

/** 可視性の metadata。encoding が BROTLI であることをメインが確かめてある。マスクの長さは読むときに確かめる。 */
export interface VisibilityMetadata {
  readonly firstChunkSize: number;
}

/** site_transform の行優先の 12 項目 r11, r12, r13, tx, r21, r22, r23, ty, r31, r32, r33, tz(詳細設計 §5.6)。 */
export type AffineMatrix12 = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

/** dataset:open の値。visibility が null なら可視性を持たない(全点を描く)。 */
export interface DatasetOpened {
  readonly metadata: CloudMetadata;
  /** 実データに沿うデータセット座標の箱(datasets の bounding_box_*)。全体表示と範囲の表示に使う。metadata の箱は八分木のために立方体へ広げてあるので LOD にだけ使う。 */
  readonly contentBox: Box3;
  readonly visibility: VisibilityMetadata | null;
  readonly matrix: AffineMatrix12;
  /** キャッシュから開いていたデータセットをオンラインで開き直したとき、版が違えば真(表示を捨てて読み直す)。 */
  readonly versionChanged?: boolean;
}

export const LAYERS = ['cloud', 'visibility'] as const;
export type Layer = (typeof LAYERS)[number];

/** cloud:read-hierarchy の引数。メインは階層を読まないので、形と上限とデータセットの層だけを確かめる。 */
export interface CloudReadRequest {
  readonly handle: number;
  readonly datasetId: number;
  readonly layer: Layer;
  readonly offset: number;
  readonly size: number;
  /** レンダラが発番する正の整数(cloud:cancel で切るため)。未完了の ID と重なれば拒む。 */
  readonly requestId: number;
}

/** cloud:read-node の引数。 */
export interface CloudReadNodeRequest extends CloudReadRequest {
  /** 点数 × 1 点の実サイズの和、マスクは点数。解凍の上限と予算の見積もりに使い、解凍後の長さと一致しなければ invalid。 */
  readonly expectedBytes: number;
}

// ---- POI(詳細設計 §9.2.2) ----

/** 言語 → 文字列の辞書。キーの順は応答の順。 */
export type LocalizedText = Readonly<Record<string, string>>;

/** POI。アイコンの文字列も URL も載せず、メインが振った iconId で指す。 */
export interface PoiView {
  readonly id: number;
  readonly typeId: number | null;
  /** サイト座標。 */
  readonly location: Vec3;
  readonly titles: LocalizedText;
  readonly descriptions: LocalizedText;
  readonly iconId: number | null;
  readonly importance: number;
  /** UNIX ミリ秒。読めなければ null。 */
  readonly updatedAt: number | null;
  /** 属性(文字列の値だけ。POIツール 詳細設計 §26.1)。 */
  readonly attributes: Readonly<Record<string, string>>;
  /** サイトの階層の要素の ID(無ければ null)。 */
  readonly entityId: number | null;
  /** 姿勢(x, y, z, w)。無ければ null。 */
  readonly orientation: readonly [number, number, number, number] | null;
  /** 閲覧グループ・編集グループ(security の group_read・group_write。無ければ null)。 */
  readonly groupRead: number | null;
  readonly groupWrite: number | null;
  /** 利用者が書けるか(security.can_write)。 */
  readonly canWrite: boolean;
  /** 点群に隠れたら描かないか(visibility_check。無ければ偽。詳細設計 §33.8)。 */
  readonly visibilityCheck?: boolean;
}

export interface PoiTypeView {
  readonly id: number;
  readonly groupId: number | null;
  readonly name: LocalizedText;
  readonly iconId: number | null;
}

export interface PoiGroupView {
  readonly id: number;
  readonly name: LocalizedText;
}

/** pois:list の値。種別・グループの一覧が失敗したら、その配列は空で失敗の種別を添える。 */
export interface PoiList {
  readonly pois: readonly PoiView[];
  readonly types: readonly PoiTypeView[];
  readonly groups: readonly PoiGroupView[];
  readonly typesError: ResultError | null;
  readonly groupsError: ResultError | null;
}

export const POI_ICON_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'] as const;
export type PoiIconMime = (typeof POI_ICON_MIMES)[number];

/** poi:icon の値。 */
export interface PoiIcon {
  readonly mime: PoiIconMime;
  readonly bytes: Uint8Array;
}

/** アイコンの大きさの上限(1 MiB)。 */
export const MAX_POI_ICON_BYTES = 1024 * 1024;

/** 1 回の読み込みの size の上限(64 MiB)と解凍後の上限(256 MiB)。URL と表示名の字数の上限(詳細設計 §3.2)。 */
export const MAX_READ_BYTES = 64 * 1024 * 1024;
export const MAX_DECOMPRESSED_BYTES = 256 * 1024 * 1024;
export const MAX_URL_LENGTH = 2048;
export const MAX_NAME_LENGTH = 200;
export const MAX_CANCEL_IDS = 1024;

// ---- 体積の計測の記録(詳細設計 §11.9・§11.10) ----

/** 保存の検証に使う上限。 */
export const VOLUME_LIMITS = {
  nameMax: 100,
  verticesMin: 3,
  verticesMax: 200,
  cellSizes: [0.05, 0.1, 0.2, 0.5],
  maxCells: 10_000_000,
  datasetsMax: 1000,
  dateMax: 40,
} as const;

export type VolumeCeiling = null | { readonly ref: 'base'; readonly height: number } | { readonly ref: 'site'; readonly z: number };

export interface VolumeConditions {
  readonly base: 'surface' | 'horizontal';
  /** 水平面の数値(サイト座標の高さ)。最も低い頂点・頂点の面なら null。 */
  readonly height: number | null;
  readonly cellSize: number;
  readonly ceiling: VolumeCeiling;
}

export interface VolumeVertex {
  /** サイト座標。 */
  readonly x: number;
  readonly y: number;
  /** 確定の高さ。数値の水平面で求まらなかった頂点は null。 */
  readonly z: number | null;
}

export interface VolumeResultValues {
  readonly fill: number;
  readonly cut: number;
  readonly area: number;
  readonly maxHeight: number;
  /** 上面に使った点の数。 */
  readonly points: number;
  /** 高さの上限で除いた点の数。 */
  readonly excluded: number;
  /** 0〜1。 */
  readonly filledRatio: number;
  /** 底面 z = a x + b y + c(grid.origin からの相対)。 */
  readonly plane: { readonly a: number; readonly b: number; readonly c: number };
}

export interface VolumeGridInfo {
  /** 計算の原点 O(サイト座標)。 */
  readonly origin: readonly [number, number, number];
  /** 格子の起点(origin からの相対)。 */
  readonly x0: number;
  readonly y0: number;
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
}

/** 保存する記録(id・savedAt はメインが付ける)。 */
export interface VolumeRecordInput {
  readonly name: string;
  /** ISO 8601。 */
  readonly computedAt: string;
  readonly vertices: readonly VolumeVertex[];
  readonly conditions: VolumeConditions;
  readonly datasets: readonly { readonly id: number; readonly name: string }[];
  readonly result: VolumeResultValues;
  readonly grid: VolumeGridInfo;
}

export interface VolumeRecord extends VolumeRecordInput {
  readonly id: string;
  readonly savedAt: string;
}

/** 一覧の 1 行。読めない記録は readable が偽で、名前・盛り・日時は読めた分だけ。 */
export interface VolumeListItem {
  readonly id: string;
  readonly name: string;
  readonly fill: number | null;
  readonly savedAt: string | null;
  readonly readable: boolean;
}

/** volume:list の値。reset は索引を読めず退避して空にした。 */
export interface VolumeList {
  readonly items: VolumeListItem[];
  readonly reset: boolean;
}

/** volume:load の値。 */
export interface VolumeLoaded {
  readonly record: VolumeRecord;
  /** O.z からの上面(重み 0 は NaN)。 */
  readonly top: Float32Array;
  readonly filled: Uint8Array;
}

/** volume:save の引数。 */
export interface VolumeSaveRequest {
  readonly record: VolumeRecordInput;
  readonly top: Float32Array;
  readonly filled: Uint8Array;
  readonly overwrite: boolean;
}

export type VolumeSaved = { readonly saved: string } | { readonly exists: true };

// ---- 口 ----

/** 対象のインスタンスはメインが持つ選択中のもの(auth:*・sites:list)。 */
export interface SiteVantageBridge extends Model3dBridge, AiBridge, PlateBridge, MeshBridge, MeshTiledBridge, BimBridge, ViewerBridge, PoiBridge, ProjectBridge, ViewPresetBridge, CadBridge, MeasureExportBridge {
  settingsGet(): Promise<Result<SettingsInfo>>;
  settingsUpdate(patch: SettingsPatch): Promise<Result<SettingsUpdated>>;
  instancesList(): Promise<Result<InstanceList>>;
  instancesAdd(url: string, name?: string): Promise<Result<InstanceView>>;
  instancesRemove(instanceId: string): Promise<Result<void>>;
  instancesSelect(instanceId: string | null): Promise<Result<AuthView>>;
  authStart(): Promise<Result<void>>;
  authReopen(): Promise<Result<void>>;
  authCancel(): Promise<Result<void>>;
  authRetry(): Promise<Result<void>>;
  authLogout(): Promise<Result<void>>;
  sitesList(): Promise<Result<SiteList>>;
  siteOpen(siteId: number): Promise<Result<SiteOpened>>;
  siteClose(): Promise<Result<void>>;
  datasetOpen(handle: number, datasetId: number): Promise<Result<DatasetOpened>>;
  /** 開いているサイトの階(404 は空の列)。 */
  siteModel(handle: number): Promise<Result<SiteModel>>;
  /** 開いているサイトの地理基準(持たないサイトは null。詳細設計 §13.22.2)。 */
  siteGeoRef(handle: number): Promise<Result<SiteGeoRef | null>>;
  cloudReadHierarchy(request: CloudReadRequest): Promise<Result<Uint8Array>>;
  /** 解凍済みのバイト列。 */
  cloudReadNode(request: CloudReadNodeRequest): Promise<Result<Uint8Array>>;
  cloudCancel(requestIds: readonly number[]): Promise<Result<void>>;
  /** 開いているサイトの記録(handle が開いているサイトの番号でなければ aborted)。 */
  volumeList(handle: number): Promise<Result<VolumeList>>;
  volumeLoad(handle: number, id: string): Promise<Result<VolumeLoaded>>;
  volumeSave(handle: number, request: VolumeSaveRequest): Promise<Result<VolumeSaved>>;
  volumeDelete(handle: number, id: string): Promise<Result<void>>;
  /** 簡易物理の索引のキャッシュ(詳細設計 §65.5.2)。一致するファイルの本体のバイト数(無い・鍵か版が違う・壊れていれば null)。読みの控えをサイトに 1 つ持つ。 */
  physicsIndexOpen(handle: number, key: PhysicsIndexKey): Promise<Result<number | null>>;
  /** -open で控えた本体の [offset, offset + length) の範囲(length は 1〜PHYSICS_INDEX_CHUNK_BYTES。ファイルが替わった・読めなければ null)。 */
  physicsIndexRead(handle: number, offset: number, length: number): Promise<Result<ArrayBuffer | null>>;
  /** 本体のバイト数 bytes の書きかけを始めたか(版が求まっていなければ偽。前の書きかけは捨てる)。 */
  physicsIndexPutBegin(handle: number, key: PhysicsIndexKey, bytes: number): Promise<Result<boolean>>;
  /** 塊を順に足したか(offset は書いた長さと等しい。書けなければ書きかけを捨てて偽)。 */
  physicsIndexPutChunk(handle: number, offset: number, chunk: ArrayBuffer): Promise<Result<boolean>>;
  /** 書きかけで置き換えたか(書いた長さが bytes に足りなければ書きかけを捨てて偽)。 */
  physicsIndexPutEnd(handle: number): Promise<Result<boolean>>;
  /** そのサイトの索引と書きかけを消す。 */
  physicsIndexDelete(handle: number): Promise<Result<void>>;
  /** 開いているサイトの計測(詳細設計 §13.4)。 */
  measureList(handle: number): Promise<Result<MeasureList>>;
  measurePut(handle: number, measurement: Measurement): Promise<Result<MeasurePutResult>>;
  measureRemove(handle: number, id: string): Promise<Result<MeasureRemoveResult>>;
  /** 開いているサイトの POI・種別・グループ(詳細設計 §9.3)。 */
  poisList(handle: number): Promise<Result<PoiList>>;
  /** pois:list で振ったアイコンの番号の画像。 */
  poiIcon(handle: number, iconId: number): Promise<Result<PoiIcon>>;
  /** 戻りの関数で解除する。 */
  onAuthChanged(listener: (event: AuthChanged) => void): () => void;
  // キャッシュと PIN(詳細設計 §8.4)。PIN はメインが発番する ID で指す。
  cacheGet(): Promise<Result<CacheView>>;
  cacheClear(kind: CacheKind): Promise<Result<void>>;
  /** 戻りは PIN の ID。 */
  cachePin(handle: number, includePois?: boolean): Promise<Result<string>>;
  cacheResume(pinId: string): Promise<Result<void>>;
  cacheCheck(pinId: string): Promise<Result<void>>;
  cacheCancelPin(pinId: string): Promise<Result<void>>;
  cacheUnpin(pinId: string): Promise<Result<void>>;
  /** サイトごとのキャッシュの大きさ(詳細設計 §35.2)。 */
  cacheUsage(): Promise<Result<readonly CacheSiteUsage[]>>;
  /** インスタンス単位(siteId が null)・サイト単位のキャッシュの削除(詳細設計 §35.2)。 */
  cacheDeleteScope(request: CacheDeleteRequest): Promise<Result<CacheDeleteResult>>;
  /** サイトごとのダウンロード(開いていないサイトでもよい。POI を含める。詳細設計 §49.2)。戻りは PIN の ID。 */
  cacheDownload(request: CacheDownloadRequest): Promise<Result<string>>;
  /** 差分を確認し、差分があれば続けて取り直す(詳細設計 §49.3)。 */
  cacheRefresh(pinId: string): Promise<Result<void>>;
  /** 取得できなかったときの詳細なログを既定のアプリで開く(開けなければフォルダを開く。ログが無ければ notFound。詳細設計 §49.10)。 */
  cacheOpenLog(pinId: string): Promise<Result<void>>;
  /** 戻りの関数で解除する。 */
  onCacheChanged(listener: (view: CacheView) => void): () => void;
  /** 戻りの関数で解除する。 */
  onConnectivityChanged(listener: (event: ConnectivityChanged) => void): () => void;
  /** 手元の bundle をダイアログで選んで行を足す(詳細設計 §72.6.5)。取り消しは null。同じパスの行があればそれを返す。 */
  bundlesAdd(): Promise<Result<InstanceView | null>>;
  /** マスクのプロジェクトを読む(詳細設計 §73.3)。handle は開いている bundle の取り回し番号。 */
  maskLoad(handle: number): Promise<Result<MaskProjectView>>;
  /** 区画の列と 2D のマスクの列を保存する(プロジェクトの volumes と masks2d だけを替える。§73.3・§73.18.3)。 */
  maskSave(handle: number, volumes: readonly Volume[], masks2d: readonly MaskPanoSave[]): Promise<Result<null>>;
  /** 空のプロジェクトで置き換える(§73.3)。 */
  maskReset(handle: number): Promise<Result<null>>;
  /** 書き出しに使う Node と CLI の確かめ(§73.7)。 */
  maskTools(): Promise<Result<MaskToolsStatus>>;
  /** 保存のダイアログで書き出しの出力先を選ぶ(§73.8)。null は取りやめ、rejected は core が断った符号(覚えない)。 */
  maskExportPick(handle: number): Promise<Result<MaskExportTarget | MaskExportRejected | null>>;
  /** 選んだ出力先へ書き出す(§73.8)。force は既にあるものを上書きしてよいとき。 */
  maskExportStart(handle: number, force: boolean): Promise<Result<'started' | 'busy' | 'unavailable'>>;
  /** 書き出しを中止する(書き出し中でなければ何もしない)。 */
  maskExportAbort(): Promise<Result<null>>;
  /** 最後の出力をフォルダで見せる(§73.8)。 */
  maskExportReveal(): Promise<Result<null>>;
  /** 最後の出力を入口(bundle の行)に足す(§73.8)。最後の書き出しが done でなければ null。 */
  maskExportOpen(): Promise<Result<InstanceView | null>>;
  /** 書き出しの出来事(§73.8)。戻りの関数で解除する。 */
  onMaskExport(listener: (event: MaskExportEvent) => void): () => void;
  /** 区画の写るパノラマを数える(§73.12.5)。request はレンダラが付ける番号(知らせに同じ番号が返る)。数え終わったら応える。途中は知らせ。 */
  maskCount(handle: number, request: number, volumes: readonly Volume[]): Promise<Result<null>>;
  /** 数え上げを取り消す(§73.12.5)。数えていなければ何もしない。 */
  maskCountCancel(): Promise<Result<null>>;
  /** あきらめたヘルパーを、次の頼みで起こし直せるようにする(§73.12.5)。 */
  maskServiceRetry(handle: number): Promise<Result<null>>;
  /**
   * 地点 imageId のパノラマのプレビューを作る(§73.14.1)。main が結果を覚え、その地点の viewer:pano-image の応えに patches として添える。
   * masks2d は今のパノラマに当てる 2D のマスク(§73.18.4。main は target を付けてヘルパーへ渡す)。changed は変わるタイルの数。前のプレビューの頼みは取り消す(aborted)。
   */
  maskPreview(handle: number, imageId: number, volumes: readonly Volume[], masks2d: readonly MaskPanoPreview[]): Promise<Result<MaskPreviewResult>>;
  /** パノラマのプレビューの頼みを取り消し、覚えを捨てる(§73.14.1)。 */
  maskPreviewClear(handle: number): Promise<Result<null>>;
  /**
   * 地点 imageId の当たる範囲の重ね表示(§73.15.1)。coarse は粗い隠れの判定で段 0(セッションの途中の追従)、偽は段 2(幅が 4,096 を越える
   * データセットは越えない一番細かい段)。前の重ね表示の頼みは取り消す(aborted)。
   */
  maskOverlay(handle: number, imageId: number, volumes: readonly Volume[], coarse: boolean): Promise<Result<MaskOverlayValue>>;
  /**
   * 点群のプレビューの塗り方を求める(§73.16.1)。volumes は集めの要る区画(平均色のべた塗り・ぼかす・モザイク)と、レンダラが付けた塗りの鍵。
   * 塗り方は鍵で返す。前の点群のプレビューの頼みは取り消す(aborted)。
   */
  maskCloudPreview(handle: number, volumes: readonly { readonly key: string; readonly volume: Volume }[]): Promise<Result<{ readonly paints: readonly MaskCloudPaint[]; readonly invalid: readonly string[] }>>;
  /** ヘルパーの状態と数え上げの知らせ(§73.12.5)。戻りの関数で解除する。 */
  onMaskService(listener: (event: MaskServiceEvent) => void): () => void;
  /** 戻りの関数で解除する。 */
  onBundleProgress(listener: (event: BundleProgress) => void): () => void;
  /** 点群の重なりの整理を始める(詳細設計 §74.3.1)。handle ごとに 1 度だけ読み取りプロセスへ送る。開いている bundle でなければ aborted。 */
  overlapStart(handle: number): Promise<Result<null>>;
  /** 隠したデータセットの id の列(SiteService の visible が偽の行)を渡す(§74.3.1)。隠すだけでは始めない。 */
  overlapHidden(handle: number, datasetIds: readonly number[]): Promise<Result<null>>;
  /** main が持つ最後の勝ちの表(§74.3.1)。まだ無ければ null。知らせの世代が進んだときに引く。 */
  overlapTable(handle: number): Promise<Result<OverlapTableView | null>>;
  /** 進み具合の知らせ(§74.3.1。表を添えない)。戻りの関数で解除する。 */
  onOverlap(listener: (event: OverlapEvent) => void): () => void;
}

// ---- 引数の検証 ----

export const isIntId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// isPointSize・isAttenuatedPointSize・isPointSizeMode・isBackground は pane-display.ts(上で再 export)。
/** 選択の枠の色: # と 16 進 6 桁(大小を問わない。持つときは英小文字にそろえる)。 */
export const isSelectionColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
/** 選択の枠の不透明度: 0〜1。 */
export const isSelectionOpacity = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;
export const isLibraryView = (v: unknown): v is LibraryView => (LIBRARY_VIEWS as readonly unknown[]).includes(v);

/** 3D モデルの設定の変更。型・範囲の違い・知らないキーがあれば null。 */
function parseModel3dPatch(v: unknown): Model3dSettingsPatch | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => !['autoPreview', 'selectionBox', 'simultaneous', 'libraryView', 'gizmoMoveWithRotate'].includes(k))) return null;
  const { autoPreview, selectionBox, simultaneous, libraryView, gizmoMoveWithRotate } = v;
  if (autoPreview !== undefined && typeof autoPreview !== 'boolean') return null;
  if (simultaneous !== undefined && typeof simultaneous !== 'boolean') return null;
  if (gizmoMoveWithRotate !== undefined && typeof gizmoMoveWithRotate !== 'boolean') return null;
  if (libraryView !== undefined && !isLibraryView(libraryView)) return null;
  let box: Partial<Model3dSettings['selectionBox']> | undefined;
  if (selectionBox !== undefined) {
    if (!isRecord(selectionBox) || Object.keys(selectionBox).some((k) => !['visible', 'color', 'opacity'].includes(k))) return null;
    const { visible, color, opacity } = selectionBox;
    if (visible !== undefined && typeof visible !== 'boolean') return null;
    if (color !== undefined && !isSelectionColor(color)) return null;
    if (opacity !== undefined && !isSelectionOpacity(opacity)) return null;
    box = { ...(visible === undefined ? {} : { visible }), ...(color === undefined ? {} : { color: color.toLowerCase() }), ...(opacity === undefined ? {} : { opacity }) };
  }
  return {
    ...(autoPreview === undefined ? {} : { autoPreview }),
    ...(box === undefined ? {} : { selectionBox: box }),
    ...(simultaneous === undefined ? {} : { simultaneous }),
    ...(libraryView === undefined ? {} : { libraryView }),
    ...(gizmoMoveWithRotate === undefined ? {} : { gizmoMoveWithRotate }),
  };
}

function parsePanelPatch(v: unknown, limit: { readonly min: number; readonly max: number }): Partial<PanelSettings> | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'open' && k !== 'width')) return null;
  if (v['open'] !== undefined && typeof v['open'] !== 'boolean') return null;
  if (v['width'] !== undefined && (!finite(v['width']) || v['width'] < limit.min || v['width'] > limit.max)) return null;
  return { ...(v['open'] === undefined ? {} : { open: v['open'] }), ...(v['width'] === undefined ? {} : { width: v['width'] }) };
}

/** 右パネルの変更は区画も受ける(詳細設計 §22.2)。知らない区画は形の違い。 */
function parseRightPanelPatch(v: unknown): Partial<RightPanelSettings> | null {
  if (!isRecord(v)) return null;
  const { section, ...rest } = v;
  if (section !== undefined && !isRightSection(section)) return null;
  const panel = parsePanelPatch(rest, SETTINGS_LIMITS.rightPanel);
  if (panel === null) return null;
  return { ...panel, ...(section === undefined ? {} : { section }) };
}

/** 左パネルの変更は節も受ける(詳細設計 §24.2)。知らない節(右パネルの区画の ID を含む)は形の違い。 */
function parseLeftPanelPatch(v: unknown): Partial<LeftPanelSettings> | null {
  if (!isRecord(v)) return null;
  const { section, ...rest } = v;
  if (section !== undefined && !isLeftSection(section)) return null;
  const panel = parsePanelPatch(rest, SETTINGS_LIMITS.leftPanel);
  if (panel === null) return null;
  return { ...panel, ...(section === undefined ? {} : { section }) };
}

function parseMapPanelPatch(v: unknown): Partial<MapPanelSettings> | null {
  const limit = SETTINGS_LIMITS.mapPanel;
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'open' && k !== 'height' && k !== 'rotation')) return null;
  if (v['open'] !== undefined && typeof v['open'] !== 'boolean') return null;
  if (v['height'] !== undefined && (!finite(v['height']) || v['height'] < limit.min || v['height'] > limit.max)) return null;
  if (v['rotation'] !== undefined && !isMapRotation(v['rotation'])) return null;
  return { ...(v['open'] === undefined ? {} : { open: v['open'] }), ...(v['height'] === undefined ? {} : { height: v['height'] }), ...(v['rotation'] === undefined ? {} : { rotation: v['rotation'] }) };
}

/** 窓の位置の 1 成分か(有限で範囲の中)。 */
export function isModel3dPanelCoord(v: unknown): v is number {
  const limit = SETTINGS_LIMITS.model3dPanel;
  return finite(v) && v >= limit.min && v <= limit.max;
}

/** 窓の幅か(有限で範囲の中。最小は既定の幅)。 */
export function isModel3dPanelWidth(v: unknown): v is number {
  const limit = SETTINGS_LIMITS.model3dPanelWidth;
  return finite(v) && v >= limit.min && v <= limit.max;
}

function parseModel3dPanelPatch(v: unknown): Partial<Model3dPanelSettings> | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'dock' && k !== 'x' && k !== 'y' && k !== 'width')) return null;
  if (v['dock'] !== undefined && v['dock'] !== 'embed' && v['dock'] !== 'float') return null;
  for (const k of ['x', 'y'] as const) if (v[k] !== undefined && !isModel3dPanelCoord(v[k])) return null;
  if (v['width'] !== undefined && !isModel3dPanelWidth(v['width'])) return null;
  return {
    ...(v['dock'] === undefined ? {} : { dock: v['dock'] as Model3dPanelDock }),
    ...(v['x'] === undefined ? {} : { x: v['x'] as number }),
    ...(v['y'] === undefined ? {} : { y: v['y'] as number }),
    ...(v['width'] === undefined ? {} : { width: v['width'] as number }),
  };
}

/** スペースクリアの操作パネルの埋め込みの高さか(null か、有限で範囲の中。詳細設計 §62.21.1)。 */
export function isHideVolumeEmbedHeight(v: unknown): v is number | null {
  const limit = SETTINGS_LIMITS.hideVolumeEmbed;
  return v === null || (finite(v) && v >= limit.min && v <= limit.max);
}

/** panels.hideVolume の変更(詳細設計 §62.21.1)。知らないキー・範囲の外は null。 */
export function parseHideVolumePanelPatch(v: unknown): Partial<HideVolumePanelSettings> | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'dock' && k !== 'x' && k !== 'y' && k !== 'width' && k !== 'embedHeight' && k !== 'fill' && k !== 'pointsInsideOnly' && k !== 'pointsHighlight')) return null;
  if (v['dock'] !== undefined && v['dock'] !== 'embed' && v['dock'] !== 'float') return null;
  for (const k of ['x', 'y'] as const) if (v[k] !== undefined && !isModel3dPanelCoord(v[k])) return null;
  if (v['width'] !== undefined && !isModel3dPanelWidth(v['width'])) return null;
  if (v['embedHeight'] !== undefined && !isHideVolumeEmbedHeight(v['embedHeight'])) return null;
  if (v['fill'] !== undefined && !isHideFillMode(v['fill'])) return null;
  for (const k of ['pointsInsideOnly', 'pointsHighlight'] as const) if (v[k] !== undefined && typeof v[k] !== 'boolean') return null;
  return {
    ...(v['dock'] === undefined ? {} : { dock: v['dock'] as Model3dPanelDock }),
    ...(v['x'] === undefined ? {} : { x: v['x'] as number }),
    ...(v['y'] === undefined ? {} : { y: v['y'] as number }),
    ...(v['width'] === undefined ? {} : { width: v['width'] as number }),
    ...(v['embedHeight'] === undefined ? {} : { embedHeight: v['embedHeight'] as number | null }),
    ...(v['fill'] === undefined ? {} : { fill: v['fill'] as HideFillMode }),
    ...(v['pointsInsideOnly'] === undefined ? {} : { pointsInsideOnly: v['pointsInsideOnly'] as boolean }),
    ...(v['pointsHighlight'] === undefined ? {} : { pointsHighlight: v['pointsHighlight'] as boolean }),
  };
}

/** panels.mask の変更(詳細設計 §73.13.1)。知らないキー・真偽でない値は null。 */
export function parseMaskPanelPatch(v: unknown): Partial<MaskPanelSettings> | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'panoPreview' && k !== 'overlay' && k !== 'cloudPreview')) return null;
  for (const k of ['panoPreview', 'overlay', 'cloudPreview'] as const) if (v[k] !== undefined && typeof v[k] !== 'boolean') return null;
  return {
    ...(v['panoPreview'] === undefined ? {} : { panoPreview: v['panoPreview'] as boolean }),
    ...(v['overlay'] === undefined ? {} : { overlay: v['overlay'] as boolean }),
    ...(v['cloudPreview'] === undefined ? {} : { cloudPreview: v['cloudPreview'] as boolean }),
  };
}

/** panels.viewPreset の変更(詳細設計 §70.4)。知らないキー・範囲の外は null。 */
export function parseViewPresetPanelPatch(v: unknown): Partial<ViewPresetPanelSettings> | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'dock' && k !== 'x' && k !== 'y' && k !== 'width' && k !== 'embedHeight')) return null;
  if (v['dock'] !== undefined && v['dock'] !== 'embed' && v['dock'] !== 'float') return null;
  for (const k of ['x', 'y'] as const) if (v[k] !== undefined && !isModel3dPanelCoord(v[k])) return null;
  if (v['width'] !== undefined && !isModel3dPanelWidth(v['width'])) return null;
  if (v['embedHeight'] !== undefined && !isHideVolumeEmbedHeight(v['embedHeight'])) return null;
  return {
    ...(v['dock'] === undefined ? {} : { dock: v['dock'] as Model3dPanelDock }),
    ...(v['x'] === undefined ? {} : { x: v['x'] as number }),
    ...(v['y'] === undefined ? {} : { y: v['y'] as number }),
    ...(v['width'] === undefined ? {} : { width: v['width'] as number }),
    ...(v['embedHeight'] === undefined ? {} : { embedHeight: v['embedHeight'] as number | null }),
  };
}

/**
 * panels.viewOps の変更(詳細設計 §58.17.4)。知るキーは open・x・y。x・y は範囲の数か null で、片方だけの変更・数と null の混在は拒む。
 * 知らないキー・型や範囲の違いは null(引数全体を拒む)。
 */
export function parseViewOpsPanelPatch(v: unknown): Partial<ViewOpsPanelSettings> | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'open' && k !== 'x' && k !== 'y')) return null;
  if (v['open'] !== undefined && typeof v['open'] !== 'boolean') return null;
  const x = v['x'];
  const y = v['y'];
  if ((x === undefined) !== (y === undefined)) return null;
  if (x !== undefined) {
    if ((x === null) !== (y === null)) return null;
    if (x !== null && (!isModel3dPanelCoord(x) || !isModel3dPanelCoord(y))) return null;
  }
  return {
    ...(v['open'] === undefined ? {} : { open: v['open'] as boolean }),
    ...(x === undefined ? {} : { x: x as number | null, y: y as number | null }),
  };
}

/** 設定の変更の引数。型や範囲が違う・知らないキー(instances を含む)があれば null(機能設計 §1.3)。 */
export function parseSettingsPatch(v: unknown): SettingsPatch | null {
  if (!isRecord(v)) return null;
  const known = new Set(['language', 'theme', 'panels', 'pointBudget', 'pointSize', 'pointSizeMode', 'attenuatedPointSize', 'background', 'pointColorMode', 'edl', 'projection', 'pointTransparency', 'cloudQuality', 'markerOcclusion', 'cropGizmo', 'cropMode', 'cropFloor', 'cropDepth', 'crop', 'paneCrop', 'hideVolume', 'dollhouse', 'cacheLimits', 'measureDigits', 'measureDisplay', 'measureUnits', 'measureCoords', 'poiFilter', 'model3d', 'aiLabel', 'plates', 'mesh', 'meshTiled', 'bim', 'center', 'modelPhysics', 'physicsVoxel', 'panoAdjust', 'cloudOverlap']);
  if (Object.keys(v).some((k) => !known.has(k))) return null;
  const out: { -readonly [K in keyof SettingsPatch]: SettingsPatch[K] } = {};
  if (v['language'] !== undefined) {
    if (v['language'] !== null && v['language'] !== 'ja' && v['language'] !== 'en') return null;
    out.language = v['language'];
  }
  if (v['theme'] !== undefined) {
    if (v['theme'] !== null && v['theme'] !== 'light' && v['theme'] !== 'dark') return null;
    out.theme = v['theme'];
  }
  if (v['pointBudget'] !== undefined) {
    if (!(SETTINGS_LIMITS.pointBudget.options as readonly unknown[]).includes(v['pointBudget'])) return null;
    if (!finite(v['pointBudget'])) return null;
    out.pointBudget = v['pointBudget'];
  }
  if (v['pointSize'] !== undefined) {
    if (!isPointSize(v['pointSize'])) return null;
    out.pointSize = v['pointSize'];
  }
  if (v['pointSizeMode'] !== undefined) {
    if (!isPointSizeMode(v['pointSizeMode'])) return null;
    out.pointSizeMode = v['pointSizeMode'];
  }
  if (v['attenuatedPointSize'] !== undefined) {
    if (!isAttenuatedPointSize(v['attenuatedPointSize'])) return null;
    out.attenuatedPointSize = Math.round(v['attenuatedPointSize'] * 100) / 100;
  }
  if (v['background'] !== undefined) {
    if (!isBackground(v['background'])) return null;
    out.background = v['background'];
  }
  if (v['pointColorMode'] !== undefined) {
    if (!isPointColorMode(v['pointColorMode'])) return null;
    out.pointColorMode = v['pointColorMode'];
  }
  if (v['edl'] !== undefined) {
    if (typeof v['edl'] !== 'boolean') return null;
    out.edl = v['edl'];
  }
  if (v['projection'] !== undefined) {
    if (!isCloudProjection(v['projection'])) return null;
    out.projection = v['projection'];
  }
  if (v['pointTransparency'] !== undefined) {
    if (!isPointTransparency(v['pointTransparency'])) return null;
    out.pointTransparency = v['pointTransparency'];
  }
  if (v['cloudQuality'] !== undefined) {
    const cloudQuality = parseCloudQualityPatch(v['cloudQuality']);
    if (cloudQuality === null) return null;
    out.cloudQuality = cloudQuality;
  }
  if (v['markerOcclusion'] !== undefined) {
    if (typeof v['markerOcclusion'] !== 'boolean') return null;
    out.markerOcclusion = v['markerOcclusion'];
  }
  // 重なりの整理の入切(詳細設計 §74.3.3)。
  if (v['cloudOverlap'] !== undefined) {
    if (typeof v['cloudOverlap'] !== 'boolean') return null;
    out.cloudOverlap = v['cloudOverlap'];
  }
  if (v['cropGizmo'] !== undefined) {
    if (typeof v['cropGizmo'] !== 'boolean') return null;
    out.cropGizmo = v['cropGizmo'];
  }
  if (v['cropMode'] !== undefined) {
    if (!isCropMode(v['cropMode'])) return null;
    out.cropMode = v['cropMode'];
  }
  if (v['cropFloor'] !== undefined) {
    const cropFloor = parseCropFloor(v['cropFloor']);
    if (cropFloor === null) return null;
    out.cropFloor = cropFloor;
  }
  if (v['cropDepth'] !== undefined) {
    const cropDepth = parseCropDepth(v['cropDepth']);
    if (cropDepth === null) return null;
    out.cropDepth = cropDepth;
  }
  if (v['measureDigits'] !== undefined) {
    const d = v['measureDigits'];
    if (!isRecord(d)) return null;
    const keys = Object.keys(d);
    if (keys.length !== 3 || !isMeasureDigit('length', d['length']) || !isMeasureDigit('area', d['area']) || !isMeasureDigit('angle', d['angle'])) return null;
    out.measureDigits = { length: d['length'], area: d['area'], angle: d['angle'] };
  }
  if (v['measureUnits'] !== undefined) {
    if (!isMeasureUnits(v['measureUnits'])) return null;
    out.measureUnits = v['measureUnits'];
  }
  if (v['measureCoords'] !== undefined) {
    if (!isMeasureCoords(v['measureCoords'])) return null;
    out.measureCoords = v['measureCoords'];
  }
  if (v['measureDisplay'] !== undefined) {
    const d = parseMeasureDisplay(v['measureDisplay']);
    if (d === null) return null;
    out.measureDisplay = d;
  }
  if (v['center'] !== undefined) {
    const center = parseCenterLayout(v['center']);
    if (center === null) return null;
    out.center = center;
  }
  if (v['poiFilter'] !== undefined) {
    const poiFilter = parsePoiFilterPatch(v['poiFilter']);
    if (poiFilter === null) return null;
    out.poiFilter = poiFilter;
  }
  if (v['panels'] !== undefined) {
    const p = v['panels'];
    if (!isRecord(p) || Object.keys(p).some((k) => k !== 'left' && k !== 'right' && k !== 'map' && k !== 'model3d' && k !== 'hideVolume' && k !== 'viewOps' && k !== 'viewPreset' && k !== 'mask')) return null;
    const left = p['left'] === undefined ? undefined : parseLeftPanelPatch(p['left']);
    const right = p['right'] === undefined ? undefined : parseRightPanelPatch(p['right']);
    const map = p['map'] === undefined ? undefined : parseMapPanelPatch(p['map']);
    const model3d = p['model3d'] === undefined ? undefined : parseModel3dPanelPatch(p['model3d']);
    const hideVolume = p['hideVolume'] === undefined ? undefined : parseHideVolumePanelPatch(p['hideVolume']);
    const viewOps = p['viewOps'] === undefined ? undefined : parseViewOpsPanelPatch(p['viewOps']);
    const viewPreset = p['viewPreset'] === undefined ? undefined : parseViewPresetPanelPatch(p['viewPreset']);
    const mask = p['mask'] === undefined ? undefined : parseMaskPanelPatch(p['mask']);
    if (left === null || right === null || map === null || model3d === null || hideVolume === null || viewOps === null || viewPreset === null || mask === null) return null;
    out.panels = {
      ...(left === undefined ? {} : { left }),
      ...(right === undefined ? {} : { right }),
      ...(map === undefined ? {} : { map }),
      ...(model3d === undefined ? {} : { model3d }),
      ...(hideVolume === undefined ? {} : { hideVolume }),
      ...(viewOps === undefined ? {} : { viewOps }),
      ...(viewPreset === undefined ? {} : { viewPreset }),
      ...(mask === undefined ? {} : { mask }),
    };
  }
  if (v['crop'] !== undefined) {
    const crop = parseCropPatch(v['crop']);
    if (crop === null) return null;
    out.crop = crop;
  }
  if (v['paneCrop'] !== undefined) {
    const paneCrop = parsePaneCropPatch(v['paneCrop']);
    if (paneCrop === null) return null;
    out.paneCrop = paneCrop;
  }
  if (v['hideVolume'] !== undefined) {
    const hideVolume = parseHideVolumePatch(v['hideVolume']);
    if (hideVolume === null) return null;
    out.hideVolume = hideVolume;
  }
  if (v['dollhouse'] !== undefined) {
    const dollhouse = parseDollhousePatch(v['dollhouse']);
    if (dollhouse === null) return null;
    out.dollhouse = dollhouse;
  }
  if (v['cacheLimits'] !== undefined) {
    const c = v['cacheLimits'];
    if (!isRecord(c) || Object.keys(c).some((k) => k !== 'cloud' && k !== 'pano')) return null;
    if (c['cloud'] !== undefined && !isCacheLimit('cloud', c['cloud'])) return null;
    if (c['pano'] !== undefined && !isCacheLimit('pano', c['pano'])) return null;
    out.cacheLimits = { ...(c['cloud'] === undefined ? {} : { cloud: c['cloud'] }), ...(c['pano'] === undefined ? {} : { pano: c['pano'] }) };
  }
  if (v['model3d'] !== undefined) {
    const model3d = parseModel3dPatch(v['model3d']);
    if (model3d === null) return null;
    out.model3d = model3d;
  }
  if (v['aiLabel'] !== undefined) {
    const aiLabel = parseAiLabelPatch(v['aiLabel']);
    if (aiLabel === null) return null;
    out.aiLabel = aiLabel;
  }
  if (v['mesh'] !== undefined) {
    const mesh = parseMeshPatch(v['mesh']);
    if (mesh === null) return null;
    out.mesh = mesh;
  }
  if (v['meshTiled'] !== undefined) {
    const meshTiled = parseTiledPatch(v['meshTiled']);
    if (meshTiled === null) return null;
    out.meshTiled = meshTiled;
  }
  if (v['plates'] !== undefined) {
    const plates = parsePlateSettingsPatch(v['plates']);
    if (plates === null) return null;
    out.plates = plates;
  }
  if (v['bim'] !== undefined) {
    const bim = parseBimSettingsPatch(v['bim']);
    if (bim === null) return null;
    out.bim = bim;
  }
  if (v['modelPhysics'] !== undefined) {
    const modelPhysics = parseModelPhysicsPatch(v['modelPhysics']);
    if (modelPhysics === null) return null;
    out.modelPhysics = modelPhysics;
  }
  if (v['physicsVoxel'] !== undefined) {
    const physicsVoxel = parsePhysicsVoxelPatch(v['physicsVoxel']);
    if (physicsVoxel === null) return null;
    out.physicsVoxel = physicsVoxel;
  }
  if (v['panoAdjust'] !== undefined) {
    const panoAdjust = parsePanoAdjustPatch(v['panoAdjust']);
    if (panoAdjust === null) return null;
    out.panoAdjust = panoAdjust;
  }
  return out;
}

/** cloud:read-hierarchy の引数の形と上限。 */
export function parseCloudRead(v: unknown): CloudReadRequest | null {
  if (!isRecord(v)) return null;
  const { handle, datasetId, layer, offset, size, requestId } = v;
  if (!isIntId(handle) || !isIntId(datasetId) || !isIntId(offset) || !isIntId(requestId) || !isIntId(size)) return null;
  if (layer !== 'cloud' && layer !== 'visibility') return null;
  if (requestId <= 0 || size <= 0 || size > MAX_READ_BYTES || !Number.isSafeInteger(offset + size)) return null;
  return { handle, datasetId, layer, offset, size, requestId };
}

/** cloud:read-node の引数の形と上限。 */
export function parseCloudReadNode(v: unknown): CloudReadNodeRequest | null {
  const base = parseCloudRead(v);
  if (base === null) return null;
  const expectedBytes = (v as Record<string, unknown>)['expectedBytes'];
  if (!isIntId(expectedBytes) || expectedBytes <= 0 || expectedBytes > MAX_DECOMPRESSED_BYTES) return null;
  return { ...base, expectedBytes };
}

// ---- 体積の記録の検証(詳細設計 §11.10) ----

const isIsoDate = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= VOLUME_LIMITS.dateMax && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const hasOnly = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));

/** 記録の名前(1〜100 字。前後の空白だけの名前は受けない)。 */
export const isVolumeName = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= VOLUME_LIMITS.nameMax;

function parseCeiling(v: unknown): VolumeCeiling | undefined {
  if (v === null) return null;
  if (!isRecord(v)) return undefined;
  if (v['ref'] === 'base' && hasOnly(v, ['ref', 'height']) && finite(v['height']) && v['height'] > 0) return { ref: 'base', height: v['height'] };
  if (v['ref'] === 'site' && hasOnly(v, ['ref', 'z']) && finite(v['z'])) return { ref: 'site', z: v['z'] };
  return undefined;
}

function parseConditions(v: unknown): VolumeConditions | null {
  if (!isRecord(v) || !hasOnly(v, ['base', 'height', 'cellSize', 'ceiling'])) return null;
  const { base, height, cellSize } = v;
  if (base !== 'surface' && base !== 'horizontal') return null;
  if (height !== null && !finite(height)) return null;
  if (base === 'surface' && height !== null) return null;
  if (!(VOLUME_LIMITS.cellSizes as readonly unknown[]).includes(cellSize)) return null;
  const ceiling = parseCeiling(v['ceiling']);
  if (ceiling === undefined) return null;
  return { base, height, cellSize: cellSize as number, ceiling };
}

function parseResultValues(v: unknown): VolumeResultValues | null {
  if (!isRecord(v) || !hasOnly(v, ['fill', 'cut', 'area', 'maxHeight', 'points', 'excluded', 'filledRatio', 'plane'])) return null;
  const { fill, cut, area, maxHeight, points, excluded, filledRatio, plane } = v;
  if (!finite(fill) || fill < 0 || !finite(cut) || cut < 0 || !finite(area) || area <= 0 || !finite(maxHeight)) return null;
  if (!isCount(points) || !isCount(excluded) || !finite(filledRatio) || filledRatio < 0 || filledRatio > 1) return null;
  if (!isRecord(plane) || !hasOnly(plane, ['a', 'b', 'c']) || !finite(plane['a']) || !finite(plane['b']) || !finite(plane['c'])) return null;
  return { fill, cut, area, maxHeight, points, excluded, filledRatio, plane: { a: plane['a'], b: plane['b'], c: plane['c'] } };
}

function parseGrid(v: unknown): VolumeGridInfo | null {
  if (!isRecord(v) || !hasOnly(v, ['origin', 'x0', 'y0', 'cellSize', 'cols', 'rows'])) return null;
  const { origin, x0, y0, cellSize, cols, rows } = v;
  if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(finite)) return null;
  if (!finite(x0) || !finite(y0) || !(VOLUME_LIMITS.cellSizes as readonly unknown[]).includes(cellSize)) return null;
  if (!isCount(cols) || !isCount(rows) || cols === 0 || rows === 0 || cols * rows > VOLUME_LIMITS.maxCells) return null;
  return { origin: [origin[0] as number, origin[1] as number, origin[2] as number], x0, y0, cellSize: cellSize as number, cols, rows };
}

/** 記録(id・savedAt を除く)の形と範囲。合わなければ null。 */
export function parseVolumeRecordInput(v: unknown): VolumeRecordInput | null {
  if (!isRecord(v) || !hasOnly(v, ['name', 'computedAt', 'vertices', 'conditions', 'datasets', 'result', 'grid'])) return null;
  const { name, computedAt, vertices, datasets } = v;
  if (!isVolumeName(name) || !isIsoDate(computedAt)) return null;
  if (!Array.isArray(vertices) || vertices.length < VOLUME_LIMITS.verticesMin || vertices.length > VOLUME_LIMITS.verticesMax) return null;
  const vs: VolumeVertex[] = [];
  for (const p of vertices) {
    if (!isRecord(p) || !hasOnly(p, ['x', 'y', 'z']) || !finite(p['x']) || !finite(p['y']) || (p['z'] !== null && !finite(p['z']))) return null;
    vs.push({ x: p['x'], y: p['y'], z: p['z'] as number | null });
  }
  if (!Array.isArray(datasets) || datasets.length > VOLUME_LIMITS.datasetsMax) return null;
  const ds: { id: number; name: string }[] = [];
  for (const d of datasets) {
    if (!isRecord(d) || !hasOnly(d, ['id', 'name']) || !isIntId(d['id']) || typeof d['name'] !== 'string' || d['name'].length > MAX_NAME_LENGTH) return null;
    ds.push({ id: d['id'], name: d['name'] });
  }
  const conditions = parseConditions(v['conditions']);
  const result = parseResultValues(v['result']);
  const grid = parseGrid(v['grid']);
  if (conditions === null || result === null || grid === null || grid.cellSize !== conditions.cellSize) return null;
  return { name, computedAt, vertices: vs, conditions, datasets: ds, result, grid };
}

/** 保存した記録(id・savedAt を含む)。 */
export function parseVolumeRecord(v: unknown): VolumeRecord | null {
  if (!isRecord(v)) return null;
  const { id, savedAt, ...rest } = v;
  if (!isNonEmptyString(id) || !isIsoDate(savedAt)) return null;
  const input = parseVolumeRecordInput(rest);
  return input === null ? null : { ...input, id, savedAt };
}

/** volume:save の引数。上面の格子と補いの印の長さが列 × 行と一致すること、格子数が 1,000 万までを確かめる。 */
export function parseVolumeSave(v: unknown): VolumeSaveRequest | null {
  if (!isRecord(v) || !hasOnly(v, ['record', 'top', 'filled', 'overwrite'])) return null;
  const { top, filled, overwrite } = v;
  if (typeof overwrite !== 'boolean' || !(top instanceof Float32Array) || !(filled instanceof Uint8Array)) return null;
  const record = parseVolumeRecordInput(v['record']);
  if (record === null) return null;
  const cells = record.grid.cols * record.grid.rows;
  if (top.length !== cells || filled.length !== cells) return null;
  return { record, top, filled, overwrite };
}
