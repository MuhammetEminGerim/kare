#!/usr/bin/env python3
"""Kare on-demand PDF page renderer (PyMuPDF / fitz) over stdin/stdout JSON-Lines."""

import json
import os
import sys
from pathlib import Path

if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

try:
    import pymupdf as fitz  # PyMuPDF
except Exception:
    try:
        import fitz  # type: ignore
    except Exception as import_err:
        fitz = None  # type: ignore
        IMPORT_ERROR = str(import_err)
    else:
        IMPORT_ERROR = ""
else:
    IMPORT_ERROR = ""

try:
    from PIL import Image
except Exception:
    Image = None  # type: ignore


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class PdfSession:
    def __init__(self) -> None:
        self.doc = None
        self.out_dir: Path = Path(".")
        self.path: str = ""

    def close(self) -> None:
        if self.doc is not None:
            try:
                self.doc.close()
            except Exception:
                pass
            self.doc = None

    def open(self, pdf_path: str, out_dir: str) -> dict:
        if fitz is None:
            return {
                "ok": False,
                "error": "PDF okumak için PyMuPDF kurulu değil: python -m pip install pymupdf"
                + (f" ({IMPORT_ERROR})" if IMPORT_ERROR else ""),
            }
        self.close()
        if not os.path.isfile(pdf_path):
            return {"ok": False, "error": "PDF dosyası bulunamadı."}
        doc = fitz.open(pdf_path)
        if doc.is_encrypted and not doc.authenticate(""):
            doc.close()
            return {"ok": False, "error": "Şifreli PDF dosyaları desteklenmiyor."}
        if len(doc) == 0:
            doc.close()
            return {"ok": False, "error": "PDF içinde sayfa bulunamadı."}
        self.doc = doc
        self.path = pdf_path
        self.out_dir = Path(out_dir)
        self.out_dir.mkdir(parents=True, exist_ok=True)
        return {"ok": True, "page_count": len(doc)}

    def render(self, index: int, target_width: int = 1650) -> dict:
        if self.doc is None:
            return {"ok": False, "error": "Açık PDF yok."}
        if index < 0 or index >= len(self.doc):
            return {"ok": False, "error": "Sayfa bulunamadı."}

        ext = ".webp" if Image is not None else ".jpg"
        mime = "image/webp" if Image is not None else "image/jpeg"
        out_path = self.out_dir / f"p_{index:05d}{ext}"
        if out_path.exists() and out_path.stat().st_size > 0:
            return {"ok": True, "path": str(out_path), "mime": mime}

        page = self.doc.load_page(index)
        rect = page.rect
        w = max(1.0, float(rect.width))
        scale = min(2.4, max(1.1, float(target_width) / w))
        mat = fitz.Matrix(scale, scale)
        pix = page.get_pixmap(matrix=mat, alpha=False)

        part_path = self.out_dir / f"p_{index:05d}.part"
        if Image is not None:
            img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
            img.save(str(part_path), format="WEBP", quality=86, method=4)
        else:
            with open(str(part_path), "wb") as f:
                f.write(pix.tobytes("jpeg", jpg_quality=88))
        os.replace(str(part_path), str(out_path))
        return {"ok": True, "path": str(out_path), "mime": mime}


def main() -> None:
    sess = PdfSession()
    emit({"type": "ready", "installed": fitz is not None})
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            continue
        req_id = req.get("id")
        cmd = str(req.get("cmd") or "")
        if cmd == "shutdown":
            break
        try:
            if cmd == "open":
                res = sess.open(str(req.get("path") or ""), str(req.get("out_dir") or "."))
            elif cmd == "render":
                res = sess.render(int(req.get("index") or 0), int(req.get("width") or 1650))
            elif cmd == "close":
                sess.close()
                res = {"ok": True}
            else:
                res = {"ok": False, "error": f"Bilinmeyen komut: {cmd}"}
        except Exception as exc:
            res = {"ok": False, "error": str(exc)}
        out = {"type": "res", "id": req_id}
        out.update(res)
        emit(out)
    sess.close()


if __name__ == "__main__":
    main()
