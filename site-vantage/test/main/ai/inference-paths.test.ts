// inference-paths.ts(詳細設計 §15.5.1・§15.11)。
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TEST_INFERENCE_ROOT_ENV, inferencePaths, inferenceRoot, isInferenceVersion, sidecarCommand, sidecarPythonPath, toWslPath, versionDir } from '../../../src/main/ai/inference-paths.ts';

describe('inference-paths', () => {
  it('UT-1660 導入先の置き場と版のパス', () => {
    const env = { LOCALAPPDATA: '/x/Local', [TEST_INFERENCE_ROOT_ENV]: '/t/inference' };
    expect(inferenceRoot({ hooksEnabled: false, env })).toBe(join('/x/Local', 'SiteVantage', 'inference'));
    expect(inferenceRoot({ hooksEnabled: true, env })).toBe('/t/inference');
    expect(inferenceRoot({ hooksEnabled: true, env: { LOCALAPPDATA: '/x/Local', [TEST_INFERENCE_ROOT_ENV]: '' } })).toBe(join('/x/Local', 'SiteVantage', 'inference'));
    expect(inferenceRoot({ hooksEnabled: false, env: {} })).toMatch(/AppData.Local.SiteVantage.inference$/);
    expect(versionDir('/r', '1.2.3')).toBe(join('/r', 'versions', '1.2.3'));
    expect(versionDir('/r', '1.2')).toBeNull();
    for (const bad of ['1.2', '1.2.3.4', '../1.2.3', '1.2.3/..', '12345.1.1', 'a.b.c', 1]) expect(isInferenceVersion(bad)).toBe(false);
    expect(inferencePaths('/r')).toEqual({
      root: '/r',
      install: join('/r', 'install.json'),
      job: join('/r', 'job.json'),
      runtime: join('/r', 'runtime.json'),
      versions: join('/r', 'versions'),
      models: join('/r', 'models'),
      wsl: join('/r', 'wsl'),
      downloads: join('/r', 'downloads'),
      uvCache: join('/r', 'uv-cache'),
    });
  });

  it('UT-1660 推論の部品の命令と WSL のパス', () => {
    const base = { root: '/r', version: '1.2.3', system32: '/sys', testCommand: null } as const;
    expect(sidecarCommand({ ...base, form: 'native', platform: 'win32' })).toEqual({ command: join('/r', 'versions', '1.2.3', '.venv', 'Scripts', 'python.exe'), args: ['-m', 'sv_inference'] });
    expect(sidecarCommand({ ...base, form: 'native', platform: 'linux' })?.command).toBe(join('/r', 'versions', '1.2.3', '.venv', 'bin', 'python'));
    expect(sidecarCommand({ ...base, form: 'wsl', platform: 'win32' })).toEqual({
      command: join('/sys', 'wsl.exe'),
      // UT-2041 WSL2 の下位のコマンドは bin/run を通す(環境は中で作り直す)。
      args: ['-d', 'SiteVantage-Inference', '--cd', '/home/sv', '--exec', '/home/sv/inference/bin/run', '1.2.3'],
    });
    expect(sidecarCommand({ ...base, version: '1.2', form: 'native', platform: 'win32' })).toBeNull();
    expect(sidecarCommand({ ...base, form: 'native', platform: 'win32', testCommand: ['node', 'fake.js'] })).toEqual({ command: 'node', args: ['fake.js'] });
    expect(toWslPath('C:\\Users\\a b\\x.sh')).toBe('/mnt/c/Users/a b/x.sh');
    expect(toWslPath('/tmp/x')).toBeNull();
    expect(sidecarPythonPath('/r', '1.2.3')).toBe(join('/r', 'versions', '1.2.3', 'src'));
    expect(sidecarPythonPath('/r', '1.2')).toBeNull();
  });
});
