import type {
  CompletionNotifier,
  CompletionNotifierFactories,
} from '#src/notification/completion-notifier.ts';
import type { ConfirmWorkStartParameters, SelectionInput } from '#src/terminal/input.ts';
import { MILLISECONDS_PER_MINUTE, runPomodoroTimer } from '#src/timer/timer.ts';
import type { Now, Sleep } from '#src/timer/timer.ts';
import type { ProgressViewParameters, StopReason, TimerView } from '#src/cli/progress-view.ts';
import { createStandardOutput, isBrokenPipe } from '#src/terminal/output.ts';
import { OPTIONS } from '#src/cli/constants.ts';
import type { OutputStream } from '#src/terminal/output.ts';
import type { ReadConfigFile } from '#src/cli/request.ts';
import { confirmWorkStart } from '#src/terminal/input.ts';
import { createCliOutput } from '#src/terminal/render.ts';
import { createCompletionNotifier } from '#src/notification/completion-notifier.ts';
import { createDiagnosticWriter } from '#src/diagnostics/writer.ts';
import { createProgressView } from '#src/cli/progress-view.ts';
import process from 'node:process';
import { resolveCliRequest } from '#src/cli/request.ts';

/** CLIの標準エラー出力へ文字列を書き込む処理です。 */
type WriteError = (output: string) => void;

/** 作業開始を確認する処理へ渡す値です。`signal`は終了処理の開始時に中断します。 */
type ConfirmStartParameters = Required<
  Pick<ConfirmWorkStartParameters, 'onSignal' | 'processEvents' | 'signal' | 'write'>
>;

/** CLI実行時に差し替えられる処理を定義します。 */
type RunCliParameters = CompletionNotifierFactories & {
  /** Node.jsとスクリプトのパスを除いたCLI引数です。 */
  readonly arguments_?: readonly string[];

  /** 標準の設定ファイルのパスです。省略時は読みません（`--config`の指定は常に読みます）。 */
  readonly configPath?: string | undefined;

  /** 設定ファイルを読み込む処理です。省略時はファイルシステムから読みます。 */
  readonly readConfigFile?: ReadConfigFile;

  /** 作業開始を確認する処理です。 */
  readonly confirmStart?: (parameters: ConfirmStartParameters) => Promise<boolean>;

  /** 現在時刻を返す処理です。 */
  readonly now?: Now;

  /** タイマーのtick間隔だけ待機する処理です。 */
  readonly sleep?: Sleep;

  /** 標準出力です。 */
  readonly stdout?: OutputStream;

  /** タイマー実行中のキー入力を読み取る標準入力です。 */
  readonly stdin?: SelectionInput;

  /**
   * 残り時間の画面を同じ位置へ描き直し、キー操作を受け付けるかを示します。
   *
   * 省略時は標準入出力がどちらもTTYで、`TERM`が`dumb`でない場合に有効にします。
   * 無効の場合はフェーズの開始と完了だけを1行ずつ出力します。
   */
  readonly interactive?: boolean;

  /** 開始確認と画面の表示中に、終了とシグナルのイベントを登録するプロセスです。 */
  readonly processEvents?: ProgressViewParameters['processEvents'];

  /** 画面に色を付けるかを示します。省略時は`NO_COLOR`から判定します。 */
  readonly color?: boolean;

  /** CLIのエラーを書き込む処理です。 */
  readonly writeError?: WriteError;

  /** 戻り値の確定後に判明した出力失敗の終了コードを設定する処理です。 */
  readonly setExitCode?: (exitCode: number) => void;

  /** 親プロセスを期限後に強制終了する処理を登録します。 */
  readonly scheduleExit?: (exitCode: number, delayMs: number) => void;
};

const CLI_ARGUMENTS_START_INDEX = 2,
  FAILURE_EXIT_CODE = 1,
  SUCCESS_EXIT_CODE = 0,
  /** Ctrl+Cで中断したときの終了コードです。 */
  INTERRUPTED_EXIT_CODE = 130,
  /** タイマーを止めた理由ごとの終了コードです。シグナルは`128 + シグナル番号`です。 */
  STOP_EXIT_CODES: Readonly<Record<StopReason, number>> = {
    SIGHUP: 129,
    SIGINT: INTERRUPTED_EXIT_CODE,
    SIGTERM: 143,
    interrupt: INTERRUPTED_EXIT_CODE,
    quit: SUCCESS_EXIT_CODE,
  },
  /** 完了終了以外で、終了処理の開始から親プロセスを強制終了するまでの上限です。 */
  SHUTDOWN_DEADLINE_MS = 2000,
  /** 完了終了で、完了通知の猶予を含めて親プロセスを強制終了するまでの上限です。 */
  COMPLETION_SHUTDOWN_DEADLINE_MS = 5000,
  /** 出力失敗に対応する終了コードを返します。閉じたパイプは正常終了として扱います。 */
  exitCodeForOutputFailure = (error: unknown): number => {
    if (isBrokenPipe(error)) {
      return SUCCESS_EXIT_CODE;
    }

    return FAILURE_EXIT_CODE;
  },
  /**
   * 診断を1回だけ書き込み、失敗しても呼び出し元へ伝播させません。
   *
   * 診断を出力できなくても引数エラーは引数エラーなので、終了コードを
   * 変えてはならず、同じ出力先へ診断を書き直してもいけません。
   */
  emitDiagnostic = (writeError: WriteError, message: string): void => {
    try {
      writeError(message);
    } catch {
      // 出力先が閉じている場合など。ここで握りつぶすのが期待動作です。
    }
  },
  /** 期限に達しても親プロセスが残っていれば強制終了します。 */
  scheduleProcessExit = (exitCode: number, delayMs: number): void => {
    setTimeout(() => {
      // 終了しない子プロセスがあっても、期限で親プロセスを終了させるための最終手段です。
      // oxlint-disable-next-line unicorn/no-process-exit
      process.exit(exitCode);
    }, delayMs).unref();
  },
  /** プロセスの終了コードを設定します。 */
  setProcessExitCode = (exitCode: number): void => {
    process.exitCode = exitCode;
  },
  /**
   * タイマーを開始せずに文字列を標準出力へ書き込んで終了します。
   *
   * 出力先が閉じていれば、閉じたパイプだけを正常終了とします。
   */
  runPrint = (
    output: string,
    stdout: OutputStream | undefined,
    setExitCode: (exitCode: number) => void,
  ): number => {
    let exitCode = SUCCESS_EXIT_CODE;
    const writeOutput = createStandardOutput((error) => {
      exitCode = exitCodeForOutputFailure(error);
      setExitCode(exitCode);
    }, stdout);

    writeOutput(output);
    return exitCode;
  },
  /** 作業開始を確認し、指定回数のポモドーロサイクルを実行します。 */
  runCli = async ({
    arguments_ = process.argv.slice(CLI_ARGUMENTS_START_INDEX),
    configPath,
    confirmStart = confirmWorkStart,
    createDesktopNotifier,
    createSoundPlayer,
    now,
    scheduleExit = scheduleProcessExit,
    setExitCode = setProcessExitCode,
    sleep,
    stdin,
    stdout,
    interactive,
    processEvents = process,
    color,
    readConfigFile,
    writeError = createDiagnosticWriter(),
  }: RunCliParameters): Promise<number> => {
    const request = await resolveCliRequest({ arguments_, configPath, readConfigFile });

    if (request.kind === 'error') {
      emitDiagnostic(writeError, request.message);
      return request.exitCode;
    }

    if (request.kind === 'print') {
      return runPrint(request.output, stdout, setExitCode);
    }

    const controller = new AbortController();
    let notifier: CompletionNotifier | undefined,
      shutdownExitCode: number | undefined,
      view: TimerView | undefined;

    /**
     * 終了処理を1回だけ開始します。
     *
     * 最初の呼び出しで終了コードを固定し、確認待ちとタイマーを中断して、
     * 再生中・通知中の子プロセスへ終了要求を送ります。親プロセスは期限に達すると
     * 強制終了するため、終了しない子プロセスがあっても残り続けません。
     */
    const requestShutdown = (exitCode: number, complete: boolean): number => {
        if (shutdownExitCode !== undefined) {
          return shutdownExitCode;
        }

        shutdownExitCode = exitCode;
        setExitCode(exitCode);
        controller.abort();
        void notifier?.shutdown({ complete });

        if (complete) {
          scheduleExit(exitCode, COMPLETION_SHUTDOWN_DEADLINE_MS);
        } else {
          scheduleExit(exitCode, SHUTDOWN_DEADLINE_MS);
        }

        return exitCode;
      },
      writeOutput = createStandardOutput((error) => {
        requestShutdown(exitCodeForOutputFailure(error), false);
      }, stdout);

    try {
      notifier = createCompletionNotifier({
        createDesktopNotifier,
        createSoundPlayer,
        desktop: request.notify,
        values: request.values,
      });
      writeOutput(
        createCliOutput({
          columns: (stdout ?? process.stdout).columns,
          optionName: '',
          options: OPTIONS,
        }),
      );

      if (shutdownExitCode !== undefined) {
        return shutdownExitCode;
      }

      const confirmed = await confirmStart({
        onSignal: (signal) => requestShutdown(STOP_EXIT_CODES[signal], false),
        processEvents,
        signal: controller.signal,
        write: writeOutput,
      });

      if (shutdownExitCode !== undefined) {
        return shutdownExitCode;
      }

      if (!confirmed) {
        writeOutput('⏹️ Work was not started.\n');
        return requestShutdown(SUCCESS_EXIT_CODE, false);
      }

      const completionNotifier = notifier,
        settings = {
          breakDurationMs: request.values.break * MILLISECONDS_PER_MINUTE,
          finalBreak: request.finalBreak,
          loopCount: request.values.loop,
          workDurationMs: request.values.work * MILLISECONDS_PER_MINUTE,
        };

      view = createProgressView({
        color,
        interactive,
        muted: request.muted,
        onStop: (reason) => requestShutdown(STOP_EXIT_CODES[reason], false),
        processEvents,
        settings,
        stdin,
        stdout,
        title: request.title,
        write: writeOutput,
      });

      const timerView = view,
        result = await runPomodoroTimer({
          ...settings,
          bindControls: timerView.bindControls,
          now,
          onPhaseCompleted: (phase, completion) => {
            timerView.onPhaseCompleted(phase);
            completionNotifier.phaseCompleted(phase, completion, { muted: timerView.isMuted() });
          },
          onPhaseSkipped: timerView.onPhaseSkipped,
          onPhaseStarted: timerView.onPhaseStarted,
          onTick: timerView.onTick,
          signal: controller.signal,
          sleep,
        });

      view.finish();

      if (!result.completed) {
        return shutdownExitCode ?? FAILURE_EXIT_CODE;
      }

      writeOutput('🎉 Pomodoro complete.\n');
      return requestShutdown(SUCCESS_EXIT_CODE, true);
    } catch (error) {
      view?.finish();
      requestShutdown(FAILURE_EXIT_CODE, false);
      throw error;
    }
  };

export { COMPLETION_SHUTDOWN_DEADLINE_MS, INTERRUPTED_EXIT_CODE, SHUTDOWN_DEADLINE_MS, runCli };
export type { ConfirmStartParameters, RunCliParameters, WriteError };
