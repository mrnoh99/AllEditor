# HANDOFF-PDF — the PDF on iPad (Apple Pencil, big PDFs, GoodNotes parity)

For an agent continuing this work cold. Read `HANDOFF.md` §0 first (project, rules), then **§0 below**, then §7–§8.
The user writes Korean: **reply in Korean**, short, results first, and say plainly what was verified only in the
Chromium mock and what on a real iPad. Merge to `main` only when the user says so (병합해라 / main에 merge 해라);
never open PRs; after a merge, check CI (~14 min later: ieum-ios, xcode-open, Web app check) with
`gh api "repos/mrnoh99/AllEditor/actions/runs?branch=main&per_page=4"`. Every commit ends with the two trailer lines
(Co-Authored-By / Claude-Session) the session gives. Work on branch `claude/great-curie-4a2rbo`.

## 0. CURRENT DIRECTION AND STATE (2026-11-30, read this first)

**User's decision:** "일반 기능은 GoodNotes와 동일하게, 현재 엔진으로 추가된 기능은 남겨서 쓰는 방식".
- On the iPad a PDF opens as an ordinary **tab** of the app (user: "원래 프로그램의 탭 형식을 유지"), and the tab hosts
  the app's **own native writing screen** (§7): PDFKit pages + PencilKit ink, GoodNotes' bars and menus, laid over the
  tab's area; the web editor's **AI panel stays in a strip on the left** (user: "왼쪽에 AI 윈도우"), toggled by the
  screen's ✨ AI button. Everything GoodNotes does for a PDF belongs in the screen (the queue is §8).
- The 이음오피스 web PDF editor stays for what only it can do — AI (요약 · 번역 · 질문), body-text editing, forms,
  conversion: reached from the native screen's ⋯ › 고급 › 편집기에서 열기 (`home.ts openPath(p, false, true)`).
- §1–§6 describe the **web** PDF path (pen layer, native-page drawing under WebKit, appended saves). It still serves
  the web editor and the iPhone; don't extend it for GoodNotes parity any more — do that in the native screen.

**State at hand-off (updated 2026-11-30, after the dictation / crash fix)**
- main = 692969b (native screen hosted in the PDF tab, AI on the left). Branch `claude/great-curie-4a2rbo` is ahead
  with c70994f (thumbs/title/highlighter), 75c0fc3 (PDF opened from memory — crash fix; one 받아쓰기), 8d75ec4
  (bundles). Not merged: merge only when the user says so.
- Confirmed on the device: opening 3341 pages in ~0.7 s, tabs + AI on the left. Not yet confirmed: quick-save timing
  (`필기 화면 저장 (덧붙이기)`), the crash fix, the native listening box.
- **Next task the user asked for: §9 — put the native screen under the 이음오피스 ribbon (one menu system).** Read §9
  first; the user wanted it written down before work starts ("다른 에이전트가 진행할수 있도록 문서에 먼저 작성해라").
- Ask the user for 진단 정보 after trying: lines `필기 화면 열기: N쪽, … ms`, `필기 화면 저장…`.

## 1. Where things are

| What | File |
|---|---|
| Engine edits (exact find/replace pairs applied to `.upstream-ieum` at build time; never commit `.upstream-ieum`) | `scripts/build-web.mjs` `SOURCE_EDITS` |
| Pencil, pen layer, ribbon tools, lasso, zoom writing, shapes, text in place, native page pictures (JS side) | `shim/runtime/pdf-pencil.ts` |
| Appended (incremental) PDF save, xref cache, read-ahead | `shim/runtime/pdf-append.ts` |
| Big-file (>30 MB) range reads, `devicePageUrl` | `shim/runtime/fs.ts` |
| Pinch zoom (CSS transform while moving, one `__aeZoomTo` at the end) | `shim/runtime/pinch.ts` |
| Diagnostics (설정 › 진단 정보) — `note()` | `shim/runtime/diag.ts` |
| Native live ink (in-progress stroke drawn by UIKit) | `ieumoffice-ios/.../ios/Sources/AllEditorInk.swift` |
| Native page pictures (PDFKit → JPEG, crop, thumbnail) | `ieumoffice-ios/.../ios/Sources/AllEditorPages.swift` |
| office:// endpoints (`AEFiles/pageImage`, `appendFileRaw`, …) | `ieumoffice-ios/apps/mobile/src-tauri/src/office.rs` |
| Native pages view (stage plan §4) | `ieumoffice-ios/.../ios/Sources/AllEditorPagesView.swift`, `shim/runtime/native-pages.ts` |
| Mock of the native side for Playwright | `scripts/dev/mock-office.js` (pageImage via poppler `pdftoppm`) |
| **Native writing screen (§7)** | `ieumoffice-ios/.../ios/Sources/AllEditorPdfNative.swift`; opened by `office.rs` `AEFiles/openPdfNative`, `shim/runtime/native-files.ts openNativePdf`, `shim/home/home.ts openPath`; `fs.ts deviceRef / changedOnDevice` |

(`...` = `apps/mobile/src-tauri/plugins/tauri-plugin-ieum-mobile`.)

Build: `node scripts/build-web.mjs` (≈3 min; writes `www/` and `office/`, commit `office/`). Check: `node scripts/dev/check-all.js`
(37 scenarios). PDF tests: `scripts/dev/pdf/` (README there; `make-fixtures.py` makes the small and the 200 MB test PDFs).

## 2. What exists (all merged to main; native pages stages 1–3 by 8a3a6f8)

- **Pen**: Pencil draws on a canvas pen layer (`.ae-pen-layer`), committed to the document after 10 s idle or any other
  action (`__aeCommitInk`, one undo per stroke); 2/3-finger tap = undo/redo; native live ink (≈8 ms on device);
  smoothing, pressure width, palm rejection, Pencil double tap (eraser) and Pro squeeze (palette).
- **Draw and hold** → line / ellipse / rectangle / triangle / polygon (`recognize()` in pdf-pencil.ts); highlighter → straight line
  (DrawLayer.tsx patch, `__aeRecognize`); native ink layer cleared by message `{clear:true}`.
- **Lasso**: move, resize (corner), rotate (top handle), recolor, copy → tap → paste, duplicate, delete
  (App.tsx `__aeLassoSelect/Move/Transform/Copy/Paste`).
- **Zoom writing** (확대 쓰기): box on the page + pad, uniform scale, resizable, pinch in pad.
- **Text in place**: 텍스트 넣기 / 추가 › 텍스트 상자 → tap → type → 완료 (App.tsx `__aeTextAt`).
- **Ribbon** in GoodNotes order (pen + widths/colors, eraser, highlighter, shapes, lasso, zoom writing, 쓰기 끄기, 추가 ▾).
- **Big PDFs** (>30 MB, `__aeBigDoc`): pdf.js range loading (64 KB chunks); pages drawn by PDFKit as JPEG
  (`__aeNativePage`, ≤1800 px), small 360 px picture first, neighbours prefetched, thumbnails kept (60), canvases released;
  zoomed: on-screen part re-rendered sharp (crop) after the pages stop (`updateDetail`); appended saves (only the change is
  written, xref cached, read ahead ~4 s after open).
- **Measured on device (build 398)**: pen latency ≈8 ms; appended save 260 KB in 521 ms; first page draw 1.2–4.2 s and
  first-save xref read 7.5 s (both addressed later, **not yet re-measured**).

- **Native pages** stages 1–3 (§4): big PDFs drawn by PDFKit in tiles inside WebKit's scroll view; pinch zoomed natively;
  no web pictures for those pages. Device-unverified.

## 3. Known limits

The pages are drawn inside the web view (img/canvas in a WKWebView iframe). Fast flicks and zooms can lag behind
GoodNotes, which draws PDFs natively with tiles. → §4.

## 4. PLAN: native pages (user approved stage 1 on 2026-11-30)

Goal: page pictures, and later scrolling/zoom, done by UIKit/PDFKit like GoodNotes; the web keeps ink, annotations,
text layer, lasso, menus, AI.

- **Stage 1 — native page view under the web content (scrolling stays in the web).**
  WebKit on iOS backs an `overflow:auto` element (`.pdf-scroll`) with a native `UIScrollView` (WKChildScrollView).
  The JS (`native-pages.ts`) sends `aePages` messages: the scroller's rect (top-window CSS px), its scroll size, the doc
  key, and the pages near the viewport in *scroll-content* coordinates. Swift (`AllEditorPagesView.swift`) finds that
  UIScrollView in the web view, inserts a non-interactive container at the back of it, and puts one tiled view
  (CATiledLayer drawing the PDFPage, a thumbnail under it) per listed page. Because the container lives inside the
  scroll view, it scrolls with zero lag and no JS per frame. Native answers `ae-pages` {mode:'embed'|'none', reason}
  to the frames; on 'embed' the JS hides the web page pictures (`html.ae-native-pages .pdf-page.ae-nshown`) and makes
  those pages transparent. If no scroll view matches, mode 'none': the web keeps drawing (nothing breaks).
  Pinch: while `__aePinching()` the native views are scaled with a transform; on release they are re-laid (tiles redraw
  over the thumbnail). Excluded pages (web draws them): unsaved rotation (`data-ae-rot`), form widgets
  (`data-ae-no-native`), night mode. Off switch: `localStorage['alleditor.nativePages']='0'`.
- **Stage 2 — native scrolling/zoom.** Scrolling is native already (the pages live inside WebKit's own UIScrollView, so
  pan and momentum are UIKit's). The pinch: `pinch.ts` posts `{pinch:[k, ox, oy]}` (scale, finger point in the
  scroller's content) on every move; Swift transforms the whole container about that point, matching the editor's CSS
  stretch of its rows. `native-pages.ts` sends no page list while `__aePinching()` (fingers down, then until the editor's
  zoom changed, ≥100 ms, ≤1.5 s); the next page list resets the transform and lays the cells out at the new size (tiles
  redraw over a sharper underlay: PDFKit thumbnail at half screen resolution, ≤1400 px).
- **Stage 3 — no web page pictures for pages the app draws.** `__aeNativeDraws(i)` (native-pages.ts) is true while
  mode is 'embed'; PdfPage then makes no picture (no pdf.js render, no device JPEG, no prefetch), only the text layer
  (`data-ae-skipped="1"`). A mode change fires `ae-native-mode`; PdfPage redraws its visible pages the other way.
  Pages are listed to the app ≥1000 px around the viewport (more than PdfPage's 800 px), so a skipped page is always drawn.

### Status
- **Stages 2 and 3: written, mock-verified (JS side), device unverified** (same build as stage 1 on the device).
  Files: `pinch.ts` (`tellApp`, `__aePinching` until the zoom changed), `native-pages.ts` (`__aeNativeDraws`, no list while
  pinching, `ae-native-mode` event, 1000 px margin), `AllEditorPagesView.swift` (`pinch` message → container transform;
  sharper underlay after a zoom), `build-web.mjs` PdfPage pairs (`aeNativeTick`, `aeSkip`).
- **Stage 1: written, mock-verified (JS side only), device unverified.** Files: `AllEditorPagesView.swift` (new: `AENativePages`,
  `AEPageCell`, `AETiledPageView`, `AEFastTiledLayer`; installed in `AllEditorOfficePlugin.load`), `AllEditorPages.swift`
  (`AEPageDocs.current(key:)`, `aeDrawPage`), `shim/runtime/native-pages.ts` (new; installed in `start.ts` for the pdf app),
  `pinch.ts` (`__aePinching`, true until 450 ms after a pinch), `home.ts` (aePages off on tab change), `pdf-pencil.ts`
  (no crop overlay on natively drawn pages), `build-web.mjs` PdfPage pairs (`data-ae-rot`, `data-ae-no-native`).
- How to check on the iPad (설정 › 진단 정보): `기기 페이지: 기기가 그림` = stage 1 active; `기기 페이지: 웹이 그림 (reason)` =
  fallback (reason from Swift: `no native scroll view for the pages`, `the document is not open on the device yet`, `off`).
- Open questions to settle on the device (each has a fallback or a switch):
  1. Does WebKit give `.pdf-scroll` (inside the PDF iframe) its own UIScrollView? If not → 'none', the web draws (as before).
     Then the alternative is an overlay behind a transparent web view, driven by scroll positions from JS (lags a frame).
  2. Does the gray area between pages stay (it is the scroller's background, expected under our container)?
  3. Is our container always behind WebKit's content (zPosition −1000)? If ink/annotations vanish under pages → this.
  4. Tile drawing speed of scanned pages (each 512 px tile draws the page clipped; PDFKit caches decoded images).
  5. Switch off without a build: in Safari Web Inspector `localStorage.setItem('alleditor.nativePages','0')`.

## 5. Log (newest last)
- 2026-11-30: HANDOFF-PDF written; stage 1 started.
- 2026-11-30: stage 1 code done (see Status). Mock test (Playwright with a stub `webkit.messageHandlers.aePages`): message
  coordinates equal the pages' real positions; a 60 px scroll sends nothing; long scroll / zoom re-send; 'embed' hides the
  web pictures of listed pages, 'none' restores them; check-all 37/37. Swift compiled only by CI (xcode-open on push).
- 2026-11-30: stages 2 and 3 done (see Status). Mock: with 'embed', pages scrolled into view have no img/canvas and keep
  the text layer; a synthetic two-finger pinch sends 10 `pinch` messages and one page list after the editor's zoom
  changed; 'none' brings the web pictures back. check-all 37/37, zoom-writing and page-flip tests pass.
  Next for whoever continues: device results (진단 정보 '기기 페이지'), then the open questions above.
- 2026-11-30: merged to main 8a3a6f8 (stages 2–3; stage 1 was fec425a). CI all green: ieum-ios (full app build, so the
  Swift compiles), xcode-open, Web app check. PDF test scripts and a fixture generator saved in `scripts/dev/pdf/`.

- 2026-11-30, first device log (build 423, iPad): stage 1 **works** (`기기 페이지: 기기가 그림` after one 'no native
  scroll view' miss at open). Seen: page "draws" (now only text layer + annotations check) ~390 ms each; stroke commits
  ~390 ms before the first save and ~30 ms after it; pen input lag up to ~330 ms and stalls up to ~380 ms on some
  strokes; first save 1.5 s (append write 1.4 s). Suspect a fixed ~390 ms per read of the big file through the app
  (the earlier 7.5 s xref read ≈ 20 × 380 ms). Added `큰 파일 조각 읽기 N회: 평균/최대 ms` to 진단 정보 to confirm.
  native-pages.ts now reads only pages near the viewport (IntersectionObserver) and does nothing while the Pencil is down.
- 2026-11-30: user reports fixed (mock-verified): the eraser now picks saved 밑줄/물결 밑줄/취소선 (`__aeFindSavedAt`
  kinds) and `__aeEraseHighlightAt` removes all four text marks; 확대 쓰기 pad shows strokes already in the document
  (the draw layer svg as a picture) and, for natively drawn big PDFs, asks the iPad for the box's part (crop).
  Tests: `scripts/dev/pdf/t-erase-marks.js`, `t-zoom-strokes.js`.
- 2026-11-30, device log (build 428): big-file reads are fast (0–1 ms per 64 KB; one ~390 ms read per 20 = a stall
  that happened to fall on it). The ~0.4 s cost is **main-thread work**: every edit (each stroke put in, page set
  change) re-rendered the editor's 3341 page rows. Fix: App.tsx rows far from the screen are light boxes when the PDF
  has > 150 pages (`!rowVisible && rows.length > 150`); `t-long.js` (400 pages): 398 light rows at open, far pages draw
  on scroll. Also: the crop overlay and native-pages page-count checks no longer walk all pages.
- 2026-11-30, user: after a save failure ("Cannot write file: No such file or directory") saved strokes showed **black**
  and the highlighter blotchy — PDFKit redraws saved markup annotations its own way (our /AP is ignored there; the file
  is correct: /C, /AP, /P ref verified). Fix: PdfPage sends any page with annotations other than Link/Popup to pdf.js
  (`data-ae-no-native`), so native drawing is used only for pages without marks. Save failure: `append_bytes` now
  downloads an iCloud placeholder first (office.rs); the message names the path if the file is gone. Cause unconfirmed
  (likely iCloud let the 200 MB file go after a coordinated replace).
- 2026-11-30, device (build 432): stroke commits 30–74 ms (were 390–480: light rows fixed it); native pages active.
  Screenshots: zoom-writing pad now shows earlier strokes (fixed); at 309 % natively drawn pages were **blurry** and at
  469 % **white** — the CATiledLayer drew no tiles inside WebKit's scroll view (only the underlay thumbnail showed).
  Replaced: `AEPageCell` = thumbnail + `detail` image of the visible part (scroll view bounds ±15/25 %) drawn on a
  background queue at screen scale (≤ 20 MP) 0.15 s after scrolling/zoom stops (KVO on the scroll view's
  contentOffset); timings come back to 진단 정보 as `기기 페이지 선명하게: W×H px, N ms`. Save read-ahead moved to 10 s
  after the first pages (it took 4–7 s alongside them).
- 2026-11-30, user: "확대 쓰기 칸에 부분적으로만 써진다". Cause: the global pointerdown listener (pdf-pencil.ts) flushed
  the waiting pen-layer strokes on every touch outside the page's draw layer — including each new stroke in the pad — so
  earlier strokes left the pad's ink layer and came back only when the drawing-layer picture reloaded. Fix: touches in
  `.ae-zoom-panel, .ae-zoom-box` don't flush. Test `scripts/dev/pdf/t-zoom-write.js` (4 strokes: none put in, all inked).
- 2026-11-30, device (build 437): `기기 페이지 선명하게` works (≈11 ms per screen-size render); pen lag ~9 ms; commits
  mostly 18–106 ms. Screenshots: some natively drawn pages **white**, some **blurry** after paging around. Cause: light
  rows replace a page's element when it is drawn in full; native-pages.ts (and the crop overlay) kept watching the old
  element, so the page was neither drawn by the web (stage 3 skip) nor listed to the app. Fix: every `.pdf-page`
  element is observed as it appears (WeakSet, checked every 400 ms), disconnected ones dropped. Test
  `scripts/dev/pdf/t-npages-long.js` (200-page 200 MB PDF: no page on screen left neither drawn nor listed).
## 6. Next steps (in order)
0. Device check of build ≥ this: stroke commits should drop well under 0.4 s (light rows); saved strokes in colour;
   saves of a 200 MB iCloud PDF keep working (watch for 'Cannot download from iCloud' / 'no longer at').
1. **Device check by the user** (main ≥ 8a3a6f8): open a big PDF, page through, pinch zoom, write, save; send
   설정 › 진단 정보 (+ screenshots if something looks wrong). Look for `기기 페이지: 기기가 그림` and page/save timings.
2. If `웹이 그림 (no native scroll view for the pages)`: WebKit gave the iframe's `.pdf-scroll` no UIScrollView. Plan B:
   container behind the web view (webView non-opaque, page area transparent up the iframe chain), positioned from JS
   scroll messages (`sc.scrollTop/Left` each frame); or make the PDF editor's scrolling element the top document.
3. If pages cover ink/annotations: z-order inside the scroll view (zPosition) — try inserting the container under
   WebKit's content view explicitly, or use the scroll view's layer `insertSublayer(at: 0)`.
4. If the gray between pages turns white/black: the scroller background is drawn in a layer above our container —
   draw the gray natively (container background) and make `.pdf-scroll` transparent while 'embed'.
5. If tiles are slow on scans: lower tile scale while scrolling (`contentScaleFactor` 1 then 2), or cache a per-page
   bitmap at screen size and draw tiles from it.
6. Later (GoodNotes list): handwriting search (Vision), highlighter-only eraser, live stroke transform in the lasso,
   resize after draw-and-hold before lifting, notebook templates.

## 7. 필기 화면 — the PDF in the app's own screen (user, 2026-11-30: "pdf 부분을 완전히 수정해서 good note 방식으로")

Decision: on the iPad a PDF opens in a native screen, not the web editor. The web editor stays for AI / text / forms
(the screen's ⋯ › 편집기에서 열기). The web-side work of §2/§4 still serves the web editor and the iPhone.

- `ieumoffice-ios/.../ios/Sources/AllEditorPdfNative.swift`: `openPdfNative` (plugin method, presented full screen over
  the web view; iOS 16+, else rejected → web), `AEPdfNoteController`:
  - pages: `PDFView` (continuous vertical; ⋯ › 스크롤 방향 가로 = page view controller), `PDFThumbnailView` (▦).
  - ink: one `PKCanvasView` per page via `PDFPageOverlayViewProvider` (`isInMarkupMode`), pencil-only by default (⋯ ›
    펜슬로만 쓰기). Tools in GoodNotes' layout (a second bar): 펜 / 지우개 / 형광펜 / 올가미 + the tool's colors and
    widths (PKInkingTool pen/marker, PKEraserTool vector, PKLassoTool). Undo/redo through the canvas's undo manager.
  - existing Ink annotations of a page are taken into its canvas when the page first shows (`takeInk`, from /InkList
    and /C; width ≥ 8 → marker) and removed from the page in memory; so erase/lasso work on them and PDFKit never
    draws them (it drew AllEditor's saved strokes black). Turned pages keep their annotations.
  - save (⋯ › 저장, 홈, 공유, 편집기, app to background): every drawing → Ink annotations (`writeInk`), `doc.write` to a
    temp file, coordinated replace (`AEPdfNative.replace`), annotations taken off the pages again. Whole-file write:
    time it on the device (진단 정보 `필기 화면 저장: N획, 쓰기 … ms`).
  - ⋯ menu (GoodNotes' 더 보기): 페이지 N — 복사, 회전 (writes that page's ink back as annotations first), 페이지로
    이동, 지우기; 설정 — 스크롤 방향, 펜슬로만 쓰기; 문서 — 저장, 편집기에서 열기. Top bar: ‹ 홈, ▦, 공유, title
    (same menu), ↶ ↷, 페이지 추가 (blank page after the current one), 쓰기 끄기, ⋯.
- `office.rs` `AEFiles/openPdfNative?path&dir&title` (downloads an iCloud placeholder first).
- `shim/home/home.ts` `openPath`: a PDF on the iPad (not phone, `alleditor.nativePdf` ≠ '0', no web tab of it open)
  → `openNativePdf` (native-files.ts); messages back: `ae-native-pdf` {action: closed|editor, size} → `changedOnDevice`
  (fs.ts: drops the page's memfs copy, new size) and, for editor, `openPath(p, false, true)` (web); `ae-native-note` →
  진단 정보.
- Added (user chose option 2, 2026-11-30: move what is used often into the native screen, keep the web editor deep in
  the menu for AI / body text / forms / conversion — ⋯ › 고급 › 편집기에서 열기):
  🔍 search (`isFindInteractionEnabled`, system find bar); 🔖 bookmark this page + the outline (two levels) to go to;
  tools 글자 선택 (finger/Pencil selects text; 형광펜 · 밑줄 · 취소선 · 복사 → Highlight/Underline/StrikeOut annotations
  by line) and 글상자 (tap → text → FreeText in the pen color); tap on a non-ink mark → 지우기; ⋯ › 페이지: 앞으로/뒤로
  옮기기, 다른 PDF 가져오기 (after this page, document picker).
- Not done yet: templates, zoom writing, shapes, signatures; rotated-page ink; incremental save (PDFKit rewrites the
  whole file).
- Status: written; **Swift unverified until CI builds it and the user tries it on the iPad**.

## 8. Next work queue for the native screen (user's order, 2026-11-30) — GoodNotes' general functions

All in `AllEditorPdfNative.swift` unless noted; keep the GoodNotes layout (top bar, tool bar, ⋯ 더 보기 menu).
1. **Pencil double tap → eraser and back; 2-finger tap undo, 3-finger tap redo.** `UIPencilInteraction` on the
   controller's view (`pencilInteractionDidTap` → toggle `.eraser` / last tool; respect
   `UIPencilInteraction.preferredTapAction`). Tap recognizers on `pdfView` (`numberOfTouchesRequired` 2 / 3,
   `cancelsTouchesInView = false`) → `undoTapped` / `redoTapped`. (Today `AllEditorDialogs.swift aeInstallPencilTap`
   posts the tap to the web only.)
2. **Shapes (draw and hold).** On `canvasViewDidEndUsingTool`, or better a hold timer while the stroke is drawn
   (PKCanvasView gives no live points: use a `UILongPressGestureRecognizer` with `allowedTouchTypes` pencil, or
   check the last stroke when the tool ends and the Pencil stood still ≥0.5 s): recognise like
   `shim/runtime/pdf-pencil.ts recognize()` (line / ellipse / rectangle / triangle / polygon — port that function), then
   replace the last `PKStroke` with one whose `PKStrokePath` follows the shape. Also a 도형 tool button.
3. **확대 쓰기 (zoom window).** A movable, resizable box on the page + a bottom pad (a `PKCanvasView` at the box's
   scale); strokes in the pad are scaled into the page canvas (`PKDrawing.transformed(using:)` and append). The web
   version's behaviour to copy: `pdf-pencil.ts` "확대 쓰기" block (uniform scale, corner resize, −/+, auto advance).
4. **Page templates on 페이지 추가**: a menu (빈 종이 / 줄 / 모눈 / 점) → draw the paper into the new page: create the
   blank `PDFPage`, then a PDF of one page from `shim/runtime/notebook-paper.ts paperOps` (port the ops to Swift or
   render with `UIGraphicsPDFRenderer`) and insert that page instead.
5. **Image insert** (photo picker → a stamp annotation with the image, movable) and **laser pointer** (a temporary
   fading stroke layer, not saved).
6. **Document tabs**: the native screen covers the web tabs; add a tab strip of open PDFs (keep several
   `PDFDocument`s, switch the view's document), or close to home to switch.
7. Later: handwriting search (Vision on page canvases), templates for whole notebooks, signatures, rotated-page ink
   (convert with the page's rotation), incremental save in Swift (write only new objects + xref, like
   `pdf-append.ts`) if the whole-file write is too slow on the device.

Device checklist for each step: open a 200 MB PDF and a small one; page through; pinch 100→400 %; write with the
Pencil (finger must scroll); erase / lasso old strokes; save (홈) and reopen in the screen and in 편집기 (strokes in
colour in both); 진단 정보 timings.
- 2026-11-30, device (build 444): native screen opens a 3341-page PDF in 0.7 s; save of 107 strokes took **11 s**
  (PDFKit whole-file write); user: strokes not sharp. Fixes: (1) **quick save** — with only ink changed, the screen
  sends the changed pages' strokes (PDF space) to the home page (`callAsyncJavaScript` → `home.ts __aeNativeSaveInk` →
  `pdf-append.ts __aeAppendInk`), which replaces those pages' Ink annotations (`buildAppend(..., dropInkOn)`) and
  appends the update (`appendFileRaw`); anything else (pages, bookmarks, text marks/boxes: `structural`) still uses
  the whole write. Test `scripts/dev/pdf/t-native-ink-save.js` (2 Ink → 4, +2.8 KB, renders). (2) **sharp ink** — each
  page canvas's contentScaleFactor follows the PDFView zoom (`sharpen`, ≤48 MP per page) on `PDFViewScaleChanged`.
  Device-unverified.
- 2026-11-30, user: mic missing in the top row (bookmark → right side, 🎤 in its place); keep the app's tabs and open
  the AI on the left. Done:
  - `shim/runtime/native-host.ts` (pdf frame): unless `?web=1` (or phone / `alleditor.nativePdf`='0'), the frame
    hides the editor's ribbon and page area (`html.ae-native-host`), keeps `.ai-dock`, calls `openNativePdf(rel,
    title, dir, id)` (id = the document path) and sends `aeNativePdf` {place, id, rect (right of the AI dock), visible}
    every change, {close} on pagehide. It obeys {type:'ae-native-pdf', id, action}: ai (`__aeSetAiOpen`, App.tsx
    pair), editor (reload with ?web=1), saved (size). native-pages.ts stays off in a hosted frame.
  - Swift: `openPdfNative` with `embedded` adds the controller as a child over the web view (`AEPdfNative.hosts[id]`),
    `AENativePdfHandler` places/hides it and closes it (saving first). Top row: ‹ (home tab) ▦ 🔍 ⇪ 🎤 ✨AI … ↶ ↷ 🔖 ⊕
    ✎̸ ⋯. 🎤 = `AEDictation` with a native listener: the words go into a text box (where 글상자 last tapped, else the
    page middle; the next one under it). Quick save now `__aeNativeSaveInk(rel, dir, id, size, pages)`.
  - home.ts no longer opens PDFs full screen; it only provides `__aeNativeSaveInk` and activates home on 'home'.
  - mock: `AEFiles/openPdfNative` answers ok; test `scripts/dev/pdf/t-native-host.js` (rect 360→34 with AI
    toggle, editor reload). Swift unverified until CI (merge) and the device.
- 2026-11-30, user on the native screen (build ≥ 444): "이전에 비해서는 매우 빨라졌고 화면의 혼란도 없다" — the
  native direction confirmed on the device.
- 2026-11-30, device screenshot (main 692969b): tab + AI on the left + native screen work. Fixed: the folded
  PDFThumbnailView (width 0) drew its page column beside itself over the AI panel → hidden while folded, clipped; the
  long title wrapped over the page number → one line, middle-truncated, page number as subtitle; highlighter strokes
  came out dark olive (PencilKit's marker blends with what is under it, and the canvas layer is clear) → the
  highlighter is a see-through pen (alpha 0.4); saved as a highlighter (alpha < 1 → marker on save / quick save).
- 2026-11-30, device: crash EXC_BAD_ACCESS (address 0x0) on the main thread in CoreGraphics
  `pdf_object_scanner_read…` (Xcode, build after 692969b). Cause (most likely): the native screen opened the PDF with
  `PDFDocument(url:)`, which reads the file lazily while drawing, and the saves (quick append by the web side, the
  full coordinated replace, iCloud updates) change that file under it. Fix: `openPdfNative` reads the file into
  memory (`Data(contentsOf:)` → `PDFDocument(data:)`); files over 400 MB stay on the URL. The AVAudioSession
  "can lead to UI unresponsiveness" lines in the same log are warnings only.
- 2026-11-30, dictation: two mics (the app's 받아쓰기 and the screen's 🎤) and the app's listening box hidden under
  the native screen. Now one mic: the screen's 🎤 is gone; the app's 받아쓰기 on a hosted PDF tab posts
  `ae-native-dictate` to the tab's frame → native-host.ts → `{action:'dictate'}` → `toggleListening()`; the screen
  shows its own listening box (bottom centre, 취소 / 완료 · 넣기) and the words become a text box. Recognition
  errors with a native listener now end the native box (they used to go to the web page only).
  Test: `t-native-host.js bigw 작은.pdf` → `dictate sent: true | web box: false`.

## 9. PLAN: the native screen under the 이음오피스 ribbon (user, 2026-11-30: "새로 만든 pdf 화면시스템을 이전 메뉴시스템에 integrate 할수는 없나?")

Not started. Agreed in chat (the user asked for this document before any code): keep the 이음오피스 PDF editor's
ribbon visible in the PDF tab (same look as the docs/sheets/slides/hwp tabs), lay the native writing screen
(`AEPdfNoteController`) under it instead of over the whole tab, and make the ribbon drive the screen. The AI panel
stays on the left. What only the web engine can do keeps running in the web engine, and the screen re-reads the file
afterwards. GoodNotes-style speed and ink stay native.

### 9.1 Where things are today
- `shim/runtime/native-host.ts` — CSS `html.ae-native-host .app > :not(.app-main), .app-content { display:none }`
  hides the ribbon (`.ribbon-tabs`, `.ribbon-band` > `.ribbon-body`, the quick-access row `.qa-btn`) and the pages;
  `place()` sends `{action:'place', id, rect, visible}` each frame, rect = `.app-main` minus the `.ai-dock` strip.
  Messages from Swift: `{type:'ae-native-pdf', action:'ai'|'editor'|'home'|'saved', id, size}`; from home.ts:
  `ae-native-dictate`.
- Ribbon source (read-only reference, build-time copy): `.upstream-ieum/apps/pdf/src/renderer/App.tsx`.
  - `RIBBON_TABS` (line ~623): `home`, `annotate`, `edit`, `page`, `view` + contextual `fillForm`, `formDesign`.
  - Sections: `ribbonTab === 'home'` (~11297), `'annotate'` (~11499), `'edit'` (~11682), `'fillForm'` (~11757),
    `'formDesign'` (~11898), `'page'` (~12039), `'view'` (~12324).
  - Labels are i18n keys (`t('deletePage')`, …); AllEditor's own ribbon additions (펜 ▾, 형광펜, 지우개, 올가미, 페이지
    추가, 가져오기, 책갈피) come from `shim/runtime/pdf-pencil.ts` and the App.tsx pairs in `scripts/build-web.mjs`.
  - Collapse: `useRibbonCollapse('genoffice-pdf-ribbon-collapsed')` (the ribbon can already fold to its tab row).
- Swift: `AllEditorPdfNative.swift` — `AENativePdfHandler` (place/close/dictate), `AEPdfNoteController` (tools enum
  `pen, eraser, marker, lasso, select, text`, `markSelection`, `movePage`, `importPdf`, `addBookmark`, `save`,
  `quickSave`/`fullSave`, top row + tool row + `moreMenu`).
- Engine rule: never change the engine packages; changes to App.tsx go through `scripts/build-web.mjs` pairs only.

### 9.2 Design
1. **Show the ribbon.** native-host.ts CSS: hide only `.app-content` (the web pages), keep `.ribbon-tabs`,
   `.ribbon-band`, quick-access row. `place()` already measures `.app-main`, so the rect moves below the ribbon by
   itself; re-check the rect when the ribbon folds/unfolds (the rAF loop covers it).
2. **Slim the native bars.** New Swift flag `ribbonHosted` (set from openPdfNative args `ribbon: true`, sent by
   native-host.ts): hide the tool row (tools/colors/widths come from the ribbon) and the parts of the top row the
   ribbon repeats (AI, share, bookmark, ⋯ page items); keep ▦ pages, page number, ↶ ↷, 쓰기 끄기. Without the flag
   (older web bundle) the screen looks as today.
3. **Ribbon → screen messages.** In native-host.ts, one capture-phase `click` listener on `.ribbon-band` and the
   quick-access row. Identify a button by its i18n key, not by its text: add `data-ae-cmd="<key>"` to the buttons we
   map, through build-web.mjs pairs on the button JSX (or, if a pair is too fragile, match `textContent` against the
   loaded locale's string for the key — keep that table in one place). Mapped → `preventDefault()` +
   `stopPropagation()` and `handler().postMessage({action:'cmd', id, cmd, arg})`. Unmapped → let the web editor run
   it (9.4).
   Swift `AENativePdfHandler` case `"cmd"` → `vc.ribbon(cmd, arg)`; the controller reports its state back
   (`{type:'ae-native-pdf', action:'state', tool, color, width, page, pages, canUndo, canRedo}`) so native-host can mark
   the ribbon's active tool / color (toggle a class `ae-on` on the mapped buttons).
4. **First commands to map (stage 1)** — the ones GoodNotes users touch all the time:
   | Ribbon (tab › button) | Native |
   |---|---|
   | 주석 › 펜 ▾ (color list, width) | `tool = .pen`, `penColor`, `penWidth` |
   | 주석 › 형광펜 | `tool = .marker` (see-through pen, alpha 0.4) |
   | 주석 › 지우개 / 올가미 | `.eraser` / `.lasso` |
   | 주석 › 밑줄 · 물결 · 취소선 · 텍스트 형광펜 | `.select` + `markSelection(kind)` |
   | 주석 › 텍스트 넣기 / 글상자 | `.text` |
   | 홈 › 저장, 빠른 실행 저장 | `save()` |
   | 빠른 실행 ↶ ↷ | canvas undo/redo |
5. **Stage 2** — 페이지 탭: 빈 페이지 넣기 (`insertBlankPage`; later templates §8.4), 삭제, 왼쪽/오른쪽 회전, 순서
   (앞/뒤), 다른 PDF 넣기 (`importPdf`); 보기 탭: 쪽 맞춤/너비 맞춤 (`pdfView.autoScales`, scaleFactor), 스크롤 방향,
   쪽 목록 (▦); 책갈피 (`addBookmark`), 찾기 (`pdfView.findInteraction.presentFindNavigator`).
   Page-structure commands set `structural = true` (full save path), as the ⋯ menu does now.

### 9.3 Commands that stay in the web engine
AI (요약, 핵심, 읽기, 번역, 노트 정리, 검토 요약, 질문 창), 변환 (Word/Markdown/EPUB), 본문 고치기 (edit 탭), 양식
채우기/만들기, 서명·인증서 서명, 가리기(redact), 보호, 워터마크, 도장, 링크·그림 편집, 베이츠, 나누기/합치기/줄이기,
인쇄, 속성. Leave these unmapped: the click runs in the (hidden-page) web editor, which already has the document
loaded (it does today, ~38 MB read). Its dialogs show over the tab — check each dialog is above the native view
(the native view is a UIView over the WKWebView; a web dialog under `.app-content` would be hidden behind it →
while a web dialog/popover is open, native-host sends `visible:false` or shrinks the rect; detect open dialogs with
a MutationObserver on `[role=dialog], .modal, .popover` in the frame).

### 9.4 Keeping the two in step (the hard part)
- **Before a web command:** the screen's unsaved ink must be in the file, and the web editor must read that file.
  native-host: on an unmapped ribbon click, if the screen is dirty, first `postMessage({action:'flush'})` → Swift
  `save()` → `{action:'saved', size}` → `changedOnDevice` (exists) → reload the web document (the editor has a disk
  change banner `diskReload`; find the reload function in App.tsx and expose it as `__aeReloadDoc` with a pair), then
  replay the click (`btn.click()` with a flag so the listener lets it through).
- **After a web command that changed the file** (the editor saved: watch `__aeDocSaved`/the save path the web uses,
  or poll `fs` size via `changedOnDevice` hooks): `handler().postMessage({action:'reload', id})` → Swift reloads the
  `PDFDocument` from the file (in memory, as openPdfNative does), keeps the page index and zoom, clears `canvases`,
  `drawings`, `taken`, re-takes ink per page as pages show. Unsaved web edits: let the web editor save first (its own
  autosave/저장), then reload.
- Web commands that only read (AI 요약/질문, 변환, 인쇄) need the flush but no reload.
- A web edit and native ink at the same time is not allowed: while a web command's dialog is open the native view is
  hidden (9.3), so the user cannot write in between.

### 9.0 STATUS (2026-11-30, session after the 11-30 hand-off)
- **Stage 1 written and mock-verified; Swift unverified until CI/device.**
  - `native-host.ts`: the ribbon stays (CSS keeps `.ribbon`, hides only `.app-content`); `.app-main` is `flex:1` so the screen's
    rect starts under the ribbon (test: rect.top = `.app-main` top); the pen's widths/colors strip is always shown, the ▾ carets
    hidden; `{action:'ribbon', on:true}` sent once the screen opened; `mapRibbon()` maps a click to a command, a capture listener
    on **window** (pdf-pencil.ts's own window-capture 텍스트 넣기 handler stands down while `__aeNativeHosted`) posts
    `{action:'cmd', id, cmd, …}` and stops the click; `{type:'ae-native-pdf', action:'state', …}` from Swift is painted on the
    ribbon (`paintRibbon`; pdf-pencil.ts `placeRibbon` calls `__aeNativePaint` last so the screen's state wins).
  - Mapped: 펜 / 지우개 / 올가미 / 쓰기 끄기 (`.ae-rb-*`), pen widths + colors (`.ae-q-width` `.ae-q-color`), 형광펜
    (`.rb-highlight-main`) and 밑줄 · 물결 · 취소선 (`data-ae-mark`), 텍스트 넣기 (`data-ae-cmd="text"`, build-web.mjs pair),
    quick-access 저장 · 실행 취소 · 다시 실행 (`.ribbon-tabs > .qa-btn` #0–2; they are `disabled` while the hidden web document
    is unchanged, so the rAF loop enables them).
  - Swift (`AllEditorPdfNative.swift`): `AENativePdfHandler` cases `ribbon` → `setRibbonHosted` (second bar and ✨ hidden,
    `toolsHeight` 0) and `cmd` → `ribbon(cmd, m)` (tool / text / stop / color / width / mark / save / undo / redo);
    `reportState()` posts tool, writing, color, width (1·2·4), page, canUndo/canRedo, dirty after tool changes, page changes,
    strokes, undo/redo and saves. Marks (PDFKit has no squiggly subtype: 물결 밑줄 is a red underline): with text selected they mark it, else the highlighter becomes the pen and the others
    switch to 글자 선택.
  - Test: `scripts/dev/pdf/t-native-ribbon.js` (24 checks, all pass); `t-native-host.js` updated (ribbon visible);
    `check-all.js` 36/37 here — the one miss ("라이선스 전문 보기", 404) is the rhwp license text that only exists after
    `npm run studio -w @genoffice/hwp` built the studio in `.upstream-ieum` (environment, not this change).
- **Stage 2 (written, mock-verified; Swift unverified):** the page and view tabs. build-web.mjs pair exposes the editor's `t` as
  `__aeT`; `mapRibbon` tells a `.ribbon-body button` by label (`data-tip` / text equals `__aeT(key)`): rotateLeft/Right → `rotate`
  {deg}, rotateAllPages → `rotateAll`, deletePage, insertBlankPage → `addPage`, insertPdf → `importPdf`, zoomIn/Out → `zoom` {by},
  fitWidth/fitPage → `fit` {mode}, search → `find`. The editor disables these while its own (hidden) pages show nothing, so the
  rAF loop re-enables every mapped `.ribbon-body button[disabled]`. Swift `ribbon()` runs them with the ⋯ menu's own functions
  (`rotate`, `deletePage` with its confirm, `addPageTapped`, `importPdf`, `searchTapped`, `pdfView.zoomIn/Out`, fit page by
  `scaleFactor`, fit width = `autoScales`). Hosted top row: ‹ home, 🔍, ✨ AI and the writing-off button are hidden
  (`ribbonRedundant`); ▦ pages, ⇪ share, ↶ ↷, 🔖, ➕ and ⋯ stay (the ribbon has no equivalent).
  Test: `t-native-ribbon.js` (page/view checks added, all pass).
- **Stage 3 (written, mock-verified for the JS side; Swift unverified):** commands only the web engine does (AI, convert, edit
  text, forms, watermark, split/merge, … = any unmapped `.ribbon-body button`).
  - JS (`native-host.ts`): the click is stopped, `{action:'flush'}` goes to Swift, Swift saves (`flushForWeb` → `save`) and answers
    `{type:'ae-native-pdf', action:'flushed', ok}`; if the screen saved since the editor read the file (`webStale`, set by
    'saved') or had unsaved work, the editor re-reads it (`__aeReloadDoc` = the editor's `reloadFromDisk`, build-web.mjs pair),
    then the click is replayed (`bypass` flag). Failed flush → the command is not run. ~2.5 s after the click (and when a web
    dialog closes: MutationObserver on `.pdf-modal-mask` / `[role=dialog]`) the editor saves what the command changed
    (`__aeSaveDoc` = `save(true)`, a no-op when nothing changed). While a web dialog shows, the screen is hidden (`visible:false`).
  - Swift: a 1.5 s timer (`startWatching`, started with the ribbon, stopped in `removeHosted`) compares the file's size and
    modification date with its own last write (`stamp`, updated after quick/full saves); an outside change while the screen is
    clean → `reloadDocument()` (reads the file into memory, keeps page and zoom, drops canvases/drawings/taken, diagnostic line
    `필기 화면 다시 읽기: N쪽, … ms`). `doc` is now `var`. An outside change while the screen has unsaved work is ignored until
    it saves (its next save overwrites the web command's change — rare, the flush runs first).
  - Test: `t-native-ribbon.js` (flush before the click, no click before the answer, editor re-read, click replayed, editor
    save afterwards, failed flush → not run).
- **Device checklist for §9 (nothing tried on the iPad yet):** each mapped button changes the screen; the ribbon's active tool follows
  Pencil double tap and the screen's own changes; AI 요약 after writing sees the new strokes; 워터마크 / 회전 (web) → the screen shows
  it after the reload; a 3341-page file's reload time; web dialogs appear above (the screen is hidden while they show); ✨ is
  hidden (the ribbon's AI buttons open the left AI panel).
- **Not done:** the ribbon ▾ menus (pen color list, eraser size) are web-only and hidden while hosted; 책갈피 / 스크롤 방향 / 두 페이지
  stay in the ⋯ menu; web-side dirty edits are saved by autosave only (the ribbon's 저장 is the screen's).

### 9.5 Stages and checks
1. Ribbon visible + bars slimmed + stage-1 commands + state echo. Test: extend `scripts/dev/pdf/t-native-host.js`
   (stub handler logs `cmd` messages; click 펜/형광펜/지우개/저장 → expected `cmd`; rect top = ribbon bottom; fold the
   ribbon → rect grows). `node scripts/dev/check-all.js` stays 37/37.
2. Stage-2 commands (page / view tabs). Same test style.
3. Web commands with flush → replay and reload (9.4). Test with the mock: an unmapped button (e.g. 회전 in web-only
   mode or 워터마크) posts `flush`, then the click runs, then `reload` is posted after the web save.
4. Device checklist: every mapped button changes the screen; the ribbon's active tool follows Pencil double tap /
   native changes; AI 요약 after writing sees the new strokes; 워터마크 → the screen shows it after reload; big file
   (3341 pages) reload time (`필기 화면 다시 읽기: … ms` — add this 진단 line).
- Keep `alleditor.nativePdf = '0'` (web only) and `?web=1` (편집기에서 열기) working.
- Update §0 and the log (§5/§7) at each stage; commit to the branch; merge only when the user says so.

