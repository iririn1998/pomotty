import { describe, expect, test } from 'vitest';
import type { PhaseCompletionContext } from './message.ts';
import { formatPhaseCompletion } from './message.ts';

const CONTEXT: PhaseCompletionContext = {
  breakMinutes: 5,
  cycle: 1,
  final: false,
  loopCount: 3,
  phase: 'work',
  workMinutes: 25,
};

describe('最後のフェーズ以外', () => {
  test('作業の完了では、終えたサイクルと休憩の長さを知らせる', () => {
    expect(formatPhaseCompletion({ ...CONTEXT, breakMinutes: 10, cycle: 2 })).toEqual({
      body: 'Cycle 2 / 3 done. Take a 10 min break.',
      title: '🍅 Work complete',
    });
  });

  test('休憩の完了では、次の作業のサイクルと長さを知らせる', () => {
    expect(
      formatPhaseCompletion({ ...CONTEXT, cycle: 1, phase: 'break', workMinutes: 50 }),
    ).toEqual({
      body: 'Back to work: cycle 2 / 3 (50 min).',
      title: '☕ Break over',
    });
  });
});

describe('最後のフェーズ', () => {
  test.each(['work', 'break'] as const)(
    '%sの完了ではポモドーロ全体の完了とサイクル数を知らせる',
    (phase) => {
      expect(formatPhaseCompletion({ ...CONTEXT, cycle: 3, final: true, phase })).toEqual({
        body: '3 cycles finished.',
        title: '🎉 Pomodoro complete',
      });
    },
  );

  test('1サイクルだけなら単数形で知らせる', () => {
    expect(formatPhaseCompletion({ ...CONTEXT, final: true, loopCount: 1 }).body).toBe(
      '1 cycle finished.',
    );
  });
});
