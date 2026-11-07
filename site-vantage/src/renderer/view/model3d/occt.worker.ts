// STEP・IGES・BREP の変換の worker(詳細設計 §14.5.2)。mmview2 `cad/cad-occt.worker.ts` の写し。Angular の module worker で、
// `occt-loader.ts` が変換 1 本ごとに作って終わったら terminate する。wasm の場所(`app://site-vantage/wasm/occt/`)は
// 主スレッドが `document.baseURI` から求めて要求に載せる(worker は document を持たない)。
/// <reference lib="webworker" />

// @ts-expect-error occt-import-js は型定義を同梱しない(下の OcctFactory の形で扱う)。
import occtimportjs from 'occt-import-js';

// 結果の型は shared に移した(詳細設計 §67.1.2)。既存の import を変えないよう同じ名前で再び export する。
import type { OcctFormat, OcctReadResult } from '../../../shared/occt-result.ts';
export type { OcctFormat, OcctMeshResult, OcctNodeResult, OcctReadResult } from '../../../shared/occt-result.ts';

export interface OcctWorkerRequest {
  format: OcctFormat;
  /** ファイルのバイト列(主スレッドから transfer か写しで渡る) */
  buffer: ArrayBuffer;
  /** occt-import-js.wasm を置いたディレクトリの絶対 URL(末尾スラッシュ付き) */
  wasmBaseUrl: string;
}

export type OcctWorkerResponse = { success: true; result: OcctReadResult } | { success: false; error: string };

type OcctModule = {
  ReadStepFile(buffer: Uint8Array, params: unknown): OcctReadResult;
  ReadIgesFile(buffer: Uint8Array, params: unknown): OcctReadResult;
  ReadBrepFile(buffer: Uint8Array, params: unknown): OcctReadResult;
};

type OcctFactory = (options: { locateFile: (path: string) => string }) => Promise<OcctModule>;

let occtPromise: Promise<OcctModule> | null = null;

function getOcct(wasmBaseUrl: string): Promise<OcctModule> {
  occtPromise ??= (occtimportjs as OcctFactory)({ locateFile: (path: string) => wasmBaseUrl + path });
  return occtPromise;
}

/** 形式ごとのテッセレーションの公差(mmview2 と同じ。STEP は 0.01 m・1.0 度、IGES・BREP は 0.005 m・0.5 度)。 */
function deflectionParamsFor(format: OcctFormat): Record<string, unknown> {
  const isStep = format === 'step';
  return {
    linearUnit: 'meter',
    linearDeflectionType: 'absolute_value',
    linearDeflection: isStep ? 0.01 : 0.005,
    angularDeflection: isStep ? 1.0 : 0.5,
  };
}

function readFile(occt: OcctModule, format: OcctFormat, buffer: Uint8Array): OcctReadResult {
  const params = deflectionParamsFor(format);
  if (format === 'step') return occt.ReadStepFile(buffer, params);
  if (format === 'iges') return occt.ReadIgesFile(buffer, params);
  return occt.ReadBrepFile(buffer, params);
}

addEventListener('message', async ({ data }: MessageEvent<OcctWorkerRequest>) => {
  try {
    const occt = await getOcct(data.wasmBaseUrl);
    const result = readFile(occt, data.format, new Uint8Array(data.buffer));
    const response: OcctWorkerResponse = result.success
      ? { success: true, result }
      : { success: false, error: `occt-import-js failed to parse the ${data.format.toUpperCase()} file.` };
    postMessage(response);
  } catch (error) {
    const response: OcctWorkerResponse = { success: false, error: String(error) };
    postMessage(response);
  }
});
