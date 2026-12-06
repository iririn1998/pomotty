# 開発ガイド

[English](./DEVELOPMENT.md) | 日本語

インストール方法と使い方は[利用者向けREADME](./README.ja.md)を参照してください。

## 開発

```shell
pnpm install --frozen-lockfile
pnpm start
pnpm typecheck
pnpm test
pnpm lint
pnpm format:check
```

`pnpm check`は型チェック、ビルド、テストを順に実行します。テストにはVitestを使用し、
`src/`内の機能をまたぐimportには`package.json`の`imports`で定義した`#src/*`を使うため、
ビルドせずに`node src/cli.ts`でもCLIを起動できます。
CIはmacOS、Ubuntu、Windowsで、サポート下限のNode.js 22.18.xを使ってこれらの検証を実行します。

## テスト

```shell
pnpm test           # すべてのテストを1回実行する
pnpm test:watch     # ファイルの変更を監視してテストを再実行する
pnpm test:coverage  # カバレッジを計測し、coverage/にHTMLレポートを出力する
```

単体テストは対象実装と同じディレクトリに同じベース名で置きます。
`src/cli/scenario.test.ts`は、利用者から見たアプリ全体の振る舞いを検証します。
`src/cli/scenario.test-helper.ts`の`startScenario()`が仮想の時計・端末・キーボードで
CLIを実行するため、テストを台本のように記述できます。

```ts
const app = await startScenario({ arguments_: ['--work', '1', '--break', '1'] });

await app.press('enter'); // 開始確認でYesを選ぶ
await app.advance('0:20'); // 20秒分のtickを実行する
await app.press('space'); // 一時停止する

expect(readBigClock(app.terminal.lines())).toBe('0:40');
expect(app.log()).toEqual([]); // まだ音は鳴っていない
```

- `press()`は実際の端末と同じバイト列（`'space'`、`'enter'`、`'up'`、`'ctrl+c'`など）を
  送り、Node.jsのキー解釈を経てアプリへ届けます。
- `advance()`は時間を進め、期限が来たtickを順番に実行します。`stall()`はtickの遅れ、
  `suspend()`はOSのスリープ、`shiftClock()`は壁時計だけのずれを再現します。
- `terminal`はアプリが書き込んだ制御列を解釈し、利用者が見る画面を再現します。
  `lines()`は文字だけ、`coloredLines()`は色の付いた部分を`<red>`と`<green>`で囲んで返し、
  `wraps()`は右端での自動折り返しの回数を返します。`title()`はタブやウィンドウのタイトルを
  返します（開始時は`shell`）。
- `log()`は音の再生、終了コード、終了処理などの外部への作用を、
  `'15:00.000 play:work'`のように発生時刻付きで返します。

`src/cli.test.ts`は、実際のCLIを子プロセスとして起動します。その一部は
`src/pseudo-terminal.test-helper.py`を使って疑似端末でCLIを起動し、終了後に端末の
入力設定（termios）が戻っていることを確かめるため、macOSとLinuxでは`python3`が必要です。
疑似端末のないWindowsでは、これらのテストを実行しません。

`pnpm test:coverage`は、カバレッジが`vitest.config.ts`の閾値を下回ると失敗します。
`src/cli.ts`は`src/cli.test.ts`が子プロセスとして起動するため、計測の対象外です。

## リリース

`v*`タグをpushすると[Releaseワークフロー](./.github/workflows/release.yml)が実行されます。
タグが`main`ブランチのコミットを指し、`package.json`のバージョンと一致することを
確認したうえで、npmへ公開します。GitHub Releaseはワークフローでは作成しないため、
リリースノートも含めて手動で作成します。ローカルでは`pnpm publish`を実行しないでください。

`main`ブランチはプルリクエストからしか更新できないため、バージョンの更新も
プルリクエストで`main`に取り込んでから、`main`にタグを付けます。`main`で
`pnpm version patch`と`git push --follow-tags`を実行すると、`main`へのpushだけが
拒否され、`main`にないコミットを指すタグが残ります。

1. 最新の`main`からブランチを作り、変更内容に応じて`pnpm version patch`、
   `pnpm version minor`、`pnpm version major`でバージョンを更新します。
   機能を追加した場合はminorを上げます。`--no-git-tag-version`を付けて、
   この時点ではタグを作らないようにします。

   ```shell
   git switch main
   git pull --ff-only
   git switch --create release/v1.3.0
   pnpm version minor --no-git-tag-version
   git commit --all --message "chore: release v1.3.0"
   git push --set-upstream origin release/v1.3.0
   ```

2. プルリクエストを作成し、`main`にマージします。
3. マージ後の`main`に`v<バージョン>`タグを付けてpushします。

   ```shell
   git switch main
   git pull --ff-only
   version="v$(node -p 'require("./package.json").version')"
   git tag --annotate "$version" --message "$version"
   git push origin "$version"
   ```

4. Releaseワークフローが成功したら、そのタグのGitHub Releaseを手動で作成します。
   [新規リリースのページ](https://github.com/iririn1998/pomotty/releases/new)でタグを選び、
   **Generate release notes**でマージ済みプルリクエストの一覧を下書きにして、
   リリースノートを編集してから公開します。

このページで新しいタグを指定してReleaseを作成してもタグが作られ、Releaseワークフローが
実行されます。ただし、その場合はnpmへの公開に失敗してもGitHub Releaseが残るため、
先にタグをpushし、npmに公開されてからReleaseを作成してください。

まだnpmに公開していない機能をREADMEで案内するときは、「v1.3.0以降」のように、
その機能を含む次のバージョンを添えます。バージョンを更新するときは、README.mdと
README.ja.mdの表記がリリースするバージョンと一致しているか確認してください。

Releaseワークフローは公開前にlintとフォーマット検証を実行し、パッケージ作成時には
`prepack`から`pnpm check`（型チェック、ビルド、テスト）が実行されます。
配布物にはCLI、通知音、README.md、README.ja.md、LICENSE、package.jsonが含まれます。
配布物の内容は`pnpm publish --dry-run --no-git-checks`でローカル確認できます。

npmの認証には[Trusted Publishing](https://docs.npmjs.com/trusted-publishers)を使用するため、
リポジトリにnpmトークンは保存しません。
