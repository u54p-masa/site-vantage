// 手順 5 で書き直した総合試験(ST-68・77・100・104・109・111・123)を、合成の見本(core の試験用の合成 bundle)と CLI で流す足場。
// 実サンプル(M6・VLX・NVD。test-system.md §2.2)が devcontainer に無いため、小さな合成 bundle に置き換えて流した(試験の手順はそのまま。数値と大きさだけが違う)。
// 判定は製品の core を読み込まず、合成データの素朴な式(synth/mask.ts)・fflate・sharp・zlib だけで行う(Python・numpy が devcontainer に無いための置き換え)。
// 結果は同じフォルダの st-cli-synthetic-run.out.txt に出す。
// 使い方: リポジトリの直下で `node docs/features/bundle-editor/test-system-evidence/st-cli-synthetic-run.ts [ST-68 ...]`(先に `npm run build`)。作業は temp/bundle-editor-st/<ST>/。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import {
  makeMaskBundle,
  NVD_EXTRA_ENTRIES,
  NVD_FOLDER,
  NVD_UUID,
  maskSlotOf,
  naiveCubeDirection,
  naiveDecodeColor,
  naiveDecodePosition,
  naiveEquirectDirection,
  rotationZTransform,
  type MaskDatasetSpec,
  type MaskPoint,
} from '../../../../packages/core/test/synth/index.ts';

type V3 = [number, number, number];
const ROOT = resolve(import.meta.dirname, '../../../..');
const CLI = join(ROOT, 'packages/cli/dist/main.js');
const WORK = join(ROOT, 'temp/bundle-editor-st');
const DEG = Math.PI / 180;

// ---------- 結果の記録 ----------
const lines: string[] = [];
const log = (s: string): void => {
  lines.push(s);
  console.log(s);
};
let currentFails: string[] = [];
function check(label: string, ok: boolean, detail = ''): void {
  log(`  [${ok ? 'OK ' : 'NG '}] ${label}${detail === '' ? '' : ' — ' + detail}`);
  if (!ok) currentFails.push(label);
}

// ---------- CLI ----------
function cli(cwd: string, args: string[]): { code: number; out: string; err: string } {
  const r = spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

// ---------- 合成 bundle ----------
function densePoints(): MaskPoint[] {
  const out: MaskPoint[] = [];
  for (let x = -4; x <= 8; x += 0.25) for (let y = -4; y <= 8; y += 0.25) for (let z = -3; z <= 3; z += 0.5) out.push({ position: [x, y, z] });
  return out;
}
const R90 = rotationZTransform(90, [10, 0, 0]);
const R180 = rotationZTransform(180, [0, 10, 0]);
const R0 = rotationZTransform(0, [0, 0, 0]);
type Tf = Record<string, number>;
function applyTf(t: Tf, p: V3): V3 {
  return [t.r11! * p[0] + t.r12! * p[1] + t.r13! * p[2] + t.tx!, t.r21! * p[0] + t.r22! * p[1] + t.r23! * p[2] + t.ty!, t.r31! * p[0] + t.r32! * p[1] + t.r33! * p[2] + t.tz!];
}

/** M6 型の見本: 正距円筒 + キューブの 2 データセット、site_transform が恒等でない。 */
async function makeM6(): Promise<{ bytes: Buffer; transforms: Record<string, Tf>; formats: Record<string, string> }> {
  const pts = densePoints();
  const b = await makeMaskBundle({
    datasets: (d: MaskDatasetSpec[]) =>
      d.map((ds) => ({
        ...ds,
        panoramas: ds.panoramas.map((p) => ({ ...p, nvr: { ...(p.nvr === false ? {} : p.nvr), content: 'grid' as const } })),
        potree: ds.potree === null ? null : { ...ds.potree, points: pts },
      })),
  });
  return { bytes: b.bytes, transforms: { d0: R90, d1: R180 }, formats: { d0: 'equirect', d1: 'cubemap' } };
}
/** VLX 型の見本: キューブ 1 データセット、変換は恒等。 */
async function makeVlx(): Promise<{ bytes: Buffer; transforms: Record<string, Tf>; formats: Record<string, string> }> {
  const pts = densePoints();
  const b = await makeMaskBundle({
    datasets: (d: MaskDatasetSpec[]) => [
      {
        ...(d[1] as MaskDatasetSpec),
        folder: 'v0',
        siteTransform: R0,
        panoramas: [
          { name: '00000', position: [0, 0, 1.5], quaternion: [1, 0, 0, 0], nvr: { content: 'grid' as const } },
          { name: '00001', position: [4, 0, 1.5], quaternion: [1, 0, 0, 0], nvr: { content: 'grid' as const } },
        ],
        potree: { rgbMax: [65535, 65535, 65535], points: pts },
      },
    ],
  });
  return { bytes: b.bytes, transforms: { v0: R0 }, formats: { v0: 'cubemap' } };
}
async function makeNvdBundle(): Promise<{ bytes: Buffer; transforms: Record<string, Tf>; formats: Record<string, string> }> {
  const pts = densePoints().filter((_, i) => i % 5 === 0);
  const b = await makeMaskBundle({
    nvd: { uuid: NVD_UUID, extraEntries: NVD_EXTRA_ENTRIES },
    datasets: () => [
      {
        folder: NVD_FOLDER,
        format: 'equirect',
        siteTransform: {},
        panoramas: [
          { name: '00000', position: [0, 0, 1.5], quaternion: [1, 0, 0, 0] },
          { name: '00001', position: [4, 0, 1.5], quaternion: [1, 0, 0, 0] },
        ],
        potree: { rgbMax: [255, 255, 255], points: pts },
        ply: null,
      },
    ],
  });
  return { bytes: b.bytes, transforms: { [NVD_FOLDER]: R0 }, formats: { [NVD_FOLDER]: 'equirect' } };
}

// ---------- 幾何 ----------
type Q = [number, number, number, number];
function quatRot(q: Q, v: V3): V3 {
  const [w, x, y, z] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}
type P2 = [number, number];
function rectCorners(center: P2, w: number, d: number, rotDeg: number): P2[] {
  const c = Math.cos(rotDeg * DEG);
  const s = Math.sin(rotDeg * DEG);
  return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as P2[]).map(([x, y]) => [center[0] + c * x - s * y, center[1] + s * x + c * y] as P2);
}
function pip(poly: readonly P2[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
interface Vol {
  id: string;
  name: string;
  orientation?: 'vertical' | 'free';
  plane?: Record<string, unknown>;
  shape: Record<string, unknown>;
  zBottom: number;
  zTop: number;
  pointCloud: Record<string, unknown>;
  panorama: Record<string, unknown>;
}
/** 局所座標 (u, v, w)(機能設計 §3.10)。水平は (x, y, z)。 */
function toLocal(v: Vol, p: V3): V3 {
  if (v.orientation === 'vertical') {
    const pl = v.plane as { origin: [number, number]; headingDeg: number };
    const h = pl.headingDeg * DEG;
    const eu: V3 = [Math.cos(h), Math.sin(h), 0];
    const ew: V3 = [Math.sin(h), -Math.cos(h), 0];
    const d: V3 = [p[0] - pl.origin[0], p[1] - pl.origin[1], 0];
    return [d[0] * eu[0] + d[1] * eu[1], p[2], d[0] * ew[0] + d[1] * ew[1]];
  }
  if (v.orientation === 'free') {
    const pl = v.plane as { origin: V3; u: V3; w: V3 };
    const ev: V3 = [pl.w[1] * pl.u[2] - pl.w[2] * pl.u[1], pl.w[2] * pl.u[0] - pl.w[0] * pl.u[2], pl.w[0] * pl.u[1] - pl.w[1] * pl.u[0]];
    const d: V3 = [p[0] - pl.origin[0], p[1] - pl.origin[1], p[2] - pl.origin[2]];
    const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return [dot(d, pl.u), dot(d, ev), dot(d, pl.w)];
  }
  return p;
}
function volPoly(v: Vol): P2[] {
  const s = v.shape as { type: string; points?: P2[]; center?: P2; width?: number; depth?: number; rotationDeg?: number };
  return s.type === 'polygon' ? s.points! : rectCorners(s.center!, s.width!, s.depth!, s.rotationDeg ?? 0);
}
/** 点がボリュームの中にあるか(境界 1 mm 以内は null = 判定から外す)。 */
function insideVol(v: Vol, p: V3, poly: P2[]): boolean | null {
  const [a, b, c] = toLocal(v, p);
  const eps = 0.001;
  const near = (x: number, y: number): number => {
    let m = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i]!;
      const [x2, y2] = poly[(i + 1) % poly.length]!;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
      m = Math.min(m, Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)));
    }
    return m;
  };
  if (Math.abs(c - v.zBottom) < eps || Math.abs(c - v.zTop) < eps || near(a, b) < eps) return null;
  return c > v.zBottom && c < v.zTop && pip(poly, a, b);
}

// ---------- 画像 ----------
interface Img {
  format: 'equirect' | 'cubemap';
  faces: number;
  w: number;
  h: number;
  data: Buffer[];
}
function parseNvr(b: Uint8Array): Uint8Array[] {
  const buf = Buffer.from(b);
  const footer = buf.length - 42;
  const count = buf.readUInt32BE(footer + 32);
  const table = footer - count * 4;
  const out: Uint8Array[] = [];
  let off = 4;
  for (let i = 0; i < count; i++) {
    const n = buf.readUInt32BE(table + i * 4);
    out.push(buf.subarray(off, off + n));
    off += n;
  }
  return out;
}
const imageCount = { equirect: 128, cubemap: 192 } as const;
const topLevelStart = { equirect: 96, cubemap: 144 } as const;
async function topImage(nvr: Uint8Array, format: 'equirect' | 'cubemap'): Promise<Img> {
  const entries = parseNvr(nvr);
  const start = topLevelStart[format];
  const decoded: { m: number; data: Buffer; w: number; h: number }[] = [];
  for (let k = start; k < imageCount[format]; k++) {
    const { data, info } = await sharp(entries[k]!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    decoded.push({ m: k - start, data, w: info.width, h: info.height });
  }
  const tw = decoded[0]!.w;
  const th = decoded[0]!.h;
  const faces = format === 'equirect' ? 1 : 6;
  const cols = format === 'equirect' ? 8 : 2;
  const rows = 4;
  const w = tw * cols;
  const h = th * rows;
  const data = Array.from({ length: faces }, () => Buffer.alloc(w * h * 3));
  for (const t of decoded) {
    const slot = maskSlotOf(format, k0(format, t.m));
    const f = slot.face ?? 0;
    for (let y = 0; y < th; y++) t.data.copy(data[f]!, ((slot.row * th + y) * w + slot.col * tw) * 3, y * tw * 3, (y + 1) * tw * 3);
  }
  return { format, faces, w, h, data };
}
const k0 = (format: 'equirect' | 'cubemap', m: number): number => topLevelStart[format] + m;
function localDir(img: Img, f: number, x: number, y: number): V3 {
  return img.format === 'equirect' ? (naiveEquirectDirection(img.w, img.h, x + 0.5, y + 0.5) as V3) : (naiveCubeDirection(img.w, f, x + 0.5, y + 0.5) as V3);
}
const px = (img: Img, f: number, x: number, y: number): V3 => {
  const o = (y * img.w + x) * 3;
  return [img.data[f]![o]!, img.data[f]![o + 1]!, img.data[f]![o + 2]!];
};
const maxDiff = (a: V3, b: V3): number => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

// ---------- 期待範囲 ----------
interface Pano {
  pos: V3;
  quat: Q;
}
type Range = Uint8Array[]; // 面ごと w*h
const newRange = (img: Img): Range => Array.from({ length: img.faces }, () => new Uint8Array(img.w * img.h));
function volRange(img: Img, pano: Pano, v: Vol): Range {
  const r = newRange(img);
  const poly = volPoly(v);
  const polyOrBox = poly;
  void polyOrBox;
  const maxT = 9;
  for (let f = 0; f < img.faces; f++)
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) {
        const d = quatRot(pano.quat, localDir(img, f, x, y));
        for (let t = 0.05; t < maxT; t += 0.03) {
          const p: V3 = [pano.pos[0] + d[0] * t, pano.pos[1] + d[1] * t, pano.pos[2] + d[2] * t];
          const [a, b, c] = toLocal(v, p);
          if (c > v.zBottom && c < v.zTop && pip(poly, a, b)) {
            r[f]![y * img.w + x] = 1;
            break;
          }
        }
      }
  return r;
}
function maskRange(img: Img, m: { shape: { latMin: number; latMax: number; lonMin: number; lonMax: number } }): Range {
  const r = newRange(img);
  const s = m.shape;
  for (let f = 0; f < img.faces; f++)
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) {
        const d = localDir(img, f, x, y);
        const lat = Math.asin(d[2]) / DEG;
        const lon = Math.atan2(d[1], d[0]) / DEG;
        const inLon = s.lonMin <= s.lonMax ? lon >= s.lonMin && lon <= s.lonMax : lon >= s.lonMin || lon <= s.lonMax;
        if (lat >= s.latMin && lat <= s.latMax && inLon) r[f]![y * img.w + x] = 1;
      }
  return r;
}
const count = (r: Range): number => r.reduce((n, a) => n + a.reduce((m, v) => m + v, 0), 0);
/** 面の中で縁から e 画素内を除いた範囲(2 画素の余裕。面・画像の端は外とみなす)。 */
function erode(img: Img, r: Range, e: number): Range {
  const out = newRange(img);
  for (let f = 0; f < img.faces; f++)
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) {
        let ok = true;
        for (let dy = -e; dy <= e && ok; dy++)
          for (let dx = -e; dx <= e; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h || r[f]![yy * img.w + xx] === 0) {
              ok = false;
              break;
            }
          }
        if (ok) out[f]![y * img.w + x] = 1;
      }
  return out;
}
const unionRange = (img: Img, rs: Range[]): Range => {
  const o = newRange(img);
  for (const r of rs) r.forEach((a, f) => a.forEach((v, i) => (o[f]![i] = (o[f]![i]! | v) as number)));
  return o;
};
/** 位置 (f, x, y) が、期待範囲の画素から視角で 16 画素分(0.703° × 16)以内か。広げる処理を面の継ぎ目をまたいで方向で行う。 */
function makeNear(img: Img, r: Range): (f: number, x: number, y: number) => boolean {
  const cosLim = Math.cos(16 * (img.format === 'equirect' ? 360 / img.w : 90 / img.w) * DEG);
  const dirs: V3[] = [];
  for (let f = 0; f < img.faces; f++) for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (r[f]![y * img.w + x] === 1) dirs.push(localDir(img, f, x, y));
  // 2 画素おきに間引く(16 画素の余裕に比べて十分細かい)
  const thin = dirs.filter((_, i) => i % 3 === 0);
  return (f, x, y) => {
    const d = localDir(img, f, x, y);
    for (const e of thin) if (d[0] * e[0] + d[1] * e[1] + d[2] * e[2] >= cosLim) return true;
    return false;
  };
}
/** 判定 D(§2.7): 期待範囲を 16 画素広げた外で差 32 以上が 0 個、差 24〜31 はタイルごとに 16 個以下(ここでは全体で 16 × タイル数以下)。 */
function judgeD(a: Img, b: Img, ranges: Range[], label: string): { ok: boolean; outBig: number; outSmall: number } {
  const near = makeNear(a, unionRange(a, ranges));
  let big = 0;
  let small = 0;
  for (let f = 0; f < a.faces; f++)
    for (let y = 0; y < a.h; y++)
      for (let x = 0; x < a.w; x++) {
        const d = maxDiff(px(a, f, x, y), px(b, f, x, y));
        if (d < 24) continue;
        if (near(f, x, y)) continue;
        if (d >= 32) big++;
        else small++;
      }
  const tiles = a.faces * 32;
  const ok = big === 0 && small <= 16 * tiles;
  check(`判定 D(${label}: 期待範囲の 16 画素外の差 ≥32 が 0、24〜31 が ${16 * tiles} 以下)`, ok, `≥32: ${big}、24〜31: ${small}`);
  return { ok, outBig: big, outSmall: small };
}

// ---------- 点群 ----------
interface Pt {
  site: V3;
  rgb: V3;
}
function readCloud(files: Record<string, Uint8Array>, folder: string, tf: Tf): Pt[] {
  const meta = JSON.parse(Buffer.from(files[`${folder}/cloud/metadata.json`]!).toString());
  const hier = Buffer.from(files[`${folder}/cloud/hierarchy.bin`]!);
  const oct = Buffer.from(files[`${folder}/cloud/octree.bin`]!);
  const max = meta.attributes.find((a: { name: string }) => a.name === 'rgb').max[0] as number;
  const div = max > 255 ? 256 : 1;
  const pts: Pt[] = [];
  const queue: number[] = [0];
  let rec = 0;
  while (queue.length > 0) {
    queue.shift();
    const o = rec * 22;
    rec++;
    const type = hier.readUInt8(o);
    const mask = hier.readUInt8(o + 1);
    const n = hier.readUInt32LE(o + 2);
    const off = Number(hier.readBigUInt64LE(o + 6));
    const size = Number(hier.readBigUInt64LE(o + 14));
    if (type !== 2 && n > 0) {
      const raw = brotliDecompressSync(oct.subarray(off, off + size));
      for (let i = 0; i < n; i++) {
        const p = naiveDecodePosition(raw, i * 16);
        const c = naiveDecodeColor(raw, n * 16 + i * 8);
        const ds: V3 = [p[0] * meta.scale[0] + meta.offset[0], p[1] * meta.scale[1] + meta.offset[1], p[2] * meta.scale[2] + meta.offset[2]];
        pts.push({ site: applyTf(tf, ds), rgb: [Math.round(c[0] / div), Math.round(c[1] / div), Math.round(c[2] / div)] });
      }
    }
    for (let bit = 0; bit < 8; bit++) if ((mask & (1 << bit)) !== 0) queue.push(0);
  }
  return pts;
}
const ptKey = (p: Pt): string => `${p.site.map((v) => v.toFixed(3)).join(',')}|${p.rgb.join(',')}`;
interface Env {
  dir: string;
  src: Record<string, Uint8Array>;
  transforms: Record<string, Tf>;
  formats: Record<string, string>;
}
const folders = (env: Env): string[] => Object.keys(env.transforms);
function loadZip(path: string): Record<string, Uint8Array> {
  return unzipSync(new Uint8Array(readFileSync(path)));
}
function setup(st: string, sub: string | null, fixture: { bytes: Buffer; transforms: Record<string, Tf>; formats: Record<string, string> }, name = 'site.bundle'): Env {
  const dir = join(WORK, st, ...(sub === null ? [] : [sub]));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), fixture.bytes);
  return { dir, src: unzipSync(new Uint8Array(fixture.bytes)), transforms: fixture.transforms, formats: fixture.formats };
}
interface Inspect {
  datasets: { folder: string; panoramas: { index: number; name: string; position: V3; orientation: Q }[] }[];
}
function inspect(env: Env, name = 'site.bundle'): Inspect {
  return JSON.parse(cli(env.dir, ['inspect', name, '--json']).out) as Inspect;
}
function initProject(env: Env, name = 'site.bundle'): Record<string, unknown> {
  const r = cli(env.dir, ['init', name]);
  if (r.code !== 0) throw new Error('init 失敗: ' + r.err);
  return JSON.parse(readFileSync(join(env.dir, name.replace(/\.[^.]+$/, '') + '.mask.json'), 'utf8'));
}
const writeProject = (env: Env, file: string, p: unknown): void => writeFileSync(join(env.dir, file), JSON.stringify(p, null, 2) + '\n');

// §2.5 の標準形
interface Std {
  P: Pano;
  P2: Pano;
  folder: string;
  format: 'equirect' | 'cubemap';
  VA: Vol;
  VB: Vol;
  VC: Vol;
  M1: Record<string, unknown>;
  M2: Record<string, unknown>;
  perp: P2;
  uPP: P2;
}
function standard(env: Env, folder: string, ia = 0, ib = 1): Std {
  const ins = inspect(env);
  const ds = ins.datasets.find((d) => d.folder === folder)!;
  const pa = ds.panoramas[ia]!;
  const pb = ds.panoramas[ib]!;
  const P: Pano = { pos: pa.position, quat: pa.orientation };
  const P2: Pano = { pos: pb.position, quat: pb.orientation };
  const dx = P2.pos[0] - P.pos[0];
  const dy = P2.pos[1] - P.pos[1];
  const L = Math.hypot(dx, dy);
  const uPP: P2 = [dx / L, dy / L];
  const perp: P2 = [-uPP[1], uPP[0]];
  const zB = P.pos[2] - 3.0;
  const zT = P.pos[2] + 0.5;
  const procs = (pc: string, pano: string): { pointCloud: Record<string, unknown>; panorama: Record<string, unknown> } => ({ pointCloud: { method: pc }, panorama: { method: pano } });
  const VA: Vol = {
    id: 'VA',
    name: 'VA',
    shape: { type: 'rect', center: [P.pos[0] + 1.5 * perp[0], P.pos[1] + 1.5 * perp[1]], width: 1.0, depth: 1.0, rotationDeg: 30 },
    zBottom: zB,
    zTop: zT,
    ...procs('cut', 'gaussian'),
  };
  const pent: P2[] = [0, 1, 2, 3, 4].map((k) => [(P.pos[0] + P2.pos[0]) / 2 + 0.6 * Math.cos((90 + 72 * k) * DEG), (P.pos[1] + P2.pos[1]) / 2 + 0.6 * Math.sin((90 + 72 * k) * DEG)] as P2);
  const VB: Vol = { id: 'VB', name: 'VB', shape: { type: 'polygon', points: pent }, zBottom: zB, zTop: zT, ...procs('fill', 'gaussian') };
  VB.pointCloud = { method: 'fill', fillColor: 'average' };
  const VC: Vol = {
    id: 'VC',
    name: 'VC',
    shape: { type: 'rect', center: [P.pos[0] - 1.5 * perp[0], P.pos[1] - 1.5 * perp[1]], width: 1.0, depth: 1.0, rotationDeg: 0 },
    zBottom: zB,
    zTop: zT,
    pointCloud: { method: 'fill', fillColor: 'average' },
    panorama: { method: 'none' },
  };
  const M1 = { id: 'M1', target: { dataset: folder, index: ia }, shape: { type: 'rect', latMin: 20, latMax: 40, lonMin: 170, lonMax: -170 }, panorama: { method: 'gaussian' } };
  const M2 = { id: 'M2', target: { dataset: folder, index: ib }, shape: { type: 'polygon', points: [[20, 30], [40, 35], [35, 60], [20, 55]] }, panorama: { method: 'gaussian' } };
  return { P, P2, folder, format: env.formats[folder] as 'equirect' | 'cubemap', VA, VB, VC, M1, M2, perp, uPP };
}
const hex = (s: string): V3 => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];

/** CLI で書き出す。 */
function exportRun(env: Env, project: string, out: string, extra: string[] = []): { code: number; out: string; err: string; report: any } {
  const r = cli(env.dir, ['export', 'site.bundle', '--project', project, '-o', out, ...extra]);
  const rep = join(env.dir, out.replace(/\.[^.]+$/, '') + '.report.json');
  return { ...r, report: existsSync(rep) ? JSON.parse(readFileSync(rep, 'utf8')) : null };
}
async function topOf(files: Record<string, Uint8Array>, folder: string, name: string, format: 'equirect' | 'cubemap'): Promise<Img> {
  return topImage(files[`${folder}/pano/${name}.nvr`]!, format);
}
/** 点群の内外分け: 外の点は (位置, 色) の集合が元と一致、中の点は色が want。 */
function judgePoints(env: Env, outFiles: Record<string, Uint8Array>, vols: Vol[], wants: Map<string, V3 | 'cut' | 'average'>, label: string): void {
  let inCount = 0;
  let inBad = 0;
  const avgSeen = new Map<string, Set<string>>();
  const badBy = new Map<string, number>();
  const outOrig: string[] = [];
  const outNew: string[] = [];
  for (const f of folders(env)) {
    const tf = env.transforms[f]!;
    const a = readCloud(env.src, f, tf);
    const b = readCloud(outFiles, f, tf);
    const bKeys = new Set(b.map(ptKey));
    const bySite = new Map(b.map((p) => [p.site.map((v) => v.toFixed(3)).join(','), p]));
    for (const p of a) {
      let owner: Vol | null = null;
      let skip = false;
      for (const v of vols) {
        const r = insideVol(v, p.site, volPoly(v));
        if (r === null) skip = true;
        else if (r) owner = v;
      }
      if (skip && owner === null) continue;
      if (owner === null) outOrig.push(ptKey(p));
      else {
        inCount++;
        const w = wants.get(owner.id)!;
        const got = bySite.get(p.site.map((v) => v.toFixed(3)).join(','));
        if (w === 'cut') {
          if (got !== undefined) {
            inBad++;
            badBy.set(owner.id, (badBy.get(owner.id) ?? 0) + 1);
          }
        } else if (w === 'average') {
          if (got === undefined) {
            inBad++;
            badBy.set(owner.id, (badBy.get(owner.id) ?? 0) + 1);
            if (badBy.get(owner.id)! <= 2) log(`    例: ${owner.id} ${p.site.join(',')} 元 ${p.rgb.join(',')} → 消えた`);
          } else {
            const set = avgSeen.get(owner.id) ?? new Set<string>();
            set.add(got.rgb.join(','));
            avgSeen.set(owner.id, set);
          }
        } else if (got === undefined || maxDiff(got.rgb, w) > 0) {
          inBad++;
          badBy.set(owner.id, (badBy.get(owner.id) ?? 0) + 1);
          if (badBy.get(owner.id)! <= 2) log(`    例: ${owner.id} ${p.site.join(',')} 元 ${p.rgb.join(',')} → ${got === undefined ? '消えた' : got.rgb.join(',')}`);
        }
      }
    }
    void bKeys;
    for (const p of b) {
      let inside = false;
      for (const v of vols) if (insideVol(v, p.site, volPoly(v)) !== false) inside = true;
      if (!inside) outNew.push(ptKey(p));
    }
  }
  const sa = new Set(outOrig);
  const sb = new Set(outNew);
  let missing = 0;
  let extra = 0;
  for (const k of sa) if (!sb.has(k)) missing++;
  for (const k of sb) if (!sa.has(k)) extra++;
  for (const [id, set] of avgSeen) check(`${label}: ${id}(平均色)の中の点が全部 1 色`, set.size === 1, [...set].join(' / '));
  check(`${label}: 中の点 ${inCount} 点が期待どおり(外れ ${inBad}。${[...badBy].map(([k, v]) => `${k}:${v}`).join(' ')})`, inCount > 0 && inBad === 0);
  check(`${label}: 外の点の (位置, 色) の集合が元と一致(元 ${sa.size}・出力 ${sb.size}・欠け ${missing}・余り ${extra})`, missing === 0 && extra === 0);
}

// =============================================================================
async function st68(): Promise<void> {
  const env = setup('ST-68', null, await makeVlx());
  const s = standard(env, 'v0');
  const proj = initProject(env) as any;
  const VA = { ...s.VA, pointCloud: { method: 'cut' }, panorama: { method: 'fill', fillColor: '#1f2a44' } };
  const VB = { ...s.VB, pointCloud: { method: 'fill', fillColor: '#123456' } };
  const VC = { ...s.VC, panorama: { method: 'fill', fillColor: 'average' } };
  const M1 = { ...s.M1, panorama: { method: 'fill', fillColor: '#ffffff' } };
  proj.volumes = [VA, VB, VC];
  proj.masks2d = [M1];
  writeProject(env, 'site.mask.json', proj);
  const r = exportRun(env, 'site.mask.json', 'cli.bundle');
  check('export の終了コード 0', r.code === 0, `code=${r.code} ${r.err.slice(0, 120)}`);
  const out = loadZip(join(env.dir, 'cli.bundle'));
  const a = await topOf(env.src, 'v0', '00000', 'cubemap');
  const b = await topOf(out, 'v0', '00000', 'cubemap');
  const rVA = erode(a, volRange(a, s.P, VA as Vol), 2);
  const rVC = erode(a, volRange(a, s.P, VC as Vol), 2);
  const rM1 = erode(a, maskRange(a, M1 as never), 2);
  log(`  期待範囲(縁 2 画素を除く)の画素数: VA ${count(rVA)}・VC ${count(rVC)}・M1 ${count(rM1)}`);
  const frac = (rg: Range, want: V3, tol: number): { n: number; ok: number } => {
    let n = 0;
    let ok = 0;
    rg.forEach((arr, f) => arr.forEach((v, i) => {
      if (v === 1) {
        n++;
        if (maxDiff(px(b, f, i % b.w, Math.floor(i / b.w)), want) <= tol) ok++;
      }
    }));
    return { n, ok };
  };
  const fa = frac(rVA, [31, 42, 68], 12);
  check('VA の範囲の画素が (31,42,68) ±12', fa.n > 100 && fa.ok / fa.n >= 0.99, `${fa.ok}/${fa.n}`);
  const fm = frac(rM1, [255, 255, 255], 12);
  check('M1 の範囲の画素が (255,255,255) ±12', fm.n > 100 && fm.ok / fm.n >= 0.99, `${fm.ok}/${fm.n}`);
  // VC: 1 色、元の画素の平均と ±3
  let sum: V3 = [0, 0, 0];
  let n = 0;
  rVC.forEach((arr, f) => arr.forEach((v, i) => {
    if (v === 1) {
      const p = px(a, f, i % a.w, Math.floor(i / a.w));
      sum = [sum[0] + p[0], sum[1] + p[1], sum[2] + p[2]];
      n++;
    }
  }));
  const avg: V3 = [sum[0] / n, sum[1] / n, sum[2] / n];
  const c0 = (() => {
    for (let f = 0; f < b.faces; f++) for (let i = 0; i < rVC[f]!.length; i++) if (rVC[f]![i] === 1) return px(b, f, i % b.w, Math.floor(i / b.w));
    return [0, 0, 0] as V3;
  })();
  const fc = frac(rVC, c0, 12);
  check('VC の範囲の画素が 1 色(各色 12 以内)', n > 100 && fc.ok / fc.n >= 0.99, `${fc.ok}/${fc.n}、色 (${c0.join(',')})`);
  check('VC の色が元の画素の平均と各色 3 以内', maxDiff(c0, avg.map(Math.round) as V3) <= 3, `平均 (${avg.map((v) => v.toFixed(1)).join(',')})`);
  judgeD(a, b, [volRange(a, s.P, VA as Vol), volRange(a, s.P, VB as Vol), volRange(a, s.P, VC as Vol), maskRange(a, M1 as never)], 'P の最上段');
  // 点群: VB の中は (18,52,86)
  judgePoints(env, out, [VA as Vol, VB as Vol, VC as Vol], new Map<string, V3 | 'cut' | 'average'>([['VA', 'cut'], ['VB', [18, 52, 86] as V3], ['VC', 'average']]), '点群');
  // レポート
  const rep = r.report;
  const vb = rep?.volumes?.find((v: any) => v.id === 'VB');
  check('レポート: VB の点群で塗った色が (18,52,86)', JSON.stringify(vb?.pointCloud?.fillColor ?? vb?.paintedColor ?? vb?.cloudFillColor) === '[18,52,86]' || JSON.stringify(vb).includes('[18,52,86]') || JSON.stringify(vb).includes('"r":18'), JSON.stringify(vb)?.slice(0, 300));
  const pr = JSON.stringify(rep?.panoramas?.find((p: any) => p.dataset === 'v0' && (p.index === 0 || p.name === '00000')) ?? rep?.panoramas?.[0]);
  check('レポート: P に VA の (31,42,68)・2D マスクの (255,255,255)・VC の求めた色が載る', pr.includes('31,42,68') && pr.includes('255,255,255') && pr.includes(`${c0[0]},${c0[1]},${c0[2]}`), pr.slice(0, 400));
}


/** §2.5 の VV(垂直)。 */
function vertical(s: Std): Vol {
  const o: P2 = [s.P.pos[0] - 2.0 * s.uPP[0], s.P.pos[1] - 2.0 * s.uPP[1]];
  const h = Math.atan2(s.uPP[1], s.uPP[0]) / DEG + 90;
  return {
    id: 'VV',
    name: 'VV',
    orientation: 'vertical',
    plane: { origin: o, headingDeg: h },
    shape: { type: 'rect', center: [0, s.P.pos[2] - 1.0], width: 1.2, depth: 1.6, rotationDeg: 0 },
    zBottom: -0.2,
    zTop: 0.2,
    pointCloud: { method: 'fill', fillColor: '#1f2a44' },
    panorama: { method: 'gaussian' },
  };
}
/** §2.5 の VF(自由)。 */
function free(s: Std): Vol {
  const o: V3 = [s.P.pos[0] - 2.0 * s.uPP[0], s.P.pos[1] - 2.0 * s.uPP[1], s.P.pos[2] - 1.0];
  const w: V3 = [Math.cos(30 * DEG) * s.uPP[0], Math.cos(30 * DEG) * s.uPP[1], Math.sin(30 * DEG)];
  const un = Math.hypot(w[0], w[1]);
  const u: V3 = [-w[1] / un, w[0] / un, 0];
  return {
    id: 'VF',
    name: 'VF',
    orientation: 'free',
    plane: { origin: o, u, w },
    shape: { type: 'rect', center: [0, 0], width: 1.2, depth: 1.6, rotationDeg: 0 },
    zBottom: -0.2,
    zTop: 0.2,
    pointCloud: { method: 'fill', fillColor: '#1f2a44' },
    panorama: { method: 'gaussian' },
  };
}

/** ST-77・ST-104 の共通: 1 つのボリュームを書き出し、写るパノラマと中の点群に処理が当たり、外が変わらないことを見る。 */
async function oneVolume(st: string, sub: string | null, fixture: Awaited<ReturnType<typeof makeM6>>, folder: string, build: (s: Std) => Vol, orientation: string): Promise<void> {
  const env = setup(st, sub, fixture);
  const s = standard(env, folder);
  const v = build(s);
  const proj = initProject(env) as any;
  proj.volumes = [v];
  writeProject(env, 'site.mask.json', proj);
  const r = exportRun(env, 'site.mask.json', 'cli.bundle');
  check('export の終了コード 0', r.code === 0, `code=${r.code} ${r.err.slice(0, 120)}`);
  const rv = r.report?.volumes?.find((x: any) => x.id === v.id);
  check(`レポートの volumes の ${v.id} の向きが ${orientation}`, rv?.orientation === orientation, JSON.stringify(rv)?.slice(0, 200));
  const rp = r.report?.panoramas?.find((p: any) => p.dataset === folder && p.index === 0);
  check('レポートの panoramas に P が当たったパノラマとして載り、ボリューム VV/VF が当たっている', (rp?.volumes ?? []).includes(v.id), JSON.stringify(rp)?.slice(0, 160));
  const out = loadZip(join(env.dir, 'cli.bundle'));
  judgePoints(env, out, [v], new Map([[v.id, hex('#1f2a44')]]), '点群');
  const fmt = s.format;
  const a = await topOf(env.src, folder, '00000', fmt);
  const b = await topOf(out, folder, '00000', fmt);
  const range = volRange(a, s.P, v);
  const inner = erode(a, range, 2);
  let diffIn = 0;
  inner.forEach((arr, f) => arr.forEach((val, i) => {
    if (val === 1 && maxDiff(px(a, f, i % a.w, Math.floor(i / a.w)), px(b, f, i % a.w, Math.floor(i / a.w))) >= 24) diffIn++;
  }));
  check(`P の最上段: 期待範囲の中(縁 2 画素を除く ${count(inner)} 画素)に差の画素が 1 個以上(ぼかしが当たる)`, diffIn >= 1, `${diffIn}`);
  judgeD(a, b, [range], 'P の最上段');
}
const st77 = async (): Promise<void> => {
  log('-- m6(正距円筒・変換が恒等でない)');
  await oneVolume('ST-77', 'm6', await makeM6(), 'd0', vertical, 'vertical');
  log('-- vlx(キューブ)');
  await oneVolume('ST-77', 'vlx', await makeVlx(), 'v0', vertical, 'vertical');
};
const st104 = async (): Promise<void> => {
  log('-- m6');
  await oneVolume('ST-104', null, await makeM6(), 'd0', free, 'free');
};

async function st109(): Promise<void> {
  const env = setup('ST-109', null, await makeVlx());
  const s = standard(env, 'v0');
  const proj = initProject(env) as any;
  proj.masks2d = [s.M1, s.M2];
  writeProject(env, 'base.mask.json', proj);
  const named = JSON.parse(JSON.stringify(proj));
  named.masks2d[0].name = '文書 A';
  writeProject(env, 'named.mask.json', named);
  const rb = exportRun(env, 'base.mask.json', 'base.bundle');
  const rn = exportRun(env, 'named.mask.json', 'named.bundle');
  check('どちらも終了コード 0', rb.code === 0 && rn.code === 0, `${rb.code}/${rn.code}`);
  const m1 = rn.report?.masks2d?.find((m: any) => m.id === 'M1');
  check('named のレポートの masks2d の M1 に名前「文書 A」が載る', m1?.name === '文書 A', JSON.stringify(m1));
  const m1b = rb.report?.masks2d?.find((m: any) => m.id === 'M1');
  check('base のレポートの M1 に名前が載らない', m1b?.name === undefined || m1b?.name === null, JSON.stringify(m1b));
  const A = loadZip(join(env.dir, 'base.bundle'));
  const B = loadZip(join(env.dir, 'named.bundle'));
  const na = Object.keys(A);
  const nb = Object.keys(B);
  const mism = na.filter((k, i) => nb[i] !== k || sha(A[k]!) !== sha(B[k]!));
  check(`照合 A: エントリ名の列(順序込み ${na.length} 件)と各エントリの SHA-256 が一致(不一致 ${mism.length} 件)`, na.length === nb.length && mism.length === 0, mism.join(','));
  const tiles = (r: any): string => JSON.stringify(r.report.panoramas.map((p: any) => [p.dataset, p.index, p.tiles]));
  check('2 つのレポートの変えたタイルの一覧が一致', tiles(rb) === tiles(rn));
}

async function st111(): Promise<void> {
  for (const [sub, fixture, folder] of [['m6', await makeM6(), 'd0'], ['vlx', await makeVlx(), 'v0']] as const) {
    log(`-- ${sub}`);
    const env = setup('ST-111', sub, fixture);
    const s = standard(env, folder);
    const proj = initProject(env) as any;
    const VA = { ...s.VA, pointCloud: { method: 'cut' }, panorama: { method: 'fill', fillColor: 'secret' } };
    const M1 = { ...s.M1, panorama: { method: 'fill', fillColor: 'secret' } };
    proj.volumes = [VA];
    proj.masks2d = [M1];
    writeProject(env, 'site.mask.json', proj);
    const r = exportRun(env, 'site.mask.json', 'cli.bundle');
    check('export の終了コード 0', r.code === 0, `code=${r.code} ${r.err.slice(0, 120)}`);
    check('レポートの masks2d の M1 と volumes の VA の panorama の fillColor が secret', r.report?.masks2d?.find((m: any) => m.id === 'M1')?.panorama?.fillColor === 'secret' && r.report?.volumes?.find((v: any) => v.id === 'VA')?.panorama?.fillColor === 'secret', '');
    const out = loadZip(join(env.dir, 'cli.bundle'));
    const a = await topOf(env.src, folder, '00000', s.format);
    const b = await topOf(out, folder, '00000', s.format);
    const rVA = volRange(a, s.P, VA as Vol);
    const rM1 = maskRange(a, M1 as never);
    // 製品の SECRET_CELL_MIN_PX(12 画素)は設計書に無いが、合成の画像は小さく(最上段 W = 512・面 128)5° が 12 画素より小さいので、実際の格子は 12 画素になる。
    const ppd = s.format === 'equirect' ? b.w / 360 : (b.w / 2) * (Math.PI / 180);
    const cell = Math.max(12, Math.round(5 * ppd));
    log(`  格子の 1 マス: 5° = ${(5 * ppd).toFixed(2)} 画素 → 12 画素以上にそろえた ${cell} 画素`);
    const sig = new Map<string, number>();
    let cells = 0;
    for (const [name, rg] of [['VA', rVA], ['M1', rM1]] as const) {
      const inner = erode(a, rg, 2);
      let white = 0;
      let red = 0;
      let line = 0;
      let other = 0;
      let n = 0;
      inner.forEach((arr, f) => arr.forEach((val, i) => {
        if (val !== 1) return;
        const p = px(b, f, i % b.w, Math.floor(i / b.w));
        n++;
        if (Math.min(...p) >= 240) white++;
        else if (p[0] - Math.max(p[1], p[2]) >= 60) red++;
        else if (p[0] - Math.max(p[1], p[2]) >= 8) line++;
        else other++;
      }));
      check(`${name} の内側 ${n} 画素: 白 ${white}・赤 ${red}・赤の系統(淡い・くすんだ赤。jpeg の色の間引きによる)${line}・その他 ${other}(その他 2 % 以下、赤 5 % 以上、白 5 % 以上)`, n > 100 && other / n <= 0.02 && red / n >= 0.05 && white / n >= 0.05, '');
      let own = 0;
      for (let f = 0; f < b.faces; f++) {
        for (let cy = 0; (cy + 1) * cell <= b.h; cy++)
          for (let cx = 0; (cx + 1) * cell <= b.w; cx++) {
            let all = true;
            let bits = '';
            for (let sy = 0; sy < 4 && all; sy++)
              for (let sx = 0; sx < 4; sx++) {
                const x = Math.floor((cx + (sx + 0.5) / 4) * cell);
                const y = Math.floor((cy + (sy + 0.5) / 4) * cell);
                if (inner[f]![y * b.w + x] !== 1) {
                  all = false;
                  break;
                }
                const p = px(b, f, x, y);
                bits += p[0] - Math.max(p[1], p[2]) >= 60 ? '1' : '0';
              }
            if (!all) continue;
            // 格子のマスが丸ごと範囲に入るものだけ(マスの 4 隅も内側)
            const corners: [number, number][] = [[cx * cell, cy * cell], [(cx + 1) * cell - 1, cy * cell], [cx * cell, (cy + 1) * cell - 1], [(cx + 1) * cell - 1, (cy + 1) * cell - 1]];
            if (corners.some(([x, y]) => inner[f]![Math.floor(y) * b.w + Math.floor(x)] !== 1)) continue;
            cells++;
            own++;
            sig.set(bits, (sig.get(bits) ?? 0) + 1);
          }
      }
      log(`  ${name}: 丸ごと内側に入る格子のマス ${own} 個`);
    }
    {
      const top = [...sig.entries()].sort((x, y) => y[1] - x[1])[0];
      let similar = 0;
      for (const [k, c] of sig) if (top !== undefined && [...k].filter((ch, i) => ch !== top[0][i]).length <= 3) similar += c;
      check(`格子のマス ${cells} 個のうち同じ模様 ${similar} 個(80 % 以上。VA と M1 を合わせて数える)`, cells >= 4 && similar / cells >= 0.8, top === undefined ? '' : `最頻の模様 ${top[0]}`);
    }
    if (process.env.DUMP) for (let f = 0; f < b.faces; f++) await sharp(b.data[f]!, { raw: { width: b.w, height: b.h, channels: 3 } }).png().toFile(join(env.dir, `top-f${f}.png`));
    judgeD(a, b, [rVA, rM1], 'P の最上段');
  }
}

async function st100(): Promise<void> {
  const env = setup('ST-100', null, await makeVlx());
  const s = standard(env, 'v0');
  const proj = initProject(env) as any;
  const M1 = { ...s.M1, panorama: { method: 'mosaic', strengthDeg: 3.0 } };
  const M2 = { id: 'M2', target: { dataset: 'v0', index: 0 }, shape: { type: 'rect', latMin: 20, latMax: 40, lonMin: 30, lonMax: 60 }, panorama: { method: 'fill', fillColor: '#1f2a44' } };
  proj.masks2d = [M1, M2];
  writeProject(env, 'v3.mask.json', proj);
  const m3 = JSON.parse(JSON.stringify(proj));
  m3.masks2d = [{ ...M1, panorama: { method: 'mosaic', strengthDeg: 3.0 } }, { ...M2, panorama: { method: 'mosaic', strengthDeg: 3.0 } }];
  writeProject(env, 'm3.mask.json', m3);
  const v2 = JSON.parse(JSON.stringify(m3));
  v2.version = 2;
  for (const m of v2.masks2d) delete m.panorama;
  v2.export = { panorama: { method: 'mosaic', strengthDeg: 3.0 } };
  writeProject(env, 'v2.mask.json', v2);
  const r = exportRun(env, 'v3.mask.json', 'out.bundle');
  check('v3 の export の終了コード 0', r.code === 0, `code=${r.code} ${r.err.slice(0, 160)}`);
  const rm1 = r.report?.masks2d?.find((m: any) => m.id === 'M1');
  const rm2 = r.report?.masks2d?.find((m: any) => m.id === 'M2');
  check('レポートの masks2d[] の M1 が mosaic・3.0、M2 が fill・#1f2a44', rm1?.panorama?.method === 'mosaic' && rm1?.panorama?.strengthDeg === 3 && rm2?.panorama?.method === 'fill' && rm2?.panorama?.fillColor === '#1f2a44', JSON.stringify([rm1, rm2]).slice(0, 300));
  const fills = r.report?.fills ?? r.report?.panoramas?.[0]?.fills;
  check('fills が M2 の 1 組だけ', Array.isArray(fills) && fills.length === 1, JSON.stringify(fills)?.slice(0, 200) + ' (キー: ' + Object.keys(r.report ?? {}).join(',') + ')');
  const out = loadZip(join(env.dir, 'out.bundle'));
  const a = await topOf(env.src, 'v0', '00000', 'cubemap');
  const b = await topOf(out, 'v0', '00000', 'cubemap');
  const rM1 = maskRange(a, M1 as never);
  const rM2 = maskRange(a, M2 as never);
  const in2 = erode(a, rM2, 2);
  let n2 = 0;
  let ok2 = 0;
  in2.forEach((arr, f) => arr.forEach((val, i) => {
    if (val === 1) {
      n2++;
      if (maxDiff(px(b, f, i % b.w, Math.floor(i / b.w)), [31, 42, 68]) <= 12) ok2++;
    }
  }));
  check('M2 の内側(縁 2 画素を除く)の画素が (31,42,68) と各色 12 以内', n2 > 100 && ok2 === n2, `${ok2}/${n2}`);
  // M1: モザイクのマスごとの標準偏差
  const in1 = erode(a, rM1, 2);
  const cell = Math.max(1, Math.round(3.0 * ((b.w / 2) * (Math.PI / 180)))); // 製品は整数の画素に丸める(3.35 → 3)
  let cellsAll = 0;
  let cellsFlat = 0;
  let origFlat = 0;
  for (let f = 0; f < b.faces; f++)
    for (let cy = 0; (cy + 1) * cell <= b.h; cy++)
      for (let cx = 0; (cx + 1) * cell <= b.w; cx++) {
        const x0 = Math.ceil(cx * cell);
        const x1 = Math.floor((cx + 1) * cell) - 1;
        const y0 = Math.ceil(cy * cell);
        const y1 = Math.floor((cy + 1) * cell) - 1;
        // マスの画素の全部が内側に入るマスだけ
        let all = true;
        for (let y = Math.floor(cy * cell); y <= Math.min(b.h - 1, Math.ceil((cy + 1) * cell) - 1) && all; y++)
          for (let x = Math.floor(cx * cell); x <= Math.min(b.w - 1, Math.ceil((cx + 1) * cell) - 1); x++) if (in1[f]![y * b.w + x] !== 1) { all = false; break; }
        if (!all) continue;
        cellsAll++;
        const sd = (img: Img): number => {
          let worst = 0;
          for (let ch = 0; ch < 3; ch++) {
            let sum = 0;
            let sq = 0;
            let n = 0;
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = px(img, f, x, y)[ch]!; sum += v; sq += v * v; n++; }
            const mean = sum / n;
            worst = Math.max(worst, Math.sqrt(Math.max(0, sq / n - mean * mean)));
          }
          return worst;
        };
        if (sd(b) <= 4) cellsFlat++;
        else log(`    平らでないマス: 面 ${f}・x ${x0}〜${x1}・y ${y0}〜${y1}・標準偏差 ${sd(b).toFixed(1)}`);
        if (sd(a) <= 4) origFlat++;
      }
  check(`M1 の内側に丸ごと入る ${cellsAll} マスのうち各色の標準偏差 4 以下が 99 % 以上(元は ${origFlat} マス)`, cellsAll >= 4 && cellsFlat / cellsAll >= 0.99 && origFlat === 0, `${cellsFlat}/${cellsAll}`);
  if (process.env.DUMP) for (let f = 0; f < b.faces; f++) await sharp(b.data[f]!, { raw: { width: b.w, height: b.h, channels: 3 } }).png().toFile(join(env.dir, `top-f${f}.png`));
  judgeD(a, b, [rM1, rM2], 'P の最上段');
  const q3 = exportRun(env, 'm3.mask.json', 'm3.bundle');
  const q2 = exportRun(env, 'v2.mask.json', 'v2.bundle');
  check('m3・v2 の export の終了コード 0', q3.code === 0 && q2.code === 0, `${q3.code}/${q2.code} ${q2.err.slice(0, 160)}`);
  const h3 = sha(readFileSync(join(env.dir, 'm3.bundle')));
  const h2 = sha(readFileSync(join(env.dir, 'v2.bundle')));
  check('v2 と m3 の出力の SHA-256 が一致', h2 === h3, `${h2.slice(0, 12)} / ${h3.slice(0, 12)}`);
  const w2 = JSON.stringify(q2.report?.warnings ?? []);
  const w3 = JSON.stringify(q3.report?.warnings ?? []);
  check('v2 の警告にだけ前の版を読み替えた旨(2D マスク 2)が出る', w2 !== w3 && JSON.parse(w2).some((w: any) => w.code === 'PROJECT_LEGACY_MIGRATED' && w.params?.masks2d === 2) && w3 === '[]', `v2 の警告: ${w2.slice(0, 200)} / m3 の警告: ${w3.slice(0, 80)}`);
  const stderrLine = q2.err.split('\n').filter((l) => /読み替/.test(l)).join(' | ');
  check('v2 の標準エラー出力に前の版を読み替えた旨(2 個の Panoマスク)が出て、m3 の標準エラー出力には出ない', /2 個の Panoマスク/.test(q2.err) && !/読み替/.test(q3.err) && !/読み替/.test(q2.out), stderrLine);
}

async function st123(): Promise<void> {
  const env = setup('ST-123', null, await makeNvdBundle(), 'n.nvd');
  const before = { sha: sha(readFileSync(join(env.dir, 'n.nvd'))), size: statSync(join(env.dir, 'n.nvd')).size, mtime: statSync(join(env.dir, 'n.nvd')).mtimeMs };
  const ri = cli(env.dir, ['init', 'n.nvd']);
  const files = readdirSync(env.dir);
  check('init の終了コード 0・できたファイルの名前が n.mask.json', ri.code === 0 && files.includes('n.mask.json'), `${ri.code} ${files.join(',')}`);
  const proj = JSON.parse(readFileSync(join(env.dir, 'n.mask.json'), 'utf8')) as any;
  check('版 3・source がファイル名・バイト数・serial(dataset_uuid)で n.nvd と一致', proj.version === 3 && proj.source.fileName === 'n.nvd' && proj.source.size === before.size && proj.source.serial === NVD_UUID, JSON.stringify(proj.source));
  const ins = JSON.parse(cli(env.dir, ['inspect', 'n.nvd', '--json']).out);
  const pa = ins.datasets[0].panoramas[0];
  const P = { pos: pa.position as V3, quat: pa.orientation as Q };
  const VA: Vol = { id: 'VA', name: 'VA', shape: { type: 'rect', center: [P.pos[0], P.pos[1] + 1.5], width: 1.0, depth: 1.0, rotationDeg: 30 }, zBottom: P.pos[2] - 3, zTop: P.pos[2] + 0.5, pointCloud: { method: 'cut' }, panorama: { method: 'gaussian' } };
  proj.volumes = [VA];
  writeProject(env, 'n.mask.json', proj);
  const r = cli(env.dir, ['export', '--project', 'n.mask.json', '-o', 'cli.nvd']);
  check('export(bundle の引数を省略)の終了コード 0・cli.nvd と cli.report.json ができる', r.code === 0 && existsSync(join(env.dir, 'cli.nvd')) && existsSync(join(env.dir, 'cli.report.json')), `code=${r.code} ${r.err.slice(0, 200)} ${readdirSync(env.dir).join(',')}`);
  const o = Object.keys(loadZip(join(env.dir, 'cli.nvd'))).length;
  log(`  cli.nvd のエントリ数 ${o}(元 ${Object.keys(env.src).length})`);
  const other = JSON.parse(JSON.stringify(proj));
  other.source.serial = 'other-serial-999';
  writeProject(env, 'other.mask.json', other);
  const before2 = readdirSync(env.dir).sort().join(',');
  const ro = cli(env.dir, ['export', 'n.nvd', '--project', 'other.mask.json', '-o', 'other.nvd']);
  const after2 = readdirSync(env.dir).sort().join(',');
  const msg = ro.err + ro.out;
  check('other.mask.json: 終了コード 2・識別が合わない旨と理由(serial)が日本語で出る', ro.code === 2 && /serial/.test(msg) && /[ぁ-ん]/.test(msg), `code=${ro.code} ${msg.trim().slice(0, 200)}`);
  check('other.nvd も other.report.json もできず、ファイルの一覧が前と同じ(一時ファイルも残らない)', after2 === before2 && !after2.includes('other.nvd') && !after2.includes('other.report.json'), after2);
  const st = statSync(join(env.dir, 'n.nvd'));
  check('n.nvd の SHA-256・サイズ・更新時刻が記録と一致', sha(readFileSync(join(env.dir, 'n.nvd'))) === before.sha && st.size === before.size && st.mtimeMs === before.mtime, '');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
async function main(): Promise<void> {
  void [cpSync, readdirSync, statSync];
  const want = process.argv.slice(2);
  const all: [string, () => Promise<void>][] = [['ST-68', st68], ['ST-77', st77], ['ST-100', st100], ['ST-104', st104], ['ST-109', st109], ['ST-111', st111], ['ST-123', st123]];
  for (const [id, fn] of all) {
    if (want.length > 0 && !want.includes(id)) continue;
    currentFails = [];
    log(`\n=== ${id}`);
    try {
      await fn();
    } catch (e) {
      check('実行中の例外', false, String((e as Error).stack ?? e).slice(0, 400));
    }
    log(`--- ${id}: ${currentFails.length === 0 ? 'PASS' : 'FAIL(' + currentFails.length + ')'}`);
  }
  writeFileSync(join(import.meta.dirname, 'st-cli-synthetic-run.out.txt'), lines.join('\n') + '\n');
  // 各ケースの cleanup: 作業フォルダをフォルダごと消す(KEEP=1 なら残す)
  if (process.env.KEEP === undefined) for (const [id] of all) rmSync(join(WORK, id), { recursive: true, force: true });
}
