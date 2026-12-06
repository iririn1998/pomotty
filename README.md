# pomotty

English | [日本語](./README.ja.md)

[![npm](https://img.shields.io/npm/v/pomotty)](https://www.npmjs.com/package/pomotty)

A Pomodoro timer for the terminal, available on Node.js `>=22.18.0`.

```shell
npx pomotty
```

To install it globally, run:

```shell
npm install --global pomotty
pomotty
```

The badge above shows the latest version on npm. Features marked with a version,
such as "v1.3.0 and later", are not available in earlier versions: their options
fail with `Unknown option`, and their config keys are rejected as unknown keys. To
check the installed version, run `pomotty --version`.

Run `pomotty` to display the start menu. Press `y` (or select `Yes` with the up
and down arrow keys and press Enter) to start 3 cycles of 25 minutes of work and
5 minutes of break. The timer finishes when the last work session ends, without a
final break. Press `n` or `Esc` (or select `No`) to exit without starting the
timer.

```shell
pomotty
```

Work and break durations accept whole numbers from 1 to 1440, in minutes. If you
specify only one duration, the other uses its default value.

```shell
pomotty --work 30 --break 10
pomotty --work=45 --break=15
```

Use `--loop` to set the number of work and break cycles. It defaults to 3 and
accepts whole numbers from 1 to 100. The start confirmation appears only once,
and the timer exits when the last work session finishes.

```shell
pomotty --loop 5
pomotty --work=25 --break=5 --loop=2
```

Add `--final-break` to take a break after the last work session as well. The timer
then exits after the final break finishes.

```shell
pomotty --final-break
pomotty --loop=4 --final-break
```

In v1.3.0 and later, add `--mute` to start with the notification sounds muted. You
can also press `m` while the timer runs to mute or unmute at any time.

```shell
pomotty --mute
pomotty -p deep --mute
```

In v1.3.0 and later, add `--notify` to show a desktop notification when each work
or break session ends. Each notification tells you what comes next, such as the
length of the break or the next cycle, and the last one tells you that the whole
Pomodoro is complete. Muting only silences the sounds, so notifications still
appear while muted.

```shell
pomotty --notify
pomotty -p deep --notify --mute
```

In v1.3.0 and later, while the timer runs, the terminal tab or window title shows
the remaining time, such as `🍅 12:34 · Work 2/3` (`☕` during breaks, `⏸️` while
paused), so you can check the timer from another tab. The original title is
restored when the timer ends. Add `--no-title` to leave the title unchanged.

```shell
pomotty --no-title
```

Use `--preset` (or `-p`) to pick a named set of values. The three presets below are
built in. When you combine a preset with options, the options take precedence. Run
`--list-presets` to see all available presets.

| Name      | Work | Break | Loop |
| --------- | ---- | ----- | ---- |
| `classic` | 25   | 5     | 4    |
| `deep`    | 50   | 10    | 2    |
| `quick`   | 15   | 3     | 3    |

```shell
pomotty -p classic
pomotty --preset deep --loop 3
pomotty --list-presets
```

You can store your usual values and your own presets in a JSON config file. On macOS
and Linux, pomotty reads `$XDG_CONFIG_HOME/pomotty/config.json` (or
`~/.config/pomotty/config.json` if `XDG_CONFIG_HOME` is unset). On Windows, it reads
`%APPDATA%\pomotty\config.json`. If the file does not exist, the defaults are used.

```json
{
  "work": 25,
  "break": 5,
  "loop": 4,
  "defaultPreset": "focus",
  "presets": {
    "focus": { "work": 40, "break": 8 },
    "deep": { "work": 90, "break": 15 }
  }
}
```

The top-level `work`, `break`, and `loop` are your usual values and accept the same
ranges as the options. Preset names in `presets` may use letters, digits, `-`, and `_`,
up to 32 characters. Values omitted from a preset fall back to the top-level values,
and a preset with the same name as a built-in one replaces it entirely. `defaultPreset`
is the preset used when `--preset` is not given. Values take precedence in this order:
options, preset, top-level config values, then defaults. To help you catch typos,
unknown keys and out-of-range values are errors (exit code 1).

In v1.3.0 and later, you can also set `mute`, `notify`, and `title` at the top level.
Earlier versions reject them as unknown keys.

```json
{
  "mute": false,
  "notify": true,
  "title": true
}
```

Set `mute` to `true` to always start muted, as with `--mute`; there is no option to
turn it off, so press `m` while the timer runs to unmute. Set `notify` to `true` to
always show desktop notifications, as with `--notify`. Set `title` to `false` to
always leave the terminal title unchanged, as with `--no-title`.

Use `--config <path>` to read a different file, or `--no-config` to skip config files.

While the timer runs, the remaining time is shown in large digits and updated in
place. Below it are a progress bar for the current phase (elapsed time, percentage,
and total time) and a timeline showing the work and break progress of each cycle.

```text
  🍅 WORK                      Cycle 2 / 3

       ████   ██  ██    ██████ ██████
         ██   ██  ██ ██     ██ ██  ██
         ██   ██████    ██████ ██  ██
         ██       ██ ██     ██ ██  ██
       ██████     ██    ██████ ██████

  ━━━━━━━━━━━━━━━━────────────────────────
  10:30 elapsed     42%        25:00 total

  #1  █████████████████ ███  ✓
  #2  ███████▏········· ···  ◀ now
  #3  ·················
      work 25:00        break 5:00

  [space] pause   [s] skip   [q] quit   [m] mute
```

In v1.3.0 and later, the key guide also shows `[m] mute`, and `🔇 MUTED` appears
next to the phase name while muted. Work is shown in red and breaks in green. Set
`NO_COLOR` to a non-empty value to disable colors. In narrow terminals, the timer
switches to a compact view with only the remaining time, percentage, and bar, or
to a single line, and the startup logo is replaced with a short title.

While the timer runs, you can use these keys:

| Key      | Action                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------- |
| `space`  | Pause or resume. Time does not pass while paused                                               |
| `s`      | Skip the current phase. No sound plays, and skipped work is not counted as completed           |
| `q`      | Stop the timer and exit (exit code 0)                                                          |
| `m`      | Mute or unmute the notification sounds. The timer keeps running while muted (v1.3.0 and later) |
| `Ctrl+C` | Stop the timer and exit (exit code 130)                                                        |

If the current phase has already reached its end time when you press a key, the
phase is completed first and the key then applies to the next phase. On `SIGTERM`
(143) or `SIGHUP` (129), pomotty also restores the hidden cursor and the terminal
input mode before exiting. In v1.3.0 and later, it also restores the terminal
title, and it restores the terminal input mode even while the start confirmation
is shown. When standard input or output is not a terminal (for example, a pipe or
redirect), keys are not read and the timer prints one line when each phase starts
and finishes.

To see the available options, run:

```shell
pomotty --help
```

To print the installed version, run:

```shell
pomotty --version
```

Different notification sounds play when work and break sessions end. Sound
playback uses `afplay` on macOS, `paplay` or `aplay` on Linux, and PowerShell on
Windows. If audio playback is unavailable, the timer falls back to different
numbers of terminal bells for work and break notifications. In v1.3.0 and later,
while muted (with `--mute`, `"mute": true`, or the `m` key), neither sounds nor
terminal bells are played.

In v1.3.0 and later, desktop notifications (with `--notify` or `"notify": true`) use
`osascript` on macOS, `notify-send` from libnotify on Linux, and PowerShell toast
notifications on Windows. The notifications themselves are silent, so they do not
overlap the completion sounds. When notifications cannot be shown, for example
because `notify-send` is not installed or there is no desktop session (over SSH or
in WSL), the timer keeps running without them. On macOS, notifications are shown as
coming from Script Editor; if none appear, check that notifications are allowed for
Script Editor in System Settings > Notifications.

In v1.3.0 and later, the terminal title is set with the standard OSC escape
sequence, which most terminals support, including Terminal.app, iTerm2, GNOME
Terminal, Windows Terminal, and the VS Code terminal. pomotty saves the original
title on the terminal's title stack when the timer starts and restores it when the
timer ends. In terminals that cannot save titles, the last timer title stays until
your shell or another program changes it. Inside tmux, the title becomes the pane
title; to show it in the outer terminal, turn on tmux's `set-titles` option. The
title is not changed when standard input or output is not a terminal.

Playback and notification commands are resolved to absolute paths once at startup.
Notification commands are resolved only when notifications are enabled. On Linux,
only absolute directories in `PATH` are searched, and commands under the working
directory or `node_modules/.bin` are never used.

For development and npm publishing instructions, see the [development guide](./DEVELOPMENT.md).

## License

MIT
