import { note } from './diag'
import { devicePageUrl } from './fs'
// PDF + Apple Pencil (iPad). The PDF editor already has a freehand ink tool (주석 › 자유 그리기) whose strokes are
// saved into the PDF as ink annotations. This layer makes it work the iPad way:
//  - a pen button floats on the page: one tap arms / disarms the ink tool (it opens the 주석 tab when needed)
//  - Apple Pencil draws, a finger scrolls and zooms (once a Pencil has been used; before that a finger draws too)
//  - the palm or a finger resting on the screen while writing never adds a stroke
//  - touching a page with the Pencil while no tool is armed arms the ink tool (like Notes / Files markup)
//  - an eraser button below the pen: the Pencil or a finger rubbed over strokes deletes them; while writing, a
//    finger tap on a stroke deletes that stroke
//  - a highlighter button between them: drawn over text, the text gets a real highlight (the editor's own, in the
//    color of its selection bar); anywhere else (a scanned page) the stroke is a wide see-through marker line
// iOS reports a Pencil touch as Touch.touchType === 'stylus' and a pointer event as pointerType 'pen'.

const LASSO_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="3 2.4"><path d="M12 4c5 0 9 2.4 9 5.5S17 15 12 15 3 12.6 3 9.5 7 4 12 4z"/><path stroke-dasharray="none" d="M7 14.5c-1.5 1-2 2.6-1 3.8s3 .8 3-1"/></svg>'
const HL_PEN_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>'
const UL_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4v6a6 6 0 0 0 12 0V4"/><path d="M4 20h16"/></svg>'
const SHAPES_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="3" width="9" height="9" rx="1"/><circle cx="16.5" cy="16.5" r="4.5"/><path d="m15 3 6 8h-6" /></svg>'
const STOP_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="m8.5 8.5 7 7M15.5 8.5l-7 7"/></svg>'
const ZOOM_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="13" height="9" rx="1.5"/><path d="M6 10c1-2 2-2 3 0s2 2 3 0"/><circle cx="17" cy="17" r="3.5"/><path d="m19.5 19.5 2 2M17 15.5v3M15.5 17h3"/></svg>'
const ADD_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>'
const ADDPAGE_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 11v6M9 14h6"/></svg>'
const KO = () => { try { return (JSON.parse(localStorage.getItem('alleditor.settings') || '{}').language ?? 'ko') !== 'en' } catch { return true } }
const INK_TIPS = ['자유 그리기', 'Draw']
const ANNOTATE_TABS = ['주석', 'Annotate']

const inkButton = () =>
  [...document.querySelectorAll<HTMLButtonElement>('button.rb-big')].find((b) => INK_TIPS.includes(b.dataset.tip ?? '') || INK_TIPS.includes(b.textContent?.trim() ?? '')) ?? null
const annotateTab = () =>
  [...document.querySelectorAll<HTMLButtonElement>('button.ribbon-tab')].find((b) => ANNOTATE_TABS.includes(b.textContent?.trim() ?? '')) ?? null
const inkArmed = () => !!inkButton()?.classList.contains('active')
const drawLayer = (t: EventTarget | null) => (t instanceof Element ? t.closest('.pdf-draw-active') : null)
const onPage = (t: EventTarget | null) => (t instanceof Element ? !!t.closest('.pdf-scroll') && !t.closest('button, input, textarea, [contenteditable=true]') : false)

/** arm or disarm the ink tool through the editor's own ribbon button */
function setInk(on: boolean) {
  if (on && readMode) setReadMode(false)
  if (!on) (window as any).__aeFlushInk?.() // strokes still held (a big PDF) go in before the pen is put away
  if (inkArmed() === on) return
  const click = () => { const b = inkButton(); if (b && !b.disabled && inkArmed() !== on) b.click() }
  if (inkButton()) { click(); return }
  annotateTab()?.click()
  requestAnimationFrame(() => requestAnimationFrame(click))
}

const CSS = `
#ae-pen{position:fixed;z-index:1500;right:calc(env(safe-area-inset-right,0px) + 12px);top:calc(50% - 76px);
  width:44px;height:44px;border-radius:22px;border:1px solid rgba(128,128,128,.4);background:rgba(120,120,128,.55);color:#fff;
  display:flex;align-items:center;justify-content:center;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  touch-action:manipulation;-webkit-tap-highlight-color:transparent;padding:0}
#ae-pen.on{background:#0a84ff;border-color:#0a84ff}
#ae-eraser{position:fixed;z-index:1500;right:calc(env(safe-area-inset-right,0px) + 12px);top:calc(50% + 32px);
  width:44px;height:44px;border-radius:22px;border:1px solid rgba(128,128,128,.4);background:rgba(120,120,128,.55);color:#fff;
  display:flex;align-items:center;justify-content:center;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  touch-action:manipulation;-webkit-tap-highlight-color:transparent;padding:0}
#ae-eraser.on{background:#ff9500;border-color:#ff9500}
#ae-hl{position:fixed;z-index:1500;right:calc(env(safe-area-inset-right,0px) + 12px);top:calc(50% - 22px);
  width:44px;height:44px;border-radius:22px;border:1px solid rgba(128,128,128,.4);background:rgba(120,120,128,.55);color:#fff;
  display:flex;align-items:center;justify-content:center;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  touch-action:manipulation;-webkit-tap-highlight-color:transparent;padding:0}
#ae-hl.on{background:#f5c400;border-color:#f5c400;color:#222}
/* on the iPad the ribbon holds the tools (홈 / 주석 › 형광펜 · 펜 · 지우개): no floating buttons over the page */
html:not([data-device='phone']) #ae-pen,html:not([data-device='phone']) #ae-hl,html:not([data-device='phone']) #ae-eraser{display:none !important}
.ae-rb-tool .rb-big-icon svg{width:22px;height:22px}
.ae-pop{position:fixed;z-index:10000;display:flex;flex-direction:column;gap:1px;padding:6px;min-width:140px;border-radius:10px;
  background:var(--chrome-bg,var(--surface,#fff));color:inherit;border:1px solid rgba(128,128,128,.3);box-shadow:0 8px 28px rgba(0,0,0,.18)}
.ae-pop-item{display:flex;align-items:center;gap:10px;padding:8px 10px;border:0;background:none;color:inherit;font-size:14px;border-radius:6px;text-align:left}
.ae-pop-item:active,.ae-pop-item:hover{background:rgba(128,128,128,.15)}
.ae-pop-item.on{background:rgba(10,132,255,.14);font-weight:600}
.ae-pop-dot{width:18px;height:18px;border-radius:9px;flex:none;border:1px solid rgba(0,0,0,.15)}
.ae-pop-line{width:26px;flex:none;display:flex;align-items:center}.ae-pop-line i{display:block;width:100%;background:currentColor;border-radius:3px}
.ae-pop-size{width:26px;height:24px;flex:none;display:flex;align-items:center;justify-content:center}.ae-pop-size i{display:block;border-radius:50%;border:1.5px solid currentColor}
.ae-pick{position:fixed;z-index:1400;pointer-events:none;border:2px dashed #0a84ff;border-radius:6px;background:rgba(10,132,255,.08)}
.rb-small[data-ae-mark].active{background:rgba(0,122,255,.14);border-radius:6px;box-shadow:inset 0 0 0 1px rgba(0,122,255,.35)}
.ae-mark-toast{position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:10002;padding:8px 14px;border-radius:10px;
  background:rgba(30,30,30,.88);color:#fff;font-size:14px;pointer-events:none}
.ae-pick-ask{position:fixed;z-index:10001;display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:12px;
  background:var(--chrome-bg,var(--surface,#fff));color:inherit;border:1px solid rgba(128,128,128,.3);box-shadow:0 8px 28px rgba(0,0,0,.2);font-size:14px}
.ae-pick-ask button{padding:7px 14px;border-radius:8px;border:1px solid rgba(128,128,128,.35);background:none;color:inherit;font-size:14px}
.ae-pick-ask button.yes{background:#ff3b30;border-color:#ff3b30;color:#fff;font-weight:600}
.ae-lasso-line{position:fixed;inset:0;z-index:1450;pointer-events:none;width:100vw;height:100vh}
.ae-lasso-box{position:fixed;z-index:1460;border:2px dashed #0a84ff;border-radius:6px;background:rgba(10,132,255,.06);touch-action:none;cursor:move}
.ae-lasso-box .ae-ls-scale,.ae-lasso-box .ae-ls-rot{position:absolute;width:24px;height:24px;border-radius:12px;background:#fff;border:2px solid #0a84ff;box-shadow:0 1px 4px rgba(0,0,0,.25);touch-action:none}
.ae-lasso-box .ae-ls-scale{right:-13px;bottom:-13px;cursor:nwse-resize}
.ae-lasso-box .ae-ls-rot{left:calc(50% - 12px);top:-40px;cursor:grab}
.ae-lasso-box .ae-ls-rot::after{content:'';position:absolute;left:9px;top:22px;width:2px;height:16px;background:#0a84ff}
.ae-pick-ask .ae-ls-dot{width:24px;height:24px;border-radius:12px;border:1px solid rgba(0,0,0,.2);padding:0;min-width:0}
.ae-pick-ask .ae-ls-sep{width:1px;height:22px;background:rgba(128,128,128,.35)}
.ae-palette{position:fixed;z-index:10003;display:flex;gap:6px;align-items:center;padding:8px;border-radius:16px;
  background:var(--chrome-bg,var(--surface,#fff));color:inherit;border:1px solid rgba(128,128,128,.3);box-shadow:0 10px 32px rgba(0,0,0,.22)}
.ae-palette button{width:40px;height:40px;border-radius:12px;border:1px solid transparent;background:none;color:inherit;display:flex;align-items:center;justify-content:center;padding:0}
.ae-palette button.on{background:rgba(10,132,255,.14);border-color:rgba(10,132,255,.4)}
.ae-palette .dot{width:22px;height:22px;border-radius:11px;border:1px solid rgba(0,0,0,.15)}
.ae-palette .sep{width:1px;height:28px;background:rgba(128,128,128,.3)}
.ae-pen-layer{position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:1300;pointer-events:none}
.ae-rb-more,.ae-rb-pre{display:contents}
/* a page's picture fills its page: after a zoom the last one is shown stretched until the sharp one replaces it */
.pdf-page-content > canvas,.pdf-page-content > img.ae-native-page{width:100% !important;height:100% !important}
.pdf-page-content > img.ae-native-page{position:absolute;left:0;top:0}
.ae-rb-quick{display:none;align-items:center;gap:4px;padding:0 6px;margin:0 2px;border-left:1px solid rgba(128,128,128,.25);border-right:1px solid rgba(128,128,128,.25)}
.ae-rb-quick.on{display:flex}
.ae-rb-quick button{width:30px;height:30px;border-radius:8px;border:1px solid transparent;background:none;padding:0;display:flex;align-items:center;justify-content:center}
.ae-rb-quick button.active{border-color:rgba(10,132,255,.6);background:rgba(10,132,255,.12)}
.ae-q-width i{display:block;width:18px;border-radius:3px;background:currentColor}
.ae-q-color i{display:block;width:20px;height:20px;border-radius:10px;border:1px solid rgba(0,0,0,.15)}
.ae-q-sep{width:1px;height:24px;background:rgba(128,128,128,.3);margin:0 2px}
html.ae-reading .ae-rb-stop{color:#ff3b30}
.ae-zoom-box{position:fixed;z-index:1320;border:2px solid #0a84ff;border-radius:4px;background:rgba(10,132,255,.05);touch-action:none;cursor:move}
.ae-zoom-panel{position:fixed;left:0;right:0;bottom:0;z-index:1500;display:flex;flex-direction:column;
  background:var(--chrome-bg,var(--surface,#f2f2f7));border-top:1px solid rgba(128,128,128,.35);box-shadow:0 -6px 24px rgba(0,0,0,.15)}
.ae-zoom-bar{display:flex;align-items:center;gap:6px;padding:6px 10px}
.ae-zoom-bar button{min-width:40px;height:36px;border-radius:9px;border:1px solid rgba(128,128,128,.3);background:none;color:inherit;font-size:17px}
.ae-zoom-bar .gap{flex:1}
.ae-insert-hint{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 150px);transform:translateX(-50%);z-index:1400;padding:8px 14px;border-radius:10px;background:rgba(10,132,255,.95);color:#fff;font-size:14px;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.2)}
.ae-text-edit{position:absolute;z-index:30;display:flex;align-items:flex-start;gap:6px;transform:translateY(-2px)}
.ae-text-edit textarea{min-width:140px;padding:2px 4px;border:1.5px dashed #0a84ff;border-radius:4px;background:rgba(255,255,255,.92);
  resize:none;overflow:hidden;font-family:'NanumGothic',sans-serif;outline:none;white-space:pre;box-sizing:content-box}
.ae-text-done{height:30px;padding:0 10px;border-radius:8px;border:none;background:#0a84ff;color:#fff;font-size:14px;white-space:nowrap}
html.ae-text-placing .pdf-scroll{cursor:text}
.ae-zoom-grip{position:absolute;right:-11px;bottom:-11px;width:22px;height:22px;border-radius:11px;background:#0a84ff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.3);cursor:nwse-resize;touch-action:none}
.ae-zoom-pad{flex:none;height:300px;margin:0 10px 10px;background:#fff;border-radius:6px;touch-action:none;position:relative;overflow:hidden}
.ae-zoom-pad canvas{position:absolute;inset:0;width:100%;height:100%}
.ae-pop-sep{height:1px;margin:4px 6px;background:rgba(128,128,128,.3)}
html.ae-erasing .pdf-scroll{cursor:cell}
html.ae-erasing .pdf-scroll .textLayer{pointer-events:none}
html.ae-pencil .pdf-draw-active{touch-action:pan-x pan-y pinch-zoom !important}
/* erasing: no "주석을 삭제했습니다 · 실행 취소" notice after each rub (실행 취소 stays in the ribbon and ⌘Z) */
html.ae-erasing .pdf-toast,html.ae-quiet-erase .pdf-toast{display:none !important}
`
const ERASER_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3a1 1 0 0 1 0-1.4l9.6-9.6a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>'
const HL_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>'
const PEN_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'


// ---- erasing: a stroke under the eraser (or under a finger tap while writing) is selected and deleted the editor's
// own way (click selects a drawing, Delete removes it — one undo step each, "삭제됨 · 실행 취소" toast)
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
/** the drawing (svg group) whose stroke passes within a few pixels of a screen point */
function strokeAt(x: number, y: number): SVGGElement | null {
  const groups = [...document.querySelectorAll<SVGGElement>('.pdf-draw-layer g.pdf-draw-shape')]
  const offsets = [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5], [4, 4], [-4, -4], [4, -4], [-4, 4], [9, 0], [-9, 0], [0, 9], [0, -9]]
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]
    for (const shape of g.querySelectorAll<SVGGeometryElement>('path, polyline, line, rect, ellipse, polygon')) {
      const ctm = shape.getScreenCTM()
      if (!ctm) continue
      const inv = ctm.inverse()
      for (const [dx, dy] of offsets) {
        const pt = new DOMPoint(x + dx, y + dy).matrixTransform(inv)
        try { if (shape.isPointInStroke(pt) || (shape.getAttribute('fill') && shape.getAttribute('fill') !== 'none' && shape.isPointInFill(pt))) return g } catch {}
      }
    }
  }
  return null
}
let erasing = false
// an erased stroke is saved right away when AutoSave is on (the editor itself saves every 30 s)
let saveTimer = 0
function saveSoon() {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    if (!document.querySelector('.autosave-toggle.on')) return
    const b = document.querySelector<HTMLButtonElement>('button[data-tip^="저장"], button[data-tip^="Save"]')
    if (b && !b.disabled) b.click()
  }, 1500)
}
// a big PDF (over 30 MB, fs.ts __aeBigDoc): its save holds the page for seconds, so it is not saved while the pen is
// in use; the editor's autosave asks __aePdfBusy (App.tsx edit), and saves once the pen has rested 20 s
let lastPen = 0
const docPath = () => { try { return String((window as any).__aeDocPath?.() ?? '') } catch { return '' } }
const bigDoc = () => !!(window as any).__aeBigDoc?.(docPath())
/** this document's notebook paper (notebook-paper.ts), null for an ordinary PDF; read once per document */
let paperOf: { path: string; paper: Promise<string | null> } | null = null
const notebookPaper = (): Promise<string | null> => {
  const p = docPath()
  if (paperOf?.path !== p) paperOf = { path: p, paper: Promise.resolve((window as any).__aeNotebookPaper?.(p) ?? null).catch(() => null) }
  return paperOf.paper
}
;(window as any).__aePdfBusy = (p: string) => !!(window as any).__aeBigDoc?.(p) && Date.now() - lastPen < 20000
/** delete the drawing under (x, y); true when one was removed. `rub`: the eraser rubbing (only the part of a pen
 *  stroke under it goes, like a picture eraser); without it the whole stroke (a finger tap while writing) */
async function eraseAt(x: number, y: number, rub?: string): Promise<boolean> {
  lastPen = Date.now()
  let done = false
  const part = (window as any).__aeEraseInkPart as ((x: number, y: number, k: string) => Promise<boolean>) | undefined
  if (rub && part && !erasing) {
    erasing = true
    try { done = await part(x, y, rub) } catch { done = false } finally { erasing = false }
  }
  // a line, box or ellipse goes whole; while rubbing, a pen stroke (an svg polyline) never does (its pieces stay)
  if (!done) done = await eraseOnce(x, y, !!rub)
  // a text highlight (the highlighter's, or one made from a selection) under the eraser goes whole
  if (!done && !erasing) {
    const hl = (window as any).__aeEraseHighlightAt as ((x: number, y: number) => Promise<boolean>) | undefined
    if (hl) { erasing = true; try { done = await hl(x, y) } catch { done = false } finally { erasing = false } }
  }
  if (done && !bigDoc()) saveSoon()
  return done
}
async function eraseOnce(x: number, y: number, noInk = false): Promise<boolean> {
  if (erasing) return false
  const under = strokeAt(x, y)
  // a pen stroke is drawn as a polyline (its hit area, while no tool is armed, as a path)
  if (noInk && under && under.querySelector('polyline') && !under.querySelector('rect, ellipse, polygon, line')) return false
  if (!under) {
    // not a stroke of this session: an Ink annotation already saved in the file (App.tsx __aeEraseSavedInk)
    const saved = (window as any).__aeEraseSavedInk as ((x: number, y: number, noInk?: boolean) => Promise<boolean>) | undefined
    if (!saved) return false
    erasing = true
    try { return await saved(x, y, noInk) } catch { return false } finally { erasing = false }
  }
  erasing = true
  try {
    const wasArmed = inkArmed()
    if (wasArmed) { setInk(false); for (let i = 0; i < 30 && document.querySelector('.pdf-draw-active'); i++) await frame() }
    const g = strokeAt(x, y)
    if (g) {
      const opts = { bubbles: true, cancelable: true, composed: true, pointerId: 97, pointerType: 'mouse', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: 1 }
      g.dispatchEvent(new PointerEvent('pointerdown', opts))
      await frame(); await frame()
      g.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0 }))
      await frame(); await frame()
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, cancelable: true }))
      await frame()
    }
    if (wasArmed) setInk(true)
    return !!g
  } finally { erasing = false }
}

// ---- the highlighter: the ink tool with a wide see-through stroke (DrawLayer.tsx reads __aeHighlighter) ----
// The ribbon's 밑줄 / 물결 밑줄 / 취소선 work the same way with no text selected: a Pencil pen whose stroke over text
// gives that text the markup (the editor's own, in its remembered color); a stroke that misses the text is dropped.
type Mark = 'highlight' | 'underline' | 'squiggly' | 'strikeout'
const MARKS: Mark[] = ['highlight', 'underline', 'squiggly', 'strikeout']
let hlOn = false, hlSince = 0, hlKind: Mark = 'highlight'
function setHighlighter(on: boolean, kind: Mark = 'highlight') {
  hlOn = on; hlSince = Date.now(); hlKind = kind
  // a class change: the buttons redraw (their observer)
  document.body?.classList.toggle('ae-hl-on', on)
  for (const k of MARKS) document.body?.classList.toggle(`ae-mark-${k}`, on && k === kind)
  const g = window as any
  if (on && kind !== 'highlight') {
    const c = (() => { try { return g.__aeLineMarkupColor?.(kind) } catch { return null } })()
    g.__aeHighlighter = { mark: kind, color: Array.isArray(c) && c.length >= 3 ? c : [0.85, 0.15, 0.15], width: 2, opacity: 0.75 }
  } else if (on) {
    const c = (() => { try { return g.__aeHighlightColor?.() } catch { return null } })()
    g.__aeHighlighter = { color: Array.isArray(c) && c.length >= 3 ? c : [1, 0.87, 0.35], width: 14, opacity: 0.35 }
  } else delete g.__aeHighlighter
}
/** a highlighter stroke drawn over text: that text gets the editor's own highlight; false leaves it a marker line */
;(window as any).__aeHighlightText = (pts: number[][]): boolean => {
  if (!hlOn || pts.length < 2) return false
  const kind = hlKind
  // a mark pen's stroke never stays on the page: over text it becomes the markup, elsewhere it is dropped
  const miss = () => { if (kind === 'highlight') return false; markToast(); return true }
  const pageEl = document.elementsFromPoint(pts[0][0], pts[0][1]).find((n) => (n as HTMLElement).classList?.contains('pdf-page'))
  if (!pageEl) return miss()
  const textOf = (sp: Element) => [...sp.childNodes].find((n) => n.nodeType === 3) as Text | undefined
  const spans = [...pageEl.querySelectorAll<HTMLElement>('.textLayer span')].filter((sp) => textOf(sp)?.data.trim())
  if (!spans.length) return miss()
  // an underline is drawn under the words: the band below a line counts as the line
  const below = kind === 'underline' || kind === 'squiggly' ? 0.9 : 0.35
  const inside = (sp: HTMLElement, [x, y]: number[]) => { const r = sp.getBoundingClientRect(), pad = r.height * 0.35; return x >= r.left - 2 && x <= r.right + 2 && y >= r.top - pad && y <= r.bottom + r.height * below }
  const hit = spans.filter((sp) => pts.some((p) => inside(sp, p)))
  // mostly over text (a stroke on a scan, or past the end of a line, stays a marker line)
  const over = pts.filter((p) => hit.some((sp) => inside(sp, p))).length
  if (!hit.length || over < pts.length * 0.6) return miss()
  const first = hit[0], last = hit[hit.length - 1]
  // the character under an x on a span's line (start: the first one reaching x; end: just past the last one before x)
  const charAt = (sp: HTMLElement, x: number, end: boolean) => {
    const t = textOf(sp)!, r = document.createRange()
    let k = end ? 0 : t.length
    for (let i = 0; i < t.length; i++) {
      r.setStart(t, i); r.setEnd(t, i + 1)
      const b = r.getBoundingClientRect()
      if (!end && b.right > x) { k = i; break }
      if (end && b.left < x) k = i + 1
    }
    return k
  }
  const xs = (sp: HTMLElement) => pts.filter((p) => inside(sp, p)).map((p) => p[0])
  const range = document.createRange()
  range.setStart(textOf(first)!, charAt(first, Math.min(...xs(first)), false))
  range.setEnd(textOf(last)!, charAt(last, Math.max(...xs(last)), true))
  if (range.collapsed) return miss()
  const sel = getSelection(); if (!sel) return miss()
  sel.removeAllRanges(); sel.addRange(range)
  let done: unknown = null
  try {
    const g = window as any
    const apply = () => (g.__aeApplyMarkup ? g.__aeApplyMarkup(kind) : kind === 'highlight' ? g.__aeApplyHighlight?.() : null)
    done = apply()
    // over text already marked the editor takes the mark off: drawing over it keeps it
    if (done === 'removed') done = apply()
  } catch { done = null }
  sel.removeAllRanges()
  return !!done || kind !== 'highlight'
}
function markToastText(text: string) {
  const t = document.createElement('div'); t.className = 'ae-mark-toast'; t.textContent = text
  document.body.append(t); setTimeout(() => t.remove(), 2400)
}
// 쓰기 끄기 (⊗): every tool put away, and the Pencil no longer starts the pen on touching a page — it scrolls, selects
// text and follows links like a finger until a tool is chosen again (GoodNotes' read-only switch)
let readMode = false
function setReadMode(on: boolean) {
  readMode = on
  if (on) {
    (window as any).__aeFlushInk?.()
    if (lassoOn) setLasso(false)
    if (eraserOn) setEraser(false)
    if (hlOn) setHighlighter(false)
    if (inkArmed()) setInk(false)
    ;(window as any).__aeZoomClose?.()
  }
  document.documentElement.classList.toggle('ae-reading', on)
}
const zoomOn = () => !!(window as any).__aeZoomOpen?.()
const toggleZoom = () => (window as any).__aeZoomToggle?.()
let toastAt = 0
function markToast() {
  if (Date.now() - toastAt < 2500) return
  toastAt = Date.now()
  const t = document.createElement('div'); t.className = 'ae-mark-toast'
  t.textContent = KO() ? '글자 위에 그어 주세요 (밑줄은 글자 바로 아래)' : 'Draw over the text (an underline just below it)'
  document.body.append(t); setTimeout(() => t.remove(), 2200)
}

let eraserOn = false
let eraserButton: HTMLButtonElement | null = null
function setEraser(on: boolean) {
  flushInk()
  if (on && readMode) setReadMode(false)
  eraserOn = on
  document.documentElement.classList.toggle('ae-erasing', on)
  if (!on) (window as any).__aeClearPick?.() // marks picked and not removed are let go
  if (on && inkArmed()) setInk(false)
  if (on && lassoOn) setLasso(false)
  eraserButton?.classList.toggle('on', on)
}

// ---- 올가미: a loop drawn with the Pencil (or a finger) picks the marks inside it; the box around them moves them, and
// 지우기 removes them, each in one undo step (App.tsx __aeLassoSelect / __aeLassoMove) ----
let lassoOn = false
let lassoButton: HTMLElement | null = null
function setLasso(on: boolean) {
  flushInk()
  lassoOn = on
  document.documentElement.classList.toggle('ae-lassoing', on)
  if (on) { if (eraserOn) setEraser(false); if (inkArmed()) setInk(false) }
  else (window as any).__aeLassoClear?.()
  lassoButton?.classList.toggle('active', on)
}

// ---- a big PDF: pen strokes wait on screen while the Pencil writes and go into the document together once it rests
// (DrawLayer.tsx: adding each stroke alone held an iPad for 0.4 s, and the next stroke stalled behind it) ----
const held: Array<() => void> = []
let heldTimer = 0
function flushInk(): number {
  clearTimeout(heldTimer); heldTimer = 0
  const layered = penLayerCommit()
  if (!held.length) return layered
  const t0 = performance.now(), n = held.length
  for (const f of held.splice(0)) { try { f() } catch {} }
  requestAnimationFrame(() => setTimeout(() => note(`펜 획 ${n}개를 한 번에 넣음: ${Math.round(performance.now() - t0)} ms`), 0))
  return n
}
;(window as any).__aeFlushInk = flushInk
;(window as any).__aeHoldInk = (commit: () => void): boolean => {
  if (!bigDoc()) return false
  held.push(commit)
  clearTimeout(heldTimer)
  heldTimer = window.setTimeout(flushInk, 1500)
  return true
}
// another stroke postpones it; anything else (a finger, a key, another tool, a save, leaving) puts the strokes in first
// a big PDF's pages drawn by the iPad itself (PDFKit, AllEditorPages.swift): the address of a page's picture, or null
// to let pdf.js draw it (another document, or the app's drawing failed twice: it is not asked again in this tab)
let nativeFails = 0
;(window as any).__aeNativePage = (pageIndex: number, width: number): string | null => {
  if (nativeFails >= 2 || !bigDoc()) return null
  // at most 1800 pixels across (about what a scanned page holds): a zoomed page asked for 2600+ (≈40 MB each once
  // decoded), and with a few of those the iPad's web view painted the pages late, dark for a moment
  return devicePageUrl(docPath(), pageIndex, Math.min(width, 1800))
}
;(window as any).__aeNativePageFailed = () => { nativeFails++ }
// a zoomed big PDF stays sharp (as GoodNotes draws only what is on screen): when a page is shown bigger than its
// picture, the part of it on the screen is drawn again by the iPad at the screen's own resolution and laid over the
// picture, once the pages stop moving
const DETAIL = 'ae-page-detail'
let detailTimer = 0
function detailLater() { clearTimeout(detailTimer); detailTimer = window.setTimeout(updateDetail, 220) }
function updateDetail() {
  if (!bigDoc() || nativeFails >= 2) return
  const sc = document.querySelector<HTMLElement>('.pdf-scroll'); if (!sc) return
  const view = sc.getBoundingClientRect()
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  for (const page of detailNear(sc)) {
    if (!page.isConnected) continue
    const r = page.getBoundingClientRect()
    const holder = page.querySelector<HTMLElement>('.pdf-page-content')
    const old = holder?.querySelector<HTMLImageElement>(`img.${DETAIL}`) ?? null
    const base = holder?.querySelector<HTMLImageElement>('img.ae-native-page') ?? null
    const onScreen = r.bottom > view.top && r.top < view.bottom && r.right > view.left && r.left < view.right
    // a page drawn by the app itself (native-pages.ts) is sharp at any zoom already
    if (!holder || !base || !onScreen || page.classList.contains('ae-nshown') || r.width * dpr <= base.naturalWidth * 1.15) { old?.remove(); continue }
    // the part on screen, in fractions of the page (a little rounded, so small moves keep the same picture)
    const q = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 400) / 400
    const x0 = q((Math.max(r.left, view.left) - r.left) / r.width), x1 = q((Math.min(r.right, view.right) - r.left) / r.width)
    const y0 = q((Math.max(r.top, view.top) - r.top) / r.height), y1 = q((Math.min(r.bottom, view.bottom) - r.top) / r.height)
    if (x1 - x0 <= 0 || y1 - y0 <= 0) { old?.remove(); continue }
    const outW = Math.min(3000, Math.round((x1 - x0) * r.width * dpr))
    const url0 = devicePageUrl(docPath(), Number(page.dataset.page), outW)
    if (!url0) continue
    const url = `${url0}&crop=${x0},${y0},${(x1 - x0).toFixed(4)},${(y1 - y0).toFixed(4)}`
    if (old?.dataset.want === url) continue
    if (old) old.dataset.want = url
    const im = new Image()
    im.className = DETAIL
    im.dataset.want = url
    Object.assign(im.style, { position: 'absolute', left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%`, pointerEvents: 'none' })
    im.src = url
    const t0 = performance.now()
    im.decode().then(() => {
      // still the page's picture and still wanted: laid over it, under the text layer
      if (!base.isConnected || (old && old.isConnected && old.dataset.want !== url)) return
      const cur = holder.querySelector(`img.${DETAIL}`)
      if (cur && cur !== old) cur.remove()
      if (old) old.replaceWith(im); else base.after(im)
      if (detailNotes++ < 6) note(`확대 부분 선명하게: ${outW} px, ${Math.round(performance.now() - t0)} ms`)
    }).catch(() => {})
  }
}
let detailNotes = 0
// the pages on or near the screen, kept by an IntersectionObserver: going over every page of a 3341-page PDF each
// time cost the page time
const detailSeen = new Set<HTMLElement>()
let detailIo: IntersectionObserver | null = null, detailRoot: Element | null = null, detailAt = 0
let detailObserved = new WeakSet<Element>()
function detailNear(sc: HTMLElement): Set<HTMLElement> {
  if (!detailIo || detailRoot !== sc) {
    detailIo?.disconnect(); detailSeen.clear(); detailObserved = new WeakSet()
    detailIo = new IntersectionObserver((es) => { for (const e of es) { const el = e.target as HTMLElement; if (e.isIntersecting) detailSeen.add(el); else detailSeen.delete(el) } }, { root: sc, rootMargin: '200px 0px' })
    detailRoot = sc; detailAt = 0
  }
  // new page elements (a light row drawn in full replaces them) are watched too
  const now = performance.now()
  if (now - detailAt > 400) {
    detailAt = now
    for (const p of sc.querySelectorAll<HTMLElement>('.pdf-page')) if (!detailObserved.has(p)) { detailObserved.add(p); detailIo.observe(p) }
    for (const el of detailSeen) if (!el.isConnected) { detailSeen.delete(el); detailIo.unobserve(el) }
  }
  return detailSeen
}
addEventListener('scroll', (e) => { if ((e.target as Element | null)?.classList?.contains?.('pdf-scroll')) detailLater() }, true)
addEventListener('resize', detailLater)
// a zoom (the slider, a pinch) changes the pages' size without a scroll every time
setInterval(() => { if (bigDoc() && document.querySelector('img.ae-native-page')) updateDetail() }, 1200)
// the stroke being written is drawn by the iPad itself (AllEditorInk.swift, message "aeInk"): where the pages are on
// the screen, the pen's color and width, and whether the pen is out in this tab, sent whenever one of them changes
let inkSent = ''
function sendInkState() {
  const h = (window as any).webkit?.messageHandlers?.aeInk
  if (!h) return
  let msg: { on: boolean; rect?: number[]; color?: number[]; width?: number } = { on: false }
  try {
    const fe = window.frameElement as HTMLElement | null
    const shown = !document.hidden && (!fe || (!fe.hidden && fe.offsetParent !== null))
    const sc = document.querySelector('.pdf-scroll')
    // a dialog, menu or the zoom pad over the pages: the app draws nothing there
    const covered = !!document.querySelector('.pdf-modal-mask, [role="dialog"], .ae-pop, .ae-palette, .ae-pick-ask, .ae-zoom-panel, .pdf-inserting-text')
    if (shown && sc && !covered && inkArmed() && !hlOn && !eraserOn && !lassoOn && !readMode) {
      const r = sc.getBoundingClientRect()
      let x = r.left, y = r.top
      // the editor's frame inside the home page's: their offsets, up to a page this one cannot see into
      let w: Window = window
      try { while (w !== w.top && w.frameElement) { const fr = (w.frameElement as HTMLElement).getBoundingClientRect(); x += fr.left; y += fr.top; w = w.parent } } catch {}
      const g = window as any, c = (() => { try { return g.__aeDrawColor?.() } catch { return null } })()
      msg = { on: true, rect: [x, y, r.width, r.height], color: Array.isArray(c) ? c.slice(0, 3) : [0.86, 0.22, 0.18], width: (Number(g.__aePenWidth) || 2) * (Number(g.__aePdfZoom?.()) || 1) }
    }
  } catch {}
  const s = JSON.stringify(msg)
  // the home page turns it off when the tab changes: a tab shown again says its state anew
  if (!msg.on) { if (inkSent && inkSent !== s) { inkSent = s; try { h.postMessage(msg) } catch {} } else inkSent = s; return }
  if (s === inkSent) return
  inkSent = s
  try { h.postMessage(msg) } catch {}
}
let inkSoon = 0
const sendInkSoon = () => { if (!inkSoon) inkSoon = requestAnimationFrame(() => { inkSoon = 0; sendInkState() }) }
addEventListener('scroll', sendInkSoon, true)
addEventListener('resize', sendInkSoon)
document.addEventListener('visibilitychange', sendInkSoon)
setInterval(sendInkState, 1000) // a tab shown or hidden by the home page
// 진단 정보: how long a page of a big PDF took to draw (the first 15 of a tab)
let pageNotes = 0
;(window as any).__aeNotePageRender = (pageNo: number, ms: number) => {
  if (!bigDoc()) return
  if (pageNotes++ < 15) note(`페이지 ${pageNo} 그리기: ${Math.round(ms)} ms`)
  warmLater()
}
// the first save's index read done ahead, a few seconds after the pages first show (pdf-append.ts __aeWarmAppend)
let warmFor = ''
function warmLater() {
  const path = docPath()
  if (!path || warmFor === path) return
  warmFor = path
  setTimeout(() => {
    const go = () => { void (window as any).__aeWarmAppend?.(path) }
    const ric = (window as any).requestIdleCallback
    if (ric) ric(go, { timeout: 4000 }); else go()
  }, 10000) // after the first pages are up: at 4 s it read alongside them and both took seconds (진단 정보)
}
const waitingInk = () => held.length + penWaiting.length
window.addEventListener('pointerdown', (e) => {
  if (!waitingInk()) return
  if (e.pointerType === 'pen' && (e.target as Element | null)?.closest?.('.pdf-draw-active')) { clearTimeout(heldTimer); heldTimer = 0; return }
  // writing in 확대 쓰기's pad (or its undo, moving the box) is still writing: the strokes wait. Each new stroke there
  // put the earlier ones into the document, and the pad showed them again only a moment later: writing came out in parts
  if ((e.target as Element | null)?.closest?.('.ae-zoom-panel, .ae-zoom-box')) return
  flushInk()
}, true)
window.addEventListener('pointerup', (e) => { if (held.length && e.pointerType === 'pen' && !heldTimer) heldTimer = window.setTimeout(flushInk, 1500) }, true)
// a short pen stroke ends as a click on the page, which the editor answered with its page click (finding a saved mark
// under it, selecting): 0.4 s on a 200 MB PDF after every short stroke (진단 정보). A click right after the pen lifted
// from the drawing layer is the stroke's, not a click
// 텍스트 넣기: after the text is typed, the editor waits for a click on the page to put it there (on a computer the
// text follows the mouse). On the iPad nothing showed that, and a Pencil tap was taken as a pen stroke. While it
// waits, a hint says so, and a tap of the Pencil or a finger on a page puts the text at that point
const inserting = () => !!document.querySelector('.pdf-inserting-text')
let insertDown: { id: number; x: number; y: number } | null = null
let insertedAt = 0
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
  window.addEventListener(type, (e) => {
    if (e.pointerType === 'mouse' || !inserting()) { insertDown = null; return }
    const t = e.target as Element | null
    const page = t?.closest?.<HTMLElement>('.pdf-page')
    if (!page || t!.closest('button, input, textarea, select, a, [contenteditable=true]')) return
    e.stopImmediatePropagation()
    if (type === 'pointerdown') { insertDown = { id: e.pointerId, x: e.clientX, y: e.clientY }; return }
    if (!insertDown || insertDown.id !== e.pointerId) return
    if (type === 'pointermove') { if (Math.hypot(e.clientX - insertDown.x, e.clientY - insertDown.y) > 12) insertDown = null; return }
    const at = insertDown; insertDown = null
    if (type !== 'pointerup') return
    insertedAt = performance.now()
    page.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, view: window }))
  }, true)
}
window.addEventListener('click', (e) => { if (e.isTrusted && performance.now() - insertedAt < 500) { e.stopImmediatePropagation(); e.preventDefault() } }, true)
let insertHint: HTMLElement | null = null
function showInsertHint() {
  const on = inserting() || textMode
  if (on && !insertHint) {
    insertHint = document.createElement('div'); insertHint.className = 'ae-insert-hint'
    insertHint.textContent = KO() ? '글을 넣을 곳을 펜이나 손가락으로 탭하세요' : 'Tap where the text goes'
    document.body.append(insertHint)
  } else if (!on && insertHint) { insertHint.remove(); insertHint = null }
}
setInterval(showInsertHint, 300)
// 텍스트 넣기 typed on the page (as GoodNotes' text tool): the ribbon's 텍스트 넣기 (or 추가 › 텍스트 상자), then a tap
// on a page opens a box right there to type in; a tap elsewhere or 완료 puts the text into the page (App.tsx
// __aeTextAt, one undo step), in the size and color last chosen in the editor's text dialog
let textMode = false
let textBox: { el: HTMLElement; ta: HTMLTextAreaElement; origIdx: number; vx: number; vy: number; size: number } | null = null
function startTextMode() {
  finishTextBox(true)
  ;(window as any).__aeFlushInk?.()
  if (inkArmed()) setInk(false)
  if (eraserOn) setEraser(false)
  if (lassoOn) setLasso(false)
  textMode = true
  document.documentElement.classList.add('ae-text-placing')
  showInsertHint()
}
function stopTextMode() {
  textMode = false
  document.documentElement.classList.remove('ae-text-placing')
  showInsertHint()
}
function finishTextBox(keep: boolean) {
  const b = textBox
  if (!b) return
  textBox = null
  const text = b.ta.value.replace(/\s+$/, '')
  b.el.remove()
  if (keep && text.trim()) void (window as any).__aeTextAt?.(b.origIdx, b.vx, b.vy + b.size * 0.88, text)
}
function openTextBox(page: HTMLElement, clientX: number, clientY: number) {
  const st = (window as any).__aeTextStyle?.() ?? { size: 14, color: '#111111', align: 'left', scale: 1 }
  const scale = Number(st.scale) || 1, size = Number(st.size) || 14
  const r = page.getBoundingClientRect()
  const origIdx = Number(page.dataset.page)
  const vx = (clientX - r.left) / scale, vy = (clientY - r.top) / scale
  const el = document.createElement('div'); el.className = 'ae-text-edit'
  Object.assign(el.style, { left: `${clientX - r.left}px`, top: `${clientY - r.top}px` })
  const ta = document.createElement('textarea')
  ta.rows = 1; ta.spellcheck = false
  ta.setAttribute('aria-label', KO() ? '넣을 글' : 'Text')
  Object.assign(ta.style, { fontSize: `${size * scale}px`, lineHeight: '1.2', color: String(st.color), textAlign: String(st.align) })
  const grow = () => {
    ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`
    ta.style.width = 'auto'; ta.style.width = `${Math.max(140, Math.min(r.right - clientX - 8, ta.scrollWidth + 12))}px`
  }
  ta.addEventListener('input', grow)
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); finishTextBox(false) }
    e.stopPropagation() // the editor's shortcuts (undo, delete) are not the box's typing
  })
  const done = document.createElement('button'); done.type = 'button'; done.className = 'ae-text-done'
  done.textContent = KO() ? '완료' : 'Done'
  done.addEventListener('pointerdown', (e) => e.stopPropagation())
  done.addEventListener('click', (e) => { e.stopPropagation(); finishTextBox(true) })
  for (const t of ['pointerdown', 'pointerup', 'click', 'mousedown', 'touchstart'] as const) el.addEventListener(t, (e) => e.stopPropagation())
  el.append(ta, done)
  page.append(el)
  textBox = { el, ta, origIdx, vx, vy, size }
  grow()
  ta.focus()
}
let textDown: { id: number; x: number; y: number } | null = null
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
  window.addEventListener(type, (e) => {
    const t = e.target as Element | null
    if (t?.closest?.('.ae-text-edit')) return
    // a box open and a touch elsewhere: the text goes in
    if (textBox && type === 'pointerdown' && !textMode) { finishTextBox(true); return }
    if (!textMode) return
    const page = t?.closest?.<HTMLElement>('.pdf-page')
    if (!page || t!.closest('button, input, textarea, select, a, [contenteditable=true]')) {
      if (type === 'pointerdown' && !t?.closest?.('.pdf-scroll')) stopTextMode() // the ribbon, another tool: no text
      return
    }
    e.stopImmediatePropagation()
    if (type === 'pointerdown') { textDown = { id: e.pointerId, x: e.clientX, y: e.clientY }; return }
    if (!textDown || textDown.id !== e.pointerId) return
    if (type === 'pointermove') { if (Math.hypot(e.clientX - textDown.x, e.clientY - textDown.y) > 12) textDown = null; return }
    const at = textDown; textDown = null
    if (type !== 'pointerup') return
    e.preventDefault()
    insertedAt = performance.now() // the click that follows is the box's, not the page's
    stopTextMode()
    openTextBox(page, at.x, at.y)
  }, true)
}
// the editor's own 텍스트 넣기 opens the box on the page instead of its dialog (the dialog still edits a text put in)
window.addEventListener('click', (e) => {
  const b = (e.target as Element | null)?.closest?.<HTMLElement>('button.rb-big')
  const names = ['텍스트 넣기', 'Insert text']
  if (!b || !(names.includes((b.dataset.tip ?? '').trim()) || names.includes((b.textContent ?? '').trim()))) return
  if ((window as any).__aeNativeHosted) return // the writing screen's 글상자 (native-host.ts) answers this button
  e.stopImmediatePropagation(); e.preventDefault()
  if (textMode) stopTextMode(); else startTextMode()
}, true)
let penUpAt = 0
window.addEventListener('pointerup', (e) => { if (e.pointerType === 'pen' && (e.target as Element | null)?.closest?.('.pdf-draw-active')) penUpAt = performance.now() }, true)
for (const type of ['click', 'dblclick'] as const) {
  window.addEventListener(type, (e) => {
    if (performance.now() - penUpAt > 350) return
    const t = e.target as Element | null
    if (!t?.closest?.('.pdf-scroll') || t.closest('button, input, textarea, select, a, [contenteditable=true]')) return
    e.stopImmediatePropagation(); e.preventDefault()
  }, true)
}
window.addEventListener('keydown', (e) => {
  if (!waitingInk()) return
  // ⌘S with strokes held: they go in, and the save runs once the editor shows them
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault(); e.stopImmediatePropagation()
    flushInk()
    setTimeout(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true })), 200)
    return
  }
  flushInk()
}, true)
document.addEventListener('visibilitychange', () => flushInk())
window.addEventListener('pagehide', () => flushInk())

// ---- the pen layer: the Pencil's pen does not go through the editor while it writes (on a 200 MB scan the editor took
// 0.4 s per stroke on an iPad; every PDF works the same way). Each
// stroke is drawn on a canvas of its own over the pages and kept in the page's PDF coordinates; the strokes go into the
// document together (App.tsx __aeCommitInk, one undo step) once the Pencil has rested a few seconds, or at once on a
// finger, a key, another tool, a save, the tab closing or the app leaving. Two fingers tapped take back the last
// stroke still waiting. (진단 정보: the editor took 0.4 s for each stroke on a 200 MB scan, however it was added.)
type PenStroke = { origIdx: number; path: number[]; color: [number, number, number]; width: number }
const penWaiting: PenStroke[] = [], penRedo: PenStroke[] = []
let penCanvas: HTMLCanvasElement | null = null
let penRedrawSoon = 0
function penCtx(): CanvasRenderingContext2D | null {
  if (!penCanvas) {
    penCanvas = document.createElement('canvas'); penCanvas.className = 'ae-pen-layer'
    document.body.append(penCanvas)
  }
  const dpr = window.devicePixelRatio || 1, w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr)
  if (penCanvas.width !== w || penCanvas.height !== h) { penCanvas.width = w; penCanvas.height = h }
  const ctx = penCanvas.getContext('2d')
  if (!ctx) return null
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  return ctx
}
const css = (c: number[]) => `rgb(${Math.round(c[0]! * 255)},${Math.round(c[1]! * 255)},${Math.round(c[2]! * 255)})`
/** the waiting strokes, where their pages are now (after a scroll or zoom), inside the document's area only */
function penRedraw() {
  penRedrawSoon = 0
  const ctx = penCtx(); if (!ctx || !penCanvas) return
  ctx.clearRect(0, 0, innerWidth, innerHeight)
  const area = document.querySelector('.pdf-scroll')?.getBoundingClientRect()
  if (!area) return
  ctx.save(); ctx.beginPath(); ctx.rect(area.left, area.top, area.width, area.height); ctx.clip()
  const zoom = Number((window as any).__aePdfZoom?.()) || 1
  for (const st of penWaiting) {
    const pts = (window as any).__aePenToScreen?.(st.origIdx, st.path) as number[] | null
    if (!pts || pts.length < 4) continue
    ctx.strokeStyle = css(st.color); ctx.lineWidth = Math.max(0.5, st.width * zoom)
    ctx.beginPath(); ctx.moveTo(pts[0]!, pts[1]!)
    for (let i = 2; i + 1 < pts.length; i += 2) ctx.lineTo(pts[i]!, pts[i + 1]!)
    ctx.stroke()
  }
  ctx.restore()
}
const penRedrawLater = () => { if (!penRedrawSoon && penWaiting.length) penRedrawSoon = requestAnimationFrame(penRedraw) }
function penLayerCommit(): number {
  if (!penWaiting.length) return 0
  const list = penWaiting.splice(0)
  penRedo.length = 0
  const t0 = performance.now()
  let n = 0
  try { n = Number((window as any).__aeCommitInk?.(list)) || 0 } catch { n = 0 }
  if (!n) { penWaiting.push(...list); return 0 } // the editor did not take them: they stay on the layer
  // the editor draws them from its next frame: the layer lets go of them after that
  requestAnimationFrame(() => requestAnimationFrame(() => penRedraw()))
  requestAnimationFrame(() => setTimeout(() => note(`펜 획 ${n}개를 문서에 넣음 (펜 전용 층): ${Math.round(performance.now() - t0)} ms`), 0))
  return n
}
;(window as any).__aePenUndo = (redo: boolean): boolean => {
  if (redo) { const st = penRedo.pop(); if (!st) return false; penWaiting.push(st) }
  else { const st = penWaiting.pop(); if (!st) return false; penRedo.push(st) }
  penRedraw()
  return true
}
/** the strokes wait while the Pencil writes: they go in after it has rested this long (or at once on anything else) */
const PEN_IDLE_MS = 10000

// ---- the stroke kept: a light smoothing of the Pencil's points (DrawLayer.tsx aeFinish) ----
;(window as any).__aeRecognize = (pts: number[], unit: number, lineOnly: boolean): number[] | null => recognize(pts, unit, lineOnly)
/** the native layer drawing the stroke being written lets go of it (a held stroke became a shape) */
;(window as any).__aeInkClear = () => { try { (window as any).webkit?.messageHandlers?.aeInk?.postMessage({ clear: true }) } catch {} }
;(window as any).__aeSmooth = (path: number[]): number[] => {
  if (path.length < 8) return path
  const n = path.length / 2, out: number[] = [path[0]!, path[1]!]
  for (let i = 1; i < n - 1; i++) {
    out.push((path[2 * i - 2]! + 2 * path[2 * i]! + path[2 * i + 2]!) / 4, (path[2 * i - 1]! + 2 * path[2 * i + 1]! + path[2 * i + 3]!) / 4)
  }
  out.push(path[2 * n - 2]!, path[2 * n - 1]!)
  return out
}
// ---- pressure: a stroke pressed harder comes out thicker (its mean pressure; a PDF ink stroke has one width) ----
let pressures: number[] = []
const pressureOn = () => { try { return localStorage.getItem('alleditor.pressure') !== '0' } catch { return true } }
;(window as any).__aePenScale = () => {
  if (!pressureOn() || !pressures.length) return 1
  const avg = pressures.reduce((a, b) => a + b, 0) / pressures.length
  return Math.max(0.6, Math.min(1.6, 0.5 + avg))
}
const takePressure = (e: PointerEvent) => {
  if (e.pointerType !== 'pen') return
  if (e.type === 'pointerdown') pressures = []
  if (e.type === 'pointerup' || e.type === 'pointercancel') return
  const evs = (e as any).getCoalescedEvents?.() ?? []
  for (const q of evs.length ? evs : [e]) if (q.pressure > 0) pressures.push(q.pressure)
  if (pressures.length > 400) pressures.splice(0, pressures.length - 400)
}
for (const type of ['pointerdown', 'pointermove'] as const) window.addEventListener(type, takePressure, true)

export function installPdfPencil() {
  // a Pencil used once on this iPad: every tab knows it (before, each new tab let a palm draw until the Pencil touched)
  let pencilSeen = (() => { try { return localStorage.getItem('alleditor.pencilSeen') === '1' } catch { return false } })()
  if (pencilSeen) document.documentElement.classList.add('ae-pencil')
  let penPointer: number | null = null

  // eraser on: the Pencil or a finger rubbed over the page picks every mark it touches (pen strokes, lines, boxes, text
  // highlights — of this session or saved in the file), each outlined; on lifting, a small box asks whether to remove
  // them, and 지우기 removes them all in one undo step. Picking is quick even on a 200 MB PDF (nothing is redrawn
  // until the answer); cutting strokes point by point was too slow there.
  type Picked = { key: string; rect: { left: number; top: number; width: number; height: number }; drawingId?: string; markupId?: string; annot?: any }
  const picked = new Map<string, Picked>()
  const marks: HTMLElement[] = []
  let ask: HTMLElement | null = null
  const clearPick = () => { picked.clear(); for (const m of marks.splice(0)) m.remove(); ask?.remove(); ask = null }
  const outline = (it: Picked) => {
    const m = document.createElement('div'); m.className = 'ae-pick'
    const pad = 4
    Object.assign(m.style, { left: `${it.rect.left - pad}px`, top: `${it.rect.top - pad}px`, width: `${it.rect.width + pad * 2}px`, height: `${it.rect.height + pad * 2}px` })
    document.body.append(m); marks.push(m)
  }
  let picking = false
  const pickAt = async (x: number, y: number, fresh: boolean) => {
    const size = Number((window as any).__aeEraserSize) || 12
    const g = strokeAt(x, y)
    const id = g?.getAttribute('data-ae-id')
    let it: Picked | null = null
    if (g && id) { const r = g.getBoundingClientRect(); it = { key: 'd' + id, drawingId: id, rect: { left: r.left, top: r.top, width: r.width, height: r.height } } }
    else {
      const find = (window as any).__aeFindSavedAt as ((x: number, y: number, t: number, f: boolean) => Promise<Picked | null>) | undefined
      try { it = (await find?.(x, y, size, fresh)) ?? null } catch { it = null }
    }
    if (it && !picked.has(it.key)) { picked.set(it.key, it); outline(it) }
  }
  const askNow = (x: number, y: number) => {
    ask?.remove(); ask = null
    if (!picked.size) return
    const ko = KO()
    ask = document.createElement('div'); ask.className = 'ae-pick-ask'
    const label = document.createElement('span'); label.textContent = ko ? `${picked.size}개 지울까요?` : `Delete ${picked.size}?`
    const no = document.createElement('button'); no.type = 'button'; no.textContent = ko ? '취소' : 'Cancel'
    const yes = document.createElement('button'); yes.type = 'button'; yes.className = 'yes'; yes.textContent = ko ? '지우기' : 'Delete'
    for (const bt of [no, yes]) bt.addEventListener('pointerdown', (e) => e.stopPropagation(), true)
    no.onclick = clearPick
    yes.onclick = () => {
      const n = (window as any).__aeDeleteItems?.([...picked.values()])
      clearPick()
      if (n && !bigDoc()) saveSoon()
    }
    ask.append(label, no, yes)
    document.body.append(ask)
    ask.style.left = `${Math.max(8, Math.min(x - ask.offsetWidth / 2, innerWidth - ask.offsetWidth - 8))}px`
    ask.style.top = `${y + 24 + ask.offsetHeight > innerHeight - 8 ? y - ask.offsetHeight - 24 : y + 24}px`
  }
  // a scroll or zoom moves the marks away from their outlines: the picking starts over
  addEventListener('scroll', () => { if (picked.size && !picking) clearPick() }, true)
  ;(window as any).__aeClearPick = clearPick

  let rubbing: number | null = null
  let last: [number, number] | null = null, first = true, running = false
  const queue: Array<[number, number]> = []
  const drain = async () => {
    if (running) return
    running = true
    try { while (queue.length) { const [x, y] = queue.shift()!; await pickAt(x, y, first); first = false } } finally { running = false }
  }
  const rub = (e: PointerEvent) => {
    if (!eraserOn) return
    if (e.target instanceof Element && e.target.closest('.ae-pick-ask')) return
    const onPdf = e.target instanceof Element && !!e.target.closest('.pdf-scroll')
    if (e.type === 'pointerdown') {
      if (!onPdf || e.pointerId === 97) return
      rubbing = e.pointerId; last = null; first = true; picking = true
      ask?.remove(); ask = null
    } else if (e.pointerId !== rubbing) return
    e.stopPropagation(); e.preventDefault()
    if (e.type === 'pointerup' || e.type === 'pointercancel') {
      rubbing = null; last = null
      const x = e.clientX, y = e.clientY
      const wait = () => (running || queue.length ? setTimeout(wait, 30) : (picking = false, askNow(x, y)))
      wait()
      return
    }
    lastPen = Date.now()
    const x = e.clientX, y = e.clientY
    if (last) {
      const n = Math.min(24, Math.floor(Math.hypot(x - last[0], y - last[1]) / Math.max(4, ((window as any).__aeEraserSize ?? 12) * 0.6)))
      for (let k = 1; k <= n; k++) queue.push([last[0] + ((x - last[0]) * k) / (n + 1), last[1] + ((y - last[1]) * k) / (n + 1)])
    }
    queue.push([x, y]); last = [x, y]
    void drain()
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, rub, true)
  document.addEventListener('touchmove', (e) => { if (eraserOn && rubbing !== null) e.preventDefault() }, { capture: true, passive: false })

  // writing with the Pencil: a finger tap on a mark picks it and asks the same way (a finger drag still scrolls)
  let tap: { id: number; x: number; y: number; t: number } | null = null
  const fingerTap = (e: PointerEvent) => {
    if (eraserOn || !pencilSeen || e.pointerType !== 'touch' || !inkArmed()) return
    if (e.type === 'pointerdown') { tap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp }; return }
    if (!tap || e.pointerId !== tap.id) return
    if (e.type === 'pointerup' && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 10 && e.timeStamp - tap.t < 400) {
      const { x, y } = tap
      clearPick(); picking = true
      void pickAt(x, y, true).finally(() => { picking = false; askNow(x, y) })
    }
    if (e.type !== 'pointermove') tap = null
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, fingerTap, true)

  // 진단 정보 for a big PDF: how long a save, the reopening after it, the eraser's preview and each pen stroke took
  const timeBig = () => {
    const api = (window as any).pdfApi
    if (!api || api.__aeTimed) return
    try {
      api.__aeTimed = true
      for (const [k, label] of [['save', '저장 요청 (본체)'], ['pagePreviewPng', '지우기 미리보기']] as const) {
        const f = api[k]
        if (typeof f !== 'function') continue
        api[k] = async (...a: any[]) => {
          const t0 = performance.now()
          try { return await f.apply(api, a) } finally { if (bigDoc()) note(`${label}: ${Math.round(performance.now() - t0)} ms`) }
        }
      }
      const rc = api.readFileChunk
      let run = 0
      // every read of a big file's piece, timed: how long the app takes per read (summed up every 20 reads)
      let reads = { n: 0, sum: 0, max: 0, bytes: 0 }
      if (typeof rc === 'function') api.readFileChunk = async (path: string, from: number, to: number) => {
        if (from === 0) run = performance.now()
        const t0 = performance.now()
        const r = await rc.call(api, path, from, to)
        if (bigDoc()) {
          const ms = performance.now() - t0
          reads.n++; reads.sum += ms; reads.max = Math.max(reads.max, ms); reads.bytes += Math.max(0, to - from)
          if (reads.n >= 20) { note(`큰 파일 조각 읽기 ${reads.n}회: 평균 ${Math.round(reads.sum / reads.n)} ms · 최대 ${Math.round(reads.max)} ms · 평균 ${Math.round(reads.bytes / reads.n / 1024)} KB`); reads = { n: 0, sum: 0, max: 0, bytes: 0 } }
        }
        if (run && bigDoc() && to >= (r?.fileSize ?? Infinity)) { note(`파일 다시 읽기 ${Math.round((r.fileSize ?? 0) / 1048576)} MB: ${Math.round(performance.now() - run)} ms`); run = 0 }
        return r
      }
    } catch {}
  }
  let strokes = 0, stroke: { n: number; sum: number; max: number; gap: number; last: number; renders: number } | null = null
  // a page bitmap replaced (PdfPage.tsx swaps the canvas in when a render finishes): counted while a stroke is drawn
  let pageRenders = 0, watching = 0
  const renderWatch = new MutationObserver((ms) => { for (const m of ms) if ((m.target as Element).classList?.contains('pdf-page-content') && m.addedNodes.length) pageRenders++ })
  // watched only around a measured stroke of a big PDF
  const watchRenders = (on: boolean) => {
    if (on) { if (watching++ === 0) { const sc = document.querySelector('.pdf-scroll'); if (sc) renderWatch.observe(sc, { subtree: true, childList: true }) } }
    else if (--watching <= 0) { watching = 0; renderWatch.disconnect() }
  }
  const frameWatch = () => { if (!stroke) return; const now = performance.now(); stroke.gap = Math.max(stroke.gap, now - stroke.last); stroke.last = now; requestAnimationFrame(frameWatch) }
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'pen' || !inkArmed() || !bigDoc() || strokes >= 12) return
    watchRenders(true)
    stroke = { n: 0, sum: 0, max: 0, gap: 0, last: performance.now(), renders: pageRenders }; requestAnimationFrame(frameWatch)
  }, true)
  window.addEventListener('pointermove', (e) => {
    if (!stroke || e.pointerType !== 'pen') return
    const d = performance.now() - e.timeStamp
    if (d >= 0 && d < 10000) { stroke.n++; stroke.sum += d; stroke.max = Math.max(stroke.max, d) }
  }, true)
  window.addEventListener('pointerup', () => {
    if (!stroke) return
    const s = stroke; stroke = null; strokes++
    if (!s.n) { watchRenders(false); return }
    // the stroke is added to the document on lifting (one render of the editor): how long until the next frame
    const t0 = performance.now(), during = pageRenders - s.renders
    requestAnimationFrame(() => setTimeout(() => {
      const commit = Math.round(performance.now() - t0)
      setTimeout(() => watchRenders(false), 1000)
      setTimeout(() => note(`펜 획: 이벤트 ${s.n}개, 지연 평균 ${Math.round(s.sum / s.n)} ms · 최대 ${Math.round(s.max)} ms, 화면 멈춤 최대 ${Math.round(s.gap)} ms, 획 끝 처리 ${commit} ms, 페이지 다시 그림 ${during}회 (+1초 ${pageRenders - s.renders - during}회)`), 1000)
    }, 0))
  }, true)

  const start = () => {
    timeBig()
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style)
    const b = document.createElement('button')
    b.id = 'ae-pen'; b.type = 'button'; b.innerHTML = PEN_SVG; b.hidden = true
    // the pen: from the highlighter it switches to the pen (the tool stays armed)
    const penClick = () => { if (lassoOn) setLasso(false); if (eraserOn) setEraser(false); if (hlOn) { setHighlighter(false); if (!inkArmed()) setInk(true) } else setInk(!inkArmed()) }
    const markClick = (kind: Mark) => {
      if (hlOn && hlKind === kind && inkArmed()) { setHighlighter(false); setInk(false); return }
      if (eraserOn) setEraser(false)
      if (lassoOn) setLasso(false)
      setHighlighter(true, kind); setInk(true)
    }
    const hlClick = () => markClick('highlight')
    // the ribbon's 밑줄 / 물결 밑줄 / 취소선 (App.tsx edit): with text selected they mark it (the editor's own); with none
    // each is a Pencil pen
    ;(window as any).__aeMarkPenClick = (kind: Mark): boolean => {
      const sel = getSelection()
      if (sel && !sel.isCollapsed && sel.toString().trim()) return false
      markClick(kind)
      return true
    }
    b.onclick = penClick
    document.body.appendChild(b)
    const hb = document.createElement('button')
    hb.id = 'ae-hl'; hb.type = 'button'; hb.innerHTML = HL_SVG; hb.hidden = true
    hb.onclick = hlClick
    document.body.appendChild(hb)
    // the ribbon's 형광펜 (홈 and 주석): with text selected it highlights that text (the editor's own); with none it is
    // the Pencil highlighter (App.tsx edit)
    ;(window as any).__aeHighlighterClick = (): boolean => {
      const sel = getSelection()
      if (sel && !sel.isCollapsed && sel.toString().trim()) return false
      hlClick()
      return true
    }
    // 펜 and 지우개 beside the ribbon's 형광펜
    const ribbonButton = (cls: string, svg: string, ko: string, en: string, run: () => void) => {
      const x = document.createElement('button')
      x.type = 'button'; x.className = `rb-big ae-rb-tool ${cls}`
      x.innerHTML = `<span class="rb-big-icon">${svg}</span><span>${KO() ? ko : en}</span>`
      x.dataset.tip = KO() ? ko : en
      x.addEventListener('mousedown', (e) => e.preventDefault())
      x.onclick = run
      return x
    }
    // 펜 ▾ (color from the editor's own list, and how thick) and 지우개 ▾ (how big), the way 형광펜 ▾ picks its color.
    // The thickness and the eraser's size are remembered (DrawLayer.tsx reads __aePenWidth, App.tsx __aeEraserSize).
    const NAMES: Record<string, [string, string]> = { red: ['빨강', 'Red'], yellow: ['노랑', 'Yellow'], green: ['초록', 'Green'], blue: ['파랑', 'Blue'], black: ['검정', 'Black'] }
    const WIDTHS: Array<[number, string, string]> = [[1, '가늘게', 'Thin'], [2, '보통', 'Medium'], [4, '굵게', 'Thick']]
    const SIZES: Array<[number, string, string]> = [[7, '작게', 'Small'], [12, '보통', 'Medium'], [22, '크게', 'Large']]
    const g = window as any
    const remembered = (k: string, d: number) => { try { const v = Number(localStorage.getItem(k)); return v > 0 ? v : d } catch { return d } }
    g.__aePenWidth = remembered('alleditor.penWidth', 2)
    g.__aeEraserSize = remembered('alleditor.eraserSize', 12)
    const css = (c: number[]) => `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`
    let pop: HTMLElement | null = null
    const closePop = () => { pop?.remove(); pop = null }
    document.addEventListener('pointerdown', (e) => { if (pop && !(e.target instanceof Node && pop.contains(e.target)) && !(e.target as Element)?.closest?.('.ae-rb-caret')) closePop() }, true)
    const item = (label: string, lead: string, on: boolean, run: () => void) => {
      const x = document.createElement('button'); x.type = 'button'; x.className = 'ae-pop-item' + (on ? ' on' : '')
      x.innerHTML = `${lead}<span class="ae-pop-label">${label}</span>`
      x.addEventListener('mousedown', (e) => e.preventDefault())
      x.onclick = () => { run(); closePop() }
      return x
    }
    const showPop = (caret: HTMLElement, fill: (p: HTMLElement) => void) => {
      if (pop) { closePop(); return }
      pop = document.createElement('div'); pop.className = 'ae-pop'
      fill(pop)
      document.body.append(pop)
      const r = caret.getBoundingClientRect()
      pop.style.left = `${Math.max(8, Math.min(r.left - 60, innerWidth - pop.offsetWidth - 8))}px`
      pop.style.top = `${r.bottom + 4}px`
    }
    const toPen = () => { if (lassoOn) setLasso(false); if (eraserOn) setEraser(false); if (hlOn) setHighlighter(false); if (!inkArmed()) setInk(true) }
    const penMenu = (caret: HTMLElement) => showPop(caret, (p) => {
      const cur = (() => { try { return g.__aeDrawColor?.() } catch { return null } })()
      for (const c of (g.__aeDrawColors ?? []) as Array<{ name: string; rgb: [number, number, number] }>) {
        const nm = NAMES[c.name] ?? [c.name, c.name]
        const same = Array.isArray(cur) && cur.every((v: number, i: number) => Math.abs(v - c.rgb[i]) < 0.01)
        p.append(item(KO() ? nm[0] : nm[1], `<span class="ae-pop-dot" style="background:${css(c.rgb)}"></span>`, same, () => { g.__aeSetDrawColor?.(c.rgb); toPen() }))
      }
      const sep = document.createElement('div'); sep.className = 'ae-pop-sep'; p.append(sep)
      for (const [w, ko, en] of WIDTHS) {
        p.append(item(KO() ? ko : en, `<span class="ae-pop-line"><i style="height:${w * 1.5}px"></i></span>`, g.__aePenWidth === w, () => {
          g.__aePenWidth = w; try { localStorage.setItem('alleditor.penWidth', String(w)) } catch {}
          toPen()
        }))
      }
      const sep2 = document.createElement('div'); sep2.className = 'ae-pop-sep'; p.append(sep2)
      p.append(item(KO() ? '필압 굵기 (세게 누르면 굵게)' : 'Pressure width', `<span class="ae-pop-line" style="justify-content:center">${pressureOn() ? '✓' : ''}</span>`, pressureOn(), () => {
        try { localStorage.setItem('alleditor.pressure', pressureOn() ? '0' : '1') } catch {}
      }))
    })
    const eraserMenu = (caret: HTMLElement) => showPop(caret, (p) => {
      for (const [r, ko, en] of SIZES) {
        p.append(item(KO() ? ko : en, `<span class="ae-pop-size"><i style="width:${r}px;height:${r}px"></i></span>`, g.__aeEraserSize === r, () => {
          g.__aeEraserSize = r; try { localStorage.setItem('alleditor.eraserSize', String(r)) } catch {}
          if (!eraserOn) setEraser(true)
        }))
      }
    })
    const split = (cls: string, main: HTMLElement, label: [string, string], open: (c: HTMLElement) => void) => {
      const w = document.createElement('div'); w.className = `rb-drop-wrap rb-highlight-split ${cls}`
      const caret = document.createElement('button'); caret.type = 'button'; caret.className = 'rb-highlight-caret ae-rb-caret'
      caret.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>'
      caret.title = KO() ? label[0] : label[1]; caret.setAttribute('aria-label', caret.title)
      caret.addEventListener('mousedown', (e) => e.preventDefault())
      caret.onclick = () => open(caret)
      w.append(main, caret)
      return w
    }
    // 페이지 추가: a page after the last one, the size of the last; in a 필기 노트 it has the notebook's paper, which is
    // drawn into it by saving at once (save-pdf.ts appendBlankPages)
    const addPage = (where?: 'above' | 'below') => {
      flushInk()
      const r = g.__aeAddPage?.(where)
      if (!r?.ok) return
      void notebookPaper().then((paper) => { if (paper && paper !== 'plain') setTimeout(() => void g.__aeSave?.(), 250) })
    }
    // 추가 ▾: what goes into the document at the page on screen (as GoodNotes' +)
    // the editor's own button, on whichever ribbon tab has it (the tabs are tried in turn until it shows)
    const clickEngine = async (labels: string[]) => {
      const find = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((x) => !x.closest('.ae-pop') && (labels.includes(x.textContent?.trim() ?? '') || labels.includes(x.dataset.tip ?? '')))
      let btn = find()
      if (!btn) {
        for (const tab of [...document.querySelectorAll<HTMLButtonElement>('button.ribbon-tab')]) {
          tab.click(); await frame(); await frame()
          if ((btn = find())) break
        }
      }
      if (btn && !btn.disabled) { btn.click(); return true }
      return false
    }
    const addMenu = (anchor: HTMLElement) => showPop(anchor, (p) => {
      const ko = KO(), lead = (t: string) => `<span class="ae-pop-line" style="justify-content:center">${t}</span>`
      p.append(
        item(ko ? '이미지' : 'Image', lead('🖼'), false, () => { flushInk(); void clickEngine(['이미지 삽입', 'Insert image']) }),
        item(ko ? '텍스트 상자' : 'Text box', lead('T'), false, () => { flushInk(); setReadMode(false); startTextMode() }),
        item(ko ? '책갈피' : 'Bookmark', lead('🔖'), false, () => {
          if (g.__aeAddBookmark?.()) { markToastText(ko ? '이 페이지에 책갈피를 넣었습니다 (저장하면 남습니다)' : 'Bookmark added (kept when saved)'); return }
          markToastText(ko ? '목차(책갈피) 창을 한 번 연 뒤 다시 해 주세요' : 'Open the outline panel once, then try again')
        }),
      )
      const sep = document.createElement('div'); sep.className = 'ae-pop-sep'; p.append(sep)
      p.append(
        item(ko ? '위에 페이지 추가하기' : 'Add page above', lead('⤒'), false, () => addPage('above')),
        item(ko ? '아래 페이지 추가하기' : 'Add page below', lead('⤓'), false, () => addPage('below')),
        item(ko ? '위로 가져오기 (PDF 파일)' : 'Import above (PDF file)', lead('⇡'), false, () => { flushInk(); void g.__aeImportPdf?.('above') }),
        item(ko ? '아래 가져오기 (PDF 파일)' : 'Import below (PDF file)', lead('⇣'), false, () => { flushInk(); void g.__aeImportPdf?.('below') }),
      )
    })
    // the pen's widths and colors in the ribbon itself while the pen is out (GoodNotes' strip), no menu to open
    const quickBar = () => {
      const q = document.createElement('span'); q.className = 'ae-rb-quick'
      for (const [w, ko, en] of WIDTHS) {
        const x = document.createElement('button'); x.type = 'button'; x.className = 'ae-q-width'; x.dataset.w = String(w)
        x.title = KO() ? ko : en; x.setAttribute('aria-label', x.title)
        x.innerHTML = `<i style="height:${Math.max(2, w * 2)}px"></i>`
        x.addEventListener('mousedown', (e) => e.preventDefault())
        x.onclick = () => { g.__aePenWidth = w; try { localStorage.setItem('alleditor.penWidth', String(w)) } catch {} ; toPen(); placeRibbon() }
        q.append(x)
      }
      const sep = document.createElement('span'); sep.className = 'ae-q-sep'; q.append(sep)
      for (const c of (g.__aeDrawColors ?? []) as Array<{ name: string; rgb: [number, number, number] }>) {
        const x = document.createElement('button'); x.type = 'button'; x.className = 'ae-q-color'; x.dataset.rgb = c.rgb.join(',')
        const nm = NAMES[c.name] ?? [c.name, c.name]
        x.title = KO() ? nm[0] : nm[1]; x.setAttribute('aria-label', x.title)
        x.innerHTML = `<i style="background:${css(c.rgb)}"></i>`
        x.addEventListener('mousedown', (e) => e.preventDefault())
        x.onclick = () => {
          g.__aeSetDrawColor?.(c.rgb); toPen()
          // the ring moves with the touch: the editor takes the new color only on its next render
          for (const y of q.querySelectorAll('.ae-q-color')) y.classList.toggle('active', y === x)
          setTimeout(placeRibbon, 80)
        }
        q.append(x)
      }
      return q
    }
    const shapesMenu = (anchor: HTMLElement) => showPop(anchor, (p) => {
      const ko = KO()
      for (const [k, e, glyph] of [['사각형', 'Rectangle', '▭'], ['타원', 'Ellipse', '◯'], ['화살표', 'Arrow', '↗'], ['다각형', 'Polygon', '⬠']] as const) {
        p.append(item(ko ? k : e, `<span class="ae-pop-line" style="justify-content:center">${glyph}</span>`, false, () => {
          flushInk(); setReadMode(false); if (eraserOn) setEraser(false); if (lassoOn) setLasso(false); if (hlOn) setHighlighter(false)
          void clickEngine([k, e])
        }))
      }
    })
    // the order of GoodNotes: 펜 (with its widths and colors) · 지우개 · 형광펜 · 도형 · 올가미 · 확대 쓰기 · 쓰기 끄기 · 추가
    const placeRibbon = () => {
      for (const wrap of document.querySelectorAll<HTMLElement>('.rb-highlight-drop-wrap')) {
        let pre = wrap.previousElementSibling as HTMLElement | null
        if (!pre?.classList.contains('ae-rb-pre')) {
          pre = document.createElement('span'); pre.className = 'ae-rb-pre'
          const main = ribbonButton('ae-rb-pen', PEN_SVG, '펜', 'Pen', penClick)
          main.querySelector('.rb-big-icon')!.innerHTML = `<span class="rb-big-icon-colored">${PEN_SVG}<span class="rb-color-bar"></span></span>`
          pre.append(
            split('ae-rb-pen-wrap', main, ['펜 색·굵기', 'Pen color and width'], penMenu),
            quickBar(),
            split('ae-rb-eraser-wrap', ribbonButton('ae-rb-eraser', ERASER_SVG, '지우개', 'Eraser', () => setEraser(!eraserOn)), ['지우개 크기', 'Eraser size'], eraserMenu),
          )
          wrap.before(pre)
        }
        let more = wrap.nextElementSibling as HTMLElement | null
        if (!more?.classList.contains('ae-rb-more')) {
          more = document.createElement('span'); more.className = 'ae-rb-more'
          lassoButton = ribbonButton('ae-rb-lasso', LASSO_SVG, '올가미', 'Lasso', () => { setReadMode(false); setLasso(!lassoOn) })
          const m = more
          m.append(
            ribbonButton('ae-rb-shapes', SHAPES_SVG, '도형', 'Shapes', () => shapesMenu(m.querySelector('.ae-rb-shapes') as HTMLElement)),
            lassoButton,
            ribbonButton('ae-rb-zoom', ZOOM_SVG, '확대 쓰기', 'Zoom writing', () => toggleZoom()),
            ribbonButton('ae-rb-stop', STOP_SVG, '쓰기 끄기', 'Stop writing', () => setReadMode(!readMode)),
            ribbonButton('ae-rb-add', ADD_SVG, '추가', 'Add', () => addMenu(m.querySelector('.ae-rb-add') as HTMLElement)))
          wrap.after(m)
        }
        more.querySelector('.ae-rb-lasso')!.classList.toggle('active', lassoOn)
        more.querySelector('.ae-rb-stop')!.classList.toggle('active', readMode)
        more.querySelector('.ae-rb-zoom')!.classList.toggle('active', zoomOn())
        const armed = inkArmed(), penOut = armed && !hlOn
        pre.querySelector('.ae-rb-pen')!.classList.toggle('active', penOut)
        const bar = pre.querySelector<HTMLElement>('.rb-color-bar')
        const c = (() => { try { return g.__aeDrawColor?.() } catch { return null } })()
        if (bar && Array.isArray(c) && bar.style.background !== css(c)) bar.style.background = css(c)
        let quick = pre.querySelector<HTMLElement>('.ae-rb-quick')!
        // the editor's colors may not be there yet when the ribbon first shows
        if (!quick.querySelector('.ae-q-color') && (g.__aeDrawColors ?? []).length) { const q2 = quickBar(); quick.replaceWith(q2); quick = q2 }
        quick.classList.toggle('on', penOut)
        for (const x of quick.querySelectorAll<HTMLElement>('.ae-q-width')) x.classList.toggle('active', Number(x.dataset.w) === Number(g.__aePenWidth))
        for (const x of quick.querySelectorAll<HTMLElement>('.ae-q-color')) {
          const rgb = (x.dataset.rgb ?? '').split(',').map(Number)
          x.classList.toggle('active', Array.isArray(c) && rgb.every((v, i) => Math.abs(v - c[i]) < 0.01))
        }
        pre.querySelector('.ae-rb-eraser')!.classList.toggle('active', eraserOn)
        wrap.querySelector('.rb-highlight-main')?.classList.toggle('active', armed && hlOn && hlKind === 'highlight')
      }
      for (const m of document.querySelectorAll<HTMLElement>('[data-ae-mark]')) {
        const on = inkArmed() && hlOn && hlKind === m.dataset.aeMark
        if (m.classList.contains('active') !== on) m.classList.toggle('active', on)
      }
      // hosted by the writing screen (native-host.ts): its tool, color and width are what the ribbon shows
      try { g.__aeNativePaint?.() } catch {}
    }
    const er = document.createElement('button')
    er.id = 'ae-eraser'; er.type = 'button'; er.innerHTML = ERASER_SVG; er.hidden = true
    er.onclick = () => setEraser(!eraserOn)
    document.body.appendChild(er)
    eraserButton = er
    const sync = () => {
      const hasDoc = !!document.querySelector('.pdf-scroll')
      // a new 필기 노트 opens with the pen out (the home marks it)
      if (hasDoc && document.querySelector('.pdf-page canvas')) {
        try {
          if (localStorage.getItem('alleditor.penOnOpen') === docPath()) { localStorage.removeItem('alleditor.penOnOpen'); setTimeout(() => { if (!inkArmed()) setInk(true) }, 300) }
        } catch {}
      }
      b.hidden = !hasDoc
      const on = inkArmed()
      // the tool disarmed elsewhere (Esc, another tool): the highlighter is off too
      if (!on && hlOn && Date.now() - hlSince > 1500) setHighlighter(false)
      b.classList.toggle('on', on && !hlOn)
      hb.hidden = !hasDoc
      hb.classList.toggle('on', on && hlOn && hlKind === 'highlight')
      hb.setAttribute('aria-label', hlOn && on ? (KO() ? "형광펜 끄기" : "Highlighter off") : (KO() ? "형광펜 (글자 위에 그으면 형광 표시)" : "Highlighter (draw over text)"))
      hb.setAttribute('aria-pressed', String(on && hlOn))
      const ko = KO()
      b.setAttribute('aria-label', on ? (ko ? '펜 끄기' : 'Pen off') : (ko ? '펜으로 쓰기' : 'Write with the pen'))
      b.setAttribute('aria-pressed', String(on))
      er.hidden = !hasDoc
      if (on && eraserOn && !erasing) setEraser(false) // arming the pen ends the eraser
      if (on && lassoOn) setLasso(false)
      er.classList.toggle('on', eraserOn)
      er.setAttribute('aria-label', eraserOn ? (ko ? '지우개 끄기' : 'Eraser off') : (ko ? '지우개 (선을 문질러 지우기)' : 'Eraser (rub out strokes)'))
      er.setAttribute('aria-pressed', String(eraserOn))
      placeRibbon()
      sendInkSoon()
    }
    let raf = 0
    new MutationObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(sync) })
      .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
    sync()
  }
  if (document.body) start(); else addEventListener('DOMContentLoaded', start)
  // a big PDF (over 30 MB): no page thumbnails while it is open (they can be opened again from 보기)
  {
    let tries = 0
    const t = setInterval(() => {
      const g = window as any, path = (() => { try { return String(g.__aeDocPath?.() ?? '') } catch { return '' } })()
      if (++tries > 60) { clearInterval(t); return }
      if (!document.querySelector('.pdf-scroll') || !path) return
      clearInterval(t)
      if (g.__aeBigDoc?.(path) && document.querySelector('.pdf-thumbs')) g.__aeCloseSidebar?.()
    }, 1000)
  }

  // Pencil on the page: no scrolling under the pen
  // and no scrolling by the palm resting on the page while writing: from the Pencil's touch until a moment after it
  // lifts, other touches on the page do nothing (a finger scrolls again right after)
  let stylusDown = 0, stylusUp = 0
  const writing = () => inkArmed() || eraserOn || lassoOn
  const isStylus = (t: Touch) => (t as Touch & { touchType?: string }).touchType === 'stylus'
  document.addEventListener('touchstart', (e) => {
    const stylus = [...e.changedTouches].some(isStylus)
    if (stylus) {
      stylusDown++
      if (!pencilSeen) { pencilSeen = true; document.documentElement.classList.add('ae-pencil'); try { localStorage.setItem('alleditor.pencilSeen', '1') } catch {} }
      if (drawLayer(e.target) || onPage(e.target)) e.preventDefault()
    } else if (!pencilSeen && drawLayer(e.target)) {
      e.preventDefault() // no Pencil yet: a finger draws, so it must not scroll
    } else if (pencilSeen && writing() && onPage(e.target) && (stylusDown > 0 || Date.now() - stylusUp < 300)) {
      e.preventDefault() // the palm
    }
  }, { capture: true, passive: false })
  document.addEventListener('touchmove', (e) => { if (stylusDown > 0 && writing() && onPage(e.target)) e.preventDefault() }, { capture: true, passive: false })
  const stylusEnd = (e: TouchEvent) => { const n = [...e.changedTouches].filter(isStylus).length; if (n) { stylusDown = Math.max(0, stylusDown - n); stylusUp = Date.now() } }
  document.addEventListener('touchend', stylusEnd, true)
  document.addEventListener('touchcancel', stylusEnd, true)

  // the Pencil touching a page while no tool is armed arms the ink tool, and the stroke it started is kept: its
  // points wait until the drawing layer is on screen, then go to it (the rest of the stroke reaches it directly)
  let pending: { id: number; points: PointerEvent[]; up: PointerEvent | null } | null = null
  const replay = (layer: Element, ev: PointerEvent, type: string) =>
    layer.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true, pointerId: ev.pointerId, pointerType: 'pen', isPrimary: true,
      clientX: ev.clientX, clientY: ev.clientY, screenX: ev.screenX, screenY: ev.screenY, pressure: ev.pressure || 0.5,
      button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
    }))
  const flushPending = (tries = 0) => {
    if (!pending) return
    const layer = document.querySelector('.pdf-draw-active')
    if (!layer) { if (tries < 60) requestAnimationFrame(() => flushPending(tries + 1)); else pending = null; return }
    const p = pending
    pending = null
    replay(layer, p.points[0], 'pointerdown')
    for (const ev of p.points.slice(1)) replay(layer, ev, 'pointermove')
    if (p.up) replay(layer, p.up, 'pointerup')
  }
  const autoArm = (e: PointerEvent) => {
    if (e.pointerType !== 'pen') return
    if (pending && e.pointerId === pending.id) {
      e.stopPropagation()
      if (e.type === 'pointermove') pending.points.push(e)
      else if (e.type === 'pointerup' || e.type === 'pointercancel') pending.up = e
      return
    }
    if (readMode || eraserOn || lassoOn || e.type !== 'pointerdown' || drawLayer(e.target) || !onPage(e.target) || document.querySelector('.pdf-draw-active')) return
    e.stopPropagation(); e.preventDefault()
    pending = { id: e.pointerId, points: [e], up: null }
    setInk(true)
    requestAnimationFrame(() => flushPending())
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, autoArm, true)
  // a replayed stroke may ask to capture a pointer that has already lifted: that is not an error here
  const capture = Element.prototype.setPointerCapture
  Element.prototype.setPointerCapture = function (id: number) { try { capture.call(this, id) } catch {} }

  // once a Pencil is in use, finger / palm pointers never reach the drawing layer (they scroll instead),
  // and a second pointer never joins a stroke in progress
  const gate = (e: PointerEvent) => {
    if (!drawLayer(e.target)) return
    lastPen = Date.now()
    if (e.pointerType === 'pen') {
      if (e.type === 'pointerdown') penPointer = e.pointerId
      else if ((e.type === 'pointerup' || e.type === 'pointercancel') && e.pointerId === penPointer) penPointer = null
      return
    }
    if (pencilSeen || (penPointer !== null && e.pointerId !== penPointer)) e.stopPropagation()
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, gate, true)

  // ---- the big-PDF pen layer: the Pencil's pen strokes (not the highlighter's or the markup pens') ----
  {
    const g = window as any
    let cur: { id: number; origIdx: number; pts: number[]; color: [number, number, number]; snap?: number[] } | null = null
    // the pen held still at the end of a stroke: after half a second the stroke becomes the shape it looks like
    let holdAt: [number, number] = [0, 0], holdTimer = 0
    const holdLater = (x: number, y: number) => {
      if (Math.hypot(x - holdAt[0], y - holdAt[1]) < 4) return
      holdAt = [x, y]
      clearTimeout(holdTimer)
      holdTimer = window.setTimeout(() => {
        if (!cur || cur.snap || cur.pts.length < 8) return
        const shape = recognize(cur.pts, 1, false)
        if (!shape) return
        cur.snap = shape
        g.__aeInkClear?.()
        penRedraw()
        const ctx = penCtx(); if (!ctx) return
        const zoom = Number(g.__aePdfZoom?.()) || 1
        ctx.strokeStyle = css(cur.color); ctx.lineCap = 'round'; ctx.lineJoin = 'round'
        ctx.lineWidth = Math.max(0.5, (Number(g.__aePenWidth) || 2) * (Number(g.__aePenScale?.()) || 1) * zoom)
        ctx.beginPath()
        for (let i = 0; i + 1 < shape.length; i += 2) i ? ctx.lineTo(shape[i]!, shape[i + 1]!) : ctx.moveTo(shape[i]!, shape[i + 1]!)
        ctx.stroke()
      }, 500)
    }
    // every PDF: on a small one the editor is quicker, but the stroke still waits on nothing while the Pencil writes
    const usesLayer = (e: PointerEvent) => e.pointerType === 'pen' && inkArmed() && !hlOn && !eraserOn && !lassoOn
    const onPen = (e: PointerEvent) => {
      if (e.type === 'pointerdown') {
        if (!usesLayer(e)) return
        const t = e.target as Element | null
        if (!t?.closest?.('.pdf-scroll') || t.closest('button, input, textarea, .ae-pick-ask, .ae-lasso-box')) return
        const origIdx = g.__aePenPage?.(e.clientX, e.clientY)
        if (origIdx == null) return
        e.stopPropagation(); e.preventDefault()
        clearTimeout(heldTimer); heldTimer = 0
        const c = (() => { try { return g.__aeDrawColor?.() } catch { return null } })()
        cur = { id: e.pointerId, origIdx, pts: [e.clientX, e.clientY], color: Array.isArray(c) && c.length >= 3 ? [c[0], c[1], c[2]] : [0.86, 0.22, 0.18] }
        holdAt = [e.clientX, e.clientY]; clearTimeout(holdTimer)
        lastPen = Date.now()
        return
      }
      if (!cur || e.pointerId !== cur.id) return
      e.stopPropagation(); e.preventDefault()
      if (e.type === 'pointermove') {
        if (cur.snap) return // a shape now: the pen lifts to keep it
        holdLater(e.clientX, e.clientY)
        const ctx = penCtx(); if (!ctx) return
        const zoom = Number(g.__aePdfZoom?.()) || 1
        ctx.strokeStyle = css(cur.color); ctx.lineWidth = Math.max(0.5, (Number(g.__aePenWidth) || 2) * (Number(g.__aePenScale?.()) || 1) * zoom)
        const evs = (e as any).getCoalescedEvents?.() ?? []
        ctx.beginPath(); ctx.moveTo(cur.pts[cur.pts.length - 2]!, cur.pts[cur.pts.length - 1]!)
        for (const q of evs.length ? evs : [e]) { cur.pts.push(q.clientX, q.clientY); ctx.lineTo(q.clientX, q.clientY) }
        ctx.stroke()
        lastPen = Date.now()
        return
      }
      // lifted: the stroke is kept in its page's coordinates, smoothed, with the width it was drawn with
      const st = cur; cur = null
      clearTimeout(holdTimer)
      if (st.pts.length < 6) { penRedraw(); return }
      const raw = g.__aePenToPdf?.(st.origIdx, st.snap ?? st.pts) as number[] | null
      if (!raw || raw.length < 4) { penRedraw(); return }
      const path = st.snap ? raw : ((g.__aeSmooth?.(raw) as number[] | undefined) ?? raw)
      penWaiting.push({ origIdx: st.origIdx, path, color: st.color, width: (Number(g.__aePenWidth) || 2) * (Number(g.__aePenScale?.()) || 1) })
      penRedo.length = 0
      penRedraw()
      clearTimeout(heldTimer)
      heldTimer = window.setTimeout(flushInk, PEN_IDLE_MS)
    }
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, onPen, true)
    addEventListener('scroll', penRedrawLater, true)
    addEventListener('resize', penRedrawLater)
  }

  // ---- 확대 쓰기 (GoodNotes' zoom window): a box on the page and, at the bottom of the screen, that part of the page
  // magnified; what the Pencil writes in the magnified pad goes into the box, small, as strokes of the pen layer.
  // The pad shows the box at one scale across and down (the page keeps its proportions) and a stroke lands exactly
  // where it was written. The box is dragged to move it and by its corner to make it bigger or smaller (smaller =
  // more magnified); − / + and a two-finger pinch on the pad do the same. ← → move the box along the line, ↵ starts
  // the next line at the left margin; writing near the pad's right edge moves it on by itself ----
  {
    const g = window as any
    let box: HTMLElement | null = null, panel: HTMLElement | null = null, pad: HTMLElement | null = null
    let bg: HTMLCanvasElement | null = null, ink: HTMLCanvasElement | null = null
    // the box in its page's own units (fractions of the page box), so it follows scrolling and zoom
    let at: { origIdx: number; fx: number; fy: number; fw: number; fh: number } | null = null
    let cur: { id: number; pts: number[] } | null = null
    const pageEl = (i: number) => document.querySelector<HTMLElement>(`.pdf-page[data-page="${i}"]`)
    const boxRect = () => {
      if (!at) return null
      const pe = pageEl(at.origIdx); if (!pe) return null
      const r = pe.getBoundingClientRect()
      return { left: r.left + at.fx * r.width, top: r.top + at.fy * r.height, width: at.fw * r.width, height: at.fh * r.height, page: r }
    }
    /** the pad's picture of the box: one scale s for both directions, the box at (ox, oy) in the pad */
    const fit = () => {
      const r = boxRect(); if (!r || !pad) return null
      const pw = pad.clientWidth, ph = pad.clientHeight
      const s = Math.min(pw / r.width, ph / r.height)
      return { r, pw, ph, s, ox: 0, oy: (ph - r.height * s) / 2 }
    }
    /** the pad's height follows the box's shape (within limits), so the magnified box fills it */
    const fitPanel = () => {
      const r = boxRect(); if (!r || !pad) return
      const pw = pad.clientWidth || innerWidth - 20
      const want = pw * (r.height / r.width)
      pad.style.height = `${Math.round(Math.min(Math.max(want, 90), innerHeight * 0.5))}px`
    }
    const place = () => {
      const r = boxRect(); if (!r || !box) return
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
      drawPad()
    }
    const pagePicture = (pe: HTMLElement | null): { el: CanvasImageSource; w: number; h: number } | null => {
      if (!pe) return null
      const img = pe.querySelector<HTMLImageElement>('img.ae-native-page')
      if (img && img.complete && img.naturalWidth && img.offsetParent !== null && getComputedStyle(img).display !== 'none') return { el: img, w: img.naturalWidth, h: img.naturalHeight }
      const c = pe.querySelector<HTMLCanvasElement>('canvas:not(.ae-pen-layer)')
      if (c && c.width) return { el: c, w: c.width, h: c.height }
      return null
    }
    // what the page shows besides its picture: the strokes already in the document (the editor's drawing layer, an
    // svg) — the pad showed only the page picture and the stroke being written. Turned into a picture once per change.
    let layerPic: { key: string; img: HTMLImageElement } | null = null
    const layerPicture = (pe: HTMLElement | null): HTMLImageElement | null => {
      const svg = pe?.querySelector<SVGSVGElement>('svg.pdf-draw-layer')
      if (!svg || !svg.querySelector('g')) return null
      const xml = new XMLSerializer().serializeToString(svg)
      if (layerPic?.key === xml) return layerPic.img.complete && layerPic.img.naturalWidth ? layerPic.img : null
      const img = new Image()
      layerPic = { key: xml, img }
      img.onload = () => drawPad()
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml)
      return null
    }
    // a big PDF drawn by the iPad (native-pages.ts): the web has no picture of the page; the part under the box is asked
    // of the iPad at the pad's own resolution
    let cropPic: { url: string; img: HTMLImageElement } | null = null
    const cropPicture = (origIdx: number, fx: number, fy: number, fw: number, fh: number, outW: number): HTMLImageElement | null => {
      const u0 = devicePageUrl(docPath(), origIdx, Math.min(3000, Math.round(outW)))
      if (!u0) return null
      const url = `${u0}&crop=${fx.toFixed(4)},${fy.toFixed(4)},${fw.toFixed(4)},${fh.toFixed(4)}`
      if (cropPic?.url === url) return cropPic.img.complete && cropPic.img.naturalWidth ? cropPic.img : null
      const img = new Image()
      const prev = cropPic
      cropPic = { url, img }
      img.onload = () => drawPad()
      img.src = url
      // until it comes, the last one (the box moved a little) is better than nothing
      return prev?.img.complete && prev.img.naturalWidth ? prev.img : null
    }
    /** the pad: the page under the box, magnified, and the strokes written into it that are still waiting */
    const drawPad = () => {
      if (!pad || !bg || !ink || !at) return
      const f = fit(); if (!f) return
      const { r, pw, ph, s, ox, oy } = f
      const dpr = window.devicePixelRatio || 1
      for (const c of [bg, ink]) { c.width = Math.round(pw * dpr); c.height = Math.round(ph * dpr) }
      const ctx = bg.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = '#d9d9de'; ctx.fillRect(0, 0, pw, ph)
      ctx.fillStyle = '#fff'; ctx.fillRect(ox, oy, r.width * s, r.height * s)
      const pe = pageEl(at.origIdx)
      const pic = pagePicture(pe)
      if (pic) {
        const kx = pic.w / r.page.width, ky = pic.h / r.page.height
        try { ctx.drawImage(pic.el, (r.left - r.page.left) * kx, (r.top - r.page.top) * ky, r.width * kx, r.height * ky, ox, oy, r.width * s, r.height * s) } catch {}
      } else if (bigDoc()) {
        const crop = cropPicture(at.origIdx, at.fx, at.fy, at.fw, at.fh, r.width * s * (window.devicePixelRatio || 1))
        if (crop) try { ctx.drawImage(crop, ox, oy, r.width * s, r.height * s) } catch {}
      }
      const layer = layerPicture(pe)
      if (layer) {
        // the svg is the page's size in screen pixels
        const kx = layer.naturalWidth / r.page.width, ky = layer.naturalHeight / r.page.height
        try { ctx.drawImage(layer, (r.left - r.page.left) * kx, (r.top - r.page.top) * ky, r.width * kx, r.height * ky, ox, oy, r.width * s, r.height * s) } catch {}
      }
      const ic = ink.getContext('2d')!; ic.setTransform(dpr, 0, 0, dpr, 0, 0); ic.clearRect(0, 0, pw, ph)
      ic.save(); ic.beginPath(); ic.rect(ox, oy, r.width * s, r.height * s); ic.clip()
      ic.lineCap = 'round'; ic.lineJoin = 'round'
      const zoom = Number(g.__aePdfZoom?.()) || 1
      for (const st of penWaiting) {
        if (st.origIdx !== at.origIdx) continue
        const pts = g.__aePenToScreen?.(st.origIdx, st.path) as number[] | null
        if (!pts) continue
        ic.strokeStyle = css(st.color); ic.lineWidth = Math.max(0.5, st.width * zoom * s)
        ic.beginPath()
        for (let i = 0; i + 1 < pts.length; i += 2) { const x = ox + (pts[i]! - r.left) * s, y = oy + (pts[i + 1]! - r.top) * s; i ? ic.lineTo(x, y) : ic.moveTo(x, y) }
        ic.stroke()
      }
      ic.restore()
    }
    const clampBox = () => {
      if (!at) return
      at.fw = Math.min(Math.max(at.fw, 0.06), 0.94); at.fh = Math.min(Math.max(at.fh, 0.015), 0.6)
      at.fx = Math.min(Math.max(0, at.fx), 1 - at.fw)
      at.fy = Math.min(Math.max(0, at.fy), 1 - at.fh)
    }
    const move = (dx: number, dy: number) => {
      if (!at) return
      at.fx += dx; at.fy += dy; clampBox(); place()
    }
    /** the box k times as big (its top left stays): smaller is more magnified */
    const resize = (k: number) => {
      if (!at) return
      at.fw *= k; at.fh *= k; clampBox(); fitPanel(); requestAnimationFrame(keepInSight)
    }
    /** the box kept in sight above the pad: the pages scroll when it would be under the pad or off the top */
    const keepInSight = () => {
      const r = boxRect(); if (!r || !panel) return
      const sc = document.querySelector<HTMLElement>('.pdf-scroll'); if (!sc) return
      const top = sc.getBoundingClientRect().top + 8, bottom = panel.getBoundingClientRect().top - 12
      if (r.top + r.height > bottom) sc.scrollTop += r.top + r.height - bottom + 24
      else if (r.top < top) sc.scrollTop -= top - r.top + 24
      requestAnimationFrame(place)
    }
    const nextLine = () => { if (!at) return; at.fx = 0.08; move(0, at.fh * 0.9); keepInSight() }
    const open = () => {
      const cands = [...document.querySelectorAll<HTMLElement>('.pdf-page')]
      const mid = innerHeight / 2
      const page = cands.find((p) => { const r = p.getBoundingClientRect(); return r.top <= mid && r.bottom >= mid }) ?? cands.find((p) => p.getBoundingClientRect().bottom > 0)
      if (!page) return
      const origIdx = Number(page.dataset.page)
      const r = page.getBoundingClientRect()
      // a box a third of the page wide at the left margin of the middle of the screen, shaped like the pad
      const padW = innerWidth - 20, padH = Math.min(innerHeight * 0.4, 360) - 58
      const fw = 0.34, fh = (fw * r.width * (padH / padW)) / r.height
      at = { origIdx, fx: 0.08, fy: Math.min(0.85, Math.max(0.05, (mid - r.top) / r.height - fh / 2)), fw, fh }
      clampBox()
      if (!inkArmed()) setInk(true)
      box = document.createElement('div'); box.className = 'ae-zoom-box'
      const grip = document.createElement('div'); grip.className = 'ae-zoom-grip'; box.append(grip)
      document.body.append(box)
      panel = document.createElement('div'); panel.className = 'ae-zoom-panel'
      const bar = document.createElement('div'); bar.className = 'ae-zoom-bar'
      const b = (t: string, label: string, run: () => void) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.title = label; x.setAttribute('aria-label', label); x.onclick = run; return x }
      const ko = KO()
      bar.append(
        b('↶', ko ? '실행 취소' : 'Undo', () => { g.__aePenUndo?.(false); penRedraw(); drawPad() }),
        b('↷', ko ? '다시 실행' : 'Redo', () => { g.__aePenUndo?.(true); penRedraw(); drawPad() }),
        Object.assign(document.createElement('span'), { className: 'gap' }),
        b('−', ko ? '덜 확대' : 'Less zoom', () => resize(1.25)),
        b('+', ko ? '더 확대' : 'More zoom', () => resize(0.8)),
        b('←', ko ? '왼쪽으로' : 'Left', () => move(-(at?.fw ?? 0) * 0.8, 0)),
        b('→', ko ? '오른쪽으로' : 'Right', () => move((at?.fw ?? 0) * 0.8, 0)),
        b('↵', ko ? '다음 줄' : 'Next line', nextLine),
        b('✕', ko ? '확대 쓰기 닫기' : 'Close', close),
      )
      pad = document.createElement('div'); pad.className = 'ae-zoom-pad'
      bg = document.createElement('canvas'); ink = document.createElement('canvas'); pad.append(bg, ink)
      panel.append(bar, pad); document.body.append(panel)
      // the box moves when dragged on the page, and takes the size its corner is dragged to
      let drag: { mode: 'move' | 'size'; x: number; y: number } | null = null
      box.addEventListener('pointerdown', (e) => {
        e.stopPropagation(); e.preventDefault()
        drag = { mode: e.target === grip ? 'size' : 'move', x: e.clientX, y: e.clientY }
        try { box!.setPointerCapture(e.pointerId) } catch {}
      })
      box.addEventListener('pointermove', (e) => {
        if (!drag || !at) return
        const r = boxRect(); if (!r) return
        const dx = (e.clientX - drag.x) / r.page.width, dy = (e.clientY - drag.y) / r.page.height
        drag.x = e.clientX; drag.y = e.clientY
        if (drag.mode === 'move') { move(dx, dy); return }
        at.fw += dx; at.fh += dy; clampBox(); fitPanel(); place()
      })
      const endDrag = () => { if (drag) requestAnimationFrame(keepInSight); drag = null }
      box.addEventListener('pointerup', endDrag); box.addEventListener('pointercancel', endDrag)
      pad.addEventListener('pointerdown', onPad); pad.addEventListener('pointermove', onPad)
      pad.addEventListener('pointerup', onPad); pad.addEventListener('pointercancel', onPad)
      fitPanel()
      requestAnimationFrame(keepInSight)
      document.querySelector('.ae-rb-zoom')?.classList.add('active')
    }
    function close() {
      flushInk()
      box?.remove(); panel?.remove(); box = panel = pad = bg = ink = null; at = null; cur = null; fingers.clear()
      document.querySelector('.ae-rb-zoom')?.classList.remove('active')
    }
    // two fingers pinching on the pad: the box gets smaller (more magnified) or bigger
    const fingers = new Map<number, [number, number]>()
    let pinchFrom = 0, pinchBox: [number, number] | null = null
    const spread = () => { const v = [...fingers.values()]; return v.length < 2 ? 0 : Math.hypot(v[0]![0] - v[1]![0], v[0]![1] - v[1]![1]) }
    function onFinger(e: PointerEvent) {
      e.preventDefault(); e.stopPropagation()
      if (e.type === 'pointerdown') { fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size === 2 && at) { pinchFrom = spread(); pinchBox = [at.fw, at.fh] } return }
      if (!fingers.has(e.pointerId)) return
      if (e.type === 'pointermove') {
        fingers.set(e.pointerId, [e.clientX, e.clientY])
        if (fingers.size === 2 && pinchFrom > 0 && pinchBox && at) {
          const k = pinchFrom / Math.max(1, spread())
          at.fw = pinchBox[0] * k; at.fh = pinchBox[1] * k; clampBox(); place()
        }
        return
      }
      fingers.delete(e.pointerId)
      if (fingers.size < 2 && pinchBox) { pinchBox = null; pinchFrom = 0; fitPanel(); requestAnimationFrame(keepInSight) }
    }
    /** the Pencil (or, before any Pencil, a finger) writing in the pad: its points, mapped into the box, make a stroke */
    function onPad(e: PointerEvent) {
      if (!pad || !ink || !at) return
      if (e.pointerType === 'touch' && (document.documentElement.classList.contains('ae-pencil') || fingers.size || (cur && e.pointerId !== cur.id && e.type === 'pointerdown'))) {
        if (cur && e.type === 'pointerdown' && !document.documentElement.classList.contains('ae-pencil')) {
          // a second finger before any Pencil: a pinch, not writing
          fingers.set(cur.id, [cur.pts[cur.pts.length - 2]!, cur.pts[cur.pts.length - 1]!]); cur = null; drawPad()
        }
        onFinger(e); return
      }
      e.preventDefault(); e.stopPropagation()
      const pr = pad.getBoundingClientRect(), f = fit(); if (!f) return
      const { r, s, ox, oy } = f
      const toPage = (x: number, y: number) => [r.left + (x - pr.left - ox) / s, r.top + (y - pr.top - oy) / s]
      if (e.type === 'pointerdown') { cur = { id: e.pointerId, pts: [e.clientX, e.clientY] }; try { pad.setPointerCapture(e.pointerId) } catch {} ; clearTimeout(heldTimer); heldTimer = 0; lastPen = Date.now(); return }
      if (!cur || e.pointerId !== cur.id) return
      if (e.type === 'pointermove') {
        const ic = ink.getContext('2d')!, c = (() => { try { return g.__aeDrawColor?.() } catch { return null } })() ?? [0, 0, 0]
        const zoom = Number(g.__aePdfZoom?.()) || 1
        ic.strokeStyle = css(c); ic.lineCap = 'round'; ic.lineJoin = 'round'
        ic.lineWidth = Math.max(0.5, (Number(g.__aePenWidth) || 2) * (Number(g.__aePenScale?.()) || 1) * zoom * s)
        const evs = (e as any).getCoalescedEvents?.() ?? []
        ic.beginPath(); ic.moveTo(cur.pts[cur.pts.length - 2]! - pr.left, cur.pts[cur.pts.length - 1]! - pr.top)
        for (const q of evs.length ? evs : [e]) { cur.pts.push(q.clientX, q.clientY); ic.lineTo(q.clientX - pr.left, q.clientY - pr.top) }
        ic.stroke(); lastPen = Date.now()
        return
      }
      const st = cur; cur = null
      if (st.pts.length < 4) return
      const screen: number[] = []
      for (let i = 0; i + 1 < st.pts.length; i += 2) screen.push(...toPage(st.pts[i]!, st.pts[i + 1]!))
      const raw = g.__aePenToPdf?.(at.origIdx, screen) as number[] | null
      if (raw && raw.length >= 4) {
        const c = (() => { try { return g.__aeDrawColor?.() } catch { return null } })()
        penWaiting.push({ origIdx: at.origIdx, path: (g.__aeSmooth?.(raw) as number[] | undefined) ?? raw, color: Array.isArray(c) && c.length >= 3 ? [c[0], c[1], c[2]] : [0, 0, 0], width: (Number(g.__aePenWidth) || 2) * (Number(g.__aePenScale?.()) || 1) })
        penRedo.length = 0
        penRedraw()
        clearTimeout(heldTimer); heldTimer = window.setTimeout(flushInk, PEN_IDLE_MS)
      }
      // writing reached the right edge of the magnified box: the box moves on along the line (or to the next one)
      const lastX = st.pts[st.pts.length - 2]! - pr.left - ox
      if (lastX > r.width * s * 0.8) {
        if (at.fx + at.fw * 1.5 > 0.97) nextLine(); else move(at.fw * 0.6, 0)
      } else drawPad()
    }
    g.__aeZoomOpen = () => !!panel
    g.__aeZoomToggle = () => (panel ? close() : open())
    g.__aeZoomClose = () => { if (panel) close() }
    addEventListener('scroll', () => { if (panel) requestAnimationFrame(place) }, true)
    addEventListener('resize', () => { if (panel) { fitPanel(); requestAnimationFrame(place) } })
    // strokes put into the document while the pad is open (after the pen rests) show in it too
    setInterval(() => { if (panel && !cur) drawPad() }, 1000)
  }

  // ---- 올가미 ----
  {
    const g = window as any
    let line: SVGSVGElement | null = null, poly: SVGPolylineElement | null = null, pts: Array<[number, number]> = []
    let drawing: number | null = null
    let sel: { origIdx: number; items: any[]; rect: { left: number; top: number; width: number; height: number } } | null = null
    let boxEl: HTMLElement | null = null, menu: HTMLElement | null = null
    const clear = () => { sel = null; boxEl?.remove(); boxEl = null; menu?.remove(); menu = null; line?.remove(); line = null; poly = null; pts = [] }
    g.__aeLassoClear = clear
    const showSel = () => {
      if (!sel) return
      const r = sel.rect, pad = 6
      boxEl = document.createElement('div'); boxEl.className = 'ae-lasso-box'
      Object.assign(boxEl.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` })
      const scaleH = document.createElement('div'); scaleH.className = 'ae-ls-scale'
      const rotH = document.createElement('div'); rotH.className = 'ae-ls-rot'
      boxEl.append(scaleH, rotH)
      document.body.append(boxEl)
      // dragging the box moves what it holds; its corner makes it bigger or smaller (from the opposite corner), the
      // handle above it turns it (about its middle) — as GoodNotes' lasso
      let from: [number, number] | null = null, id = -1, mode: 'move' | 'scale' | 'rot' = 'move'
      const anchor = (): [number, number] => [r.left, r.top]
      const middle = (): [number, number] => [r.left + r.width / 2, r.top + r.height / 2]
      const scaleOf = (x: number, y: number) => {
        const [ax, ay] = anchor()
        return Math.max(0.1, Math.hypot(x - ax, y - ay) / Math.max(1, Math.hypot(from![0] - ax, from![1] - ay)))
      }
      const turnOf = (x: number, y: number) => {
        const [mx, my] = middle()
        let d = (Math.atan2(y - my, x - mx) - Math.atan2(from![1] - my, from![0] - mx)) * 180 / Math.PI
        // close to a right angle or none: snapped to it, as GoodNotes does
        for (const q of [0, 90, 180, -90, -180, 270, -270]) if (Math.abs(d - q) < 4) d = q
        return d
      }
      boxEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation(); e.preventDefault()
        from = [e.clientX, e.clientY]; id = e.pointerId
        mode = e.target === scaleH ? 'scale' : e.target === rotH ? 'rot' : 'move'
        try { boxEl!.setPointerCapture(e.pointerId) } catch {}
        menu?.remove(); menu = null
      })
      boxEl.addEventListener('pointermove', (e) => {
        if (!from || e.pointerId !== id) return
        e.stopPropagation()
        if (mode === 'move') { boxEl!.style.transform = `translate(${e.clientX - from[0]}px, ${e.clientY - from[1]}px)`; return }
        if (mode === 'scale') { boxEl!.style.transformOrigin = `${pad}px ${pad}px`; boxEl!.style.transform = `scale(${scaleOf(e.clientX, e.clientY)})`; return }
        boxEl!.style.transformOrigin = '50% 50%'; boxEl!.style.transform = `rotate(${turnOf(e.clientX, e.clientY)}deg)`
      })
      const end = (e: PointerEvent) => {
        if (!from || e.pointerId !== id) return
        e.stopPropagation()
        const dx = e.clientX - from[0], dy = e.clientY - from[1]
        const k = mode === 'scale' ? scaleOf(e.clientX, e.clientY) : 1, deg = mode === 'rot' ? turnOf(e.clientX, e.clientY) : 0
        from = null
        const done = () => { lastPen = Date.now(); clear(); if (!bigDoc()) saveSoon() }
        if (mode === 'move' && Math.hypot(dx, dy) > 3 && sel) { g.__aeLassoMove?.(sel, dx, dy); done() }
        else if (mode === 'scale' && Math.abs(k - 1) > 0.02 && sel) { const [ax, ay] = anchor(); g.__aeLassoTransform?.(sel, { k, cx: ax, cy: ay }); done() }
        else if (mode === 'rot' && Math.abs(deg) > 0.5 && sel) { const [mx, my] = middle(); g.__aeLassoTransform?.(sel, { deg, cx: mx, cy: my }); done() }
        else { boxEl!.style.transform = ''; showMenu() }
      }
      boxEl.addEventListener('pointerup', end)
      boxEl.addEventListener('pointercancel', end)
      showMenu()
    }
    const showMenu = () => {
      if (!sel || !boxEl) return
      menu?.remove()
      const ko = KO()
      menu = document.createElement('div'); menu.className = 'ae-pick-ask'
      const label = document.createElement('span'); label.textContent = ko ? `${sel.items.length}개` : `${sel.items.length}`
      label.title = ko ? '상자를 끌면 옮기고, 모서리로 크기, 위 손잡이로 돌립니다' : 'Drag to move, the corner to resize, the top handle to turn'
      const btn = (t: string, run: () => void, cls = '') => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; if (cls) b.className = cls; b.addEventListener('pointerdown', (e) => e.stopPropagation(), true); b.onclick = run; return b }
      const no = btn(ko ? '취소' : 'Cancel', clear)
      const after = () => { lastPen = Date.now(); clear(); if (!bigDoc()) saveSoon() }
      const colors = ((g.__aeDrawColors ?? []) as Array<{ name: string; rgb: [number, number, number] }>).map((c) => {
        const b = btn('', () => { g.__aeLassoTransform?.(sel!, { color: c.rgb }); after() }, 'ae-ls-dot')
        b.style.background = css(c.rgb); b.setAttribute('aria-label', c.name); return b
      })
      const sep = () => { const x = document.createElement('span'); x.className = 'ae-ls-sep'; return x }
      const copy = btn(ko ? '복사' : 'Copy', () => {
        clip = g.__aeLassoCopy?.(sel!) ?? []
        clear(); markToast(ko ? '복사했습니다 · 올가미로 놓을 곳을 탭하세요' : 'Copied · tap with the lasso where it goes')
      })
      const dup = btn(ko ? '복제' : 'Duplicate', () => {
        const items = g.__aeLassoCopy?.(sel!) ?? [], b = boxEl!.getBoundingClientRect()
        if (items.length) g.__aeLassoPaste?.(items, b.left + b.width / 2 + 24, b.top + b.height / 2 + 24)
        after()
      })
      const del = btn(ko ? '지우기' : 'Delete', () => { const n = g.__aeDeleteItems?.(sel!.items.filter((it: any) => it.drawingId || it.markupId || it.annot)); clear(); if (n && !bigDoc()) saveSoon() }, 'yes')
      menu.append(label, ...colors, sep(), copy, dup, no, del)
      document.body.append(menu)
      const b = boxEl.getBoundingClientRect()
      menu.style.left = `${Math.max(8, Math.min(b.left + b.width / 2 - menu.offsetWidth / 2, innerWidth - menu.offsetWidth - 8))}px`
      menu.style.top = `${b.bottom + 8 + menu.offsetHeight > innerHeight - 8 ? Math.max(8, b.top - menu.offsetHeight - 8) : b.bottom + 8}px`
    }
    const onPdf = (t: EventTarget | null) => t instanceof Element && !!t.closest('.pdf-scroll') && !t.closest('.ae-lasso-box, .ae-pick-ask')
    const lasso = (e: PointerEvent) => {
      if (!lassoOn) return
      if (e.type === 'pointerdown') {
        if (!onPdf(e.target) || (e.pointerType === 'touch' && pencilSeen)) return
        clear(); drawing = e.pointerId; pts = [[e.clientX, e.clientY]]
        line = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); line.setAttribute('class', 'ae-lasso-line')
        poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline')
        poly.setAttribute('fill', 'rgba(10,132,255,.06)'); poly.setAttribute('stroke', '#0a84ff'); poly.setAttribute('stroke-width', '1.5'); poly.setAttribute('stroke-dasharray', '5 4')
        line.append(poly); document.body.append(line)
      } else if (e.pointerId !== drawing) return
      e.stopPropagation(); e.preventDefault()
      if (e.type === 'pointermove') {
        const evs = (e as any).getCoalescedEvents?.() ?? []
        for (const q of evs.length ? evs : [e]) pts.push([q.clientX, q.clientY])
        poly?.setAttribute('points', pts.map((q) => q.join(',')).join(' '))
        return
      }
      if (e.type === 'pointerup' || e.type === 'pointercancel') {
        drawing = null
        const loop = pts.slice()
        line?.remove(); line = null; poly = null
        if (loop.length < 4 || Math.hypot(loop[loop.length - 1]![0] - loop[0]![0], loop[loop.length - 1]![1] - loop[0]![1]) < 8 && loop.every((q) => Math.hypot(q[0] - loop[0]![0], q[1] - loop[0]![1]) < 10)) {
          // a tap: what was copied can be put there
          if (clip.length) askPaste(loop[0]![0], loop[0]![1])
          return
        }
        void Promise.resolve(g.__aeLassoSelect?.(loop)).then((r: any) => { if (r && lassoOn) { sel = r; showSel() } else if (lassoOn) markToastLasso() })
      }
    }
    let clip: any[] = []
    const askPaste = (x: number, y: number) => {
      menu?.remove()
      menu = document.createElement('div'); menu.className = 'ae-pick-ask'
      const ko = KO()
      const b = document.createElement('button'); b.type = 'button'; b.className = 'yes'; b.textContent = ko ? '붙여넣기' : 'Paste'
      const n = document.createElement('button'); n.type = 'button'; n.textContent = ko ? '취소' : 'Cancel'
      for (const bt of [b, n]) bt.addEventListener('pointerdown', (e) => e.stopPropagation(), true)
      b.onclick = () => { const k = g.__aeLassoPaste?.(clip, x, y); menu?.remove(); menu = null; if (k) { lastPen = Date.now(); if (!bigDoc()) saveSoon() } }
      n.onclick = () => { menu?.remove(); menu = null }
      menu.append(b, n); document.body.append(menu)
      menu.style.left = `${Math.max(8, Math.min(x - menu.offsetWidth / 2, innerWidth - menu.offsetWidth - 8))}px`
      menu.style.top = `${Math.max(8, y - menu.offsetHeight - 14)}px`
    }
    const markToast = (text: string) => {
      const t = document.createElement('div'); t.className = 'ae-mark-toast'; t.textContent = text
      document.body.append(t); setTimeout(() => t.remove(), 2200)
    }
    const markToastLasso = () => {
      const t = document.createElement('div'); t.className = 'ae-mark-toast'
      t.textContent = KO() ? '둘러싼 곳에 고를 것이 없습니다' : 'Nothing inside the loop'
      document.body.append(t); setTimeout(() => t.remove(), 1600)
    }
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, lasso, true)
    addEventListener('scroll', () => { if (sel && !drawing) clear() }, true)
  }

  // ---- two fingers tapped: undo; three: redo (as in Notes and other writing apps) ----
  {
    let start: { n: number; t: number; pts: Map<number, [number, number]>; moved: boolean } | null = null
    const undoRedo = (redo: boolean) => {
      // a stroke still waiting on the big-PDF pen layer is taken back (or brought back) there
      if ((window as any).__aePenUndo?.(redo)) { const t = document.createElement('div'); t.className = 'ae-mark-toast'; t.textContent = redo ? (KO() ? '다시 실행' : 'Redo') : (KO() ? '실행 취소' : 'Undo'); document.body.append(t); setTimeout(() => t.remove(), 900); return }
      const b = [...document.querySelectorAll<HTMLButtonElement>('button.qa-btn')].find((x) => {
        const l = x.getAttribute('aria-label') ?? ''
        return redo ? /⇧⌘Z|Shift\+Ctrl\+Z|Ctrl\+Y|다시 실행|Redo/i.test(l) : /(⌘Z|Ctrl\+Z)\)?$/.test(l) && !/⇧|Shift|다시|Redo/i.test(l)
      })
      if (b && !b.disabled) { b.click(); const t = document.createElement('div'); t.className = 'ae-mark-toast'; t.textContent = redo ? (KO() ? '다시 실행' : 'Redo') : (KO() ? '실행 취소' : 'Undo'); document.body.append(t); setTimeout(() => t.remove(), 900) }
    }
    document.addEventListener('touchstart', (e) => {
      if (!(e.target instanceof Element) || !e.target.closest('.pdf-scroll') || [...e.touches].some((t) => (t as any).touchType === 'stylus')) { start = null; return }
      if (!start || e.touches.length === 1) start = { n: 0, t: Date.now(), pts: new Map(), moved: false }
      for (const t of e.changedTouches) start.pts.set(t.identifier, [t.clientX, t.clientY])
      start.n = Math.max(start.n, e.touches.length)
    }, true)
    document.addEventListener('touchmove', (e) => {
      if (!start) return
      for (const t of e.changedTouches) { const p = start.pts.get(t.identifier); if (p && Math.hypot(t.clientX - p[0], t.clientY - p[1]) > 12) start.moved = true }
    }, true)
    document.addEventListener('touchend', (e) => {
      if (!start || e.touches.length > 0) return
      const s = start; start = null
      if (s.moved || Date.now() - s.t > 350) return
      if (s.n === 2) undoRedo(false)
      else if (s.n === 3) undoRedo(true)
    }, true)
    document.addEventListener('touchcancel', () => { start = null }, true)
  }

  // ---- Apple Pencil Pro squeeze (AllEditorDialogs.swift): a palette of the tools at the Pencil ----
  {
    const g = window as any
    let pal: HTMLElement | null = null, lastAt: [number, number] = [innerWidth / 2, innerHeight / 2]
    window.addEventListener('pointermove', (e) => { if (e.pointerType === 'pen') lastAt = [e.clientX, e.clientY] }, true)
    window.addEventListener('pointerdown', (e) => { if (pal && !(e.target instanceof Node && pal.contains(e.target))) { pal.remove(); pal = null } }, true)
    const open = () => {
      pal?.remove()
      pal = document.createElement('div'); pal.className = 'ae-palette'
      const ko = KO()
      const tool = (svg: string, label: string, on: boolean, run: () => void) => {
        const b = document.createElement('button'); b.type = 'button'; b.innerHTML = svg; b.title = label; b.setAttribute('aria-label', label)
        if (on) b.classList.add('on')
        b.onclick = () => { run(); pal?.remove(); pal = null }
        return b
      }
      const armed = inkArmed()
      const sep = () => { const x = document.createElement('span'); x.className = 'sep'; return x }
      pal.append(
        tool(PEN_SVG, ko ? '펜' : 'Pen', armed && !hlOn && !eraserOn, () => { setLasso(false); if (eraserOn) setEraser(false); if (hlOn) setHighlighter(false); if (!inkArmed()) setInk(true) }),
        tool(HL_PEN_SVG, ko ? '형광펜' : 'Highlighter', armed && hlOn && hlKind === 'highlight', () => { setLasso(false); if (eraserOn) setEraser(false); setHighlighter(true); setInk(true) }),
        tool(UL_SVG, ko ? '밑줄' : 'Underline', armed && hlOn && hlKind === 'underline', () => { setLasso(false); if (eraserOn) setEraser(false); setHighlighter(true, 'underline'); setInk(true) }),
        tool(ERASER_SVG, ko ? '지우개' : 'Eraser', eraserOn, () => { setLasso(false); setEraser(true) }),
        tool(LASSO_SVG, ko ? '올가미' : 'Lasso', lassoOn, () => setLasso(true)),
        sep(),
      )
      const cur = (() => { try { return g.__aeDrawColor?.() } catch { return null } })()
      for (const c of (g.__aeDrawColors ?? []) as Array<{ name: string; rgb: [number, number, number] }>) {
        const same = Array.isArray(cur) && cur.every((v: number, i: number) => Math.abs(v - c.rgb[i]!) < 0.01)
        const b = tool(`<span class="dot" style="background:rgb(${c.rgb.map((v) => Math.round(v * 255)).join(',')})"></span>`, c.name, same, () => { g.__aeSetDrawColor?.(c.rgb); setLasso(false); if (eraserOn) setEraser(false); if (hlOn) setHighlighter(false); if (!inkArmed()) setInk(true) })
        pal.append(b)
      }
      document.body.append(pal)
      const [x, y] = lastAt
      pal.style.left = `${Math.max(8, Math.min(x - pal.offsetWidth / 2, innerWidth - pal.offsetWidth - 8))}px`
      pal.style.top = `${y - pal.offsetHeight - 24 > 8 ? y - pal.offsetHeight - 24 : Math.min(innerHeight - pal.offsetHeight - 8, y + 24)}px`
    }
    let lastSq = 0
    addEventListener('message', (e) => {
      if ((e.data as { type?: string } | null)?.type !== 'ae-pencil-squeeze' || !document.querySelector('.pdf-scroll')) return
      try { const fe = window.frameElement as HTMLElement | null; if (fe && (fe.hidden || fe.offsetParent === null)) return } catch {}
      if (document.hidden) return
      const now = Date.now(); if (now - lastSq < 300) return; lastSq = now
      if (pal) { pal.remove(); pal = null } else open()
    })
  }

  // Apple Pencil double tap (home.ts passes it on): the eraser, and back to the tool used before it (pen or
  // highlighter), as Notes does
  let beforeEraser: 'pen' | Mark = 'pen'
  let lastTap = 0
  addEventListener('message', (e) => {
    if ((e.data as { type?: string } | null)?.type !== 'ae-pencil-tap' || !document.querySelector('.pdf-scroll')) return
    // a PDF tab that is not on screen (another tab is) leaves it to that one
    try { const fe = window.frameElement as HTMLElement | null; if (fe && (fe.hidden || fe.offsetParent === null)) return } catch {}
    if (document.hidden) return
    // the home page passes the app's window event on as well: one tap, one switch
    const now = Date.now(); if (now - lastTap < 300) return; lastTap = now
    if (lassoOn) setLasso(false)
    if (eraserOn) {
      setEraser(false)
      if (beforeEraser !== 'pen') setHighlighter(true, beforeEraser)
      setInk(true)
    } else {
      beforeEraser = hlOn && inkArmed() ? hlKind : 'pen'
      setEraser(true)
    }
  })
}

// ---- 그리고 멈추면 도형 (GoodNotes' draw and hold): a stroke held still at its end for half a second becomes the shape
// it looks like: a straight line, an ellipse, a rectangle, a triangle or another polygon of up to six corners; a
// highlighter's stroke becomes a straight line. Points are [x, y, x, y, ...] in any units, `unit` pixels each ----
function recognize(pts: number[], unit: number, lineOnly: boolean): number[] | null {
  const n = pts.length >> 1
  if (n < 4) return null
  const P: Array<[number, number]> = []
  for (let i = 0; i < n; i++) P.push([pts[2 * i]!, pts[2 * i + 1]!])
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0
  for (let i = 0; i < n; i++) {
    const [x, y] = P[i]!
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y
    if (i) len += Math.hypot(x - P[i - 1]![0], y - P[i - 1]![1])
  }
  const w = x1 - x0, h = y1 - y0, diag = Math.hypot(w, h)
  if (diag * unit < 16) return null
  const S = P[0]!, E = P[n - 1]!
  const segDist = (p: [number, number], a: [number, number], b: [number, number]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
  }
  // a line: every point near the segment from the start to the end
  const se = Math.hypot(E[0] - S[0], E[1] - S[1])
  let far = 0
  for (const p of P) far = Math.max(far, segDist(p, S, E))
  if (se > 0 && far <= Math.max(6 / unit, se * 0.07) && len < se * 1.25) {
    // a few points along it (the editor drops a stroke of fewer than three points as a stray tap)
    const out: number[] = []
    for (let i = 0; i <= 8; i++) out.push(S[0] + (E[0] - S[0]) * i / 8, S[1] + (E[1] - S[1]) * i / 8)
    return out
  }
  if (lineOnly) return null
  // closed shapes: the end comes back near the start
  if (se > Math.max(w, h) * 0.3 || len < diag * 1.5) return null
  // corners by Ramer–Douglas–Peucker over the loop
  const rdp = (a: number, b: number, eps: number, out: number[]) => {
    let best = -1, idx = -1
    for (let i = a + 1; i < b; i++) { const d = segDist(P[i]!, P[a]!, P[b]!); if (d > best) { best = d; idx = i } }
    if (best > eps) { rdp(a, idx, eps, out); out.push(idx); rdp(idx, b, eps, out) }
  }
  // split the loop at the point farthest from the start, so both halves are simplified
  let fi = 0, fd = -1
  for (let i = 0; i < n; i++) { const d = Math.hypot(P[i]![0] - S[0], P[i]![1] - S[1]); if (d > fd) { fd = d; fi = i } }
  const eps = diag * 0.07
  const idx: number[] = [0]; rdp(0, fi, eps, idx); idx.push(fi); rdp(fi, n - 1, eps, idx)
  let corners = idx.map((i) => P[i]!)
  // the loop's own end is its start: a corner next to the first is the same corner
  while (corners.length > 1 && Math.hypot(corners[corners.length - 1]![0] - S[0], corners[corners.length - 1]![1] - S[1]) < diag * 0.15) corners.pop()
  // nearly straight corners (≥ 160°) are no corners
  const turn = (a: [number, number], b: [number, number], c: [number, number]) => {
    const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]]
    const cos = (v1[0]! * v2[0]! + v1[1]! * v2[1]!) / (Math.hypot(v1[0]!, v1[1]!) * Math.hypot(v2[0]!, v2[1]!) || 1)
    return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI
  }
  for (let changed = true; changed && corners.length > 3;) {
    changed = false
    for (let i = 0; i < corners.length; i++) {
      const a = corners[(i + corners.length - 1) % corners.length]!, b = corners[i]!, c = corners[(i + 1) % corners.length]!
      if (turn(a, b, c) > 160) { corners.splice(i, 1); changed = true; break }
    }
  }
  // how far the drawing is from a shape: the mean distance of its points to the shape's outline, by the shape's size
  const errPoly = (poly: Array<[number, number]>) => {
    let sum = 0
    for (const p of P) { let d = Infinity; for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i]!, poly[(i + 1) % poly.length]!)); sum += d }
    return sum / n / Math.max(1e-6, Math.min(w, h) || diag)
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = w / 2, ry = h / 2
  let errEll = 0
  for (const [x, y] of P) errEll += Math.abs(Math.hypot((x - cx) / (rx || 1), (y - cy) / (ry || 1)) - 1)
  errEll /= n
  const closed = (poly: Array<[number, number]>) => [...poly, poly[0]!].flat()
  const box: Array<[number, number]> = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  if (corners.length === 4) {
    const eb = errPoly(box), ep = errPoly(corners)
    return eb < 0.1 && eb <= ep * 1.6 ? closed(box) : closed(corners)
  }
  if (corners.length === 3 && errPoly(corners) < 0.12) return closed(corners)
  if (errEll < 0.16 && Math.min(w, h) * unit > 10) {
    const out: number[] = []
    for (let i = 0; i <= 72; i++) { const a = (i / 72) * Math.PI * 2; out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a)) }
    return out
  }
  if (corners.length >= 5 && corners.length <= 6 && errPoly(corners) < 0.1) return closed(corners)
  return null
}
