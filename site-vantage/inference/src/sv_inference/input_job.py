"""入力を分けて送るジョブ(詳細設計 §17.7.2・§19.7.3・§19.7.4、機能設計 §16.3.2)。

開く・塊・閉じる・結果の塊の受け渡し・寿命・作業の置き場を持ち、要求の種類の中身は知らない(見出しの検証と
子の起動は種類ごとの関数を呼ぶ)。種類は `meshBuild`(子の `--mode build`)と `meshLod`(`--mode lod`)で、
部材の当てはめ `bimFit`(`--mode bim-fit`。詳細設計 §18.7.2)とオブジェクト化 `bimObjects`(`--mode bim-objects`。
詳細設計 §20.7.2)も同じ規則で、どれも `cpu` の通り道の席を 1 つずつ取る。口(`/v1/mesh-*`・`/v1/mesh-lod-*`)が種類を固定し、合わない
ジョブの塊・閉じる・結果は 400。置き場は作業の置き場の `jobs/<requestId>/` に `header.json`・`input.bin`・
`result.svf`。`requestId` は正の安全な整数だけを受ける。閉じたジョブは `cpu` の通り道(`lanes.py`)の席を
取って子を起動し、取れなければ `queued` で待つ(`gpu` の通り道とは独立で、モデルの読み込み中でも受ける)。
"""

from __future__ import annotations

import hashlib
import json
import shutil
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from .lanes import Lanes
import numpy as np

from .bim.schema import FitHeader, ObjectsHeader, parse_fit_header, parse_objects_header
from .mesh.child import ChildReport, Mode, run_child
from .mesh.schema import LodHeader, MeshHeader, SchemaError, check_lod_faces, parse_header, parse_lod_header
from .progress import ProgressTable, Row

PART_MAX = 32 * 1024 * 1024
DISK_RESERVE = 2 * 1024**3
IDLE_SEC = 60.0  # 塊の間
RETURNED_SEC = 60.0  # 結果を全部返してから
DONE_SEC = 600.0  # 済んでから(受け取られなければ)
PARSERS: dict[str, Callable[[Any], MeshHeader | LodHeader | FitHeader | ObjectsHeader]] = {
    "meshBuild": parse_header, "meshLod": parse_lod_header, "bimFit": parse_fit_header,
    "bimObjects": parse_objects_header}
MODES: dict[str, Mode] = {"meshBuild": "build", "meshLod": "lod", "bimFit": "bim-fit", "bimObjects": "bim-objects"}
KINDS = tuple(PARSERS)


class JobError(Exception):
    """要求の失敗。status と本文の種別(`badRequest`・`disk`)。"""

    def __init__(self, status: int, code: str) -> None:
        super().__init__(code)
        self.status = status
        self.code = code


BAD = JobError(400, "badRequest")


@dataclass
class Job:
    request_id: int
    kind: str
    header_json: str
    header: MeshHeader | LodHeader | FitHeader | ObjectsHeader
    total_bytes: int
    directory: Path
    row: Row
    state: str = "open"  # open・queued・running・done・failed・cancelled
    last_seq: int = -1
    written: int = 0
    digest: Any = field(default_factory=hashlib.sha256)
    touched: float = 0.0
    finished: float | None = None
    result_parts: int = 0
    result_bytes: int = 0
    returned: set[int] = field(default_factory=set)
    returned_at: float | None = None


Runner = Callable[[Path, int, Any, Callable[[str, float, int | None], None], Mode], ChildReport]


def _default_runner(job_dir: Path, threads: int, token: Any,
                    on_progress: Callable[[str, float, int | None], None], mode: Mode) -> ChildReport:
    return run_child(job_dir, threads, token, on_progress, mode=mode)


def _free_bytes(path: Path) -> int:
    return shutil.disk_usage(path).free


class InputJobs:
    def __init__(self, work: Path, lanes: Lanes, progress: ProgressTable, *, runner: Runner = _default_runner,
                 clock: Callable[[], float] = time.monotonic, free_bytes: Callable[[Path], int] = _free_bytes,
                 part_max: int = PART_MAX) -> None:
        self.root = work / "jobs"
        self.lanes = lanes
        self.progress = progress
        self._runner = runner
        self._clock = clock
        self._free = free_bytes
        self._part_max = part_max
        self._jobs: dict[int, Job] = {}
        self._queue: deque[int] = deque()
        self._lock = threading.RLock()
        self.threads: list[threading.Thread] = []
        lanes.on_release(lambda lane: self._pump() if lane == "cpu" else None)

    # ---- 起動 ----

    def clear(self) -> None:
        """起動のときに `jobs/` の下を全部消す。"""
        if self.root.exists():
            shutil.rmtree(self.root, ignore_errors=True)
        self.root.mkdir(parents=True, exist_ok=True)

    # ---- 開く・塊・閉じる ----

    def open(self, request_id: int, kind: str, header: Any, total_bytes: int) -> dict[str, Any]:
        self.sweep()
        if kind not in KINDS:
            raise BAD
        try:
            parsed = PARSERS[kind](header)
        except SchemaError:
            raise BAD from None
        if total_bytes != parsed.total_bytes:
            raise BAD
        canonical = json.dumps(header, sort_keys=True, separators=(",", ":"))
        with self._lock:
            job = self._jobs.get(request_id)
            if job is not None:
                if job.kind == kind and job.header_json == canonical and job.total_bytes == total_bytes:
                    return {"requestId": request_id}
                raise BAD
            self.root.mkdir(parents=True, exist_ok=True)
            if self._free(self.root) < total_bytes + DISK_RESERVE:
                raise JobError(503, "disk")
            directory = self.root / str(int(request_id))
            directory.mkdir(parents=True, exist_ok=False)
            (directory / "header.json").write_text(canonical, encoding="utf-8")
            (directory / "input.bin").write_bytes(b"")
            row = self.progress.add(request_id, kind, "queued")
            job = Job(request_id, kind, canonical, parsed, total_bytes, directory, row, touched=self._clock())
            row.token.on_cancel(lambda: self._cancelled(request_id))
            self._jobs[request_id] = job
        return {"requestId": request_id}

    def _job(self, request_id: int, kind: str | None) -> Job | None:
        job = self._jobs.get(request_id)
        return None if job is None or (kind is not None and job.kind != kind) else job

    def part(self, request_id: int, seq: int, data: memoryview | bytes, kind: str | None = None) -> dict[str, Any]:
        self.sweep()
        with self._lock:
            job = self._job(request_id, kind)
            if job is None or job.state != "open" or len(data) > self._part_max:
                raise BAD
            if seq == job.last_seq and seq >= 0:
                job.touched = self._clock()
                return {"received": job.last_seq}
            if seq != job.last_seq + 1 or job.written + len(data) > job.total_bytes:
                raise BAD
            with open(job.directory / "input.bin", "ab") as f:
                f.write(data)
            job.digest.update(data)
            job.written += len(data)
            job.last_seq = seq
            job.touched = self._clock()
            return {"received": seq}

    def close(self, request_id: int, parts: int, total_bytes: int, sha256: str,
              kind: str | None = None) -> dict[str, Any]:
        self.sweep()
        with self._lock:
            job = self._job(request_id, kind)
            if job is None or job.state != "open":
                raise BAD
            if parts != job.last_seq + 1 or total_bytes != job.written or total_bytes != job.total_bytes \
                    or sha256 != job.digest.hexdigest() or not self._faces_ok(job):
                self._discard(job, remove_row=True)
                raise BAD
            job.state = "queued"
            self._queue.append(request_id)
        self._pump()
        return {"started": True}

    @staticmethod
    def _faces_ok(job: Job) -> bool:
        """`meshLod` の面の頂点の番号が頂点の数より小さいか(入力がそろってから確かめる)。"""
        header = job.header
        if not isinstance(header, LodHeader):
            return True
        ref = header.blob("faces")
        assert ref is not None
        faces = np.memmap(job.directory / "input.bin", dtype="<u4", mode="r", offset=ref.offset,
                          shape=(header.face_count * 3,))
        try:
            check_lod_faces(faces, header.vertex_count)
        except SchemaError:
            return False
        finally:
            del faces
        return True

    # ---- 子の起動 ----

    def _pump(self) -> None:
        while True:
            with self._lock:
                if not self._queue:
                    return
                request_id = self._queue[0]
                job = self._jobs.get(request_id)
                if job is None or job.state != "queued":
                    self._queue.popleft()
                    continue
                if not self.lanes.acquire("cpu", request_id):
                    return
                self._queue.popleft()
                job.state = "running"
                self.progress.set_state(request_id, "running")
            thread = threading.Thread(target=self._run, args=(job,), name=f"mesh-job-{request_id}", daemon=True)
            self.threads.append(thread)
            thread.start()

    def _run(self, job: Job) -> None:
        rid = job.request_id

        def on_progress(stage: str, ratio: float, detail: int | None) -> None:
            self.progress.update(rid, stage=stage, ratio=ratio, detail=detail)

        try:
            report = self._runner(job.directory, job.header.threads, job.row.token, on_progress, MODES[job.kind])
            outcome = report.outcome
        except Exception:  # noqa: BLE001 — 起動の失敗は種別だけにする
            outcome = "modelFailed"
        with self._lock:
            job.finished = self._clock()
            if job.state == "cancelled" or outcome == "cancelled":
                job.state = "cancelled"
                self._discard(job)
                self.progress.set_state(rid, "cancelled")
            elif outcome == "done":
                size = (job.directory / "result.svf").stat().st_size
                digest = hashlib.sha256()
                with open(job.directory / "result.svf", "rb") as f:
                    for block in iter(lambda: f.read(1024 * 1024), b""):
                        digest.update(block)
                job.state = "done"
                job.result_bytes = size
                job.result_parts = max(1, -(-size // self._part_max))
                (job.directory / "input.bin").unlink(missing_ok=True)
                self.progress.set_state(rid, "done", result={"parts": job.result_parts, "totalBytes": size,
                                                             "sha256": digest.hexdigest()})
            else:
                job.state = "failed"
                failure: dict[str, Any] = {"kind": "modelFailed"}
                if outcome in ("memory", "disk"):
                    failure = {"kind": "resource", "reason": outcome}
                self._discard(job)
                self.progress.set_state(rid, "failed", failure=failure)
        self.lanes.release("cpu", rid)

    # ---- 結果 ----

    def result_part(self, request_id: int, seq: int, kind: str | None = None) -> bytes:
        self.sweep()
        with self._lock:
            job = self._job(request_id, kind)
            if job is None or job.state != "done" or not 0 <= seq < job.result_parts:
                raise BAD
            with open(job.directory / "result.svf", "rb") as f:
                f.seek(seq * self._part_max)
                data = f.read(self._part_max)
            job.returned.add(seq)
            if len(job.returned) == job.result_parts and job.returned_at is None:
                job.returned_at = self._clock()
            return data

    # ---- 取り消し・寿命 ----

    def _cancelled(self, request_id: int) -> None:
        """取り消しの印の知らせ。走っている子は child.py が止め、他はすぐ消す。"""
        with self._lock:
            job = self._jobs.get(request_id)
            if job is None or job.state in ("done", "failed", "cancelled"):
                return
            if job.state == "running":
                return
            job.state = "cancelled"
            job.finished = self._clock()
            self._discard(job)
            self.progress.set_state(request_id, "cancelled")

    def _discard(self, job: Job, *, remove_row: bool = False) -> None:
        """ジョブの置き場を消す(終わった行は寿命まで残し、照会に答える)。"""
        shutil.rmtree(job.directory, ignore_errors=True)
        if job.state not in ("cancelled", "failed") or remove_row:
            self._jobs.pop(job.request_id, None)
            if remove_row:
                self.progress.remove(job.request_id, job.row)

    def sweep(self) -> None:
        """寿命の切れたジョブを消す。"""
        now = self._clock()
        expired: list[Job] = []
        with self._lock:
            for job in list(self._jobs.values()):
                if job.state == "open" and now - job.touched >= IDLE_SEC:
                    expired.append(job)
                elif job.state == "done" and (
                        (job.returned_at is not None and now - job.returned_at >= RETURNED_SEC)
                        or (job.finished is not None and now - job.finished >= DONE_SEC)):
                    self._drop(job)
                elif job.state in ("cancelled", "failed") and job.finished is not None \
                        and now - job.finished >= DONE_SEC:
                    self._drop(job)
        for job in expired:
            job.row.token.cancel()

    def _drop(self, job: Job) -> None:
        shutil.rmtree(job.directory, ignore_errors=True)
        self._jobs.pop(job.request_id, None)
        self.progress.remove(job.request_id, job.row)

    def get(self, request_id: int) -> Job | None:
        with self._lock:
            return self._jobs.get(request_id)

    def stop(self) -> None:
        """推論の部品の終わり: 走っている子に取り消しを伝える。"""
        with self._lock:
            jobs = list(self._jobs.values())
        for job in jobs:
            job.row.token.cancel()
