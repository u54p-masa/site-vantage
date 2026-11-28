// ローカルの保存先へ FaultyStorage が届かせる差し込み(詳細設計 §14.10)。試験の補助で、本番の束に入らない。
// 束の外の書き手は置き場のファイルを直接書き(機能設計 §13.5.1 の並び、記録は PlacementRecord の JSON、目録は {version: 1, categories, items})、
// 内側の段の失敗(移し・置き場の消去)は置き場のフォルダを書けなくして起こす。どちらも LocalStorageProvider の作りを import しない。
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ExternalCatalog, ExternalWriter, FaultHooks, InternalFaultPoint } from '../../../src/main/model3d/faulty-storage.ts';
import type { FileRef, PlacementScope } from '../../../src/main/model3d/storage-provider.ts';
import type { ContractClock } from './storage-contract.ts';

export interface LocalHooks extends Pick<FaultHooks, 'failInternal' | 'external'> {
  /** 書けなくしたフォルダを戻す。 */
  restore(): Promise<void>;
}

const instanceKey = (url: string): string => createHash('sha256').update(url, 'utf8').digest('hex').slice(0, 32);

export function localHooks(root: string, clock: ContractClock): LocalHooks {
  const locked = new Set<string>();
  const placementDir = (scope: PlacementScope): string => join(root, 'placements', instanceKey(scope.instanceUrl));
  const fileOf = (ref: FileRef): string => {
    if (ref.area === 'siteDocFile') return join(placementDir(ref.scope), 'models', String(ref.scope.siteId), `site-${ref.name}`, ref.file);
    if (ref.area === 'library') return join(root, 'library', 'cadlib', ref.itemId, ref.name);
    if (ref.area === 'placementIcon') return join(placementDir(ref.scope), 'icons', String(ref.scope.siteId), `${ref.id}.png`);
    return join(placementDir(ref.scope), 'models', String(ref.scope.siteId), ref.id, ref.name);
  };
  /** 一時の名前で書いてから置き換える(保存先の監視に書きかけを見せない)。 */
  const writeAtomic = async (path: string, data: Uint8Array | string): Promise<void> => {
    await mkdir(dirname(path), { recursive: true });
    await mkdir(join(root, '.tmp'), { recursive: true });
    const tmp = join(root, '.tmp', `external-${randomUUID()}`);
    await writeFile(tmp, data);
    await rename(tmp, path);
  };
  const dirsUnder = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).map((n) => join(dir, n)).filter((p) => statSync(p).isDirectory()) : []);
  const lockTargets = (point: InternalFaultPoint): string[] => {
    const out: string[] = [];
    for (const instance of dirsUnder(join(root, 'placements'))) {
      for (const site of dirsUnder(join(instance, 'models'))) {
        out.push(site);
        if (point === 'move') out.push(...dirsUnder(site));
      }
      if (point === 'removeArea') out.push(...dirsUnder(join(instance, 'icons')));
    }
    const cadlib = join(root, 'library', 'cadlib');
    if (existsSync(cadlib)) out.push(cadlib, ...(point === 'move' ? dirsUnder(cadlib) : []));
    return out;
  };
  const unlock = (): void => {
    for (const dir of locked) if (existsSync(dir)) chmodSync(dir, 0o755);
    locked.clear();
  };

  return {
    // 回数は数えず、外すまで書けないままにする(フォルダの権限で起こすため)。
    failInternal(point: InternalFaultPoint, _kind, times: number): void {
      unlock();
      if (times <= 0) return;
      for (const dir of lockTargets(point)) {
        chmodSync(dir, 0o555);
        locked.add(dir);
      }
    },
    external(): ExternalWriter {
      return {
        writePlacement: async (scope, record) => {
          await writeAtomic(join(placementDir(scope), 'records', String(scope.siteId), `${record.id}.json`), `${JSON.stringify(record, null, 2)}\n`);
        },
        removePlacement: async (scope, id) => {
          await rm(join(placementDir(scope), 'records', String(scope.siteId), `${id}.json`), { force: true });
        },
        writeCatalog: async (mutate) => {
          const path = join(root, 'library', 'catalog.json');
          let top: Record<string, unknown> = { version: 1, categories: [], items: [] };
          if (existsSync(path)) top = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
          const draft: ExternalCatalog = {
            categories: Array.isArray(top['categories']) ? [...(top['categories'] as string[])] : [],
            items: Array.isArray(top['items']) ? [...(top['items'] as ExternalCatalog['items'])] : [],
          };
          mutate(draft);
          await writeAtomic(path, `${JSON.stringify({ ...top, version: 1, categories: draft.categories, items: draft.items }, null, 2)}\n`);
        },
        writeSiteDoc: async (scope, name, bytes) => {
          const path = join(placementDir(scope), 'records', String(scope.siteId), `site-${name}.json`);
          if (bytes === null) await rm(path, { force: true });
          else await writeAtomic(path, bytes);
        },
        writeFile: async (ref, bytes) => {
          const path = fileOf(ref);
          await writeAtomic(path, bytes);
          // 回収の古さは保存先の時計と比べるので、ファイルと置き場の時刻を時計に合わせる。
          const at = clock.now() / 1000;
          await utimes(path, at, at);
          if (ref.area !== 'placementIcon') await utimes(dirname(path), at, at);
        },
      };
    },
    async restore(): Promise<void> {
      unlock();
    },
  };
}
