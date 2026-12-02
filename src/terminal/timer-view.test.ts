import { cellWidth, stringifyFrameLine } from './frame-line.ts';
import { createTimerFrame, createTimerTitle } from './timer-view.ts';
import type { TimerPhase, TimerSettings } from '#src/timer/state.ts';
import { describe, expect, test } from 'vitest';

const MINUTE_MS = 60_000,
  NOW = 1_700_000_000_000,
  DEFAULT_SETTINGS: TimerSettings = {
    breakDurationMs: 5 * MINUTE_MS,
    finalBreak: true,
    loopCount: 3,
    workDurationMs: 15 * MINUTE_MS,
  },
  /** タイトルのテストで使う、標準の作業時間と休憩時間の設定です。 */
  TITLE_SETTINGS: TimerSettings = {
    breakDurationMs: 5 * MINUTE_MS,
    finalBreak: false,
    loopCount: 3,
    workDurationMs: 25 * MINUTE_MS,
  },
  /** 指定した状態の画面を、色なしの文字列の配列として返します。 */
  frameFor = ({
    columns = 80,
    cycle = 1,
    muted = false,
    paused = false,
    phase = 'work',
    remainingMs,
    settings = DEFAULT_SETTINGS,
  }: {
    readonly columns?: number;
    readonly cycle?: number;
    readonly muted?: boolean;
    readonly paused?: boolean;
    readonly phase?: TimerPhase;
    readonly remainingMs: number;
    readonly settings?: TimerSettings;
  }): string[] =>
    createTimerFrame({
      columns,
      muted,
      now: NOW,
      settings,
      state: {
        completedPomodoros: 0,
        cycle,
        endsAt: NOW + remainingMs,
        paused,
        phase,
        remainingMs,
      },
    }).map((line) => stringifyFrameLine(line, false));

describe('標準の画面', () => {
  test('大きな残り時間、経過バー、サイクルのタイムラインを表示する', () => {
    expect(frameFor({ cycle: 2, remainingMs: 8 * MINUTE_MS + 42_000 })).toEqual([
      '  🍅 WORK                      Cycle 2 / 3',
      '',
      '          ██████    ██  ██ ██████',
      '          ██  ██ ██ ██  ██     ██',
      '          ██████    ██████ ██████',
      '          ██  ██ ██     ██ ██',
      '          ██████        ██ ██████',
      '',
      '  ━━━━━━━━━━━━━━━━────────────────────────',
      '  6:18 elapsed      42%        15:00 total',
      '',
      '  #1  ███████████████ █████  ✓',
      '  #2  ██████▎········ ·····  ◀ now',
      '  #3  ··············· ·····',
      '      work 15:00      break 5:00',
      '',
      '  [space] pause   [s] skip   [q] quit   [m] mute',
    ]);
  });

  test('休憩中は現在のサイクルの作業を完了済み、休憩を経過率で表示する', () => {
    const frame = frameFor({ cycle: 2, phase: 'break', remainingMs: 2.5 * MINUTE_MS });

    expect(frame[0]).toBe('  ☕ BREAK                     Cycle 2 / 3');
    expect(frame.slice(11, 14)).toEqual([
      '  #1  ███████████████ █████  ✓',
      '  #2  ███████████████ ██▌··  ◀ now',
      '  #3  ··············· ·····',
    ]);
  });

  test('サイクルが多い場合は現在の前後だけを表示し、省略した数を示す', () => {
    const frame = frameFor({
      cycle: 7,
      remainingMs: 90 * MINUTE_MS,
      settings: {
        breakDurationMs: 10 * MINUTE_MS,
        finalBreak: true,
        loopCount: 20,
        workDurationMs: 120 * MINUTE_MS,
      },
    });

    expect(frame.slice(2, 3)).toEqual(['  ████      ██████ ██████    ██████ ██████']);
    expect(frame.slice(9)).toEqual([
      '  30:00 elapsed     25%      2:00:00 total',
      '',
      '      ⋮ 4 done',
      '  #5  ██████████████████ ██  ✓',
      '  #6  ██████████████████ ██  ✓',
      '  #7  ████▌············· ··  ◀ now',
      '  #8  ·················· ··',
      '  #9  ·················· ··',
      '      ⋮ 11 more',
      '      work 2:00:00       break 10:00',
      '',
      '  [space] pause   [s] skip   [q] quit   [m] mute',
    ]);
  });

  test('作業の凡例がバーより長い場合は凡例を1行に並べる', () => {
    const frame = frameFor({
      remainingMs: MINUTE_MS,
      settings: {
        breakDurationMs: 60 * MINUTE_MS,
        finalBreak: true,
        loopCount: 1,
        workDurationMs: MINUTE_MS,
      },
    });

    expect(frame.at(-3)).toBe('      work 1:00 · break 1:00:00');
  });

  test('最後のサイクル付近では表示範囲を末尾へ寄せる', () => {
    const frame = frameFor({
      cycle: 10,
      remainingMs: 15 * MINUTE_MS,
      settings: { ...DEFAULT_SETTINGS, loopCount: 10 },
    });

    expect(frame.filter((line) => line.startsWith('  #')).map((line) => line.slice(0, 5))).toEqual([
      '  #6 ',
      '  #7 ',
      '  #8 ',
      '  #9 ',
      '  #10',
    ]);
    expect(frame).toContain('       ⋮ 5 done');
    expect(frame.some((line) => line.includes('more'))).toBe(false);
  });

  test('すべての行を端末幅より1セル狭く収める', () => {
    for (const columns of [43, 44, 48, 49, 51, 52, 80]) {
      for (const muted of [false, true]) {
        for (const paused of [false, true]) {
          for (const line of frameFor({
            columns,
            cycle: 2,
            muted,
            paused,
            remainingMs: 8 * MINUTE_MS,
          })) {
            expect(cellWidth(line)).toBeLessThanOrEqual(columns - 1);
          }
        }
      }
    }
  });

  test('ミュートの案内が収まらない幅では、ミュートの案内だけを省く', () => {
    // ミュートの案内を含めると48セルのため、49列（使えるのは48セル）から表示できる
    const frame = frameFor({ columns: 48, remainingMs: 8 * MINUTE_MS });

    expect(frame[0]).toBe('  🍅 WORK                      Cycle 1 / 3');
    expect(frame.at(-1)).toBe('  [space] pause   [s] skip   [q] quit');
    expect(frameFor({ columns: 49, remainingMs: 8 * MINUTE_MS }).at(-1)).toBe(
      '  [space] pause   [s] skip   [q] quit   [m] mute',
    );
  });
});

describe('一時停止中の画面', () => {
  test('一時停止した時点の残り時間を表示し、見出しとキー操作の案内を切り替える', () => {
    const frame = frameFor({ cycle: 2, paused: true, remainingMs: 8 * MINUTE_MS + 42_000 });

    expect(frame[0]).toBe('  🍅 WORK PAUSED               Cycle 2 / 3');
    expect(frame[2]).toBe('          ██████    ██  ██ ██████');
    expect(frame.at(-1)).toBe('  [space] resume   [s] skip   [q] quit   [m] mute');
  });

  test('コンパクト表示と1行表示でも一時停止を示す', () => {
    expect(frameFor({ columns: 40, paused: true, remainingMs: MINUTE_MS })).toEqual([
      '🍅 WORK PAUSED  1/3',
      '1:00 left · 93%',
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━───',
      '[sp]resume [s]skip [q]quit [m]mute',
    ]);
    expect(frameFor({ columns: 18, paused: true, remainingMs: MINUTE_MS })).toEqual([
      'PAUSED 1:00 1/3',
    ]);
  });
});

describe('ミュート中の画面', () => {
  test('見出しにミュート中であることを示し、キー操作の案内をミュートの解除にする', () => {
    const frame = frameFor({ cycle: 2, muted: true, remainingMs: 8 * MINUTE_MS + 42_000 });

    expect(frame[0]).toBe('  🍅 WORK  🔇 MUTED            Cycle 2 / 3');
    expect(frame[2]).toBe('          ██████    ██  ██ ██████');
    expect(frame.at(-1)).toBe('  [space] pause   [s] skip   [q] quit   [m] unmute');
  });

  test('一時停止中もミュート中であることを示す', () => {
    const frame = frameFor({ muted: true, paused: true, phase: 'break', remainingMs: MINUTE_MS });

    expect(frame[0]).toBe('  ☕ BREAK PAUSED  🔇 MUTED    Cycle 1 / 3');
    expect(frame.at(-1)).toBe('  [space] resume   [s] skip   [q] quit   [m] unmute');
  });

  test('43列の端末でもミュート中の見出しは標準の画面に収まる', () => {
    const frame = frameFor({ columns: 43, muted: true, paused: true, remainingMs: MINUTE_MS });

    expect(frame[0]).toBe('  🍅 WORK PAUSED  🔇 MUTED     Cycle 1 / 3');
    expect(frame.at(-1)).toBe('  [space] resume   [s] skip   [q] quit');
  });

  test('コンパクト表示でミュートの案内が収まらない幅では、ミュートの案内だけを省く', () => {
    expect(frameFor({ columns: 30, muted: true, remainingMs: MINUTE_MS })).toEqual([
      '🍅 WORK 🔇  1/3',
      '1:00 left · 93%',
      '━━━━━━━━━━━━━━━━━━━━━━━━━━───',
      '[sp]pause [s]skip [q]quit',
    ]);
  });

  test('コンパクト表示ではアイコンだけで示し、1行表示では示さない', () => {
    expect(frameFor({ columns: 40, muted: true, remainingMs: MINUTE_MS })).toEqual([
      '🍅 WORK 🔇  1/3',
      '1:00 left · 93%',
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━───',
      '[sp]pause [s]skip [q]quit [m]unmute',
    ]);
    expect(frameFor({ columns: 18, muted: true, remainingMs: MINUTE_MS })).toEqual([
      'WORK 1:00 1/3',
    ]);
  });
});

describe('狭い端末の画面', () => {
  test('標準の画面が収まらない場合はコンパクト表示にする', () => {
    expect(frameFor({ columns: 40, cycle: 2, remainingMs: 8 * MINUTE_MS + 42_000 })).toEqual([
      '🍅 WORK  2/3',
      '8:42 left · 42%',
      '━━━━━━━━━━━━━━━━───────────────────────',
      '[sp]pause [s]skip [q]quit [m]mute',
    ]);
  });

  test('20セル未満では1行で表示し、収まらない部分を省略する', () => {
    expect(frameFor({ columns: 15, cycle: 2, remainingMs: 8 * MINUTE_MS + 42_000 })).toEqual([
      'WORK 8:42 2/3',
    ]);
    expect(frameFor({ columns: 10, cycle: 2, remainingMs: 8 * MINUTE_MS + 42_000 })).toEqual([
      'WORK 8:4…',
    ]);
  });

  test('列数を取得できない場合は80列として扱う', () => {
    expect(frameFor({ columns: 0, remainingMs: MINUTE_MS })).toHaveLength(17);
  });
});

/** 指定した状態のターミナルのタイトルを返します。 */
const titleFor = ({
  cycle = 1,
  paused = false,
  phase = 'work',
  remainingMs,
  settings = TITLE_SETTINGS,
}: {
  readonly cycle?: number;
  readonly paused?: boolean;
  readonly phase?: TimerPhase;
  readonly remainingMs: number;
  readonly settings?: TimerSettings;
}): string =>
  createTimerTitle({
    now: NOW,
    settings,
    state: {
      completedPomodoros: 0,
      cycle,
      endsAt: NOW + remainingMs,
      paused,
      phase,
      remainingMs,
    },
  });

describe('ターミナルのタイトル', () => {
  test('作業中はトマトのアイコン、残り時間、フェーズ名、サイクルを並べる', () => {
    expect(titleFor({ remainingMs: 25 * MINUTE_MS })).toBe('🍅 25:00 · Work 1/3');
  });

  test('休憩中はコーヒーのアイコンと休憩のフェーズ名にする', () => {
    expect(titleFor({ cycle: 2, phase: 'break', remainingMs: 4 * MINUTE_MS + 59_000 })).toBe(
      '☕ 4:59 · Break 2/3',
    );
  });

  test('残り時間は画面と同じく秒を切り上げて表示する', () => {
    expect(titleFor({ remainingMs: 1 })).toBe('🍅 0:01 · Work 1/3');
    expect(titleFor({ remainingMs: 59_001 })).toBe('🍅 1:00 · Work 1/3');
  });

  test('一時停止中はフェーズに関係なく一時停止のアイコンにし、止めた時点の残り時間を表示する', () => {
    expect(titleFor({ paused: true, remainingMs: 12 * MINUTE_MS + 34_000 })).toBe(
      '⏸️ 12:34 · Work 1/3',
    );
    expect(titleFor({ paused: true, phase: 'break', remainingMs: 30_000 })).toBe(
      '⏸️ 0:30 · Break 1/3',
    );
  });

  test('1時間以上の残り時間は時・分・秒で表示する', () => {
    expect(
      titleFor({
        remainingMs: 90 * MINUTE_MS,
        settings: { ...TITLE_SETTINGS, loopCount: 12, workDurationMs: 90 * MINUTE_MS },
      }),
    ).toBe('🍅 1:30:00 · Work 1/12');
  });
});
