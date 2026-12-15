#!/usr/bin/env python3
"""src/ 의 CSS·JS·히어로 이미지를 하나의 index.html 로 합친다."""
import base64
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "src")


def read(name):
    with open(os.path.join(SRC, name), encoding="utf-8") as f:
        return f.read()


def hero_js():
    path = os.path.join(SRC, "hero-web.jpg")
    if not os.path.exists(path):
        return "var HERO_IMG = '';"
    with open(path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return "var HERO_IMG = 'data:image/jpeg;base64," + b64 + "';"


def gelato_images_js():
    """아이스크림 머신의 빈 콘 그림과 마지막 프레임을 index.html 에 박는다.
       외부 파일 요청이 줄어 첫 화면의 빈 콘이 네트워크를 기다리지 않고 바로 보인다."""
    out = []
    for var, name in (("GELATO_POSTER_IMG", "gelato-poster.webp"),
                      ("GELATO_DONE_IMG", "gelato-done.webp")):
        path = os.path.join(SRC, name)
        if not os.path.exists(path):
            path = os.path.join(ROOT, name)   # 정적 파일은 루트에 둔다
        if not os.path.exists(path):
            out.append("var %s = '';" % var)
            continue
        with open(path, "rb") as f:
            b64 = base64.b64encode(f.read()).decode("ascii")
        out.append("var %s = 'data:image/webp;base64,%s';" % (var, b64))
    return "\n".join(out)


def main():
    tpl = read("index.template.html")
    parts = {
        "/*__CSS__*/": read("style.css"),
        "/*__HERO__*/": hero_js(),
        "/*__GELATO_IMAGES__*/": gelato_images_js(),
        "/*__QR__*/": read("qr.js"),
        "/*__API__*/": read("api.js"),
        "/*__SMS__*/": read("sms.js"),
        "/*__PHOTO__*/": read("photo.js"),
        "/*__CORE__*/": read("core.js"),
        "/*__UI__*/": read("ui.js"),
    }
    out = tpl
    for token, body in parts.items():
        out = out.replace(token, body)
    dest = os.path.join(ROOT, "index.html")
    with open(dest, "w", encoding="utf-8") as f:
        f.write(out)
    print("built", dest, f"{os.path.getsize(dest)/1024:.0f} KB")


if __name__ == "__main__":
    main()
