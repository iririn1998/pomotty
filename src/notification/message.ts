import type { DesktopNotification } from './desktop.ts';
import type { TimerPhase } from '#src/timer/state.ts';

/** フェーズ完了の通知文面を作るための値です。 */
type PhaseCompletionContext = {
  /** 完了したフェーズです。 */
  readonly phase: TimerPhase;

  /** 完了したフェーズが属するサイクルの番号（1始まり）です。 */
  readonly cycle: number;

  /** 最後のフェーズが完了し、タイマーを終了する場合は`true`です。 */
  readonly final: boolean;

  /** 作業と休憩を繰り返す回数です。 */
  readonly loopCount: number;

  /** 作業時間（分）です。 */
  readonly workMinutes: number;

  /** 休憩時間（分）です。 */
  readonly breakMinutes: number;
};

const NEXT_CYCLE_OFFSET = 1,
  SINGLE_CYCLE = 1,
  /** サイクル数を単数形・複数形を合わせた文字列にします。 */
  formatCycleCount = (count: number): string => {
    if (count === SINGLE_CYCLE) {
      return `${count} cycle`;
    }

    return `${count} cycles`;
  },
  /**
   * フェーズ完了時のデスクトップ通知の文面を作ります。
   *
   * 作業の完了では休憩の長さを、休憩の完了では次の作業のサイクルと長さを、
   * 最後のフェーズの完了ではポモドーロ全体の完了を知らせます。
   */
  formatPhaseCompletion = ({
    breakMinutes,
    cycle,
    final,
    loopCount,
    phase,
    workMinutes,
  }: PhaseCompletionContext): DesktopNotification => {
    if (final) {
      return {
        body: `${formatCycleCount(loopCount)} finished.`,
        title: '🎉 Pomodoro complete',
      };
    }

    if (phase === 'work') {
      return {
        body: `Cycle ${cycle} / ${loopCount} done. Take a ${breakMinutes} min break.`,
        title: '🍅 Work complete',
      };
    }

    return {
      body: `Back to work: cycle ${cycle + NEXT_CYCLE_OFFSET} / ${loopCount} (${workMinutes} min).`,
      title: '☕ Break over',
    };
  };

export { formatPhaseCompletion };
export type { PhaseCompletionContext };
