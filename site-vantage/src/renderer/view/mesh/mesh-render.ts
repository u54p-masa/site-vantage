// 画面外の描画先への 6 面の描画と面の番号の描画(詳細設計 §17.5.6、機能設計 §16.5.9)。WebGL を持つ(vitest の数えない対象)。
// 1,008 × 1,008 の描画先に、頂点の色と陰で描いた面(印は重ねない)と、面の番号 + 1 を RGBA の 32 ビットに入れた単色の面の番号の画像を描く。
// 桁落ちを避けるため、メッシュの行列からパノラマの位置を引いた局所で描く(カメラは原点)。1 面ごとに描画のフレームを 1 つ空ける。
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NoToneMapping,
  Scene,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';
import { MESH_FACE_PIXELS } from '../../../shared/mesh-grid.ts';
import { decodeFaceIds, encodeFaceId, makeFaceCamera, rgbaToRgbFlipped } from '../../mesh/mesh-faces.ts';
import { createSceneLights } from '../model3d/model3d-layer.ts';
import type { MeshLayer } from './mesh-layer.ts';

const S = MESH_FACE_PIXELS;
const FACES = 6;

/** 次の描画のフレームまで待つ。 */
const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

/** 面の番号の画像のジオメトリ(添字なし。描く面の頂点ごとに元の面の番号 + 1 の色)。 */
export function faceIdGeometry(positions: Float32Array, index: Uint32Array, originalOf: (visible: number) => number): BufferGeometry {
  const n = index.length;
  const pos = new Float32Array(n * 3);
  const col = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const v = index[i]!;
    pos[i * 3] = positions[v * 3]!;
    pos[i * 3 + 1] = positions[v * 3 + 1]!;
    pos[i * 3 + 2] = positions[v * 3 + 2]!;
    const id = encodeFaceId(originalOf(Math.floor(i / 3)));
    col.set(id, i * 4);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('color', new BufferAttribute(col, 4, true));
  return g;
}

/** 6 面を描く。faces は RGB(上の行から)、ids は面の番号 + 1(0 は背景)。 */
export async function renderMeshFaces(renderer: WebGLRenderer, layer: MeshLayer, position: Vec3): Promise<{ faces: Uint8Array[]; ids: Uint32Array[] }> {
  const body = layer.body();
  const src = layer.source();
  const attrs = layer.attributes();
  if (body === null || src === null || attrs === null) throw new Error('メッシュの層がありません');
  layer.root.updateMatrixWorld(true);
  const matrix = body.matrixWorld.clone();
  matrix.elements[12]! -= position[0];
  matrix.elements[13]! -= position[1];
  matrix.elements[14]! -= position[2];
  const index = layer.visibleIndex();
  // 色の面。
  const colorGeometry = new BufferGeometry();
  colorGeometry.setAttribute('position', attrs.position);
  if (attrs.color !== null) colorGeometry.setAttribute('color', attrs.color);
  colorGeometry.setIndex(new BufferAttribute(index, 1));
  const colorMesh = new Mesh(colorGeometry, new MeshLambertMaterial({ vertexColors: attrs.color !== null, flatShading: true, side: DoubleSide }));
  const idGeometry = faceIdGeometry(src.positions, index, (v) => layer.originalFace(v) ?? 0);
  const idMesh = new Mesh(idGeometry, new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, toneMapped: false }));
  for (const m of [colorMesh, idMesh]) {
    m.matrixAutoUpdate = false;
    m.matrix.copy(matrix);
    m.matrixWorld.copy(matrix);
  }
  const colorScene = new Scene();
  colorScene.add(...createSceneLights(), colorMesh);
  const idScene = new Scene();
  idScene.add(idMesh);
  const target = new WebGLRenderTarget(S, S, { depthBuffer: true });
  const rgba = new Uint8Array(S * S * 4);
  const prevTarget = renderer.getRenderTarget();
  const prevTone = renderer.toneMapping;
  const prevClear = renderer.getClearAlpha();
  const faces: Uint8Array[] = [];
  const ids: Uint32Array[] = [];
  try {
    for (let f = 0; f < FACES; f++) {
      const camera = makeFaceCamera(f, [0, 0, 0]);
      renderer.toneMapping = NoToneMapping;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(colorScene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, S, S, rgba);
      faces.push(rgbaToRgbFlipped(rgba, S, S));
      renderer.clear();
      renderer.render(idScene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, S, S, rgba);
      ids.push(decodeFaceIds(rgba, S, S));
      renderer.setRenderTarget(prevTarget);
      await nextFrame();
    }
  } finally {
    renderer.setRenderTarget(prevTarget);
    renderer.toneMapping = prevTone;
    renderer.setClearAlpha(prevClear);
    target.dispose();
    colorGeometry.dispose();
    idGeometry.dispose();
    (colorMesh.material as MeshLambertMaterial).dispose();
    (idMesh.material as MeshBasicMaterial).dispose();
  }
  return { faces, ids };
}

/** 今の視点から面の番号の画像を描いて、矩形の中の面の番号を集める(矩形の選択。§17.5.5)。x0〜y1 は描く面の CSS px。 */
export function facesInScreenRect(
  renderer: WebGLRenderer,
  layer: MeshLayer,
  camera: import('three').Camera,
  size: { readonly width: number; readonly height: number },
  rect: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number },
): number[] {
  const src = layer.source();
  const body = layer.body();
  if (src === null || body === null) return [];
  const w = Math.max(1, Math.round(size.width));
  const h = Math.max(1, Math.round(size.height));
  const geometry = faceIdGeometry(src.positions, layer.visibleIndex(), (v) => layer.originalFace(v) ?? 0);
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, toneMapped: false }));
  layer.root.updateMatrixWorld(true);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(body.matrixWorld);
  mesh.matrixWorld.copy(body.matrixWorld);
  const scene = new Scene();
  scene.add(mesh);
  const target = new WebGLRenderTarget(w, h);
  const prev = renderer.getRenderTarget();
  const out = new Set<number>();
  try {
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    const x0 = Math.max(0, Math.floor(Math.min(rect.x0, rect.x1)));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(rect.x0, rect.x1)));
    const y0 = Math.max(0, Math.floor(Math.min(rect.y0, rect.y1)));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(rect.y0, rect.y1)));
    if (x1 < x0 || y1 < y0) return [];
    const rw = x1 - x0 + 1;
    const rh = y1 - y0 + 1;
    const buf = new Uint8Array(rw * rh * 4);
    // 読み戻しは下の行から(y は描く面の下からの位置)。
    renderer.readRenderTargetPixels(target, x0, h - 1 - y1, rw, rh, buf);
    for (let i = 0; i < rw * rh; i++) {
      const v = (buf[i * 4]! | (buf[i * 4 + 1]! << 8) | (buf[i * 4 + 2]! << 16) | (buf[i * 4 + 3]! << 24)) >>> 0;
      if (v !== 0) out.add(v - 1);
    }
  } finally {
    renderer.setRenderTarget(prev);
    target.dispose();
    geometry.dispose();
    (mesh.material as MeshBasicMaterial).dispose();
  }
  return [...out].sort((a, b) => a - b);
}
