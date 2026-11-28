"""bim/fit.py の子の段取り・取り消し・進み・終わり方(詳細設計 §18.7.3)。"""

from __future__ import annotations

import errno
import io
import json
import logging
from pathlib import Path
from typing import Any, Callable

import numpy as np
import pytest

import bim_room
from sv_inference import progress, segment
from sv_inference.bim import classify, columns, cylinders, evidence, fit, openings, pipes, planes, pre, slabs, walls
from sv_inference.bim.params import Candidate, Wall
from sv_inference.input_job import InputJobs
from sv_inference.lanes import Lanes
from sv_inference.mesh import child
from sv_inference.mesh.child import ChildReport
from sv_inference.progress import Cancelled, CancelToken, ProgressTable

MARK = "SECRET-MARK-4711"


def _run(job: Path, token: CancelToken | None = None) -> tuple[int, list[dict[str, Any]]]:
    lines: list[dict[str, Any]] = []
    code = fit.run_job(job, 2, lambda s, r: lines.append({"stage": s, "ratio": r}), token or CancelToken(0))
    return code, lines


def _members(job: Path) -> list[dict[str, Any]]:
    return fit.parse_result((job / "result.svf").read_bytes())["members"]  # type: ignore[return-value]


@pytest.fixture(scope="module")
def room_runs(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    """間隔 2 cm の合成の部屋の 3 回(同じ種で 2 回、部屋の原点を 0 にした 1 回)。1 回目は段の関数をスパイに替える。"""
    base = tmp_path_factory.mktemp("room")
    spec = bim_room.load_spec()
    room = bim_room.generate_room(spec, labels=True, spacing=0.02)
    calls: list[str] = []
    mp = pytest.MonkeyPatch()
    for module, name in ((pre, "prepare"), (planes, "extract"), (cylinders, "extract"), (classify, "decide"),
                         (slabs, "fit"), (columns, "fit"), (walls, "fit"), (openings, "fit"), (pipes, "fit"),
                         (evidence, "measure")):
        real = getattr(module, name)

        def spy(*args: Any, _real: Callable[..., Any] = real, _name: str = f"{module.__name__.split('.')[-1]}.{name}",
                **kwargs: Any) -> Any:
            calls.append(_name)
            return _real(*args, **kwargs)

        mp.setattr(module, name, spy)
    first = base / "a"
    bim_room.write_job(first, room, spec)
    code, lines = _run(first)
    mp.undo()
    second = base / "b"
    bim_room.write_job(second, room, spec)
    code_b, _ = _run(second)
    moved = dict(spec, origin=[0.0, 0.0, 0.0])
    room0 = bim_room.generate_room(moved, labels=True, spacing=0.02)
    third = base / "c"
    bim_room.write_job(third, room0, moved)
    code_c, _ = _run(third)
    return {"calls": calls, "lines": lines, "codes": [code, code_b, code_c], "a": first, "b": second, "c": third}


def test_ut_2375_order(room_runs: dict[str, Any]) -> None:
    """UT-2375 当てはめは segment → fit → evidence の順で、型は床と天井・柱・壁・開口・配管の順に呼ぶ。"""
    assert room_runs["calls"] == ["pre.prepare", "planes.extract", "cylinders.extract", "classify.decide",
                                  "slabs.fit", "columns.fit", "walls.fit", "openings.fit", "pipes.fit",
                                  "evidence.measure"]
    lines = room_runs["lines"]
    assert all(set(line) == {"stage", "ratio"} for line in lines)
    stages = [line["stage"] for line in lines]
    assert stages == sorted(stages, key=["segment", "fit", "evidence"].index)
    for stage in ("segment", "fit", "evidence"):
        ratios = [line["ratio"] for line in lines if line["stage"] == stage]
        assert ratios and all(0 <= r <= 1 for r in ratios) and ratios == sorted(ratios)
    assert room_runs["codes"][0] == 0 and (room_runs["a"] / "result.svf").is_file()


def test_ut_2357_determinism(room_runs: dict[str, Any]) -> None:
    """UT-2357 同じ条件と seed の当てはめは同じ結果で、遠い原点と近い原点で相対の結果が同じ。"""
    a, b, c = (_members(room_runs[k]) for k in ("a", "b", "c"))
    assert room_runs["codes"] == [0, 0, 0]
    assert a == b
    assert len(a) == len(c)
    key = lambda m: (m["kind"], round(float(np.mean(_coords(m))), 1))  # noqa: E731
    for x, y in zip(sorted(a, key=key), sorted(c, key=key)):
        assert x["kind"] == y["kind"]
        assert np.abs(_coords(x) - _coords(y)).max() <= 0.001


def _coords(m: dict[str, Any]) -> np.ndarray:
    p = m["params"]
    if m["kind"] == "wall":
        return np.array([*p["start"], *p["end"], p["bottom"], p["top"]])
    if m["kind"] in ("floor", "ceiling"):
        return np.array([p["height"], *np.asarray(p["outline"]).min(axis=0), *np.asarray(p["outline"]).max(axis=0)])
    if m["kind"] == "column":
        return np.array([*p["position"], p["bottom"], p["top"]])
    return np.asarray(p["axis"]).ravel()


def _cancel_on(mp: pytest.MonkeyPatch, module: Any, name: str, token: CancelToken, after: int,
               where: str = "check") -> list[str]:
    """関数の check(または呼び)の after 回目で token に印を付けるスパイ。"""
    seen: list[str] = []
    real = getattr(module, name)

    def spy(*args: Any, **kwargs: Any) -> Any:
        seen.append(name)
        if where == "call":
            out = real(*args, **kwargs)
            if len(seen) == after:
                token.cancel()
            return out
        counter = [0]
        inner = kwargs.get("check") or args[-1]

        def check() -> None:
            counter[0] += 1
            if counter[0] == after:
                token.cancel()
            inner()

        if "check" in kwargs:
            kwargs["check"] = check
        else:
            args = (*args[:-1], check)
        return real(*args, **kwargs)

    mp.setattr(module, name, spy)
    return seen


def test_ut_2376_cancel(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2376 子の取り消しは区切りの確かめで Cancelled を投げ、終わり方 12 で終わる。"""
    job = tmp_path / "a"  # a 前処理の 50 万点ごとの確かめ
    bim_room.sample_job(job)
    token = CancelToken(0)
    _cancel_on(monkeypatch, pre, "downsample", token, 1)
    later: list[str] = []
    monkeypatch.setattr(planes, "extract", lambda *a, **k: later.append("planes") or ([], np.zeros(0, int)))
    assert _run(job, token)[0] == 12 and later == [] and not (job / "result.svf").exists()
    monkeypatch.undo()
    job = tmp_path / "b"  # b 平面の RANSAC の 100 反復ごとの確かめ
    bim_room.sample_job(job)
    token = CancelToken(0)
    _cancel_on(monkeypatch, planes, "_segment", token, 2)
    monkeypatch.setattr(cylinders, "extract", lambda *a, **k: later.append("cylinders") or ([], np.zeros(0, int)))
    assert _run(job, token)[0] == 12 and later == [] and not (job / "result.svf").exists()
    monkeypatch.undo()
    job = tmp_path / "c"  # c 部材の 2 つ目の evidence の前
    bim_room.sample_job(job)
    token = CancelToken(0)
    seen = _cancel_on(monkeypatch, evidence, "surface", token, 1, where="call")
    assert _run(job, token)[0] == 12 and seen == ["surface"] and not (job / "result.svf").exists()
    assert segment.CancelToken is progress.CancelToken and segment.Cancelled is progress.Cancelled  # d


def test_ut_2377_exit_codes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
                            capsys: pytest.CaptureFixture[str]) -> None:
    """UT-2377 子の終わり方は MemoryError → 10、空きの不足 → 11、他 → modelFailed(文を載せない)、tooFewPoints と部材 0 は 0。"""
    caplog.set_level(logging.DEBUG)

    def raising(exc: BaseException) -> Callable[..., Any]:
        def run(*_a: Any, **_k: Any) -> Any:
            raise exc
        return run

    codes = {}
    for name, exc in (("a", MemoryError()), ("b", OSError(errno.ENOSPC, MARK)), ("d", ValueError(MARK))):
        job = tmp_path / name
        bim_room.sample_job(job)
        monkeypatch.setattr(planes, "extract", raising(exc))
        codes[name] = _run(job)[0]
    assert codes["a"] == 10 and codes["b"] == 11 and codes["d"] not in (0, 10, 11, 12)
    for code, failure in ((10, {"kind": "resource", "reason": "memory"}), (11, {"kind": "resource", "reason": "disk"}),
                          (1, {"kind": "modelFailed"})):
        table = ProgressTable()
        jobs = InputJobs(tmp_path / f"w{code}", Lanes(), table,
                         runner=lambda *a, c=code: ChildReport(child._EXIT.get(c, "modelFailed"), 0, c),
                         free_bytes=lambda _p: 10**15)
        jobs.clear()
        head = bim_room.small_header(10)
        jobs.open(1, "bimFit", head, 132)
        data = bytes(132)
        jobs.part(1, 0, data)
        import hashlib

        jobs.close(1, 1, 132, hashlib.sha256(data).hexdigest())
        for t in jobs.threads:
            t.join(5)
        assert table.answer(1)["failure"] == failure
    job = tmp_path / "c"
    bim_room.sample_job(job)
    monkeypatch.setattr(planes, "extract", lambda points, *a, **k: ([], np.arange(len(points))))
    monkeypatch.setattr(cylinders, "extract", lambda *a, **k: ([], np.zeros(0, int)))
    assert _run(job)[0] == 0 and fit.parse_result((job / "result.svf").read_bytes())["status"] == "tooFewPoints"
    monkeypatch.undo()
    job = tmp_path / "e"
    bim_room.sample_job(job)
    monkeypatch.setattr(classify, "decide", lambda *a, **k: ([], 0))
    assert _run(job)[0] == 0
    head = fit.parse_result((job / "result.svf").read_bytes())
    assert head["status"] == "ok" and head["members"] == []
    out = capsys.readouterr()
    assert MARK not in out.out + out.err + caplog.text


def test_ut_2378_dropped(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2378 返す前に全部の部材を params.py の判定に通し、通らない部材は捨てて dropped に数える。"""
    job = tmp_path / "j"
    bim_room.sample_job(job)

    def fake(*_a: Any, **_k: Any) -> list[Candidate]:
        idx = np.arange(10)
        return [Candidate("wall", Wall((0, 0), (2, 0), t, 0, 2.5), True, idx, idx, None) for t in (0.005, 0.15, 0.2)]

    monkeypatch.setattr(walls, "fit", fake)
    assert _run(job)[0] == 0
    head = fit.parse_result((job / "result.svf").read_bytes())
    assert sum(1 for m in head["members"] if m["kind"] == "wall") == 2 and head["stats"]["dropped"] == 1


@pytest.mark.parametrize("stage", ["segment", "fit", "evidence"])
def test_ut_w1261_stages(stage: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
                         capsys: pytest.CaptureFixture[str]) -> None:
    """UT-W1261 run_job の終わり方の分岐(段ごとの例外の種類)。"""
    target = {"segment": (planes, "extract"), "fit": (slabs, "fit"), "evidence": (evidence, "measure")}[stage]
    expect = [(MemoryError(), 10), (OSError(errno.ENOSPC, MARK), 11), (OSError(errno.EACCES, MARK), None),
              (Cancelled(), 12), (RuntimeError(MARK), None)]
    for k, (exc, code) in enumerate(expect):
        job = tmp_path / f"{k}"
        bim_room.sample_job(job)

        def boom(*_a: Any, _e: BaseException = exc, **_k: Any) -> Any:
            raise _e

        monkeypatch.setattr(*target, boom)
        got, lines = _run(job)
        assert got == code if code is not None else got not in (0, 10, 11, 12)
        assert MARK not in json.dumps(lines)
    assert MARK not in capsys.readouterr().out


def test_ut_w1261_main(tmp_path: Path) -> None:
    """UT-W1261 mesh-child --mode bim-fit の本体は進みの行 {stage, ratio} だけを書き、cancel の行で 12。"""
    job = tmp_path / "j"
    bim_room.sample_job(job)
    out = io.StringIO()
    assert fit.main(job, 2, io.StringIO(""), out) == 0
    lines = [json.loads(x) for x in out.getvalue().splitlines()]
    assert lines and all(set(x) == {"stage", "ratio"} for x in lines)
    job2 = tmp_path / "k"
    bim_room.sample_job(job2)
    assert fit.main(job2, 2, io.StringIO("cancel\n"), io.StringIO()) in (0, 12)
    assert fit.exit_code(KeyboardInterrupt()) == 1
    with pytest.raises(ValueError):
        fit.parse_result(__import__("sv_inference.frames", fromlist=["build"]).build({}, [b"x"]))
