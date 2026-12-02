import {
  COMPLETION_SHUTDOWN_DEADLINE_MS,
  INTERRUPTED_EXIT_CODE,
  SHUTDOWN_DEADLINE_MS,
  runCli,
} from './run.ts';
import type { ConfirmStartParameters, RunCliParameters } from './run.ts';
import { DEFAULT_BREAK_DURATION_MS, DEFAULT_WORK_DURATION_MS } from '#src/timer/timer.ts';
import { describe, expect, test } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { LOGO } from '#src/terminal/constants.ts';
import type { OutputStream } from '#src/terminal/output.ts';
import type { ProcessEvents } from '#src/terminal/terminal-guard.ts';
import type { SoundPlayer } from '#src/notification/sound.ts';
import { VERSION } from './constants.ts';

type FakeStdout = OutputStream & {
  readonly emitError: (error: unknown) => void;
  readonly output: () => string;
};

type CliHarness = {
  readonly events: string[];
  readonly parameters: RunCliParameters;
  readonly stdout: FakeStdout;
};

type CliResult = {
  readonly elapsedMs: number;
  readonly errorOutput: string;
  readonly events: readonly string[];
  readonly exitCode: number;
  readonly output: string;
};

const MINUTE_MS = 60_000,
  START_TIME = 1_700_000_000_000,
  help = [
    'Pomotty CLI',
    '',
    'Usage: pomotty [OPTIONS]',
    '',
    'Options:',
    '  --work <minutes>',
    '          Work duration in minutes (1-1440, default: 25)',
    '  --break <minutes>',
    '          Break duration in minutes (1-1440, default: 5)',
    '  --loop <count>',
    '          Work-break repetitions (1-100, default: 3)',
    '  --final-break',
    '          Take a break after the last work session (default: finish after work)',
    '  --mute',
    '          Start with completion sounds muted (press m to toggle while running)',
    '  --notify',
    '          Show a desktop notification when each phase ends',
    '  --no-title',
    '          Do not show the remaining time in the terminal tab or window title',
    '  -p, --preset <name>',
    '          Use a preset (built-in: classic, deep, quick)',
    '  --config <path>',
    '          Read settings from this file instead of the default config file',
    '  --no-config',
    '          Do not read any config file',
    '  --list-presets',
    '          List available presets and exit',
    '  -h, --help',
    '          Print help',
    '  -v, --version',
    '          Print version',
    '',
  ].join('\n'),
  brokenPipe = (): Error => Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }),
  /** OSC 0でタイトルを設定する制御列です。 */
  setTitle = (title: string): string => `\u001B]0;${title}\u0007`,
  /** 書き込みを記録し、`error`イベントを発生させられる偽の標準出力を作成します。 */
  createStdout = (failWrite?: (output: string) => void): FakeStdout => {
    const emitter = new EventEmitter();
    let output = '';

    return {
      emitError: (error) => {
        emitter.emit('error', error);
      },
      on: (event, listener) => emitter.on(event, listener),
      output: () => output,
      write: (value) => {
        failWrite?.(value);
        output += value;
        return true;
      },
    };
  },
  /**
   * 偽の時計、標準出力、再生処理、通知処理でCLIを実行する準備をします。
   *
   * `events`には開始確認、再生、通知、終了処理などの呼び出しを順番に記録します。
   * 通知は`notify:見出し|本文`、通知処理の終了処理は`notifier-shutdown:*`です。
   */
  createHarness = (
    arguments_: readonly string[] = [],
    overrides: Partial<RunCliParameters> = {},
    stdout: FakeStdout = createStdout(),
  ): CliHarness & { readonly clock: () => number; errorOutput: () => string } => {
    const events: string[] = [];
    let currentTime = START_TIME,
      errorOutput = '';

    const soundPlayer: SoundPlayer = {
        play: (phase, { completionNotice = false } = {}) => {
          events.push(`play:${phase}${completionNotice ? ':completion-notice' : ''}`);
        },
        shutdown: ({ complete }) => {
          events.push(`shutdown:${complete ? 'complete' : 'abort'}`);
          return Promise.resolve();
        },
      },
      desktopNotifier: ReturnType<RunCliParameters['createDesktopNotifier']> = {
        notify: ({ body, title }, { completionNotice = false } = {}) => {
          events.push(`notify:${title}|${body}${completionNotice ? ':completion-notice' : ''}`);
        },
        shutdown: ({ complete }) => {
          events.push(`notifier-shutdown:${complete ? 'complete' : 'abort'}`);
          return Promise.resolve();
        },
      };

    return {
      clock: () => currentTime - START_TIME,
      errorOutput: () => errorOutput,
      events,
      parameters: {
        arguments_,
        confirmStart: () => {
          events.push('confirm');
          return Promise.resolve(true);
        },
        createDesktopNotifier: () => {
          events.push('create-desktop-notifier');
          return desktopNotifier;
        },
        createSoundPlayer: () => {
          events.push('create-sound-player');
          return soundPlayer;
        },
        now: () => currentTime,
        scheduleExit: (exitCode, delayMs) => {
          events.push(`schedule-exit:${exitCode}:${delayMs}`);
        },
        setExitCode: (exitCode) => {
          events.push(`set-exit-code:${exitCode}`);
        },
        sleep: (durationMs) => {
          currentTime += durationMs;
          return Promise.resolve();
        },
        stdout,
        writeError: (value) => {
          errorOutput += value;
        },
        ...overrides,
      },
      stdout,
    };
  },
  /** 通知に関わる呼び出しだけを取り出します。 */
  notificationEventsOf = ({ events }: CliResult): readonly string[] =>
    events.filter((event) => event.includes('notif')),
  runCliFor = async (
    arguments_: readonly string[] = [],
    overrides: Partial<RunCliParameters> = {},
  ): Promise<CliResult> => {
    const harness = createHarness(arguments_, overrides),
      exitCode = await runCli(harness.parameters);

    return {
      elapsedMs: harness.clock(),
      errorOutput: harness.errorOutput(),
      events: harness.events,
      exitCode,
      output: harness.stdout.output(),
    };
  };

test('オプションなしで25分の作業を3回実行し、最後の作業の完了で終了する', async () => {
  const result = await runCliFor();

  expect(result).toEqual({
    elapsedMs: 3 * DEFAULT_WORK_DURATION_MS + 2 * DEFAULT_BREAK_DURATION_MS,
    errorOutput: '',
    events: [
      'create-sound-player',
      'confirm',
      'play:work',
      'play:break',
      'play:work',
      'play:break',
      'play:work:completion-notice',
      'set-exit-code:0',
      'shutdown:complete',
      `schedule-exit:0:${COMPLETION_SHUTDOWN_DEADLINE_MS}`,
    ],
    exitCode: 0,
    output: [
      `${LOGO}\n`,
      '🍅 Work started (25 min)\n',
      '✅ Work complete.\n',
      '☕ Break started (5 min)\n',
      '✅ Break complete.\n',
      '🍅 Work started (25 min)\n',
      '✅ Work complete.\n',
      '☕ Break started (5 min)\n',
      '✅ Break complete.\n',
      '🍅 Work started (25 min)\n',
      '✅ Work complete.\n',
      '🎉 Pomodoro complete.\n',
    ].join(''),
  });
});

test.each([
  {
    arguments_: ['--work', '30', '--break', '10', '--loop', '1'],
    elapsedMs: 30 * MINUTE_MS,
    name: '分離形式',
  },
  {
    arguments_: ['--work=45', '--break=15', '--loop=2'],
    elapsedMs: 105 * MINUTE_MS,
    name: 'イコール形式',
  },
  {
    arguments_: ['--work=45', '--break=15', '--loop=2', '--final-break'],
    elapsedMs: 120 * MINUTE_MS,
    name: '最後の休憩あり',
  },
])('$nameで指定した時間と回数でタイマーを実行する', async ({ arguments_, elapsedMs }) => {
  const result = await runCliFor(arguments_);

  expect(result.elapsedMs).toBe(elapsedMs);
  expect(result.errorOutput).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.events.filter((event) => event === 'confirm')).toEqual(['confirm']);
});

test('不正な繰り返し回数では再生コマンドの解決も開始確認もタイマーも実行しない', async () => {
  const result = await runCliFor(['--loop', '0']);

  expect(result).toEqual({
    elapsedMs: 0,
    errorOutput: `Error: --loop requires an integer from 1 to 100.\n`,
    events: [],
    exitCode: 2,
    output: '',
  });
});

test.each(['--help', '-h'])('%sでヘルプを表示してタイマーを開始しない', async (option) => {
  const result = await runCliFor([option]);

  expect(result).toEqual({
    elapsedMs: 0,
    errorOutput: '',
    events: [],
    exitCode: 0,
    output: help,
  });
});

test.each(['--version', '-v'])('%sでバージョンを表示してタイマーを開始しない', async (option) => {
  const result = await runCliFor([option]);

  expect(result).toEqual({
    elapsedMs: 0,
    errorOutput: '',
    events: [],
    exitCode: 0,
    output: `${VERSION}\n`,
  });
});

test('未知のオプションではエラー終了しタイマーを開始しない', async () => {
  const result = await runCliFor(['--unknown']);

  expect(result).toEqual({
    elapsedMs: 0,
    errorOutput: 'Error: Unknown option: "--unknown"\n',
    events: [],
    exitCode: 2,
    output: '',
  });
});

test('診断の書き込みが同期的に失敗しても終了コード2を保つ', async () => {
  const result = await runCliFor(['--unknown'], {
    writeError: () => {
      throw new Error('stderr is closed');
    },
  });

  expect(result).toMatchObject({ elapsedMs: 0, events: [], exitCode: 2, output: '' });
});

describe('設定ファイルとプリセット', () => {
  const CONFIG_PATH = '/config/pomotty/config.json',
    /** 決められた内容の設定ファイルを読む処理を差し替えたCLIを実行します。 */
    runWithConfig = (
      arguments_: readonly string[],
      files: Readonly<Record<string, string>>,
    ): Promise<CliResult> =>
      runCliFor(arguments_, {
        configPath: CONFIG_PATH,
        readConfigFile: (path) => Promise.resolve(files[path]),
      });

  test('標準の設定ファイルの値でタイマーを実行する', async () => {
    const result = await runWithConfig([], {
      [CONFIG_PATH]: '{"work": 1, "break": 2, "loop": 2}',
    });

    expect(result.elapsedMs).toBe(4 * MINUTE_MS);
    expect(result.exitCode).toBe(0);
  });

  test('defaultPresetとCLIの値を組み合わせてタイマーを実行する', async () => {
    const result = await runWithConfig(['--loop', '1'], {
      [CONFIG_PATH]: '{"defaultPreset": "short", "presets": {"short": {"work": 3, "break": 1}}}',
    });

    expect(result.elapsedMs).toBe(3 * MINUTE_MS);
    expect(result.output).toContain('🍅 Work started (3 min)\n');
  });

  test('--presetで組み込みのプリセットを使う', async () => {
    const result = await runCliFor(['-p', 'deep']);

    expect(result.elapsedMs).toBe(110 * MINUTE_MS);
    expect(result.output).toContain('🍅 Work started (50 min)\n');
  });

  test('--final-breakとプリセットを組み合わせると最後の休憩も取る', async () => {
    const result = await runCliFor(['-p', 'deep', '--final-break']);

    expect(result.elapsedMs).toBe(120 * MINUTE_MS);
  });

  test('configPathを渡さなければ標準の設定ファイルを読まない', async () => {
    const reads: string[] = [],
      result = await runCliFor(['--loop', '1'], {
        readConfigFile: (path) => {
          reads.push(path);
          return Promise.resolve('{"work": 1}');
        },
      });

    expect(reads).toEqual([]);
    expect(result.elapsedMs).toBe(DEFAULT_WORK_DURATION_MS);
  });

  test.each([
    { arguments_: ['--mute'], config: '{}', name: '--mute' },
    { arguments_: [], config: '{"mute": true}', name: '設定ファイルのmute' },
    {
      arguments_: ['--mute'],
      config: '{"mute": false}',
      name: '--muteと設定ファイルのmute: false',
    },
  ])('$nameではミュートして開始し、完了音を再生しない', async ({ arguments_, config }) => {
    const result = await runWithConfig(
      [...arguments_, '--work', '1', '--break', '1', '--loop', '2'],
      { [CONFIG_PATH]: config },
    );

    expect(result.exitCode).toBe(0);
    expect(result.elapsedMs).toBe(3 * MINUTE_MS);
    expect(result.events.filter((event) => event.startsWith('play:'))).toEqual([]);
    expect(result.events.slice(-2)).toEqual([
      'shutdown:complete',
      `schedule-exit:0:${COMPLETION_SHUTDOWN_DEADLINE_MS}`,
    ]);
  });

  test('設定ファイルのmute: falseではミュートせずに開始する', async () => {
    const result = await runWithConfig(['--work', '1', '--loop', '1'], {
      [CONFIG_PATH]: '{"mute": false}',
    });

    expect(result.events).toContain('play:work:completion-notice');
  });

  test('--no-configでは標準の設定ファイルを読まない', async () => {
    const result = await runWithConfig(['--no-config', '--loop', '1'], {
      [CONFIG_PATH]: '{"work": 1}',
    });

    expect(result.elapsedMs).toBe(DEFAULT_WORK_DURATION_MS);
  });

  test('--list-presetsで一覧を表示し、タイマーを開始しない', async () => {
    const result = await runWithConfig(['--list-presets'], {
      [CONFIG_PATH]: '{"presets": {"focus": {"work": 40}}}',
    });

    expect(result).toEqual({
      elapsedMs: 0,
      errorOutput: '',
      events: [],
      exitCode: 0,
      output: [
        '  classic  work 25  break 5   loop 4  built-in',
        '  deep     work 50  break 10  loop 2  built-in',
        '  quick    work 15  break 3   loop 3  built-in',
        '  focus    work 40  break 5   loop 3  config',
        '',
      ].join('\n'),
    });
  });

  test('--list-presetsの出力先がEPIPEでも正常終了する', async () => {
    const result = await runCliFor(['--list-presets'], {
      stdout: createStdout(() => {
        throw brokenPipe();
      }),
    });

    expect(result.exitCode).toBe(0);
  });

  test('設定ファイルが不正なら終了コード1で終了し、再生処理を作らない', async () => {
    const result = await runWithConfig([], { [CONFIG_PATH]: '{"work": 0}' });

    expect(result).toEqual({
      elapsedMs: 0,
      errorOutput: `Error: Invalid config file "${CONFIG_PATH}": work must be an integer from 1 to 1440.\n`,
      events: [],
      exitCode: 1,
      output: '',
    });
  });

  test('--configで指定したファイルがなければ終了コード1で終了する', async () => {
    const result = await runWithConfig(['--config', 'missing.json'], {});

    expect(result).toMatchObject({
      errorOutput: 'Error: Config file not found: "missing.json"\n',
      events: [],
      exitCode: 1,
    });
  });

  test('存在しないプリセットでは終了コード2で終了する', async () => {
    const result = await runWithConfig(['--preset', 'nope'], {});

    expect(result).toMatchObject({
      errorOutput:
        'Error: Unknown preset: "nope". Run "pomotty --list-presets" to see available presets.\n',
      events: [],
      exitCode: 2,
    });
  });

  test('設定ファイルが不正でもヘルプは表示できる', async () => {
    const result = await runWithConfig(['--help'], { [CONFIG_PATH]: '{' });

    expect(result).toMatchObject({ errorOutput: '', exitCode: 0, output: help });
  });
});

test('Noを選択するとタイマーを開始せず、再生処理を終了する', async () => {
  const result = await runCliFor([], { confirmStart: () => Promise.resolve(false) });

  expect(result).toEqual({
    elapsedMs: 0,
    errorOutput: '',
    events: [
      'create-sound-player',
      'set-exit-code:0',
      'shutdown:abort',
      `schedule-exit:0:${SHUTDOWN_DEADLINE_MS}`,
    ],
    exitCode: 0,
    output: `${LOGO}\n⏹️ Work was not started.\n`,
  });
});

test('開始確認には中断シグナルと標準出力の書き込み処理を渡す', async () => {
  let received: ConfirmStartParameters | undefined;
  const harness = createHarness([], {
    confirmStart: (parameters) => {
      received = parameters;
      parameters.write('menu');
      return Promise.resolve(false);
    },
  });

  await runCli(harness.parameters);

  expect(received?.signal.aborted).toBe(true);
  expect(harness.stdout.output()).toBe(`${LOGO}\nmenu⏹️ Work was not started.\n`);
});

test.each([
  { error: brokenPipe(), exitCode: 0, name: 'EPIPE' },
  { error: new Error('write EIO'), exitCode: 1, name: 'その他のエラー' },
])('ヘルプ表示後の非同期の$nameで終了コードを$exitCodeにする', async ({ error, exitCode }) => {
  const harness = createHarness(['--help']);

  expect(await runCli(harness.parameters)).toBe(0);

  harness.stdout.emitError(error);

  expect(harness.events).toEqual([`set-exit-code:${exitCode}`]);
});

test.each([
  { error: brokenPipe(), exitCode: 0, name: 'EPIPE' },
  { error: new Error('stream destroyed'), exitCode: 1, name: 'その他のエラー' },
])(
  'ヘルプの同期的な書き込み失敗が$nameなら終了コード$exitCodeを返す',
  async ({ error, exitCode }) => {
    const stdout = createStdout(() => {
        throw error;
      }),
      harness = createHarness(['--help'], {}, stdout);

    expect(await runCli(harness.parameters)).toBe(exitCode);
  },
);

test.each([
  { error: brokenPipe(), exitCode: 0, name: 'EPIPE' },
  { error: new Error('stream destroyed'), exitCode: 1, name: 'その他のエラー' },
])(
  'バージョンの同期的な書き込み失敗が$nameなら終了コード$exitCodeを返す',
  async ({ error, exitCode }) => {
    const stdout = createStdout(() => {
        throw error;
      }),
      harness = createHarness(['--version'], {}, stdout);

    expect(await runCli(harness.parameters)).toBe(exitCode);
  },
);

test.each([
  { error: brokenPipe(), exitCode: 0, name: 'EPIPE' },
  { error: new Error('write EIO'), exitCode: 1, name: 'その他のエラー' },
])(
  'タイマー実行中の標準出力の$nameでタイマーを中断し、終了コード$exitCodeで終える',
  async ({ error, exitCode }) => {
    const stdout = createStdout(),
      harness = createHarness(
        [],
        {
          sleep: () => {
            stdout.emitError(error);
            return Promise.resolve();
          },
        },
        stdout,
      );

    expect(await runCli(harness.parameters)).toBe(exitCode);
    expect(harness.events).toEqual([
      'create-sound-player',
      'confirm',
      `set-exit-code:${exitCode}`,
      'shutdown:abort',
      `schedule-exit:${exitCode}:${SHUTDOWN_DEADLINE_MS}`,
    ]);
    expect(stdout.output()).toBe(`${LOGO}\n🍅 Work started (25 min)\n`);
  },
);

test('開始確認中に標準出力がEPIPEになると確認を中断し、サマリなしで終了コード0とする', async () => {
  const stdout = createStdout(),
    harness = createHarness(
      [],
      {
        confirmStart: ({ signal }) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              resolve(false);
            });
            stdout.emitError(brokenPipe());
          }),
      },
      stdout,
    );

  expect(await runCli(harness.parameters)).toBe(0);
  expect(stdout.output()).toBe(`${LOGO}\n`);
  expect(harness.events).toEqual([
    'create-sound-player',
    'set-exit-code:0',
    'shutdown:abort',
    `schedule-exit:0:${SHUTDOWN_DEADLINE_MS}`,
  ]);
});

test.each([
  { exitCode: 129, signal: 'SIGHUP' },
  { exitCode: 130, signal: 'SIGINT' },
  { exitCode: 143, signal: 'SIGTERM' },
] as const)(
  '開始確認中に$signalを受け取ると確認を中断し、サマリなしで終了コード$exitCodeとする',
  async ({ exitCode, signal }) => {
    const harness = createHarness([], {
      confirmStart: ({ onSignal, signal: abortSignal }) =>
        new Promise((resolve) => {
          abortSignal.addEventListener('abort', () => {
            resolve(false);
          });
          onSignal(signal);
        }),
    });

    expect(await runCli(harness.parameters)).toBe(exitCode);
    expect(harness.stdout.output()).toBe(`${LOGO}\n`);
    expect(harness.events).toEqual([
      'create-sound-player',
      `set-exit-code:${exitCode}`,
      'shutdown:abort',
      `schedule-exit:${exitCode}:${SHUTDOWN_DEADLINE_MS}`,
    ]);
  },
);

test('開始確認には、シグナルを登録するプロセスとして渡されたprocessEventsを渡す', async () => {
  const processEvents = new EventEmitter();
  let received: ConfirmStartParameters | undefined;

  await runCli(
    createHarness([], {
      confirmStart: (parameters) => {
        received = parameters;
        return Promise.resolve(false);
      },
      processEvents,
    }).parameters,
  );

  expect(received?.processEvents).toBe(processEvents);
});

test('完了後の標準出力のエラーは決定済みの終了コードを変更しない', async () => {
  const harness = createHarness(['--loop', '1']);

  expect(await runCli(harness.parameters)).toBe(0);

  harness.stdout.emitError(new Error('write EIO'));

  expect(harness.events.filter((event) => event.startsWith('set-exit-code'))).toEqual([
    'set-exit-code:0',
  ]);
});

test('実行中の例外では再生処理を終了してから例外を伝える', async () => {
  const failure = new Error('stdin failed'),
    harness = createHarness([], { confirmStart: () => Promise.reject(failure) });

  await expect(runCli(harness.parameters)).rejects.toBe(failure);
  expect(harness.events).toEqual([
    'create-sound-player',
    'set-exit-code:1',
    'shutdown:abort',
    `schedule-exit:1:${SHUTDOWN_DEADLINE_MS}`,
  ]);
});

/** TTYとして振る舞い、raw modeの切り替えを記録する標準入力を作成します。 */
const createTtyInput = (): PassThrough & { readonly rawModes: boolean[] } => {
  const rawModes: boolean[] = [];

  return Object.assign(new PassThrough(), {
    isTTY: true,
    rawModes,
    setRawMode(this: PassThrough, mode: boolean) {
      rawModes.push(mode);
      return this;
    },
  });
};

/** 列数を持つ端末として振る舞う偽の標準出力を作成します。 */
const createTerminalStdout = (): FakeStdout & {
    columns: number;
    readonly resize: () => void;
  } => {
    const stdout = createStdout(),
      listeners: (() => void)[] = [];

    return {
      ...stdout,
      columns: 80,
      isTTY: true,
      off: (_event, listener) => {
        listeners.splice(listeners.indexOf(listener), 1);
      },
      on: (event, listener) => {
        if (event === 'resize') {
          listeners.push(listener);
          return stdout;
        }

        return stdout.on(event, listener);
      },
      resize: () => {
        for (const listener of listeners) {
          listener();
        }
      },
    };
  },
  /** 登録されたリスナーを記録し、イベントを発生させられる偽のプロセスを作成します。 */
  createProcessEvents = (): ProcessEvents & {
    readonly emit: (event: string) => void;
    readonly listenerCount: () => number;
  } => {
    const emitter = new EventEmitter();

    return {
      emit: (event) => {
        emitter.emit(event);
      },
      listenerCount: () =>
        emitter.eventNames().reduce((count, event) => count + emitter.listenerCount(event), 0),
      off: (event, listener) => emitter.off(event, listener),
      on: (event, listener) => emitter.on(event, listener),
    };
  };

type InteractiveRun = {
  readonly events: readonly string[];
  readonly exitCode: number;
  readonly output: string;
  readonly processEvents: ReturnType<typeof createProcessEvents>;
  readonly stdin: ReturnType<typeof createTtyInput>;
};

/** 端末として振る舞う標準入出力で、指定した回の待機の直前にキーを押しながら実行します。 */
const runInteractive = async (
  arguments_: readonly string[],
  keysBySleep: ReadonlyMap<number, string> = new Map(),
  overrides: Partial<RunCliParameters> = {},
): Promise<InteractiveRun> => {
  const stdin = createTtyInput(),
    stdout = createTerminalStdout(),
    processEvents = createProcessEvents();
  let sleepCount = 0,
    currentTime = 0;
  const harness = createHarness(
      arguments_,
      {
        color: false,
        interactive: true,
        now: () => currentTime,
        processEvents,
        sleep: (durationMs) => {
          const keys = keysBySleep.get(sleepCount);

          sleepCount += 1;

          if (keys !== undefined) {
            stdin.write(keys);
          }

          // キーの復号を待ってから時刻を進めます。
          return new Promise((resolve) => {
            setImmediate(() => {
              currentTime += durationMs;
              resolve();
            });
          });
        },
        stdin,
        ...overrides,
      },
      stdout,
    ),
    exitCode = await runCli(harness.parameters);

  return { events: harness.events, exitCode, output: stdout.output(), processEvents, stdin };
};

describe('デスクトップ通知', () => {
  const CONFIG_PATH = '/config/pomotty/config.json',
    /** 設定ファイルの内容を差し替えたCLIを実行します。 */
    runWithConfig = (arguments_: readonly string[], config: string): Promise<CliResult> =>
      runCliFor(arguments_, {
        configPath: CONFIG_PATH,
        readConfigFile: (path) => Promise.resolve(path === CONFIG_PATH ? config : undefined),
      });

  test('--notifyでは各フェーズの完了を通知し、完了終了では通知処理も完了終了させる', async () => {
    const result = await runCliFor(['--notify', '--work', '2', '--break', '1', '--loop', '2']);

    expect(result.exitCode).toBe(0);
    expect(result.events).toEqual([
      'create-sound-player',
      'create-desktop-notifier',
      'confirm',
      'play:work',
      'notify:🍅 Work complete|Cycle 1 / 2 done. Take a 1 min break.',
      'play:break',
      'notify:☕ Break over|Back to work: cycle 2 / 2 (2 min).',
      'play:work:completion-notice',
      'notify:🎉 Pomodoro complete|2 cycles finished.:completion-notice',
      'set-exit-code:0',
      'shutdown:complete',
      'notifier-shutdown:complete',
      `schedule-exit:0:${COMPLETION_SHUTDOWN_DEADLINE_MS}`,
    ]);
  });

  test('--final-breakでは最後の休憩の完了をポモドーロ全体の完了として通知する', async () => {
    const result = await runCliFor(['--notify', '--work', '1', '--loop', '1', '--final-break']);

    expect(notificationEventsOf(result)).toEqual([
      'create-desktop-notifier',
      'notify:🍅 Work complete|Cycle 1 / 1 done. Take a 5 min break.',
      'notify:🎉 Pomodoro complete|1 cycle finished.:completion-notice',
      'notifier-shutdown:complete',
    ]);
  });

  test('指定しなければ通知コマンドを解決せず、通知もしない', async () => {
    const result = await runCliFor(['--work', '1', '--loop', '1']);

    expect(notificationEventsOf(result)).toEqual([]);
  });

  test('設定ファイルのnotify: trueでは--notifyと同じく通知する', async () => {
    const result = await runWithConfig(['--work', '1', '--loop', '1'], '{"notify": true}');

    expect(notificationEventsOf(result)).toEqual([
      'create-desktop-notifier',
      'notify:🎉 Pomodoro complete|1 cycle finished.:completion-notice',
      'notifier-shutdown:complete',
    ]);
  });

  test.each([
    { arguments_: [], config: '{"notify": false}', expected: [], name: 'notify: false' },
    {
      arguments_: ['--notify'],
      config: '{"notify": false}',
      expected: ['create-desktop-notifier'],
      name: '--notifyとnotify: false',
    },
  ])(
    '--notifyと設定ファイルのnotifyは、どちらかが有効なら通知する: $name',
    async ({ arguments_, config, expected }) => {
      const result = await runWithConfig([...arguments_, '--work', '1', '--loop', '1'], config);

      expect(notificationEventsOf(result).slice(0, 1)).toEqual(expected);
    },
  );

  test('ミュート中も通知する', async () => {
    const result = await runCliFor(['--notify', '--mute', '--work', '1', '--loop', '1']);

    expect(result.events.filter((event) => event.startsWith('play:'))).toEqual([]);
    expect(result.events).toContain(
      'notify:🎉 Pomodoro complete|1 cycle finished.:completion-notice',
    );
  });

  test('作業を開始しなければ通知せず、通知処理を中断する', async () => {
    const result = await runCliFor(['--notify'], { confirmStart: () => Promise.resolve(false) });

    expect(result.exitCode).toBe(0);
    expect(notificationEventsOf(result)).toEqual([
      'create-desktop-notifier',
      'notifier-shutdown:abort',
    ]);
  });

  test('--list-presetsと--notifyは組み合わせられない', async () => {
    const result = await runCliFor(['--list-presets', '--notify']);

    expect(result.exitCode).toBe(2);
    expect(result.events).toEqual([]);
  });
});

describe('残り時間の画面', () => {
  const HIDE_CURSOR = '\u001B[?25l',
    SHOW_CURSOR = '\u001B[?25h',
    SAVE_TITLE = '\u001B[22;0t',
    RESTORE_TITLE = '\u001B[23;0t';

  test('画面を同じ位置へ描き直し、フェーズの完了だけを行として残す', async () => {
    const { events, exitCode, output, processEvents, stdin } = await runInteractive([
      '--work',
      '1',
      '--break',
      '1',
      '--loop',
      '1',
      '--final-break',
    ]);

    expect(exitCode).toBe(0);
    expect(
      output.startsWith(
        `${LOGO}\n${HIDE_CURSOR}${SAVE_TITLE}${setTitle('🍅 1:00 · Work 1/1')}\u001B[2K  🍅 WORK                      Cycle 1 / 1\n`,
      ),
    ).toBe(true);
    expect(output).toContain(setTitle('🍅 0:59 · Work 1/1'));
    expect(output).toContain('\u001B[2K          ████      ██████ ██████\n');
    expect(output).toContain('\u001B[2K  0:01 elapsed       1%         1:00 total\n');
    expect(output).toContain('\u001B[2K  [space] pause   [s] skip   [q] quit   [m] mute\n');
    expect(output).toContain(
      `✅ Work complete.\n${setTitle('☕ 1:00 · Break 1/1')}\u001B[2K  ☕ BREAK`,
    );
    expect(output).toContain('\u001B[15A\u001B[2K  🍅 WORK');
    expect(output).not.toContain('\u001B[31m');
    expect(output).not.toContain('started');
    expect(
      output.endsWith(`✅ Break complete.\n${SHOW_CURSOR}${RESTORE_TITLE}🎉 Pomodoro complete.\n`),
    ).toBe(true);
    expect(stdin.rawModes).toEqual([true, false]);
    expect(processEvents.listenerCount()).toBe(0);
    expect(events).toEqual([
      'create-sound-player',
      'confirm',
      'play:work',
      'play:break:completion-notice',
      'set-exit-code:0',
      'shutdown:complete',
      `schedule-exit:0:${COMPLETION_SHUTDOWN_DEADLINE_MS}`,
    ]);
  });

  test('色が有効な場合は作業を赤、休憩を緑で表示する', async () => {
    const { output } = await runInteractive(
      ['--work', '1', '--break', '1', '--loop', '1', '--final-break'],
      new Map(),
      { color: true },
    );

    expect(output).toContain('\u001B[31m🍅 WORK\u001B[39m');
    expect(output).toContain('\u001B[32m☕ BREAK\u001B[39m');
  });

  test('spaceで一時停止を表示し、もう一度押すと再開して完了する', async () => {
    const { output } = await runInteractive(
      ['--work', '1', '--break', '1', '--loop', '1'],
      new Map([
        [4, ' '],
        [44, ' '],
      ]),
    );

    expect(output).toContain('\u001B[2K  🍅 WORK PAUSED               Cycle 1 / 1\n');
    expect(output).toContain('\u001B[2K  [space] resume   [s] skip   [q] quit   [m] mute\n');
    expect(output).toContain('\u001B[2K  0:01 elapsed       1%         1:00 total\n');
    expect(output).toContain('✅ Work complete.');
  });

  test('sでフェーズをskipし、音を鳴らさずにskipした行を残す', async () => {
    const { events, exitCode, output } = await runInteractive(
      ['--work', '1', '--break', '1', '--loop', '1', '--final-break'],
      new Map([
        [1, 's'],
        [3, 'S'],
      ]),
    );

    expect(exitCode).toBe(0);
    expect(output).toContain('⏩ Work skipped.\n');
    expect(output).toContain('⏩ Break skipped.\n');
    expect(output).not.toContain('complete.\n\u001B');
    expect(events).toEqual([
      'create-sound-player',
      'confirm',
      'set-exit-code:0',
      'shutdown:complete',
      `schedule-exit:0:${COMPLETION_SHUTDOWN_DEADLINE_MS}`,
    ]);
  });

  test.each([
    { exitCode: INTERRUPTED_EXIT_CODE, key: '\u0003', name: 'Ctrl+C' },
    { exitCode: 0, key: 'q', name: 'q' },
  ])(
    '$nameでタイマーを止め、端末を元に戻して終了コード$exitCodeで終了する',
    async ({ exitCode, key }) => {
      const result = await runInteractive([], new Map([[1, key]]));

      expect(result.exitCode).toBe(exitCode);
      expect(result.output.endsWith(`${SHOW_CURSOR}${RESTORE_TITLE}`)).toBe(true);
      expect(result.stdin.rawModes).toEqual([true, false]);
      expect(result.processEvents.listenerCount()).toBe(0);
      expect(result.events).toEqual([
        'create-sound-player',
        'confirm',
        `set-exit-code:${exitCode}`,
        'shutdown:abort',
        `schedule-exit:${exitCode}:${SHUTDOWN_DEADLINE_MS}`,
      ]);
    },
  );

  test.each([
    { arguments_: ['--no-title'], config: undefined, name: '--no-title' },
    { arguments_: [], config: '{"title": false}', name: 'title: false' },
    { arguments_: ['--no-title'], config: '{"title": true}', name: '--no-titleとtitle: true' },
  ])(
    '$nameではタイトルを保存も変更もせず、カーソルだけを戻して終了する',
    async ({ arguments_, config }) => {
      const result = await runInteractive(
        [...arguments_, '--work', '1', '--loop', '1'],
        undefined,
        {
          configPath: '/config/pomotty/config.json',
          readConfigFile: () => Promise.resolve(config),
        },
      );

      expect(result.exitCode).toBe(0);
      expect(result.output).toContain(HIDE_CURSOR);
      expect(result.output).not.toContain('\u001B]');
      expect(result.output).not.toContain(SAVE_TITLE);
      expect(result.output).not.toContain(RESTORE_TITLE);
      expect(result.output.endsWith(`${SHOW_CURSOR}🎉 Pomodoro complete.\n`)).toBe(true);
    },
  );

  test('設定ファイルにtitleを書かなければタイトルを更新する', async () => {
    const result = await runInteractive(['--work', '1', '--loop', '1'], undefined, {
      configPath: '/config/pomotty/config.json',
      readConfigFile: () => Promise.resolve('{"mute": true}'),
    });

    expect(result.output).toContain(`${SAVE_TITLE}${setTitle('🍅 1:00 · Work 1/1')}`);
    expect(result.output.endsWith(`${SHOW_CURSOR}${RESTORE_TITLE}🎉 Pomodoro complete.\n`)).toBe(
      true,
    );
  });

  test('期限到達済みの最後の休憩でqを押すと、終了より完了を優先する', async () => {
    let currentTime = 0;
    const stdin = createTtyInput(),
      harness = createHarness(
        ['--work', '1', '--break', '1', '--loop', '1', '--final-break'],
        {
          color: false,
          interactive: true,
          now: () => currentTime,
          processEvents: createProcessEvents(),
          sleep: () => {
            // 1回目の待機で作業の期限を過ぎ、2回目の待機で休憩の期限を過ぎてからqを押す
            currentTime += MINUTE_MS;

            if (currentTime > MINUTE_MS) {
              stdin.emit('keypress', 'q', { name: 'q' });
            }

            return Promise.resolve();
          },
          stdin,
        },
        createTerminalStdout(),
      ),
      exitCode = await runCli(harness.parameters);

    expect(exitCode).toBe(0);
    expect(harness.events).toEqual([
      'create-sound-player',
      'confirm',
      'play:work',
      'play:break:completion-notice',
      'set-exit-code:0',
      'shutdown:complete',
      `schedule-exit:0:${COMPLETION_SHUTDOWN_DEADLINE_MS}`,
    ]);
  });

  test.each([
    { exitCode: 129, signal: 'SIGHUP' },
    { exitCode: 130, signal: 'SIGINT' },
    { exitCode: 143, signal: 'SIGTERM' },
  ])(
    '$signalを受け取ると端末を元に戻して終了コード$exitCodeで終了する',
    async ({ exitCode, signal }) => {
      const processEvents = createProcessEvents(),
        harness = createHarness(
          [],
          {
            color: false,
            interactive: true,
            processEvents,
            sleep: () => {
              processEvents.emit(signal);
              return Promise.resolve();
            },
            stdin: createTtyInput(),
          },
          createTerminalStdout(),
        ),
        result = await runCli(harness.parameters);

      expect(result).toBe(exitCode);
      expect(processEvents.listenerCount()).toBe(0);
      expect(harness.events).toContain(`set-exit-code:${exitCode}`);
    },
  );

  test('終了処理を経ずにプロセスが終了するときはカーソルを同期的に戻す', async () => {
    const processEvents = createProcessEvents(),
      stdout = Object.assign(createTerminalStdout(), { fd: -1 }),
      harness = createHarness(
        [],
        {
          color: false,
          interactive: true,
          processEvents,
          sleep: () => {
            // 書き込めないfdでも例外にせず、exitの保険を実行できる
            processEvents.emit('exit');
            return Promise.reject(new Error('stop'));
          },
          stdin: createTtyInput(),
        },
        stdout,
      );

    await expect(runCli(harness.parameters)).rejects.toThrow('stop');
    expect(processEvents.listenerCount()).toBe(0);
  });

  test('端末幅が変わると旧画面を消さずに新しい幅の画面を追記する', async () => {
    const stdout = createTerminalStdout();
    let resized = false;
    const harness = createHarness(
      [],
      {
        color: false,
        interactive: true,
        processEvents: createProcessEvents(),
        sleep: () => {
          if (!resized) {
            resized = true;
            stdout.columns = 30;
            stdout.resize();
          }

          return Promise.reject(new Error('stop'));
        },
        stdin: createTtyInput(),
      },
      stdout,
    );

    await expect(runCli(harness.parameters)).rejects.toThrow('stop');
    expect(stdout.output()).toContain(
      '[m] mute\n\u001B[2K🍅 WORK  1/3\n\u001B[2K25:00 left · 0%\n',
    );
  });

  test('ロゴが収まらない幅の端末では短い見出しを表示する', async () => {
    const stdout = Object.assign(createTerminalStdout(), { columns: 40 }),
      harness = createHarness(
        [],
        { confirmStart: () => Promise.resolve(false), interactive: true },
        stdout,
      );

    await runCli(harness.parameters);

    expect(stdout.output()).toBe('\n  🍅 pomotty\n\n⏹️ Work was not started.\n');
  });

  test('標準出力が端末でない場合はフェーズの開始と完了を1行ずつ出力する', async () => {
    const result = await runCliFor(
      ['--work', '1', '--break', '1', '--loop', '1', '--final-break'],
      { stdin: createTtyInput() },
    );

    expect(result.output).toBe(
      `${LOGO}\n🍅 Work started (1 min)\n✅ Work complete.\n☕ Break started (1 min)\n✅ Break complete.\n🎉 Pomodoro complete.\n`,
    );
  });

  test('最後の休憩を指定しない場合は、最後の作業の完了で完了通知を鳴らして終了する', async () => {
    const result = await runCliFor(['--work', '1', '--break', '1', '--loop', '1'], {
      stdin: createTtyInput(),
    });

    expect(result.elapsedMs).toBe(MINUTE_MS);
    expect(result.output).toBe(
      `${LOGO}\n🍅 Work started (1 min)\n✅ Work complete.\n🎉 Pomodoro complete.\n`,
    );
    expect(result.events).toContain('play:work:completion-notice');
  });
});
