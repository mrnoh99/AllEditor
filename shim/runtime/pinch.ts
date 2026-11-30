// Two-finger pinch on the iPad zooms the document only, around the point between the fingers; the menus keep
// their size. Every editor already zooms its document on Ctrl+wheel anchored at the pointer (the way a desktop
// trackpad pinch arrives: ctrlKey wheel events, deltaY = -100·ln(scale) per frame), so the pinch is handed over
// as exactly that, at the midpoint of the two fingers. The web view's own page zoom is switched off natively
// (AllEditorDialogs.swift aeLockWebViewScroll) and here (gesture events), so the whole app never scales.
// The 한글 editor runs in its own frame and has the same code (apps/hwp/studio-plugin/ribbon.mjs installPinchZoom).

export function installPinchZoom(doc: Document = document) {
  let last: number | null = null
  // the PDF editor, the GoodNotes way: while the fingers move, the pages are only stretched (a CSS transform, nothing
  // redrawn); when they lift, the zoom is set once, anchored where they were (App.tsx __aeZoomTo). Each zoom step
  // used to redraw every page and the whole editor on the way (0.4 s each on an iPad with a big PDF)
  let pdfPinch: { el: HTMLElement; start: number; total: number; x: number; y: number; ox: number; oy: number } | null = null
  const pdfRows = () => (doc.querySelector('.pdf-row')?.parentElement as HTMLElement | null) ?? null
  // native pages (native-pages.ts) are only scaled while this says so, and laid out anew once it stops: the fingers
  // moving, and a moment after (the editor lays the pages out at the new zoom)
  let pinchEndAt = 0, zoomWanted = 0, zoomBefore = 0
  const win = (doc.defaultView ?? window) as any
  // still "pinching" after the fingers lift until the editor shows the new zoom (at most 1.5 s), so the app keeps its
  // zoomed pages until the editor's pages are where they will stay
  win.__aePinching = () => {
    if (pdfPinch) return true
    const t = performance.now() - pinchEndAt
    if (t > 1500) return false
    if (t < 100) return true
    // the zoom asked for may be clamped by the editor: any change from before the pinch counts
    return zoomWanted > 0 && Math.abs((Number(win.__aePdfZoom?.()) || 1) - zoomBefore) < 1e-4
  }
  /** native pages, stage 2 (native-pages.ts, AllEditorPagesView.swift): the app zooms its page layer with the fingers,
   *  about the same point as the pages here, in the scroller's content coordinates */
  const tellApp = (k: number) => {
    const p = pdfPinch
    try { if (p) win.webkit?.messageHandlers?.aePages?.postMessage({ pinch: [k, p.ox, p.oy] }) } catch {}
  }
  const endPdfPinch = () => {
    const p = pdfPinch; pdfPinch = null
    if (!p) return
    pinchEndAt = performance.now()
    zoomBefore = Number(win.__aePdfZoom?.()) || 1
    zoomWanted = Math.abs(Math.log(p.total)) > 0.01 ? zoomBefore * p.total : 0
    p.el.style.transform = ''; p.el.style.transformOrigin = ''; p.el.style.willChange = ''
    const g = (doc.defaultView ?? window) as any
    const cur = Number(g.__aePdfZoom?.()) || 1
    if (Math.abs(Math.log(p.total)) > 0.01) g.__aeZoomTo?.(cur * p.total, p.x, p.y)
  }
  const seen = new WeakSet<Event>()
  const span = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
  const onMove = (e: TouchEvent) => {
    if (seen.has(e)) return
    seen.add(e)
    if (e.touches.length !== 2 || last === null) return
    e.preventDefault()
    const d = span(e.touches)
    if (!d || !last) return
    if (pdfPinch) {
      pdfPinch.total = Math.min(8, Math.max(0.2, d / pdfPinch.start))
      pdfPinch.el.style.transform = `scale(${pdfPinch.total})`
      tellApp(pdfPinch.total)
      return
    }
    const scale = d / last
    if (Math.abs(Math.log(scale)) < 0.008) return
    last = d
    const x = (e.touches[0].clientX + e.touches[1].clientX) / 2
    const y = (e.touches[0].clientY + e.touches[1].clientY) / 2
    const target = doc.elementFromPoint(x, y) ?? doc.body
    target.dispatchEvent(new WheelEvent('wheel', {
      deltaY: -100 * Math.log(scale), deltaMode: 0, ctrlKey: true,
      clientX: x, clientY: y, screenX: x, screenY: y, bubbles: true, cancelable: true, composed: true,
    }))
  }
  // a touch keeps sending its moves to the element it started on; zooming re-renders the page and that element
  // can leave the document, so its moves are also taken on the element itself
  let held: EventTarget[] = []
  const release = () => { for (const t of held) { t.removeEventListener('touchmove', onMove as EventListener); t.removeEventListener('touchend', end as EventListener); t.removeEventListener('touchcancel', end as EventListener) } held = [] }
  const end = (e: TouchEvent) => { if (e.touches.length < 2) { last = null; release(); endPdfPinch() } }
  doc.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2) return
    last = span(e.touches)
    e.preventDefault()
    const rows = (e.target as Element | null)?.closest?.('.pdf-scroll') && typeof ((doc.defaultView ?? window) as any).__aeZoomTo === 'function' ? pdfRows() : null
    if (rows) {
      const x = (e.touches[0].clientX + e.touches[1].clientX) / 2, y = (e.touches[0].clientY + e.touches[1].clientY) / 2
      const r = rows.getBoundingClientRect()
      rows.style.transformOrigin = `${x - r.left}px ${y - r.top}px`; rows.style.willChange = 'transform'
      // the same point in the scroller's content (where the app's page layer lives)
      const sc = rows.closest('.pdf-scroll') as HTMLElement | null, sr = sc?.getBoundingClientRect()
      const ox = sc && sr ? x - sr.left - sc.clientLeft + sc.scrollLeft : 0, oy = sc && sr ? y - sr.top - sc.clientTop + sc.scrollTop : 0
      pdfPinch = { el: rows, start: last, total: 1, x, y, ox, oy }
    }
    release()
    for (const t of Array.from(e.touches)) if (t.target && !held.includes(t.target)) {
      held.push(t.target)
      t.target.addEventListener('touchmove', onMove as EventListener, { passive: false })
      t.target.addEventListener('touchend', end as EventListener)
      t.target.addEventListener('touchcancel', end as EventListener)
    }
  }, { capture: true, passive: false })
  doc.addEventListener('touchmove', onMove, { capture: true, passive: false })
  doc.addEventListener('touchend', end, { capture: true })
  doc.addEventListener('touchcancel', end, { capture: true })
  // WebKit's own pinch (page zoom) must not run
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) doc.addEventListener(t, (e) => e.preventDefault(), { passive: false })
}
