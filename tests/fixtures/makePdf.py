# 시험용 PDF (1:100 평면도 A3): python3 tests/fixtures/makePdf.py — 결과 plan.pdf, scan.pdf를 저장소에 넣어 둔다
import io, sys, zlib, struct
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
import os
here = os.path.dirname(os.path.abspath(__file__))
pdfmetrics.registerFont(UnicodeCIDFont('HYGothic-Medium'))
c = canvas.Canvas(os.path.join(here, 'plan.pdf'), pagesize=(420*mm, 297*mm), invariant=1)
c.translate(50*mm, 50*mm)
c.setStrokeColorRGB(1, 0, 0)
c.rect(0, 0, 60*mm, 40*mm)            # 6000 x 4000
c.setStrokeColorRGB(0, 0, 0)
c.circle(30*mm, 20*mm, 5*mm)          # 반지름 500 (베지어)
p = c.beginPath(); p.moveTo(80*mm, 0); p.lineTo(120*mm, 0); p.arcTo(110*mm, 0, 130*mm, 20*mm, -90, 180); p.lineTo(80*mm, 40*mm*0.5); c.drawPath(p)
c.setFillColorRGB(.6, .6, .6); c.rect(0, 60*mm, 40*mm, 2*mm, stroke=0, fill=1)  # 칠한 벽
c.setFillColorRGB(0, 0, 0); c.setFont('HYGothic-Medium', 12); c.drawString(10*mm, 30*mm, '거실')
c.showPage()
c.line(10*mm, 10*mm, 110*mm, 10*mm)
c.showPage(); c.save()
# 스캔본: 그림 한 장
w, h = 200, 100
raw = b''.join(b'\0' + bytes(0 if (x < 4 or y < 4) else 230 for x in range(w)) for y in range(h))
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
open(os.path.join(here, 'scan.png'), 'wb').write(png)
c = canvas.Canvas(os.path.join(here, 'scan.pdf'), pagesize=(200*mm, 100*mm), invariant=1)
c.drawImage(ImageReader(io.BytesIO(png)), 0, 0, 200*mm, 100*mm); c.showPage(); c.save()
