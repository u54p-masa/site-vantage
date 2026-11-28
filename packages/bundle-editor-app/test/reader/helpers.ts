// 読み取りプロセスの試験の共通部分。
import { makeTempDir, type TempDir } from '../../../core/test/synth/util.ts';
import type { ReaderServiceOptions } from '../../src/reader/reader-service.ts';
import type { BundleSummary } from '../../src/shared/summary.ts';
import { connectReader, makeViewerBundle, type ConnectedReader, type MakeViewerBundleOptions } from '../synth/viewer.ts';

export interface Opened {
  readonly tmp: TempDir;
  readonly path: string;
  readonly reader: ConnectedReader;
  readonly summary: BundleSummary;
  dispose(): Promise<void>;
}

/** 合成の bundle を一時フォルダに書き、ReaderService で開く。 */
export async function openViewer(options: MakeViewerBundleOptions = {}, serviceOptions: ReaderServiceOptions = {}, name = 'site.bundle'): Promise<Opened> {
  const tmp = await makeTempDir('be-app-reader-');
  const path = await tmp.write(name, makeViewerBundle(options).bytes);
  const reader = connectReader(serviceOptions);
  const res = await reader.request('open', { path }).response;
  if (!res.ok) throw new Error(`開けない: ${JSON.stringify(res.error)}`);
  return {
    tmp,
    path,
    reader,
    summary: res.value as BundleSummary,
    async dispose() {
      await reader.service.shutdown();
      reader.close();
      await tmp.dispose();
    },
  };
}

/** 応答の値(失敗なら例外)。 */
export async function valueOf<T>(response: Promise<{ ok: boolean; value?: unknown; error?: unknown }>): Promise<T> {
  const res = await response;
  if (!res.ok) throw new Error(`失敗: ${JSON.stringify(res.error)}`);
  return res.value as T;
}

/** 応答のエラー(成功なら例外)。 */
export async function errorOf(response: Promise<{ ok: boolean; value?: unknown; error?: unknown }>): Promise<{ code: string; params: Record<string, unknown> }> {
  const res = await response;
  if (res.ok) throw new Error('成功してしまった');
  return res.error as { code: string; params: Record<string, unknown> };
}
