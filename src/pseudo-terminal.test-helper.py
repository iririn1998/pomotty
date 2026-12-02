"""疑似端末でコマンドを実行し、シグナルで終了した後の端末の入力設定を調べるテスト用のスクリプトです。

使い方: python3 pseudo-terminal.test-helper.py <待つ文字列> <シグナル名> <コマンド> [引数...]

コマンドを疑似端末の標準入出力で起動し、出力に<待つ文字列>が現れたらシグナルを送って
終了を待ちます。疑似端末の子側はこのスクリプトが開いたままにするため、コマンドの終了後も
端末属性を調べられます。結果は1行のJSONで標準出力へ書き込みます。

Node.jsには疑似端末を作るAPIがないため、標準ライブラリだけで疑似端末を扱えるPythonを使います。
"""

import json
import os
import select
import signal
import subprocess
import sys
import termios
import time

TIMEOUT_SECONDS = 5
POLL_SECONDS = 0.05
READ_SIZE = 65536


def input_flags(attributes):
    """端末属性のうち、入力の扱いを決めるローカルフラグを返します。"""
    local_flags = attributes[3]

    return {
        "ECHO": bool(local_flags & termios.ECHO),
        "ICANON": bool(local_flags & termios.ICANON),
        "ISIG": bool(local_flags & termios.ISIG),
    }


def main():
    wait_for = sys.argv[1].encode()
    signal_number = getattr(signal, sys.argv[2])
    command = sys.argv[3:]
    master, slave = os.openpty()
    before = termios.tcgetattr(slave)
    # テストランナーの端末やシグナルの影響を受けないよう、新しいセッションで起動します。
    child = subprocess.Popen(
        command, stdin=slave, stdout=slave, stderr=slave, start_new_session=True
    )
    deadline = time.monotonic() + TIMEOUT_SECONDS
    output = b""

    def read_output(timeout):
        """出力を読み取り、読み取れたかを返します。"""
        nonlocal output
        ready, _, _ = select.select([master], [], [], timeout)

        if not ready:
            return False

        chunk = os.read(master, READ_SIZE)
        output += chunk
        return bool(chunk)

    def running():
        return child.poll() is None and time.monotonic() < deadline

    while wait_for not in output and running():
        read_output(POLL_SECONDS)

    during = termios.tcgetattr(slave)

    if child.poll() is None:
        os.kill(child.pid, signal_number)

    while running():
        read_output(POLL_SECONDS)

    timed_out = child.poll() is None

    if timed_out:
        child.kill()
        child.wait()

    # 終了までに書き込まれた残りの出力も読み取ります。
    while read_output(0):
        pass

    after = termios.tcgetattr(slave)
    print(
        json.dumps(
            {
                "after": input_flags(after),
                "before": input_flags(before),
                "during": input_flags(during),
                # 負の値はシグナルによる終了です。
                "exitCode": None if timed_out else child.returncode,
                "output": output.decode("utf-8", "replace"),
                "restored": after == before,
            }
        )
    )


main()
