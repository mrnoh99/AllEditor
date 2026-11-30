// The PDF tab on the iPad hosts the app's own writing screen (AllEditorPdfNative.swift, HANDOFF-PDF.md §7): the tab
// stays one of the app's tabs; the editor's ribbon and pages are hidden, its AI panel keeps the left strip, and the
// writing screen is laid exactly over the rest (message "aeNativePdf" {action:'place', id, rect, visible}). The
// screen's buttons come back as {type:'ae-native-pdf', action, id}: 'ai' opens or closes the AI panel, 'editor'
// reopens this tab as the web editor (?web=1), 'home' shows the home tab, 'saved' the file's new size.
import { note } from './diag'
import { deviceRef, changedOnDevice } from './fs'
import { openNativePdf } from './native-files'
import { isPhone } from './phone'

const g = window as any
const handler = () => g.webkit?.messageHandlers?.aeNativePdf as { postMessage: (m: unknown) => void } | undefined
const CSS = `
html.ae-native-host .app > :not(.app-main), html.ae-native-host .app-content { display: none !important }
html.ae-native-host .app-main { height: 100vh !important; max-height: 100vh !important }
html.ae-native-host .ai-dock { height: 100% !important }
`

function wanted(path: string): boolean {
  try {
    if (!handler() || isPhone() || localStorage.getItem('alleditor.nativePdf') === '0') return false
    if (new URLSearchParams(location.search).get('web') === '1') return false
    return /\.pdf$/i.test(path)
  } catch { return false }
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

export function installNativeHost() {
  const path = String(g.__aeDocPath?.() ?? new URLSearchParams(location.search).get('open') ?? '')
  if (!path || !wanted(path)) return
  const st = document.createElement('style'); st.textContent = CSS; (document.head ?? document.documentElement).append(st)
  document.documentElement.classList.add('ae-native-host')
  const id = path
  const ref = deviceRef(path)
  const title = path.split('/').pop() ?? ''
  let opened = false, last = ''
  void openNativePdf(ref.rel, title, ref.dir, id).then((ok) => {
    if (!ok) { document.documentElement.classList.remove('ae-native-host'); note('필기 화면을 열지 못해 편집기로 엽니다'); return }
    opened = true
  })
  const place = () => {
    const h = handler()
    if (h && opened) {
      const main = document.querySelector<HTMLElement>('.app-main')
      const dock = document.querySelector<HTMLElement>('.ai-dock')
      let visible = !document.hidden
      try { const fe = window.frameElement as HTMLElement | null; if (fe && (fe.hidden || fe.offsetParent === null)) visible = false } catch {}
      const m = main?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
      const left = dock ? Math.max(m.left, dock.getBoundingClientRect().right) : m.left
      const [fx, fy] = frameOffset()
      const rect = [Math.round(fx + left), Math.round(fy + m.top), Math.round(m.right - left), Math.round(m.bottom - m.top)]
      const msg = { action: 'place', id, rect, visible }
      const sig = JSON.stringify(msg)
      if (sig !== last) { last = sig; try { h.postMessage(msg) } catch {} }
    }
    requestAnimationFrame(place)
  }
  requestAnimationFrame(place)
  addEventListener('pagehide', () => { try { handler()?.postMessage({ action: 'close', id }) } catch {} })
  addEventListener('message', (e) => {
    const d = e.data as { type?: string; action?: string; id?: string; size?: number } | null
    // the app's 받아쓰기 (home.ts): the writing screen listens
    if (d?.type === 'ae-native-dictate') { try { handler()?.postMessage({ action: 'dictate', id }) } catch {} ; return }
    if (d?.type !== 'ae-native-pdf' || d.id !== id) return
    if (d.action === 'ai') g.__aeSetAiOpen?.(!g.__aeAiOpen?.())
    if (d.action === 'saved' && Number(d.size) > 0) changedOnDevice(path, Number(d.size))
    if (d.action === 'editor') {
      const q = new URLSearchParams(location.search); q.set('web', '1')
      location.replace(location.pathname + '?' + q.toString())
    }
  })
}
