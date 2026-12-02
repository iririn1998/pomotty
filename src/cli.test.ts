import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { VERSION } from '#src/cli/constants.ts';

type CliProcessResult = {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
  readonly stdout: string;
};

type CliProcessOptions = {
  /** 標準入力へ書き込む文字列です。省略時は標準入力を直ちに閉じます。 */
  readonly input?: string;

  /** 子プロセスの起動直後に、stdoutの読み取り側を閉じる場合は`true`です。 */
  readonly closeStdout?: boolean;

  /** 標準の設定ファイルを探すディレクトリです。省略時は空の一時ディレクトリです。 */
  readonly configHome?: string;
};

/** 端末の入力の扱いを決めるローカルフラグです。 */
type InputFlags = {
  readonly ECHO: boolean;
  readonly ICANON: boolean;
  readonly ISIG: boolean;
};

/** 疑似端末でCLIを起動し、シグナルで終了させた結果です。 */
type PseudoTerminalResult = {
  /** CLIの終了後の端末の入力設定です。 */
  readonly after: InputFlags;

  /** CLIの起動前の端末の入力設定です。 */
  readonly before: InputFlags;

  /** シグナルを送る直前の端末の入力設定です。 */
  readonly during: InputFlags;

  /** 終了コードです。シグナルで強制終了された場合は負のシグナル番号、時間切れは`null`です。 */
  readonly exitCode: number | null;

  /** CLIが端末へ書き込んだ内容です。 */
  readonly output: string;

  /** 終了後の端末属性が、起動前とすべて一致するかを示します。 */
  readonly restored: boolean;
};

let temporaryDirectory = '';

const CLI_PATH = fileURLToPath(new URL('cli.ts', import.meta.url)),
  PSEUDO_TERMINAL_HELPER_PATH = fileURLToPath(
    new URL('pseudo-terminal.test-helper.py', import.meta.url),
  ),
  PROCESS_TIMEOUT_MS = 10_000,
  /**
   * Python 3の実行ファイルの絶対パスを返します。
   *
   * CLIには再生コマンドを探索できない空のPATHを渡すため、PATHから探すのは
   * ここだけにして、疑似端末の補助スクリプトは絶対パスで起動します。
   */
  resolvePython = async (): Promise<string> => {
    try {
      const { stdout } = await promisify(execFile)('python3', [
        '-c',
        'import sys; print(sys.executable)',
      ]);

      return stdout.trim();
    } catch (error) {
      throw new Error('疑似端末のテストにはpython3が必要です。', { cause: error });
    }
  },
  /**
   * 疑似端末を標準入出力としてCLIを起動し、`waitFor`が表示されたら`signal`を送ります。
   *
   * 実際の端末の入力設定（termios）がCLIの終了後に戻っているかを確かめるため、
   * 疑似端末を開いたまま終了後の属性を調べる補助スクリプトを使います。
   */
  runCliInPseudoTerminal = (
    python: string,
    arguments_: readonly string[],
    { signal, waitFor }: { readonly signal: NodeJS.Signals; readonly waitFor: string },
  ): Promise<PseudoTerminalResult> =>
    new Promise((resolve, reject) => {
      const configHome = path.join(temporaryDirectory, 'empty'),
        child = spawn(
          python,
          [PSEUDO_TERMINAL_HELPER_PATH, waitFor, signal, process.execPath, CLI_PATH, ...arguments_],
          {
            env: { ...process.env, APPDATA: configHome, PATH: '', XDG_CONFIG_HOME: configHome },
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        ),
        timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error('疑似端末の補助スクリプトが終了しませんでした。'));
        }, PROCESS_TIMEOUT_MS);
      let stderr = '',
        stdout = '';

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.on('error', reject);
      child.on('close', (exitCode) => {
        clearTimeout(timer);

        if (exitCode === 0) {
          resolve(JSON.parse(stdout) as PseudoTerminalResult);
        } else {
          reject(new Error(`疑似端末の補助スクリプトが失敗しました: ${stderr}`));
        }
      });
    }),
  /**
   * 実際のNode.jsでCLIを起動し、終了を待ちます。
   *
   * 偽の端末やspawnを使う単体テストでは通らない、実際のstdin、stdout、
   * イベントループの終了を確認します。
   */
  runCliProcess = (
    arguments_: readonly string[],
    {
      closeStdout = false,
      configHome = path.join(temporaryDirectory, 'empty'),
      input,
    }: CliProcessOptions = {},
  ): Promise<CliProcessResult> =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI_PATH, ...arguments_], {
          // 実機の再生コマンドを起動しないよう、探索対象のPATHを空にします。
          // 利用者本人の設定ファイルを読まないよう、標準の設定ファイルの場所も差し替えます。
          env: { ...process.env, APPDATA: configHome, PATH: '', XDG_CONFIG_HOME: configHome },
          stdio: 'pipe',
        }),
        timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error('CLI did not exit'));
        }, PROCESS_TIMEOUT_MS);
      let stderr = '',
        stdout = '';

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });

      if (closeStdout) {
        child.stdout.destroy();
      } else {
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
          stdout += chunk;
        });
      }

      child.stdin.on('error', () => {
        // 子プロセスが先に終了した場合のEPIPEは結果に影響しません。
      });
      child.stdin.end(input);
      child.on('error', reject);
      child.on('close', (exitCode, signal) => {
        clearTimeout(timer);
        resolve({ exitCode, signal, stderr, stdout });
      });
    });

beforeAll(async () => {
  temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'pomotty-cli-'));
});

afterAll(async () => {
  await rm(temporaryDirectory, { force: true, recursive: true });
});

test('開始確認中にstdinが閉じると、作業を開始せず終了コード0で終える', async () => {
  const result = await runCliProcess([]);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain('Start working?');
  expect(result.stdout.endsWith('⏹️ Work was not started.\n')).toBe(true);
  expect(result.stderr).toBe('');
});

test('--notifyでは通知コマンドを解決してから開始確認を表示し、作業を開始せずに終えても通知しない', async () => {
  const result = await runCliProcess(['--notify']);

  expect(result.exitCode).toBe(0);
  expect(result.stdout.endsWith('⏹️ Work was not started.\n')).toBe(true);
  expect(result.stderr).toBe('');
});

test('非TTYではstdinのEnterで作業を開始し、stdoutが閉じていれば終了コード0で終える', async () => {
  // 最短1分のタイマーを開始した後、stdoutのEPIPEでタイマーを待たずに終了する。
  const result = await runCliProcess(['--work', '1', '--break', '1', '--loop', '1'], {
    closeStdout: true,
    input: '\n',
  });

  expect(result).toMatchObject({ exitCode: 0, stderr: '' });
});

test('stdoutが閉じていてもヘルプ表示は未処理例外にならず終了コード0で終える', async () => {
  const result = await runCliProcess(['--help'], { closeStdout: true });

  expect(result).toMatchObject({ exitCode: 0, stderr: '' });
});

test('ヘルプを表示して終了コード0で終える', async () => {
  const result = await runCliProcess(['--help']);

  expect(result.exitCode).toBe(0);
  expect(result.stdout.startsWith('Pomotty CLI\n')).toBe(true);
});

test('バージョンを表示して終了コード0で終える', async () => {
  const result = await runCliProcess(['--version']);

  expect(result).toEqual({
    exitCode: 0,
    signal: null,
    stderr: '',
    stdout: `${VERSION}\n`,
  });
});

test('不正な引数は開始確認を表示せず終了コード2で終える', async () => {
  const result = await runCliProcess(['--work', '0']);

  expect(result).toEqual({
    exitCode: 2,
    signal: null,
    stderr: 'Error: --work requires an integer from 1 to 1440.\n',
    stdout: '',
  });
});

test('標準の場所の設定ファイルを読み、プリセット一覧に反映する', async () => {
  const configHome = path.join(temporaryDirectory, 'home');

  await mkdir(path.join(configHome, 'pomotty'), { recursive: true });
  await writeFile(
    path.join(configHome, 'pomotty', 'config.json'),
    '{"defaultPreset": "focus", "presets": {"focus": {"work": 40}}}',
  );

  const result = await runCliProcess(['--list-presets'], { configHome });

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain('* focus    work 40  break 5   loop 3  config\n');
  expect(result.stderr).toBe('');
});

test('--configで指定したファイルが不正なら終了コード1で終える', async () => {
  const configPath = path.join(temporaryDirectory, 'broken.json');

  await writeFile(configPath, '{"wrok": 25}');

  const result = await runCliProcess(['--config', configPath]);

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toMatch(/^Error: Invalid config file ".+": Unknown key "wrok"\.\n$/u);
  expect(result.stdout).toBe('');
});

// Windowsには疑似端末とtermiosがないため、POSIXの環境だけで確かめます。
describe.skipIf(process.platform === 'win32')('疑似端末', () => {
  let python = '';

  beforeAll(async () => {
    python = await resolvePython();
  });

  test.each([
    { exitCode: 129, signal: 'SIGHUP' },
    { exitCode: 130, signal: 'SIGINT' },
    { exitCode: 143, signal: 'SIGTERM' },
  ] as const)(
    '開始確認中に$signalを受けると、端末の入力設定を起動前へ戻して終了コード$exitCodeで終える',
    async ({ exitCode, signal }) => {
      const result = await runCliInPseudoTerminal(python, [], {
        signal,
        waitFor: 'Start working?',
      });

      expect(result.output).toContain('Start working?');
      // 確認中はraw modeで、入力した文字を表示せずに1文字ずつ読み取る
      expect(result.during).toEqual({ ECHO: false, ICANON: false, ISIG: false });
      expect(result.after).toEqual({ ECHO: true, ICANON: true, ISIG: true });
      expect(result.restored).toBe(true);
      expect(result.exitCode).toBe(exitCode);
    },
  );
});
