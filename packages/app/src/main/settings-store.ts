// settings.json(詳細設計 §2.1、機能設計 §3.3)。メインだけが読み書きする。
import { readCropDepth, readCropFloor, readCropMode } from '../shared/crop-mode.ts';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  type AppSettings,
  type CenterLayout,
  DEFAULT_MODEL3D_SETTINGS,
  DEFAULT_SETTINGS,
  type Model3dSettings,
  type MapPanelSettings,
  type Model3dPanelSettings,
  type HideVolumePanelSettings,
  type MaskPanelSettings,
  type ViewPresetPanelSettings,
  type ViewOpsPanelSettings,
  isHideFillMode,
  isHideVolumeEmbedHeight,
  isModel3dPanelCoord,
  isModel3dPanelWidth,
  type PanelSettings,
  type LeftPanelSettings,
  type RightPanelSettings,
  SETTINGS_LIMITS,
  CLOUD_OVERLAP_DEFAULT,
  type SettingsPatch,
  type SettingsUpdated,
  isLibraryView,
  isAttenuatedPointSize,
  isBackground,
  isPointSize,
  isPointSizeMode,
  isSelectionColor,
  isSelectionOpacity,
} from '../shared/bridge-api.ts';
import { readAiLabelSettings } from '../shared/ai-api.ts';
import { readBimSettings } from '../shared/bim-api.ts';
import { checkObjectConditions } from '../shared/bim-object-api.ts';
import { readMeshSettings } from '../shared/mesh-api.ts';
import { checkTiledConditions, readTiledSettings } from '../shared/mesh-tiled-api.ts';
import { applyPlateSettingsPatch, readPlateSettings } from '../shared/plate-api.ts';
import { applyModelPhysicsPatch, applyPhysicsVoxelPatch, readModelPhysics, readPhysicsVoxelRows } from '../shared/model-physics.ts';
import { applyCropPatch, applyPaneCropPatch, readCropRows, readPaneCropRows } from '../shared/crop.ts';
import { applyHideVolumePatch, readHideVolumeRows } from '../shared/hide-volume.ts';
import { DEFAULT_CENTER_LAYOUT, readCenterLayout } from '../shared/center-layout.ts';
import { applyDollhousePatch, readDollhouseRows } from '../shared/dollhouse.ts';
import { applyPoiFilterPatch, readPoiFilterRows } from '../shared/poi-filter.ts';
import { applyPanoAdjustPatch, readPanoAdjust } from '../shared/pano-adjust.ts';
import { filterSiteRows } from '../shared/site-rows.ts';
import { isCacheLimit } from '../shared/cache-api.ts';
import { DEFAULT_MEASURE_COORDS, DEFAULT_MEASURE_DIGITS, DEFAULT_MEASURE_DISPLAY, DEFAULT_MEASURE_UNITS, MEASURE_DISPLAY_KEYS, type MeasureDigits, type MeasureDisplay, isMeasureCoords, isMeasureDigit, isMeasureUnits } from '../shared/measure.ts';
import { DEFAULT_LEFT_SECTION, isLeftSection } from '../shared/left-sections.ts';
import { DEFAULT_RIGHT_SECTION, isRightSection } from '../shared/right-sections.ts';
import { normalizeMapRotation } from '../shared/map-rotation.ts';
import { CLOUD_PROJECTION_DEFAULT, EDL_DEFAULT, POINT_COLOR_MODE_DEFAULT, POINT_TRANSPARENCY, isCloudProjection, isPointColorMode, isPointTransparency, readCloudQuality } from '../shared/cloud-display.ts';
import { isBundleRecordKey } from './bundle/bundle-store.ts';
import { normalizeInstanceUrl } from './instance-store.ts';
import { writeJsonAtomic } from './json-file.ts';
import { safeLog } from './safe-log.ts';

export const SETTINGS_FILE = 'settings.json';
export const SETTINGS_BROKEN_FILE = 'settings.json.broken';
export const SETTINGS_VERSION = 1;

export interface InstanceRecord {
  readonly id: string;
  readonly url: string;
  readonly name: string;
}

/** 手元の bundle の行(詳細設計 §72.6.2)。path は main がダイアログで決めた絶対パス。 */
export interface BundleRecord {
  readonly id: string;
  readonly path: string;
  readonly name: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** サイトごとの行(クロップなど)を残すインスタンスの ID: 登録済みの IVION のインスタンスと、bundle の記録の鍵(§72.6.2。bundle の行を消しても記録を消さない)。 */
class RecordKeys extends Set<string> {
  override has(id: string): boolean {
    return super.has(id) || isBundleRecordKey(id);
  }
}

/** 地図の区画(詳細設計 §21.4.11)。範囲の外は既定へ戻す。 */
function readMapPanel(v: unknown): MapPanelSettings {
  const limit = SETTINGS_LIMITS.mapPanel;
  const o = isRecord(v) ? v : {};
  const height = o['height'];
  return {
    open: typeof o['open'] === 'boolean' ? o['open'] : true,
    height: typeof height === 'number' && Number.isFinite(height) && height >= limit.min && height <= limit.max ? height : limit.default,
    rotation: typeof o['rotation'] === 'number' ? normalizeMapRotation(o['rotation']) : 0,
  };
}

/** 3D モデルの操作パネルの姿と窓の位置(詳細設計 §64.2)。姿は 2 択に厳密に一致するときだけ、位置は範囲の中の数のときだけ採る。 */
export function readModel3dPanel(v: unknown): Model3dPanelSettings {
  const d = DEFAULT_SETTINGS.panels.model3d;
  const o = isRecord(v) ? v : {};
  return {
    dock: o['dock'] === 'float' || o['dock'] === 'embed' ? o['dock'] : d.dock,
    x: isModel3dPanelCoord(o['x']) ? o['x'] : d.x,
    y: isModel3dPanelCoord(o['y']) ? o['y'] : d.y,
    width: isModel3dPanelWidth(o['width']) ? o['width'] : d.width,
  };
}

/** スペースクリアの操作パネルの姿・窓の位置・埋め込みの高さ(詳細設計 §62.21.1)。readModel3dPanel と同じ落とし方で、範囲の外は鍵ごとに既定へ戻す。 */
export function readHideVolumePanel(v: unknown): HideVolumePanelSettings {
  const d = DEFAULT_SETTINGS.panels.hideVolume;
  const o = isRecord(v) ? v : {};
  return {
    dock: o['dock'] === 'float' || o['dock'] === 'embed' ? o['dock'] : d.dock,
    x: isModel3dPanelCoord(o['x']) ? o['x'] : d.x,
    y: isModel3dPanelCoord(o['y']) ? o['y'] : d.y,
    width: isModel3dPanelWidth(o['width']) ? o['width'] : d.width,
    embedHeight: isHideVolumeEmbedHeight(o['embedHeight']) ? o['embedHeight'] : d.embedHeight,
    // 塗る範囲(詳細設計 §62.24.7)。無い・知らない値は既定へ落とし、書き戻さない。
    fill: isHideFillMode(o['fill']) ? o['fill'] : d.fill,
    // 作成・編集中の点群の見せ方(詳細設計 §62.26.1)。真偽でなければ既定へ落とし、書き戻さない。
    pointsInsideOnly: typeof o['pointsInsideOnly'] === 'boolean' ? o['pointsInsideOnly'] : d.pointsInsideOnly,
    pointsHighlight: typeof o['pointsHighlight'] === 'boolean' ? o['pointsHighlight'] : d.pointsHighlight,
  };
}

/** マスクの区画のプレビューの入切(詳細設計 §73.13.1)。真偽でなければ鍵ごとに既定へ落とし、書き戻さない。無い(古い設定)も既定。 */
export function readMaskPanel(v: unknown): MaskPanelSettings {
  const d = DEFAULT_SETTINGS.panels.mask;
  const o = isRecord(v) ? v : {};
  return {
    panoPreview: typeof o['panoPreview'] === 'boolean' ? o['panoPreview'] : d.panoPreview,
    overlay: typeof o['overlay'] === 'boolean' ? o['overlay'] : d.overlay,
    cloudPreview: typeof o['cloudPreview'] === 'boolean' ? o['cloudPreview'] : d.cloudPreview,
  };
}

/** ビュープリセットの保存・編集のパネルの姿・窓の位置・埋め込みの高さ(詳細設計 §70.4)。readHideVolumePanel と同じ落とし方。 */
export function readViewPresetPanel(v: unknown): ViewPresetPanelSettings {
  const d = DEFAULT_SETTINGS.panels.viewPreset;
  const o = isRecord(v) ? v : {};
  return {
    dock: o['dock'] === 'float' || o['dock'] === 'embed' ? o['dock'] : d.dock,
    x: isModel3dPanelCoord(o['x']) ? o['x'] : d.x,
    y: isModel3dPanelCoord(o['y']) ? o['y'] : d.y,
    width: isModel3dPanelWidth(o['width']) ? o['width'] : d.width,
    embedHeight: isHideVolumeEmbedHeight(o['embedHeight']) ? o['embedHeight'] : d.embedHeight,
  };
}

/** プライマリの「視点の操作」のフローティングの ON / OFF と位置(詳細設計 §58.17.4)。open は真偽でなければ偽、x・y は片方でも範囲の数でなければ両方 null。 */
export function readViewOpsPanel(v: unknown): ViewOpsPanelSettings {
  const o = isRecord(v) ? v : {};
  const x = o['x'];
  const y = o['y'];
  const pos = isModel3dPanelCoord(x) && isModel3dPanelCoord(y);
  return { open: typeof o['open'] === 'boolean' ? o['open'] : DEFAULT_SETTINGS.panels.viewOps.open, x: pos ? x : null, y: pos ? y : null };
}

function readPanel(v: unknown, limit: { readonly min: number; readonly max: number; readonly default: number }): PanelSettings {
  const o = isRecord(v) ? v : {};
  const width = o['width'];
  return {
    open: typeof o['open'] === 'boolean' ? o['open'] : true,
    // 範囲の外は既定へ戻し、知らせない(機能設計 §3.3)。
    width: typeof width === 'number' && Number.isFinite(width) && width >= limit.min && width <= limit.max ? width : limit.default,
  };
}

/** 左パネルは開閉と幅に、最後に開いた節を足して読む。無い・知らない節は既定へ戻し、知らせない(詳細設計 §24.2)。 */
function readLeftPanel(v: unknown): LeftPanelSettings {
  const section = isRecord(v) ? v['section'] : undefined;
  return { ...readPanel(v, SETTINGS_LIMITS.leftPanel), section: isLeftSection(section) ? section : DEFAULT_LEFT_SECTION };
}

/** 右パネルは開閉と幅に、最後に開いた区画を足して読む。無い・知らない区画は既定へ戻し、知らせない(詳細設計 §22.2)。 */
function readRightPanel(v: unknown): RightPanelSettings {
  const section = isRecord(v) ? v['section'] : undefined;
  return { ...readPanel(v, SETTINGS_LIMITS.rightPanel), section: isRightSection(section) ? section : DEFAULT_RIGHT_SECTION };
}

/** 計測の桁は項目ごとに範囲の外を既定へ戻す(詳細設計 §13.3.2)。 */
function readMeasureDigits(v: unknown): MeasureDigits {
  const o = isRecord(v) ? v : {};
  const pick = (key: keyof MeasureDigits): number => (isMeasureDigit(key, o[key]) ? (o[key] as number) : DEFAULT_MEASURE_DIGITS[key]);
  return { length: pick('length'), area: pick('area'), angle: pick('angle') };
}

/** 計測の表示の設定は項目ごとに真偽値でなければ既定へ戻す(詳細設計 §13.18.5)。 */
function readMeasureDisplay(v: unknown): MeasureDisplay {
  const o = isRecord(v) ? v : {};
  const out = { ...DEFAULT_MEASURE_DISPLAY };
  for (const k of MEASURE_DISPLAY_KEYS) if (typeof o[k] === 'boolean') out[k] = o[k];
  return out;
}

/** 3D モデルの設定を項目ごとに確かめる。型・範囲の違う項目だけ既定へ戻す(詳細設計 §14.8.5)。 */
function readModel3d(v: unknown): Model3dSettings {
  const o = isRecord(v) ? v : {};
  const d = DEFAULT_MODEL3D_SETTINGS;
  const box = isRecord(o['selectionBox']) ? o['selectionBox'] : {};
  const color = box['color'];
  const opacity = box['opacity'];
  return {
    autoPreview: typeof o['autoPreview'] === 'boolean' ? o['autoPreview'] : d.autoPreview,
    selectionBox: {
      visible: typeof box['visible'] === 'boolean' ? box['visible'] : d.selectionBox.visible,
      color: isSelectionColor(color) ? color.toLowerCase() : d.selectionBox.color,
      opacity: isSelectionOpacity(opacity) ? opacity : d.selectionBox.opacity,
    },
    simultaneous: typeof o['simultaneous'] === 'boolean' ? o['simultaneous'] : d.simultaneous,
    libraryView: isLibraryView(o['libraryView']) ? o['libraryView'] : d.libraryView,
    gizmoMoveWithRotate: typeof o['gizmoMoveWithRotate'] === 'boolean' ? o['gizmoMoveWithRotate'] : d.gizmoMoveWithRotate,
  };
}

/** 読んだ値を項目ごとに確かめる。不正な項目は既定へ戻す。クロップの箱とドールハウスの状態は instanceIds に在るインスタンスの行だけを残す(詳細設計 §10.2.2・§12.2.3)。中央パネルのレイアウトの既定は centerDefault(試験の種で差し替える。§58.4)。 */
export function normalizeSettings(o: Record<string, unknown>, instanceIds: ReadonlySet<string> = new Set(), centerDefault: CenterLayout = DEFAULT_CENTER_LAYOUT): AppSettings {
  const panels = isRecord(o['panels']) ? o['panels'] : {};
  const language = o['language'];
  const theme = o['theme'];
  const budget = o['pointBudget'];
  const size = o['pointSize'];
  return {
    language: language === 'ja' || language === 'en' ? language : null,
    theme: theme === 'light' || theme === 'dark' ? theme : null,
    panels: { left: readLeftPanel(panels['left']), right: readRightPanel(panels['right']), map: readMapPanel(panels['map']), model3d: readModel3dPanel(panels['model3d']), hideVolume: readHideVolumePanel(panels['hideVolume']), viewOps: readViewOpsPanel(panels['viewOps']), viewPreset: readViewPresetPanel(panels['viewPreset']), mask: readMaskPanel(panels['mask']) },
    pointBudget: (SETTINGS_LIMITS.pointBudget.options as readonly unknown[]).includes(budget) ? (budget as number) : SETTINGS_LIMITS.pointBudget.default,
    pointSize: isPointSize(size) ? size : SETTINGS_LIMITS.pointSize.default,
    pointSizeMode: isPointSizeMode(o['pointSizeMode']) ? o['pointSizeMode'] : DEFAULT_SETTINGS.pointSizeMode,
    attenuatedPointSize: isAttenuatedPointSize(o['attenuatedPointSize']) ? Math.round(o['attenuatedPointSize'] * 100) / 100 : DEFAULT_SETTINGS.attenuatedPointSize,
    background: isBackground(o['background']) ? o['background'] : DEFAULT_SETTINGS.background,
    // 点群の表示の設定(詳細設計 §47.3)。前の版のファイルは持たないので既定になる。
    pointColorMode: isPointColorMode(o['pointColorMode']) ? o['pointColorMode'] : POINT_COLOR_MODE_DEFAULT,
    edl: typeof o['edl'] === 'boolean' ? o['edl'] : EDL_DEFAULT,
    // 投影(詳細設計 §53.10)。前の版のファイルは持たないので透視になる。
    projection: isCloudProjection(o['projection']) ? o['projection'] : CLOUD_PROJECTION_DEFAULT,
    pointTransparency: isPointTransparency(o['pointTransparency']) ? o['pointTransparency'] : POINT_TRANSPARENCY.default,
    cloudQuality: readCloudQuality(o['cloudQuality']),
    markerOcclusion: o['markerOcclusion'] === true,
    // クロップのギズモ(詳細設計 §10.14.4)。真のときだけ真(前の版のファイルは持たないので偽)。
    cropGizmo: o['cropGizmo'] === true,
    // 重なりの整理の入切(詳細設計 §74.3.3)。真偽値でなければ既定(真)で読む。書き戻さない。
    cloudOverlap: typeof o['cloudOverlap'] === 'boolean' ? o['cloudOverlap'] : CLOUD_OVERLAP_DEFAULT,
    // クロップのモード(詳細設計 §10.15.1)。前の版のファイルは持たないので既定。
    cropMode: readCropMode(o['cropMode']),
    cropFloor: readCropFloor(o['cropFloor']),
    cropDepth: readCropDepth(o['cropDepth']),
    crops: readCropRows(o['crops'], instanceIds),
    // 立面のペインだけの箱(詳細設計 §58.15)。前の版のファイルは持たないので空。
    paneCrops: readPaneCropRows(o['paneCrops'], instanceIds),
    // スペースクリア(詳細設計 §62.3)。前の版のファイルは持たないので空。
    hideVolumes: readHideVolumeRows(o['hideVolumes'], instanceIds),
    dollhouses: readDollhouseRows(o['dollhouses'], instanceIds),
    cacheLimits: readCacheLimits(o['cacheLimits']),
    measureDigits: readMeasureDigits(o['measureDigits']),
    // 単位系は知らない値・無い値をメートル法に戻す(詳細設計 §13.19.1)。
    measureUnits: isMeasureUnits(o['measureUnits']) ? o['measureUnits'] : DEFAULT_MEASURE_UNITS,
    // 座標系は知らない値・無い値をサイト座標に戻す(詳細設計 §13.22.4)。
    measureCoords: isMeasureCoords(o['measureCoords']) ? o['measureCoords'] : DEFAULT_MEASURE_COORDS,
    measureDisplay: readMeasureDisplay(o['measureDisplay']),
    // 前の版の showPois は読み捨てる(詳細設計 §33.2)。
    poiFilters: readPoiFilterRows(o['poiFilters'], instanceIds),
    model3d: readModel3d(o['model3d']),
    aiLabel: readAiLabelSettings(o['aiLabel']),
    mesh: readMeshSettings(o['mesh']),
    meshTiled: readTiledSettings(o['meshTiled']),
    // 無いグループの ID は読むときに外す(PlateService が withExistingGroups でグループの一覧と合わせる。詳細設計 §16.9.3)。
    plates: readPlateSettings(o['plates']),
    bim: readBimSettings(o['bim']),
    // 前の版のファイルは持たないので centerDefault になる(詳細設計 §58.4)。
    center: readCenterLayout(o['center'], centerDefault),
    // 簡易物理(詳細設計 §65.12.4)。前の版のファイルは持たないので既定になる。
    modelPhysics: readModelPhysics(o['modelPhysics']),
    physicsVoxels: readPhysicsVoxelRows(o['physicsVoxels'], instanceIds),
    // パノラマの画質調整(詳細設計 §68.3)。前の版のファイルは持たないので既定(切り・無調整)になる。
    panoAdjust: readPanoAdjust(o['panoAdjust']),
  };
}

/** キャッシュの上限(詳細設計 §8.3)。選択肢に無い値はその項目を既定にして知らせない。 */
function readCacheLimits(v: unknown): AppSettings['cacheLimits'] {
  const o = isRecord(v) ? v : {};
  const limits = SETTINGS_LIMITS.cacheLimits;
  return { cloud: isCacheLimit('cloud', o['cloud']) ? o['cloud'] : limits.cloud.default, pano: isCacheLimit('pano', o['pano']) ? o['pano'] : limits.pano.default };
}

/** 不正な行は読み飛ばす。URL の検証は追加のときと同じ(http はループバックの試験の口のときだけ残る)。 */
function readInstances(v: unknown, allowLoopbackHttp: boolean): InstanceRecord[] {
  if (!Array.isArray(v)) return [];
  const out: InstanceRecord[] = [];
  const seen = new Set<string>();
  for (const row of v) {
    if (!isRecord(row)) continue;
    const { id, url, name } = row;
    if (typeof id !== 'string' || id === '' || typeof url !== 'string' || !normalizeInstanceUrl(url, allowLoopbackHttp).ok || typeof name !== 'string' || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, url, name });
  }
  return out;
}

/** 不正な行は読み飛ばす: id が空でない文字列、path が絶対パスの文字列、name が文字列の行だけ。id の重なりは後のものを捨てる(§72.6.2)。 */
function readBundles(v: unknown): BundleRecord[] {
  if (!Array.isArray(v)) return [];
  const out: BundleRecord[] = [];
  const seen = new Set<string>();
  for (const row of v) {
    if (!isRecord(row)) continue;
    const { id, path, name } = row;
    if (typeof id !== 'string' || id === '' || typeof path !== 'string' || !isAbsolute(path) || typeof name !== 'string' || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, path, name });
  }
  return out;
}

export class SettingsStore {
  readonly #path: string;
  readonly #brokenPath: string;
  #settings: AppSettings = DEFAULT_SETTINGS;
  #instances: InstanceRecord[] = [];
  #bundles: BundleRecord[] = [];
  #reset = false;
  /** 保存先の項目(詳細設計 §14.8.5)。形を見ずに持ち、書くときにそのまま戻す。レンダラへ出さない。無ければ undefined。 */
  #storage: unknown = undefined;
  readonly #allowLoopbackHttp: boolean;
  readonly #centerDefault: CenterLayout;

  /** allowLoopbackHttp は試験の口(詳細設計 §3.4)だけが真にする。centerDefault は中央パネルのレイアウトの既定(ファイルが無い・読めないときも使う。E2E の種が旧来の並びに替える。§58.4・§58.12)。 */
  constructor(dir: string, options: { readonly allowLoopbackHttp?: boolean; readonly centerDefault?: CenterLayout } = {}) {
    this.#allowLoopbackHttp = options.allowLoopbackHttp === true;
    this.#centerDefault = options.centerDefault ?? DEFAULT_CENTER_LAYOUT;
    this.#settings = normalizeSettings({}, new Set(), this.#centerDefault);
    this.#path = join(dir, SETTINGS_FILE);
    this.#brokenPath = join(dir, SETTINGS_BROKEN_FILE);
    this.#load();
  }

  /** 保存した設定が読めず、既定で起動した。 */
  get loadFailed(): boolean {
    return this.#reset;
  }

  get settings(): AppSettings {
    return this.#settings;
  }

  get instances(): readonly InstanceRecord[] {
    return this.#instances;
  }

  /** 手元の bundle の行(詳細設計 §72.6.2)。bundle-store.ts だけが書く。 */
  get bundles(): readonly BundleRecord[] {
    return this.#bundles;
  }

  /** bundle の行を置き換えて保存する。記録(クロップなど)は消さない。 */
  setBundles(rows: readonly BundleRecord[]): void {
    this.#bundles = [...rows];
    this.#save();
  }

  /** 保存先の項目の原文(storage-registry が種類と接続の情報を確かめる)。 */
  get storage(): unknown {
    return this.#storage;
  }

  #load(): void {
    if (!existsSync(this.#path)) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.#path, 'utf8'));
    } catch {
      this.#quarantine();
      return;
    }
    if (!isRecord(parsed) || typeof parsed['version'] !== 'number' || parsed['version'] > SETTINGS_VERSION) {
      this.#quarantine();
      return;
    }
    this.#instances = readInstances(parsed['instances'], this.#allowLoopbackHttp);
    this.#bundles = readBundles(parsed['bundles']);
    this.#settings = normalizeSettings(parsed, new RecordKeys(this.#instances.map((i) => i.id)), this.#centerDefault);
    this.#storage = parsed['storage'];
  }

  /** 読めないファイルは 1 世代だけ別名で残す。 */
  #quarantine(): void {
    this.#reset = true;
    safeLog('settingsReset');
    try {
      rmSync(this.#brokenPath, { force: true });
      renameSync(this.#path, this.#brokenPath);
    } catch {
      safeLog('settingsWriteFailed');
    }
  }

  /** 今の値と合わせたタイル化の条件が組み合わせの規則(タイルの大きさ ≤ 閾値)を満たすか(詳細設計 §19.2.2)。 */
  acceptsTiledPatch(patch: SettingsPatch): boolean {
    return patch.meshTiled === undefined || checkTiledConditions({ ...this.#settings.meshTiled, ...patch.meshTiled }).ok;
  }

  /** 今の値に当てたオブジェクト化の条件が組の規則を満たすか(詳細設計 §20.2.4)。 */
  acceptsBimPatch(patch: SettingsPatch): boolean {
    return patch.bim?.objects === undefined || checkObjectConditions({ ...this.#settings.bim.objects, ...patch.bim.objects }).ok;
  }

  /** 検証済みの変更を当てて保存する。書けなくてもメモリの値は新しくし、saved を偽で返す(詳細設計 §10.3.1)。 */
  patch(patch: SettingsPatch): SettingsUpdated {
    const cur = this.#settings;
    this.#settings = {
      language: patch.language === undefined ? cur.language : patch.language,
      theme: patch.theme === undefined ? cur.theme : patch.theme,
      panels: { left: { ...cur.panels.left, ...patch.panels?.left }, right: { ...cur.panels.right, ...patch.panels?.right }, map: { ...cur.panels.map, ...patch.panels?.map }, model3d: { ...cur.panels.model3d, ...patch.panels?.model3d }, hideVolume: { ...cur.panels.hideVolume, ...patch.panels?.hideVolume }, viewOps: { ...cur.panels.viewOps, ...patch.panels?.viewOps }, viewPreset: { ...cur.panels.viewPreset, ...patch.panels?.viewPreset }, mask: { ...cur.panels.mask, ...patch.panels?.mask } },
      pointBudget: patch.pointBudget ?? cur.pointBudget,
      pointSize: patch.pointSize ?? cur.pointSize,
      pointSizeMode: patch.pointSizeMode ?? cur.pointSizeMode,
      attenuatedPointSize: patch.attenuatedPointSize ?? cur.attenuatedPointSize,
      background: patch.background ?? cur.background,
      pointColorMode: patch.pointColorMode ?? cur.pointColorMode,
      edl: patch.edl ?? cur.edl,
      projection: patch.projection ?? cur.projection,
      pointTransparency: patch.pointTransparency ?? cur.pointTransparency,
      cloudQuality: { ...cur.cloudQuality, ...patch.cloudQuality },
      markerOcclusion: patch.markerOcclusion ?? cur.markerOcclusion,
      cropGizmo: patch.cropGizmo ?? cur.cropGizmo,
      cloudOverlap: patch.cloudOverlap ?? cur.cloudOverlap,
      cropMode: patch.cropMode ?? cur.cropMode,
      cropFloor: patch.cropFloor ?? cur.cropFloor,
      cropDepth: patch.cropDepth ?? cur.cropDepth,
      crops: patch.crop === undefined ? cur.crops : applyCropPatch(cur.crops, patch.crop),
      paneCrops: patch.paneCrop === undefined ? cur.paneCrops : applyPaneCropPatch(cur.paneCrops, patch.paneCrop),
      hideVolumes: patch.hideVolume === undefined ? cur.hideVolumes : applyHideVolumePatch(cur.hideVolumes, patch.hideVolume),
      dollhouses: patch.dollhouse === undefined ? cur.dollhouses : applyDollhousePatch(cur.dollhouses, patch.dollhouse),
      cacheLimits: { ...cur.cacheLimits, ...patch.cacheLimits },
      measureDigits: patch.measureDigits ?? cur.measureDigits,
      measureUnits: patch.measureUnits ?? cur.measureUnits,
      measureCoords: patch.measureCoords ?? cur.measureCoords,
      measureDisplay: patch.measureDisplay ?? cur.measureDisplay,
      poiFilters: patch.poiFilter === undefined ? cur.poiFilters : applyPoiFilterPatch(cur.poiFilters, patch.poiFilter),
      model3d: {
        ...cur.model3d,
        ...(patch.model3d?.autoPreview === undefined ? {} : { autoPreview: patch.model3d.autoPreview }),
        ...(patch.model3d?.simultaneous === undefined ? {} : { simultaneous: patch.model3d.simultaneous }),
        ...(patch.model3d?.libraryView === undefined ? {} : { libraryView: patch.model3d.libraryView }),
        ...(patch.model3d?.gizmoMoveWithRotate === undefined ? {} : { gizmoMoveWithRotate: patch.model3d.gizmoMoveWithRotate }),
        selectionBox: { ...cur.model3d.selectionBox, ...patch.model3d?.selectionBox },
      },
      aiLabel: { ...cur.aiLabel, ...patch.aiLabel },
      mesh: { ...cur.mesh, ...patch.mesh },
      meshTiled: { ...cur.meshTiled, ...patch.meshTiled },
      plates: applyPlateSettingsPatch(cur.plates, patch.plates),
      bim: {
        wallThickness: patch.bim?.wallThickness ?? cur.bim.wallThickness,
        slabThickness: patch.bim?.slabThickness ?? cur.bim.slabThickness,
        objects: { ...cur.bim.objects, ...patch.bim?.objects },
      },
      // 丸ごと置き換える(詳細設計 §58.4)。
      center: patch.center ?? cur.center,
      modelPhysics: applyModelPhysicsPatch(cur.modelPhysics, patch.modelPhysics),
      physicsVoxels: patch.physicsVoxel === undefined ? cur.physicsVoxels : applyPhysicsVoxelPatch(cur.physicsVoxels, patch.physicsVoxel),
      panoAdjust: applyPanoAdjustPatch(cur.panoAdjust, patch.panoAdjust),
    };
    const saved = this.#save();
    return { settings: this.#settings, saved };
  }

  /** instance-store.ts だけが呼ぶ(settings:update から instances を変えない: 詳細設計 §2.1)。今の instances に無いインスタンスのクロップの箱とドールハウスの状態を同じ書き込みで落とす(§10.2.2・§12.2.3)。bundle の記録の鍵の行は落とさない(§72.6.2)。 */
  setInstances(instances: readonly InstanceRecord[]): void {
    this.#instances = [...instances];
    const ids = new RecordKeys(instances.map((i) => i.id));
    const { crops, paneCrops, hideVolumes, dollhouses, poiFilters, physicsVoxels } = this.#settings;
    if ([...crops, ...paneCrops, ...hideVolumes, ...dollhouses, ...poiFilters, ...physicsVoxels].some((r) => !ids.has(r.instanceId)))
      this.#settings = {
        ...this.#settings,
        crops: filterSiteRows(crops, ids),
        paneCrops: filterSiteRows(paneCrops, ids),
        hideVolumes: filterSiteRows(hideVolumes, ids),
        dollhouses: filterSiteRows(dollhouses, ids),
        poiFilters: filterSiteRows(poiFilters, ids),
        physicsVoxels: filterSiteRows(physicsVoxels, ids),
      };
    this.#save();
  }

  /** 書けたら真。 */
  #save(): boolean {
    try {
      writeJsonAtomic(this.#path, { version: SETTINGS_VERSION, ...this.#settings, instances: this.#instances, ...(this.#bundles.length === 0 ? {} : { bundles: this.#bundles }), ...(this.#storage === undefined ? {} : { storage: this.#storage }) });
      return true;
    } catch {
      // 保存の失敗で操作は止めない(次の変更で書き直す)。
      safeLog('settingsWriteFailed');
      return false;
    }
  }
}
