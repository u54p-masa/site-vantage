// レンダラのサービスの試験の偽物(実物の型から導出して、実物に無い口を生やさない)。
import type { ProjectDeps } from '../../../src/renderer/services/project-store.service.ts';

export interface Call {
  readonly name: string;
  readonly args: readonly unknown[];
}

/** ProjectStore の依存の偽物。応答は試験が決める。 */
export function fakeProjectDeps(overrides: Partial<ProjectDeps> = {}): { deps: ProjectDeps; calls: Call[] } {
  const calls: Call[] = [];
  const record =
    <K extends keyof ProjectDeps>(name: K, fallback: ProjectDeps[K]) =>
    (...args: unknown[]) => {
      calls.push({ name, args });
      return ((overrides[name] ?? fallback) as (...a: unknown[]) => unknown)(...args);
    };
  const deps: ProjectDeps = {
    projectSave: record('projectSave', async () => 'saved' as const) as ProjectDeps['projectSave'],
    projectOpen: record('projectOpen', async () => ({ kind: 'none', defaultPath: '' })) as ProjectDeps['projectOpen'],
    saveProjectDialog: record('saveProjectDialog', async () => null) as ProjectDeps['saveProjectDialog'],
    openProjectDialog: record('openProjectDialog', async () => null) as ProjectDeps['openProjectDialog'],
    setDirty: record('setDirty', () => undefined) as ProjectDeps['setDirty'],
  };
  return { deps, calls };
}
