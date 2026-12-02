import type { CommandCandidate, OperationTracker, SpawnChild } from './operation.ts';
import { createOperationTracker, runCandidates } from './operation.ts';
import type { NotifierCommands } from '#src/platform/notifier-commands.ts';
import process from 'node:process';

/** デスクトップ通知の内容です。 */
type DesktopNotification = {
  /** 通知の見出しです。 */
  readonly title: string;

  /** 見出しの下に表示する本文です。 */
  readonly body: string;
};

/** デスクトップ通知の要求に付ける情報です。 */
type NotifyOptions = {
  /** 最後のフェーズの自然終了に由来する完了通知なら`true`です。 */
  readonly completionNotice?: boolean;
};

/** デスクトップ通知を表示し、終了時に子プロセスを片付ける処理です。 */
type DesktopNotifier = {
  /** デスクトップ通知を非同期で表示します。表示できない環境では何もしません。 */
  readonly notify: (notification: DesktopNotification, options?: NotifyOptions) => void;

  /** 表示を打ち切り、子プロセスへ終了要求を送ります。 */
  readonly shutdown: (options: { readonly complete: boolean }) => Promise<void>;
};

/** デスクトップ通知に必要な値と差し替えられる処理です。 */
type CreateDesktopNotifierParameters = {
  /** 起動時に解決済みの通知コマンドです。 */
  readonly commands: NotifierCommands;

  /** 子プロセスへ引き継ぐ環境変数です。 */
  readonly environment?: NodeJS.ProcessEnv;

  /** 通知プロセスを起動する処理です。 */
  readonly spawnChild?: SpawnChild;

  /** 子プロセスと操作の追跡処理です。指定時は`spawnChild`より優先します。 */
  readonly tracker?: OperationTracker;
};

/** 通知の送信元として`notify-send`へ渡すアプリ名です。 */
const APP_NAME = 'pomotty',
  /**
   * 通知を表示するmacOS用のAppleScriptです。
   *
   * 見出しと本文はスクリプトへ補間せず、`osascript`の引数として渡します。
   * 音を指定しないため、通知そのものは無音です。
   */
  MACOS_NOTIFICATION_SCRIPT = [
    'on run argv',
    'display notification (item 2 of argv) with title (item 1 of argv)',
    'end run',
  ],
  NO_CANDIDATES = 0,
  /**
   * Windowsのトースト通知のアプリIDです。
   *
   * 既定でスタートメニューに登録されているWindows PowerShellのIDを使い、
   * 追加の登録なしで通知を表示します。
   */
  WINDOWS_APP_ID = String.raw`{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe`,
  /**
   * Windowsでトースト通知を表示するPowerShellスクリプトです。
   *
   * 見出しと本文はコードやXMLへ補間せず、環境変数からテキストノードとして設定します。
   * `audio silent`で、完了音と重ならないよう通知そのものは無音にします。
   * Windowsのコマンドラインでの引用符の扱いに左右されないよう、二重引用符を使いません。
   */
  WINDOWS_NOTIFICATION_SCRIPT = [
    "$ErrorActionPreference = 'Stop'",
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    "$xml = [xml]'<toast><visual><binding template=''ToastGeneric''><text/><text/></binding></visual><audio silent=''true''/></toast>'",
    "$texts = $xml.GetElementsByTagName('text')",
    '$texts[0].InnerText = $env:POMOTTY_NOTIFICATION_TITLE',
    '$texts[1].InnerText = $env:POMOTTY_NOTIFICATION_BODY',
    '$document = New-Object Windows.Data.Xml.Dom.XmlDocument',
    '$document.LoadXml($xml.OuterXml)',
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($document)',
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${WINDOWS_APP_ID}').Show($toast)`,
  ].join('; '),
  /**
   * 解決済みのコマンドから通知の候補を試行順に返します。
   *
   * 見出しと本文はシェルやスクリプトのコードへ補間せず、引数か環境変数で渡します。
   */
  commandsFor = (
    commands: NotifierCommands,
    { body, title }: DesktopNotification,
    environment: NodeJS.ProcessEnv,
  ): readonly CommandCandidate[] => {
    const candidates: CommandCandidate[] = [];

    if (commands.osascript !== undefined) {
      candidates.push({
        commandArguments: [
          ...MACOS_NOTIFICATION_SCRIPT.flatMap((line) => ['-e', line]),
          title,
          body,
        ],
        commandPath: commands.osascript,
      });
    }

    if (commands.notifySend !== undefined) {
      candidates.push({
        commandArguments: [`--app-name=${APP_NAME}`, title, body],
        commandPath: commands.notifySend,
      });
    }

    if (commands.powershell !== undefined) {
      candidates.push({
        commandArguments: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          WINDOWS_NOTIFICATION_SCRIPT,
        ],
        commandPath: commands.powershell,
        env: {
          ...environment,
          POMOTTY_NOTIFICATION_BODY: body,
          POMOTTY_NOTIFICATION_TITLE: title,
        },
      });
    }

    return candidates;
  },
  /**
   * デスクトップ通知の表示処理を作成します。
   *
   * macOSでは`osascript`、Linuxでは`notify-send`、WindowsではPowerShellから
   * トースト通知を表示します。通知コマンドがない、または失敗した場合は何もしません。
   * 各表示は10秒で打ち切り、表示の完了はタイマー進行を妨げません。
   *
   * @param parameters 解決済みコマンドと差し替える処理。
   * @returns 表示と終了処理。
   */
  createDesktopNotifier = ({
    commands,
    environment = process.env,
    spawnChild,
    tracker = createOperationTracker(spawnChild),
  }: CreateDesktopNotifierParameters): DesktopNotifier => ({
    notify: (notification, { completionNotice = false } = {}) => {
      const candidates = commandsFor(commands, notification, environment);

      if (candidates.length === NO_CANDIDATES) {
        return;
      }

      tracker.startOperation(completionNotice, (operation) =>
        runCandidates(tracker, operation, candidates),
      );
    },
    shutdown: (options) => tracker.shutdown(options),
  });

export { createDesktopNotifier };
export type {
  CreateDesktopNotifierParameters,
  DesktopNotification,
  DesktopNotifier,
  NotifyOptions,
};
