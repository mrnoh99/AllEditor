# PDF editor tests (Playwright + mock)

Headless Chromium against the built suite (`node scripts/build-web.mjs` first) with `scripts/dev/mock-office.js`
standing in for the app (office:// endpoints; device page pictures via poppler `pdftoppm`/`pdfinfo`).

```
cd <a scratch folder>
python3 <repo>/scripts/dev/pdf/make-fixtures.py bigw     # bigw/PDF/작은.pdf (1 page) and 큰자료.pdf (100 pages, ~200 MB)
node <repo>/scripts/dev/pdf/t-flip.js bigw 큰자료.pdf
```
Tests write into the PDFs (saves): regenerate the fixtures, or keep a copy, when a result looks odd.
A test that stops at "waiting for locator" usually met the editor's recovery prompt; most tests click 버리기.

| Test | Args | Checks |
|---|---|---|
| `t-flip.js` | `bigw 큰자료.pdf` | big PDF: pages show device pictures while scrolling |
| `t-zoom.js` | `bigw 작은.pdf` | 확대 쓰기: box/pad same proportions, resize, stroke lands where written |
| `t-new.js` | `bigw 작은.pdf` | draw-and-hold shapes (rect 5 pts, ellipse 73), 텍스트 넣기 typed on the page |
| `t-new2.js` | `bigw 작은.pdf 큰자료.pdf` | highlighter → straight line; small picture first; zoomed crop overlay aligned (correlation) |
| `t-tins.js` | `bigw 작은.pdf` | text placed by a Pencil tap (older dialog flow) |
| `t-lasso2.js` | `bigw 작은.pdf` | lasso resize, rotate, recolor, duplicate, copy/paste, saved strokes too |
| `t-warm.js` | (uses `bigw/PDF/큰자료.pdf`) | xref read ahead; first save is an append with ~0 ms index read |
| `t-npages.js` | (uses `bigw`) | native pages messages with a stub `webkit.messageHandlers.aePages`: coordinates, embed/none, stage 3 skip, pinch messages |

| `t-native-ribbon.js` | `<folder> 작은.pdf` | §9 stage 1: ribbon visible over the native screen, mapped ribbon buttons → `cmd` messages, screen state painted on the ribbon |

Full regression of the whole app: `node scripts/dev/check-all.js` (37 scenarios).
