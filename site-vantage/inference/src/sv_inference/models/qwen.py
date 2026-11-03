"""Qwen3-VL の包み(詳細設計 §15.1.3)。llama-server の OpenAI 互換の口 `/v1/chat/completions` へ問う。

生成は決まった手順(サンプリングしない)で、出力の長さに上限を置く。2B は自由文で同じ文を繰り返した
ので繰り返しの抑制を足す(値は機能設計 §14.2.4 の照合で決める。今は仮置き)。
問いの文はここが持ち、アプリと manifest から受けない。Transformers の代わりの実装も同じ口の裏に置く。
pytest のカバレッジから除き、GPU の PC の確かめで見る(詳細設計 §15.14)。
"""

from __future__ import annotations

import base64
import json
import math
import os
import struct
import urllib.error
import urllib.request
import zlib
from typing import Any, Mapping

import numpy as np

from ..llama_server import LlamaServer
from ..residency import GpuMemoryError, ModelLoadError, Place

BOXES_PROMPT = (
    "Find every object in the image that matches the following description. "
    'Return only a JSON array; each element is {{"bbox_2d": [x1, y1, x2, y2]}} with coordinates '
    "normalized to 0-1000 of the image. Return at most 32 elements, and [] if nothing matches. "
    "No other text.\nDescription: {sentence}"
)
TRANSLATE_PROMPT = (
    "Translate the following word into a short English noun phrase that names the object. "
    "Output only the noun phrase, with no quotes and no other text.\nWord: {text}"
)
# 見比べの指摘(詳細設計 §17.7.11)。1 枚目が写真、2 枚目が同じ視点のメッシュの描画
COMPARE_PROMPT = (
    "The first image is a photo and the second image is a rendering of a 3D mesh from the same viewpoint. "
    "Find the places that exist in the photo but are missing in the rendering, or whose shape differs. "
    'Return only a JSON array; each element is {"box_2d": [x1, y1, x2, y2], "label": "<short English description>"} '
    "with coordinates normalized to 0-1000 of the image. Return at most 16 elements, and [] if there is no "
    "difference. No other text."
)
BOXES_MAX_TOKENS = 1024
TRANSLATE_MAX_TOKENS = 32
#: llama-server への 1 回の問いの時間の上限の既定(秒)。環境変数 SV_QWEN_TIMEOUT_SEC(30〜1,800)で変えられる。
REQUEST_TIMEOUT_SEC = 300.0
TIMEOUT_ENV = "SV_QWEN_TIMEOUT_SEC"
TIMEOUT_MIN_SEC = 30.0
TIMEOUT_MAX_SEC = 1800.0
# 2B の繰り返しの抑制(仮置き。機能設計 §14.2.4 の照合で決める)
REPEAT_PENALTY_2B = 1.1
# 文字を読む(read_vlm.py)の生成の出力の上限(詳細設計 §16.4.4)
READ_MAX_TOKENS = 512


def request_timeout(environ: Mapping[str, str] | None = None) -> float:
    """問いの時間の上限。SV_QWEN_TIMEOUT_SEC が 30〜1,800 の有限の秒なら採り、無い・不正・範囲外なら既定 300 秒。"""
    raw = (os.environ if environ is None else environ).get(TIMEOUT_ENV)
    if raw is None:
        return REQUEST_TIMEOUT_SEC
    try:
        value = float(raw.strip())
    except ValueError:
        return REQUEST_TIMEOUT_SEC
    if not math.isfinite(value) or not TIMEOUT_MIN_SEC <= value <= TIMEOUT_MAX_SEC:
        return REQUEST_TIMEOUT_SEC
    return value


def encode_png(image: np.ndarray) -> bytes:
    """RGB 8 ビットの画像を PNG にする(画質を落とさない。ファイルに書かない)。"""
    height, width, _ = image.shape
    raw = b"".join(b"\x00" + image[y].tobytes() for y in range(height))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    head = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(raw, 1)) + chunk(b"IEND", b"")


class Qwen:
    def __init__(self, server: LlamaServer, model_id: str, revision: str, *, repeat_penalty: float | None = None,
                 timeout: float | None = None) -> None:
        self.model_id = model_id
        self.revision = revision
        self._server = server
        self._repeat_penalty = repeat_penalty
        self._timeout = request_timeout() if timeout is None else timeout

    @property
    def place(self) -> Place:
        return "gpu" if self._server.running else "none"

    def start(self) -> None:
        self._server.start()

    def stop(self) -> None:
        self._server.stop()

    def ask_boxes(self, image: np.ndarray, sentence: str) -> str:
        url = "data:image/png;base64," + base64.b64encode(encode_png(image)).decode("ascii")
        content = [{"type": "image_url", "image_url": {"url": url}},
                   {"type": "text", "text": BOXES_PROMPT.format(sentence=sentence)}]
        return self._complete(content, BOXES_MAX_TOKENS)

    def ask_compare(self, photo: np.ndarray, render: np.ndarray) -> str:
        content: list[dict[str, Any]] = [
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + base64.b64encode(
                encode_png(image)).decode("ascii")}} for image in (photo, render)]
        content.append({"type": "text", "text": COMPARE_PROMPT})
        return self._complete(content, BOXES_MAX_TOKENS)

    def translate(self, text: str) -> str:
        return self._complete([{"type": "text", "text": TRANSLATE_PROMPT.format(text=text)}], TRANSLATE_MAX_TOKENS)

    def ask_plates(self, image: np.ndarray, prompt: str) -> str:
        """プレートを探す問い(詳細設計 §16.4.3)。問いの文は plate_boxes.py が組む。"""
        url = "data:image/png;base64," + base64.b64encode(encode_png(image)).decode("ascii")
        content = [{"type": "image_url", "image_url": {"url": url}}, {"type": "text", "text": prompt}]
        return self._complete(content, BOXES_MAX_TOKENS)

    def read_text(self, png: bytes, prompt: str, *, max_tokens: int, temperature: float) -> str:
        """文字を読む問い(詳細設計 §16.4.4)。画像の縮めと PNG と問いの文は read_vlm.py が作る。"""
        url = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
        content = [{"type": "image_url", "image_url": {"url": url}}, {"type": "text", "text": prompt}]
        return self._complete(content, max_tokens, temperature)

    def _complete(self, content: list[dict[str, Any]], max_tokens: int, temperature: float = 0) -> str:
        if not self._server.running:  # 子が終わっていれば起動し直す(詳細設計 §15.1.3 の失敗)
            self._server.start()
        body: dict[str, Any] = {"messages": [{"role": "user", "content": content}], "temperature": temperature,
                                "top_k": 1, "seed": 0, "max_tokens": max_tokens, "cache_prompt": False}
        if self._repeat_penalty is not None:
            body["repeat_penalty"] = self._repeat_penalty
        request = urllib.request.Request(
            self._server.base_url() + "/v1/chat/completions", data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json", **self._server.authorization()}, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as res:
                reply = json.load(res)
        except TimeoutError:
            raise TimeoutError("llama-server timeout") from None
        except urllib.error.HTTPError as err:
            if err.code == 500 and b"out of memory" in err.read().lower():
                raise GpuMemoryError("llama-server out of memory") from None
            raise ModelLoadError("llama-server failed") from None
        except urllib.error.URLError as err:
            if isinstance(err.reason, TimeoutError):
                raise TimeoutError("llama-server timeout") from None
            raise ModelLoadError("llama-server failed") from None
        except (OSError, ValueError):
            raise ModelLoadError("llama-server failed") from None
        try:
            return str(reply["choices"][0]["message"]["content"])
        except (KeyError, IndexError, TypeError):
            raise ModelLoadError("llama-server reply") from None
