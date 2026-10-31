// プロジェクトファイルの確認・開く・保存(詳細設計 §3.10)。識別はファイル名・バイト数・serial の 3 つとも一致を要する。
import { promises as fsp } from 'node:fs';
import { MaskProject, defaultProjectPath } from '@bundle-editor/core';
import type { ProjectState } from '../shared/protocol.ts';
import { toProtocolError } from './errors.ts';

export interface BundleIdentity {
  readonly path: string;
  readonly fileName: string;
  readonly size: number;
  readonly serial: string;
}

async function exists(path: string): Promise<boolean> {
  try {
    await fsp.lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** path のプロジェクトを読んで状態にする(無ければ PROJECT_NOT_FOUND の invalid)。 */
async function judge(path: string, bundle: BundleIdentity): Promise<ProjectState> {
  const defaultPath = defaultProjectPath(bundle.path);
  let project: MaskProject;
  try {
    project = await MaskProject.load(path);
  } catch (error) {
    return { kind: 'invalid', defaultPath, path, error: toProtocolError(error) };
  }
  const source = project.source;
  const fields: ('fileName' | 'size' | 'serial')[] = [];
  if (source.fileName !== bundle.fileName) fields.push('fileName');
  if (source.size !== bundle.size) fields.push('size');
  if (source.serial !== bundle.serial) fields.push('serial');
  if (fields.length > 0) return { kind: 'mismatch', defaultPath, path, fields };
  // 読み替え(core の §2.6)は MaskProject.load の中で済む。読み替えた後の値と、読み替えの結果を渡す(§5.37)。
  const migration = project.migration === null ? null : { volumes: project.migration.volumes, panoramaFill: project.migration.panoramaFill };
  return { kind: 'opened', defaultPath, path, value: JSON.parse(JSON.stringify(project.data)) as unknown, migration };
}

/** 隣の <bundle 名>.mask.json を確かめる。 */
export async function projectProbe(bundle: BundleIdentity): Promise<ProjectState> {
  const path = defaultProjectPath(bundle.path);
  if (!(await exists(path))) return { kind: 'none', defaultPath: path };
  return judge(path, bundle);
}

export function projectOpen(path: string, bundle: BundleIdentity): Promise<ProjectState> {
  return judge(path, bundle);
}

export interface ProjectSaveArgs {
  readonly path: string;
  readonly bundlePath: string;
  readonly value: unknown;
  readonly mode: 'create' | 'overwrite';
}

/** 検査してから書く。create は書く前に有無を見て、あれば exists。 */
export async function projectSave(args: ProjectSaveArgs): Promise<'saved' | 'exists'> {
  const project = MaskProject.fromValue(args.value, args.path);
  // 既にあるファイルは書かない(bundle そのものを含む)。
  if (args.mode === 'create' && (await exists(args.path))) return 'exists';
  await project.save(args.path, { inputPath: args.bundlePath });
  return 'saved';
}
