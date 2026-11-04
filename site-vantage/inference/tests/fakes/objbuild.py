"""試験の孫の面張りの差し替え(詳細設計 §20.7.2)と、孫の代わりに同じプロセスで面張りする `Inline`。

`objworker` の孫は `--build <このファイル>:<関数>` で関数を読む。関数は `objmesh.build` と同じ引数で、塊の通し番号は
`seed`(条件の seed 0 のとき塊の番号と同じ)で見分ける。
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import numpy as np

PATH = str(Path(__file__).resolve())


def tetra(*args: Any) -> Any:
    """すぐ返す小さな閉じた形(4 面)。"""
    from sv_inference.bim.objmesh import MeshOut

    v = np.array([[0, 0, 0], [0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], np.float32)
    f = np.array([[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], np.int64)
    return MeshOut(v, np.full((4, 3), 128, np.uint8), f, np.zeros(4, np.uint8), np.zeros(4, np.float32), 9, False, 0,
                   4)


def _empty(*args: Any) -> Any:
    from sv_inference.bim.objmesh import MeshOut

    return MeshOut(np.zeros((0, 3), np.float32), np.zeros((0, 3), np.uint8), np.zeros((0, 3), np.int64),
                   np.zeros(0, np.uint8), np.zeros(0, np.float32), 9, False, 0, 0)


def sleep_second(*args: Any) -> Any:
    """2 番目の塊(seed 1)でだけ 30 秒眠る。"""
    if args[-1] == 1:
        time.sleep(30)
    return tetra()


def sleep_long(*args: Any) -> Any:
    time.sleep(10)
    return tetra()


def fail_then_empty(*args: Any) -> Any:
    """1 番目の塊で例外、2 番目で面 0。"""
    if args[-1] == 0:
        raise RuntimeError("boom")
    if args[-1] == 1:
        return _empty()
    return tetra()


def always_fail(*args: Any) -> Any:
    raise RuntimeError("boom")


def empty(*args: Any) -> Any:
    return _empty()


class Inline:
    """孫の代わりに同じプロセスで面張りする(試験がスパイで包んだ objmesh.build をそのまま呼ぶ)。"""

    def __init__(self, timeout: float, build: str | None) -> None:
        self.calls = 0

    def run(self, task: Path, check: Any = lambda: None) -> str:
        from sv_inference.bim import objmesh, objworker

        check()
        self.calls += 1
        return objworker.handle(task, lambda *a: objmesh.build(*a))

    def close(self) -> None:
        pass
