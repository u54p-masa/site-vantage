// settings.json(詳細設計 §2.1、機能設計 §3.3)。メインだけが読み書きする。
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type AppSettings, DEFAULT_SETTINGS, type PanelSettings, SETTINGS_LIMITS, type SettingsPatch, isPointSize } from '../shared/bridge-api.ts';
import { DEFAULT_MEASURE_DIGITS, type MeasureDigits, isMeasureDigit } from '../shared/measure.ts';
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

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readPanel(v: unknown, limit: { readonly min: number; readonly max: number; readonly default: number }): PanelSettings {
  const o = isRecord(v) ? v : {};
  const width = o['width'];
  return {
    open: typeof o['open'] === 'boolean' ? o['open'] : true,
    // 範囲の外は既定へ戻し、知らせない(機能設計 §3.3)。
    width: typeof width === 'number' && Number.isFinite(width) && width >= limit.min && width <= limit.max ? width : limit.default,
  };
}

/** 計測の桁は項目ごとに範囲の外を既定へ戻す(詳細設計 §13.3.2)。 */
function readMeasureDigits(v: unknown): MeasureDigits {
  const o = isRecord(v) ? v : {};
  const pick = (key: keyof MeasureDigits): number => (isMeasureDigit(key, o[key]) ? (o[key] as number) : DEFAULT_MEASURE_DIGITS[key]);
  return { length: pick('length'), area: pick('area'), angle: pick('angle') };
}

/** 読んだ値を項目ごとに確かめる。不正な項目は既定へ戻す。 */
export function normalizeSettings(o: Record<string, unknown>): AppSettings {
  const panels = isRecord(o['panels']) ? o['panels'] : {};
  const language = o['language'];
  const theme = o['theme'];
  const budget = o['pointBudget'];
  const size = o['pointSize'];
  return {
    language: language === 'ja' || language === 'en' ? language : null,
    theme: theme === 'light' || theme === 'dark' ? theme : null,
    panels: { left: readPanel(panels['left'], SETTINGS_LIMITS.leftPanel), right: readPanel(panels['right'], SETTINGS_LIMITS.rightPanel) },
    pointBudget: (SETTINGS_LIMITS.pointBudget.options as readonly unknown[]).includes(budget) ? (budget as number) : SETTINGS_LIMITS.pointBudget.default,
    pointSize: isPointSize(size) ? size : SETTINGS_LIMITS.pointSize.default,
    measureDigits: readMeasureDigits(o['measureDigits']),
  };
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

export class SettingsStore {
  readonly #path: string;
  readonly #brokenPath: string;
  #settings: AppSettings = DEFAULT_SETTINGS;
  #instances: InstanceRecord[] = [];
  #reset = false;
  readonly #allowLoopbackHttp: boolean;

  /** allowLoopbackHttp は試験の口(詳細設計 §3.4)だけが真にする。 */
  constructor(dir: string, options: { readonly allowLoopbackHttp?: boolean } = {}) {
    this.#allowLoopbackHttp = options.allowLoopbackHttp === true;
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
    this.#settings = normalizeSettings(parsed);
    this.#instances = readInstances(parsed['instances'], this.#allowLoopbackHttp);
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

  /** 検証済みの変更を当てて保存する。 */
  patch(patch: SettingsPatch): AppSettings {
    const cur = this.#settings;
    this.#settings = {
      language: patch.language === undefined ? cur.language : patch.language,
      theme: patch.theme === undefined ? cur.theme : patch.theme,
      panels: { left: { ...cur.panels.left, ...patch.panels?.left }, right: { ...cur.panels.right, ...patch.panels?.right } },
      pointBudget: patch.pointBudget ?? cur.pointBudget,
      pointSize: patch.pointSize ?? cur.pointSize,
      measureDigits: patch.measureDigits ?? cur.measureDigits,
    };
    this.#save();
    return this.#settings;
  }

  /** instance-store.ts だけが呼ぶ(settings:update から instances を変えない: 詳細設計 §2.1)。 */
  setInstances(instances: readonly InstanceRecord[]): void {
    this.#instances = [...instances];
    this.#save();
  }

  #save(): void {
    try {
      writeJsonAtomic(this.#path, { version: SETTINGS_VERSION, ...this.#settings, instances: this.#instances });
    } catch {
      // 保存の失敗で操作は止めない(次の変更で書き直す)。
      safeLog('settingsWriteFailed');
    }
  }
}
