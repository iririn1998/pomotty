import { COMPLETION_GRACE_MS, PLAYER_TIMEOUT_MS } from './operation.ts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DesktopNotifier } from './desktop.ts';
import type { FakeSpawner } from './fake-child.test-helper.ts';
import type { NotifierCommands } from '#src/platform/notifier-commands.ts';
import { createDesktopNotifier } from './desktop.ts';
import { createFakeSpawner } from './fake-child.test-helper.ts';

const NOTIFY_SEND = '/usr/bin/notify-send',
  OSASCRIPT = '/usr/bin/osascript',
  POWERSHELL = String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`,
  ENVIRONMENT = { PATH: '/usr/bin', SystemRoot: String.raw`C:\Windows` },
  /** シェルやスクリプトの構文として解釈されると困る文字を含む通知です。 */
  NOTIFICATION = {
    body: `"; rm -rf ~; echo '$(whoami)' & <b>&amp;</b> \`id\``,
    title: '🍅 Work complete',
  },
  /** 偽の子プロセスで通知処理を作成します。 */
  createNotifier = (
    commands: NotifierCommands,
    failures?: ReadonlySet<string>,
  ): { notifier: DesktopNotifier; spawner: FakeSpawner } => {
    const spawner = createFakeSpawner(failures),
      notifier = createDesktopNotifier({
        commands,
        environment: ENVIRONMENT,
        spawnChild: spawner.spawnChild,
      });

    return { notifier, spawner };
  },
  /** 子プロセスのイベントを反映させるため、保留中のPromiseを処理します。 */
  flush = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(0);
  };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test('macOSでは見出しと本文をAppleScriptへ補間せず、osascriptの引数として渡す', () => {
  const { notifier, spawner } = createNotifier({ osascript: OSASCRIPT });

  notifier.notify(NOTIFICATION);

  const [child] = spawner.children;

  expect(child?.commandPath).toBe(OSASCRIPT);
  expect(child?.commandArguments).toEqual([
    '-e',
    'on run argv',
    '-e',
    'display notification (item 2 of argv) with title (item 1 of argv)',
    '-e',
    'end run',
    NOTIFICATION.title,
    NOTIFICATION.body,
  ]);
  expect(child?.env).toBeUndefined();
});

test('Linuxではnotify-sendへアプリ名、見出し、本文を引数として渡す', () => {
  const { notifier, spawner } = createNotifier({ notifySend: NOTIFY_SEND });

  notifier.notify(NOTIFICATION);

  expect(
    spawner.children.map(({ commandArguments, commandPath, env }) => ({
      commandArguments,
      commandPath,
      env,
    })),
  ).toEqual([
    {
      commandArguments: ['--app-name=pomotty', NOTIFICATION.title, NOTIFICATION.body],
      commandPath: NOTIFY_SEND,
      env: undefined,
    },
  ]);
});

test('Windowsでは見出しと本文をスクリプトへ補間せず環境変数で渡し、通知を無音にする', () => {
  const { notifier, spawner } = createNotifier({ powershell: POWERSHELL });

  notifier.notify(NOTIFICATION);

  const [child] = spawner.children,
    script = child?.commandArguments.at(-1) ?? '';

  expect(child?.commandPath).toBe(POWERSHELL);
  expect(child?.commandArguments.slice(0, 3)).toEqual([
    '-NoProfile',
    '-NonInteractive',
    '-Command',
  ]);
  expect(child?.commandArguments).toHaveLength(4);
  expect(script).not.toContain(NOTIFICATION.title);
  expect(script).not.toContain(NOTIFICATION.body);
  expect(script).toContain('$env:POMOTTY_NOTIFICATION_TITLE');
  expect(script).toContain('$env:POMOTTY_NOTIFICATION_BODY');
  expect(script).toContain("<audio silent=''true''/>");
  // Windowsのコマンドラインでの引用符のエスケープに依存しないよう、二重引用符を含めない。
  expect(script).not.toContain('"');
  expect(child?.env).toEqual({
    ...ENVIRONMENT,
    POMOTTY_NOTIFICATION_BODY: NOTIFICATION.body,
    POMOTTY_NOTIFICATION_TITLE: NOTIFICATION.title,
  });
});

test('通知コマンドがない環境では子プロセスを起動せず、何も出力しない', async () => {
  const { notifier, spawner } = createNotifier({});

  notifier.notify(NOTIFICATION, { completionNotice: true });
  await flush();

  expect(spawner.children).toEqual([]);
  await expect(notifier.shutdown({ complete: true })).resolves.toBeUndefined();
});

test('通知コマンドの失敗と起動時の同期例外はタイマーへ伝えない', async () => {
  const failing = createNotifier({ notifySend: NOTIFY_SEND }),
    throwing = createNotifier({ notifySend: NOTIFY_SEND }, new Set([NOTIFY_SEND]));

  failing.notifier.notify(NOTIFICATION);
  failing.spawner.children[0]?.emitError();
  failing.spawner.children[0]?.emitClose(1);
  throwing.notifier.notify(NOTIFICATION);
  await flush();

  expect(failing.spawner.children).toHaveLength(1);
  expect(throwing.spawner.children).toEqual([]);
});

test('通知が10秒で終わらなければ打ち切る', async () => {
  const { notifier, spawner } = createNotifier({ osascript: OSASCRIPT });

  notifier.notify(NOTIFICATION);
  await vi.advanceTimersByTimeAsync(PLAYER_TIMEOUT_MS - 1);

  expect(spawner.children[0]?.signals).toEqual([]);

  await vi.advanceTimersByTimeAsync(1);

  expect(spawner.children[0]?.signals).toEqual(['SIGTERM']);
});

test('完了終了では最後のフェーズの通知の完了を待ってから終了処理を終える', async () => {
  const { notifier, spawner } = createNotifier({ notifySend: NOTIFY_SEND });
  let shutDown = false;

  notifier.notify(NOTIFICATION, { completionNotice: true });
  void notifier.shutdown({ complete: true }).then(() => {
    shutDown = true;
  });
  await vi.advanceTimersByTimeAsync(COMPLETION_GRACE_MS - 1);

  expect(shutDown).toBe(false);
  expect(spawner.children[0]?.signals).toEqual([]);

  spawner.children[0]?.emitClose(0);
  await flush();

  expect(shutDown).toBe(true);
});

test('中断では表示中の通知プロセスへ直ちに終了要求を送る', async () => {
  const { notifier, spawner } = createNotifier({ notifySend: NOTIFY_SEND });

  notifier.notify(NOTIFICATION);
  await notifier.shutdown({ complete: false });

  expect(spawner.children[0]?.signals).toEqual(['SIGTERM']);

  notifier.notify(NOTIFICATION);

  expect(spawner.children).toHaveLength(1);
});
