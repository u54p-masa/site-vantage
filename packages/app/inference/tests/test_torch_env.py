"""torch_env.py の、torch を読む前に決める環境変数(詳細設計 §15.1.3、機能設計 §14.2.3)。

torch と GPU を要さない(環境変数の表と、torch を読まない別のプロセスで確かめる)。
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import sv_inference
from sv_inference import torch_env

SWITCH = "TORCH_DISABLE_NATIVE_JIT"


def test_ut_9252_prepare_turns_runtime_compile_off() -> None:
    """UT-9252 実行時のコンパイルを切る変数を、無いときも、入にする値が入っているときも 1 にし、ほかの変数は変えない。"""
    empty: dict[str, str] = {"PATH": "/usr/bin"}
    torch_env.prepare(empty)
    assert empty == {"PATH": "/usr/bin", SWITCH: "1"}

    enabled = {SWITCH: "0", "HF_HOME": "/models"}
    torch_env.prepare(enabled)
    assert enabled == {SWITCH: "1", "HF_HOME": "/models"}


def test_ut_9253_package_import_sets_switch_before_torch() -> None:
    """UT-9253 推論の部品のパッケージを読むだけで変数が立ち、その時点で torch はまだ読まれていない。"""
    env = {name: value for name, value in os.environ.items() if name != SWITCH}
    env["PYTHONPATH"] = str(Path(sv_inference.__file__).parents[1])
    code = ("import os, sys; import sv_inference; "
            f"print(os.environ.get({SWITCH!r})); print('torch' in sys.modules)")
    done = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, check=True)
    assert done.stdout.split() == ["1", "False"]
