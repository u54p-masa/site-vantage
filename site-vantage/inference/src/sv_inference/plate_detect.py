"""`plateDetect` の 1 要求の段取り(詳細設計 §16.4.3、機能設計 §15.4)。

全部の面の Qwen3-VL を済ませてから SAM 3.1 へ替え(1 要求の中で載せ替えを 1 往復にする。機能設計 §14.2.3)、
有効な箱ごとに、箱の候補のうち確からしさの最も高いグループの SAM の語と箱を渡してマスクを得る。
マスクが空の箱は捨てて `boxesInvalid` に数え、SAM の確からしさがしきい値未満の物は数えずに捨てる。
取り消しは面の間と、Qwen3-VL と SAM の間で見る。面の画像はファイルとログに書かない。
"""

from __future__ import annotations

from . import plate_boxes
from .boxes import to_pixels
from .protocol import FACE_SIZE, Plate, PlateDetectRequest, PlateFace
from .residency import Residency
from .progress import CancelToken
from .segment import _face_failure, _image


def run(request: PlateDetectRequest, residency: Residency, token: CancelToken) -> list[PlateFace]:
    """面ごとの結果を返す。GpuMemoryError・ModelLoadError・Cancelled は外へ出す。"""
    allowed = {g.id for g in request.groups}
    words = {g.id: g.sam_word for g in request.groups}
    prompt = plate_boxes.build_prompt([plate_boxes.GroupRef(g.id, g.prompt, g.sam_word) for g in request.groups])
    qwen = residency.use_qwen()
    results: list[PlateFace] = []
    found: list[list[plate_boxes.PlateBox]] = []
    for face, blob in request.faces:
        token.check()
        try:
            parsed = plate_boxes.parse_plates(qwen.ask_plates(_image(blob), prompt), allowed)
        except Exception as exc:  # noqa: BLE001 — 面の失敗は種別だけにする
            results.append(PlateFace(face, _face_failure(exc)))  # type: ignore[arg-type]
            found.append([])
            continue
        results.append(PlateFace(face, parsed.status, [], parsed.invalid, parsed.over_limit))
        found.append(parsed.boxes)
    token.check()
    if not any(found):
        return results
    sam = residency.use_sam()
    for index, (_, blob) in enumerate(request.faces):
        result = results[index]
        if result.status != "ok" or not found[index]:
            continue
        image = _image(blob)
        for plate in found[index]:
            token.check()
            group_id = plate.best[0]
            try:
                det = sam.segment_box_word(image, to_pixels(plate.box, FACE_SIZE), words[group_id])
            except Exception as exc:  # noqa: BLE001
                result.status = _face_failure(exc)  # type: ignore[assignment]
                result.plates = []
                break
            if not det.mask.any():
                result.boxes_invalid += 1
                continue
            if det.score < request.threshold:
                continue
            result.plates.append(Plate(list(plate.box), list(plate.groups), det.mask))
    return results
