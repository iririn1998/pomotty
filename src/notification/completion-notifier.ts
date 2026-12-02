import type { DesktopNotifier } from './desktop.ts';
import type { PhaseCompletion } from '#src/timer/timer.ts';
import type { SoundPlayer } from './sound.ts';
import type { TimerPhase } from '#src/timer/state.ts';
import type { TimerValues } from '#src/config/values.ts';
import { formatPhaseCompletion } from './message.ts';

/** 完了通知に使う処理を作成する、差し替え可能な処理です。 */
type CompletionNotifierFactories = {
  /**
   * 完了音の再生処理を作成します。
   *
   * 引数検証に成功した後、端末を初期化する前に1回だけ呼び出すため、
   * 再生コマンドの絶対パスはこの時点で解決して保持します。
   */
  readonly createSoundPlayer: () => SoundPlayer;

  /**
   * デスクトップ通知の表示処理を作成します。
   *
   * 通知を有効にした場合だけ、完了音の再生処理の作成直後に1回だけ呼び出すため、
   * 通知コマンドの絶対パスはこの時点で解決して保持します。
   */
  readonly createDesktopNotifier: () => DesktopNotifier;
};

/** 完了通知の処理を作成するための値です。 */
type CreateCompletionNotifierParameters = CompletionNotifierFactories & {
  /** デスクトップ通知を表示するかを示します。 */
  readonly desktop: boolean;

  /** 通知の文面に使う作業時間、休憩時間、繰り返し回数です。 */
  readonly values: TimerValues;
};

/** フェーズの完了を、完了音とデスクトップ通知で知らせる処理です。 */
type CompletionNotifier = {
  /**
   * フェーズの自然終了を知らせます。
   *
   * ミュート中は完了音を鳴らしませんが、デスクトップ通知は表示します。
   * 最後のフェーズの完了は、終了処理で表示の完了を待つ完了通知として扱います。
   */
  readonly phaseCompleted: (
    phase: TimerPhase,
    completion: PhaseCompletion,
    options: { readonly muted: boolean },
  ) => void;

  /** 再生中・表示中の子プロセスへ終了要求を送ります。 */
  readonly shutdown: (options: { readonly complete: boolean }) => Promise<void>;
};

/** デスクトップ通知を無効にしたときに使う、何もしない表示処理です。 */
const DISABLED_DESKTOP_NOTIFIER: DesktopNotifier = {
    notify: () => {
      // デスクトップ通知を無効にしているため、何も表示しません。
    },
    shutdown: () => Promise.resolve(),
  },
  /**
   * 完了通知の処理を作成します。
   *
   * 完了音の再生処理は常に、デスクトップ通知の表示処理は`desktop`が`true`の場合だけ
   * 作成します。そのため、通知を有効にしなければ通知コマンドを解決しません。
   *
   * @param parameters 処理を作成する関数、通知の有無、文面に使うタイマーの値。
   * @returns 完了の通知と終了処理。
   */
  createCompletionNotifier = ({
    createDesktopNotifier,
    createSoundPlayer,
    desktop,
    values,
  }: CreateCompletionNotifierParameters): CompletionNotifier => {
    const soundPlayer = createSoundPlayer();
    let desktopNotifier = DISABLED_DESKTOP_NOTIFIER;

    if (desktop) {
      desktopNotifier = createDesktopNotifier();
    }

    return {
      phaseCompleted: (phase, { cycle, final }, { muted }) => {
        if (!muted) {
          soundPlayer.play(phase, { completionNotice: final });
        }

        desktopNotifier.notify(
          formatPhaseCompletion({
            breakMinutes: values.break,
            cycle,
            final,
            loopCount: values.loop,
            phase,
            workMinutes: values.work,
          }),
          { completionNotice: final },
        );
      },
      shutdown: async (options) => {
        await Promise.all([soundPlayer.shutdown(options), desktopNotifier.shutdown(options)]);
      },
    };
  };

export { createCompletionNotifier };
export type { CompletionNotifier, CompletionNotifierFactories };
