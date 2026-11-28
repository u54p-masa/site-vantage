// 合成の部屋の IFC を web-ifc で読む(詳細設計 §18.11・§20.11、機能設計 §17.14.2・§19.13)。オブジェクトの IFC は pytest(UT-2783)が bim-room-objects.ifc に書く。読む IFC と期待の数は pytest(UT-2393)が
// inference/tests/out/ に書く。流す順は pytest の後に vitest。どちらかのファイルが無ければ skip せずに失敗する(流し忘れた回を緑にしないため)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  IFCBUILDINGELEMENTPROXY,
  IFCBUILDINGSTOREY,
  IFCCOLUMN,
  IFCDOOR,
  IFCOPENINGELEMENT,
  IFCPIPESEGMENT,
  IFCRELCONTAINEDINSPATIALSTRUCTURE,
  IFCRELFILLSELEMENT,
  IFCRELVOIDSELEMENT,
  IFCTRIANGULATEDFACESET,
  IFCWALL,
  IFCWINDOW,
  IfcAPI,
} from 'web-ifc';

const OUT = join(process.cwd(), 'inference/tests/out');

interface Expect {
  readonly columns: number;
  readonly pipeSegments: number;
  readonly hBeamPrism: boolean;
}

type Ref = { readonly value: number } | null | undefined;
const refOf = (r: Ref): number | null => (r === null || r === undefined ? null : r.value);
const refsOf = (rs: readonly Ref[] | null | undefined): number[] => (rs ?? []).map(refOf).filter((v): v is number => v !== null);

describe('UT-2394 合成の部屋の IFC を web-ifc で開いて、要素の種類・階・寸法を読める', () => {
  it('要素の数・1 つの階への包含・ドアの幅', async () => {
    const bytes = readFileSync(join(OUT, 'bim-room.ifc'));
    const expected = JSON.parse(readFileSync(join(OUT, 'bim-room-expect.json'), 'utf8')) as Expect;
    const api = new IfcAPI();
    api.SetWasmPath(join(process.cwd(), 'node_modules/web-ifc/'), true);
    await api.Init(undefined, true);
    const model = api.OpenModel(new Uint8Array(bytes));
    try {
      const ids = (type: number): number[] => {
        const v = api.GetLineIDsWithType(model, type);
        return Array.from({ length: v.size() }, (_, i) => v.get(i));
      };
      const walls = ids(IFCWALL);
      const columns = ids(IFCCOLUMN);
      const pipes = ids(IFCPIPESEGMENT);
      const openings = ids(IFCOPENINGELEMENT);
      const doors = ids(IFCDOOR);
      const windows = ids(IFCWINDOW);
      expect(walls.length).toBe(4);
      expect(columns.length).toBe(expected.columns);
      expect(pipes.length).toBe(expected.pipeSegments);
      expect(openings.length).toBe(2);
      expect(doors.length).toBe(1);
      expect(windows.length).toBe(1);

      // 階は 1 つで、壁・柱・配管の区間はその階に含まれる。開口は壁を抜き、ドアと窓は開口を埋める(または階に含まれる)。
      const storeys = ids(IFCBUILDINGSTOREY);
      expect(storeys.length).toBe(1);
      const contained = new Map<number, number>();
      for (const rel of ids(IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
        const line = api.GetLine(model, rel) as { RelatedElements: Ref[]; RelatingStructure: Ref };
        for (const e of refsOf(line.RelatedElements)) contained.set(e, refOf(line.RelatingStructure)!);
      }
      for (const e of [...walls, ...columns, ...pipes]) expect(contained.get(e)).toBe(storeys[0]);
      const voided = new Map<number, number>();
      for (const rel of ids(IFCRELVOIDSELEMENT)) {
        const line = api.GetLine(model, rel) as { RelatingBuildingElement: Ref; RelatedOpeningElement: Ref };
        voided.set(refOf(line.RelatedOpeningElement)!, refOf(line.RelatingBuildingElement)!);
      }
      for (const o of openings) expect(walls).toContain(voided.get(o));
      const filled = new Map<number, number>();
      for (const rel of ids(IFCRELFILLSELEMENT)) {
        const line = api.GetLine(model, rel) as { RelatingOpeningElement: Ref; RelatedBuildingElement: Ref };
        filled.set(refOf(line.RelatedBuildingElement)!, refOf(line.RelatingOpeningElement)!);
      }
      for (const f of [...doors, ...windows]) {
        const opening = filled.get(f);
        const inStorey = contained.get(f) === storeys[0] || (opening !== undefined && contained.get(voided.get(opening)!) === storeys[0]);
        expect(inStorey).toBe(true);
      }

      const door = api.GetLine(model, doors[0]!) as { OverallWidth: { value: number } | null };
      expect(Math.abs(door.OverallWidth!.value - 0.9)).toBeLessThanOrEqual(0.05);
    } finally {
      api.CloseModel(model);
    }
  });
});

describe('UT-2784 合成の部屋のオブジェクトの IFC を web-ifc で開いて、Proxy・階・名前・形を読める', () => {
  it('UT-2784 IfcBuildingElementProxy が 3 つで 1 つの階に入り、箱 A の名前が cabinet、どれも三角形の面の形を持つ', async () => {
    const bytes = readFileSync(join(OUT, 'bim-room-objects.ifc'));
    const api = new IfcAPI();
    api.SetWasmPath(join(process.cwd(), 'node_modules/web-ifc/'), true);
    await api.Init(undefined, true);
    const model = api.OpenModel(new Uint8Array(bytes));
    try {
      const ids = (type: number): number[] => {
        const v = api.GetLineIDsWithType(model, type);
        return Array.from({ length: v.size() }, (_, i) => v.get(i));
      };
      const proxies = ids(IFCBUILDINGELEMENTPROXY);
      expect(proxies.length).toBe(3);
      const storeys = ids(IFCBUILDINGSTOREY);
      expect(storeys.length).toBe(1);
      const contained = new Map<number, number>();
      for (const rel of ids(IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
        const line = api.GetLine(model, rel) as { RelatedElements: Ref[]; RelatingStructure: Ref };
        for (const e of refsOf(line.RelatedElements)) contained.set(e, refOf(line.RelatingStructure)!);
      }
      for (const p of proxies) expect(contained.get(p)).toBe(storeys[0]);
      const names = proxies.map((p) => (api.GetLine(model, p) as { Name: { value: string } | null }).Name?.value ?? null);
      expect(names).toContain('cabinet');
      // 形の表現: 製品の形 → 表現の列 → 項目に IfcTriangulatedFaceSet。
      const faceSets = new Set(ids(IFCTRIANGULATEDFACESET));
      expect(faceSets.size).toBeGreaterThanOrEqual(3);
      for (const p of proxies) {
        const line = api.GetLine(model, p) as { Representation: Ref };
        const shape = api.GetLine(model, refOf(line.Representation)!) as { Representations: Ref[] };
        const items = refsOf(shape.Representations).flatMap((r) => refsOf((api.GetLine(model, r) as { Items: Ref[] }).Items));
        expect(items.some((i) => faceSets.has(i))).toBe(true);
      }
    } finally {
      api.CloseModel(model);
    }
  });
});
