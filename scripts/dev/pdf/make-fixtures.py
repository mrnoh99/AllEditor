#!/usr/bin/env python3
"""Test PDFs for scripts/dev/pdf/*.js: <dir>/PDF/작은.pdf (one page of text) and <dir>/PDF/큰자료.pdf (100 pages of
random pixels, ~200 MB: over the 30 MB line where the app treats a PDF as big — range reads, device pictures,
appended saves, native pages). Usage: python3 make-fixtures.py bigw   (then run the tests from the same folder)."""
import os, sys

def pdf(path, pages):
    """pages: list of (content stream bytes, image bytes or None, image w, image h)"""
    objs = []
    def add(b):
        objs.append(b); return len(objs)
    kids = []
    pages_id = 2  # fixed below
    add(b'')  # 1 catalog placeholder
    add(b'')  # 2 pages placeholder
    font = add(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    for content, img, w, h in pages:
        res = b'/Font << /F1 %d 0 R >>' % font
        if img is not None:
            im = add(b'<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length %d >>\nstream\n' % (w, h, len(img)) + img + b'\nendstream')
            res += b' /XObject << /Im0 %d 0 R >>' % im
        c = add(b'<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream')
        kids.append(add(b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << %s >> /Contents %d 0 R >>' % (res, c)))
    objs[0] = b'<< /Type /Catalog /Pages 2 0 R >>'
    objs[1] = b'<< /Type /Pages /Kids [%s] /Count %d >>' % (b' '.join(b'%d 0 R' % k for k in kids), len(kids))
    out = bytearray(b'%PDF-1.4\n')
    offs = []
    for i, o in enumerate(objs):
        offs.append(len(out)); out += b'%d 0 obj\n' % (i + 1) + o + b'\nendobj\n'
    x = len(out)
    out += b'xref\n0 %d\n0000000000 65535 f\r\n' % (len(objs) + 1) + b''.join(b'%010d 00000 n\r\n' % o for o in offs)
    out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(out)

d = sys.argv[1] if len(sys.argv) > 1 else 'bigw'
pdf(os.path.join(d, 'PDF', '작은.pdf'), [(b'BT /F1 14 Tf 100 700 Td (Hello PDF on iOS) Tj ET', None, 0, 0)])
w, h = 820, 860  # ~2 MB of random pixels per page
pdf(os.path.join(d, 'PDF', '큰자료.pdf'), [(b'q 595 0 0 842 0 0 cm /Im0 Do Q BT /F1 24 Tf 60 780 Td (Page %d) Tj ET' % (i + 1), os.urandom(w * h * 3), w, h) for i in range(100)])
print('made', d)
