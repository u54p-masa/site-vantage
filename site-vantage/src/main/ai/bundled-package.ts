// exe に同梱の推論の部品の配布物とガイドの置き場・見つけ方・ガイドの開き方(詳細設計 §15.5.6、機能設計 §14.2.8)。
// 中身はここでは確かめない(導入の hash の段で、選んだ配布物と同じく manifest の files と照らす)。
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type Result, err, ok } from '../../shared/result.ts';
import type { AiGuideOpened } from '../../shared/ai-api.ts';
import { isInferenceVersion } from './inference-paths.ts';

/** resources の下の同梱の置き場の名前。 */
export const BUNDLED_DIR = 'inference';
/** ガイドのファイル名(配布物の最上位と同梱の置き場に同じものを置く)。 */
export const GUIDE_FILE = 'SETUP.md';

const PACKAGE_RE = /^site-vantage-inference-(.+)\.zip$/;

/** 同梱の配布物。version はファイル名から取った版。 */
export interface BundledPackage {
  readonly path: string;
  readonly version: string;
}

/** 同梱の置き場の中で、名前が site-vantage-inference-<版>.zip のファイルがちょうど 1 つならそれ。他は null。 */
export function findBundledPackage(dir: string | null): BundledPackage | null {
  if (dir === null) return null;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  const found: BundledPackage[] = [];
  for (const name of names) {
    const version = PACKAGE_RE.exec(name)?.[1];
    if (version === undefined || !isInferenceVersion(version)) continue;
    const path = join(dir, name);
    try {
      if (!statSync(path).isFile()) continue;
    } catch {
      continue;
    }
    found.push({ path, version });
  }
  return found.length === 1 ? found[0]! : null;
}

export interface BundledPlaceInput {
  /** app.isPackaged。 */
  readonly packaged: boolean;
  /** process.resourcesPath(組み立てた exe のとき)。 */
  readonly resourcesPath: string;
  /** site-vantage/(開発のビルドのアプリの根)。 */
  readonly appRoot: string;
  /** 試験の差し込み口の環境変数の値(差し込み口が有効なときだけ渡す。§15.11)。 */
  readonly testDir?: string | undefined;
}

/** 同梱の配布物の置き場とガイドのパス(§15.5.6 の表)。 */
export function bundledPlace(input: BundledPlaceInput): { readonly dir: string | null; readonly guide: string } {
  if (input.testDir !== undefined && input.testDir !== '') return { dir: input.testDir, guide: join(input.testDir, GUIDE_FILE) };
  if (input.packaged) {
    const dir = join(input.resourcesPath, BUNDLED_DIR);
    return { dir, guide: join(dir, GUIDE_FILE) };
  }
  return { dir: null, guide: join(input.appRoot, 'inference', GUIDE_FILE) };
}

export interface OpenGuideDeps {
  readonly guide: string;
  /** shell.openPath。成功なら空の文字列、失敗なら理由の文字列。 */
  readonly openPath: (path: string) => Promise<string>;
  /** shell.showItemInFolder。 */
  readonly showItemInFolder: (path: string) => void;
  readonly exists?: (path: string) => boolean;
}

/** ガイドを開く。無ければ notFound、OS の結び付けで開けなければ在るフォルダを開いてファイルを選ぶ。 */
export async function openGuide(deps: OpenGuideDeps): Promise<Result<AiGuideOpened>> {
  if (!(deps.exists ?? existsSync)(deps.guide)) return err('notFound');
  const failed = await deps.openPath(deps.guide);
  if (failed === '') return ok({ opened: 'file' });
  deps.showItemInFolder(deps.guide);
  return ok({ opened: 'folder' });
}
