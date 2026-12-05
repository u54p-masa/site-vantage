// bundle のサイトでの AiService(詳細設計 §72.10)。source は BundleSession の形(画像の一覧は bundle-rows.ts の行の形、probe・fetchTo の ETag は null)。
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CloudVersions, cloudVersionsFile } from '../../../src/main/ai/cloud-version.ts';
import { BUNDLE_SITE_ID, IMAGE_ID_STRIDE } from '../../../src/main/bundle/bundle-rows.ts';
import { bundleRecordKey, bundleScopeUrl } from '../../../src/main/bundle/bundle-store.ts';
import { useTmp } from '../helpers.ts';
import { NVR_BYTES, fakeSource, imageRow, makeService } from './ai-service-harness.ts';

const tmp = useTmp();
const BUNDLE_SCOPE = { instanceUrl: bundleScopeUrl(bundleRecordKey('sv-sample-0001')), siteId: BUNDLE_SITE_ID };
/** bundle-rows.ts の images の行(1 つ目のデータセットの n 番のパノラマ)。 */
const bundleRow = (n: number) => imageRow(1 * IMAGE_ID_STRIDE + n, { dataset_id: 1, storage_file_path: `d0/pano/${n}.nvr` });

describe('UT-9861 BundleSession の形の source で開くと、siteImages がパノラマ 2 枚を返す(詳細設計 §72.10)', () => {
  it('siteImages', async () => {
    const { service } = makeService();
    const bundle = fakeSource([bundleRow(1), bundleRow(2)]);
    service.siteOpened({ handle: 2, scope: BUNDLE_SCOPE, source: bundle.source });
    const images = await service.siteImages(2);
    expect(images.ok).toBe(true);
    if (!images.ok) return;
    expect([...images.value.keys()]).toEqual([IMAGE_ID_STRIDE + 1, IMAGE_ID_STRIDE + 2]);
    expect(await service.panoramas(2)).toMatchObject({ ok: true, value: [{ imageId: IMAGE_ID_STRIDE + 1, datasetId: 1 }, { imageId: IMAGE_ID_STRIDE + 2, datasetId: 1 }] });
  });
});

describe('UT-9862 ETag の無い source でも点群の版が求まり、覚えのファイルに書かない(詳細設計 §15.8.3・§72.10)', () => {
  it('cloudVersion', async () => {
    const dir = tmp();
    const file = cloudVersionsFile(dir);
    const { service } = makeService({ deps: { cloudVersions: new CloudVersions(file) } });
    const bundle = fakeSource([bundleRow(1), bundleRow(2)]);
    service.siteOpened({ handle: 2, scope: BUNDLE_SCOPE, source: bundle.source });
    const sha = createHash('sha256').update(new Uint8Array(NVR_BYTES).fill(1)).digest('hex');
    const expected = { ok: true, value: { '1': { metadataSha256: sha, hierarchySha256: sha, octreeLength: NVR_BYTES } } };
    expect(await service.cloudVersion(2, [1])).toEqual(expected);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(join(dir, 'ai'))).toBe(false);
    // 2 回目も求め直す(覚えが無いので同じ値)。
    expect(await service.cloudVersion(2, [1])).toEqual(expected);
    expect(existsSync(file)).toBe(false);
  });
});
