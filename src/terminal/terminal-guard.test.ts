import { describe, expect, test } from 'vitest';
import { mkdtempSync, openSync, closeSync, readFileSync, rmSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import type { ProcessEvents, TerminalGuard, TerminationSignal } from './terminal-guard.ts';
import { createTerminalGuard, watchTerminationSignals } from './terminal-guard.ts';
import path from 'node:path';
import { tmpdir } from 'node:os';

const HIDE_CURSOR = '\u001B[?25l',
  SHOW_CURSOR = '\u001B[?25h',
  SAVE_TITLE = '\u001B[22;0t',
  RESTORE_TITLE = '\u001B[23;0t',
  /** OSC 0でタイトルを設定する制御列です。 */
  setTitle = (title: string): string => `\u001B]0;${title}\u0007`,
  /** 一時ファイルをファイル記述子として開き、書き込まれた内容を返します。 */
  withTemporaryFd = (run: (fd: number) => void): string => {
    const directory = mkdtempSync(path.join(tmpdir(), 'pomotty-guard-')),
      file = path.join(directory, 'terminal'),
      fd = openSync(file, 'w');

    try {
      run(fd);
      return readFileSync(file, 'utf8');
    } finally {
      closeSync(fd);
      rmSync(directory, { force: true, recursive: true });
    }
  },
  /** 登録されたリスナーを数え、イベントを発生させられる偽のプロセスを作成します。 */
  createProcessEvents = (): ProcessEvents & {
    readonly emit: (event: string) => void;
    readonly listenerCount: (event: string) => number;
  } => {
    const emitter = new EventEmitter();

    return {
      emit: (event) => {
        emitter.emit(event);
      },
      listenerCount: (event) => emitter.listenerCount(event),
      off: (event, listener) => emitter.off(event, listener),
      on: (event, listener) => emitter.on(event, listener),
    };
  },
  /** 端末の状態を管理する処理と、書き込みとシグナルの記録を作成します。 */
  createGuard = (
    fd?: number,
    title = true,
  ): {
    readonly guard: TerminalGuard;
    readonly processEvents: ReturnType<typeof createProcessEvents>;
    readonly signals: readonly TerminationSignal[];
    readonly writes: readonly string[];
  } => {
    const processEvents = createProcessEvents(),
      signals: TerminationSignal[] = [],
      writes: string[] = [],
      guard = createTerminalGuard({
        onSignal: (signal) => {
          signals.push(signal);
        },
        processEvents,
        terminal: { fd, on: () => true, write: () => true },
        title,
        write: (output) => {
          writes.push(output);
        },
      });

    return { guard, processEvents, signals, writes };
  };

describe('端末の状態の管理', () => {
  test('作成時にSIGHUP、SIGINT、SIGTERMを捕捉し、既定の終了の代わりにonSignalへ渡す', () => {
    const { processEvents, signals } = createGuard();

    processEvents.emit('SIGTERM');
    processEvents.emit('SIGHUP');
    processEvents.emit('SIGINT');

    expect(signals).toEqual(['SIGTERM', 'SIGHUP', 'SIGINT']);
    expect(processEvents.listenerCount('exit')).toBe(0);
  });

  test('カーソルは1回だけ隠し、隠している間だけexitの保険を登録する', () => {
    const { guard, processEvents, writes } = createGuard();

    guard.hideCursor();
    guard.hideCursor();

    expect(writes).toEqual([HIDE_CURSOR]);
    expect(processEvents.listenerCount('exit')).toBe(1);
  });

  test('解除するとカーソルを表示し直し、登録したリスナーをすべて解除する', () => {
    const { guard, processEvents, signals, writes } = createGuard();

    guard.hideCursor();
    guard.release();
    guard.release();
    processEvents.emit('SIGTERM');

    expect(writes).toEqual([HIDE_CURSOR, SHOW_CURSOR]);
    expect(signals).toEqual([]);

    for (const event of ['exit', 'SIGHUP', 'SIGINT', 'SIGTERM']) {
      expect(processEvents.listenerCount(event)).toBe(0);
    }
  });

  test('カーソルを隠していなければ、解除してもカーソルの制御列を書き込まない', () => {
    const { guard, writes } = createGuard();

    guard.release();

    expect(writes).toEqual([]);
  });

  test('解除後はカーソルを隠さない', () => {
    const { guard, processEvents, writes } = createGuard();

    guard.release();
    guard.hideCursor();

    expect(writes).toEqual([]);
    expect(processEvents.listenerCount('exit')).toBe(0);
  });

  test('exitではファイル記述子へ同期的にカーソルの表示を書き込む', () => {
    const written = withTemporaryFd((fd) => {
      const { guard, processEvents } = createGuard(fd);

      guard.hideCursor();
      processEvents.emit('exit');
    });

    expect(written).toBe(SHOW_CURSOR);
  });

  test('ファイル記述子がない、または書き込めない場合もexitで例外を投げない', () => {
    for (const fd of [undefined, -1]) {
      const { guard, processEvents } = createGuard(fd);

      guard.hideCursor();

      expect(() => {
        processEvents.emit('exit');
      }).not.toThrow();
    }
  });
});

describe('ターミナルのタイトル', () => {
  test('最初の設定で元のタイトルを保存してから設定し、exitの保険を登録する', () => {
    const { guard, processEvents, writes } = createGuard();

    guard.setTitle('🍅 25:00 · Work 1/3');

    expect(writes).toEqual([SAVE_TITLE, setTitle('🍅 25:00 · Work 1/3')]);
    expect(processEvents.listenerCount('exit')).toBe(1);
  });

  test('直前と同じタイトルは書き込まず、変わったタイトルだけを保存し直さずに設定する', () => {
    const { guard, writes } = createGuard();

    guard.setTitle('a');
    guard.setTitle('a');
    guard.setTitle('b');
    guard.setTitle('b');

    expect(writes).toEqual([SAVE_TITLE, setTitle('a'), setTitle('b')]);
  });

  test('カーソルとタイトルの両方を変えても、exitの保険は1つだけ登録する', () => {
    const { guard, processEvents } = createGuard();

    guard.hideCursor();
    guard.setTitle('a');

    expect(processEvents.listenerCount('exit')).toBe(1);
  });

  test('解除するとカーソルを表示し直してタイトルを復元し、リスナーをすべて解除する', () => {
    const { guard, processEvents, writes } = createGuard();

    guard.hideCursor();
    guard.setTitle('a');
    guard.release();
    guard.release();

    expect(writes).toEqual([HIDE_CURSOR, SAVE_TITLE, setTitle('a'), SHOW_CURSOR + RESTORE_TITLE]);

    for (const event of ['exit', 'SIGHUP', 'SIGINT', 'SIGTERM']) {
      expect(processEvents.listenerCount(event)).toBe(0);
    }
  });

  test('タイトルだけを設定した場合は、解除してもカーソルの制御列を書き込まない', () => {
    const { guard, writes } = createGuard();

    guard.setTitle('a');
    guard.release();

    expect(writes).toEqual([SAVE_TITLE, setTitle('a'), RESTORE_TITLE]);
  });

  test('作成時のtitleがfalseなら、タイトルを保存も設定も復元もしない', () => {
    const { guard, processEvents, writes } = createGuard(undefined, false);

    guard.setTitle('a');

    expect(writes).toEqual([]);
    expect(processEvents.listenerCount('exit')).toBe(0);

    guard.hideCursor();
    guard.release();

    expect(writes).toEqual([HIDE_CURSOR, SHOW_CURSOR]);
  });

  test('解除後はタイトルを保存も設定もしない', () => {
    const { guard, processEvents, writes } = createGuard();

    guard.release();
    guard.setTitle('a');

    expect(writes).toEqual([]);
    expect(processEvents.listenerCount('exit')).toBe(0);
  });

  test('exitではファイル記述子へ同期的にカーソルの表示とタイトルの復元を書き込む', () => {
    const written = withTemporaryFd((fd) => {
      const { guard, processEvents } = createGuard(fd);

      guard.hideCursor();
      guard.setTitle('a');
      processEvents.emit('exit');
    });

    expect(written).toBe(SHOW_CURSOR + RESTORE_TITLE);
  });

  test('タイトルだけを設定した場合、exitではタイトルの復元だけを書き込む', () => {
    const written = withTemporaryFd((fd) => {
      const { guard, processEvents } = createGuard(fd);

      guard.setTitle('a');
      processEvents.emit('exit');
    });

    expect(written).toBe(RESTORE_TITLE);
  });
});

describe('終了シグナルの捕捉', () => {
  test('SIGHUP、SIGINT、SIGTERMを既定の終了の代わりにonSignalへ渡し、解除後は渡さない', () => {
    const processEvents = createProcessEvents(),
      signals: TerminationSignal[] = [],
      stopWatching = watchTerminationSignals({
        onSignal: (signal) => {
          signals.push(signal);
        },
        processEvents,
      });

    processEvents.emit('SIGINT');
    processEvents.emit('SIGHUP');
    processEvents.emit('SIGTERM');
    stopWatching();
    stopWatching();
    processEvents.emit('SIGHUP');

    expect(signals).toEqual(['SIGINT', 'SIGHUP', 'SIGTERM']);

    for (const event of ['exit', 'SIGHUP', 'SIGINT', 'SIGTERM']) {
      expect(processEvents.listenerCount(event)).toBe(0);
    }
  });
});
