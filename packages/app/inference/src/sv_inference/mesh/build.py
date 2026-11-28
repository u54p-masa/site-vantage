"""面張りの子の中の段取り(詳細設計 §17.7.4・§17.7.3・§19.7.1・§19.7.3)。

見出しを読み、段の関数(`stages.py`)を順に呼び、段の間と段の中の区切りで取り消しを確かめて進みの行を出す。
見出しに `tile.lod` があれば `color` の後に段 `lod` を流す。`--mode lod`(`meshLod`)は `decimate_lod` だけを呼ぶ。
幾何の判定を持たない。標準出力は進みの JSON の行 `{stage, ratio, detail}` だけで、例外の文を出さない。
終わりの値は 0 が済み(`result.svf` がある)、10 が `MemoryError`、11 が空きの不足の `OSError`、12 が取り消し、
他(1)は親が `modelFailed` に写す。
"""

from __future__ import annotations

import errno
import json
import threading
import time
from importlib import metadata
from pathlib import Path
from typing import IO, Any, Callable

import numpy as np

from ..progress import Cancelled, CancelToken
from . import result as result_frame
from . import stages
from .inputs import load
from .schema import MeshArrays, MeshHeader, MeshStats, PanoUse, check_lod_faces, parse_header, parse_lod_header

EXIT_DONE, EXIT_FAILED, EXIT_MEMORY, EXIT_DISK, EXIT_CANCELLED = 0, 1, 10, 11, 12
MEMBRANE_ROUNDS = 3
MARK_FILLED = 2
BOX_MARGIN = 1e-4  # 箱の各辺の半分 + 0.1 mm
CHECK_EPS = 1e-9

Emit = Callable[[str, float, int | None], None]


def _libs() -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for name in ("open3d", "numpy", "scipy"):
        try:
            out[name] = metadata.version(name)
        except metadata.PackageNotFoundError:  # pragma: no cover — 入っていない形は無い
            out[name] = None
    return out


class Builder:
    """1 つのジョブの段取り。段の名前で進みを出し、区切りで取り消しを確かめる。"""

    def __init__(self, header: MeshHeader, job_dir: Path, threads: int, emit: Emit, token: CancelToken) -> None:
        self.header = header
        self.job_dir = job_dir
        self.threads = threads
        self._emit = emit
        self.token = token
        self.stats = MeshStats()

    def _step(self, stage: str, lo: float = 0.0, hi: float = 1.0) -> Callable[[float], None]:
        def step(ratio: float) -> None:
            self.token.check()
            self._emit(stage, lo + (hi - lo) * ratio, None)
        return step

    def _begin(self, stage: str, ratio: float = 0.0) -> None:
        self.token.check()
        self._emit(stage, ratio, None)

    def _surface(self, points: np.ndarray, grids: list[Any], fixed: Any, rerun: bool,
                 ) -> tuple[MeshArrays, np.ndarray, Any, int, int, int]:
        """normals → poisson → membrane。穴の補完のやり直しでは、進みを段 holes の 0.2〜1 として出す。"""
        h = self.header
        v = h.voxel.size

        def part(stage: str, lo: float, hi: float) -> tuple[str, float, float]:
            if not rerun:
                return stage, 0.0, 1.0
            return "holes", 0.2 + 0.8 * lo, 0.2 + 0.8 * hi

        name, lo, hi = part("normals", 0.0, 0.25)
        self._begin(name, lo)
        normals = stages.estimate_normals(points, v, fixed) if fixed is not None else \
            stages.estimate_normals(points, v)
        self.token.check()
        normals, _ = stages.orient_normals(points, normals, grids, fixed=fixed, fallback="nearest",
                                           step=self._step(name, lo + (hi - lo) * 0.5, hi))
        name, lo, hi = part("poisson", 0.25, 0.5)
        self._begin(name, lo)
        mesh, densities = stages.poisson(points, normals, self.depth)
        self.token.check()
        initial = mesh.face_count
        mesh, density_removed = stages.trim_density(mesh, densities, h.conditions.density_percent)
        self._emit(name, hi, None)
        name, lo, hi = part("membrane", 0.5, 1.0)
        self._begin(name, lo)
        marks = np.zeros(mesh.face_count, dtype=np.uint8)
        before = mesh.face_count
        mesh, marks, _, mstats = stages.remove_membranes(mesh, marks, grids, None, MEMBRANE_ROUNDS,
                                                         step=self._step(name, lo, hi))
        return mesh, marks, mstats, initial, density_removed, before - mesh.face_count

    def run(self) -> bytes:
        h = self.header
        cond = h.conditions
        started = time.monotonic()
        import open3d as o3d

        o3d.utility.random.seed(cond.seed)
        self.rng = np.random.default_rng(cond.seed)
        inputs = load(h, self.job_dir / "input.bin")
        reps = np.asarray(inputs.positions, dtype=np.float64)
        colors = np.asarray(inputs.colors, dtype=np.uint8)
        grids = inputs.grids
        self.auto = cond.depth == "auto"
        self.depth = stages.depth_for(h.range, h.voxel.size) if self.auto else int(cond.depth)
        st = self.stats
        st.representatives = len(reps)
        mesh, marks, mstats, initial, density_removed, membrane_removed = self._surface(reps, grids, None, False)
        st.faces_initial, st.faces_density, st.faces_membrane = initial, density_removed, membrane_removed
        st.membrane_rounds = mstats.rounds
        st.visible_ratio, st.undecided_ratio = mstats.visible_ratio, mstats.unknown_ratio
        holes_uses: dict[int, PanoUse] = {}
        color_points, color_values = reps, colors
        self._begin("holes")
        if not cond.hole_fill:
            st.skipped_stages.append({"stage": "holes", "reason": "conditionOff"})
        elif not any(g.estimate is not None for g in grids):
            st.skipped_stages.append({"stage": "holes", "reason": "noDepthEstimate"})
        else:
            fill = stages.fill_holes(mesh, reps, grids, h.range, h.voxel, step=self._step("holes", 0.0, 0.2))
            holes_uses = fill.uses
            st.filled_points = fill.count
            if fill.count:
                points = np.concatenate([reps, fill.positions])
                flags = np.zeros(len(points), dtype=bool)
                flags[len(reps):] = True
                normals = np.zeros((len(points), 3))
                normals[len(reps):] = fill.normals
                mesh, marks, _, _, _, _ = self._surface(points, grids, (flags, normals), True)
                marks = marks | self._filled_marks(mesh, points, flags)
                color_points = points
                color_values = np.concatenate([colors, fill.colors])
        self._emit("holes", 1.0, None)
        self._begin("clip")
        mesh, parent = stages.clip_to_box(mesh, h.box)
        marks = np.asarray(marks, dtype=np.uint8)[parent]
        self._emit("clip", 1.0, None)
        self._begin("color")
        vertex_colors = stages.colorize(mesh, color_points, color_values)
        distances, far = stages.distance_marks(mesh, reps, cond.distance_threshold)
        marks = marks | far
        self._emit("color", 1.0, None)
        self._check_inside(mesh)
        levels: list[MeshArrays] | None = None
        lod: dict[str, int] | None = None
        if h.tile is not None and h.tile.ratios is not None:
            self._begin("lod")
            levels, lod_stats = stages.decimate_lod(MeshArrays(mesh.vertices, mesh.faces, vertex_colors), h.box,
                                                    h.tile.ratios, self.threads, step=self._step("lod"))
            for level in levels:
                self._check_inside(level)
            lod = lod_stats.to_json()
        st.faces_current = mesh.face_count
        st.faces_filled = st.marks_filled = int(((marks & MARK_FILLED) > 0).sum())
        st.marks_far = int(((marks & 1) > 0).sum())
        st.marks_suspect = int(((marks & 4) > 0).sum())
        st.duration_ms = int((time.monotonic() - started) * 1000)
        with_grid = {g.index for g in grids}
        panoramas = []
        for pano in h.panoramas:
            membrane = PanoUse("used") if pano.index in with_grid else PanoUse("notPlanned")
            holes = holes_uses.get(pano.index, PanoUse("notPlanned"))
            panoramas.append({"index": pano.index, "membrane": membrane.to_json(), "holes": holes.to_json()})
        return result_frame.build(mesh, vertex_colors, marks, distances,
                                  status="ok" if mesh.face_count else "empty",
                                  depth={"value": self.depth, "auto": self.auto}, stats=st.to_json(),
                                  panoramas=panoramas, libs=_libs(), levels=levels, lod=lod)

    @staticmethod
    def _filled_marks(mesh: MeshArrays, points: np.ndarray, flags: np.ndarray) -> np.ndarray:
        """3 頂点それぞれの最も近い点(代表の点と補う点)がすべて補う点である面に印 2。"""
        from scipy.spatial import cKDTree

        if not mesh.face_count:
            return np.zeros(0, dtype=np.uint8)
        _, nearest = cKDTree(points).query(mesh.vertices)
        filled_vertex = flags[nearest]
        return np.where(filled_vertex[mesh.faces].all(axis=1), MARK_FILLED, 0).astype(np.uint8)

    def _check_inside(self, mesh: MeshArrays) -> None:
        """頂点が箱の各辺の半分 + 0.1 mm の内か(外れれば段の関数の誤りなので結果を返さない)。"""
        if len(mesh.vertices) and not self.header.box.contains(mesh.vertices, BOX_MARGIN + CHECK_EPS).all():
            raise RuntimeError("vertex outside box")


def run_job(job_dir: Path, threads: int, emit: Emit, token: CancelToken) -> None:
    """見出しと入力を読み、面張りして `result.svf` を書く。"""
    header = parse_header(json.loads((job_dir / "header.json").read_text(encoding="utf-8")))
    body = Builder(header, job_dir, threads, emit, token).run()
    token.check()
    result_frame.write(job_dir / "result.svf", body)


def run_lod_job(job_dir: Path, threads: int, emit: Emit, token: CancelToken) -> None:
    """`meshLod`: 細かい段を読み、粗さの段を作って `result.svf` を書く(§19.7.3)。"""
    header = parse_lod_header(json.loads((job_dir / "header.json").read_text(encoding="utf-8")))
    data = np.memmap(job_dir / "input.bin", dtype=np.uint8, mode="r", shape=(header.total_bytes,))
    nv, nf = header.vertex_count, header.face_count

    def view(name: str, dtype: type, count: int) -> np.ndarray:
        ref = header.blob(name)
        assert ref is not None
        return data[ref.offset:ref.offset + count * np.dtype(dtype).itemsize].view(dtype)

    vertices = view("vertices", np.float32, nv * 3).reshape(nv, 3).astype(np.float64)
    colors = np.array(view("colors", np.uint8, nv * 3).reshape(nv, 3))
    faces = view("faces", np.uint32, nf * 3).reshape(nf, 3)
    check_lod_faces(faces, nv)
    token.check()
    emit("lod", 0.0, None)

    def step(ratio: float) -> None:
        token.check()
        emit("lod", ratio, None)

    levels, stats = stages.decimate_lod(MeshArrays(vertices, faces.astype(np.int64), colors), header.box,
                                        header.ratios, threads, step=step)
    token.check()
    result_frame.write(job_dir / "result.svf", result_frame.build_lod(levels, stats.to_json(), _libs()))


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


def exit_code(exc: BaseException) -> int:
    if isinstance(exc, Cancelled):
        return EXIT_CANCELLED
    if isinstance(exc, MemoryError):
        return EXIT_MEMORY
    if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:
        return EXIT_DISK
    return EXIT_FAILED


def main(job_dir: Path, threads: int, stdin: IO[str], stdout: IO[str], mode: str = "build") -> int:
    """`mesh-child` の本体(mode は `build` か `lod`)。例外の文とスタックを出さない。"""
    token = CancelToken(0)
    _watch_cancel(stdin, token)

    def emit(stage: str, ratio: float, detail: int | None) -> None:
        stdout.write(json.dumps({"stage": stage, "ratio": round(float(ratio), 4), "detail": detail},
                                separators=(",", ":")) + "\n")
        stdout.flush()

    try:
        (run_lod_job if mode == "lod" else run_job)(job_dir, threads, emit, token)
    except BaseException as exc:  # noqa: BLE001 — 種別だけを終わりの値にする
        if isinstance(exc, (KeyboardInterrupt, SystemExit)):
            raise
        return exit_code(exc)
    return EXIT_DONE
