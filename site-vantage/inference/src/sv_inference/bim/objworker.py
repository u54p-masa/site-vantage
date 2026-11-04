"""塊の面張りの孫の入口と、子の側の呼び出し・時間切れ・作り直し(詳細設計 §20.7.2)。

Open3D の 1 回の呼び出しは中で止められないので、塊の面張り(`objmesh.build`)は孫のプロセスで行い、1 つの塊の
時間の上限(条件の `clusterTimeout`)を超えたら孫を終わらせて作り直し、その塊を `timeout` で飛ばす。孫は持ち続け、
塊を 1 つずつ渡す(塊ごとの起動の時間を避ける)。

- 渡し方: 子は作業の置き場の `task-<n>/` に点・色・補う点と法線(`np.save`)と `meta.json`(外接箱・条件・種・
  奥行きの格子のファイル)を書き、孫の標準入力へその置き場のパスを 1 行で書く。孫は結果を同じ置き場の
  `result.npz`・`result.json` に書き、標準出力へ `ok`・`empty`(面が 0)・`failed`(例外)の 1 行を返す。
- 孫: `python -m sv_inference.bim.objworker`。起動してライブラリを読み込んだら `ready` の 1 行を出し、子はそれを
  待ってから塊を渡す(読み込みの時間を塊の時間の上限に数えない)。環境は `childproc.child_env` に `OMP_NUM_THREADS=1` を足したもの
  (決まった結果のため)。例外の文とスタックを出さない。`--build <ファイル>:<関数>` は試験が面張りを差し替える口。
"""

from __future__ import annotations

import importlib.util
import json
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import IO, Any, Callable

import numpy as np

from .. import childproc
from .params import ObjBox

Outcome = str  # ok・empty・failed・timeout
POLL_SEC = 0.2  # 待つ間の取り消しの確かめの間隔
START_SEC = 120.0  # 孫の起動(ライブラリの読み込み)を待つ上限。塊の時間の上限には数えない


def worker_env() -> dict[str, str]:
    from ..mesh.child import package_root

    return childproc.child_env(None, {"OMP_NUM_THREADS": "1", "PYTHONPATH": package_root(), "PYTHONUNBUFFERED": "1"})


def worker_command(build: str | None = None) -> list[str]:
    cmd = [sys.executable, "-m", "sv_inference.bim.objworker"]
    return cmd + (["--build", build] if build else [])


def write_task(task: Path, points: np.ndarray, colors: np.ndarray, supp: np.ndarray, supp_normals: np.ndarray,
               box: ObjBox, cond: dict[str, float], seed: int, grids: list[dict[str, Any]]) -> None:
    """塊の面張りの入力を置き場に書く。grids は `{path, index, position}`(原点からの相対)の列。"""
    task.mkdir(parents=True, exist_ok=True)
    np.save(task / "points.npy", np.asarray(points, dtype=np.float64))
    np.save(task / "colors.npy", np.asarray(colors, dtype=np.uint8))
    np.save(task / "supp.npy", np.asarray(supp, dtype=np.float64).reshape(-1, 3))
    np.save(task / "suppn.npy", np.asarray(supp_normals, dtype=np.float64).reshape(-1, 3))
    meta = {"box": box.to_json(), "cond": cond, "seed": int(seed), "grids": grids}
    (task / "meta.json").write_text(json.dumps(meta), encoding="utf-8")


def read_result(task: Path) -> tuple[dict[str, np.ndarray], dict[str, Any]]:
    data = np.load(task / "result.npz")
    arrays = {k: data[k] for k in ("vertices", "colors", "faces", "flags", "distances")}
    return arrays, json.loads((task / "result.json").read_text(encoding="utf-8"))


class Worker:
    """子の側。孫を持ち、塊を渡して待つ。時間切れと孫の終わりで作り直す。"""

    def __init__(self, timeout: float, *, build: str | None = None,
                 command: list[str] | None = None, environ: dict[str, str] | None = None) -> None:
        self.timeout = float(timeout)
        self._command = command or worker_command(build)
        self._environ = environ
        self._spawned: childproc.Spawned | None = None
        self._lines: queue.Queue[str | None] = queue.Queue()

    @property
    def pid(self) -> int | None:
        return None if self._spawned is None else self._spawned.proc.pid

    def _start(self, check: Callable[[], None]) -> subprocess.Popen[bytes] | None:
        """孫を(無ければ)起こして ready を待つ。起動に失敗したら None。"""
        if self._spawned is not None and self._spawned.proc.poll() is None:
            return self._spawned.proc
        self.close()
        self._lines = queue.Queue()
        self._spawned = childproc.spawn(self._command, env=self._environ or worker_env(), stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        proc = self._spawned.proc
        lines = self._lines

        def read(stream: IO[bytes]) -> None:
            try:
                for line in stream:
                    lines.put(line.decode("ascii", "replace").strip())
            except (OSError, ValueError):  # pragma: no cover — 閉じた管
                pass
            lines.put(None)

        threading.Thread(target=read, args=(proc.stdout,), name="objworker-read", daemon=True).start()
        if self._wait(START_SEC, check) != "ready":
            self.close()
            return None
        return proc

    def _wait(self, seconds: float, check: Callable[[], None]) -> str | None:
        """孫の次の行(時間切れは "timeout"、孫の終わりは None)。待つ間も check を呼び、例外なら孫を終わらせて投げ直す。"""
        deadline = time.monotonic() + seconds
        while True:
            try:
                check()
            except BaseException:
                self.close()
                raise
            left = deadline - time.monotonic()
            if left <= 0:
                return "timeout"
            try:
                return self._lines.get(timeout=min(POLL_SEC, left))
            except queue.Empty:
                continue

    def run(self, task: Path, check: Callable[[], None] = lambda: None) -> Outcome:
        """塊 1 つを渡して終わり方を返す。待つ間も check(取り消しの確かめ)を呼び、例外なら孫を終わらせて投げ直す。"""
        proc = self._start(check)
        if proc is None:
            return "failed"
        try:
            assert proc.stdin is not None
            proc.stdin.write((str(task) + "\n").encode("utf-8"))
            proc.stdin.flush()
        except (OSError, ValueError):
            self.close()
            return "failed"
        line = self._wait(self.timeout, check)
        if line == "timeout":
            self.close()
            return "timeout"
        if line is None:
            self.close()
            return "failed"
        return line if line in ("ok", "empty", "failed") else "failed"

    def close(self) -> None:
        """孫を終わらせる(終わっていれば何もしない)。"""
        spawned, self._spawned = self._spawned, None
        if spawned is None:
            return
        try:
            if spawned.proc.stdin is not None:
                spawned.proc.stdin.close()
        except OSError:  # pragma: no cover — 閉じた管
            pass
        childproc.kill_tree(spawned.proc)
        spawned.close_job()


# ---- 孫の側 ----

Build = Callable[..., Any]


def load_build(spec: str | None) -> Build:
    if not spec:
        from .objmesh import build

        return build
    path, _, name = spec.rpartition(":")
    module_spec = importlib.util.spec_from_file_location("sv_objworker_build", path)
    assert module_spec is not None and module_spec.loader is not None
    module = importlib.util.module_from_spec(module_spec)
    module_spec.loader.exec_module(module)
    return getattr(module, name)


def handle(task: Path, build: Build) -> str:
    """1 つの置き場を面張りして結果を書き、終わり方を返す。"""
    from .objview import load_grid

    try:
        meta = json.loads((task / "meta.json").read_text(encoding="utf-8"))
        box = ObjBox(tuple(meta["box"]["center"]), tuple(meta["box"]["size"]), float(meta["box"]["yaw"]))
        grids = [load_grid(Path(g["path"]), int(g["index"]), np.asarray(g["position"], dtype=np.float64))
                 for g in meta["grids"]]
        out = build(np.load(task / "points.npy"), np.load(task / "colors.npy"), np.load(task / "supp.npy"),
                    np.load(task / "suppn.npy"), box, grids or None, meta["cond"], int(meta["seed"]))
        if not len(out.faces):
            return "empty"
        np.savez(task / "result.npz", vertices=out.vertices, colors=out.colors, faces=out.faces, flags=out.flags,
                 distances=out.distances)
        (task / "result.json").write_text(json.dumps({"depth": int(out.depth), "simplified": bool(out.simplified),
                                                      "membraneRemoved": int(out.membrane_removed),
                                                      "repPoints": int(out.rep_points)}), encoding="utf-8")
        return "ok"
    except Exception:  # noqa: BLE001 — 種別だけを返す
        return "failed"


def main(argv: list[str], stdin: IO[str], stdout: IO[str]) -> int:
    import argparse

    parser = argparse.ArgumentParser(prog="objworker")
    parser.add_argument("--build")
    args = parser.parse_args(argv)
    try:
        build = load_build(args.build)
        import open3d  # noqa: F401 — 読み込みの時間を塊の時間の上限に数えないため、先に読む
        import scipy.spatial  # noqa: F401
    except Exception:  # noqa: BLE001 — 例外の文を出さない
        return 1
    stdout.write("ready\n")
    stdout.flush()
    for line in stdin:
        task = line.strip()
        if not task:
            continue
        stdout.write(handle(Path(task), build) + "\n")
        stdout.flush()
    return 0


if __name__ == "__main__":  # pragma: no cover — 孫のプロセスで動く
    sys.exit(main(sys.argv[1:], sys.stdin, sys.stdout))
