import type { OutputStream, WriteOutput } from './output.ts';
import { writeSync } from 'node:fs';

/** 端末の状態を戻してから終了するために捕捉するシグナルです。 */
type TerminationSignal = 'SIGHUP' | 'SIGINT' | 'SIGTERM';

/** プロセスのイベントを登録・解除する処理です。 */
type ProcessEvents = {
  /** リスナーを登録します。 */
  readonly on: (event: 'exit' | TerminationSignal, listener: () => void) => unknown;

  /** リスナーを解除します。 */
  readonly off: (event: 'exit' | TerminationSignal, listener: () => void) => unknown;
};

/** 画面の表示中に変更した端末の状態を管理する処理です。 */
type TerminalGuard = {
  /** カーソルを隠します。2回目以降は何もしません。 */
  readonly hideCursor: () => void;

  /**
   * ターミナルのタブ／ウィンドウのタイトルを設定します。
   *
   * 最初の呼び出しで元のタイトルを端末のタイトルスタックへ保存し、直前と同じ
   * タイトルなら何も書き込みません。タイトルは制御文字を含まない文字列にします。
   * 作成時の`title`が`false`なら何もしません。
   */
  readonly setTitle: (title: string) => void;

  /**
   * 隠したカーソルを表示し、保存したタイトルを復元して、登録したリスナーを解除します。
   * 2回目以降は何もしません。
   */
  readonly release: () => void;
};

/** 終了シグナルを捕捉するときの値です。 */
type WatchTerminationSignalsParameters = {
  /** シグナルを受け取ったときに呼び出す処理です。 */
  readonly onSignal: (signal: TerminationSignal) => void;

  /** シグナルのイベントを登録するプロセスです。 */
  readonly processEvents: ProcessEvents;
};

/** 端末の状態を管理するときの値です。 */
type TerminalGuardParameters = WatchTerminationSignalsParameters & {
  /** 終了とシグナルのイベントを登録するプロセスです。 */
  readonly processEvents: ProcessEvents;

  /** カーソルを操作する端末です。 */
  readonly terminal: OutputStream;

  /** タブ／ウィンドウのタイトルを変更するかを示します。`false`なら`setTitle`は何もしません。 */
  readonly title: boolean;

  /** 標準出力へ書き込む処理です。 */
  readonly write: WriteOutput;
};

/** 変更した端末の状態です。 */
type ChangedState = {
  /** カーソルを隠しているかを示します。 */
  readonly cursorHidden: boolean;

  /** 元のタイトルを保存しているかを示します。 */
  readonly titleSaved: boolean;
};

const HIDE_CURSOR = '\u001B[?25l',
  SHOW_CURSOR = '\u001B[?25h',
  /** アイコン名とウィンドウタイトルを、xterm系の端末のタイトルスタックへ保存します。 */
  SAVE_TITLE = '\u001B[22;0t',
  /** タイトルスタックから、保存したアイコン名とウィンドウタイトルを復元します。 */
  RESTORE_TITLE = '\u001B[23;0t',
  TERMINATION_SIGNALS: readonly TerminationSignal[] = ['SIGHUP', 'SIGINT', 'SIGTERM'],
  /**
   * アイコン名とウィンドウタイトルを設定するOSC 0の制御列を返します。
   *
   * タブのタイトルにアイコン名を使う端末もあるため、両方を設定します。
   * 終端には、STより広く対応しているBELを使います。
   */
  titleSequence = (title: string): string => `\u001B]0;${title}\u0007`,
  /** 変更した端末の状態を元に戻す制御列を返します。 */
  restoreSequence = ({ cursorHidden, titleSaved }: ChangedState): string => {
    let sequence = '';

    if (cursorHidden) {
      sequence += SHOW_CURSOR;
    }

    if (titleSaved) {
      sequence += RESTORE_TITLE;
    }

    return sequence;
  },
  /**
   * 変更した端末の状態を同期的に元に戻す処理を作成します。
   *
   * 通常の終了処理を経ずにプロセスが終了する場合の保険として`exit`イベントで
   * 使うため、非同期の書き込みではなくファイル記述子へ直接書き込みます。
   */
  createSyncRestorer =
    (terminal: OutputStream, changedState: () => ChangedState): (() => void) =>
    () => {
      if (terminal.fd === undefined) {
        return;
      }

      try {
        writeSync(terminal.fd, restoreSequence(changedState()));
      } catch {
        // 端末が閉じている場合は戻せないため、何もしません。
      }
    },
  /**
   * SIGHUP、SIGINT、SIGTERMのリスナーを登録し、既定動作で即座に終了する代わりに
   * `onSignal`を呼び出します。
   *
   * Node.jsの既定動作では、SIGINTとSIGTERMはraw modeなどの端末の設定を戻してから
   * 終了しますが、SIGHUPは戻さずに終了します。端末の設定を変更している間は
   * シグナルを捕捉し、通常の終了処理で元に戻せるようにします。
   * 戻り値の処理でリスナーを解除します。2回目以降は何もしません。
   */
  watchTerminationSignals = ({
    onSignal,
    processEvents,
  }: WatchTerminationSignalsParameters): (() => void) => {
    const handlers = TERMINATION_SIGNALS.map((signal) => {
      const handler = (): void => {
        onSignal(signal);
      };

      processEvents.on(signal, handler);
      return [signal, handler] as const;
    });
    let stopped = false;

    return () => {
      if (stopped) {
        return;
      }

      stopped = true;

      for (const [signal, handler] of handlers) {
        processEvents.off(signal, handler);
      }
    };
  },
  /**
   * 画面の表示中に変更した端末の状態を管理します。
   *
   * 作成時に`watchTerminationSignals`でSIGHUP、SIGINT、SIGTERMを捕捉し、
   * 通常の終了処理で端末を戻せるようにします。カーソルを隠すかタイトルを
   * 設定してから解除するまでの間は、`exit`イベントでも同期的に元に戻します。
   */
  createTerminalGuard = ({
    onSignal,
    processEvents,
    terminal,
    title: titleEnabled,
    write,
  }: TerminalGuardParameters): TerminalGuard => {
    let cursorHidden = false,
      currentTitle: string | undefined,
      exitHookRegistered = false,
      released = false;

    const changedState = (): ChangedState => ({
        cursorHidden,
        titleSaved: currentTitle !== undefined,
      }),
      restoreSync = createSyncRestorer(terminal, changedState),
      registerExitHook = (): void => {
        if (exitHookRegistered) {
          return;
        }

        exitHookRegistered = true;
        processEvents.on('exit', restoreSync);
      },
      stopWatchingSignals = watchTerminationSignals({ onSignal, processEvents });

    return {
      hideCursor: () => {
        if (cursorHidden || released) {
          return;
        }

        cursorHidden = true;
        registerExitHook();
        write(HIDE_CURSOR);
      },
      release: () => {
        if (released) {
          return;
        }

        released = true;
        stopWatchingSignals();

        if (exitHookRegistered) {
          write(restoreSequence(changedState()));
          processEvents.off('exit', restoreSync);
        }
      },
      setTitle: (title) => {
        if (!titleEnabled || released || title === currentTitle) {
          return;
        }

        if (currentTitle === undefined) {
          registerExitHook();
          write(SAVE_TITLE);
        }

        currentTitle = title;
        write(titleSequence(title));
      },
    };
  };

export { createTerminalGuard, watchTerminationSignals };
export type { ProcessEvents, TerminalGuard, TerminationSignal };
