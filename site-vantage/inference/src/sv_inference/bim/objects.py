"""`bimObjects` の子の入口と 1 要求の段取り(詳細設計 §20.7.2)。

`python -m sv_inference mesh-child --mode bim-objects` が `main` を呼ぶ。`run_job` は見出しと形 2 の入力を読み、段
`remove`(explain.remove)→ `cluster`(run は clusters.split、join・split は対象の点の選び)→ `mesh`(塊ごとに
contact.supplement → objview.select → 孫の objmesh.build → naming.describe)を順に呼び、結果の枠を `result.svf`
に書く。幾何の判定を持たない。標準出力は進みの JSON の行 `{stage, ratio, detail}` だけで(`mesh` の段は `detail` が
塊の総数、`ratio` が済んだ塊の数 ÷ 総数)、例外の文を出さない。終わりの値は 0 が済み(`result.svf` がある。塊 0 と
全部を飛ばしたときと `splitTooSmall` を含む)、10 が `MemoryError`、11 が空きの不足の `OSError`、12 が取り消し、
他(1)は親が `modelFailed` に写す。取り消しは部材ごと・連結の 100 万ボクセルごと・塊ごと・奥行きの格子ごとと、
孫を待つ間に確かめる。
"""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path
from typing import IO, Any, Callable

import numpy as np

from .. import frames
from ..mesh import result as result_frame
from ..progress import CancelToken
from . import clusters, contact, explain, naming, objfiles, objmesh, objview
from .fit import EXIT_CANCELLED, EXIT_DISK, EXIT_DONE, EXIT_FAILED, EXIT_MEMORY, _watch_cancel, exit_code, libs
from .inputs import load_objects
from .objworker import Worker, read_result, write_task
from .occupancy import Occupancy
from .params import FilledFace, ObjBox, ObjectResult, object_to_json
from .schema import ObjectsHeader, parse_objects_header

Emit = Callable[[str, float, int | None], None]
__all__ = ["EXIT_CANCELLED", "EXIT_DISK", "EXIT_DONE", "EXIT_FAILED", "EXIT_MEMORY", "Run", "build_result", "main",
           "parse_result", "run_job", "target_points"]
EPS = 1e-6
SKIP_REASONS = ("tooLarge", "timeout", "failed", "empty")
WORK = "objwork"
WorkerFactory = Callable[[float, "str | None"], Any]  # (時間の上限, 差し替えの build) → run(task, check)・close() を持つもの


def _union_bounds(boxes: list[ObjBox], margin: float) -> tuple[np.ndarray, np.ndarray]:
    lo = np.min([b.bounds(margin)[0] for b in boxes], axis=0)
    hi = np.max([b.bounds(margin)[1] for b in boxes], axis=0)
    return lo, hi


def _glb_bytes(blob: bytes) -> bytes:
    """詰めを含む塊から GLB の見出しの長さの分だけ。"""
    total = int.from_bytes(blob[8:12], "little") if len(blob) >= 12 else len(blob)
    return blob[:total] if 0 < total <= len(blob) else blob


def target_points(positions: np.ndarray, remaining: np.ndarray, box: ObjBox, glb: bytes,
                  cond: dict[str, float]) -> np.ndarray:
    """対象の点: 残りの点のうち、外接箱を各辺 boxMargin 広げた箱の中にあり、対象の GLB の面からの距離がボクセル以内の点。"""
    import open3d as o3d

    margin = float(cond["boxMargin"])
    grown = ObjBox(box.center, tuple(s + 2 * margin for s in box.size), box.yaw)  # type: ignore[arg-type]
    pts = np.asarray(positions)[remaining]
    inside = objview.box_distance(grown, pts) <= EPS
    cand = remaining[inside]
    if not len(cand):
        return cand
    vertices, _, faces = objfiles.read_glb(_glb_bytes(glb))
    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(o3d.core.Tensor((vertices + np.asarray(box.center)).astype(np.float32)),
                        o3d.core.Tensor(faces.astype(np.uint32)))
    query = np.asarray(positions)[cand].astype(np.float32)
    distance = scene.compute_distance(o3d.core.Tensor(query)).numpy()
    return cand[distance <= cond["voxel"] + EPS]


class Run:
    """1 つの要求の段取り。"""

    def __init__(self, header: ObjectsHeader, job_dir: Path, emit: Emit, token: CancelToken,
                 worker_build: str | None = None, worker_factory: WorkerFactory | None = None) -> None:
        self.header = header
        self.request = header.request
        self.cond = header.conditions
        self.job_dir = job_dir
        self.work = job_dir / WORK
        self._emit = emit
        self.token = token
        self.worker_build = worker_build
        self.worker_factory = worker_factory or (lambda timeout, build: Worker(timeout, build=build))
        self.panoramas = np.asarray(self.request.panoramas, dtype=np.float64).reshape(-1, 3)
        self._last: tuple[str, float] = ("", -1.0)

    def emit(self, stage: str, ratio: float, detail: int | None = None, force: bool = False) -> None:
        """段の中の進みは 1% ごとに出す(部材ごとの行で出力を埋めないため)。"""
        if force or stage != self._last[0] or ratio - self._last[1] >= 0.01 or ratio >= 1.0:
            self._last = (stage, ratio)
            self._emit(stage, ratio, detail)

    def _progress(self, stage: str) -> Callable[[float], None]:
        def report(ratio: float) -> None:
            self.token.check()
            self.emit(stage, min(1.0, max(0.0, ratio)))
        return report

    def _bounds(self, positions: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """範囲の箱(上限の距離)と、既定値の壁の見えた面に使う範囲の中心。"""
        req = self.request
        if req.range is not None:
            lo, hi = req.range.bounds()
        else:
            lo, hi = _union_bounds([t.box for t in req.targets], float(self.cond["boxMargin"]))
        lo, hi = np.asarray(lo, dtype=np.float64), np.asarray(hi, dtype=np.float64)
        return lo, hi, (lo + hi) / 2

    def select_clusters(self, positions: np.ndarray, remaining: np.ndarray, glbs: dict[str, bytes]
                        ) -> tuple[str, list[np.ndarray], list[str | None], clusters.ClusterStats]:
        req, cond = self.request, self.cond
        if req.mode == "run":
            out = clusters.split(positions, remaining, cond, self.token.check, self._progress("cluster"))
            return "ok", out.items, [None] * len(out.items), out.stats
        st = clusters.ClusterStats()
        chosen = [target_points(positions, remaining, t.box, glbs[t.blob], cond) for t in req.targets]
        self.token.check()
        if req.mode == "join":
            union = np.unique(np.concatenate(chosen)) if chosen else np.zeros(0, dtype=np.int64)
            st.clusters = int(len(union) > 0)
            return "ok", ([union] if len(union) else []), [None] if len(union) else [], st
        assert req.plane is not None
        pts = np.asarray(positions)[chosen[0]].astype(np.float64)
        signed = (pts - np.asarray(req.plane.point)) @ np.asarray(req.plane.normal)
        front, back = chosen[0][signed >= -EPS], chosen[0][signed < -EPS]
        minimum = int(cond["minClusterPoints"])
        if len(front) < minimum or len(back) < minimum:
            return "splitTooSmall", [], [], st
        keep, new = (front, back) if len(front) >= len(back) else (back, front)
        st.clusters = 2
        return "ok", [keep, new], ["keep", "new"], st

    def run(self, positions: np.ndarray, colors: np.ndarray, labels: np.ndarray, glbs: dict[str, bytes]
            ) -> tuple[str, list[ObjectResult], dict[str, Any]]:
        import open3d as o3d

        req, cond, check = self.request, self.cond, self.token.check
        started = time.monotonic()
        o3d.utility.random.seed(int(cond["seed"]))
        lo, hi, center = self._bounds(positions)
        check()
        self.emit("remove", 0.0, force=True)
        remaining, removed = explain.remove(positions, req.members, self.panoramas, center, cond, check,
                                            self._progress("remove"))
        self.emit("remove", 1.0, force=True)
        check()
        self.emit("cluster", 0.0, force=True)
        status, items, roles, cst = self.select_clusters(positions, remaining, glbs)
        self.emit("cluster", 1.0, force=True)
        skipped = {k: 0 for k in SKIP_REASONS}
        skipped["tooLarge"] = cst.too_large
        stats: dict[str, Any] = {
            "points": int(len(positions)), "removed": removed, "remaining": int(len(remaining)),
            "clusters": cst.clusters, "discarded": {"clusters": cst.discarded_clusters, "points": cst.discarded_points},
            "skipped": skipped, "overLimit": cst.over_limit, "supplemented": {"clusters": 0, "points": 0},
            "noMembrane": 0, "objects": 0}
        objects: list[ObjectResult] = []
        if status == "ok" and items:
            objects = self._mesh(positions, colors, labels, items, roles, lo, hi, stats)
        stats["objects"] = len(objects)
        stats["durationMs"] = int((time.monotonic() - started) * 1000)
        return status, objects, stats

    def _mesh(self, positions: np.ndarray, colors: np.ndarray, labels: np.ndarray, items: list[np.ndarray],
              roles: list[str | None], lo: np.ndarray, hi: np.ndarray, stats: dict[str, Any]) -> list[ObjectResult]:
        req, cond, check = self.request, self.cond, self.token.check
        total = len(items)
        self.emit("mesh", 0.0, total, force=True)
        faces = contact.faces_of(req.members, self.panoramas, (lo + hi) / 2)
        occupancy: Occupancy | None = None
        grids: objview.DepthGrids | None = None
        known = frozenset(req.labels)
        worker = self.worker_factory(float(cond["clusterTimeout"]), self.worker_build)
        out: list[ObjectResult] = []
        try:
            for k, idx in enumerate(items):
                check()
                pts = np.asarray(positions)[idx].astype(np.float64)
                sup = contact.supplement(pts, faces, cond)
                both = np.concatenate([pts, sup.points])
                box = naming.min_area_box(both[:, :2], both[:, 2])
                extent = objmesh.expanded(box, float(cond["boxMargin"]))
                reps, _ = objmesh.downsample(objmesh.to_local(pts, box), np.asarray(colors)[idx], extent,
                                             float(cond["repVoxel"]))
                reps_site = objmesh.rotate_z(reps, box.yaw) + np.asarray(box.center)
                if len(self.panoramas) and occupancy is None:
                    p_lo, p_hi = np.asarray(positions).min(axis=0), np.asarray(positions).max(axis=0)
                    occupancy = Occupancy(positions, cond["occupancyCell"], p_lo, p_hi)
                chosen = objview.select(reps_site, box, self.panoramas, occupancy, cond)
                grid_refs = []
                if chosen:
                    if grids is None:
                        grids = objview.DepthGrids(positions, self.panoramas, lo, hi, cond["depthNear"], self.work,
                                                   check)
                    grid_refs = [{"path": str(grids.path(g)), "index": g, "position": self.panoramas[g].tolist()}
                                 for g in chosen]
                else:
                    stats["noMembrane"] += 1
                if len(sup.points):
                    stats["supplemented"]["clusters"] += 1
                    stats["supplemented"]["points"] += int(len(sup.points))
                task = self.work / f"task-{k}"
                write_task(task, pts, np.asarray(colors)[idx], sup.points, sup.normals, box, cond,
                           (int(cond["seed"]) + k) % 2**31, grid_refs)
                outcome = worker.run(task, check)
                if outcome == "ok":
                    out.append(self._object(task, idx, labels, known, box, sup, roles[k], len(chosen)))
                else:
                    stats["skipped"][outcome] += 1
                shutil.rmtree(task, ignore_errors=True)
                self.emit("mesh", (k + 1) / total, total, force=True)
        finally:
            worker.close()
        return out

    def _object(self, task: Path, idx: np.ndarray, labels: np.ndarray, known: frozenset[int], box: ObjBox,
                sup: contact.Supplement, role: str | None, panoramas: int) -> ObjectResult:
        arrays, meta = read_result(task)
        v, f, flags = arrays["vertices"], arrays["faces"], arrays["flags"]
        candidate, filled, conf = naming.describe(np.asarray(labels)[idx], known, self.cond["nameRatio"],
                                                  int(meta["repPoints"]), v, f, flags)
        return ObjectResult(
            box=box, touching=tuple(sup.touching), points=int(len(idx)), depth=int(meta["depth"]),
            voxel=float(self.cond["repVoxel"]), simplified=bool(meta["simplified"]), confidence=conf,
            rep_points=int(meta["repPoints"]), label_ratio=None if candidate is None else candidate["ratio"],
            filled_ratio=filled, filled=tuple(FilledFace(m, name, n) for m, name, n in sup.filled),
            membrane={"panoramas": panoramas, "removed": int(meta["membraneRemoved"])} if panoramas else None,
            name_candidate=candidate, role=role, glb=objfiles.write_glb(v, arrays["colors"], f),
            marks=objfiles.write_marks(flags, arrays["distances"]))


def build_result(status: str, objects: list[ObjectResult], stats: dict[str, Any]) -> bytes:
    items, blobs = [], []
    for o in objects:
        items.append(object_to_json(o, len(blobs), len(blobs) + 1))
        blobs += [o.glb, o.marks]
    return frames.build({"status": status, "objects": items, "stats": stats, "libs": libs()}, blobs)


def parse_result(body: bytes) -> tuple[dict[str, Any], list[bytes]]:
    """結果の枠の見出しと塊(試験と確かめが使う)。"""
    header, blobs = frames.parse(body)
    return header, [bytes(b) for b in blobs]


def run_job(job_dir: Path, threads: int, emit: Emit, token: CancelToken, worker_build: str | None = None,
            worker_factory: WorkerFactory | None = None) -> int:
    """見出しと入力を読み、オブジェクト化して `result.svf` を書く。終わりの値を返し、例外を外へ出さない。
    worker_factory は試験が孫の代わりを渡す口(既定は objworker.Worker)。"""
    try:
        header = parse_objects_header(json.loads((job_dir / "header.json").read_text(encoding="utf-8")))
        positions, colors, labels, glbs = load_objects(header, job_dir / "input.bin")
        status, objects, stats = Run(header, job_dir, emit, token, worker_build,
                                       worker_factory).run(positions, colors, labels, glbs)
        token.check()
        result_frame.write(job_dir / "result.svf", build_result(status, objects, stats))
    except BaseException as exc:  # noqa: BLE001 — 種別だけを終わりの値にする
        if isinstance(exc, (KeyboardInterrupt, SystemExit)):
            raise
        return exit_code(exc)
    finally:
        shutil.rmtree(job_dir / WORK, ignore_errors=True)
    return EXIT_DONE


def main(job_dir: Path, threads: int, stdin: IO[str], stdout: IO[str], worker_build: str | None = None) -> int:
    """`mesh-child --mode bim-objects` の本体。"""
    token = CancelToken(0)
    _watch_cancel(stdin, token)

    def emit(stage: str, ratio: float, detail: int | None) -> None:
        stdout.write(json.dumps({"stage": stage, "ratio": round(float(ratio), 4), "detail": detail},
                                separators=(",", ":")) + "\n")
        stdout.flush()

    return run_job(job_dir, threads, emit, token, worker_build)
