# Development guide

English | [日本語](./DEVELOPMENT.ja.md)

For installation and usage, see the [user README](./README.md).

## Development

```shell
pnpm install --frozen-lockfile
pnpm start
pnpm typecheck
pnpm test
pnpm lint
pnpm format:check
```

`pnpm check` runs the type check, build, and tests in that order. Tests use
Vitest, and imports across `src/` use the `#src/*` subpath imports defined in
`package.json`, so `node src/cli.ts` also runs the CLI without building it.
CI runs these checks on macOS, Ubuntu, and Windows with Node.js 22.18.x, the
minimum supported version.

## Testing

```shell
pnpm test           # Run all tests once
pnpm test:watch     # Re-run tests on file changes
pnpm test:coverage  # Measure coverage and write an HTML report to coverage/
```

Unit tests sit next to their implementation with the same base name.
`src/cli/scenario.test.ts` checks how the whole app behaves from the user's point
of view. It uses `startScenario()` from `src/cli/scenario.test-helper.ts`, which
runs the CLI with a virtual clock, terminal, and keyboard, so a test reads like a
script:

```ts
const app = await startScenario({ arguments_: ['--work', '1', '--break', '1'] });

await app.press('enter'); // Select Yes in the start confirmation
await app.advance('0:20'); // Run the timer ticks for 20 seconds
await app.press('space'); // Pause

expect(readBigClock(app.terminal.lines())).toBe('0:40');
expect(app.log()).toEqual([]); // No sound has played yet
```

- `press()` writes the same bytes a real terminal sends (`'space'`, `'enter'`,
  `'up'`, `'ctrl+c'`, and so on), and the keys pass through Node.js key decoding.
- `advance()` moves time forward and runs every due tick in order. `stall()`
  delays ticks, `suspend()` simulates OS sleep, and `shiftClock()` shifts only
  the wall clock.
- `terminal` interprets the escape sequences the app writes and rebuilds the
  screen the user sees. `lines()` returns plain text, `coloredLines()` marks
  colored parts with `<red>` and `<green>`, and `wraps()` counts automatic line
  wraps at the right edge. `title()` returns the tab or window title, which
  starts as `shell`.
- `log()` returns side effects such as sounds, exit codes, and shutdown with
  timestamps, like `'15:00.000 play:work'`.

`src/cli.test.ts` runs the real CLI in a child process. Some of its tests run the
CLI in a pseudo-terminal through `src/pseudo-terminal.test-helper.py` to check that
the terminal input settings (termios) are restored after the CLI exits, so they
need `python3` on macOS and Linux. They are skipped on Windows, which has no
pseudo-terminals.

`pnpm test:coverage` fails when coverage drops below the thresholds in
`vitest.config.ts`. `src/cli.ts` is excluded because `src/cli.test.ts` runs it in
a child process.

## Releasing

Packages are published to npm by the
[Release workflow](./.github/workflows/release.yml) when a `v*` tag is pushed.
It checks that the tag points to a commit on `main` and matches the
`package.json` version, then publishes the package to npm. The workflow does not
create GitHub releases: create the release and its notes by hand. Do not run
`pnpm publish` locally.

`main` can only be updated through pull requests, so merge the version bump into
`main` with a pull request first, then tag `main`. Running `pnpm version patch`
and `git push --follow-tags` on `main` gets only the push to `main` rejected,
leaving behind a tag that points to a commit outside `main`.

1. Create a branch from the latest `main` and bump the version with
   `pnpm version patch`, `pnpm version minor`, or `pnpm version major`
   according to the changes. Bump the minor version when adding features. Pass
   `--no-git-tag-version` so that no tag is created yet.

   ```shell
   git switch main
   git pull --ff-only
   git switch --create release/v1.3.0
   pnpm version minor --no-git-tag-version
   git commit --all --message "chore: release v1.3.0"
   git push --set-upstream origin release/v1.3.0
   ```

2. Open a pull request and merge it into `main`.
3. Tag the merged `main` with `v<version>` and push the tag.

   ```shell
   git switch main
   git pull --ff-only
   version="v$(node -p 'require("./package.json").version')"
   git tag --annotate "$version" --message "$version"
   git push origin "$version"
   ```

4. After the Release workflow succeeds, create a GitHub release for the tag by
   hand. On the [new release page](https://github.com/iririn1998/pomotty/releases/new),
   choose the tag, click **Generate release notes** to start from the list of
   merged pull requests, edit the notes, and publish the release.

Creating the release with a new tag on that page also creates the tag and runs
the Release workflow, but the GitHub release then stays even if publishing to
npm fails. Push the tag first and create the release once the package is on npm.

When the README describes a feature that is not on npm yet, mark it with the next
version that includes it, such as "v1.3.0 and later". When bumping the version,
check that README.md and README.ja.md use the version being released.

The Release workflow runs linting and formatting checks before publishing, and
creating the package runs `pnpm check` (type check, build, and tests) through
`prepack`. The package includes the CLI, notification sounds, README.md,
README.ja.md, LICENSE, and package.json. To check the package contents locally,
run `pnpm publish --dry-run --no-git-checks`.

npm authentication uses
[trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token
is stored in the repository.
