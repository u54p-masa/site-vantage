"""確かめ(詳細設計 §15.5.3、機能設計 §14.2.4)。進みは標準出力の JSON の行(progress・result・error)。

- `verify env`(段 `verifyEnv`): モデルを読まずに、PyTorch と SAM のコードの import・CUDA の小さな計算・
  `llama-server --version` が固定したタグを返し、`--list-devices` が GPU を認めることを見る。
- `verify ocr`(段 `verifySample` の OCR。詳細設計 §16.4.6): 同梱の見本のプレート(samples/plates/)を OCR の子で読み、
  期待の文字列がそろうかを見る。結果に 1 枚の時間の最大と PC のメモリの最大を返す。読んだ文字列は出さない。
- `verify sample --tier <段>`(段 `verifySample`): 同梱の見本(samples/)をその段の載せ方と精度で切り出し、
  基準の結果と比べる(物ごとの切り出しの IoU 0.95 以上・物の数と箱の数の一致)。結果に精度・1 面の時間・
  ピークの GPU のメモリ(CUDA の空きの待機時からの減りの最大)・PC のメモリの最大を返す。
"""

from __future__ import annotations

import json
import subprocess
import unicodedata
import threading
import time
from pathlib import Path
from typing import IO, Any, Callable

import numpy as np

from . import segment
from .fetch import emit
from .llama_server import executable
from .probe import import_open3d, import_torch, llama_tag, llama_version_output
from .protocol import FACE_SIZE, FaceResult, SegmentRequest
from .residency import GpuMemoryError, Residency
from .server import detect_form

IOU_MIN = 0.95
PEAK_POLL_SEC = 0.2


class VerifyError(Exception):
    def __init__(self, kind: str) -> None:
        super().__init__(kind)
        self.kind = kind


# ---- verify env ----

def import_sam() -> None:  # pragma: no cover — SAM のコードの在る環境で見る
    import sam3  # noqa: F401


def llama_devices_output(exe: Path) -> str:  # pragma: no cover — llama-server の在る環境で見る
    result = subprocess.run([str(exe), "--list-devices"], stdin=subprocess.DEVNULL, capture_output=True,
                            timeout=30, check=False)
    return (result.stdout + result.stderr).decode("utf-8", "replace")


def verify_env(root: Path, *, loader: Callable[[], Any] = import_torch, sam_import: Callable[[], None] = import_sam,
               llama_output: Callable[[Path], str] = llama_version_output,
               llama_devices: Callable[[Path], str] = llama_devices_output, form: str | None = None,
               variant: str = "gpu", open3d_import: Callable[[], Any] = import_open3d) -> dict[str, Any]:
    """形の確かめ。失敗の種別は torch・cuda・sam・llamaMissing・llamaTag・llamaCuda(GPU の形)と
    manifest・meshDeps(CPU のみの形。NumPy・Open3D)。アプリはこれを画面の理由へ写す(詳細設計 §15.5.9・§17.7.12)。"""
    if variant == "cpu":
        return _verify_env_cpu(root, open3d_import)
    try:
        torch = loader()
    except Exception:  # noqa: BLE001
        raise VerifyError("torch") from None
    try:
        if not torch.cuda.is_available() or float(torch.ones(8, device="cuda").sum().item()) != 8.0:
            raise VerifyError("cuda")
    except VerifyError:
        raise
    except Exception:  # noqa: BLE001
        raise VerifyError("cuda") from None
    try:
        sam_import()
    except Exception:  # noqa: BLE001
        raise VerifyError("sam") from None
    try:
        manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
        expected = manifest["llama"][form or detect_form()]["tag"]
    except (OSError, ValueError, KeyError, TypeError):
        raise VerifyError("llamaTag") from None
    exe = executable(root / "llama")
    if not exe.is_file():
        raise VerifyError("llamaMissing")
    try:
        tag = llama_tag(llama_output(exe))
    except (OSError, subprocess.SubprocessError):
        raise VerifyError("llamaMissing") from None
    if tag is None:
        raise VerifyError("llamaMissing")
    if tag != expected:
        raise VerifyError("llamaTag")
    # CUDA の実行時の部品(cudart・cuBLAS)が読めないと ggml-cuda が載らず、一覧に CUDA が出ない(§15.5.9)。
    try:
        devices = llama_devices(exe)
    except (OSError, subprocess.SubprocessError):
        raise VerifyError("llamaCuda") from None
    if "CUDA" not in devices:
        raise VerifyError("llamaCuda")
    return {"event": "result", "ok": True, "torch": str(torch.__version__), "llama": tag}


def _verify_env_cpu(root: Path, open3d_import: Callable[[], Any]) -> dict[str, Any]:
    """CPU のみの形: PyTorch・SAM 3.1・llama.cpp を見ず、manifest.json と NumPy・Open3D の import だけを見る。"""
    try:
        json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise VerifyError("manifest") from None
    try:
        open3d = open3d_import()
    except Exception:  # noqa: BLE001
        raise VerifyError("meshDeps") from None
    return {"event": "result", "ok": True, "variant": "cpu", "numpy": str(np.__version__),
            "open3d": str(getattr(open3d, "__version__", ""))}


# ---- verify sample ----

def load_samples(directory: Path) -> dict[str, Any]:
    """見本(`sample.json` と面の画像)を読む。画像は 1,008 × 1,008 の RGB。"""
    from PIL import Image

    spec = json.loads((directory / "sample.json").read_text(encoding="utf-8"))
    faces = []
    for entry in spec["faces"]:
        with Image.open(directory / entry["image"]) as img:
            pixels = np.asarray(img.convert("RGB"), dtype=np.uint8)
        if pixels.shape != (FACE_SIZE, FACE_SIZE, 3):
            raise VerifyError("sample")
        faces.append((int(entry["face"]), pixels))
    return {"faces": faces, "runs": spec["runs"]}


def mask_iou(a: np.ndarray, b: np.ndarray) -> float:
    union = np.logical_or(a, b).sum()
    return float(np.logical_and(a, b).sum() / union) if union else 1.0


def compare(results: list[FaceResult], reference: list[dict[str, Any]], masks: Callable[[str], np.ndarray]) -> bool:
    """面ごとに物の数・箱の数が一致し、基準の物ごとに IoU 0.95 以上の切り出しがあるか。"""
    by_face = {r.face: r for r in results}
    for ref in reference:
        result = by_face.get(ref["face"])
        if result is None or result.status != "ok" or len(result.objects) != len(ref["masks"]):
            return False
        if "boxes" in ref and sum(o.box is not None for o in result.objects) != ref["boxes"]:
            return False
        for name in ref["masks"]:
            expected = masks(name)
            if max((mask_iou(o.mask, expected) for o in result.objects), default=0.0) < IOU_MIN:
                return False
    return True


class _Peak:
    """待機時からの減りの最大を、別のスレッドで間を置いて測る。"""

    def __init__(self, sample: Callable[[], int | None]) -> None:
        self._sample = sample
        self.peak = 0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def _run(self) -> None:
        while not self._stop.is_set():
            self.peak = max(self.peak, self._sample() or 0)
            self._stop.wait(PEAK_POLL_SEC)

    def __enter__(self) -> "_Peak":
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._thread.join()
        self.peak = max(self.peak, self._sample() or 0)


def verify_sample(samples_dir: Path, tier: int, residency: Residency, *, gpu_used: Callable[[], int | None],
                  ram_used: Callable[[], int | None], clock: Callable[[], float] = time.monotonic,
                  progress: Callable[[int, int], None] = lambda done, total: None) -> dict[str, Any]:
    sample = load_samples(samples_dir)
    runs = sample["runs"]
    if any(run.get("reference") is None for run in runs):
        raise VerifyError("referenceMissing")
    seconds: list[float] = []
    ok = True
    with _Peak(gpu_used) as gpu_peak, _Peak(ram_used) as ram_peak:
        try:
            residency.load()
            for done, run in enumerate(runs):
                progress(done, len(runs))
                faces = [(face, memoryview(np.ascontiguousarray(img).tobytes())) for face, img in sample["faces"]]
                request = SegmentRequest(done + 1, run["method"], run["text"], float(run["threshold"]), faces)
                start = clock()
                results = segment.run(request, residency, segment.CancelToken(request.request_id))
                seconds.append((clock() - start) / max(1, len(faces)))
                ok = ok and compare(results, run["reference"], lambda name: _reference_mask(samples_dir, name))
        except GpuMemoryError:
            raise VerifyError("gpuMemory") from None
        except VerifyError:
            raise
        except Exception:  # noqa: BLE001
            raise VerifyError("modelFailed") from None
        finally:
            residency.close()
    progress(len(runs), len(runs))
    if not ok:
        raise VerifyError("sampleMismatch")
    return {"event": "result", "ok": True, "tier": tier, "precision": residency.sam.precision,
            "secondsPerFace": round(max(seconds, default=0.0), 3), "peakGpuMiB": gpu_peak.peak,
            "peakRamMiB": ram_peak.peak}


def _reference_mask(samples_dir: Path, name: str) -> np.ndarray:
    from PIL import Image

    with Image.open(samples_dir / "reference" / name) as img:
        return np.asarray(img.convert("1"), dtype=bool)


# ---- verify mesh-sample(詳細設計 §17.7.12) ----

def _tree_rss_mib(pid: int) -> int:
    import psutil

    try:
        root = psutil.Process(pid)
        members = [root, *root.children(recursive=True)]
    except psutil.Error:
        return 0
    total = 0
    for member in members:
        try:
            total += member.memory_info().rss
        except psutil.Error:
            pass
    return int(total // (1024 * 1024))


def verify_mesh_sample(sample_dir: Path, work_dir: Path, *, clock: Callable[[], float] = time.monotonic,
                       command: list[str] | None = None,
                       build: Callable[[Path], np.ndarray] | None = None) -> dict[str, Any]:
    """見本(合成の部屋を間隔 2 cm・パノラマ 1 枚に縮めた入力)を面張りの子で面張りし、同梱の基準と比べる。

    配布物に入るのは基準 `reference.json` だけで、入力(`job/header.json`・`job/input.bin`)と箱の中の点
    (`box-points.npy`)は sample_dir に無ければ `mesh.sample.build_sample` で work_dir の下の作業のフォルダに作り、
    確かめの後に消す(在ればそれを使う)。基準が無い・読めないときは `sample`。通り道を取らず GPU のモデルを読まない。
    面の数が基準の ±1%、膜の割合と距離の中央値が基準の上限以下であることを見る。時間(面張りの子の分)と子の PC の
    メモリのピークを結果に残す。build は入力を作る関数(試験で差し替える)。
    """
    import shutil
    import tempfile

    from .mesh import measure
    from .mesh import result as result_frame
    from .mesh.child import run_child
    from .progress import CancelToken

    try:
        reference = json.loads((sample_dir / "reference.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise VerifyError("sample") from None
    stored = all((sample_dir / rel).is_file() for rel in MESH_SAMPLE_INPUTS)
    work_dir.mkdir(parents=True, exist_ok=True)
    job = Path(tempfile.mkdtemp(prefix="verify-", dir=work_dir))
    peak = [0]
    stop = threading.Event()
    try:
        if stored:
            try:
                box_points = np.load(sample_dir / "box-points.npy")
            except (OSError, ValueError):
                raise VerifyError("sample") from None
            for name in ("header.json", "input.bin"):
                shutil.copyfile(sample_dir / "job" / name, job / name)
        else:
            box_points = (build or build_mesh_sample)(job)

        def watch(proc: Any) -> None:
            def loop() -> None:
                while not stop.is_set() and proc.poll() is None:
                    peak[0] = max(peak[0], _tree_rss_mib(proc.pid))
                    stop.wait(PEAK_POLL_SEC)
            threading.Thread(target=loop, daemon=True).start()

        threads = int(json.loads((job / "header.json").read_text(encoding="utf-8"))["conditions"]["threads"])
        start = clock()
        report = run_child(job, threads, CancelToken(0), lambda *_: None, command=command, on_spawn=watch)
        seconds = clock() - start
        if report.outcome != "done":
            raise VerifyError("meshFailed" if report.outcome == "modelFailed" else report.outcome)
        header, arrays = result_frame.parse((job / "result.svf").read_bytes())
    finally:
        stop.set()
        shutil.rmtree(job, ignore_errors=True)
    measured = {"faces": int(header["counts"]["faces"]),
                "membraneRatio": measure.membrane_ratio(arrays["vertices"], arrays["faces"], reference["rect"]),
                "distanceMedian": measure.distance_median(box_points, arrays["vertices"], arrays["faces"])}
    if not mesh_sample_ok(reference, measured):
        raise VerifyError("sampleMismatch")
    return {"event": "result", "ok": True, "faces": measured["faces"],
            "membraneRatio": round(measured["membraneRatio"], 6),
            "distanceMedian": round(measured["distanceMedian"], 6), "seconds": round(seconds, 3),
            "peakRamMiB": peak[0], "open3d": header["libs"].get("open3d")}


MESH_SAMPLE_INPUTS = ("job/header.json", "job/input.bin", "box-points.npy")


def build_mesh_sample(job_dir: Path) -> np.ndarray:
    """見本の入力を job_dir に書き、箱の中の点(L、単精度)を返す(`mesh.sample.build_sample`)。"""
    from .mesh.sample import build_sample

    return build_sample(job_dir).box_points_l.astype(np.float32)


def mesh_sample_ok(reference: dict[str, Any], measured: dict[str, Any]) -> bool:
    """面の数が基準の ±1%、膜の割合と距離の中央値が基準の上限以下。"""
    expected = int(reference["faces"])
    return (abs(int(measured["faces"]) - expected) <= expected * float(reference["facesTolerance"])
            and measured["membraneRatio"] <= float(reference["membraneRatioMax"])
            and measured["distanceMedian"] <= float(reference["distanceMedianMax"]))


def run(action: Callable[[], dict[str, Any]], stdout: IO[str], stage: str) -> int:
    """確かめを流し、結果か種別だけの失敗を 1 行で書く。例外の文とスタックを出さない。"""
    emit(stdout, {"event": "progress", "stage": stage, "done": 0, "total": 1})
    try:
        result = action()
    except VerifyError as err:
        emit(stdout, {"event": "error", "kind": err.kind})
        return 1
    except Exception:  # noqa: BLE001
        emit(stdout, {"event": "error", "kind": "failed"})
        return 1
    emit(stdout, {"event": "progress", "stage": stage, "done": 1, "total": 1})
    emit(stdout, result)
    return 0


# ---- verify ocr(詳細設計 §16.4.6) ----

OcrRead = Callable[[int, np.ndarray, str, bool], tuple[str, list[dict[str, Any]]]]


def normalize_text(text: str) -> str:
    """照合の正規化: NFKC・空白を除く・英字を大文字。"""
    return "".join(unicodedata.normalize("NFKC", text).split()).upper()


def load_plates(directory: Path) -> list[dict[str, Any]]:
    from PIL import Image

    spec = json.loads((directory / "plates.json").read_text(encoding="utf-8"))
    out = []
    for entry in spec["plates"]:
        with Image.open(directory / entry["image"]) as img:
            pixels = np.asarray(img.convert("RGB"), dtype=np.uint8)
        if not entry["expect"] or entry["script"] not in ("latin", "japanese", "mixed"):
            raise VerifyError("sample")
        out.append({"image": pixels, "script": entry["script"], "vertical": bool(entry["vertical"]),
                    "expect": [normalize_text(e) for e in entry["expect"]]})
    return out


def verify_ocr(plates_dir: Path, read: OcrRead, *, ram_used: Callable[[], int | None],
               clock: Callable[[], float] = time.monotonic,
               progress: Callable[[int, int], None] = lambda done, total: None) -> dict[str, Any]:
    """見本のプレートを OCR で読み、期待の文字列がすべて読みに含まれるかを見る。"""
    try:
        plates = load_plates(plates_dir)
    except VerifyError:
        raise
    except (OSError, ValueError, KeyError, TypeError):
        raise VerifyError("sample") from None
    seconds: list[float] = []
    ok = True
    with _Peak(ram_used) as ram_peak:
        for done, plate in enumerate(plates):
            progress(done, len(plates))
            start = clock()
            try:
                status, lines = read(done + 1, plate["image"], plate["script"], plate["vertical"])
            except Exception:  # noqa: BLE001
                raise VerifyError("modelFailed") from None
            seconds.append(clock() - start)
            if status != "ok":
                raise VerifyError("modelFailed")
            joined = "".join(normalize_text(str(line.get("text", ""))) for line in lines)
            ok = ok and all(expect in joined for expect in plate["expect"])
    progress(len(plates), len(plates))
    if not ok:
        raise VerifyError("sampleMismatch")
    return {"event": "result", "ok": True, "kind": "ocr", "secondsPerImage": round(max(seconds, default=0.0), 3),
            "peakRamMiB": ram_peak.peak}


# ---- verify bim(詳細設計 §18.7.11) ----

BIM_SAMPLE_SPACING = 0.02


def bim_sample_points(spacing: float = BIM_SAMPLE_SPACING) -> tuple[np.ndarray, list[tuple[float, float, float]]]:
    """確かめの小さな部屋: 壁 2 枚の角(y = 0 の面と x = 0 の面、高さ 2.5 m)と水平の配管 1 本(外径 0.1 m)の点
    (原点からの相対、雑音 2 mm)と、パノラマの位置。合成の部屋(§18.8)を縮めた形。"""
    rng = np.random.default_rng(0)
    parts = []
    u, z = np.meshgrid(np.arange(0.0, 4.0, spacing), np.arange(0.0, 2.5, spacing))
    parts.append((np.stack([u.ravel(), np.zeros(u.size), z.ravel()], 1), np.array([0.0, 1.0, 0.0])))
    v, z = np.meshgrid(np.arange(0.0, 3.0, spacing), np.arange(0.0, 2.5, spacing))
    parts.append((np.stack([np.zeros(v.size), v.ravel(), z.ravel()], 1), np.array([1.0, 0.0, 0.0])))
    pts, nrm = [], []
    for p, n in parts:
        pts.append(p)
        nrm.append(np.tile(n, (len(p), 1)))
    r = 0.05
    t, a = np.meshgrid(np.arange(0.5, 3.5, spacing), np.linspace(-np.pi, 0.0, max(8, int(np.pi * r / spacing) * 2)))
    normal = np.stack([np.zeros(a.size), np.cos(a.ravel()), np.sin(a.ravel())], 1)
    pts.append(np.stack([t.ravel(), np.full(t.size, 1.5), np.full(t.size, 2.0)], 1) + r * normal)
    nrm.append(normal)
    points = np.vstack(pts)
    normals = np.vstack(nrm)
    points = points + normals * rng.normal(0.0, 0.002, size=(len(points), 1))
    return points, [(2.0, 2.0, 1.0)]


def verify_bim(work_dir: Path, *, clock: Callable[[], float] = time.monotonic,
               worker_factory: Any = None) -> dict[str, Any]:
    """小さな部屋を bimFit の子の入口(fit.run_job)で当てはめ、壁 2・配管 1 と IFC の検証を見る。続けて床の上の
    立方体を足した見本をオブジェクト化する(`verify_bim_objects`)。段とモデルを使わない。"""
    import shutil
    import tempfile
    import uuid

    from .bim import fit, ifc
    from .bim.params import parse_ifc_request
    from .bim.schema import CONDITION_KEYS, fit_layout
    from .progress import CancelToken

    points, panoramas = bim_sample_points()
    conditions = dict(BIM_SAMPLE_CONDITIONS)
    assert set(conditions) == set(CONDITION_KEYS)
    work_dir.mkdir(parents=True, exist_ok=True)
    job = Path(tempfile.mkdtemp(prefix="verify-bim-", dir=work_dir))
    try:
        lo, hi = points.min(axis=0), points.max(axis=0)
        header = {"version": 1, "origin": [0.0, 0.0, 0.0],
                  "range": {"center": ((lo + hi) / 2).tolist(), "size": (hi - lo + 1.0).tolist(), "yaw": 0.0},
                  "labelKinds": ["wall", "floor", "ceiling", "column", "pipe", "door", "window"],
                  "conditions": conditions, "panoramas": [{"imageId": 1, "position": list(p)} for p in panoramas],
                  "threads": 2, "points": {"count": int(len(points)), "format": 1}, "blobs": fit_layout(len(points))}
        (job / "header.json").write_text(json.dumps(header), encoding="utf-8")
        kinds = np.zeros(len(points) + (-len(points)) % 4, dtype=np.uint8)
        (job / "input.bin").write_bytes(np.ascontiguousarray(points, dtype="<f4").tobytes() + kinds.tobytes())
        start = clock()
        code = fit.run_job(job, 2, lambda stage, ratio: None, CancelToken(0))
        if code != fit.EXIT_DONE:
            raise VerifyError({fit.EXIT_MEMORY: "memory", fit.EXIT_DISK: "disk"}.get(code, "bimFailed"))
        result = fit.parse_result((job / "result.svf").read_bytes())
    finally:
        shutil.rmtree(job, ignore_errors=True)
    members = result["members"]
    walls = sum(1 for m in members if m["kind"] == "wall")
    pipes = sum(1 for m in members if m["kind"] == "pipe")
    if walls != 2 or pipes != 1:
        raise VerifyError("bimMismatch")
    guids: dict[str, str] = {"project": str(uuid.uuid4()), "site": str(uuid.uuid4()), "building:": str(uuid.uuid4()),
                             "storey:s0": str(uuid.uuid4())}
    export = []
    for m in members:
        mid = str(uuid.uuid4())
        guids[mid] = mid
        for o in m["params"].get("openings", []):
            guids[f"{mid}/opening:{o['id']}"] = str(uuid.uuid4())
            guids[f"{mid}/fill:{o['id']}"] = str(uuid.uuid4())
        for k in range(len(m["params"].get("diameters", []))):
            guids[f"{mid}/segment:{k}"] = str(uuid.uuid4())
        export.append({"id": mid, "kind": m["kind"], "params": m["params"], "state": "approved",
                       "confidence": m["evidence"]["confidence"], "defaultThickness": m["defaultThickness"],
                       "external": {"plateRecordId": None, "equipmentKey": None, "poiId": None}, "storeyKey": "s0"})
    request = parse_ifc_request({"members": export, "storeys": [{"key": "s0", "building": "", "name": "1",
                                                                  "elevation": 0.0}],
                                 "siteName": "verify", "guids": guids, "names": {m["id"]: m["kind"] for m in export}})
    data, _, _ = ifc.build_ifc(request)
    if data is None:
        raise VerifyError("bimInvalid")
    objects = verify_bim_objects(work_dir, worker_factory=worker_factory)
    return {"event": "result", "ok": True, "kind": "bim", "walls": walls, "pipes": pipes, "objects": objects,
            "seconds": round(clock() - start, 3)}


# ---- verify bim のオブジェクト化(詳細設計 §20.7.11) ----

BIM_OBJECT_CUBE = ((2.0, 1.5), 0.3)  # 床の上の立方体の水平の中心と一辺(m)
BIM_OBJECT_MEMBERS: list[dict[str, Any]] = [
    {"id": "00000000-0000-4000-8000-0000000000a1", "kind": "wall", "defaultThickness": False,
     "params": {"start": [0.0, -0.075], "end": [4.0, -0.075], "thickness": 0.15, "bottom": 0.0, "top": 2.5,
                "openings": []}},
    {"id": "00000000-0000-4000-8000-0000000000a2", "kind": "wall", "defaultThickness": False,
     "params": {"start": [-0.075, 0.0], "end": [-0.075, 3.0], "thickness": 0.15, "bottom": 0.0, "top": 2.5,
                "openings": []}},
    {"id": "00000000-0000-4000-8000-0000000000a3", "kind": "floor", "defaultThickness": False,
     "params": {"outline": [[0.0, 0.0], [4.0, 0.0], [4.0, 3.0], [0.0, 3.0]], "height": 0.0, "thickness": 0.2}},
    {"id": "00000000-0000-4000-8000-0000000000a4", "kind": "pipe", "defaultThickness": False,
     "params": {"axis": [[0.5, 1.5, 2.0], [3.5, 1.5, 2.0]], "diameters": [0.1]}},
]
# main の BIM_OBJECTS_DEFAULTS と BIM_OBJECTS_CONSTANTS(詳細設計 §20.9)。確かめは設定に依らないこの値で行う
BIM_OBJECT_CONDITIONS: dict[str, float] = {
    "explainWall": 0.03, "explainColumn": 0.03, "explainPipeRatio": 0.1, "explainPipeMin": 0.01, "voxel": 0.05,
    "minClusterPoints": 500, "contactDistance": 0.05, "contactPoints": 50, "fillGrid": 0.02, "nameRatio": 0.5,
    "seed": 0, "indexGrid": 0.5, "boxMargin": 0.1, "tooLargeEdge": 20, "tooLargePoints": 2_000_000, "maxObjects": 200,
    "repVoxel": 0.02, "densityQuantile": 0.01, "markDistance": 0.05, "maxFaces": 3000, "membraneRange": 15,
    "visibilitySamples": 200, "visibleRatio": 0.2, "membranePanoramas": 8, "occupancyCell": 0.05,
    "occupancySkip": 0.1, "depthNear": 0.5, "clusterTimeout": 300,
}


def bim_object_points(spacing: float = BIM_SAMPLE_SPACING) -> tuple[np.ndarray, list[tuple[float, float, float]]]:
    """§18.7.11 の見本に、床(4 × 3 m、z = 0)と床の上の 0.3 m の立方体の床に接しない 5 面を足した点と、パノラマの位置。"""
    points, panoramas = bim_sample_points(spacing)
    x, y = np.meshgrid(np.arange(spacing / 2, 4.0, spacing), np.arange(spacing / 2, 3.0, spacing))
    floor = np.stack([x.ravel(), y.ravel(), np.zeros(x.size)], 1)
    (cx, cy), a = BIM_OBJECT_CUBE
    floor = floor[~((np.abs(floor[:, 0] - cx) <= a / 2) & (np.abs(floor[:, 1] - cy) <= a / 2))]
    s = (np.arange(int(round(a / spacing))) + 0.5) * (a / int(round(a / spacing))) - a / 2
    u, v = np.meshgrid(s, s)
    u, v = u.ravel(), v.ravel()
    faces = [np.stack([cx + u, cy + v, np.full(u.size, a)], 1)]
    for sign in (-1.0, 1.0):
        faces.append(np.stack([np.full(u.size, cx + sign * a / 2), cy + u, v + a / 2], 1))
        faces.append(np.stack([cx + u, np.full(u.size, cy + sign * a / 2), v + a / 2], 1))
    return np.vstack([points, floor, *faces]), panoramas


def verify_bim_objects(work_dir: Path, *, worker_factory: Any = None) -> int:
    """見本をオブジェクト化の子の入口(objects.run_job)で流し、オブジェクトが 1 つで、底(立方体の下端から 2 cm)に補完で
    足した面(印のビット 1)があることを見る。外れたら `bimObjectsMismatch`。返すのはオブジェクトの数。"""
    import shutil
    import tempfile

    from .bim import objects, objfiles
    from .bim.schema import OBJECT_CONDITION_KEYS, objects_layout
    from .progress import CancelToken

    assert set(BIM_OBJECT_CONDITIONS) == set(OBJECT_CONDITION_KEYS)
    points, panoramas = bim_object_points()
    n = len(points)
    work_dir.mkdir(parents=True, exist_ok=True)
    job = Path(tempfile.mkdtemp(prefix="verify-bim-objects-", dir=work_dir))
    try:
        lo, hi = points.min(axis=0), points.max(axis=0)
        header = {"version": 1, "origin": [0.0, 0.0, 0.0], "mode": "run",
                  "range": {"center": ((lo + hi) / 2).tolist(), "size": (hi - lo + 0.2).tolist(), "yaw": 0.0},
                  "members": BIM_OBJECT_MEMBERS, "labels": [], "conditions": dict(BIM_OBJECT_CONDITIONS),
                  "panoramas": [{"position": list(p)} for p in panoramas], "threads": 1,
                  "points": {"count": n, "format": 2}, "blobs": objects_layout(n)}
        (job / "header.json").write_text(json.dumps(header), encoding="utf-8")
        colors = np.full(n * 3 + (-n * 3) % 4, 128, dtype=np.uint8)
        labels = np.zeros(n + (-n) % 4, dtype=np.uint8)
        (job / "input.bin").write_bytes(np.ascontiguousarray(points, dtype="<f4").tobytes() + colors.tobytes()
                                        + labels.tobytes())
        code = objects.run_job(job, 1, lambda stage, ratio, detail: None, CancelToken(0),
                               worker_factory=worker_factory)
        if code != objects.EXIT_DONE:
            raise VerifyError({objects.EXIT_MEMORY: "memory", objects.EXIT_DISK: "disk"}.get(code, "bimFailed"))
        head, blobs = objects.parse_result((job / "result.svf").read_bytes())
    finally:
        shutil.rmtree(job, ignore_errors=True)
    items = head["objects"]
    if len(items) != 1:
        raise VerifyError("bimObjectsMismatch")
    vertices, _, faces = objfiles.read_glb(blobs[items[0]["glb"]])
    flags, _ = objfiles.read_marks(blobs[items[0]["marks"]])
    bottom = -items[0]["box"]["size"][2] / 2
    low = vertices[faces].mean(axis=1)[:, 2] <= bottom + 0.02
    if not ((flags & 2) > 0)[low].any():
        raise VerifyError("bimObjectsMismatch")
    return len(items)


# main の BIM_FIT_DEFAULTS と既定の厚み(詳細設計 §18.9)。確かめは設定に依らないこの値で当てる
BIM_SAMPLE_CONDITIONS: dict[str, float] = {
    "seed": 0, "voxel": 0.01, "outlierNeighbors": 16, "outlierStd": 3, "normalRadius": 0.05,
    "normalMaxNeighbors": 30, "occupancy": 0.05, "planeDistance": 0.01, "planeIterations": 1000,
    "planeMinPoints": 2000, "regionDistance": 0.05, "regionNormalDeg": 15, "regionMinArea": 0.1,
    "orientationDeg": 10, "cylinderDistance": 0.005, "cylinderRadiusMin": 0.005, "cylinderRadiusMax": 0.5,
    "cylinderMinLength": 0.2, "cylinderMinPoints": 300, "cylinderIterations": 2000, "prismFaceWidth": 1.2,
    "labelMinRatio": 0.1, "labelMajority": 0.5, "columnAxisDeg": 5, "columnRadiusMin": 0.1, "columnHeightRatio": 0.8,
    "columnMinLength": 2.0, "pipeRadiusMax": 0.3, "wallGrid": 0.05, "wallGapFill": 0.5, "heightPercentile": 1,
    "snapDistance": 0.1, "pairAngleDeg": 5, "pairDistanceMin": 0.03, "pairDistanceMax": 0.6, "pairOverlap": 0.5,
    "openingGrid": 0.05, "openingPanoramaRange": 15, "openingMinSize": 0.3, "openingFillRatio": 0.7,
    "openingLabelRatio": 0.3, "openingBand": 0.05, "slabGrid": 0.05, "slabSimplify": 0.05, "prismAngleDeg": 5,
    "prismAbsorbMargin": 0.05, "prismAbsorbRatio": 0.9, "pipeMergeDeg": 2, "pipeMergeGap": 0.5,
    "pipeCornerFactor": 2, "evidenceSamples": 200, "evidenceRange": 15, "evidenceVisibleRatio": 0.5,
    "evidencePanoramas": 5, "residualScaleMm": 10, "wallThickness": 0.15, "slabThickness": 0.2,
}
