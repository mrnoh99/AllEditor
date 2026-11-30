// Native pages, stage 1 (HANDOFF-PDF.md §4): a big PDF's page pictures drawn by the iPad (AllEditorPagesView.swift,
// PDFKit in tiles) under the web content, inside the native scroll view WebKit made for the pages' scrolling element,
// so they move with it frame for frame. This side tells the app where the pages are (message "aePages") whenever that
// changes, and hides its own page pictures only for the pages the app draws and only once it says it does
// ({type:'ae-pages', mode:'embed'}). Anything else (no app, no scroll view found, a small PDF, night mode, a page with
// an unsaved turn or form fields) keeps the web's drawing as before.
import { note } from './diag'
import { devicePageUrl } from './fs'

const g = window as any
const handler = () => g.webkit?.messageHandlers?.aePages as { postMessage: (m: unknown) => void } | undefined
const docPath = () => { try { return String(g.__aeDocPath?.() ?? '') } catch { return '' } }
const bigDoc = () => !!g.__aeBigDoc?.(docPath())
const switchedOff = () => { try { return localStorage.getItem('alleditor.nativePages') === '0' } catch { return false } }

let mode: 'off' | 'embed' | 'none' = 'off'
let failedKey = ''
let readyKey = '', loadingKey = ''
let lastSent = ''
let shown = new Set<HTMLElement>()
// the pages near the viewport, kept by an IntersectionObserver: reading the place of every page each frame (3341 in
// a big PDF) cost the page time while the Pencil was writing
const near = new Set<HTMLElement>()
let io: IntersectionObserver | null = null, ioRoot: Element | null = null
let watchedAt = 0
let observed = new WeakSet<Element>()
/** every page element is watched, new ones included: a page far from the screen is a light box (App.tsx) and its
 *  element can be replaced when it is drawn in full — the old one was still watched, the new one not, so the app was
 *  never told about that page and it stayed white (or blurry) */
function watchPages(sc: HTMLElement) {
  const now = performance.now()
  if (io && ioRoot === sc && now - watchedAt < 400) return
  watchedAt = now
  if (!io || ioRoot !== sc) {
    io?.disconnect(); near.clear(); observed = new WeakSet()
    io = new IntersectionObserver((es) => { for (const e of es) { const el = e.target as HTMLElement; if (e.isIntersecting) near.add(el); else near.delete(el) } }, { root: sc, rootMargin: '1100px 0px' })
    ioRoot = sc
  }
  for (const p of sc.querySelectorAll<HTMLElement>('.pdf-page')) if (!observed.has(p)) { observed.add(p); io.observe(p) }
  for (const el of near) if (!el.isConnected) { near.delete(el); io.unobserve(el) }
}
// nothing to do while the Pencil writes (the pages do not move)
let penDown = false
addEventListener('pointerdown', (e) => { if (e.pointerType === 'pen') penDown = true }, true)
addEventListener('pointerup', (e) => { if (e.pointerType === 'pen') penDown = false }, true)
addEventListener('pointercancel', (e) => { if (e.pointerType === 'pen') penDown = false }, true)

const CSS = `
html.ae-native-pages .pdf-page.ae-nshown{background:transparent !important}
html.ae-native-pages .pdf-page.ae-nshown .pdf-page-content > canvas,
html.ae-native-pages .pdf-page.ae-nshown .pdf-page-content > img{visibility:hidden !important}
`

/** the file version the app draws from (the key of its page pictures), its document opened there first */
function keyFor(path: string): string | null {
  const u = devicePageUrl(path, 0, 64)
  if (!u) return null
  const key = new URL(u, location.href).searchParams.get('key') ?? ''
  if (readyKey === key) return key
  if (loadingKey !== key) {
    // one small picture opens the document on the device (AEPageDocs); the pages are drawn from it
    loadingKey = key
    const im = new Image()
    im.onload = () => { readyKey = key }
    im.onerror = () => { failedKey = key; note('기기 페이지: 문서를 열지 못해 웹이 그립니다') }
    im.src = u
  }
  return null
}

function setShown(next: Set<HTMLElement>) {
  for (const el of shown) if (!next.has(el)) el.classList.remove('ae-nshown')
  for (const el of next) if (!shown.has(el)) el.classList.add('ae-nshown')
  shown = next
}

function off() {
  if (lastSent !== 'off') { try { handler()?.postMessage({ on: false }) } catch {} ; lastSent = 'off' }
  document.documentElement.classList.remove('ae-native-pages')
  setShown(new Set())
}

function visibleTab(): boolean {
  if (document.hidden) return false
  try { const fe = window.frameElement as HTMLElement | null; if (fe && (fe.hidden || fe.offsetParent === null)) return false } catch {}
  return true
}

/** where this frame's (0,0) is in the top page */
function frameOffset(): [number, number] {
  let x = 0, y = 0
  let w: Window = window
  try {
    while (w !== w.parent) {
      const fe = w.frameElement as HTMLElement | null
      if (!fe) break
      const r = fe.getBoundingClientRect()
      x += r.left + fe.clientLeft; y += r.top + fe.clientTop
      w = w.parent
    }
  } catch {}
  return [x, y]
}

function tick() {
  const h = handler()
  // a pinch: the app zooms its pages itself, from the fingers (pinch.ts posts {pinch}); the pages are sent again once
  // the editor has laid them out at the new zoom
  if (g.__aePinching?.() || penDown) return
  const sc = document.querySelector<HTMLElement>('.pdf-scroll')
  // the writing screen hosts this tab (native-host.ts): no pages of the editor's own are shown
  if (!h || !sc || switchedOff() || !visibleTab() || !bigDoc() || document.querySelector('.pdf-night') || document.documentElement.classList.contains('ae-native-host')) {
    if (h) off()
    // the web draws again (night mode or switched off while the app drew)
    if (mode === 'embed' && visibleTab()) { mode = 'off'; dispatchEvent(new Event('ae-native-mode')) }
    return
  }
  const path = docPath()
  const u = devicePageUrl(path, 0, 64)
  const k0 = u ? new URL(u, location.href).searchParams.get('key') ?? '' : ''
  if (!u || failedKey === k0) { off(); return }
  const key = keyFor(path)
  if (!key) return
  const sr = sc.getBoundingClientRect()
  const top = sr.top + sc.clientTop, left = sr.left + sc.clientLeft
  const pages: number[][] = []
  const els = new Set<HTMLElement>()
  watchPages(sc)
  for (const pe of near) {
    if (!pe.isConnected) { near.delete(pe); continue }
    const r = pe.getBoundingClientRect()
    // the pages within a screen (at least 1000 px) above and below what shows: more than the editor keeps drawn
    // (PdfPage: 800 px), so a page the web leaves to the app (stage 3) is always one the app has
    const m = Math.max(sr.height, 1000)
    if (r.bottom < sr.top - m || r.top > sr.bottom + m || r.width < 4) continue
    const holder = pe.querySelector<HTMLElement>('.pdf-page-content')
    if (holder?.dataset.aeNoNative === '1' || (holder?.dataset.aeRot ?? '0') !== '0') continue
    const i = Number(pe.dataset.page)
    if (!Number.isFinite(i)) continue
    pages.push([i, round(r.left - left + sc.scrollLeft), round(r.top - top + sc.scrollTop), round(r.width), round(r.height)])
    els.add(pe)
  }
  pages.sort((a, b) => a[0]! - b[0]!)
  const [fx, fy] = frameOffset()
  const msg = {
    on: true, key,
    sc: [round(fx + left), round(fy + top), round(sc.clientWidth), round(sc.clientHeight)],
    sh: sc.scrollHeight, sw: sc.scrollWidth,
    pages, moving: !!g.__aePinching?.(),
  }
  const sig = JSON.stringify(msg)
  if (sig !== lastSent) { lastSent = sig; try { h.postMessage(msg) } catch {} }
  if (mode === 'embed') { document.documentElement.classList.add('ae-native-pages'); setShown(els) }
}
const round = (v: number) => Math.round(v * 100) / 100

/** stage 3: whether the app draws this page (PdfPage then makes no picture of its own) */
function nativeDraws(_origIdx: number): boolean {
  return mode === 'embed' && !switchedOff() && bigDoc() && !document.querySelector('.pdf-night')
}

export function installNativePages() {
  if (!handler()) return // not in the app (the mock, a browser)
  g.__aeNativeDraws = nativeDraws
  const st = document.createElement('style'); st.textContent = CSS; (document.head ?? document.documentElement).append(st)
  addEventListener('message', (e) => {
    const d = e.data as { type?: string; mode?: string; reason?: string; text?: string } | null
    // the app's own timing lines (AllEditorPagesView.swift), for 진단 정보
    if (d?.type === 'ae-pages-note') { if (window === window.top || document.querySelector('.pdf-scroll')) note(String(d.text ?? '')); return }
    if (d?.type !== 'ae-pages') return
    const was = mode
    mode = d.mode === 'embed' ? 'embed' : d.mode === 'none' ? 'none' : 'off'
    if (mode !== 'embed') { document.documentElement.classList.remove('ae-native-pages'); setShown(new Set()) }
    if (was !== mode) dispatchEvent(new Event('ae-native-mode')) // PdfPage draws its pages again, the other way
    if (was !== mode) note(`기기 페이지: ${mode === 'embed' ? '기기가 그림' : `웹이 그림 (${d.reason || mode})`}`)
    if (mode !== 'embed') lastSent = '' // asked again with the next change
  })
  const loop = () => { try { tick() } catch {} ; requestAnimationFrame(loop) }
  requestAnimationFrame(loop)
}
