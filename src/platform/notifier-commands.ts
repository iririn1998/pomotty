import {
  findFixedCommand,
  findLinuxCommand,
  findPowerShell,
  withSearchDefaults,
} from './commands.ts';
import type { ResolveCommandsParameters } from './commands.ts';

/** 起動時に1回だけ解決したデスクトップ通知コマンドの絶対パスです。 */
type NotifierCommands = {
  readonly notifySend?: string;
  readonly osascript?: string;
  readonly powershell?: string;
};

const OSASCRIPT_PATH = '/usr/bin/osascript',
  /**
   * デスクトップ通知コマンドを絶対パスへ1回だけ解決します。
   *
   * 再生コマンドと同じ規則で探します。macOSでは固定の`/usr/bin/osascript`、Linuxでは
   * `PATH`のうち絶対パスのディレクトリにある`notify-send`、Windowsでは`SystemRoot`配下の
   * 固定のPowerShellだけを使い、作業ディレクトリ配下や`node_modules/.bin`にある同名の
   * コマンドは使いません。通知を有効にした場合だけ、端末初期化前に呼び出します。
   *
   * @param parameters 解決対象のOSと起動時の環境。
   * @returns 利用可能な通知コマンドの絶対パス。
   */
  resolveNotifierCommands = (parameters: ResolveCommandsParameters = {}): NotifierCommands => {
    const search = withSearchDefaults(parameters);

    switch (search.platform) {
      case 'darwin': {
        return { osascript: findFixedCommand(OSASCRIPT_PATH, search) };
      }
      case 'linux': {
        return { notifySend: findLinuxCommand('notify-send', search) };
      }
      case 'win32': {
        return { powershell: findPowerShell(search) };
      }
      default: {
        return {};
      }
    }
  };

export { resolveNotifierCommands };
export type { NotifierCommands };
