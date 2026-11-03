"""mesh/compare.py の見比べの指摘(詳細設計 §17.7.11)。"""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import numpy as np

from conftest import FakeQwen, face_blob, make_residency
from sv_inference.mesh import compare
from sv_inference.models.qwen import Qwen
from sv_inference.progress import CancelToken
from sv_inference.protocol import CompareRequest


def _request(faces: int = 3) -> CompareRequest:
    return CompareRequest(9, [(f, memoryview(face_blob(f)), memoryview(face_blob(f + 10))) for f in range(faces)])


def _box(i: int) -> dict[str, Any]:
    return {"box_2d": [10 + i, 20, 110 + i, 220], "label": f"thing {i}"}


def test_ut_2153_compare() -> None:
    """UT-2153 compare.py は面の組を 1 つの問いで偽の Qwen3-VL に見せ、箱の JSON を読み、読めない箱を dropped に数える。"""
    replies = {0: json.dumps([_box(0), _box(1)]),
               1: json.dumps([{"box_2d": [1, 2], "label": "bad"}] + [_box(i) for i in range(18)]),
               2: json.dumps([{"box_2d": [0, 0, 500, 500], "label": "x" * 250}])}
    log: list[str] = []
    qwen = FakeQwen(log, lambda face, text: replies[face])
    result = compare.run(_request(), make_residency(log, qwen=qwen), CancelToken(9))
    assert [x for x in log if x.startswith("qwen.compare")] == ["qwen.compare:0:10", "qwen.compare:1:11",
                                                                "qwen.compare:2:12"]
    faces = {f["face"]: f for f in result["faces"]}
    assert len(faces[0]["items"]) == 2 and faces[0]["dropped"] == 0  # a
    assert faces[0]["items"][0] == {"box": [10, 20, 110, 220], "text": "thing 0"}
    assert len(faces[1]["items"]) == 16 and faces[1]["dropped"] == 1  # b
    assert len(faces[2]["items"][0]["text"]) == 200  # c
    assert set(result) == {"faces", "model", "tier"} and result["model"] == "qwen3-vl-4b"


def test_compare_face_failures_and_cancel() -> None:
    """面ごとの読めない返答・時間切れ・失敗は status にし、取り消しは面の間で見る。"""
    def script(face: int, text: str) -> str:
        if face == 1:
            raise TimeoutError()
        if face == 2:
            raise RuntimeError("secret detail")
        return "not json"

    result = compare.run(_request(), make_residency([], qwen=FakeQwen([], script)), CancelToken(9))
    assert [f["status"] for f in result["faces"]] == ["badFormat", "timeout", "modelFailed"]
    assert "secret" not in json.dumps(result)
    token = CancelToken(9)
    token.cancel()
    try:
        compare.run(_request(), make_residency([]), token)
    except compare.Cancelled:
        pass
    else:  # pragma: no cover
        raise AssertionError("not cancelled")
    assert compare.parse_items("{}")[0] == "badFormat"


class _StandIn:
    """Qwen が使う LlamaServer の口(running・start・base_url・authorization)だけを持つ立て役。"""

    def __init__(self, port: int) -> None:
        self._port = port
        self.running = True

    def start(self) -> None:  # pragma: no cover — running が真なので呼ばれない
        self.running = True

    def base_url(self) -> str:
        return f"http://127.0.0.1:{self._port}"

    def authorization(self) -> dict[str, str]:
        return {"Authorization": "Bearer k"}


def test_ut_2153_prompt_has_two_images_and_temperature_zero() -> None:
    """UT-2153 問いが写真と描画の 2 枚を持ち温度 0(models/qwen.py の ask_compare)。"""
    seen: list[dict[str, Any]] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_: object) -> None:
            return

        def do_POST(self) -> None:  # noqa: N802
            seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            body = json.dumps({"choices": [{"message": {"content": "[]"}}]}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        qwen = Qwen(_StandIn(server.server_address[1]), "qwen3-vl-4b", "rev")  # type: ignore[arg-type]
        image = np.zeros((8, 8, 3), dtype=np.uint8)
        assert qwen.ask_compare(image, image) == "[]"
    finally:
        server.shutdown()
    content = seen[0]["messages"][0]["content"]
    assert [c["type"] for c in content] == ["image_url", "image_url", "text"]
    assert seen[0]["temperature"] == 0
