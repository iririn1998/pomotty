import { OPTIONS, VERSION } from './constants.ts';
import { listPresets, resolveTimerValues } from '#src/config/resolve.ts';
import { loadConfig, readConfigFileIfExists } from '#src/config/load.ts';
import type { Config } from '#src/config/parse.ts';
import type { ReadConfigFile } from '#src/config/load.ts';
import type { TimerCliArguments } from './parse-arguments.ts';
import type { TimerValues } from '#src/config/values.ts';
import { createCliOutput } from '#src/terminal/render.ts';
import { formatPresetList } from './list-presets.ts';
import { parseCliArguments } from './parse-arguments.ts';

/**
 * CLI引数と設定ファイルから決まった、CLIが行う処理です。
 *
 * - `print`: `output`を表示して終了します。
 * - `error`: `message`を標準エラー出力へ書き、`exitCode`で終了します。
 * - `run`: `values`でタイマーを実行します。`finalBreak`は最後の作業の後にも休憩するか、
 *   `muted`は完了音をミュートして開始するか、`notify`はフェーズ完了時にデスクトップ通知を
 *   表示するか、`title`はターミナルのタイトルに残り時間を表示するかを示します。
 */
type CliRequest =
  | { readonly kind: 'print'; readonly output: string }
  | { readonly exitCode: number; readonly kind: 'error'; readonly message: string }
  | {
      readonly finalBreak: boolean;
      readonly kind: 'run';
      readonly muted: boolean;
      readonly notify: boolean;
      readonly title: boolean;
      readonly values: TimerValues;
    };

/** CLIが行う処理を決めるための入力です。 */
type ResolveCliRequestParameters = {
  /** Node.jsとスクリプトのパスを除いたCLI引数です。 */
  readonly arguments_: readonly string[];

  /** 標準の設定ファイルのパスです。`undefined`なら標準の設定ファイルは読みません。 */
  readonly configPath: string | undefined;

  /** 設定ファイルを読み込む処理です。省略時はファイルシステムから読みます。 */
  readonly readConfigFile?: ReadConfigFile | undefined;
};

/** 設定ファイルを読めない、または内容が不正なときの終了コードです。 */
const CONFIG_ERROR_EXIT_CODE = 1,
  /** CLI引数が不正なときの終了コードです。 */
  USAGE_ERROR_EXIT_CODE = 2,
  /**
   * タイマーを実行する要求を作ります。
   *
   * ミュートは`--mute`と設定ファイルの`mute`のどちらかで、デスクトップ通知は`--notify`と
   * 設定ファイルの`notify`のどちらかで有効にします。ターミナルのタイトルは既定で更新し、
   * `--no-title`と設定ファイルの`"title": false`のどちらかで無効にします。
   */
  createRunRequest = (
    parsedArguments: TimerCliArguments,
    config: Config,
    values: TimerValues,
  ): CliRequest => ({
    finalBreak: parsedArguments.finalBreak,
    kind: 'run',
    muted: parsedArguments.mute || config.mute,
    notify: parsedArguments.notify || config.notify,
    title: !parsedArguments.noTitle && config.title,
    values,
  }),
  /**
   * CLI引数を解析し、必要なら設定ファイルを読み込んで、CLIが行う処理を決めます。
   *
   * ヘルプ、バージョン、CLI引数のエラーは設定ファイルを読まずに決めます。そのため、
   * 設定ファイルが壊れていても`--help`は表示できます。
   */
  resolveCliRequest = async ({
    arguments_,
    configPath,
    readConfigFile = readConfigFileIfExists,
  }: ResolveCliRequestParameters): Promise<CliRequest> => {
    const parsedArguments = parseCliArguments(arguments_);

    if (parsedArguments.kind === 'error') {
      return { exitCode: USAGE_ERROR_EXIT_CODE, kind: 'error', message: parsedArguments.message };
    }

    if (parsedArguments.kind === 'help') {
      return { kind: 'print', output: createCliOutput({ optionName: '--help', options: OPTIONS }) };
    }

    if (parsedArguments.kind === 'version') {
      return { kind: 'print', output: `${VERSION}\n` };
    }

    const loadedConfig = await loadConfig({
      defaultPath: configPath,
      readFile: readConfigFile,
      selection: parsedArguments.config,
    });

    if (loadedConfig.kind === 'error') {
      return { exitCode: CONFIG_ERROR_EXIT_CODE, kind: 'error', message: loadedConfig.message };
    }

    if (parsedArguments.kind === 'list-presets') {
      return { kind: 'print', output: formatPresetList(listPresets(loadedConfig.config)) };
    }

    const resolved = resolveTimerValues({
      config: loadedConfig.config,
      overrides: parsedArguments.overrides,
      preset: parsedArguments.preset,
    });

    if (resolved.kind === 'error') {
      return { exitCode: USAGE_ERROR_EXIT_CODE, kind: 'error', message: resolved.message };
    }

    return createRunRequest(parsedArguments, loadedConfig.config, resolved.values);
  };

export { resolveCliRequest };
export type { CliRequest };
export type { ReadConfigFile } from '#src/config/load.ts';
