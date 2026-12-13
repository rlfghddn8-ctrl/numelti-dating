"""QR 생성기 검증: src/qr.js 를 QuickJS 로 실행해 행렬을 뽑고,
PIL 로 이미지를 만들어 OpenCV 로 실제 디코딩이 되는지 확인한다."""
import json
import os
import sys

import cv2
import numpy as np
import quickjs
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QR_JS = os.path.join(ROOT, "src", "qr.js")


def load_ctx():
    ctx = quickjs.Context()
    with open(QR_JS, encoding="utf-8") as f:
        ctx.eval(f.read())
    return ctx


def matrix_for(ctx, text):
    ctx.eval("globalThis.__t = " + json.dumps(text))
    raw = ctx.eval("JSON.stringify(QR.encode(globalThis.__t))")
    return json.loads(raw)


def render(modules, size, scale=10, quiet=4):
    total = size + quiet * 2
    img = np.full((total, total), 255, dtype=np.uint8)
    for r in range(size):
        for c in range(size):
            if modules[r][c]:
                img[quiet + r, quiet + c] = 0
    big = np.kron(img, np.ones((scale, scale), dtype=np.uint8))
    return big


def decode(img):
    det = cv2.QRCodeDetector()
    data, pts, _ = det.detectAndDecode(img)
    if not data:
        ok, datas, _, _ = det.detectAndDecodeMulti(img)
        if ok and datas:
            return datas[0]
    return data


def main():
    ctx = load_ctx()
    cases = [
        "https://numelti-dating.vercel.app/?token=A7K2M9QX",
        "http://localhost:3000/?token=ZZ99YY88",
        "https://numelti.kr/d?token=B3N8P2QW",
        "https://numelti.kr/?token=" + "A" * 60,
        "https://numelti.kr/?token=" + "B" * 120,
        "누멜티 4:4 소개팅 · 남자 2번 · " + "가" * 20,
        "https://numelti.kr/?token=X1&r=12-20&n=2",
    ]
    fails = 0
    for text in cases:
        q = matrix_for(ctx, text)
        img = render(q["modules"], q["size"])
        got = decode(img)
        ok = got == text
        if not ok:
            fails += 1
        print(
            f"[{'OK ' if ok else 'FAIL'}] v{q['version']:>2} mask{q['mask']} size={q['size']:>2} "
            f"len={len(text):>3}  {text[:52]}"
        )
        if not ok:
            print("   decoded:", repr(got[:80]))
            Image.fromarray(img).save(os.path.join(ROOT, "tests", "fail_qr.png"))

    # 짧은 URL → 낮은 버전(1~2) 경로도 확인
    for text in ["https://n.kr/?t=AB", "https://n.kr/?t=ABCDEF", "a"]:
        q = matrix_for(ctx, text)
        got = decode(render(q["modules"], q["size"]))
        ok = got == text
        if not ok:
            fails += 1
        print(f"[{'OK ' if ok else 'FAIL'}] v{q['version']} short  {text}")

    # SVG 출력이 XML 로 유효하고, 경로를 되살렸을 때 같은 QR 이 되는지
    import re
    import xml.etree.ElementTree as ET

    text = "https://numelti.kr/?token=SVGCHECK1"
    svg = ctx.eval("QR.svg(" + json.dumps(text) + ", {px: 240, quiet: 3})")
    ET.fromstring(svg)
    q = matrix_for(ctx, text)
    d = re.search(r'<path d="([^"]*)"', svg).group(1)
    rebuilt = [[0] * q["size"] for _ in range(q["size"])]
    for mx, my, run, x2 in re.findall(r"M(\d+) (\d+)h(\d+)v1H(\d+)z", d):
        my, run, mx, x2 = int(my), int(run), int(mx), int(x2)
        assert mx == x2
        for c in range(mx, mx + run):
            rebuilt[my][c] = 1
    same = rebuilt == q["modules"]
    got = decode(render(rebuilt, q["size"]))
    ok = same and got == text
    if not ok:
        fails += 1
    print(f"[{'OK ' if ok else 'FAIL'}] SVG 경로 복원·디코딩 ({len(svg)}자)")

    print("\n결과:", "모두 통과" if fails == 0 else f"{fails}건 실패")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
