"""`bimFit` の子の入口と 1 要求の段取り(詳細設計 §18.7.3)。

`python -m sv_inference mesh-child --mode bim-fit` が `main` を呼ぶ。`run_job` は見出しと入力を読み、段
`segment`(pre.prepare → planes.extract → cylinders.extract)→ `fit`(classify.decide → slabs.fit → columns.fit →
walls.fit → openings.fit → pipes.fit)→ `evidence`(evidence.measure)を順に呼び、結果の枠を `result.svf` に書く。
幾何の判定を持たない。標準出力は進みの JSON の行 `{stage, ratio}` だけで、例外の文を出さない。
終わりの値は 0 が済み(`result.svf` がある。`tooFewPoints` と部材 0 を含む)、10 が `MemoryError`、11 が空きの不足の
`OSError`、12 が取り消し、他(1)は親が `modelFailed` に写す。返す前に全部の部材を `params.check_params` に通し、
通らない部材は捨てて `stats.dropped` に数える。
"""

from __future__ import annotations

import errno
import json
import threading
import time
from importlib import metadata
from pathlib import Path
from typing import IO, Callable

import numpy as np

from .. import frames
from ..mesh import result as result_frame
from ..progress import Cancelled, CancelToken
from . import classify, columns, cylinders, evidence, openings, pipes, planes, pre, slabs, walls
from .inputs import load
from .params import FittedMember, check_params, member_to_json
from .schema import parse_fit_header

EXIT_DONE, EXIT_FAILED, EXIT_MEMORY, EXIT_DISK, EXIT_CANCELLED = 0, 1, 10, 11, 12

Emit = Callable[[str, float], None]


def libs() -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for name in ("open3d", "numpy", "scipy"):
        try:
            out[name] = metadata.version(name)
        except metadata.PackageNotFoundError:  # pragma: no cover — 入っていない形は無い
            out[name] = None
    return out


def fit_members(positions: np.ndarray, kinds: np.ndarray, header: object, emit: Emit, token: CancelToken,
                ) -> tuple[str, list[FittedMember], dict[str, object]]:
    """当てはめの全体。(status, 部材, 統計)。座標は原点からの相対。"""
    from .schema import FitHeader

    assert isinstance(header, FitHeader)
    import open3d as o3d

    cond = header.conditions
    o3d.utility.random.seed(int(cond["seed"]))
    rng = np.random.default_rng(int(cond["seed"]))
    started = time.monotonic()
    check = token.check
    panoramas = np.array([p.position for p in header.panoramas], dtype=np.float64).reshape(-1, 3)
    image_ids = tuple(p.image_id for p in header.panoramas)
    center = np.asarray(header.range.center, dtype=np.float64)

    def step(stage: str, lo: float, hi: float) -> Callable[[float], None]:
        def report(ratio: float) -> None:
            check()
            emit(stage, lo + (hi - lo) * min(1.0, max(0.0, ratio)))
        return report

    check()
    emit("segment", 0.0)
    prep = pre.prepare(positions, kinds, panoramas, image_ids, center, header.range.bounds(), cond, check)
    emit("segment", 0.2)
    plane_list, rest = planes.extract(prep.points, prep.normals, prep.labels, cond, check, step("segment", 0.2, 0.7),
                                      prep.occupancy, prep.panoramas)
    emit("segment", 0.7)
    rest = rest[~planes.edge_points(plane_list, prep.points, rest, cond)]
    cylinder_list, _ = cylinders.extract(prep.points, prep.normals, prep.labels, rest, cond, rng, check,
                                         step("segment", 0.7, 1.0))
    emit("segment", 1.0)
    stats: dict[str, object] = {"points": int(len(positions)), "downsampled": int(prep.downsampled),
                                "planes": len(plane_list), "cylinders": len(cylinder_list)}
    if not plane_list and not cylinder_list:
        stats.update({"counts": {k: 0 for k in ("wall", "floor", "ceiling", "column", "pipe")}, "unused": 0,
                      "dropped": 0, "durationMs": int((time.monotonic() - started) * 1000)})
        return "tooFewPoints", [], stats
    check()
    emit("fit", 0.0)
    decisions, unused = classify.decide(plane_list, cylinder_list, prep.panoramas, float(center[2]), cond)
    check()
    slab_list = slabs.fit(decisions, prep.points, cond, check)
    emit("fit", 0.2)
    column_list, returned = columns.fit(decisions, prep.points, prep.labels, slab_list, cond, check)
    emit("fit", 0.4)
    wall_list = walls.fit(decisions, returned, prep.points, prep.normals, prep.labels, slab_list, cond, check)
    wall_list, slab_list = walls.absorb_slabs(wall_list, slab_list, prep.points, cond)
    emit("fit", 0.6)
    wall_list = openings.fit(wall_list, prep.points, prep.labels, prep.occupancy, prep.panoramas, cond, check)
    emit("fit", 0.8)
    pipe_list = pipes.fit(decisions, prep.labels, cond, check)
    emit("fit", 1.0)
    candidates = slab_list + column_list + wall_list + pipe_list
    kept = []
    dropped = 0
    for c in candidates:
        if check_params(c.kind, c.params) is None:
            kept.append(c)
        else:
            dropped += 1
    check()
    emit("evidence", 0.0)
    members = evidence.measure(kept, prep.points, prep.occupancy, prep.panoramas, prep.image_ids, cond, check,
                               step("evidence", 0.0, 1.0))
    emit("evidence", 1.0)
    counts = {k: sum(1 for m in members if m.kind == k) for k in ("wall", "floor", "ceiling", "column", "pipe")}
    stats.update({"counts": counts, "unused": int(unused), "dropped": dropped,
                  "durationMs": int((time.monotonic() - started) * 1000)})
    return "ok", members, stats


def build_result(status: str, members: list[FittedMember], stats: dict[str, object]) -> bytes:
    return frames.build({"status": status, "members": [member_to_json(m) for m in members], "stats": stats,
                         "libs": libs()}, [])


def parse_result(body: bytes) -> dict[str, object]:
    """結果の枠の見出し(試験と確かめが使う)。"""
    header, blobs = frames.parse(body)
    if blobs:
        raise ValueError("result blobs")
    return header


def exit_code(exc: BaseException) -> int:
    if isinstance(exc, Cancelled):
        return EXIT_CANCELLED
    if isinstance(exc, MemoryError):
        return EXIT_MEMORY
    if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:
        return EXIT_DISK
    return EXIT_FAILED


def run_job(job_dir: Path, threads: int, emit: Emit, token: CancelToken) -> int:
    """見出しと入力を読み、当てはめて `result.svf` を書く。終わりの値を返し、例外を外へ出さない。"""
    try:
        header = parse_fit_header(json.loads((job_dir / "header.json").read_text(encoding="utf-8")))
        positions, kinds = load(header, job_dir / "input.bin")
        status, members, stats = fit_members(positions, kinds, header, emit, token)
        token.check()
        result_frame.write(job_dir / "result.svf", build_result(status, members, stats))
    except BaseException as exc:  # noqa: BLE001 — 種別だけを終わりの値にする
        if isinstance(exc, (KeyboardInterrupt, SystemExit)):
            raise
        return exit_code(exc)
    return EXIT_DONE


def _watch_cancel(stream: IO[str], token: CancelToken) -> threading.Thread:
    def run() -> None:
        try:
            for line in stream:
                if line.strip() == "cancel":
                    token.cancel()
        except (OSError, ValueError):
            pass

    thread = threading.Thread(target=run, name="cancel-watch", daemon=True)
    thread.start()
    return thread


def main(job_dir: Path, threads: int, stdin: IO[str], stdout: IO[str]) -> int:
    """`mesh-child --mode bim-fit` の本体。"""
    token = CancelToken(0)
    _watch_cancel(stdin, token)

    def emit(stage: str, ratio: float) -> None:
        stdout.write(json.dumps({"stage": stage, "ratio": round(float(ratio), 4)}, separators=(",", ":")) + "\n")
        stdout.flush()

    return run_job(job_dir, threads, emit, token)
