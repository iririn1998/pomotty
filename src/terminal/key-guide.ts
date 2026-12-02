import { cellWidth } from './frame-line.ts';

/** キー操作の案内の書式です。`full`は標準の画面、`compact`は狭い端末向けです。 */
type KeyGuideStyle = 'compact' | 'full';

/** キー操作の案内に反映する状態です。 */
type KeyGuideStatus = {
  /** 一時停止中なら`true`です。 */
  readonly paused: boolean;

  /** 完了音をミュートしているなら`true`です。 */
  readonly muted: boolean;
};

/** 書式ごとの表記です。 */
type KeyGuideFormat = {
  /** 案内に表示するspaceキーの名前です。 */
  readonly spaceKey: string;

  /** キーと動作の間に置く文字列です。 */
  readonly keyGap: string;

  /** 案内の項目の間に置く文字列です。 */
  readonly separator: string;
};

/** 案内の1項目のキーと動作です。 */
type KeyGuideEntry = readonly [key: string, action: string];

const KEY_GUIDE_FORMATS: Readonly<Record<KeyGuideStyle, KeyGuideFormat>> = {
    compact: { keyGap: '', separator: ' ', spaceKey: 'sp' },
    full: { keyGap: ' ', separator: '   ', spaceKey: 'space' },
  },
  /** 案内に表示するspaceキーの動作です。一時停止中は再開と表示します。 */
  pauseAction = (paused: boolean): string => {
    if (paused) {
      return 'resume';
    }

    return 'pause';
  },
  /** 案内に表示する`m`キーの動作です。ミュート中は解除と表示します。 */
  muteAction = (muted: boolean): string => {
    if (muted) {
      return 'unmute';
    }

    return 'mute';
  },
  /** 案内の項目を書式に従って1行へ並べます。 */
  formatEntries = (entries: readonly KeyGuideEntry[], format: KeyGuideFormat): string =>
    entries.map(([key, action]) => `[${key}]${format.keyGap}${action}`).join(format.separator),
  /**
   * タイマー画面に表示するキー操作の案内を作成します。
   *
   * spaceと`m`は、一時停止中かミュート中かに応じて次に行う動作を表示します。
   * ミュートの切り替えは末尾に加え、`width`に収まらない場合だけ省きます。
   * そのため狭い端末では、ミュートの切り替えを加える前と同じ案内になります。
   *
   * @param status 一時停止中か、ミュート中か。
   * @param style 案内の書式。
   * @param width 案内に使えるセル幅。
   * @returns 改行を含まない案内の文字列。ミュートの案内を省いても収まらない場合は省略しません。
   */
  createKeyGuide = (
    { muted, paused }: KeyGuideStatus,
    style: KeyGuideStyle,
    width: number,
  ): string => {
    const format = KEY_GUIDE_FORMATS[style],
      entries: readonly KeyGuideEntry[] = [
        [format.spaceKey, pauseAction(paused)],
        ['s', 'skip'],
        ['q', 'quit'],
      ],
      withMute = formatEntries([...entries, ['m', muteAction(muted)]], format);

    if (cellWidth(withMute) <= width) {
      return withMute;
    }

    return formatEntries(entries, format);
  };

export { createKeyGuide };
export type { KeyGuideStatus, KeyGuideStyle };
