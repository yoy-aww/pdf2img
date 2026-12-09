#!/usr/bin/env python3
"""
PDF -> Image renderer (PyMuPDF).

Protocol (all via stdin/stdout as JSON, one-line):
  stdin (single JSON line):
    {"pdfPath": "/abs/path/in.pdf",
     "outDir": "/abs/path/out",
     "format": "png" | "jpeg",
     "dpi": 150,
     "jpegQuality": 90,
     "pageStart": 1,          # 1-based inclusive; null = first
     "pageEnd": null}         # 1-based inclusive; null = last

  stdout (single JSON line on success, or {"error": "..."}):
    {"ok": true, "files": ["p0001.png", ...], "pageCount": 12, "bytes": 3456}

Exit code:
  0 = success
  1 = runtime error (see stdout.error)
  2 = bad input
"""
import sys
import os
import json
import traceback

def fail(msg: str, code: int = 1):
    sys.stdout.write(json.dumps({"ok": False, "error": str(msg)}) + "\n")
    sys.stdout.flush()
    sys.exit(code)

def main():
    try:
        import fitz  # PyMuPDF
    except ImportError as e:
        fail(f"PyMuPDF not installed: {e}")

    try:
        line = sys.stdin.readline()
        if not line.strip():
            fail("empty stdin", 2)
        req = json.loads(line)
    except json.JSONDecodeError as e:
        fail(f"bad JSON: {e}", 2)

    pdf_path = req.get("pdfPath")
    out_dir = req.get("outDir")
    fmt = (req.get("format") or "png").lower()
    dpi = int(req.get("dpi") or 150)
    q = int(req.get("jpegQuality") or 90)
    p_start = req.get("pageStart")
    p_end = req.get("pageEnd")

    if not pdf_path or not os.path.isfile(pdf_path):
        fail(f"pdf not found: {pdf_path}", 2)
    if not out_dir:
        fail("outDir missing", 2)
    if fmt not in ("png", "jpeg", "jpg"):
        fail(f"unsupported format: {fmt}", 2)
    if not (72 <= dpi <= 600):
        fail(f"dpi out of range: {dpi}", 2)

    os.makedirs(out_dir, exist_ok=True)

    # magic number sanity check
    try:
        with open(pdf_path, "rb") as f:
            head = f.read(5)
        if head != b"%PDF-":
            fail(f"not a PDF (bad magic: {head!r})")
    except OSError as e:
        fail(f"cannot read pdf: {e}")

    try:
        doc = fitz.open(pdf_path)
    except Exception as e:
        fail(f"cannot open pdf: {e}")

    try:
        needs_pass = doc.needs_pass
        if needs_pass:
            fail("encrypted PDF not supported")

        total = doc.page_count
        if total == 0:
            fail("empty PDF")

        s = int(p_start) if p_start else 1
        e_ = int(p_end) if p_end else total
        s = max(1, min(s, total))
        e_ = max(s, min(e_, total))

        ext = "jpg" if fmt in ("jpeg", "jpg") else "png"
        zoom = dpi / 72.0
        mat = fitz.Matrix(zoom, zoom)

        files = []
        total_bytes = 0
        for i in range(s - 1, e_):
            page = doc.load_page(i)
            # 关闭 alpha —— PDF 本身不透明，保留 alpha 会让白底变透明黑底
            pix = page.get_pixmap(matrix=mat, alpha=False)
            name = f"p{i+1:04d}.{ext}"
            path = os.path.join(out_dir, name)
            if fmt == "png":
                pix.save(path)
            else:
                # JPEG via PIL — PyMuPDF 2.x has no direct JPEG writer
                import io
                try:
                    img = pix.pil_image()
                except TypeError:
                    # older PyMuPDF 1.x signature
                    img = pix.pil_image(alpha=False)
                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=q, optimize=True)
                with open(path, "wb") as f:
                    f.write(buf.getvalue())
            files.append(name)
            total_bytes += os.path.getsize(path)

        result = {
            "ok": True,
            "files": files,
            "pageCount": e_ - s + 1,
            "totalPages": total,
            "bytes": total_bytes,
            "dpi": dpi,
            "format": "png" if ext == "png" else "jpeg",
        }
        sys.stdout.write(json.dumps(result) + "\n")
        sys.stdout.flush()
    except Exception as ex:
        traceback.print_exc(file=sys.stderr)
        fail(f"render failed: {ex}")
    finally:
        try:
            doc.close()
        except Exception:
            pass

if __name__ == "__main__":
    main()