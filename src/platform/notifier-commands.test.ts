import { describe, expect, test } from 'vitest';
import type { FakeFileSystemDefinition } from './fake-file-system.test-helper.ts';
import type { NotifierCommands } from './notifier-commands.ts';
import { createFileSystem } from './fake-file-system.test-helper.ts';
import { resolveNotifierCommands } from './notifier-commands.ts';

type NotifierCommandsCase = FakeFileSystemDefinition & {
  /** 起動時の作業ディレクトリです。 */
  readonly cwd?: string;

  /** 起動時の環境変数です。 */
  readonly environment: NodeJS.ProcessEnv;

  /** 解決対象のOSです。 */
  readonly platform: NodeJS.Platform;
};

const CWD = '/home/user/project',
  WINDOWS_CWD = String.raw`C:\Users\user\project`,
  POWERSHELL = String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`,
  /** 偽のファイルシステムで通知コマンドを解決します。 */
  notifierCommandsFor = ({
    cwd = CWD,
    environment,
    platform,
    ...definition
  }: NotifierCommandsCase): NotifierCommands =>
    resolveNotifierCommands({
      cwd,
      environment,
      fileSystem: createFileSystem(definition),
      platform,
    });

describe('macOS', () => {
  test('固定の/usr/bin/osascriptだけを使う', () => {
    expect(
      notifierCommandsFor({
        environment: { PATH: '/opt/bin' },
        executables: ['/usr/bin/osascript', '/opt/bin/osascript'],
        platform: 'darwin',
      }),
    ).toEqual({ osascript: '/usr/bin/osascript' });
  });

  test('/usr/bin/osascriptが実行できなければPATHから代替を探さない', () => {
    expect(
      notifierCommandsFor({
        environment: { PATH: '/opt/bin' },
        executables: ['/opt/bin/osascript'],
        files: ['/usr/bin/osascript'],
        platform: 'darwin',
      }),
    ).toEqual({ osascript: undefined });
  });
});

describe('Linux', () => {
  test('PATHからnotify-sendを探し、realpath後の絶対パスを返す', () => {
    expect(
      notifierCommandsFor({
        directories: ['/usr/local/bin', '/usr/bin'],
        environment: { PATH: '/usr/local/bin:/usr/bin' },
        executables: ['/usr/lib/libnotify/notify-send'],
        links: { '/usr/bin/notify-send': '/usr/lib/libnotify/notify-send' },
        platform: 'linux',
      }),
    ).toEqual({ notifySend: '/usr/lib/libnotify/notify-send' });
  });

  test.each([
    { name: '空要素', pathValue: ':/usr/bin' },
    { name: '相対ディレクトリ', pathValue: '.:/usr/bin' },
    { name: 'cwd配下', pathValue: `${CWD}/bin:/usr/bin` },
    { name: 'node_modules/.bin', pathValue: '/opt/tools/node_modules/.bin:/usr/bin' },
  ])('$nameにあるnotify-sendを実行しない', ({ pathValue }) => {
    expect(
      notifierCommandsFor({
        directories: ['/usr/bin', CWD, `${CWD}/bin`, '/opt/tools/node_modules/.bin'],
        environment: { PATH: pathValue },
        executables: [
          `${CWD}/notify-send`,
          `${CWD}/bin/notify-send`,
          '/opt/tools/node_modules/.bin/notify-send',
          '/usr/bin/notify-send',
        ],
        platform: 'linux',
      }),
    ).toEqual({ notifySend: '/usr/bin/notify-send' });
  });

  test('notify-sendがなければ利用不能とする', () => {
    expect(
      notifierCommandsFor({
        directories: ['/usr/bin'],
        environment: { PATH: '/usr/bin' },
        executables: ['/usr/bin/paplay'],
        platform: 'linux',
      }),
    ).toEqual({ notifySend: undefined });
  });
});

describe('Windows', () => {
  test('SystemRoot配下の固定PowerShellを使う', () => {
    expect(
      notifierCommandsFor({
        cwd: WINDOWS_CWD,
        directories: [String.raw`C:\Windows`],
        environment: { PATH: WINDOWS_CWD, SystemRoot: String.raw`C:\Windows` },
        executables: [POWERSHELL, String.raw`${WINDOWS_CWD}\powershell.exe`],
        platform: 'win32',
      }),
    ).toEqual({ powershell: POWERSHELL });
  });

  test('SystemRootが未設定ならcwdやPATHを探さず利用不能とする', () => {
    expect(
      notifierCommandsFor({
        cwd: WINDOWS_CWD,
        environment: { PATH: WINDOWS_CWD },
        executables: [String.raw`${WINDOWS_CWD}\powershell.exe`],
        platform: 'win32',
      }),
    ).toEqual({ powershell: undefined });
  });
});

test('対応しないOSでは通知コマンドを解決しない', () => {
  expect(
    notifierCommandsFor({
      environment: { PATH: '/usr/bin' },
      executables: ['/usr/bin/notify-send'],
      platform: 'aix',
    }),
  ).toEqual({});
});
