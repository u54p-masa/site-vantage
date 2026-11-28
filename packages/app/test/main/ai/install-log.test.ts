// install-log.ts(詳細設計 §15.5.8)。導入のログの名前・古い物の始末・伏せ字・1 行の切り詰め・合計の打ち切り。導入先は一時フォルダ。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INSTALL_LOG_LINE_MAX, InstallLog, installLogName, listInstallLogs, maskInstallSecrets } from '../../../src/main/ai/install-log.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();

describe('UT-7909 導入のログのファイル', () => {
  it('a. 名前は install-<yyyyMMdd-HHmmss>.log、古い物は新しい 1 本を含めて 10 本まで残し、他の名前のファイルに触れない', () => {
    expect(installLogName(new Date(2026, 10, 7, 9, 5, 3))).toBe('install-20261107-090503.log');
    const dir = join(tmp(), 'logs');
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 12; i++) writeFileSync(join(dir, `install-202611${String(i + 1).padStart(2, '0')}-000000.log`), 'old');
    writeFileSync(join(dir, 'notes.txt'), 'keep');
    const log = InstallLog.open(dir, { now: () => new Date(2026, 11, 1, 0, 0, 0) })!;
    log.close();
    const names = listInstallLogs(dir);
    expect(names).toHaveLength(10);
    expect(names.at(-1)).toBe('install-20261201-000000.log');
    expect(names[0]).toBe('install-20261104-000000.log');
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
  });

  it('b. 行は時刻・見出し・本文で、改行を空白にし、hf_ の token の形を伏せ、4 KiB で切る', () => {
    const dir = tmp();
    const log = InstallLog.open(dir, { now: () => new Date('2026-11-07T01:02:03.000Z') })!;
    log.write('stderr', 'error: 401 for hf_ABCDEFGHIJKLmnop at line\r\nnext');
    log.write('stdout', 'x'.repeat(INSTALL_LOG_LINE_MAX + 100));
    log.close();
    const lines = readFileSync(log.path, 'utf8').trimEnd().split('\n');
    expect(lines[0]).toBe('2026-11-07T01:02:03.000Z stderr error: 401 for hf_*** at line next');
    expect(lines[1]!.length).toBeLessThan(INSTALL_LOG_LINE_MAX + 60);
    expect(lines[1]!.endsWith('…')).toBe(true);
    expect(maskInstallSecrets('hf_short hf_0123456789abc')).toBe('hf_short hf_***');
  });

  it('c. 合計が上限に届くと打ち切りの 1 行を書いて以後は書かない。開けない場所では null', () => {
    const dir = tmp();
    const log = InstallLog.open(dir, { maxBytes: 300 })!;
    for (let i = 0; i < 20; i++) log.write('stderr', `line ${i} ${'y'.repeat(20)}`);
    log.close();
    const text = readFileSync(log.path, 'utf8');
    expect(Buffer.byteLength(text)).toBeLessThan(400);
    expect(text.trimEnd().split('\n').at(-1)).toContain('truncated');
    expect(text.match(/truncated/g)).toHaveLength(1);
    const file = join(tmp(), 'file');
    writeFileSync(file, 'x');
    expect(InstallLog.open(join(file, 'logs'))).toBeNull();
    expect(readdirSync(dir)).toHaveLength(1);
  });
});
