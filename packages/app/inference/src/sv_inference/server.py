"""推論の部品の HTTP の受け手(詳細設計 §15.2・§15.3.2、機能設計 §14.3)。

標準ライブラリの `ThreadingHTTPServer` で作る(詳細設計 §15.13)。拒否の確かめは機能設計 §14.3.4 の表の
順に行い、本文を読む前に済むものは本文を読まない。認証の前の拒否は署名を付けず空の本文で返し、
認証が通った要求の応答は成功も失敗もすべて署名する。アクセスログを出さず、拒否は種別と回数だけを残す。
"""

from __future__ import annotations

import json
import logging
import os
import re
import socket
import sys
import threading
from collections import Counter
from dataclasses import dataclass
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import IO, Any, Callable

import numpy as np

from . import frames, pano_depth, plate_detect, protocol, read_vlm
from . import segment as segmenter
from . import translate as translator
from .auth import Authenticator, body_sha256, request_canonical
from .input_job import JobError, InputJobs
from .lanes import Lanes
from .mesh import compare as comparer
from .ocr_proc import OcrProcess, OcrStartError
from .progress import Cancelled, ProgressTable, Row
from .protocol import ProtocolError
from .residency import GpuMemoryError, Residency

API_VERSION = 1
BODY_MAX = 64 * 1024 * 1024
OCTET_TYPE = "application/octet-stream"
# 口ごとの本文の上限(詳細設計 §16.4.2・§17.3.4)。他は BODY_MAX。mesh-part は塊の上限 32 MiB に枠の見出しの分を足す
FRAME_HEAD_ALLOWANCE = 64 * 1024
BODY_LIMITS = {"/v1/mesh-part": 32 * 1024 * 1024 + FRAME_HEAD_ALLOWANCE,
               "/v1/mesh-lod-part": 32 * 1024 * 1024 + FRAME_HEAD_ALLOWANCE,
               "/v1/bim-part": 32 * 1024 * 1024 + FRAME_HEAD_ALLOWANCE,
               "/v1/bim-objects-part": 32 * 1024 * 1024 + FRAME_HEAD_ALLOWANCE, "/v1/pano-depth": 16 * 1024 * 1024,
               "/v1/read-text": 8 * 1024 * 1024, "/v1/plate-detect": 64 * 1024 * 1024}
# 入力を分けて送る口の接頭辞と、口が固定する要求の種類(詳細設計 §19.3.3・§18.3.4・§20.3.4)
JOB_ROUTES = {"mesh": "meshBuild", "mesh-lod": "meshLod", "bim": "bimFit", "bim-objects": "bimObjects"}


def body_limit(path: str) -> int:
    return BODY_LIMITS.get(path, BODY_MAX)

_DIGITS = re.compile(r"[0-9]{1,20}")

log = logging.getLogger("sv_inference.server")


def detect_form(platform: str = sys.platform) -> str:
    """形(`native`・`wsl`)。推論の部品は Windows で直接か WSL2 の中でだけ動く。"""
    return "native" if platform == "win32" else "wsl"


def open_listen_socket(platform: str = sys.platform,
                       factory: Callable[..., socket.socket] = socket.socket) -> socket.socket:
    """`127.0.0.1:0` へ bind する。Windows は排他の使用を付け、Linux は使い回しの指定を付けない。"""
    sock = factory(socket.AF_INET, socket.SOCK_STREAM)
    if platform == "win32":
        sock.setsockopt(socket.SOL_SOCKET, getattr(socket, "SO_EXCLUSIVEADDRUSE", -5), 1)
    sock.bind(("127.0.0.1", 0))
    return sock


def ready_line(port: int, pid: int) -> bytes:
    """標準出力の 1 行目の準備の行(詳細設計 §15.3.2)。"""
    return (json.dumps({"sv": "ready", "api": API_VERSION, "port": port, "pid": pid}, separators=(",", ":"))
            + "\n").encode("ascii")


def watch_stdin(stream: IO[bytes], on_eof: Callable[[], None]) -> threading.Thread:
    """標準入力の終わり(main のプロセスの終わり)を見張り、見たら on_eof を呼ぶ。

    ファイル記述子のある流れは os.read で読む。BufferedReader の read は読む間その錠を持ち、見張りは daemon のスレッドなので、
    標準入力が開いたまま(/v1/shutdown での終わり)インタプリタが終わると、終わりの処理が錠を取れずに Fatal Python error で落ちるため。
    """
    try:
        fd: int | None = stream.fileno()
    except (AttributeError, OSError, ValueError):
        fd = None

    def run() -> None:
        try:
            if fd is not None:
                while os.read(fd, 4096):
                    pass
            else:
                while stream.read(4096):
                    pass
        except (OSError, ValueError):
            pass
        on_eof()

    thread = threading.Thread(target=run, name="stdin-watch", daemon=True)
    thread.start()
    return thread


@dataclass
class Reply:
    status: int
    body: bytes
    content_type: str = protocol.JSON_TYPE


def _error(status: int, code: str) -> Reply:
    return Reply(status, protocol.json_bytes({"error": code}))


BAD_REQUEST = (400, "badRequest")


def ocr_model(ocr: OcrProcess) -> dict[str, str]:
    """`read-text` の `ocr` の応答の `model`。ID は PP-OCRv5、revision は 3 つのモデルの revision の先頭 12 字の連なり。"""
    revisions = [str(m.get("revision", ""))[:12] for m in ocr.ready_models if isinstance(m, dict)]
    return {"id": "pp-ocrv5", "revision": "+".join(revisions) or "unknown"}


class App:
    """認証の後の処理。状態(`loading`・`idle`・`busy`・`failed`)と、通り道(`lanes.py`)・進みと取り消しの表
    (`progress.py`)・入力を分けて送るジョブ(`input_job.py`)を持つ。

    `gpu` の要求(切り出し・訳・プレートを探す・`vlm` の読み・深度推定・見比べ)はモデルの読み込みを待ち、`gpu` の
    通り道を取る。面張りのジョブ(`cpu`)はモデルの読み込み中でも受け、GPU の段の載せ替えをしない(詳細設計 §17.3.3)。
    `read-text` の `ocr` は `cpu` の通り道を取るが、読み込み中は他の要求と同じく 503 `loading`(詳細設計 §16.4.2)。
    CPU のみの形(residency が None)はモデルを読まずに待機になる(詳細設計 §17.7.12)。
    OCR の子(ocr_proc.py)は OCR の環境を導入済みのときだけ渡され、`read-text` の `ocr` が使う。
    """

    def __init__(self, residency: Residency | None, *, form: str, clock: Callable[[], int],
                 gpu_used: Callable[[], int] = lambda: 0, pid: int | None = None, lanes: Lanes | None = None,
                 progress: ProgressTable | None = None, jobs: InputJobs | None = None,
                 ocr: OcrProcess | None = None) -> None:
        self.residency = residency
        self.form = form
        self.port = 0
        self.pid = os.getpid() if pid is None else pid
        self.ocr = ocr
        self._clock = clock
        self._gpu_used = gpu_used
        self.ocr = ocr
        self.lanes = lanes or Lanes()
        self.progress = progress or ProgressTable()
        self.jobs = jobs
        self._state_lock = threading.Lock()
        self._loaded = False
        self._load_error: str | None = None
        self.on_shutdown: Callable[[], None] = lambda: None

    # ---- 状態 ----

    @property
    def state(self) -> str:
        with self._state_lock:
            if self._load_error is not None:
                return "failed"
            if not self._loaded:
                return "loading"
        return "busy" if self.lanes.busy else "idle"

    def load(self) -> None:
        """待機の形へ読み込む(起動の直後に別のスレッドで呼ぶ)。CPU のみの形は読むものが無い。"""
        try:
            if self.residency is not None:
                self.residency.load()
        except GpuMemoryError:
            error = "gpuMemory"
        except Exception:  # noqa: BLE001 — 種別だけを残す
            error = "modelFailed"
        else:
            error = None
        with self._state_lock:
            self._loaded = error is None
            self._load_error = error

    def start_loading(self) -> threading.Thread:
        thread = threading.Thread(target=self.load, name="model-load", daemon=True)
        thread.start()
        return thread

    def _not_ready(self) -> Reply | None:
        state = self.state
        if state == "loading":
            return _error(503, "loading")
        if state == "failed":
            return _error(503, self._load_error or "modelFailed")
        if self.residency is None:  # CPU のみの形は GPU の要求を受けない
            return _error(503, "modelFailed")
        return None

    # ---- 振り分け ----

    def dispatch(self, method: str, path: str, content_type: str | None, body: bytes) -> Reply:
        routes: dict[tuple[str, str], Callable[[str | None, bytes], Reply]] = {
            ("POST", "/v1/hello"): self._hello, ("GET", "/v1/health"): self._health,
            ("POST", "/v1/translate"): self._translate, ("POST", "/v1/segment"): self._segment,
            ("POST", "/v1/plate-detect"): self._plate_detect, ("POST", "/v1/read-text"): self._read_text,
            ("POST", "/v1/cancel"): self._cancel, ("POST", "/v1/shutdown"): self._shutdown,
            ("POST", "/v1/job-progress"): self._job_progress,
            ("POST", "/v1/pano-depth"): self._pano_depth, ("POST", "/v1/mesh-compare"): self._mesh_compare,
            ("POST", "/v1/ifc-export"): partial(self._export, "ifcExport"),
            ("POST", "/v1/glb-export"): partial(self._export, "glbExport"),
        }
        for prefix, kind in JOB_ROUTES.items():
            routes[("POST", f"/v1/{prefix}-open")] = partial(self._mesh_open, kind)
            routes[("POST", f"/v1/{prefix}-part")] = partial(self._mesh_part, kind)
            routes[("POST", f"/v1/{prefix}-close")] = partial(self._mesh_close, kind)
        handler = routes.get((method, path))  # クエリを持つパスはここで外れる(形の不正)
        if handler is None:
            found = protocol.parse_result_path(path) if method == "GET" else None
            if found is None:
                return _error(*BAD_REQUEST)
            prefix, numbers = found
            return self._call(lambda: self._mesh_result(JOB_ROUTES[prefix], numbers, body))
        return self._call(lambda: handler(content_type, body))

    @staticmethod
    def _call(run: Callable[[], Reply]) -> Reply:
        try:
            return run()
        except ProtocolError:
            return _error(*BAD_REQUEST)
        except JobError as err:
            return _error(err.status, err.code)

    @staticmethod
    def _json(content_type: str | None, body: bytes, parse: Callable[[bytes], Any]) -> Any:
        if protocol.media_type(content_type) != protocol.JSON_TYPE:
            raise ProtocolError("bad content type")
        return parse(body)

    @staticmethod
    def _frames(content_type: str | None, body: bytes) -> tuple[dict[str, Any], list[memoryview]]:
        if protocol.media_type(content_type) != frames.CONTENT_TYPE:
            raise ProtocolError("bad content type")
        try:
            return frames.parse(body)
        except frames.FrameError:
            raise ProtocolError("bad frame") from None

    def _hello(self, content_type: str | None, body: bytes) -> Reply:
        challenge = self._json(content_type, body, protocol.parse_hello)
        return Reply(200, protocol.json_bytes({"apiVersion": API_VERSION, "port": self.port, "pid": self.pid,
                                               "form": self.form, "challenge": challenge,
                                               "serverTime": self._clock()}))

    def _health(self, _content_type: str | None, body: bytes) -> Reply:
        protocol.parse_empty(body)
        r = self.residency
        return Reply(200, protocol.json_bytes({
            "state": self.state, "tier": None if r is None else r.tier,
            "precision": None if r is None else r.sam.precision, "form": self.form,
            "models": [] if r is None else r.models(),
            "gpuMemoryUsedMiB": None if r is None else int(self._gpu_used())}))

    def _shutdown(self, _content_type: str | None, body: bytes) -> Reply:
        protocol.parse_empty(body)
        threading.Thread(target=self.on_shutdown, name="shutdown", daemon=True).start()
        return Reply(200, protocol.json_bytes({}))

    def _cancel(self, content_type: str | None, body: bytes) -> Reply:
        """要求 ID で進みと取り消しの表を引く(通り道を取らない)。gpu は §15.1.3 の取り消しの印、OCR は子の停止
        (§16.4.2)、面張りの子は §17.7.3 の取り消しを、行の取り消しの知らせから行う。"""
        request_id = self._json(content_type, body, protocol.parse_cancel)
        return Reply(200, protocol.json_bytes({"found": self.progress.cancel(request_id)}))

    def _job_progress(self, content_type: str | None, body: bytes) -> Reply:
        request_id = self._json(content_type, body, protocol.parse_request_id)
        if self.jobs is not None:
            self.jobs.sweep()
        return Reply(200, protocol.json_bytes(self.progress.answer(request_id)))

    # ---- プレートの読み取り(詳細設計 §16.4.2) ----

    def _plate_detect(self, content_type: str | None, body: bytes) -> Reply:
        request = protocol.parse_plate_detect(*self._frames(content_type, body))
        began = self._gpu_begin(request.request_id, "plateDetect")
        if isinstance(began, Reply):
            return began
        began.stage = "plateDetect"
        try:
            assert self.residency is not None
            results = plate_detect.run(request, self.residency, began.token)
            models = [{"id": m.model_id, "revision": m.revision} for m in (self.residency.sam, self.residency.qwen)]
            payload = protocol.build_plate_detect_response(request.request_id, self.residency.tier,
                                                           self.residency.sam.precision, models, results)
        except Cancelled:
            return _error(503, "cancelled")
        except GpuMemoryError:
            return _error(503, "gpuMemory")
        except Exception:  # noqa: BLE001 — 載せ替えの失敗ほか。例外の文は返さない
            return _error(503, "modelFailed")
        finally:
            self._gpu_end(request.request_id, began)
        return Reply(200, payload, frames.CONTENT_TYPE)

    def _read_text(self, content_type: str | None, body: bytes) -> Reply:
        request = protocol.parse_read_text(*self._frames(content_type, body))
        if request.reader == "ocr":
            return self._read_ocr(request)
        began = self._gpu_begin(request.request_id, "readText")
        if isinstance(began, Reply):
            return began
        began.stage = "readText"
        assert self.residency is not None
        ask = read_vlm.VlmAsk(request.script, request.vertical,
                              tuple(read_vlm.Item(k, n) for k, n in request.items), request.hint, request.direction)
        image = np.frombuffer(request.rgb, dtype=np.uint8).reshape(request.height, request.width, 3)
        qwen = self.residency.qwen
        try:
            began.token.check()
            result = read_vlm.read(self.residency, image, ask)
            began.token.check()
        except Cancelled:
            return _error(503, "cancelled")
        except GpuMemoryError:
            return _error(503, "gpuMemory")
        except Exception:  # noqa: BLE001
            return _error(503, "modelFailed")
        finally:
            self._gpu_end(request.request_id, began)
        out: dict[str, Any] = {"requestId": request.request_id, "status": result.status,
                               "model": {"id": qwen.model_id, "revision": qwen.revision}}
        if result.status == "ok":
            out["vlm"] = result.to_json()
        return Reply(200, protocol.json_bytes(out))

    def _read_ocr(self, request: protocol.ReadTextRequest) -> Reply:
        """`cpu` の通り道の席を、OCR の子が 1 つなので `solo` の印 `ocr` で 1 つずつ取る(詳細設計 §16.4.2)。"""
        waiting = self._not_ready()
        if waiting is not None:
            return waiting
        ocr = self.ocr
        if ocr is None:
            return _error(*BAD_REQUEST)
        rid = request.request_id
        if not self.lanes.acquire("cpu", rid, solo="ocr"):
            return _error(409, "busy")
        row = self.progress.add(rid, "readText", "running")
        row.stage = "readText"
        row.token.on_cancel(ocr.cancel)
        try:
            result = ocr.read(rid, request.width, request.height, request.script, request.vertical,
                              bytes(request.rgb))
        except OcrStartError:
            return _error(503, "ocrStart")
        except Exception:  # noqa: BLE001
            return _error(503, "modelFailed")
        finally:
            self.progress.remove(rid, row)
            self.lanes.release("cpu", rid)
        if result.status == "cancelled":
            return _error(503, "cancelled")
        out: dict[str, Any] = {"requestId": rid, "status": result.status, "model": ocr_model(ocr)}
        if result.status == "ok":
            out["ocr"] = {"lines": result.lines}
        return Reply(200, protocol.json_bytes(out))

    # ---- gpu の通り道 ----

    def _gpu_begin(self, request_id: int, kind: str) -> Reply | Row:
        """読み込みを待ち、gpu の通り道を取り、進みの表に行を足す。取れなければ応答を返す。"""
        waiting = self._not_ready()
        if waiting is not None:
            return waiting
        if not self.lanes.acquire("gpu", request_id):
            return _error(409, "busy")
        return self.progress.add(request_id, kind, "running")

    def _gpu_end(self, request_id: int, row: Row) -> None:
        self.progress.remove(request_id, row)
        self.lanes.release("gpu", request_id)

    def _translate(self, content_type: str | None, body: bytes) -> Reply:
        text = self._json(content_type, body, protocol.parse_translate)
        began = self._gpu_begin(0, "translate")
        if isinstance(began, Reply):
            return began
        try:
            assert self.residency is not None
            phrase = translator.translate(self.residency, text)
        except GpuMemoryError:
            return _error(503, "gpuMemory")
        except Exception:  # noqa: BLE001 — 訳の失敗・載せ替えの失敗・時間切れは種別だけにする
            return _error(503, "modelFailed")
        finally:
            self._gpu_end(0, began)
        return Reply(200, protocol.json_bytes({"phrase": phrase}))

    def _segment(self, content_type: str | None, body: bytes) -> Reply:
        header, blobs = self._frames(content_type, body)
        request = protocol.parse_segment(header, blobs)
        began = self._gpu_begin(request.request_id, "segment")
        if isinstance(began, Reply):
            return began
        began.stage = "segment"
        try:
            assert self.residency is not None
            results = segmenter.run(request, self.residency, began.token)
            payload = protocol.build_segment_response(request.request_id, self.residency.tier,
                                                      self.residency.sam.precision, results)
        except Cancelled:
            return _error(503, "cancelled")
        except GpuMemoryError:
            return _error(503, "gpuMemory")
        except Exception:  # noqa: BLE001 — 載せ替えの失敗ほか。例外の文は返さない
            return _error(503, "modelFailed")
        finally:
            self._gpu_end(request.request_id, began)
        return Reply(200, payload, frames.CONTENT_TYPE)

    def _pano_depth(self, content_type: str | None, body: bytes) -> Reply:
        header, blobs = self._frames(content_type, body)
        request = protocol.parse_pano_depth(header, blobs)
        began = self._gpu_begin(request.request_id, "panoDepth")
        if isinstance(began, Reply):
            return began
        began.stage = "panoDepth"
        try:
            assert self.residency is not None
            result = pano_depth.run(request, self.residency)
        except GpuMemoryError:
            return _error(503, "gpuMemory")
        except Exception:  # noqa: BLE001
            return _error(503, "modelFailed")
        finally:
            self._gpu_end(request.request_id, began)
        head = {"requestId": request.request_id, "status": result.status, "model": result.model,
                "precision": result.precision}
        data = [] if result.depth is None else [np.ascontiguousarray(result.depth, dtype="<f4").tobytes()]
        return Reply(200, frames.build(head, data), frames.CONTENT_TYPE)

    def _mesh_compare(self, content_type: str | None, body: bytes) -> Reply:
        header, blobs = self._frames(content_type, body)
        request = protocol.parse_mesh_compare(header, blobs)
        began = self._gpu_begin(request.request_id, "meshCompare")
        if isinstance(began, Reply):
            return began
        began.stage = "meshCompare"
        try:
            assert self.residency is not None
            result = comparer.run(request, self.residency, began.token)
        except Cancelled:
            return _error(503, "cancelled")
        except GpuMemoryError:
            return _error(503, "gpuMemory")
        except Exception:  # noqa: BLE001
            return _error(503, "modelFailed")
        finally:
            self._gpu_end(request.request_id, began)
        return Reply(200, protocol.json_bytes({"requestId": request.request_id, **result}))

    # ---- cpu の通り道(入力を分けて送るジョブ) ----

    def _require_jobs(self) -> InputJobs:
        if self.jobs is None:
            raise ProtocolError("no jobs")
        return self.jobs

    def _mesh_open(self, route: str, content_type: str | None, body: bytes) -> Reply:
        request_id, kind, header, total = self._json(content_type, body, protocol.parse_mesh_open)
        if kind != route:
            raise ProtocolError("kind of route")
        return Reply(200, protocol.json_bytes(self._require_jobs().open(request_id, kind, header, total)))

    def _mesh_part(self, route: str, content_type: str | None, body: bytes) -> Reply:
        header, blobs = self._frames(content_type, body)
        request_id, seq, blob = protocol.parse_mesh_part(header, blobs)
        return Reply(200, protocol.json_bytes(self._require_jobs().part(request_id, seq, blob, route)))

    def _mesh_close(self, route: str, content_type: str | None, body: bytes) -> Reply:
        request_id, parts, total, sha = self._json(content_type, body, protocol.parse_mesh_close)
        return Reply(200, protocol.json_bytes(self._require_jobs().close(request_id, parts, total, sha, route)))

    # ---- 書き出し(詳細設計 §18.3.4・§18.7.9・§18.7.10) ----

    def _export(self, kind: str, content_type: str | None, body: bytes) -> Reply:
        """`cpu` の席を受けた時に取り(取れなければ 409 busy)、進みの表に `stage: export` の行を足して組み立てる。
        モデルの読み込み中と CPU のみの形でも受ける。取り消しは要素の組み立ての間に確かめる。"""
        from .bim import glb, ifc
        from .bim.params import ParamsError, parse_glb_request, parse_ifc_request

        request_id, payload = self._json(content_type, body, protocol.parse_export)
        try:
            request = parse_ifc_request(payload) if kind == "ifcExport" else parse_glb_request(payload)
        except ParamsError:
            raise ProtocolError("bad payload") from None
        if not self.lanes.acquire("cpu", request_id):
            return _error(409, "busy")
        row = self.progress.add(request_id, kind, "running")
        row.stage = "export"
        try:
            if kind == "ifcExport":
                data, invalid, counts = ifc.build_ifc(request, row.token.check)  # type: ignore[arg-type]
                status = "ok" if data is not None else "schemaInvalid"
                head: dict[str, Any] = {"status": status, "invalid": invalid, "counts": counts}
                blobs = [] if data is None else [data]
            else:
                data, count = glb.build_glb(request, row.token.check)  # type: ignore[arg-type]
                head, blobs = {"count": count}, [data]
        except ParamsError:
            raise ProtocolError("bad payload") from None
        except Cancelled:
            return _error(503, "cancelled")
        except MemoryError:
            return _error(503, "memory")
        except Exception:  # noqa: BLE001 — 例外の文は返さない
            return _error(503, "modelFailed")
        finally:
            self.progress.remove(request_id, row)
            self.lanes.release("cpu", request_id)
        return Reply(200, frames.build(head, blobs), frames.CONTENT_TYPE)

    def _mesh_result(self, route: str, numbers: tuple[int, int], body: bytes) -> Reply:
        protocol.parse_empty(body)
        data = self._require_jobs().result_part(*numbers, route)
        return Reply(200, data, OCTET_TYPE)


class _LineRecorder:
    """見出しの読みの間だけ rfile を包み、読んだ行をそのまま控える(Host を送ったままの文字列で比べるため)。"""

    def __init__(self, inner: IO[bytes]) -> None:
        self._inner = inner
        self.lines: list[bytes] = []

    def readline(self, limit: int = -1) -> bytes:
        line = self._inner.readline(limit)
        self.lines.append(line)
        return line

    def read(self, size: int = -1) -> bytes:  # pragma: no cover — parse_headers は readline だけを使う
        return self._inner.read(size)


def raw_header_values(lines: list[bytes], name: str) -> list[str]:
    """控えた行から、名前の合う見出しの値を送ったままの文字列で取り出す(区切りの後の空白 1 つだけを外す)。"""
    prefix = name.lower().encode("ascii") + b":"
    values = []
    for line in lines:
        if line.lower().startswith(prefix):
            value = line[len(prefix):].rstrip(b"\r\n")
            if value.startswith(b" "):
                value = value[1:]
            values.append(value.decode("latin-1"))
    return values


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server: "InferenceServer"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 — アクセスログを出さない
        return

    def send_error(self, code: int, message: str | None = None, explain: str | None = None) -> None:
        """要求の行や見出しが読めないときも、本文を付けずに閉じる。"""
        self._plain(code)

    def handle_expect_100(self) -> bool:  # 100 Continue で本文を促さない(拒否の確かめを先に行う)
        return True

    def parse_request(self) -> bool:
        real = self.rfile
        recorder = _LineRecorder(real)
        self.rfile = recorder  # type: ignore[assignment]
        try:
            return super().parse_request()
        finally:
            self.rfile = real
            self.raw_lines = recorder.lines

    def do_GET(self) -> None:  # noqa: N802
        self._handle()

    do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = do_GET

    def _plain(self, status: int) -> None:
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def _reject(self, kind: str, status: int) -> None:
        self.server.reject(kind)
        self._plain(status)

    def _handle(self) -> None:
        srv = self.server
        auth = srv.auth
        lengths = self.headers.get_all("Content-Length") or []
        if (self.headers.get_all("Transfer-Encoding") or len(lengths) != 1
                or not _DIGITS.fullmatch(lengths[0]) or int(lengths[0]) > body_limit(self.path)):
            return self._reject("bodyLimit", 413)
        hosts = raw_header_values(getattr(self, "raw_lines", []), "Host")
        if hosts != [f"127.0.0.1:{srv.port}"]:
            return self._reject("host", 421)
        if self.headers.get_all("Origin") is not None:
            return self._reject("origin", 403)
        if not auth.admit():
            return self._reject("rateLimit", 429)
        nonce = self.headers.get("X-SV-Nonce")
        time_value = self.headers.get("X-SV-Time")
        hello = self.command == "POST" and self.path == "/v1/hello"
        kind = auth.precheck(time_value, nonce, hello=hello)
        if kind is not None:
            auth.fail()
            return self._reject(kind, 401)
        body = self.rfile.read(int(lengths[0]))
        assert nonce is not None and time_value is not None
        canonical = request_canonical(self.command, self.path, hosts[0], time_value, nonce, body_sha256(body))
        if len(body) != int(lengths[0]) or not auth.verify(canonical, self.headers.get("X-SV-Signature"), nonce):
            auth.fail()
            return self._reject("signature", 401)
        try:
            reply = srv.app.dispatch(self.command, self.path, self.headers.get("Content-Type"), body)
        except Exception:  # noqa: BLE001 — 例外の文とスタックを出さない
            reply = _error(503, "modelFailed")
        self.close_connection = True
        self.send_response(reply.status)
        self.send_header("Content-Type", reply.content_type)
        self.send_header("Content-Length", str(len(reply.body)))
        self.send_header("X-SV-Signature", auth.sign_response(nonce, reply.status, reply.body))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(reply.body)


class InferenceServer(ThreadingHTTPServer):
    """`127.0.0.1:0` の待ち受け。使い回しの指定を付けない(詳細設計 §15.3.2)。"""

    allow_reuse_address = False
    allow_reuse_port = False
    daemon_threads = True

    def __init__(self, app: App, auth: Authenticator,
                 listen: Callable[[], socket.socket] = open_listen_socket) -> None:
        super().__init__(("127.0.0.1", 0), Handler, bind_and_activate=False)
        self.socket.close()
        self.socket = listen()
        self.server_address = self.socket.getsockname()
        self.server_activate()
        self.port = int(self.server_address[1])
        self.app = app
        self.auth = auth
        self.rejects: Counter[str] = Counter()
        self._reject_lock = threading.Lock()
        app.port = self.port
        app.on_shutdown = self.stop

    def reject(self, kind: str) -> None:
        """拒否は条件の種別と回数だけを残す(機能設計 §14.3.4)。"""
        with self._reject_lock:
            self.rejects[kind] += 1
            count = self.rejects[kind]
        log.warning("reject kind=%s count=%d", kind, count)

    def stop(self) -> None:
        """面張りの子・llama-server・OCR の子を止めてから待ち受けを閉じる(詳細設計 §15.3.3・§16.4.5)。"""
        if self.app.jobs is not None:
            self.app.jobs.stop()
        if self.app.residency is not None:
            self.app.residency.close()
        if self.app.ocr is not None:
            self.app.ocr.close()
        threading.Thread(target=self.shutdown, name="server-stop", daemon=True).start()

    def handle_error(self, request: Any, client_address: Any) -> None:
        """接続ごとの例外の文とスタックを出さない。"""
        log.warning("connection error")
