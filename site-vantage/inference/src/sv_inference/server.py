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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import IO, Any, Callable

from . import frames, protocol
from . import segment as segmenter
from . import translate as translator
from .auth import Authenticator, body_sha256, request_canonical
from .protocol import ProtocolError
from .residency import GpuMemoryError, Residency

API_VERSION = 1
BODY_MAX = 64 * 1024 * 1024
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
    """標準入力の終わり(main のプロセスの終わり)を見張り、見たら on_eof を呼ぶ。"""
    def run() -> None:
        try:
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


class App:
    """認証の後の処理。状態(`loading`・`idle`・`busy`・`failed`)と、GPU を使う要求の 1 つの枠を持つ。"""

    def __init__(self, residency: Residency, *, form: str, clock: Callable[[], int],
                 gpu_used: Callable[[], int] = lambda: 0, pid: int | None = None) -> None:
        self.residency = residency
        self.form = form
        self.port = 0
        self.pid = os.getpid() if pid is None else pid
        self._clock = clock
        self._gpu_used = gpu_used
        self._gpu = threading.Lock()
        self._state_lock = threading.Lock()
        self._loaded = False
        self._load_error: str | None = None
        self._busy = False
        self._current: segmenter.CancelToken | None = None
        self.on_shutdown: Callable[[], None] = lambda: None

    # ---- 状態 ----

    @property
    def state(self) -> str:
        with self._state_lock:
            if self._load_error is not None:
                return "failed"
            if not self._loaded:
                return "loading"
            return "busy" if self._busy else "idle"

    def load(self) -> None:
        """待機の形へ読み込む(起動の直後に別のスレッドで呼ぶ)。"""
        try:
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
        return None

    # ---- 振り分け ----

    def dispatch(self, method: str, path: str, content_type: str | None, body: bytes) -> Reply:
        routes: dict[tuple[str, str], Callable[[str | None, bytes], Reply]] = {
            ("POST", "/v1/hello"): self._hello, ("GET", "/v1/health"): self._health,
            ("POST", "/v1/translate"): self._translate, ("POST", "/v1/segment"): self._segment,
            ("POST", "/v1/cancel"): self._cancel, ("POST", "/v1/shutdown"): self._shutdown,
        }
        handler = routes.get((method, path))  # クエリを持つパスはここで外れる(形の不正)
        if handler is None:
            return _error(*BAD_REQUEST)
        try:
            return handler(content_type, body)
        except ProtocolError:
            return _error(*BAD_REQUEST)

    @staticmethod
    def _json(content_type: str | None, body: bytes, parse: Callable[[bytes], Any]) -> Any:
        if protocol.media_type(content_type) != protocol.JSON_TYPE:
            raise ProtocolError("bad content type")
        return parse(body)

    def _hello(self, content_type: str | None, body: bytes) -> Reply:
        challenge = self._json(content_type, body, protocol.parse_hello)
        return Reply(200, protocol.json_bytes({"apiVersion": API_VERSION, "port": self.port, "pid": self.pid,
                                               "form": self.form, "challenge": challenge,
                                               "serverTime": self._clock()}))

    def _health(self, _content_type: str | None, body: bytes) -> Reply:
        protocol.parse_empty(body)
        return Reply(200, protocol.json_bytes({
            "state": self.state, "tier": self.residency.tier, "precision": self.residency.sam.precision,
            "form": self.form, "models": self.residency.models(), "gpuMemoryUsedMiB": int(self._gpu_used())}))

    def _shutdown(self, _content_type: str | None, body: bytes) -> Reply:
        protocol.parse_empty(body)
        threading.Thread(target=self.on_shutdown, name="shutdown", daemon=True).start()
        return Reply(200, protocol.json_bytes({}))

    def _cancel(self, content_type: str | None, body: bytes) -> Reply:
        request_id = self._json(content_type, body, protocol.parse_cancel)
        token = self._current
        found = token is not None and token.request_id == request_id
        if found and token is not None:
            token.cancel()
        return Reply(200, protocol.json_bytes({"found": found}))

    def _gpu_slot(self) -> bool:
        if not self._gpu.acquire(blocking=False):
            return False
        with self._state_lock:
            self._busy = True
        return True

    def _release(self) -> None:
        with self._state_lock:
            self._busy = False
            self._current = None
        self._gpu.release()

    def _translate(self, content_type: str | None, body: bytes) -> Reply:
        text = self._json(content_type, body, protocol.parse_translate)
        waiting = self._not_ready()
        if waiting is not None:
            return waiting
        if not self._gpu_slot():
            return _error(409, "busy")
        try:
            phrase = translator.translate(self.residency, text)
        except GpuMemoryError:
            return _error(503, "gpuMemory")
        except Exception:  # noqa: BLE001 — 訳の失敗・載せ替えの失敗・時間切れは種別だけにする
            return _error(503, "modelFailed")
        finally:
            self._release()
        return Reply(200, protocol.json_bytes({"phrase": phrase}))

    def _segment(self, content_type: str | None, body: bytes) -> Reply:
        if protocol.media_type(content_type) != frames.CONTENT_TYPE:
            raise ProtocolError("bad content type")
        try:
            header, blobs = frames.parse(body)
        except frames.FrameError:
            raise ProtocolError("bad frame") from None
        request = protocol.parse_segment(header, blobs)
        waiting = self._not_ready()
        if waiting is not None:
            return waiting
        if not self._gpu_slot():
            return _error(409, "busy")
        token = segmenter.CancelToken(request.request_id)
        with self._state_lock:
            self._current = token
        try:
            results = segmenter.run(request, self.residency, token)
            payload = protocol.build_segment_response(request.request_id, self.residency.tier,
                                                      self.residency.sam.precision, results)
        except segmenter.Cancelled:
            return _error(503, "cancelled")
        except GpuMemoryError:
            return _error(503, "gpuMemory")
        except Exception:  # noqa: BLE001 — 載せ替えの失敗ほか。例外の文は返さない
            return _error(503, "modelFailed")
        finally:
            self._release()
        return Reply(200, payload, frames.CONTENT_TYPE)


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
                or not _DIGITS.fullmatch(lengths[0]) or int(lengths[0]) > BODY_MAX):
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
        """llama-server を止めてから待ち受けを閉じる(詳細設計 §15.3.3)。"""
        self.app.residency.close()
        threading.Thread(target=self.shutdown, name="server-stop", daemon=True).start()

    def handle_error(self, request: Any, client_address: Any) -> None:
        """接続ごとの例外の文とスタックを出さない。"""
        log.warning("connection error")
