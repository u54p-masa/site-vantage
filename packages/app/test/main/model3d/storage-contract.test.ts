// 保存先の共通の試験を 6 つの構成に当てる(詳細設計 §14.11.2)。構成ごとに describe を分ける。
// 束(storage-contract.ts)の各 it が名乗るケース: UT-1201 UT-1202 UT-1203 UT-1204 UT-1205 UT-1206 UT-1207 UT-1208 UT-1209 UT-1210 UT-1211 UT-1212 UT-1213 UT-1214 UT-1215 UT-1216 UT-1217 UT-1218 UT-1219 UT-1220 UT-1221 UT-1222 UT-1223 UT-1224 UT-1225 UT-1226(UT-1200 は下の件数の照合)。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FaultyStorage } from '../../../src/main/model3d/faulty-storage.ts';
import { LocalStorageProvider } from '../../../src/main/model3d/local-storage.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { localHooks } from './local-hooks.ts';
import { runStorageContract, settleTimers, type ContractClock, type ContractConfig, type ContractHarness } from './storage-contract.ts';

/** 偽の保存先は外の書き手の変更を同期で知らせる。 */
const memoryConfig = (guarantee: 'A' | 'B', wrapped: boolean): ContractConfig => ({
  name: `MemoryStorageProvider 段 ${guarantee}${wrapped ? '(FaultyStorage で包む)' : ''}`,
  guarantee,
  create: async (clock: ContractClock): Promise<ContractHarness> => {
    const inner = new MemoryStorageProvider({ guarantee, now: clock.now });
    const faulty = new FaultyStorage(inner);
    return {
      storage: wrapped ? faulty : inner,
      inner,
      faulty,
      settle: () => settleTimers(0),
      marker: null,
      dispose: () => faulty.dispose(),
    };
  },
});

/** ローカルは一時フォルダを根にし、外の書き手は置き場のファイルを直接書く。空きの判定は偽の statfs で十分にする。 */
const localConfig = (wrapped: boolean): ContractConfig => ({
  name: `LocalStorageProvider${wrapped ? '(FaultyStorage で包む)' : ''}`,
  guarantee: 'A',
  create: async (clock: ContractClock): Promise<ContractHarness> => {
    const dir = await mkdtemp(join(tmpdir(), 'sv-contract-'));
    const root = join(dir, 'model3d');
    const inner = await LocalStorageProvider.create({ root, now: clock.now, statfs: async () => ({ bavail: 16 * 1024 * 1024, bsize: 4096 }) });
    const hooks = localHooks(root, clock);
    const faulty = new FaultyStorage(inner, { hooks });
    return {
      storage: wrapped ? faulty : inner,
      inner,
      faulty,
      settle: () => settleTimers(5000),
      marker: dir,
      dispose: async () => {
        await hooks.restore();
        await faulty.dispose();
        await rm(dir, { recursive: true, force: true });
      },
    };
  },
});

const configs: ContractConfig[] = [localConfig(false), memoryConfig('A', false), memoryConfig('B', false), localConfig(true), memoryConfig('A', true), memoryConfig('B', true)];
const counts = configs.map((c) => ({ name: c.name, guarantee: c.guarantee, countOf: runStorageContract(c) }));

describe('UT-1200 共通の試験の束を 6 つの構成に同じ件数で当てる', () => {
  it('UT-1200 6 構成の試験の件数が同じで、段がローカルと段 A は A、段 B は B', () => {
    expect(counts).toHaveLength(6);
    const each = counts.map((c) => c.countOf());
    expect(new Set(each).size).toBe(1);
    expect(each[0]).toBe(27);
    expect(counts.map((c) => c.guarantee)).toEqual(['A', 'A', 'B', 'A', 'A', 'B']);
  });
});
