// 構造の要約を組む(詳細設計 §2.8)。
import type { Bundle } from '@bundle-editor/core';
import { datasetMapFloor, floorIndexOf } from '../shared/floors.ts';
import { panoKey, type BundleSummary, type ProtocolError, type SummaryFloor, type SummaryPanorama } from '../shared/summary.ts';
import { basename } from 'node:path';

export interface SummaryExtras {
  readonly floors: readonly SummaryFloor[];
  /** データセットの位置 → 地図の有無。 */
  readonly maps: ReadonlyMap<number, boolean>;
  /** アプリの警告(core の構造の警告の後ろに足す)。 */
  readonly warnings: readonly ProtocolError[];
}

export function buildSummary(bundle: Bundle, extras: SummaryExtras): BundleSummary {
  const floors = extras.floors;
  const panoramas: SummaryPanorama[] = [];
  const datasets = bundle.datasets.map((ds) => {
    const own: (number | null)[] = [];
    for (const p of ds.panoramas) {
      const footprint = p.siteFootprint ?? p.sitePosition;
      const floor = floorIndexOf(floors, footprint[2]);
      own.push(floor);
      panoramas.push({
        key: panoKey(ds.position, p.name),
        dataset: ds.position,
        index: p.index,
        name: p.name,
        position: [...p.sitePosition],
        quaternion: [...p.siteQuaternion],
        footprint: [...footprint],
        hidden: p.hidden === true,
        hasNvr: p.nvrEntry !== null,
        floor,
      });
    }
    const hasMap = extras.maps.get(ds.position) === true;
    return {
      position: ds.position,
      folder: ds.folder,
      displayName: ds.name === '' ? ds.folder : ds.name,
      panoramaFormat: ds.panoramaFormat,
      rotation: [...ds.siteTransform.rotation],
      translation: [...ds.siteTransform.translation] as unknown as readonly [number, number, number],
      points: ds.cloud === null ? null : ds.cloud.points,
      hasMap,
      mapFloor: hasMap || (ds.cloud !== null && own.length > 0) ? datasetMapFloor(floors.length, own) : null,
    };
  });
  return {
    bundle: {
      path: bundle.path,
      fileName: basename(bundle.path),
      size: bundle.reader.fileSize,
      serial: bundle.site.serial,
      siteName: bundle.site.name,
      kind: bundle.kind,
    },
    datasets,
    panoramas,
    floors,
    warnings: [
      ...bundle.warnings.map((w) => ({ code: w.code, params: JSON.parse(JSON.stringify(w.params)) as Record<string, unknown> })),
      ...extras.warnings,
    ],
  };
}
