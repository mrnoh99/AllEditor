// Builds the upstream office renderers (이음오피스 / IeumOffice, itself based on GenOffice) as plain web apps and
// assembles www/ (the office suite of the iOS apps).
//   UPSTREAM_DIR=/path/to/ieumoffice node scripts/build-web.mjs   (skip cloning)
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { bundleRuntime } from './runtime-bundle.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = 'https://github.com/pblsketch/ieumoffice' // 이음오피스 (박준일), Apache-2.0 — same pin as ieumoffice-ios/
const PINNED = 'c2013b5fddde6c0fb5591a2a37729618a23074b1' // 2026-11-28 (was ad22c056a, 2026-11-25)
const upstream = process.env.UPSTREAM_DIR ?? join(root, '.upstream-ieum')
const APPS = (process.env.APPS ?? 'docs,slides,sheets,pdf,hwp').split(',') // renderer apps to bundle
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' })

if (!existsSync(join(upstream, 'package.json'))) {
  run('git', ['clone', REPO, upstream], root)
  run('git', ['checkout', PINNED], upstream)
}
if (!existsSync(join(upstream, 'node_modules'))) {
  run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], upstream)
}

/**
 * AllEditor source edits on the 이음오피스 checkout, applied to pristine files (git checkout first, so a re-run
 * never stacks them). Every edit must apply.
 *  - font pickers: the iPad's own fonts and the bundled free Korean fonts (fonts/, shim/runtime/fonts.ts)
 *  - template fonts: loaded from the bundled folder instead of the desktop shell's genoffice-docx-media:// scheme
 */
const SOURCE_EDITS = {
  'apps/hwp/src/renderer/App.tsx': [
    // Save (the button, the menu, the home's "save before closing?") writes the document even when it was not edited:
    // an imported .hwp becomes .hwpx, and the user sees it saved
    ["        const dirty =\n          mode === 'saveAs' ||\n",
     "        if ((mode as string) === 'aeImport') mode = 'save'\n        const dirty =\n          mode === 'saveAs' || mode === 'save' ||\n"],
  ],
  'apps/hwp/src/main/hwp-main.ts': [
    // a .hwp picked from outside AllEditor is a copy to edit: its first save is the .hwpx beside it (shim/runtime/start.ts)
    ['      if (mode !== \'saveAs\' && !saveAsHwpx && current && currentFormat) {\n        target = current\n',
     '      if (mode !== \'saveAs\' && !saveAsHwpx && current && currentFormat) {\n        const aeT = (globalThis as any).__aeImportTarget?.(current, mode === \'aeAuto\')\n        if (aeT === \'\') {\n          settleSave(wcId, false)\n          return { ok: true, canceled: true }\n        }\n        target = aeT ?? current\n'],
    // the .hwpx retry of a .hwp the engine could not write (save-flow.ts) answers the same Save: its abort settles nothing
    ['  ipcMain.on(HWP_CHANNELS.abortSave, (e) => {\n    pendingSaveByWc.delete(e.sender.id)\n    settleSave(e.sender.id, false)\n',
     '  ipcMain.on(HWP_CHANNELS.abortSave, (e) => {\n    pendingSaveByWc.delete(e.sender.id)\n    if ((globalThis as any).__aeForceHwpx === true) return\n    settleSave(e.sender.id, false)\n'],
  ],
  'apps/pdf/src/main/pdf-main.ts': [
    ["  savePdfToPath,\n",
     "  savePdfToPath,\n  aeAppendSave,\n"],
    ["            : savePdfToPath(path, target, request),",
     "            : // [AllEditor] a big PDF's annotations go at the end of the file (shim/runtime/pdf-append.ts)\n              (target === path ? aeAppendSave(path, request) : Promise.resolve(false)).then((appended) =>\n                appended ? { skippedTextEdits: [], skippedTextInserts: [], skippedImageEdits: [] } : savePdfToPath(path, target, request)),"],
    ["  const state = await recordDiskState(path, read)",
     "  // [AllEditor] a big PDF read in slices is not read whole again for its hash: its record is its size and time\n  const state = await recordDiskState(path, read ?? ((globalThis as any).__aeBigDoc?.(path) ? `ae-big-${Date.now()}` : undefined))"],
    // a big PDF (over 30 MB, read from the device in slices, shim/runtime/fs.ts) is not parsed whole by pdf-lib on
    // opening, which took several times its size in memory (a 200 MB scan did not open on an iPhone): its saved
    // static form fills, AI highlight categories and signature list are left out
    ["    return readAnnotSubjects(await viewDocumentBytes(e.sender.id, path))\n",
     "    if ((globalThis as any).__aeBigDoc?.(path)) return []\n    return readAnnotSubjects(await viewDocumentBytes(e.sender.id, path))\n"],
    ["    return readStaticFormFills(await viewDocumentBytes(e.sender.id, path))\n",
     "    if ((globalThis as any).__aeBigDoc?.(path)) return []\n    return readStaticFormFills(await viewDocumentBytes(e.sender.id, path))\n"],
    ["        return await readPdfSignatures(await viewDocumentBytes(e.sender.id, path))\n",
     "        if ((globalThis as any).__aeBigDoc?.(path)) return []\n        return await readPdfSignatures(await viewDocumentBytes(e.sender.id, path))\n"],
  ],
  // the Pencil highlighter: a wide see-through pen stroke, kept see-through in the file
  'apps/pdf/src/renderer/DrawLayer.tsx': [
    ["  const onPointerUp = () => {\n",
     "  // [AllEditor] strokes held until the Pencil rests (above), committed through the latest onCommit\n  const [aeHeld, setAeHeld] = useState<DrawingInput[]>([])\n  const aeCommitRef = useRef(onCommit)\n  aeCommitRef.current = onCommit\n\n  const onPointerUp = () => {\n"],
    ["        {live && drawingShape(live, geom, scale)}\n",
     "        {aeHeld.map((d, i) => (\n          <g key={`ae-held-${i}`}>{drawingShape(d, geom, scale)}</g>\n        ))}\n        {live && drawingShape(live, geom, scale)}\n"],
    ["    const pending = live\n    startRef.current = null\n",
     "    const pending = aeFinish(live, inkRef.current)\n    startRef.current = null\n"],
    ["export type DrawTool =\n",
     "// [AllEditor] the highlighter (shim/runtime/pdf-pencil.ts sets __aeHighlighter): a wide, see-through pen\nconst aeInk = (path: number[], color: [number, number, number], width: number): DrawingInput => {\n  const hl = (globalThis as any).__aeHighlighter\n  return hl\n    ? ({ kind: 'ink', pageIndex: 0, color: hl.mark ? hl.color : ((globalThis as any).__aeHighlightColor?.() ?? hl.color), width: hl.width, opacity: hl.opacity, paths: [path] } as DrawingInput)\n    : { kind: 'ink', pageIndex: 0, color, width: ((globalThis as any).__aePenWidth ?? width) * ((globalThis as any).__aePenScale?.() ?? 1), paths: [path] }\n}\n// [AllEditor] the stroke kept on lifting: the points drawn (not the predicted ones shown ahead), a pen stroke smoothed\n// (shim/runtime/pdf-pencil.ts __aeSmooth); a highlighter stroke stays as drawn\nconst aeFinish = (live: DrawingInput | null, path: number[]): DrawingInput | null => {\n  if (!live || live.kind !== 'ink' || path.length < 2) return live\n  const hl = (live as any).opacity !== undefined\n  return { ...live, paths: [hl ? path : ((globalThis as any).__aeSmooth?.(path) ?? path)] } as DrawingInput\n}\n\nexport type DrawTool =\n"],
    ["      inkRef.current = [at[0], at[1]]\n      setLive({ kind: 'ink', pageIndex: 0, color, width: strokeWidth, paths: [inkRef.current] })\n",
     "      inkRef.current = [at[0], at[1]]\n      ;(globalThis as any).__aeHlPts = [[e.clientX, e.clientY]] // the highlighter's stroke on screen\n      setLive(aeInk(inkRef.current, color, strokeWidth))\n"],
    ["      inkRef.current = [...inkRef.current, at[0], at[1]]\n      setLive({ kind: 'ink', pageIndex: 0, color, width: strokeWidth, paths: [inkRef.current] })\n",
     "      // [AllEditor] every point the Pencil reported since the last event (iOS bundles them while the page is busy, e.g.\n      // drawing a big scan's pages): one point per event made a stroke come out in straight broken pieces\n      const aeBox = e.currentTarget.getBoundingClientRect()\n      const aeEvs = ((e.nativeEvent as any).getCoalescedEvents?.() ?? []) as { clientX: number; clientY: number }[]\n      const aeAdd: number[] = []\n      for (const q of aeEvs.length ? aeEvs : [e]) {\n        const [qx, qy] = viewToPdf(geom, (q.clientX - aeBox.left) / scale, (q.clientY - aeBox.top) / scale)\n        aeAdd.push(qx, qy)\n        ;((globalThis as any).__aeHlPts ??= []).push([q.clientX, q.clientY])\n      }\n      inkRef.current = [...inkRef.current, ...aeAdd]\n      // the Pencil's predicted next points are drawn ahead of the pen (shown only: the stroke keeps what was drawn)\n      const aePred = ((e.nativeEvent as any).getPredictedEvents?.() ?? []) as { clientX: number; clientY: number }[]\n      const aeAhead: number[] = []\n      for (const q of aePred.slice(0, 3)) aeAhead.push(...viewToPdf(geom, (q.clientX - aeBox.left) / scale, (q.clientY - aeBox.top) / scale))\n      setLive(aeInk(aeAhead.length ? [...inkRef.current, ...aeAhead] : inkRef.current, color, strokeWidth))\n"],
    ["    onCommit(pending)\n  }\n",
     "    // a highlighter stroke over text marks that text (a real highlight) instead of staying a stroke\n    if (pending.kind === 'ink' && (pending as any).opacity !== undefined && (globalThis as any).__aeHighlightText?.((globalThis as any).__aeHlPts ?? [])) return\n    // [AllEditor] a big PDF: the stroke waits on screen while the Pencil keeps writing, and the strokes go into the\n    // document together once it rests (each one added alone held the page for 0.4 s on an iPad; pdf-pencil.ts)\n    if (pending.kind === 'ink' && (globalThis as any).__aeHoldInk?.(() => { aeCommitRef.current(pending); setAeHeld((h) => h.filter((x) => x !== pending)) })) {\n      setAeHeld((h) => [...h, pending])\n      return\n    }\n    onCommit(pending)\n  }\n"],
    ["            <polyline\n              key={i}\n              points={pts.join(' ')}\n              fill=\"none\"\n              stroke={stroke}\n",
     "            <polyline\n              key={i}\n              points={pts.join(' ')}\n              fill=\"none\"\n              stroke={stroke}\n              // [AllEditor] a highlighter stroke: drawn whole, then made see-through (opacity on the element). With\n              // stroke-opacity the iPad painted each segment apart and their round ends overlapped into darker dots\n              opacity={hit ? undefined : ((d as any).opacity ?? undefined)}\n"],
    ["              key={d.id}\n              className={`pdf-draw-shape${d.id === selectedId ? ' pdf-draw-selected' : ''}`}\n",
     "              key={d.id}\n              data-ae-id={d.id}\n              className={`pdf-draw-shape${d.id === selectedId ? ' pdf-draw-selected' : ''}`}\n"],
    ["      inkRef.current = [at[0], at[1]]\n",
     "      inkRef.current = [at[0], at[1]]\n      aeSnapRef.current = false\n      aeHoldAt.current = [e.clientX, e.clientY]\n      window.clearTimeout(aeHoldTimer.current)\n"],
    ["    if (tool === 'ink') {\n      // [AllEditor] every point the Pencil reported",
     "    if (tool === 'ink') {\n      // [AllEditor] a stroke that became a shape (held still at its end) stays that shape until the pen lifts\n      if (aeSnapRef.current) return\n      aeHoldLater(e)\n      // [AllEditor] every point the Pencil reported"],
    ["  const aeCommitRef = useRef(onCommit)\n  aeCommitRef.current = onCommit\n",
     "  const aeCommitRef = useRef(onCommit)\n  aeCommitRef.current = onCommit\n  // [AllEditor] draw and hold (GoodNotes): the pen still for half a second at the end of a stroke makes it the shape it\n  // looks like (shim/runtime/pdf-pencil.ts recognize); a highlighter's stroke becomes a straight line\n  const aeSnapRef = useRef(false)\n  const aeHoldTimer = useRef(0)\n  const aeHoldAt = useRef<[number, number]>([0, 0])\n  const aeHoldLater = (e: ReactPointerEvent) => {\n    const [hx, hy] = aeHoldAt.current\n    if (Math.hypot(e.clientX - hx, e.clientY - hy) < 4) return\n    aeHoldAt.current = [e.clientX, e.clientY]\n    window.clearTimeout(aeHoldTimer.current)\n    aeHoldTimer.current = window.setTimeout(() => {\n      if (!startRef.current || aeSnapRef.current || inkRef.current.length < 8) return\n      const hl = (aeInk(inkRef.current, color, strokeWidth) as any).opacity !== undefined\n      const shape = (globalThis as any).__aeRecognize?.(inkRef.current, scale, hl) as number[] | null\n      if (!shape) return\n      aeSnapRef.current = true\n      inkRef.current = shape\n      setLive(aeInk(shape, color, strokeWidth))\n      ;(globalThis as any).__aeInkClear?.()\n    }, 500)\n  }\n"],
    ["  const onPointerUp = () => {\n    const pending = aeFinish(live, inkRef.current)\n",
     "  const onPointerUp = () => {\n    window.clearTimeout(aeHoldTimer.current)\n    // a shape keeps its corners (no smoothing)\n    const pending = aeSnapRef.current ? live : aeFinish(live, inkRef.current)\n    aeSnapRef.current = false\n"],
  ],
  'packages/font-metrics/src/sfnt.ts': [
    ["export function* systemFontFiles(): Generator<string> {\n",
     "export function* systemFontFiles(): Generator<string> {\n  // [AllEditor] the bundled \ub098\ub214\uace0\ub515 in the page's font folder first (shim/runtime/font-files.ts)\n  ;(globalThis as any).__aeEnsureFonts?.()\n"],
  ],
  'apps/pdf/src/renderer/PdfPage.tsx': [
    ["    const io = new IntersectionObserver(\n      (entries) => {\n        setVisible((prev) => {\n          const next = new Set(prev)\n          for (const e of entries) {\n            const idx = Number((e.target as HTMLElement).dataset.idx)\n            if (e.isIntersecting) next.add(idx)\n            else next.delete(idx)\n          }\n          return next\n        })\n      },\n      { root, rootMargin },\n    )\n    for (const el of itemRefs.current) if (el) io.observe(el)\n    return () => io.disconnect()",
     "    // [AllEditor] the set changes once the scrolling settles: each change re-renders the whole editor (0.4 s per page\n    // on an iPad with a 200 MB PDF); the pages themselves start drawing as they come into view (PdfPage below)\n    let aePending: IntersectionObserverEntry[] = []\n    let aeTimer = 0\n    const io = new IntersectionObserver(\n      (entries) => {\n        aePending.push(...entries)\n        window.clearTimeout(aeTimer)\n        aeTimer = window.setTimeout(() => {\n          const es = aePending\n          aePending = []\n          setVisible((prev) => {\n            const next = new Set(prev)\n            for (const e of es) {\n              const idx = Number((e.target as HTMLElement).dataset.idx)\n              if (e.isIntersecting) next.add(idx)\n              else next.delete(idx)\n            }\n            return next\n          })\n        }, 160)\n      },\n      { root, rootMargin },\n    )\n    for (const el of itemRefs.current) if (el) io.observe(el)\n    return () => {\n      window.clearTimeout(aeTimer)\n      io.disconnect()\n    }"],
    ["  const holderRef = useRef<HTMLDivElement>(null)\n  useEffect(() => {\n    const holder = holderRef.current\n    if (!holder) return\n",
     "  const holderRef = useRef<HTMLDivElement>(null)\n  // [AllEditor] the page knows itself when it comes into view (the editor's set waits for scrolling to settle)\n  const [aeNear, setAeNear] = useState(false)\n  useEffect(() => {\n    const el = holderRef.current?.parentElement\n    const root = el?.closest('.pdf-scroll')\n    if (!el || !root) return\n    const io = new IntersectionObserver((es) => { for (const e of es) setAeNear(e.isIntersecting) }, { root, rootMargin: '800px 0px' })\n    io.observe(el)\n    return () => io.disconnect()\n  }, [])\n  visible = visible || aeNear\n  useEffect(() => {\n    const holder = holderRef.current\n    if (!holder) return\n    const aeKey = aeThumbKey(doc, pageNo, rotationDelta)\n"],
    ["    if (!visible) {\n      holder.replaceChildren()\n",
     "    if (!visible) {\n      aeKeepThumb(aeKey, holder.querySelector('canvas'))\n      holder.replaceChildren()\n"],
    ["    onRenderState(doc, pageNo, true)\n    let cancelled = false\n",
     "    onRenderState(doc, pageNo, true)\n    // [AllEditor] the page's last picture, stretched to the page, until the sharp one is drawn (as GoodNotes does)\n    if (!holder.querySelector('canvas')) {\n      const kept = aeThumbs.get(aeKey)\n      if (kept) {\n        // the kept picture itself, no copy: on the iPad every canvas counts against the web view's canvas memory, and\n        // once that is spent a new canvas shows black\n        kept.className = 'ae-page-thumb'\n        kept.style.width = '100%'; kept.style.height = '100%'\n        holder.replaceChildren(kept)\n      }\n    }\n    const aeT0 = performance.now()\n    let cancelled = false\n"],
    ["      holder.replaceChildren(canvas, textDiv)\n",
     "      holder.replaceChildren(canvas, textDiv)\n      ;(globalThis as any).__aeNotePageRender?.(pageNo, performance.now() - aeT0)\n"],
    ["/** Single page: renders canvas + text layer",
     "// [AllEditor] small pictures of the pages seen, kept for showing at once when a page comes back into view\nconst aeThumbs = new Map<string, HTMLCanvasElement>()\nconst aeDocIds = new WeakMap<object, number>()\nlet aeDocSeq = 0\nfunction aeThumbKey(doc: object, pageNo: number, rot: number): string {\n  let id = aeDocIds.get(doc)\n  if (id === undefined) { id = ++aeDocSeq; aeDocIds.set(doc, id) }\n  return `${id}:${pageNo}:${rot}`\n}\nfunction aeKeepThumb(key: string, from: HTMLCanvasElement | null) {\n  if (!from || !from.width || from.classList.contains('ae-page-thumb')) return\n  try {\n    const k = Math.min(1, 420 / from.width)\n    const c = document.createElement('canvas')\n    c.width = Math.max(1, Math.round(from.width * k)); c.height = Math.max(1, Math.round(from.height * k))\n    c.getContext('2d')?.drawImage(from, 0, 0, c.width, c.height)\n    aeThumbs.delete(key); aeThumbs.set(key, c)\n    while (aeThumbs.size > 60) {\n      const k0 = aeThumbs.keys().next().value!\n      const old = aeThumbs.get(k0)\n      aeThumbs.delete(k0)\n      if (old && !old.isConnected) { old.width = 0; old.height = 0 }\n    }\n  } catch {}\n}\n/** a page's full-size canvases about to leave it give their memory back now (the iPad's web view has a fixed amount\n *  for all canvases, and waits for garbage collection otherwise; when it runs out, new pages show black) */\nfunction aeRelease(holder: HTMLElement) {\n  for (const c of holder.querySelectorAll('canvas')) if (!c.classList.contains('ae-page-thumb')) { c.width = 0; c.height = 0 }\n}\n\n/** Single page: renders canvas + text layer"],
    ["      const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })\n",
     "      // [AllEditor] the page bitmap stays on the graphics chip: read back for a pixel now and then (paper colour), not\n      // often, and a canvas kept in memory for reading made every redraw over a big scan page slow on the iPad\n      const context = canvas.getContext('2d', { alpha: false, willReadFrequently: false })\n"],
    ["      try {\n        renderTask = page.render({\n",
     "      // [AllEditor] a big PDF: the iPad draws the page itself (PDFKit, shim/runtime/pdf-pencil.ts __aeNativePage), much\n      // faster on a scan than pdf.js; pdf.js draws it when that is not to be had\n      let aeImg: HTMLImageElement | null = null\n      let aeUrl = rotationDelta === 0 ? ((globalThis as any).__aeNativePage?.(pageNo - 1, canvas.width) as string | null) : null\n      // a page with form fields: the device draws their values into the picture, and the editor shows them as fields\n      // over it \u2014 pdf.js draws that page without them\n      if (aeUrl) {\n        const annots = await page.getAnnotations({ intent: 'display' }).catch(() => [])\n        if ((annots as Array<{ subtype?: string }>).some((a) => a.subtype === 'Widget')) aeUrl = null\n        if (cancelled) return\n      }\n      if (aeUrl) {\n        try {\n          const im = new Image()\n          im.src = aeUrl\n          await im.decode()\n          aeImg = im\n        } catch {\n          aeImg = null\n          ;(globalThis as any).__aeNativePageFailed?.()\n        }\n        if (cancelled) return\n      }\n      try {\n        if (!aeImg) renderTask = page.render({\n"],
    ["        await renderTask.promise\n      } catch {\n        return // cancelled\n",
     "        if (!aeImg) await renderTask!.promise\n      } catch {\n        return // cancelled\n"],
    ["      holder.replaceChildren(canvas, textDiv)\n",
     "      if (aeImg) {\n        aeImg.className = 'ae-native-page'\n        aeImg.style.width = canvas.style.width\n        aeImg.style.height = canvas.style.height\n        // the canvas pdf.js would have drawn on is not needed: its memory goes back at once\n        canvas.width = 0; canvas.height = 0\n      }\n      aeRelease(holder)\n      holder.replaceChildren(aeImg ?? canvas, textDiv)\n"],
    ["      aeKeepThumb(aeKey, holder.querySelector('canvas'))\n",
     "      aeKeepThumb(aeKey, holder.querySelector('canvas, img.ae-native-page'))\n      aeRelease(holder)\n"],
    ["    if (!holder.querySelector('canvas')) {\n",
     "    if (!holder.querySelector('canvas, img')) {\n"],
    ["function aeKeepThumb(key: string, from: HTMLCanvasElement | null) {\n  if (!from || !from.width || from.classList.contains('ae-page-thumb')) return\n  try {\n    const k = Math.min(1, 420 / from.width)\n    const c = document.createElement('canvas')\n    c.width = Math.max(1, Math.round(from.width * k)); c.height = Math.max(1, Math.round(from.height * k))\n",
     "function aeKeepThumb(key: string, from: HTMLCanvasElement | HTMLImageElement | null) {\n  if (!from || from.classList.contains('ae-page-thumb')) return\n  const fw = from instanceof HTMLImageElement ? from.naturalWidth : from.width\n  const fh = from instanceof HTMLImageElement ? from.naturalHeight : from.height\n  if (!fw || !fh) return\n  try {\n    const k = Math.min(1, 420 / fw)\n    const c = document.createElement('canvas')\n    c.width = Math.max(1, Math.round(fw * k)); c.height = Math.max(1, Math.round(fh * k))\n"],
    ["      const textLayer = new TextLayer({\n        textContentSource: page.streamTextContent(),\n        container: textDiv,\n        viewport,\n      })\n",
     "      // [AllEditor] next: the pages around it, small, for turning to them at once (as GoodNotes does)\n      aePrefetch(doc, pageNo, rotationDelta, (n) => (globalThis as any).__aeNativePage?.(n - 1, 420) ?? null)\n      // the text layer once the page shows and the moment is quiet; a page without text (a scan) gets none\n      await new Promise<void>((r) => {\n        const ric = (globalThis as any).requestIdleCallback\n        if (ric) ric(() => r(), { timeout: 600 })\n        else setTimeout(r, 150)\n      })\n      if (cancelled) return\n      const aeText = await page.getTextContent().catch(() => null)\n      if (cancelled || !aeText || aeText.items.length === 0) return\n      const textLayer = new TextLayer({\n        textContentSource: aeText,\n        container: textDiv,\n        viewport,\n      })\n"],
    ["/** Single page: renders canvas + text layer",
     "// [AllEditor] the pages next to the one just drawn (after, before, two after), drawn small while nothing else is on, so\n// turning to them shows them at once; one at a time\nlet aeQueue: Promise<void> = Promise.resolve()\nfunction aePrefetch(doc: PDFDocumentProxy, pageNo: number, rot: number, nativeUrl: (n: number) => string | null) {\n  for (const n of [pageNo + 1, pageNo - 1, pageNo + 2]) {\n    if (n < 1 || n > doc.numPages) continue\n    const key = aeThumbKey(doc, n, rot)\n    if (aeThumbs.has(key)) continue\n    aeQueue = aeQueue.then(async () => {\n      if (aeThumbs.has(key)) return\n      await new Promise<void>((r) => setTimeout(r, 250))\n      try {\n        const url = rot === 0 ? nativeUrl(n) : null\n        if (url) {\n          const im = new Image()\n          im.src = url\n          await im.decode()\n          aeKeepThumb(key, im)\n          return\n        }\n        const page = await doc.getPage(n)\n        const vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + rot) % 360 })\n        const vp = page.getViewport({ scale: 420 / vp1.width, rotation: (page.rotate + rot) % 360 })\n        const c = document.createElement('canvas')\n        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height)\n        await page.render({ canvas: c, viewport: vp, annotationMode: AnnotationMode.ENABLE_FORMS }).promise\n        aeKeepThumb(key, c)\n        c.width = 0; c.height = 0\n      } catch {}\n    })\n  }\n}\n\n/** Single page: renders canvas + text layer"],
    ["import { useEffect, useRef, useState } from 'react'\n",
     "import { startTransition, useEffect, useRef, useState } from 'react'\n"],
    ["          setVisible((prev) => {\n            const next = new Set(prev)\n            for (const e of es) {\n              const idx = Number((e.target as HTMLElement).dataset.idx)\n              if (e.isIntersecting) next.add(idx)\n              else next.delete(idx)\n            }\n            return next\n          })\n",
     "          // a transition: React renders the editor anew in slices and lets a touch or a scroll in between, so\n          // the pages do not stop for it when they settle\n          startTransition(() => setVisible((prev) => {\n            const next = new Set(prev)\n            for (const e of es) {\n              const idx = Number((e.target as HTMLElement).dataset.idx)\n              if (e.isIntersecting) next.add(idx)\n              else next.delete(idx)\n            }\n            return next\n          }))\n"],
    ["        holder.replaceChildren(kept)\n      }\n    }\n",
     "        holder.replaceChildren(kept)\n      } else if (rotationDelta === 0) {\n        // nothing seen of it yet: a small picture from the iPad first (fast), the sharp one replaces it\n        const aeSmall = (globalThis as any).__aeNativePage?.(pageNo - 1, 360) as string | null\n        if (aeSmall) {\n          const im = new Image()\n          im.src = aeSmall\n          im.decode().then(() => {\n            if (holder.isConnected && !holder.querySelector('canvas, img')) {\n              im.className = 'ae-page-thumb'\n              Object.assign(im.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%' })\n              holder.replaceChildren(im)\n            }\n          }).catch(() => {})\n        }\n      }\n    }\n"],
    ["    const aeKey = aeThumbKey(doc, pageNo, rotationDelta)\n",
     "    const aeKey = aeThumbKey(doc, pageNo, rotationDelta)\n    // [AllEditor] native pages (shim/runtime/native-pages.ts) leave a page with an unsaved turn to the web\n    holder.dataset.aeRot = String(rotationDelta)\n"],
    ["        if ((annots as Array<{ subtype?: string }>).some((a) => a.subtype === 'Widget')) aeUrl = null\n",
     "        if ((annots as Array<{ subtype?: string }>).some((a) => a.subtype === 'Widget')) {\n          aeUrl = null\n          holder.dataset.aeNoNative = '1' // native pages leave it to the web too\n        }\n"],
    ["  const [aeNear, setAeNear] = useState(false)\n",
     "  const [aeNear, setAeNear] = useState(false)\n  // [AllEditor] native pages switched on or off (shim/runtime/native-pages.ts): the page is drawn again the other way\n  const [aeNativeTick, setAeNativeTick] = useState(0)\n  useEffect(() => {\n    const f = () => setAeNativeTick((v) => v + 1)\n    addEventListener('ae-native-mode', f)\n    return () => removeEventListener('ae-native-mode', f)\n  }, [])\n"],
    ["          holder.dataset.aeNoNative = '1' // native pages leave it to the web too\n        }\n        if (cancelled) return\n      }\n      if (aeUrl) {\n",
     "          holder.dataset.aeNoNative = '1' // native pages leave it to the web too\n        }\n        if (cancelled) return\n      }\n      // [AllEditor] native pages, stage 3: the app draws this page in tiles under the web content: no picture is made\n      // here at all (no pdf.js, no device picture), only the text layer\n      const aeSkip = !!aeUrl && !!(globalThis as any).__aeNativeDraws?.(pageNo - 1)\n      holder.dataset.aeSkipped = aeSkip ? '1' : ''\n      if (aeUrl && !aeSkip) {\n"],
    ["        if (!aeImg) renderTask = page.render({",
     "        if (!aeImg && !aeSkip) renderTask = page.render({"],
    ["        if (!aeImg) await renderTask!.promise",
     "        if (!aeImg && !aeSkip) await renderTask!.promise"],
    ["      holder.replaceChildren(aeImg ?? canvas, textDiv)\n",
     "      if (aeSkip) {\n        canvas.width = 0; canvas.height = 0\n        holder.replaceChildren(textDiv)\n      } else holder.replaceChildren(aeImg ?? canvas, textDiv)\n"],
    ["      aePrefetch(doc, pageNo, rotationDelta,",
     "      if (!aeSkip) aePrefetch(doc, pageNo, rotationDelta,"],
    ["  }, [doc, pageNo, scale, rotationDelta, visible, onRenderState])",
     "  }, [doc, pageNo, scale, rotationDelta, visible, onRenderState, aeNativeTick])"],
    ["        if ((annots as Array<{ subtype?: string }>).some((a) => a.subtype === 'Widget')) {\n          aeUrl = null\n",
     "        // a page with saved marks (pen strokes, highlights, shapes, notes): the device's PDF drawing redraws those its own\n        // way (strokes came out black, the highlighter blotchy); pdf.js draws them from their saved appearance\n        if ((annots as Array<{ subtype?: string }>).some((a) => a.subtype !== 'Link' && a.subtype !== 'Popup')) {\n          aeUrl = null\n"],
  ],
  'apps/pdf/src/main/save-pdf.ts': [
    ["    doc.addPage([blank.width, blank.height])\n",
     "    // [AllEditor] a notebook's new page gets its paper (shim/runtime/pdf-append.ts)\n    ;(globalThis as any).__aeNotebookPage?.(doc, doc.addPage([blank.width, blank.height]))\n"],
    ["export async function savePdfToPath(",
     "/** [AllEditor] a big PDF's save that only adds or removes annotations, appended to the file as an incremental update\n *  (shim/runtime/pdf-append.ts); false when it needs the full save below */\nexport async function aeAppendSave(path: string, request: SavePdfRequest): Promise<boolean> {\n  const append = (globalThis as any).__aePdfAppend\n  if (typeof append !== 'function') return false\n  return append(path, request, (pdfDoc: any, pageOf: (i: number) => any) => {\n    const author = request.annotationAuthor || DEFAULT_ANNOT_AUTHOR\n    for (const m of request.markups) {\n      const page = pageOf(m.pageIndex)\n      if (page && validMarkup(m)) addMarkup(pdfDoc, page, m, author)\n    }\n    const noteRefs = new Map<string, PDFRef>()\n    for (const d of request.drawings ?? []) {\n      const page = pageOf(d.pageIndex)\n      if (page) addDrawing(pdfDoc, page, d, noteRefs, undefined, author)\n    }\n  })\n}\n\nexport async function savePdfToPath("],
    ["  const ap = pdfDoc.context.stream(ops.join('\\n'), {\n    Type: 'XObject',\n    Subtype: 'Form',\n    BBox: rect,\n",
     "  // [AllEditor] the highlighter: a see-through pen stroke (CA, multiplied over the page like a marker)\n  const aeOp = d.kind === 'ink' && typeof (d as any).opacity === 'number' && (d as any).opacity < 1 ? ((d as any).opacity as number) : null\n  if (aeOp !== null) ops.unshift('/AEHL gs')\n  const ap = pdfDoc.context.stream(ops.join('\\n'), {\n    Type: 'XObject',\n    Subtype: 'Form',\n    BBox: rect,\n    ...(aeOp !== null ? { Resources: { ExtGState: { AEHL: { Type: 'ExtGState', CA: aeOp, ca: aeOp, BM: 'Multiply' } } } } : {}),\n"],
    ["  if (d.kind === 'ink') annot.set(PDFName.of('InkList'), pdfDoc.context.obj(d.paths))\n",
     "  if (d.kind === 'ink') annot.set(PDFName.of('InkList'), pdfDoc.context.obj(d.paths))\n  // [AllEditor] the see-through is in the appearance alone (its /AEHL state): a /CA on the annotation as well made\n  // viewers that honour both (Preview, PDFKit) draw it twice as faint\n"],
  ],
  'apps/docs/src/main/docs-main.ts': [
    // the archive of opened originals: 500 MB of a desktop disk is too much of an iPad's; 50 MB keeps the recent ones
    ['const ORIGINALS_MAX_BYTES = 500 * 1024 * 1024\n', 'const ORIGINALS_MAX_BYTES = 50 * 1024 * 1024 // AllEditor (iPad): 500 MB on the desktop\n'],
  ],
  'apps/hwp/src/main/save-plan.ts': [
    // the copy a save keeps of the bytes it replaces goes to AllEditor › Backup (same folders below it), not beside the
    // document, where every saved 한글 file left a .bak in the folders the user browses
    ["import type { HwpFormat } from '../shared/ipc'\n", "import type { HwpFormat } from '../shared/ipc'\nimport { mkdirSync, readdirSync, unlinkSync } from 'node:fs'\n"],
    ['export function backupPathFor(path: string): string {\n  return `${path}.bak`\n}',
     "export function backupPathFor(path: string): string {\n" +
     "  const docs = '/Documents/'\n" +
     "  if (!path.startsWith(docs) || path.startsWith(docs + 'Backup/')) return `${path}.bak`\n" +
     "  // AllEditor: one copy per save session, named by its time, the newest 5 of a document kept (Backup/<folder>/<name>.<time>.bak)\n" +
     "  const d = new Date(), two = (n: number) => String(n).padStart(2, '0')\n" +
     "  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`\n" +
     "  const kept = `${docs}Backup/${path.slice(docs.length)}.${stamp}.bak`, dir = kept.slice(0, kept.lastIndexOf('/'))\n" +
     "  try { mkdirSync(dir, { recursive: true }) } catch {}\n" +
     "  try {\n" +
     "    const base = path.slice(path.lastIndexOf('/') + 1) + '.'\n" +
     "    const mine = readdirSync(dir).map(String).filter((n) => n.startsWith(base) && /\\.(\\d{8}-\\d{6}\\.)?bak$/.test(n)).sort()\n" +
     "    for (const n of mine.slice(0, Math.max(0, mine.length - 4))) { try { unlinkSync(`${dir}/${n}`) } catch {} }\n" +
     "  } catch {}\n" +
     "  return kept\n" +
     "}"],
  ],
  'apps/hwp/src/renderer/save-flow.ts': [
    // the main process tells an autosave from a Save: an imported .hwp asks for its .hwpx name only on a Save
    ['  const begin = await api.beginSave(mode)\n', '  const begin = await api.beginSave(automatic && mode === \'save\' ? (\'aeAuto\' as BeginSaveMode) : mode)\n'],
    // a Save the engine cannot write as .hwp exactly (its read-back check fails) is written as .hwpx in HWPX instead;
    // the .hwp stays as it was, and the user is told (start.ts: __aeForceHwpx, __aeHwpFallback). Autosaves only skip.
    ["      const verify = await editor.exportHwpVerify()\n      if (!verify.recovered || verify.pageCountBefore !== verify.pageCountAfter) {\n        api.abortSave()\n",
     "      const verify = await editor.exportHwpVerify()\n      if (!verify.recovered || verify.pageCountBefore !== verify.pageCountAfter || (globalThis as any).__aeTestHwpVerifyFail === true) {\n" +
     "        const aeG = globalThis as any\n" +
     "        const aeRetry = !automatic && typeof aeG.__aeHwpFallback === 'function' && !aeG.__aeForceHwpx\n" +
     "        if (aeRetry) aeG.__aeForceHwpx = true // the main process keeps the Save's waiter for the retry (hwp-main.ts)\n" +
     "        api.abortSave()\n" +
     "        if (aeRetry) {\n" +
     "          try {\n" +
     "            const again = await runSave(editor, api, mode, automatic, { ...options, onStaleCheck: undefined })\n" +
     "            if (again.kind === 'saved') aeG.__aeHwpFallback(again.path)\n" +
     "            return again\n" +
     "          } finally { aeG.__aeForceHwpx = false }\n" +
     "        }\n"],
  ],
  'packages/ui/src/font-list.ts': [
    // the fonts neither the iPad nor the bundle has go to the end of every list (shim/runtime/fonts.ts MISSING)
    ['export const BUILTIN_FONT_FAMILIES: readonly string[] = [', 'const BUILTIN_FONT_FAMILIES_UPSTREAM: readonly string[] = ['],
    ['export function fontFamiliesFor(lang: Lang): readonly string[] {',
     "const AE_IPAD_MISSING = new Set(" + JSON.stringify(['Impact', 'Garamond', '等线', '等线 Light', '宋体', '黑体', '微软雅黑', '楷体', '仿宋', '仿宋_GB2312', '楷体_GB2312', '方正小标宋简体', 'Noto Sans SC', 'Noto Serif SC', 'Yu Gothic', 'Yu Mincho', 'Meiryo', 'MS Gothic', 'MS Mincho', 'Noto Sans JP', 'Noto Serif JP', 'Microsoft JhengHei', 'PMingLiU', 'Noto Sans TC', 'Noto Serif TC']) + ')\n' +
     'function aeIPadOrder(list: readonly string[]): readonly string[] {\n  return [...list.filter((f) => !AE_IPAD_MISSING.has(f)), ...list.filter((f) => AE_IPAD_MISSING.has(f))]\n}\n' +
     'export const BUILTIN_FONT_FAMILIES: readonly string[] = aeIPadOrder(BUILTIN_FONT_FAMILIES_UPSTREAM)\n' +
     'export function fontFamiliesFor(lang: Lang): readonly string[] {\n  return aeIPadOrder(fontFamiliesForUpstream(lang))\n}\n' +
     'function fontFamiliesForUpstream(lang: Lang): readonly string[] {'],
    ["  'Courier New',\n  'Impact',\n",
     "  'Courier New',\n  'Impact',\n  // iPad (iPadOS) fonts\n" +
     ['Helvetica Neue', 'Helvetica', 'Avenir Next', 'Avenir', 'Futura', 'Gill Sans', 'Optima', 'Palatino', 'Baskerville',
      'Didot', 'Hoefler Text', 'Charter', 'American Typewriter', 'Menlo', 'Courier', 'Noteworthy', 'Marker Felt',
      'Chalkboard SE', 'Snell Roundhand'].map((f) => `  '${f}',\n`).join('')],
  ],
  'packages/i18n/src/font-names.ts': [
    ["export const KOREAN_FAMILIES: readonly string[] = [\n",
     "export const KOREAN_FAMILIES: readonly string[] = [\n  // AllEditor: bundled free fonts first, then the iPad's own\n  'Nanum Gothic',\n  'Nanum Myeongjo',\n  'Nanum Gothic Coding',\n  'AppleMyungjo',\n"],
    ["  Pretendard: ['프리텐다드'],\n",
     "  Pretendard: ['프리텐다드'],\n  'Nanum Gothic': ['나눔고딕'],\n  'Nanum Myeongjo': ['나눔명조'],\n  'Nanum Gothic Coding': ['나눔고딕코딩'],\n  AppleMyungjo: ['애플명조'],\n"],
  ],
  // PowerPoint save: JSZip's Node stream does not exist in the browser ("nodestream is not supported by this
  // platform"); the package is built in one piece with the same options and written once — the same bytes
  'packages/pptx-engine/src/index.ts': [
    ["  const { createWriteStream } = await import('node:fs')\n  const { pipeline } = await import('node:stream/promises')\n  const source = buildZip(opened).generateNodeStream({",
     "  const { writeFileSync } = await import('node:fs')\n  const source = buildZip(opened).generateAsync({"],
    ["    await pipeline(source, createWriteStream(filePath))", "    writeFileSync(filePath, await source)"],
    ["    type: 'nodebuffer',\n    compression: 'DEFLATE',\n    compressionOptions: { level: 6 },\n    streamFiles: true,\n  })\n  try {",
     "    type: 'uint8array',\n    compression: 'DEFLATE',\n    compressionOptions: { level: 6 },\n    streamFiles: true,\n  })\n  try {"],
  ],
  // default font of a new Word document: serif fonts that Windows, macOS and iOS all know (user's choice) —
  // Latin Times New Roman (built into all three), Hangul 바탕/Batang (Windows, Office for Mac; on the iPad drawn
  // with AppleMyungjo, shim/runtime/fonts.ts DOCS_SERIF)
  'packages/docx-engine/src/blank.ts': [
    ['w:ascii="Calibri"', 'w:ascii="Times New Roman"'],
    ['w:hAnsi="Calibri"', 'w:hAnsi="Times New Roman"'],
  ],
  'apps/docs/src/renderer/file-actions.ts': [
    ['    eastAsiaFont: defaultEastAsiaFontFor(getLang()),\n    paperSize', "    eastAsiaFont: 'Batang', // AllEditor default (was defaultEastAsiaFontFor(getLang()))\n    paperSize"],
  ],
  // a "폭 맞춤" (fit to width) button beside the zoom controls, bottom right (the editor's own zoomFit('width'))
  // AllEditor: the product name the editors show and print (menus, dialogs, AI panel, print headers) is AllEditor
  // in every language. The credit on the home screen still names 이음오피스 and GenOffice (Apache-2.0 notice).
  'packages/i18n/src/product.ts': [
    ["export const PRODUCT_NAME = 'IeumOffice'", "export const PRODUCT_NAME = 'AllEditor'"],
    ["  ko: '이음오피스',\n", "  ko: 'AllEditor',\n"],
  ],
  // files the editors create themselves go straight into the (iCloud) AllEditor folder, not a product-named subfolder
  'packages/electron-utils/src/default-save-dir.ts': [
    ["    ...(documents ? [join(documents, PRODUCT_NAME)] : []),", "    ...(documents ? [documents] : []),"],
  ],
  // slide pictures: the desktop answers genoffice-slide-media:// from its main process (protocol.handle); on the
  // iPad that "main process" runs in the page itself and no one answers the scheme, so every picture failed. Hand
  // the editor a blob: URL of the same bytes (EMF/WMF as a data: URL, which the editor rasterizes itself).
  'apps/slides/src/main/session-state.ts': [
    ["      url = `genoffice-slide-media://archive/${randomUUID()}?mime=${encodeURIComponent(mime)}`",
     "      url = typeof document !== 'undefined' && typeof URL.createObjectURL === 'function'\n" +
     "        ? (/emf|wmf/i.test(mime) ? `data:${mime};base64,${Buffer.from(bytes).toString('base64')}` : URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })))\n" +
     "        : `genoffice-slide-media://archive/${randomUUID()}?mime=${encodeURIComponent(mime)}`"],
  ],
  // 한글 print: the same centred "인쇄" dialog as Word / PowerPoint / Excel / PDF (title, preview with its tools,
  // settings on the right, PDF export · cancel · print at the bottom) instead of a full-screen preview
  'apps/hwp/src/renderer/preview/PrintPreview.tsx': [
    ["  return (\n    <div\n      ref={rootRef}\n      className=\"hwp-preview\"\n",
     "  return (\n    <div className=\"ae-pp-backdrop\">\n    <div\n      ref={rootRef}\n      className=\"hwp-preview\"\n"],
    ["      tabIndex={-1}\n    >\n",
     "      tabIndex={-1}\n    >\n      <div className=\"ae-pp-head\">{lang === 'ko' ? '인쇄' : 'Print'}</div>\n"],
    ["        <button\n          type=\"button\"\n          className=\"hwp-preview-button primary\"\n          data-hwp-print-primary=\"\"\n          disabled={\n            !canPrint ||\n            rangeInvalid ||\n            layoutProblem !== null ||\n            (printJob.isSaveImages && !printLayout.saveImages)\n          }\n          onClick={() => void doPrint('print')}\n        >\n          {printJob.isSave ? printLayoutText(lang, 'save') : t('filePrint')}\n        </button>\n        <button\n          type=\"button\"\n          className=\"hwp-preview-button\"\n          disabled={!canPrint}\n          onClick={() => void doPrint('pdf')}\n        >\n          {t('fileExportPdf')}\n        </button>\n        <span className=\"hwp-preview-separator\" />\n",
     ""],
    ["        <button type=\"button\" className=\"hwp-preview-button\" onClick={onClose}>\n          {t('dismiss')}\n        </button>\n",
     ""],
    ["      </div>\n    </div>\n  )\n}\n",
     "      </div>\n      <div className=\"ae-pp-foot\">\n          <button\n            type=\"button\"\n            className=\"hwp-preview-button\"\n            disabled={!canPrint}\n            onClick={() => void doPrint('pdf')}\n          >\n            {t('fileExportPdf')}\n          </button>\n          <span className=\"ae-pp-gap\" />\n          <button type=\"button\" className=\"hwp-preview-button\" onClick={onClose}>\n            {lang === 'ko' ? '취소' : 'Cancel'}\n          </button>\n          <button\n            type=\"button\"\n            className=\"hwp-preview-button primary\"\n            data-hwp-print-primary=\"\"\n            disabled={\n              !canPrint ||\n              rangeInvalid ||\n              layoutProblem !== null ||\n              (printJob.isSaveImages && !printLayout.saveImages)\n            }\n            onClick={() => void doPrint('print')}\n          >\n            {printJob.isSave ? printLayoutText(lang, 'save') : t('filePrint')}\n          </button>\n      </div>\n    </div>\n    </div>\n  )\n}\n"],
  ],
  // print preview: scale the cloned page with a transform, not CSS zoom. WebKit (iPad / Mac) keeps zoomed text at
  // a minimum logical font size (~9px), so a page zoomed to ~45% showed larger text and other line breaks than printed.
  'apps/docs/src/renderer/components/PrintDialog.tsx': [
    ["    host.style.zoom = '1'\n    const w = pageEl.offsetWidth\n    const h = pageEl.offsetHeight\n    if (w > 0 && h > 0) {\n      host.style.zoom = String(Math.min((pane.clientWidth - 36) / w, (pane.clientHeight - 36) / h))\n    }",
     "    host.style.zoom = '1'\n    host.style.transform = ''\n    host.style.margin = ''\n    const w = pageEl.offsetWidth\n    const h = pageEl.offsetHeight\n    if (w > 0 && h > 0) {\n      const s = Math.min((pane.clientWidth - 36) / w, (pane.clientHeight - 36) / h)\n" +
     "      host.style.transformOrigin = 'top left'\n      host.style.transform = `scale(${s})`\n      host.style.width = `${w}px`\n      host.style.height = `${h}px`\n      host.style.flex = 'none'\n      host.style.margin = `0 ${w * s - w}px ${h * s - h}px 0`\n    }"],
  ],
  'apps/docs/src/renderer/App.tsx': [
    // leaving Read Mode (Esc, the viewer's 편집) made the document read as unsaved: tiptap's setEditable reports an
    // update by default, and every update marks the document changed. Switching editability is no change of the text.
    ['    editor.setEditable(!readMode && !isProtected)\n', '    editor.setEditable(!readMode && !isProtected, false) // AllEditor: no update, no unsaved mark\n'],
    // the viewer (전체보기, and the iPhone's view-first opening) shows a document that cannot be edited there; leaving
    // it still left Word marked unsaved. The viewer clears the mark when the document was clean on entering.
    ['    const offCheck = window.desktop.onCloseCheck?.(() => {\n', '    ;(window as any).__aeMarkClean = () => { dirtyRef.current = false; anyDirtyRef.current = false }\n    const offCheck = window.desktop.onCloseCheck?.(() => {\n'],
    ["                {Math.round(zoom)}%\n              </button>\n            </div>\n          </footer>",
     "                {Math.round(zoom)}%\n              </button>\n" +
     "              <button\n                className=\"zoom-btn ae-fit-width\"\n                data-tip={lang === 'ko' ? '폭 맞춤' : 'Fit to width'}\n                aria-label={lang === 'ko' ? '폭 맞춤' : 'Fit to width'}\n                disabled={!doc}\n                onClick={() => zoomFit('width')}\n              >\n" +
     "                <svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" strokeWidth=\"1.9\" strokeLinecap=\"round\" strokeLinejoin=\"round\"><path d=\"M3 5v14M21 5v14M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3\"/></svg>\n" +
     "              </button>\n            </div>\n          </footer>"],
  ],
  // the same "폭 맞춤" button in PDF (its own chooseFit('width')) and PowerPoint (fit the slide, zoomToFit)
  'apps/pdf/src/renderer/App.tsx': [
    // [AllEditor] the writing screen under the ribbon (shim/runtime/native-host.ts, HANDOFF-PDF §9.4): before a web command the
    // editor reads the file the screen just saved; afterwards the editor saves what the command changed
    ["  // Re-read the signatures whenever the document on screen is (re)loaded: a save rewrites the\n",
     "  ;(window as any).__aeReloadDoc = () => reloadFromDisk()\n  ;(window as any).__aeSaveDoc = (autosave?: boolean) => save(autosave ?? true)\n  // Re-read the signatures whenever the document on screen is (re)loaded: a save rewrites the\n"],
    // [AllEditor] the editor's own labels, so the ribbon's page / view buttons can be told apart in any language
    // (shim/runtime/native-host.ts mapRibbon, HANDOFF-PDF §9 stage 2)
    ["  const { lang, t } = useI18n()\n",
     "  const { lang, t } = useI18n()\n  ;(window as any).__aeT = t\n"],
    // [AllEditor] the ribbon's 텍스트 넣기 is told to the writing screen (shim/runtime/native-host.ts mapRibbon, HANDOFF-PDF §9)
    ["      data-tip={t('insertTextHint')}\n      onClick={() => {\n        if (pendingTextInsert) {\n",
     "      data-tip={t('insertTextHint')}\n      data-ae-cmd=\"text\"\n      onClick={() => {\n        if (pendingTextInsert) {\n"],
    ["    if (!doc || sizes.length !== doc.numPages) return\n    startOcrPass()\n",
     "    if (!doc || sizes.length !== doc.numPages) return\n    // [AllEditor] the app has no OCR engine: the pass read every page's text (with a 200 MB scan, the whole file) and\n    // drew a page, to learn that\n    if ((globalThis as any).__aeNoOcr) return\n    startOcrPass()\n"],
    ["            : await buildHeadingOutline(loaded, stale).catch(() => null)\n",
     "            : // [AllEditor] a big PDF read in parts: building the outline reads the text of 400 pages, and with it every\n              // scanned page's picture (the whole file); its own outline, when it has one, still shows\n              (globalThis as any).__aeBigDoc?.(path)\n              ? null\n              : await buildHeadingOutline(loaded, stale).catch(() => null)\n"],
    ["import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'\n",
     "import { GlobalWorkerOptions, PDFDataRangeTransport, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'\n"],
    ["GlobalWorkerOptions.workerSrc = workerUrl\n",
     "GlobalWorkerOptions.workerSrc = workerUrl\n\n/** [AllEditor] a big PDF (over 30 MB, kept on the device) is read by pdf.js in the parts it needs \u2014 the pages on screen\n *  and the file's index \u2014 instead of whole, twice over (the reader's copy and pdf.js's own), as GoodNotes opens one */\nfunction aeRangeDocument(path: string, size: number, password?: string) {\n  class AeRange extends PDFDataRangeTransport {\n    override requestDataRange(begin: number, end: number) {\n      void (async () => {\n        for (let at = begin; at < end; at += 8 << 20) {\n          const r = await window.pdfApi.readFileChunk(path, at, Math.min(end, at + (8 << 20)))\n          this.onDataRange(at, r.data)\n        }\n      })().catch((e) => console.warn('[pdf] range read', e))\n    }\n  }\n  return getDocument({ range: new AeRange(size, new Uint8Array(0)), length: size, rangeChunkSize: 1 << 16, disableAutoFetch: true, disableStream: true, password, ...DOC_OPTS })\n}\n"],
    ["      const task = loadPdfForView(bytes, passwordRef.current)\n",
     "      const task = aeBig ? aeRangeDocument(path, aeSize, passwordRef.current) : loadPdfForView(bytes, passwordRef.current)\n"],
    ["      const byteLength = bytes.byteLength\n",
     "      const byteLength = aeBig ? aeSize : bytes.byteLength\n"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] the big-PDF pen layer (shim/runtime/pdf-pencil.ts): the Pencil draws on a layer of its own while it\n  // writes; these place its points on a page and hand the strokes to the document together, in one step\n  ;(window as any).__aePenPage = (clientX: number, clientY: number): number | null => {\n    const pageEl = document.elementsFromPoint(clientX, clientY).find((n) => (n as HTMLElement).classList?.contains('pdf-page')) as HTMLElement | undefined\n    const origIdx = pageEl ? Number(pageEl.dataset.page) : NaN\n    return Number.isFinite(origIdx) ? origIdx : null\n  }\n  ;(window as any).__aePenToPdf = (origIdx: number, pts: number[]): number[] | null => {\n    const pageEl = document.querySelector(`.pdf-page[data-page=\"${origIdx}\"]`) as HTMLElement | null\n    if (!pageEl) return null\n    const box = pageEl.getBoundingClientRect(), geom = pageGeom(origIdx), out: number[] = []\n    for (let i = 0; i + 1 < pts.length; i += 2) out.push(...viewToPdf(geom, (pts[i]! - box.left) / scale, (pts[i + 1]! - box.top) / scale))\n    return out\n  }\n  ;(window as any).__aePenToScreen = (origIdx: number, path: number[]): number[] | null => {\n    const pageEl = document.querySelector(`.pdf-page[data-page=\"${origIdx}\"]`) as HTMLElement | null\n    if (!pageEl) return null\n    const box = pageEl.getBoundingClientRect(), geom = pageGeom(origIdx), out: number[] = []\n    for (let i = 0; i + 1 < path.length; i += 2) { const [vx, vy] = pdfToView(geom, path[i]!, path[i + 1]!); out.push(box.left + vx * scale, box.top + vy * scale) }\n    return out\n  }\n  ;(window as any).__aePdfZoom = () => scale\n  ;(window as any).__aeCommitInk = (strokes: Array<{ origIdx: number; path: number[]; color: [number, number, number]; width: number }>): number => {\n    // one undo step per stroke, as each was written (the editor redraws once: the updates of one moment are batched)\n    let n = 0\n    for (const s of strokes) {\n      const plan = applyEditOpsRef.current([{ op: 'addDrawing', drawing: { kind: 'ink', pageIndex: s.origIdx, color: s.color, width: s.width, paths: [s.path] } } as Op])\n      if (plan.failures.length === 0) n++\n    }\n    return n\n  }\n"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] \uc62c\uac00\ubbf8 (shim/runtime/pdf-pencil.ts): the marks inside a loop drawn on a page (this session's drawings and\n  // highlights, and the pen strokes, lines, boxes and polygons saved in the file), and moving them in one undo step\n  ;(window as any).__aeLassoSelect = async (loop: Array<[number, number]>) => {\n    if (!doc || loop.length < 3) return null\n    const [cx, cy] = loop[0]!\n    const pageEl = document.elementsFromPoint(cx, cy).find((n) => (n as HTMLElement).classList?.contains('pdf-page')) as HTMLElement | undefined\n    if (!pageEl) return null\n    const origIdx = Number(pageEl.dataset.page)\n    if (!Number.isFinite(origIdx)) return null\n    const box = pageEl.getBoundingClientRect(), geom = pageGeom(origIdx)\n    const poly = loop.map(([x, y]) => viewToPdf(geom, (x - box.left) / scale, (y - box.top) / scale))\n    const inside = (x: number, y: number) => {\n      let c = false\n      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {\n        const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!\n        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c\n      }\n      return c\n    }\n    // most of a mark's points inside the loop\n    const mostly = (pts: number[]) => { let n = 0, k = 0; for (let i = 0; i + 1 < pts.length; i += 2) { n++; if (inside(pts[i]!, pts[i + 1]!)) k++ } return n > 0 && k / n >= 0.6 }\n    const corners = (r: number[]) => [r[0]!, r[1]!, r[2]!, r[1]!, r[2]!, r[3]!, r[0]!, r[3]!, (r[0]! + r[2]!) / 2, (r[1]! + r[3]!) / 2]\n    const items: any[] = []\n    let all: number[] = []\n    for (const d of drawingsRef.current) {\n      const i = d.input as any\n      if (i.pageIndex !== origIdx) continue\n      const pts: number[] = i.kind === 'ink' ? i.paths.flat() : i.rect ? corners(i.rect) : i.from ? [...i.from, ...i.to] : i.vertices ? i.vertices.flat() : i.point ? [...i.point] : i.at ? [...i.at] : []\n      if (pts.length && mostly(pts)) { items.push({ drawingId: d.id }); all = all.concat(pts) }\n    }\n    for (const m of markupsRef.current) {\n      if (m.pageIndex !== origIdx) continue\n      const pts = m.quads.flat()\n      if (mostly(pts)) { items.push({ markupId: m.id }); all = all.concat(pts) }\n    }\n    let annots: any[] = []\n    try { annots = (await (await doc.getPage(origIdx + 1)).getAnnotations()) as any[] } catch {}\n    const pending = new Set(annotDeletesRef.current.map((x) => x.annot.objNum))\n    const flat = (v: any): number[] => (!v ? [] : Array.isArray(v) && typeof v[0] === 'object' ? v.flatMap((q: any) => [q.x, q.y]) : Array.from(v as ArrayLike<number>))\n    const kinds: Record<string, string> = { Ink: 'ink', Line: 'line', Square: 'square', Circle: 'circle', Polygon: 'polygon', PolyLine: 'polyline', Highlight: 'highlight' }\n    for (const a of annots) {\n      const type = kinds[a?.subtype]\n      if (!type || !Array.isArray(a.rect)) continue\n      const objNum = parseInt(String(a.id), 10)\n      if (!Number.isFinite(objNum) || pending.has(objNum)) continue\n      const r = [Math.min(a.rect[0], a.rect[2]), Math.min(a.rect[1], a.rect[3]), Math.max(a.rect[0], a.rect[2]), Math.max(a.rect[1], a.rect[3])]\n      const pts = type === 'ink' ? ((a.inkLists ?? []) as any[]).flatMap(flat) : type === 'line' ? flat(a.lineCoordinates) : type === 'polygon' || type === 'polyline' ? flat(a.vertices) : type === 'highlight' && a.quadPoints ? Array.from(a.quadPoints as ArrayLike<number>) : corners(r)\n      if (!pts.length || !mostly(pts)) continue\n      const c = a.color ? Array.from(a.color as ArrayLike<number>).map((v) => v / 255) : [0, 0, 0]\n      items.push({ annot: { pageIndex: origIdx, objNum, type, rect: [a.rect[0], a.rect[1], a.rect[2], a.rect[3]] }, saved: { type, color: c, width: a.borderStyle?.width ?? 1, opacity: typeof a.opacity === 'number' && a.opacity < 1 ? a.opacity : undefined, inkLists: ((a.inkLists ?? []) as any[]).map(flat), line: flat(a.lineCoordinates), vertices: flat(a.vertices), rect: r } })\n      all = all.concat(pts)\n    }\n    if (!items.length) return null\n    const xs = all.filter((_, i) => i % 2 === 0), ys = all.filter((_, i) => i % 2 === 1)\n    const c = pdfRectToCss(geom, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], scale)\n    return { origIdx, items, rect: { left: box.left + c.left, top: box.top + c.top, width: c.width, height: c.height } }\n  }\n  ;(window as any).__aeLassoMove = (sel: { origIdx: number; items: any[] }, dxPx: number, dyPx: number) => {\n    const geom = pageGeom(sel.origIdx)\n    const [ax, ay] = viewToPdf(geom, 0, 0), [bx, by] = viewToPdf(geom, dxPx / scale, dyPx / scale)\n    const dx = bx - ax, dy = by - ay\n    const sh = (pts: number[]) => pts.map((v, i) => (i % 2 === 0 ? v + dx : v + dy))\n    const ops: Op[] = []\n    for (const it of sel.items) {\n      if (it.drawingId) ops.push({ op: 'moveDrawing', id: it.drawingId, dx, dy } as Op)\n      else if (it.saved) {\n        const s = it.saved, base = { pageIndex: sel.origIdx, color: s.color, width: s.width }\n        let input: any = null\n        if (s.type === 'ink' && s.inkLists.length) input = { ...base, kind: 'ink', paths: s.inkLists.map(sh), ...(s.opacity !== undefined ? { opacity: s.opacity } : {}) }\n        else if (s.type === 'square') input = { ...base, kind: 'rect', rect: sh(s.rect) }\n        else if (s.type === 'circle') input = { ...base, kind: 'ellipse', rect: sh(s.rect) }\n        else if (s.type === 'line' && s.line.length >= 4) { const l = sh(s.line); input = { ...base, kind: 'line', from: [l[0], l[1]], to: [l[2], l[3]] } }\n        else if (s.type === 'polygon' && s.vertices.length >= 6) { const v = sh(s.vertices); input = { ...base, kind: 'polygon', vertices: v.reduce((o: number[][], x: number, i: number) => (i % 2 ? o[o.length - 1]!.push(x) : o.push([x]), o), []) } }\n        if (input) ops.push({ op: 'deleteSavedAnnot', annot: it.annot } as Op, { op: 'addDrawing', drawing: input } as Op)\n      }\n    }\n    if (ops.length) applyEditOpsRef.current(ops)\n    return ops.length\n  }\n"],
    ["  const openSplitDlg = (initialCuts?: number[]) => {\n",
     "  // [AllEditor] the ribbon's \ud398\uc774\uc9c0 \ucd94\uac00 (shim/runtime/pdf-pencil.ts): a page after the last one\n  ;(window as any).__aeAddPage = (where?: 'above' | 'below') => {\n    const vis = visListOf(orderRef.current)\n    if (!where) return insertBlankPage(vis[vis.length - 1] ?? null)\n    // the page on screen: a page right above it (after the one before it, or first) or right below it\n    const cur = visList[currentPage - 1] ?? vis[vis.length - 1] ?? null\n    const i = cur === null ? -1 : vis.indexOf(cur)\n    return insertBlankPage(where === 'below' ? cur : i > 0 ? vis[i - 1]! : null)\n  }\n  // [AllEditor] \ucd94\uac00 \u203a \uc704\ub85c / \uc544\ub798 \uac00\uc838\uc624\uae30: the pages of a PDF picked from Files, above or below the page on screen\n  ;(window as any).__aeImportPdf = (where: 'above' | 'below') => {\n    const vis = visListOf(orderRef.current)\n    const cur = visList[currentPage - 1] ?? vis[vis.length - 1] ?? 0\n    const i = vis.indexOf(cur)\n    return insertPdf(where === 'below' ? cur : i > 0 ? vis[i - 1]! : -1)\n  }\n  // [AllEditor] \ucd94\uac00 \u203a \ucc45\uac08\ud53c: a bookmark for the page on screen (false: the outline is not loaded yet)\n  ;(window as any).__aeAddBookmark = (): boolean => {\n    if (!pendingOutline || pendingOutline.tree === null) return false\n    addBookmarkForCurrentPage()\n    return true\n  }\n\n  const openSplitDlg = (initialCuts?: number[]) => {\n"],
    ["      const bytes = await readFileBytes(window.pdfApi, path)\n",
     "      // [AllEditor] after an appended save of a big PDF: the open document's bytes plus the update (pdf-append.ts)\n      const aeBig = !!(globalThis as any).__aeBigDoc?.(path)\n      const aeSize = aeBig ? Number((await window.pdfApi.readFileChunk(path, 0, 0)).fileSize) : 0\n      const bytes = aeBig\n        ? new Uint8Array(0)\n        : ((await (globalThis as any).__aeReloadBytes?.(path, previous)) as Uint8Array | null) ??\n          (await readFileBytes(window.pdfApi, path))\n"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] the Pencil's underline / squiggly / strikeout pens (shim/runtime/pdf-pencil.ts): the text drawn over gets\n  // that markup (applyMarkup reads the window's selection), in its remembered color\n  ;(window as any).__aeApplyMarkup = (type: MarkupType) => applyMarkup(type)\n  ;(window as any).__aeLineMarkupColor = (type: LineMarkupType) => lineMarkupColors[type]\n"],
    ["            data-tip={t('underline')}\n            onClick={() => applyMarkup('underline')}\n",
     "            data-tip={t('underline')}\n            data-ae-mark=\"underline\"\n            // [AllEditor] with no text selected it is a Pencil pen: drawn over text, that text gets the markup\n            onClick={() => { if ((window as any).__aeMarkPenClick?.('underline') === true) return; applyMarkup('underline') }}\n"],
    ["            data-tip={t('squiggly')}\n            onClick={() => applyMarkup('squiggly')}\n",
     "            data-tip={t('squiggly')}\n            data-ae-mark=\"squiggly\"\n            // [AllEditor] with no text selected it is a Pencil pen: drawn over text, that text gets the markup\n            onClick={() => { if ((window as any).__aeMarkPenClick?.('squiggly') === true) return; applyMarkup('squiggly') }}\n"],
    ["            data-tip={t('strikeout')}\n            onClick={() => applyMarkup('strikeout')}\n",
     "            data-tip={t('strikeout')}\n            data-ae-mark=\"strikeout\"\n            // [AllEditor] with no text selected it is a Pencil pen: drawn over text, that text gets the markup\n            onClick={() => { if ((window as any).__aeMarkPenClick?.('strikeout') === true) return; applyMarkup('strikeout') }}\n"],
    ['              <span className="zoom-value">{Math.round(scale * 100)}%</span>\n            </div>\n          </footer>',
     '              <span className="zoom-value">{Math.round(scale * 100)}%</span>\n              <button className=\"zoom-btn ae-fit-width\" data-tip={lang === "ko" ? "폭 맞춤" : "Fit to width"} aria-label={lang === "ko" ? "폭 맞춤" : "Fit to width"} onClick={() => chooseFit("width")}><svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" strokeWidth=\"1.9\" strokeLinecap=\"round\" strokeLinejoin=\"round\"><path d=\"M3 5v14M21 5v14M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3\"/></svg></button>\n            </div>\n          </footer>'],
    ['  applyEditOpsRef.current = applyEditOps\n', "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] eraser (shim/runtime/pdf-pencil.ts): delete the drawing annotation saved in the file (pen stroke,\n  // line / arrow, rectangle, ellipse, polygon, polyline) whose outline passes within a few pixels of a screen point —\n  // the same deleteSavedAnnot op as deleting a saved markup (undoable)\n  ;(window as any).__aeEraseSavedInk = async (clientX: number, clientY: number): Promise<boolean> => {\n    const pageEl = document.elementsFromPoint(clientX, clientY).find((n) => (n as HTMLElement).classList?.contains('pdf-page')) as HTMLElement | undefined\n    if (!pageEl || !doc) return false\n    const origIdx = Number(pageEl.dataset.page)\n    if (!Number.isFinite(origIdx)) return false\n    const box = pageEl.getBoundingClientRect()\n    const [px, py] = viewToPdf(pageGeom(origIdx), (clientX - box.left) / scale, (clientY - box.top) / scale)\n    const tol = 10 / scale\n    const pending = new Set(annotDeletesRef.current.map((d) => d.annot.objNum))\n    let annots: any[] = []\n    try { annots = (await (await doc.getPage(origIdx + 1)).getAnnotations()) as any[] } catch { return false }\n    const near = (pts: ArrayLike<number>) => {\n      for (let i = 0; i + 1 < pts.length; i += 2) {\n        const ax = pts[i]!, ay = pts[i + 1]!\n        const bx = i + 3 < pts.length ? pts[i + 2]! : ax, by = i + 3 < pts.length ? pts[i + 3]! : ay\n        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy\n        const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0\n        if (Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) <= tol) return true\n      }\n      return false\n    }\n    const flat = (v: any): number[] => (!v ? [] : Array.isArray(v) && typeof v[0] === 'object' ? v.flatMap((q: any) => [q.x, q.y]) : Array.from(v as ArrayLike<number>))\n    const kinds: Record<string, string> = { Ink: 'ink', Line: 'line', Square: 'square', Circle: 'circle', Polygon: 'polygon', PolyLine: 'polyline' }\n    for (let i = annots.length - 1; i >= 0; i--) {\n      const a = annots[i]\n      const type = kinds[a?.subtype]\n      if (!type || !Array.isArray(a.rect)) continue\n      const objNum = parseInt(String(a.id), 10)\n      if (!Number.isFinite(objNum) || pending.has(objNum)) continue\n      const [x1, y1, x2, y2] = [Math.min(a.rect[0], a.rect[2]), Math.min(a.rect[1], a.rect[3]), Math.max(a.rect[0], a.rect[2]), Math.max(a.rect[1], a.rect[3])]\n      let lines: number[][] = []\n      if (type === 'ink') lines = (a.inkLists ?? []).map(flat)\n      else if (type === 'line') lines = [flat(a.lineCoordinates)]\n      else if (type === 'polygon') { const v = flat(a.vertices); lines = [v.length ? [...v, v[0]!, v[1]!] : []] }\n      else if (type === 'polyline') lines = [flat(a.vertices)]\n      else if (type === 'square') lines = [[x1, y1, x2, y1, x2, y2, x1, y2, x1, y1]]\n      else {\n        const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = (x2 - x1) / 2, ry = (y2 - y1) / 2, ring: number[] = []\n        for (let k = 0; k <= 48; k++) ring.push(cx + rx * Math.cos((k / 48) * 2 * Math.PI), cy + ry * Math.sin((k / 48) * 2 * Math.PI))\n        lines = [ring]\n      }\n      if (!lines.some((l) => l.length >= 2 && near(l))) continue\n      applyEditOpsRef.current([{ op: 'deleteSavedAnnot', annot: { pageIndex: origIdx, objNum, type, rect: [a.rect[0], a.rect[1], a.rect[2], a.rect[3]] } } as Op])\n      showDeletedToast()\n      return true\n    }\n    return false\n  }\n"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] eraser like a picture eraser (shim/runtime/pdf-pencil.ts): only the part of a pen stroke the eraser\n  // rubs over goes; the rest stays as separate strokes. Pen strokes of this session and Ink annotations saved in the\n  // file alike (a saved one becomes a pending drawing of its remaining pieces). One undo step per rub (rubKey).\n  ;(window as any).__aeEraseInkPart = async (clientX: number, clientY: number, rubKey: string): Promise<boolean> => {\n    // the editor checks an edit against its state as of the last render: wait for the one the last erase caused\n    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))\n    const pageEl = document.elementsFromPoint(clientX, clientY).find((n) => (n as HTMLElement).classList?.contains('pdf-page')) as HTMLElement | undefined\n    if (!pageEl || !doc) return false\n    const origIdx = Number(pageEl.dataset.page)\n    if (!Number.isFinite(origIdx)) return false\n    const box = pageEl.getBoundingClientRect()\n    const [px, py] = viewToPdf(pageGeom(origIdx), (clientX - box.left) / scale, (clientY - box.top) / scale)\n    const r = ((window as any).__aeEraserSize ?? 12) / scale\n    // the points of a stroke, with points added on long segments so that a cut falls where the eraser is\n    const dense = (pts: ArrayLike<number>): number[] => {\n      const out: number[] = []\n      for (let i = 0; i + 1 < pts.length; i += 2) {\n        const ax = pts[i]!, ay = pts[i + 1]!\n        out.push(ax, ay)\n        if (i + 3 < pts.length) {\n          const bx = pts[i + 2]!, by = pts[i + 3]!, n = Math.ceil(Math.hypot(bx - ax, by - ay) / (r / 2))\n          for (let k = 1; k < n; k++) out.push(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n)\n        }\n      }\n      return out\n    }\n    const hit = (d: number[]) => { for (let i = 0; i + 1 < d.length; i += 2) if (Math.hypot(d[i]! - px, d[i + 1]! - py) <= r) return true; return false }\n    const cut = (d: number[]): number[][] => {\n      const runs: number[][] = []; let cur: number[] = []\n      for (let i = 0; i + 1 < d.length; i += 2) {\n        if (Math.hypot(d[i]! - px, d[i + 1]! - py) <= r) { if (cur.length >= 4) runs.push(cur); cur = [] }\n        else cur.push(d[i]!, d[i + 1]!)\n      }\n      if (cur.length >= 4) runs.push(cur)\n      return runs\n    }\n    const ops: Op[] = []\n    for (const d of drawingsRef.current) {\n      const inp: any = d.input\n      if (inp.kind !== 'ink' || inp.pageIndex !== origIdx || d.formWidgetId) continue\n      const ds = (inp.paths as number[][]).map(dense)\n      if (!ds.some(hit)) continue\n      const paths = ds.flatMap(cut)\n      ops.push({ op: 'removeDrawing', id: d.id } as Op)\n      if (paths.length) ops.push({ op: 'addDrawing', drawing: { ...inp, paths } } as Op)\n    }\n    if (!ops.length) {\n      const pending = new Set(annotDeletesRef.current.map((x) => x.annot.objNum))\n      let annots: any[] = []\n      try { annots = (await (await doc.getPage(origIdx + 1)).getAnnotations()) as any[] } catch { return false }\n      const flat = (v: any): number[] => (!v ? [] : Array.isArray(v) && typeof v[0] === 'object' ? v.flatMap((q: any) => [q.x, q.y]) : Array.from(v as ArrayLike<number>))\n      for (let i = annots.length - 1; i >= 0; i--) {\n        const a = annots[i]\n        if (a?.subtype !== 'Ink' || !Array.isArray(a.rect)) continue\n        const objNum = parseInt(String(a.id), 10)\n        if (!Number.isFinite(objNum) || pending.has(objNum)) continue\n        const ds = ((a.inkLists ?? []) as any[]).map((l) => dense(flat(l)))\n        if (!ds.some(hit)) continue\n        const paths = ds.flatMap(cut)\n        const c = a.color && a.color.length >= 3 ? [a.color[0] / 255, a.color[1] / 255, a.color[2] / 255] : [0, 0, 0]\n        ops.push({ op: 'deleteSavedAnnot', annot: { pageIndex: origIdx, objNum, type: 'ink', rect: [a.rect[0], a.rect[1], a.rect[2], a.rect[3]] } } as Op)\n        if (paths.length) ops.push({ op: 'addDrawing', drawing: { kind: 'ink', pageIndex: origIdx, color: c as [number, number, number], width: Number(a.borderStyle?.width) || 1, ...(typeof a.opacity === 'number' && a.opacity < 1 ? { opacity: a.opacity } : {}), paths } } as Op)\n        break\n      }\n    }\n    if (!ops.length) return false\n    applyEditOpsRef.current(ops, { coalesceKey: rubKey })\n    return true\n  }\n"],
    ["} } as Op])\n      showDeletedToast()\n      return true\n",
     "} } as Op])\n      return true\n"],
    ["      !redactionRequestInFlightRef.current,\n    () => void save(true),\n",
     "      !redactionRequestInFlightRef.current &&\n      !(globalThis as any).__aePdfBusy?.(filePath),\n    () => void save(true),\n"],
    ["  const recoveryCopies = useRecoveryCopies({\n    wanted: () =>\n      ordinaryDirty &&\n",
     "  const recoveryCopies = useRecoveryCopies({\n    wanted: () =>\n      ordinaryDirty &&\n      !(globalThis as any).__aeBigDoc?.(filePath) &&\n"],
    ["  ;(window as any).__aeEraseSavedInk = async (clientX: number, clientY: number): Promise<boolean> => {\n",
     "  ;(window as any).__aeEraseSavedInk = async (clientX: number, clientY: number, noInk = false): Promise<boolean> => {\n"],
    ["      if (!type || !Array.isArray(a.rect)) continue\n      const objNum = parseInt(String(a.id), 10)\n      if (!Number.isFinite(objNum) || pending.has(objNum)) continue\n      const [x1,",
     "      if (!type || !Array.isArray(a.rect)) continue\n      if (noInk && type === 'ink') continue // the eraser rubbing: pen strokes lose only the part rubbed (__aeEraseInkPart)\n      const objNum = parseInt(String(a.id), 10)\n      if (!Number.isFinite(objNum) || pending.has(objNum)) continue\n      const [x1,"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] the Pencil highlighter (shim/runtime/pdf-pencil.ts): the text it was drawn over gets the editor's own\n  // highlight (applyMarkup reads the window's selection), in the highlighter color chosen on the selection bar\n  ;(window as any).__aeApplyHighlight = () => applyMarkup('highlight')\n  ;(window as any).__aeHighlightColor = () => highlightColor\n"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] the eraser on a text highlight (the Pencil highlighter's, or one made from a selection): it goes\n  ;(window as any).__aeEraseHighlightAt = async (clientX: number, clientY: number): Promise<boolean> => {\n    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))\n    const pageEl = document.elementsFromPoint(clientX, clientY).find((n) => (n as HTMLElement).classList?.contains('pdf-page')) as HTMLElement | undefined\n    if (!pageEl || !doc) return false\n    const origIdx = Number(pageEl.dataset.page)\n    if (!Number.isFinite(origIdx)) return false\n    const box = pageEl.getBoundingClientRect()\n    const [px, py] = viewToPdf(pageGeom(origIdx), (clientX - box.left) / scale, (clientY - box.top) / scale)\n    const inQuad = (q: ArrayLike<number>) => {\n      for (let i = 0; i + 7 < q.length; i += 8) {\n        const xs = [q[i]!, q[i + 2]!, q[i + 4]!, q[i + 6]!], ys = [q[i + 1]!, q[i + 3]!, q[i + 5]!, q[i + 7]!]\n        // a little beyond the text box: an underline or a squiggle sits on its lower edge\n        if (px >= Math.min(...xs) - 2 && px <= Math.max(...xs) + 2 && py >= Math.min(...ys) - 4 && py <= Math.max(...ys) + 4) return true\n      }\n      return false\n    }\n    // [AllEditor] 밑줄 · 물결 밑줄 · 취소선 go the same way as a highlight\n    const aeMarkKinds: Record<string, string> = { Highlight: 'highlight', Underline: 'underline', Squiggly: 'squiggly', StrikeOut: 'strikeout' }\n    const mine = markupsRef.current.find((m) => m.pageIndex === origIdx && Object.values(aeMarkKinds).includes(m.type) && m.quads.some(inQuad))\n    if (mine) { applyEditOpsRef.current([{ op: 'removeMarkup', id: mine.id } as Op]); return true }\n    const pending = new Set(annotDeletesRef.current.map((x) => x.annot.objNum))\n    let annots: any[] = []\n    try { annots = (await (await doc.getPage(origIdx + 1)).getAnnotations()) as any[] } catch { return false }\n    for (let i = annots.length - 1; i >= 0; i--) {\n      const a = annots[i]\n      const aeKind = aeMarkKinds[a?.subtype]\n      if (!aeKind || !Array.isArray(a.rect)) continue\n      const objNum = parseInt(String(a.id), 10)\n      if (!Number.isFinite(objNum) || pending.has(objNum)) continue\n      const q = a.quadPoints ? Array.from(a.quadPoints as ArrayLike<number>) : [a.rect[0], a.rect[3], a.rect[2], a.rect[3], a.rect[0], a.rect[1], a.rect[2], a.rect[1]]\n      if (!inQuad(q)) continue\n      applyEditOpsRef.current([{ op: 'deleteSavedAnnot', annot: { pageIndex: origIdx, objNum, type: aeKind, rect: [a.rect[0], a.rect[1], a.rect[2], a.rect[3]] } } as Op])\n      return true\n    }\n    return false\n  }\n"],
    ["            onClick={() => applyMarkup('highlight')}\n",
     "            // [AllEditor] with no text selected it is the Pencil highlighter (shim/runtime/pdf-pencil.ts)\n            onClick={() => { if ((window as any).__aeHighlighterClick?.() === true) return; applyMarkup('highlight') }}\n"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] the ribbon's 펜 ▾ (shim/runtime/pdf-pencil.ts): the pen's color from the editor's own list\n  ;(window as any).__aeDrawColor = () => drawColor\n  ;(window as any).__aeSetDrawColor = (c: [number, number, number]) => setDrawColor(c)\n  ;(window as any).__aeDrawColors = DRAW_COLORS\n"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] a big PDF opens without the page thumbnails (shim/runtime/pdf-pencil.ts): drawing a hundred big scans\n  // into them kept the page busy and the Pencil's strokes came late and broken\n  ;(window as any).__aeCloseSidebar = () => setSidebar(null)\n"],
    ["  applyEditOpsRef.current = applyEditOps\n",
     "  applyEditOpsRef.current = applyEditOps\n  // [AllEditor] the eraser picks whole marks and asks before removing them (shim/runtime/pdf-pencil.ts): what is saved in\n  // the file under a screen point (a pen stroke, line, box, ellipse, polygon or text highlight), with its box on screen,\n  // and one undo step for everything picked\n  const aeSavedCache = new Map<number, any[]>()\n  ;(window as any).__aeFindSavedAt = async (clientX: number, clientY: number, tolPx: number, fresh: boolean) => {\n    const pageEl = document.elementsFromPoint(clientX, clientY).find((n) => (n as HTMLElement).classList?.contains('pdf-page')) as HTMLElement | undefined\n    if (!pageEl || !doc) return null\n    const origIdx = Number(pageEl.dataset.page)\n    if (!Number.isFinite(origIdx)) return null\n    const box = pageEl.getBoundingClientRect()\n    const [px, py] = viewToPdf(pageGeom(origIdx), (clientX - box.left) / scale, (clientY - box.top) / scale)\n    const tol = tolPx / scale\n    const toClient = (r: [number, number, number, number]) => { const c = pdfRectToCss(pageGeom(origIdx), r, scale); return { left: box.left + c.left, top: box.top + c.top, width: c.width, height: c.height } }\n    // a pending highlight (not saved yet)\n    const inQuads = (q: ArrayLike<number>) => {\n      for (let i = 0; i + 7 < q.length; i += 8) {\n        const xs = [q[i]!, q[i + 2]!, q[i + 4]!, q[i + 6]!], ys = [q[i + 1]!, q[i + 3]!, q[i + 5]!, q[i + 7]!]\n        if (px >= Math.min(...xs) - tol && px <= Math.max(...xs) + tol && py >= Math.min(...ys) - tol && py <= Math.max(...ys) + tol) return true\n      }\n      return false\n    }\n    for (const m of markupsRef.current) {\n      if (m.pageIndex !== origIdx || !m.quads.some(inQuads)) continue\n      const all = m.quads.flat(), xs = all.filter((_, i) => i % 2 === 0), ys = all.filter((_, i) => i % 2 === 1)\n      return { key: 'm' + m.id, markupId: m.id, rect: toClient([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]) }\n    }\n    if (fresh || !aeSavedCache.has(origIdx)) {\n      try { aeSavedCache.set(origIdx, (await (await doc.getPage(origIdx + 1)).getAnnotations()) as any[]) } catch { return null }\n    }\n    const annots = aeSavedCache.get(origIdx) ?? []\n    const pending = new Set(annotDeletesRef.current.map((x) => x.annot.objNum))\n    const near = (pts: ArrayLike<number>) => {\n      for (let i = 0; i + 1 < pts.length; i += 2) {\n        const ax = pts[i]!, ay = pts[i + 1]!\n        const bx = i + 3 < pts.length ? pts[i + 2]! : ax, by = i + 3 < pts.length ? pts[i + 3]! : ay\n        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy\n        const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0\n        if (Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) <= tol) return true\n      }\n      return false\n    }\n    const flat = (v: any): number[] => (!v ? [] : Array.isArray(v) && typeof v[0] === 'object' ? v.flatMap((q: any) => [q.x, q.y]) : Array.from(v as ArrayLike<number>))\n    const kinds: Record<string, string> = { Ink: 'ink', Line: 'line', Square: 'square', Circle: 'circle', Polygon: 'polygon', PolyLine: 'polyline', Highlight: 'highlight', Underline: 'underline', Squiggly: 'squiggly', StrikeOut: 'strikeout' }\n    for (let i = annots.length - 1; i >= 0; i--) {\n      const a = annots[i]\n      const type = kinds[a?.subtype]\n      if (!type || !Array.isArray(a.rect)) continue\n      const objNum = parseInt(String(a.id), 10)\n      if (!Number.isFinite(objNum) || pending.has(objNum)) continue\n      const [x1, y1, x2, y2] = [Math.min(a.rect[0], a.rect[2]), Math.min(a.rect[1], a.rect[3]), Math.max(a.rect[0], a.rect[2]), Math.max(a.rect[1], a.rect[3])]\n      let hit = false\n      if (type === 'highlight' || type === 'underline' || type === 'squiggly' || type === 'strikeout') hit = inQuads(a.quadPoints ? Array.from(a.quadPoints as ArrayLike<number>) : [x1, y2, x2, y2, x1, y1, x2, y1])\n      else if (type === 'ink') hit = ((a.inkLists ?? []) as any[]).some((l) => near(flat(l)))\n      else if (type === 'line') hit = near(flat(a.lineCoordinates))\n      else if (type === 'polygon') { const v = flat(a.vertices); hit = near(v.length ? [...v, v[0]!, v[1]!] : []) }\n      else if (type === 'polyline') hit = near(flat(a.vertices))\n      else if (type === 'square') hit = near([x1, y1, x2, y1, x2, y2, x1, y2, x1, y1])\n      else { const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = (x2 - x1) / 2, ry = (y2 - y1) / 2, ring: number[] = []; for (let k = 0; k <= 48; k++) ring.push(cx + rx * Math.cos((k / 48) * 2 * Math.PI), cy + ry * Math.sin((k / 48) * 2 * Math.PI)); hit = near(ring) }\n      if (!hit) continue\n      return { key: 's' + objNum, annot: { pageIndex: origIdx, objNum, type, rect: [a.rect[0], a.rect[1], a.rect[2], a.rect[3]] }, rect: toClient([x1, y1, x2, y2]) }\n    }\n    return null\n  }\n  ;(window as any).__aeDeleteItems = (items: Array<{ drawingId?: string; markupId?: string; annot?: any }>) => {\n    const ops: Op[] = []\n    for (const it of items) {\n      if (it.drawingId) ops.push({ op: 'removeDrawing', id: it.drawingId } as Op)\n      else if (it.markupId) ops.push({ op: 'removeMarkup', id: it.markupId } as Op)\n      else if (it.annot) ops.push({ op: 'deleteSavedAnnot', annot: it.annot } as Op)\n    }\n    if (ops.length) applyEditOpsRef.current(ops)\n    aeSavedCache.clear()\n    return ops.length\n  }\n"],
    ["    el.addEventListener('wheel', onWheel, { passive: false })\n    return () => el.removeEventListener('wheel', onWheel)\n  })\n",
     "    el.addEventListener('wheel', onWheel, { passive: false })\n    return () => el.removeEventListener('wheel', onWheel)\n  })\n  // [AllEditor] the pinch (shim/runtime/pinch.ts): the pages are stretched while the fingers move, and the zoom is set\n  // once, when they lift, anchored where they were\n  ;(window as any).__aeZoomTo = (target: number, clientX: number, clientY: number) => {\n    const el = scrollRef.current\n    if (!el) return\n    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, target))\n    const committed = layoutRef.current.scale\n    if (Math.abs(next - committed) < 0.005) return\n    fitModeRef.current = null\n    setZoomChosen(true)\n    queuedScaleRef.current = next\n    const box = el.getBoundingClientRect()\n    anchorZoomScroll(next, clientX - box.left, clientY - box.top)\n    setScale(next)\n  }\n"],
    ["    addBookmarkForCurrentPage()\n    return true\n  }\n",
     "    addBookmarkForCurrentPage()\n    return true\n  }\n  // [AllEditor] \ud14d\uc2a4\ud2b8 \ub123\uae30 typed on the page itself (shim/runtime/pdf-pencil.ts): the text with its first line's baseline\n  // at a point of a page (unscaled page units), in the dialog's last size, color and alignment; false: no font for it\n  ;(window as any).__aeTextAt = async (origIdx: number, vx: number, vy: number, text: string): Promise<boolean> => {\n    const drawable = await window.pdfApi.canDrawText(text).catch(() => true)\n    if (!drawable) {\n      showNotice(t('textInsertNoFont'))\n      return false\n    }\n    const geom = pageGeom(origIdx)\n    applyEditOps([\n      {\n        op: 'addTextInsert',\n        input: {\n          ...textInsertConfig(text, staticTextSize, hexTo255(staticTextColor), staticTextAlign),\n          pageIndex: origIdx,\n          origin: viewToPdf(geom, vx, vy),\n          rotate: ((geom.rot % 360) + 360) % 360,\n        },\n      },\n    ])\n    return true\n  }\n  ;(window as any).__aeTextStyle = () => ({ size: staticTextSize, color: staticTextColor, align: staticTextAlign, scale })\n"],
    ["  // [AllEditor] the big-PDF pen layer (shim/runtime/pdf-pencil.ts): the Pencil draws on a layer of its own while it\n",
     "  // [AllEditor] \uc62c\uac00\ubbf8 like GoodNotes (shim/runtime/pdf-pencil.ts): what the loop holds turned, made bigger or smaller,\n  // moved, recolored or copied, in one undo step. The change is given on the screen (move dx/dy, scale k and turn\n  // `deg` about a screen point), each point going page \u2192 screen \u2192 changed \u2192 page, so a turned page works the same.\n  const aeLassoInput = (origIdx: number, it: any): any => {\n    if (it.drawingId) {\n      const d = drawingsRef.current.find((x) => x.id === it.drawingId)\n      return d ? { ...(d.input as any) } : null\n    }\n    const sv = it.saved\n    if (!sv) return null\n    const base = { pageIndex: origIdx, color: sv.color, width: sv.width }\n    const pairs = (v: number[]) => v.reduce((o: number[][], x: number, i: number) => (i % 2 ? o[o.length - 1]!.push(x) : o.push([x]), o), [])\n    if (sv.type === 'ink' && sv.inkLists.length) return { ...base, kind: 'ink', paths: sv.inkLists, ...(sv.opacity !== undefined ? { opacity: sv.opacity } : {}) }\n    if (sv.type === 'square') return { ...base, kind: 'rect', rect: sv.rect }\n    if (sv.type === 'circle') return { ...base, kind: 'ellipse', rect: sv.rect }\n    if (sv.type === 'line' && sv.line.length >= 4) return { ...base, kind: 'line', from: [sv.line[0], sv.line[1]], to: [sv.line[2], sv.line[3]] }\n    if (sv.type === 'polygon' && sv.vertices.length >= 6) return { ...base, kind: 'polygon', vertices: pairs(sv.vertices) }\n    return null\n  }\n  /** a drawing with every point passed through T (page units), its line width times k, turned shapes as outlines */\n  const aeLassoMap = (d: any, T: (x: number, y: number) => [number, number], k: number, turned: boolean, pageIndex: number, color?: [number, number, number]): any => {\n    const out: any = { ...d, pageIndex, ...(color ? { color } : {}) }\n    if (typeof d.width === 'number') out.width = Math.max(0.25, d.width * k)\n    const P = (v: number[]) => { const o: number[] = []; for (let i = 0; i + 1 < v.length; i += 2) o.push(...T(v[i]!, v[i + 1]!)); return o }\n    if (d.kind === 'ink') out.paths = d.paths.map(P)\n    else if ((d.kind === 'rect' || d.kind === 'ellipse') && Array.isArray(d.rect)) {\n      const [x0, y0, x1, y1] = d.rect as number[]\n      if (!turned) { const q = P([x0!, y0!, x1!, y1!]); out.rect = [Math.min(q[0]!, q[2]!), Math.min(q[1]!, q[3]!), Math.max(q[0]!, q[2]!), Math.max(q[1]!, q[3]!)] }\n      else if (d.kind === 'rect') { delete out.rect; out.kind = 'polygon'; const q = P([x0!, y0!, x1!, y0!, x1!, y1!, x0!, y1!]); out.vertices = [[q[0], q[1]], [q[2], q[3]], [q[4], q[5]], [q[6], q[7]]] }\n      else {\n        delete out.rect; out.kind = 'ink'\n        const cx = (x0! + x1!) / 2, cy = (y0! + y1!) / 2, rx = (x1! - x0!) / 2, ry = (y1! - y0!) / 2, e: number[] = []\n        for (let i = 0; i <= 72; i++) { const a = (i / 72) * Math.PI * 2; e.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a)) }\n        out.paths = [P(e)]\n      }\n    } else if (d.from && d.to) { out.from = T(d.from[0], d.from[1]); out.to = T(d.to[0], d.to[1]) }\n    else if (Array.isArray(d.vertices)) out.vertices = d.vertices.map((v: number[]) => T(v[0]!, v[1]!))\n    else if (Array.isArray(d.point)) out.point = T(d.point[0], d.point[1])\n    else if (Array.isArray(d.at)) out.at = T(d.at[0], d.at[1])\n    else if (Array.isArray(d.rect)) { const q = P(d.rect); out.rect = [Math.min(q[0]!, q[2]!), Math.min(q[1]!, q[3]!), Math.max(q[0]!, q[2]!), Math.max(q[1]!, q[3]!)] }\n    delete out.localId\n    return out\n  }\n  const aeScreenT = (origIdx: number, t: { dx?: number; dy?: number; k?: number; deg?: number; cx?: number; cy?: number }) => {\n    const pageEl = document.querySelector(`.pdf-page[data-page=\"${origIdx}\"]`) as HTMLElement | null\n    if (!pageEl) return null\n    const box = pageEl.getBoundingClientRect(), geom = pageGeom(origIdx)\n    const k = t.k ?? 1, a = ((t.deg ?? 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a)\n    const cx = t.cx ?? 0, cy = t.cy ?? 0, dx = t.dx ?? 0, dy = t.dy ?? 0\n    return (x: number, y: number): [number, number] => {\n      const [vx, vy] = pdfToView(geom, x, y)\n      const sx = box.left + vx * scale - cx, sy = box.top + vy * scale - cy\n      const qx = cx + dx + k * (sx * cos - sy * sin), qy = cy + dy + k * (sx * sin + sy * cos)\n      return viewToPdf(geom, (qx - box.left) / scale, (qy - box.top) / scale) as [number, number]\n    }\n  }\n  ;(window as any).__aeLassoTransform = (sel: { origIdx: number; items: any[] }, t: { dx?: number; dy?: number; k?: number; deg?: number; cx?: number; cy?: number; color?: [number, number, number] }): number => {\n    const T = aeScreenT(sel.origIdx, t)\n    if (!T) return 0\n    const turned = Math.abs((t.deg ?? 0) % 360) > 0.01\n    const ops: Op[] = []\n    for (const it of sel.items) {\n      if (it.markupId) { if (t.color) ops.push({ op: 'recolorMarkup', id: it.markupId, color: t.color } as Op); continue }\n      const d = aeLassoInput(sel.origIdx, it)\n      if (!d) continue\n      const next = aeLassoMap(d, T, t.k ?? 1, turned, sel.origIdx, t.color)\n      if (it.drawingId) ops.push({ op: 'removeDrawing', id: it.drawingId } as Op)\n      else ops.push({ op: 'deleteSavedAnnot', annot: it.annot } as Op)\n      ops.push({ op: 'addDrawing', drawing: next } as Op)\n    }\n    if (ops.length) applyEditOpsRef.current(ops)\n    return ops.length\n  }\n  /** what the loop holds, as drawings in page units (\ubcf5\uc0ac) */\n  ;(window as any).__aeLassoCopy = (sel: { origIdx: number; items: any[] }): any[] =>\n    sel.items.map((it) => aeLassoInput(sel.origIdx, it)).filter(Boolean)\n  /** copied drawings put on the page at a screen point, their middle there (\ubd99\uc5ec\ub123\uae30, \ubcf5\uc81c) */\n  ;(window as any).__aeLassoPaste = (inputs: any[], clientX: number, clientY: number): number => {\n    const pageEl = document.elementsFromPoint(clientX, clientY).find((n) => (n as HTMLElement).classList?.contains('pdf-page')) as HTMLElement | undefined\n    const origIdx = pageEl ? Number(pageEl.dataset.page) : NaN\n    if (!pageEl || !Number.isFinite(origIdx) || !inputs.length) return 0\n    const geom = pageGeom(origIdx), box = pageEl.getBoundingClientRect()\n    const all: number[] = []\n    const take = (v: any) => { if (Array.isArray(v) && typeof v[0] === 'number') all.push(...v); else if (Array.isArray(v)) v.forEach(take) }\n    for (const d of inputs) { take(d.paths); take(d.rect); take(d.from); take(d.to); take(d.vertices); take(d.point); take(d.at) }\n    const xs = all.filter((_, i) => i % 2 === 0), ys = all.filter((_, i) => i % 2 === 1)\n    if (!xs.length) return 0\n    const mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2\n    const [tx, ty] = viewToPdf(geom, (clientX - box.left) / scale, (clientY - box.top) / scale)\n    const T = (x: number, y: number): [number, number] => [x - mx + tx, y - my + ty]\n    const ops = inputs.map((d) => ({ op: 'addDrawing', drawing: aeLassoMap(d, T, 1, false, origIdx) }) as Op)\n    applyEditOpsRef.current(ops)\n    return ops.length\n  }\n  // [AllEditor] the big-PDF pen layer (shim/runtime/pdf-pencil.ts): the Pencil draws on a layer of its own while it\n"],
    ["                const rowVisible = visibleRows.has(r)\n",
     "                const rowVisible = visibleRows.has(r)\n                // [AllEditor] a long PDF (thousands of pages): a row far from the screen is only a box of its size (its pages'\n                // boxes, which the page numbers, scrolling and the app's own page drawing use). Drawn in full, every edit\n                // (each Pencil stroke put in) made the editor go over all of them: ~0.4 s on an iPad for 3341 pages.\n                if (!rowVisible && rows.length > 150) {\n                  return (\n                    <div key={r} ref={setRowRef(r)} data-idx={r} className=\"pdf-row\">\n                      {row.map((origIdx) => {\n                        const size = dispSize(origIdx)\n                        return (\n                          <div\n                            key={origIdx}\n                            data-page={origIdx}\n                            className=\"pdf-page\"\n                            style={{ width: Math.floor(size.width * scale), height: Math.floor(size.height * scale), '--scale-factor': scale } as CSSProperties}\n                          >\n                            <div className=\"pdf-page-content\" />\n                          </div>\n                        )\n                      })}\n                    </div>\n                  )\n                }\n"],
    ["  const setAiOpen = useCallback((open: boolean) => setAiCollapsed(!open), [])\n",
     "  const setAiOpen = useCallback((open: boolean) => setAiCollapsed(!open), [])\n  // [AllEditor] the writing screen's AI button (shim/runtime/native-host.ts): the AI panel on the left, open or closed\n  ;(window as any).__aeSetAiOpen = setAiOpen\n  ;(window as any).__aeAiOpen = () => aiPanelOpen\n"],
  ],
  'apps/slides/src/renderer/App.tsx': [
    ['              <ZoomControls zoom={zoom} onPreview={previewZoom} />\n            </div>',
     '              <ZoomControls zoom={zoom} onPreview={previewZoom} />\n              <button className=\"zoom-btn ae-fit-width\" data-tip={lang === "ko" ? "폭 맞춤" : "Fit to width"} aria-label={lang === "ko" ? "폭 맞춤" : "Fit to width"} onClick={zoomToFit}><svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" strokeWidth=\"1.9\" strokeLinecap=\"round\" strokeLinejoin=\"round\"><path d=\"M3 5v14M21 5v14M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3\"/></svg></button>\n            </div>'],
  ],
  // PowerPoint's save button: usable whenever a deck is open (as in Word), not only while the deck is marked
  // dirty — with AutoSave on, or while a text box is being edited, it stayed greyed out
  'apps/slides/src/renderer/components/Ribbon.tsx': [
    ["          disabled={!dirty}\n          onClick={onSave}", "          disabled={!hasDoc}\n          onClick={onSave}"],
  ],
  // saved-annotation deletes know Ink (the eraser's pen strokes) besides markups, notes and polygons
  'apps/pdf/src/main/annot-delete.ts': [
    ['  polygon: 7, // FPDF_ANNOT_POLYGON\n', '  polygon: 7, // FPDF_ANNOT_POLYGON\n  ink: 15, line: 4, square: 5, circle: 6, polyline: 8, // FPDF_ANNOT_* (AllEditor eraser: drawings)\n'],
  ],
  'packages/ui/src/template-fonts.ts': [
    ['  return `${TEMPLATE_FONT_SCHEME}://${TEMPLATE_FONT_HOST}/${encodeURIComponent(file)}`',
     '  return `/hwp/studio/fonts/tpl/${encodeURIComponent(file)}` // AllEditor: bundled copy (office/hwp/studio/fonts/tpl)'],
  ],
}
for (const [file, edits] of Object.entries(SOURCE_EDITS)) {
  run('git', ['checkout', '--', file], upstream)
  const p = join(upstream, file)
  let code = readFileSync(p, 'utf8')
  for (const [from, to] of edits) {
    if (!code.includes(from)) throw new Error(`${file} changed upstream; cannot apply: ${from.slice(0, 60)}`)
    code = code.replace(from, to)
  }
  writeFileSync(p, code)
}

/**
 * A copy of the 이음오피스 xlsx engine with the WASI-only branches GenOffice later added upstream (its engine runs
 * in a browser too): no `std::env::temp_dir` (panics on WASI), worksheet indexing inline instead of on a thread.
 * Native builds of the same source behave exactly as before; every edit must apply.
 */
function wasiEngineCopy(crate) {
  const src = join(upstream, 'apps/sheets/native/xlsx-engine'), dst = join(crate, 'xlsx-engine')
  rmSync(dst, { recursive: true, force: true })
  cpSync(src, dst, { recursive: true, filter: (p) => !p.includes('/target') })
  const lib = join(dst, 'src/lib.rs')
  let code = readFileSync(lib, 'utf8')
  const edits = [
    ['let path = std::env::temp_dir().join(format!("genspark-ai-excel-{session_id}"));',
     'let path = wasi_safe_temp_dir().join(format!("genspark-ai-excel-{session_id}"));'],
    ['    fn ensure_parser(&mut self, sheet_index: usize) -> Result<(), SidecarError> {\n        let runtime = &mut self.runtimes[sheet_index];\n        if runtime.handle.is_some() {',
     '    fn ensure_parser(&mut self, sheet_index: usize) -> Result<(), SidecarError> {\n        let runtime = &mut self.runtimes[sheet_index];\n        // WASI: indexed inline once; complete (or failed) means done\n        let indexed_inline = cfg!(target_os = "wasi")\n            && runtime.state.0.lock().map(|i| i.complete || i.error.is_some()).unwrap_or(false);\n        if runtime.handle.is_some() || indexed_inline {'],
    ['        let handle = thread::Builder::new()\n            .name(format!("xlsx-index-{sheet_index}"))\n            .spawn(move || {',
     '        let index_job = move || {'],
    ['                    condition.notify_all();\n                }\n            })?;\n        runtime.handle = Some(handle);',
     '                    condition.notify_all();\n                }\n            };\n        if cfg!(target_os = "wasi") {\n            index_job(); // wasm32-wasip1 has no threads\n        } else {\n            runtime.handle = Some(\n                thread::Builder::new().name(format!("xlsx-index-{sheet_index}")).spawn(index_job)?,\n            );\n        }'],
  ]
  for (const [from, to] of edits) {
    if (!code.includes(from)) throw new Error('xlsx engine lib.rs changed upstream; cannot apply: ' + from.slice(0, 70))
    code = code.replace(from, to)
  }
  code += `
/// \`std::env::temp_dir\` panics on WASI: there the host maps a directory named in \`TMPDIR\` (\`/tmp\` when unset).
fn wasi_safe_temp_dir() -> PathBuf {
    if cfg!(target_os = "wasi") {
        std::env::var_os("TMPDIR").map_or_else(|| PathBuf::from("/tmp"), PathBuf::from)
    } else {
        std::env::temp_dir()
    }
}
`
  writeFileSync(lib, code)
  return dst
}

/** The sidecar's main.rs as a module of the wasm wrapper (native/xlsx-wasm/src/lib.rs); every edit must apply. */
function patchSidecarMain(src) {
  const edits = [
    // responses go to an in-memory buffer the wrapper drains after each request
    ['type SharedOutput = Arc<Mutex<BufWriter<io::Stdout>>>;', 'pub(crate) type SharedOutput = Arc<Mutex<Vec<u8>>>;'],
    ['fn write_response(', 'pub(crate) fn write_response('],
    // wasm32-wasip1 has no threads: run the recalc worker inline (its reply lands in the buffer)
    ['        let spawned = thread::Builder::new()\n            .name("xlsx-recalc".into())\n            .spawn(move || {',
     '        let spawned: Result<(), std::io::Error> = Ok((move || {'],
    ['                let _ = write_response(&output, &response);\n            });\n        match spawned {',
     '                let _ = write_response(&output, &response);\n            })());\n        match spawned {'],
    ['fn main() {', 'fn _stdio_main() {'],
    ['#[cfg(test)]\nfn handle_line(', 'pub(crate) fn handle_line('],
    ['struct RecalcWorker {', 'pub(crate) struct RecalcWorker {'],
    ['\nstruct Response {', '\npub(crate) struct Response {'],
    ['struct CancelledRequests(', 'pub(crate) struct CancelledRequests('],
    ['struct InFlightRequest(', 'pub(crate) struct InFlightRequest('],
  ]
  for (const [from, to] of edits) {
    if (!src.includes(from)) throw new Error('xlsx sidecar main.rs changed upstream; cannot apply: ' + from.slice(0, 60))
    src = src.replace(from, to)
  }
  // the stdio entry point still writes to stdout; keep it compiling against the new buffer type
  src = src.replace('let output: SharedOutput = Arc::new(Mutex::new(BufWriter::new(io::stdout())));', 'let output: SharedOutput = Arc::new(Mutex::new(Vec::new()));')
  return src.replace(/\n    fn new\(\) -> Self \{/g, '\n    pub(crate) fn new() -> Self {')
}

// 0. xlsx engine -> wasm (only needed for sheets)
mkdirSync(join(root, 'dist'), { recursive: true })
if (APPS.includes('sheets') && !existsSync(join(root, 'dist/xlsx.wasm'))) {
  const crate = join(root, '.build/xlsx-wasm')
  mkdirSync(join(crate, 'src'), { recursive: true })
  cpSync(join(root, 'native/xlsx-wasm/src/lib.rs'), join(crate, 'src/lib.rs'))
  writeFileSync(join(crate, 'src/sidecar_main.rs'), patchSidecarMain(readFileSync(join(upstream, 'apps/sheets/native/xlsx-engine/src/main.rs'), 'utf8')))
  writeFileSync(join(crate, 'Cargo.toml'), readFileSync(join(root, 'native/xlsx-wasm/Cargo.toml.tmpl'), 'utf8')
    .replace('@ENGINE@', wasiEngineCopy(crate)))
  run('rustup', ['target', 'add', 'wasm32-wasip1'], crate)
  run('cargo', ['build', '--release', '--target', 'wasm32-wasip1'], crate)
  cpSync(join(crate, 'target/wasm32-wasip1/release/xlsx_wasm.wasm'), join(root, 'dist/xlsx.wasm'))
}

// 1. shim: replaces Electron preload (window.desktop) with the in-page runtime (native bridge: office:// on the Tauri app)
const www = join(root, 'www')
rmSync(www, { recursive: true, force: true })
mkdirSync(www, { recursive: true })
const shimFile = null
// Per app: the real main-process module + how to start it. `open` = path from ?open= (launcher)
// one copy for every editor, at the top of the office folder (office/wasm): ~5 MB each instead of five copies
const PRINT_WASM = [['/app/wasm/pdfium.wasm', '../wasm/pdfium.wasm'], ['/app/wasm/harfbuzz-subset.wasm', '../wasm/harfbuzz-subset.wasm']]
const RUNTIMES = {
  docs: { file: 'docs-main', imports: 'registerDocsIpc, registerAiIpc, registerProjectIpc, openExternalDocx',
    code: 'registerDocsIpc(); registerAiIpc(); registerProjectIpc(); if (open) openExternalDocx(open)' },
  slides: { file: 'slides-main', imports: 'createSlidesView, registerAiIpc, registerProjectIpc',
    code: 'registerAiIpc(); registerProjectIpc(); createSlidesView(open)' },
  // a new spreadsheet starts from a blank backing workbook, as in the desktop shell (newSheetTab): the save pipeline
  // needs a real file, and its first Save goes through Save As (the name prompt) into Documents
  sheets: { file: 'sheets-main', imports: 'createSheetsView, registerProjectIpc, queueWorkbookForView, setSheetsNewBlank, markSheetsUnsavedNew, markSheetsUntitledPath',
    tools: "import { blankXlsxBuffer } from '" + upstream + "/packages/xlsx-gateway/src/gateway/csv-import'; import { newBlankSheet } from '" + join(root, 'shim/runtime/sheets-new.ts') + "'",
    code: 'createSheetsView(); registerProjectIpc(); if (open) queueWorkbookForView(webContents, open); else void newBlankSheet({ blankXlsxBuffer, markSheetsUnsavedNew, markSheetsUntitledPath, queueWorkbookForView, setSheetsNewBlank, webContents })' },
  pdf: { file: 'pdf-main', imports: 'createPdfView', code: 'createPdfView(open); registerAiIpc(); registerProjectIpc(); registerPdfTools(open)', tools: "import { registerPdfTools } from '" + join(root, 'shim/runtime/pdf-tools.ts') + "'; import '" + join(root, 'shim/runtime/pdf-append.ts') + "'; import { registerAiIpc, registerProjectIpc } from '" + upstream + "/apps/docs/src/main/docs-main'",
    preload: PRINT_WASM },
}
// 한글: the 이음오피스 desktop HWP app (hosts rhwp-studio). The studio is the one built in ieumoffice-ios/ (same
// 이음오피스 pin + AllEditor's iOS input patches, apps/hwp/scripts/rhwp-patches.mjs).
RUNTIMES.hwp = {
  file: 'hwp-main', imports: 'createHwpView, requestHwpSave',
  // __aeSave: the home's "save before closing?" asks the editor to save (an imported .hwp becomes .hwpx)
  code: 'registerAiIpc(); registerProjectIpc(); { const v = createHwpView(open); (globalThis as any).__aeSave = () => requestHwpSave(v.webContents, "aeImport" as any) }',
  tools: `import { registerAiIpc, registerProjectIpc } from '${upstream}/apps/docs/src/main/docs-main'`,
  // its print panel (print-layout) renders the pages with PDFium, as the PDF editor does
  preload: PRINT_WASM,
}
function prepareHwpStudio() {
  // the studio is built from the same 이음오피스 checkout as the 한글 tab around it (their bridge must match), with
  // AllEditor's overlay on top (shim/hwp-studio/README.md)
  const overlay = join(root, 'shim/hwp-studio'), hwp = join(upstream, 'apps/hwp')
  for (const [f, to] of [['rhwp-patches.mjs', 'scripts'], ['build-studio.mjs', 'scripts'], ['agent-plugin.mjs', 'studio-plugin'], ['ribbon.mjs', 'studio-plugin']]) {
    cpSync(join(overlay, f), join(hwp, to, f))
  }
  // rhwp's source for the studio: reuse the copy already downloaded for the iOS app when the checkout has none
  const cache = 'node_modules/.cache/rhwp-studio'
  if (!existsSync(join(hwp, cache)) && existsSync(join(root, 'ieumoffice-ios/apps/hwp', cache))) {
    cpSync(join(root, 'ieumoffice-ios/apps/hwp', cache), join(hwp, cache), { recursive: true })
  }
  run('npm', ['run', 'studio', '-w', '@genoffice/hwp'], upstream)
}
// bundled fonts: the folder the 한글 editor reads its font files from (studio/fonts); every editor shares it
function copyBundledFonts(studioDir) {
  cpSync(join(root, 'fonts'), join(studioDir, 'fonts'), { recursive: true, filter: (p) => !p.endsWith('.md') || p.endsWith('README.md') })
}
const bootFile = join(root, 'shim/runtime/boot.ts')

// 2. renderers
for (const app of APPS) {
  if (app === 'hwp') prepareHwpStudio()
  const appDir = join(upstream, 'apps', app)
  const out = join(www, app)
  run('npx', ['vite', 'build', '--config', 'vite.renderer.config.ts', '--outDir', out,
    '--emptyOutDir', '--base', `./`], appDir)
  if (app === 'sheets') cpSync(join(root, 'dist/xlsx.wasm'), join(out, 'xlsx.wasm'))
  if (app === 'hwp') {
    copyBundledFonts(join(out, 'studio'))
    // the 한글 engine (rhwp's wasm) starts downloading with the studio page, not after its script has run
    const sIdx = join(out, 'studio/index.html'), wasm = readdirSync(join(out, 'studio/assets')).find((n) => /^rhwp_bg-.*\.wasm$/.test(n))
    if (wasm) writeFileSync(sIdx, readFileSync(sIdx, 'utf8').replace('<head>', `<head><link rel="preload" href="./assets/${wasm}" as="fetch" type="application/wasm" crossorigin>`))
  }
  const rt = RUNTIMES[app]
  await bundleRuntime({
    upstream, outfile: join(out, 'runtime.js'), appendExports: {},
    entry: `
import '${bootFile}'
import '${upstream}/apps/${app}/src/preload/index.ts'
import { ${rt.imports} } from '${upstream}/apps/${app}/src/main/${rt.file}'
import { webContents } from '${root}/shim/runtime/electron'
${rt.tools ?? ''}
import { start } from '${root}/shim/runtime/start'
start('${app}', (open) => { ${rt.code} }, ${JSON.stringify(rt.preload ?? PRINT_WASM)})
`,
  })
  const idx = join(out, 'index.html')
  // runtime must run before the app bundle (module scripts are deferred, classic ones are not)
  writeFileSync(idx, readFileSync(idx, 'utf8').replace('<head>', '<head><script src="./runtime.js"></script>').replace(/script-src 'self'( 'wasm-unsafe-eval')?/, "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'").replace(/connect-src 'self'/, "connect-src 'self' https: wss: blob: data:")
    // iPhone: a tap into small text (the document) zoomed the whole screen in, and only a double tap outside zoomed it
    // back; the page keeps its scale (a pinch zooms the document inside the editor, shim/runtime/pinch.ts)
    .replace(/<meta name="viewport" content="[^"]*"/, '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content"'))
}

// 2b. AllEditor branding: the AI panel / ribbon entry read "AI", not the upstream product name "Genspark".
// Only these UI labels change; strings about the real Genspark provider (sign-in, credits) stay accurate.
const BRAND = [
  [/\b(ribbonAiAssistant|aiPanelTitle):"Genspark"/g, '$1:"AI"'],
  [/children:"Genspark AI"/g, 'children:"AI"'],
  // UI font served by the desktop shell's genoffice-app:// scheme -> bundled copy (www/ui-fonts, see below)
  [/genoffice-app:\/\/ui-fonts\//g, '../../ui-fonts/'],
  // panel header: [icon, "Genspark"] (Sheets, PDF)
  [/(className:"ai-panel-title",children:\[[^\]]{0,60}?),"Genspark"\]/g, '$1,"AI"]'],
]
const uiFonts = join(upstream, 'packages/ui/ui-fonts')
if (existsSync(uiFonts)) cpSync(uiFonts, join(www, 'ui-fonts'), { recursive: true, filter: (p) => !/README|\.md$/i.test(p) || p === uiFonts })
for (const app of APPS) {
  const dir = join(www, app, 'assets')
  if (!existsSync(dir)) continue
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js') || n.endsWith('.css'))) {
    const p = join(dir, f); const src = readFileSync(p, 'utf8')
    let out = src
    for (const [re, to] of BRAND) out = out.replace(re, to)
    if (out !== src) writeFileSync(p, out)
  }
}

// 3. launcher
cpSync(join(root, 'web/index.html'), join(www, 'index.html'))
cpSync(join(root, 'ieumoffice-ios/apps/mobile/src/renderer/assets/brand/alleditor-icon.svg'), join(www, 'alleditor-icon.svg'))
await bundleRuntime({
  upstream, outfile: join(www, 'home.js'),
  entry: `import '${bootFile}'\nimport '${root}/shim/home/home'\n`,
})
// 3b. 설정 › 오픈소스 라이선스: the license texts the app ships (the fonts' are in hwp/studio/fonts/licenses)
{
  const lic = join(www, 'licenses'); mkdirSync(lic, { recursive: true })
  const rhwp = join(root, 'ieumoffice-ios/apps/hwp/node_modules/.cache/rhwp-studio/v0.9.1')
  for (const [from, to] of [[join(root, 'LICENSE'), 'AllEditor-LICENSE.txt'], [join(root, 'NOTICE'), 'AllEditor-NOTICE.txt'],
    [join(upstream, 'LICENSE'), 'IeumOffice-LICENSE.txt'], [join(upstream, 'NOTICE'), 'IeumOffice-NOTICE.txt'], [join(upstream, 'LICENSE-UNICODE.txt'), 'Unicode-LICENSE.txt'],
    [join(rhwp, 'LICENSE'), 'rhwp-LICENSE.txt'], [join(rhwp, 'THIRD_PARTY_LICENSES.md'), 'rhwp-THIRD_PARTY_LICENSES.txt']]) {
    if (existsSync(from)) cpSync(from, join(lic, to)); else console.warn('license file missing:', from)
  }
}
// 4. the office suite the iOS app bundles (Xcode folder reference `office`, served on office://)
// PDFium (print panels, PDF pictures) and HarfBuzz: one shared copy for all editors
mkdirSync(join(www, 'wasm'), { recursive: true })
cpSync(join(upstream, 'node_modules/@embedpdf/pdfium/dist/pdfium.wasm'), join(www, 'wasm/pdfium.wasm'))
cpSync(join(upstream, 'node_modules/harfbuzzjs/dist/harfbuzz-subset.wasm'), join(www, 'wasm/harfbuzz-subset.wasm'))
const office = join(root, 'office')
rmSync(office, { recursive: true, force: true })
cpSync(www, office, { recursive: true })
console.log('www/ and office/ ready:', APPS.join(', '))
