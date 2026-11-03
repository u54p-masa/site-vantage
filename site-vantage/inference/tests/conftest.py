"""推論の部品の pytest の共通の部品(詳細設計 §15.11)。偽のモデルはここに置き、パッケージに入れない。

偽の SAM・Qwen は residency.py の `SamModel`・`QwenModel` の口だけを持つ(実物に無いメソッドを生やさない)。
呼ばれた順は、外から渡す控えの列へ足す。面は画像の左上の画素の値(面の番号)で見分ける。
"""

from __future__ import annotations

import http.client
import json
import secrets
import threading
from pathlib import Path
from typing import Any, Callable, Iterator

import numpy as np
import pytest

from sv_inference import auth, frames
from sv_inference.protocol import FACE_BYTES, FACE_SIZE, Detection
from sv_inference.residency import Mode, Place, QwenModel, Residency, SamModel
from sv_inference.server import App, InferenceServer

VECTORS = Path(__file__).parent / "vectors" / "hmac.json"
KEY = bytes(range(32))
T0 = 1_762_156_800_000


class Clock:
    """ミリ秒の時計。試験が進める。"""

    def __init__(self, now: int = T0) -> None:
        self.now = now

    def __call__(self) -> int:
        return self.now


def face_of(image: np.ndarray) -> int:
    return int(image[0, 0, 0])


def face_blob(face: int, fill: int = 0) -> bytes:
    data = bytearray([fill]) * FACE_BYTES
    data[0] = face
    return bytes(data)


def mask_with(*points: tuple[int, int]) -> np.ndarray:
    mask = np.zeros((FACE_SIZE, FACE_SIZE), dtype=bool)
    for x, y in points:
        mask[y, x] = True
    return mask


SamScript = Callable[[int, Any], list[Detection]]
QwenScript = Callable[[int, str], str]


class FakeSam:
    """SamModel の偽。script(面, 語か箱の列) が物の列を返すか例外を投げる。"""

    def __init__(self, log: list[str], script: SamScript | None = None, *, precision: str = "fp16",
                 fail: dict[str, BaseException] | None = None) -> None:
        self.model_id = "sam3.1"
        self.revision = "sam-rev"
        self.precision = precision
        self._log = log
        self._script = script or (lambda face, prompt: [])
        self._fail = fail or {}
        self._place: Place = "none"

    @property
    def place(self) -> Place:
        return self._place

    def _step(self, name: str) -> None:
        self._log.append(f"sam.{name}")
        if name in self._fail:
            raise self._fail[name]

    def load(self) -> None:
        self._step("load")
        self._place = "gpu"

    def to_gpu(self) -> None:
        self._step("to_gpu")
        self._place = "gpu"

    def to_cpu(self) -> None:
        self._step("to_cpu")
        self._place = "cpu"

    def segment_text(self, image: np.ndarray, phrase: str) -> list[Detection]:
        face = face_of(image)
        self._log.append(f"sam.text:{face}")
        return self._script(face, phrase)

    def segment_boxes(self, image: np.ndarray, boxes: list[list[float]]) -> list[Detection]:
        face = face_of(image)
        self._log.append(f"sam.boxes:{face}")
        return self._script(face, boxes)


class FakeQwen:
    """QwenModel の偽。script(面, 文) が返答の文字列を返すか例外を投げる。面 -1 は訳。"""

    def __init__(self, log: list[str], script: QwenScript | None = None, *,
                 fail: dict[str, BaseException] | None = None) -> None:
        self.model_id = "qwen3-vl-4b"
        self.revision = "qwen-rev"
        self._log = log
        self._script = script or (lambda face, text: "[]")
        self._fail = fail or {}
        self._place: Place = "none"

    @property
    def place(self) -> Place:
        return self._place

    def start(self) -> None:
        self._log.append("qwen.start")
        if "start" in self._fail:
            raise self._fail["start"]
        self._place = "gpu"

    def stop(self) -> None:
        self._log.append("qwen.stop")
        self._place = "none"

    def ask_boxes(self, image: np.ndarray, sentence: str) -> str:
        face = face_of(image)
        self._log.append(f"qwen.boxes:{face}")
        return self._script(face, sentence)

    def ask_compare(self, photo: np.ndarray, render: np.ndarray) -> str:
        face = face_of(photo)
        self._log.append(f"qwen.compare:{face}:{face_of(render)}")
        return self._script(face, "compare")

    def translate(self, text: str) -> str:
        self._log.append("qwen.translate")
        return self._script(-1, text)


def make_residency(log: list[str], *, mode: Mode = "swap", tier: int = 2, sam: SamModel | None = None,
                   qwen: QwenModel | None = None) -> Residency:
    return Residency(tier, mode, sam or FakeSam(log), qwen or FakeQwen(log))


# ---- 署名付きの要求 ----

def sign_request(key: bytes, method: str, path: str, host: str, time: str, nonce: str, body: bytes) -> str:
    return auth.sign(key, auth.request_canonical(method, path, host, time, nonce, auth.body_sha256(body)))


class Response:
    def __init__(self, status: int, headers: dict[str, str], body: bytes) -> None:
        self.status = status
        self.headers = headers
        self.body = body

    def json(self) -> Any:
        return json.loads(self.body)

    def signed_by(self, key: bytes, nonce: str) -> bool:
        sig = self.headers.get("x-sv-signature")
        return sig == auth.sign(key, auth.response_canonical(nonce, self.status, auth.body_sha256(self.body)))


class Harness:
    """偽のモデルで動く本物の InferenceServer。"""

    def __init__(self, residency: Residency | None, *, loaded: bool = True, **app: Any) -> None:
        self.clock = Clock()
        self.key = KEY
        self.residency = residency
        self.app = App(residency, form="wsl", clock=self.clock, gpu_used=lambda: 123, pid=4242, **app)
        self.auth = auth.Authenticator(self.key, self.clock)
        self.server = InferenceServer(self.app, self.auth)
        self.port = self.server.port
        if loaded:
            self.app.load()
        self._thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.05},
                                        daemon=True)
        self._thread.start()

    @property
    def host(self) -> str:
        return f"127.0.0.1:{self.port}"

    def send(self, method: str, path: str, body: bytes = b"", *, host: str | None | object = ...,
             time: str | None = None, nonce: str | None = None, signature: str | None | object = ...,
             content_type: str | None = "application/json", extra: dict[str, str] | None = None,
             length: bool = True, sign_host: str | None = None) -> tuple[Response, str]:
        host_value = self.host if host is ... else host
        time_value = str(self.clock.now) if time is None else time
        nonce_value = secrets.token_hex(16) if nonce is None else nonce
        if signature is ...:
            signature = sign_request(self.key, method, path, sign_host or (host_value or ""), time_value,
                                     nonce_value, body)
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        if host_value is not None:
            conn.putheader("Host", host_value)  # type: ignore[arg-type]
        conn.putheader("X-SV-Time", time_value)
        conn.putheader("X-SV-Nonce", nonce_value)
        if signature is not None:
            conn.putheader("X-SV-Signature", signature)  # type: ignore[arg-type]
        if content_type is not None:
            conn.putheader("Content-Type", content_type)
        if length:
            conn.putheader("Content-Length", str(len(body)))
        for name, value in (extra or {}).items():
            conn.putheader(name, value)
        conn.endheaders(body if body else None)
        res = conn.getresponse()
        out = Response(res.status, {k.lower(): v for k, v in res.getheaders()}, res.read())
        conn.close()
        return out, nonce_value

    def health(self, **kwargs: Any) -> tuple[Response, str]:
        return self.send("GET", "/v1/health", **kwargs)

    def segment(self, header: dict[str, Any], blobs: list[bytes], **kwargs: Any) -> tuple[Response, str]:
        return self.send("POST", "/v1/segment", frames.build(header, blobs),
                         content_type=frames.CONTENT_TYPE, **kwargs)

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self._thread.join(timeout=5)


def segment_header(request_id: int = 1, method: str = "word", text: str = "chair", faces: int = 6,
                   threshold: float = 0.5) -> dict[str, Any]:
    return {"requestId": request_id, "method": method, "text": text, "threshold": threshold, "faceSize": FACE_SIZE,
            "faces": [{"face": f, "blob": f} for f in range(faces)]}


@pytest.fixture
def harness_factory() -> Iterator[Callable[..., Harness]]:
    made: list[Harness] = []

    def make(residency: Residency | None | object = ..., **kwargs: Any) -> Harness:
        h = Harness(make_residency([]) if residency is ... else residency, **kwargs)  # type: ignore[arg-type]
        made.append(h)
        return h

    yield make
    for h in made:
        h.close()


@pytest.fixture
def harness(harness_factory: Callable[..., Harness]) -> Harness:
    return harness_factory()


@pytest.fixture
def vectors() -> dict[str, Any]:
    return json.loads(VECTORS.read_text(encoding="utf-8"))
