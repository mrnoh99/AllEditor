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
// The ribbon stays (HANDOFF-PDF §9): the screen sits under it and the ribbon's buttons drive the screen (mapRibbon);
// only the editor's pages are hidden. The pen's widths/colors strip is always shown (it follows the screen's tool),
// the ▾ carets belong to the hidden web pen.
const CSS = `
html.ae-native-host .app > :not(.app-main):not(.ribbon), html.ae-native-host .app-content { display: none !important }
html.ae-native-host .app { height: 100vh !important; max-height: 100vh !important }
html.ae-native-host .app-main { flex: 1 1 0 !important; height: auto !important; min-height: 0 !important; max-height: none !important }
html.ae-native-host .ai-dock { height: 100% !important }
html.ae-native-host .ae-rb-quick { display: flex !important }
html.ae-native-host .ae-rb-caret { display: none !important }
`

/** a ribbon button the writing screen answers (null: the web editor runs it). Buttons are told apart by the classes
 *  pdf-pencil.ts gives its own, the editor's stable classes, and `data-ae-cmd` (build-web.mjs pairs). */
export type RibbonCmd = { cmd: string; [k: string]: unknown }
export function mapRibbon(target: Element): RibbonCmd | null {
  const q = (sel: string) => target.closest<HTMLElement>(sel)
  if (q('.ae-rb-caret')) return null
  if (q('.ae-rb-pen')) return { cmd: 'tool', tool: 'pen' }
  if (q('.ae-rb-eraser')) return { cmd: 'tool', tool: 'eraser' }
  if (q('.ae-rb-lasso')) return { cmd: 'tool', tool: 'lasso' }
  if (q('.ae-rb-stop')) return { cmd: 'stop' }
  const w = q('.ae-q-width'); if (w) return { cmd: 'width', w: Number(w.dataset.w) }
  const c = q('.ae-q-color'); if (c) return { cmd: 'color', rgb: String(c.dataset.rgb ?? '').split(',').map(Number) }
  if (q('.rb-highlight-main')) return { cmd: 'mark', kind: 'highlight' }
  const mk = q('[data-ae-mark]'); if (mk) return { cmd: 'mark', kind: mk.dataset.aeMark }
  if (q('[data-ae-cmd]')) return { cmd: String(q('[data-ae-cmd]')!.dataset.aeCmd) }
  // page and view buttons, told by the editor's own label (build-web.mjs exposes its `t` as __aeT)
  const b = target.closest<HTMLElement>('.ribbon-body button')
  if (b) {
    const T = (k: string) => { try { return String(g.__aeT?.(k) ?? '').trim() } catch { return '' } }
    const tip = (b.dataset.tip ?? '').trim(), txt = (b.textContent ?? '').trim()
    const is = (key: string) => { const x = T(key); return !!x && (txt === x || tip === x || tip.startsWith(x + ' (')) }
    if (is('rotateLeft')) return { cmd: 'rotate', deg: -90 }
    if (is('rotateRight')) return { cmd: 'rotate', deg: 90 }
    if (is('rotateAllPages')) return { cmd: 'rotateAll', deg: 90 }
    if (is('deletePage')) return { cmd: 'deletePage' }
    if (is('insertBlankPage')) return { cmd: 'addPage' }
    if (is('insertPdf')) return { cmd: 'importPdf' }
    if (is('zoomIn')) return { cmd: 'zoom', by: 1 }
    if (is('zoomOut')) return { cmd: 'zoom', by: -1 }
    if (is('fitWidth')) return { cmd: 'fit', mode: 'width' }
    if (is('fitPage')) return { cmd: 'fit', mode: 'page' }
    if (is('search')) return { cmd: 'find' }
    // the screen's own panels (AllEditorPdfPanels.swift): 목차, 서명, 미리보기, 양식 칸 이동
    if (is('outline')) return { cmd: 'outline' }
    if (is('sign') || is('signTitle')) return { cmd: 'sign' }
    if (is('thumbs')) return { cmd: 'thumbs' }
    if (is('formNextField')) return { cmd: 'formNext' }
    if (is('formPreviousField')) return { cmd: 'formPrev' }
    if (is('formComplete')) return { cmd: 'save' }
  }
  // the quick-access row: 저장, 실행 취소, 다시 실행 (the editor's own order)
  const qa = q('.ribbon-tabs > .qa-btn')
  if (qa) {
    const i = [...document.querySelectorAll('.ribbon-tabs > .qa-btn')].indexOf(qa)
    return i === 0 ? { cmd: 'save' } : i === 1 ? { cmd: 'undo' } : i === 2 ? { cmd: 'redo' } : null
  }
  return null
}

/** the screen's state, as the ribbon shows it (message action:'state' from Swift) */
export interface RibbonState { pencilOnly?: boolean; horizontal?: boolean; tool?: string; writing?: boolean; color?: number[]; width?: number; page?: number; pages?: number; canUndo?: boolean; canRedo?: boolean; dirty?: boolean }
function paintRibbon(s: RibbonState) {
  const on = (sel: string, v: boolean) => document.querySelectorAll(sel).forEach((e) => e.classList.toggle('active', v))
  const w = s.writing !== false
  on('.ae-rb-pen', w && s.tool === 'pen'); on('.ae-rb-eraser', w && s.tool === 'eraser'); on('.ae-rb-lasso', w && s.tool === 'lasso')
  on('.rb-highlight-main', w && s.tool === 'marker'); on('.ae-rb-stop', !w)
  on('[data-ae-cmd="text"]', w && s.tool === 'text')
  on('[data-ae-mark]', false)
  on('[data-ae-cmd="select"]', w && s.tool === 'select')
  on('[data-ae-cmd="pencilOnly"]', s.pencilOnly !== false)
  on('[data-ae-cmd="direction"]', s.horizontal === true)
  const pen = s.tool === 'pen' || s.tool === 'marker'
  document.querySelectorAll<HTMLElement>('.ae-q-width').forEach((e) => e.classList.toggle('active', pen && Math.abs(Number(e.dataset.w) - Number(s.width)) < 0.01))
  const col = (s.color ?? []).map((v) => Math.round(v * 255))
  document.querySelectorAll<HTMLElement>('.ae-q-color').forEach((e) => {
    const rgb = String(e.dataset.rgb ?? '').split(',').map(Number).map((v) => Math.round((v <= 1 ? v * 255 : v)))
    e.classList.toggle('active', pen && rgb.length === 3 && col.length === 3 && rgb.every((v, i) => Math.abs(v - col[i]) <= 14))
  })
  g.__aeNativeState = s
}
/** pdf-pencil.ts placeRibbon repaints the ribbon from the web pen's state; the screen's state wins afterwards */
g.__aeNativePaint = () => { if (g.__aeNativeState) paintRibbon(g.__aeNativeState as RibbonState) }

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

g.__aeMapRibbon = mapRibbon // (tests, console)

// ---- the screen's own menus on the ribbon: what the writing screen has and the editor's ribbon has not ----
const SVG = (d: string) => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
const NATIVE_BUTTONS: Record<string, Array<[string, string, string, string]>> = {
  annotate: [['select', '글자 선택', 'Select text', SVG('<path d="M9 4h6M12 4v16M9 20h6"/><path d="M4 8v8M20 8v8" stroke-dasharray="2 2"/>')]],
  page: [
    ['organize', '페이지 순서', 'Page order', SVG('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>')],
    ['dupPage', '페이지 복사', 'Copy page', SVG('<rect x="8" y="8" width="12" height="13" rx="1.5"/><path d="M16 8V4.5A1.5 1.5 0 0 0 14.5 3h-9A1.5 1.5 0 0 0 4 4.5v11A1.5 1.5 0 0 0 5.5 17H8"/>')],
    ['goto', '페이지로 이동', 'Go to page', SVG('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 12h8M13 9l3 3-3 3"/>')],
  ],
  view: [
    ['direction', '가로 넘기기', 'Horizontal', SVG('<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>')],
    ['pencilOnly', '펜슬로만 쓰기', 'Pencil only', SVG('<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M13 8l3 3"/>')],
  ],
  fillForm: [['forms', '양식 칸 목록', 'Form fields', SVG('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h5M8 17h3"/>')]],
}
function activeRibbonTab(): string {
  const a = document.querySelector<HTMLElement>('.ribbon-tabs .ribbon-tab.active')
  if (!a) return ''
  const txt = (a.textContent ?? '').trim()
  const T = (k: string) => { try { return String(g.__aeT?.(k) ?? '').trim() } catch { return '' } }
  for (const [id, key] of [['annotate', 'ribbonTabAnnotate'], ['page', 'ribbonTabPage'], ['view', 'ribbonTabView'], ['home', 'ribbonTabHome'], ['edit', 'ribbonTabEdit']] as const) if (txt === T(key)) return id
  return a.classList.contains('ribbon-tab-context') && /채우|fill/i.test(txt) ? 'fillForm' : ''
}
/** one group at the end of the ribbon body, with the buttons of the tab on show (the editor re-renders its own groups only) */
function placeNativeGroup() {
  const body = document.querySelector<HTMLElement>('.ribbon-body')
  if (!body) return
  const tab = activeRibbonTab()
  const list = NATIVE_BUTTONS[tab] ?? []
  let grp = body.querySelector<HTMLElement>(':scope > .ae-rb-native')
  if (grp && (grp.dataset.tab !== tab || !list.length)) { grp.remove(); grp = null }
  if (!list.length || grp) { if (grp && grp !== body.lastElementChild) body.append(grp); return }
  const ko = /^ko/i.test(document.documentElement.lang || navigator.language || 'ko')
  grp = document.createElement('div'); grp.className = 'ribbon-group ae-rb-native'; grp.dataset.tab = tab
  const items = document.createElement('div'); items.className = 'ribbon-group-items'
  for (const [cmd, k, e, svg] of list) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'rb-big'; b.dataset.aeCmd = cmd; b.title = ko ? k : e
    b.innerHTML = `<span class="rb-big-icon">${svg}</span><span>${ko ? k : e}</span>`
    items.append(b)
  }
  grp.append(items); body.append(grp)
  try { g.__aeNativePaint?.() } catch {}
}

// ---- web commands (HANDOFF-PDF §9.4): the screen's ink goes into the file before the editor runs a command ----
// (.ae-mb-back: the editors' choice cards, message-box.ts — role alertdialog; the screen stood over them and the page behind
// was black, so the ribbon looked gone while the editor waited for an answer)
const DIALOGS = '.pdf-modal-mask, .ae-mb-back, [role="dialog"], [role="alertdialog"], [aria-modal="true"]'
let nativeDirty = false // the screen has unsaved work (state message)
let webStale = false // the screen saved since the editor read the file
let flushWaiter: ((ok: boolean) => void) | null = null
let bypass = false // the replayed click of a web command
let webSaveTimer: ReturnType<typeof setTimeout> | undefined

export function installNativeHost() {
  const path = String(g.__aeDocPath?.() ?? new URLSearchParams(location.search).get('open') ?? '')
  if (!path || !wanted(path)) return
  const st = document.createElement('style'); st.textContent = CSS; (document.head ?? document.documentElement).append(st)
  document.documentElement.classList.add('ae-native-host')
  g.__aeNativeHosted = true
  const id = path
  const ref = deviceRef(path)
  const title = path.split('/').pop() ?? ''
  let opened = false, last = '', ribbonSent = false, lastBeat = 0
  const visibleFrame = () => { try { const fe = window.frameElement as HTMLElement | null; return !(fe && (fe.hidden || fe.offsetParent === null)) } catch { return true } }
  void openNativePdf(ref.rel, title, ref.dir, id).then((ok) => {
    if (!ok) { g.__aeNativeHosted = false; document.documentElement.classList.remove('ae-native-host'); note('필기 화면을 열지 못해 편집기로 엽니다'); return }
    opened = true
  })
  const tick = () => {
    const h = handler()
    if (h && opened) {
      const main = document.querySelector<HTMLElement>('.app-main')
      const dock = document.querySelector<HTMLElement>('.ai-dock')
      let visible = !document.hidden && !document.querySelector(DIALOGS) // a web dialog needs the screen's place
      try { const fe = window.frameElement as HTMLElement | null; if (fe && (fe.hidden || fe.offsetParent === null)) visible = false } catch {}
      // the ribbon is only there once the editor has the document (a big file takes a while): until then the screen
      // keeps its own tools, and they go away when the ribbon shows
      const rbEl = document.querySelector<HTMLElement>('.ribbon')?.getBoundingClientRect()
      const ribbonOn = !!rbEl && rbEl.height > 20 && visibleFrame()
      // while the ribbon shows its signal repeats: the screen takes its own menus back when the signal stops (the page went dark)
      if (ribbonOn && ribbonSent && Date.now() - lastBeat > 1000) { lastBeat = Date.now(); try { h.postMessage({ action: 'ribbon', id, on: true }) } catch {} }
      if (ribbonOn !== ribbonSent) {
        ribbonSent = ribbonOn; try { h.postMessage({ action: 'ribbon', id, on: ribbonOn }) } catch {}
        // 진단: why the ribbon came or went (the editor reading a document shows a placeholder, no ribbon)
        try {
          const ph = document.querySelector('.pdf-placeholder')?.textContent?.trim() ?? ''
          note(`리본 ${ribbonOn ? '나타남' : '사라짐'}: 편집기=${ph ? '자리표시(' + ph.slice(0, 20) + ')' : '화면 있음'} 대화상자=${!!document.querySelector(DIALOGS)} 저장대기=${webStale ? '웹이 낡음' : '-'}/${nativeDirty ? '필기 안 저장' : '-'} 웹저장예약=${webSaveTimer ? '예' : '-'}`)
        } catch {}
      }
      const m = main?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
      const left = dock ? Math.max(m.left, dock.getBoundingClientRect().right) : m.left
      const [fx, fy] = frameOffset()
      const rect = [Math.round(fx + left), Math.round(fy + m.top), Math.round(m.right - left), Math.round(m.bottom - m.top)]
      const msg = { action: 'place', id, rect, visible }
      const sig = JSON.stringify(msg)
      if (sig !== last) {
        last = sig; try { h.postMessage(msg) } catch {}
        // 진단: where the screen goes and what the page around it looks like (a misplaced screen shows up here)
        try {
          const rb = document.querySelector<HTMLElement>('.ribbon')?.getBoundingClientRect()
          const dk = dock?.getBoundingClientRect()
          note(`필기 화면 위치: rect=${rect.join(',')} 보임=${visible} 창=${innerWidth}x${innerHeight} 프레임=${fx},${fy} main=${Math.round(m.left)},${Math.round(m.top)},${Math.round(m.right)},${Math.round(m.bottom)} 리본=${rb ? [rb.left, rb.top, rb.width, rb.height].map(Math.round).join(',') : '없음'} dock=${dk ? [dk.left, dk.width].map(Math.round).join(',') : '없음'} 번들=ribbon-v1`)
        } catch {}
      }
    }
    // the quick-access 저장 / 취소 / 다시 실행 are disabled while the (hidden) web document is unchanged: the screen decides
    try { placeNativeGroup() } catch {}
    document.querySelectorAll<HTMLButtonElement>('.ribbon-tabs > .qa-btn:nth-child(-n+3)').forEach((b) => { if (b.disabled) b.disabled = false })
    // the page / view buttons are disabled by the hidden web editor's own state (no page shown): the screen decides
    document.querySelectorAll<HTMLButtonElement>('.ribbon-body button[disabled]').forEach((b) => { if (mapRibbon(b)) b.disabled = false })
  }
  const loop = () => { tick(); requestAnimationFrame(loop) }
  requestAnimationFrame(loop)
  // the frame's animation frames stop while it is not drawn: this keeps the placement and the ribbon's heartbeat going
  setInterval(tick, 700)
  const flushNative = () => new Promise<boolean>((resolve) => {
    const t = setTimeout(() => { flushWaiter = null; resolve(false) }, 30000)
    flushWaiter = (ok) => { clearTimeout(t); flushWaiter = null; resolve(ok) }
    try { handler()?.postMessage({ action: 'flush', id }) } catch { clearTimeout(t); flushWaiter = null; resolve(false) }
  })
  const scheduleWebSave = () => {
    clearTimeout(webSaveTimer)
    // what the command changed goes into the file (autosave: nothing to write when nothing changed)
    webSaveTimer = setTimeout(() => { void Promise.resolve(g.__aeSaveDoc?.(true)).catch(() => {}) }, 2500)
  }
  // the home bar's 보내기 (home.ts sendDoc) calls __aeFlush: the screen's unsaved work is in the file first
  { const prev = g.__aeFlush; g.__aeFlush = async () => { try { await flushNative() } catch {} ; try { await prev?.() } catch {} } }
  const runWebCommand = async (btn: HTMLButtonElement) => {
    const ok = await flushNative()
    if (!ok) { note('필기 화면을 저장하지 못해 명령을 실행하지 않았습니다'); return }
    if (webStale || nativeDirty) { try { await g.__aeReloadDoc?.() } catch {} ; webStale = false }
    bypass = true
    try { btn.click() } finally { bypass = false }
    scheduleWebSave()
  }
  // a web dialog closing: save what it did
  let hadDialog = false
  new MutationObserver(() => {
    const has = !!document.querySelector(DIALOGS)
    if (hadDialog && !has) scheduleWebSave()
    hadDialog = has
  }).observe(document.documentElement, { childList: true, subtree: true })
  // the ribbon drives the screen: a mapped button's click goes to Swift and never reaches the hidden web editor
  window.addEventListener('click', (e) => {
    if (!opened || !(e.target instanceof Element) || !e.target.closest('.ribbon')) return
    const c = mapRibbon(e.target)
    if (!c) {
      // a command only the web engine can do (AI, convert, edit text, forms, …): save the screen first, let the editor
      // read that file, then run the click; the editor saves its change afterwards and the screen reads it again
      const btn = e.target.closest<HTMLButtonElement>('.ribbon-body button')
      if (btn && !btn.disabled && !bypass && !btn.closest('.ae-rb-quick')) { e.preventDefault(); e.stopImmediatePropagation(); void runWebCommand(btn) }
      return
    }
    e.preventDefault(); e.stopImmediatePropagation()
    try { handler()?.postMessage({ action: 'cmd', id, ...c }) } catch {}
  }, true)
  addEventListener('pagehide', () => { try { handler()?.postMessage({ action: 'close', id }) } catch {} })
  addEventListener('message', (e) => {
    const d = e.data as { type?: string; action?: string; id?: string; size?: number } | null
    // the app's 받아쓰기 (home.ts): the writing screen listens
    if (d?.type === 'ae-native-dictate') { try { handler()?.postMessage({ action: 'dictate', id }) } catch {} ; return }
    if (d?.type !== 'ae-native-pdf' || d.id !== id) return
    if (d.action === 'state') { nativeDirty = (d as { dirty?: boolean }).dirty === true; paintRibbon(d as unknown as RibbonState); return }
    if (d.action === 'flushed') { flushWaiter?.((d as { ok?: boolean }).ok !== false); return }
    if (d.action === 'ai') g.__aeSetAiOpen?.(!g.__aeAiOpen?.())
    if (d.action === 'saved' && Number(d.size) > 0) { changedOnDevice(path, Number(d.size)); webStale = true }
    if (d.action === 'editor') {
      const q = new URLSearchParams(location.search); q.set('web', '1')
      location.replace(location.pathname + '?' + q.toString())
    }
  })
}
