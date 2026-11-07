// 同梱の uv の配置と確かめ(詳細設計 §66.5)。fetch-uv.ts の ensureUv が tools/uv/<OS>/ に置いた uv とライセンスの文を
// 作業フォルダの resources/uv/ へ写し(builder-config.ts の extraResources が resources/uv/ に置く)、展開済みフォルダで確かめる。
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PackageError, sha256File } from './fetch.ts';
import { workPaths } from './stage.ts';
import { type Problem, readElfMachine, readHead, readPeMachine } from './verify.ts';
import { UV_ASSETS, type UvPlatform, uvToolsPath } from '../fetch-uv.ts';

/** uv のライセンスの文(固定の版のタグの原文。uv の配布物に入っていないのでコミットしてある)。 */
export const UV_LICENSE_DIR = fileURLToPath(new URL('./uv-license/', import.meta.url));
export const UV_LICENSE_FILES = ['LICENSE-MIT', 'LICENSE-APACHE'] as const;

/** tools/uv/<OS>/ の uv とライセンスの文を <work>/resources/uv/ へ写す。uv が無ければ止める。 */
export function stageUv(appRoot: string, work: string, platform: UvPlatform, licenseDir: string = UV_LICENSE_DIR): string {
  const src = uvToolsPath(appRoot, platform);
  if (!existsSync(src)) throw new PackageError(`${src} がありません(node scripts/fetch-uv.ts --platform ${platform} で取得してください)`);
  const dir = join(workPaths(work).resources, 'uv');
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, UV_ASSETS[platform].binary);
  copyFileSync(src, dest);
  if (platform === 'linux') chmodSync(dest, 0o755);
  for (const f of UV_LICENSE_FILES) copyFileSync(join(licenseDir, f), join(dir, f));
  return dest;
}

export interface VerifyUvBundleInput {
  /** 展開済みフォルダの resources/uv。 */
  readonly dir: string;
  readonly platform: UvPlatform;
  /** site-vantage/(tools/uv/<OS>/ の uv と照合する)。 */
  readonly appRoot: string;
}

/** resources/uv/ に在るのが uv とライセンスの 2 つだけで、uv が OS の形の x64(Linux は実行の権限あり)で、tools/uv/<OS>/ の物と一致する。 */
export async function verifyUvBundle(input: VerifyUvBundleInput): Promise<Problem[]> {
  const problems: Problem[] = [];
  const add = (detail: string): void => void problems.push({ item: 'uv', detail });
  if (!existsSync(input.dir)) {
    add(`${input.dir} がありません`);
    return problems;
  }
  const binary = UV_ASSETS[input.platform].binary;
  const expected = new Set<string>([binary, ...UV_LICENSE_FILES]);
  const names = readdirSync(input.dir);
  for (const n of names) if (!expected.has(n)) add(`resources/uv/${n} は置きません`);
  for (const n of expected) if (!names.includes(n)) add(`resources/uv/${n} がありません`);
  const exe = join(input.dir, binary);
  if (!names.includes(binary)) return problems;
  const head = readHead(exe, 4096);
  if (input.platform === 'win32') {
    const m = readPeMachine(head);
    if (m !== 'x64') add(`${exe} が PE の x64 ではありません(${String(m)})`);
  } else {
    const m = readElfMachine(head);
    if (m !== 'x64') add(`${exe} が ELF の x86-64 ではありません(${String(m)})`);
    if ((statSync(exe).mode & 0o111) === 0) add(`${exe} に実行の権限がありません`);
  }
  const src = uvToolsPath(input.appRoot, input.platform);
  if (!existsSync(src)) add(`${src} がありません(照合できません)`);
  else if ((await sha256File(exe)) !== (await sha256File(src))) add(`${exe} が ${src} と一致しません`);
  return problems;
}
