// 진단 정보: errors of every page (the home and each editor tab) are kept on the device, newest last, so that a problem
// seen on the iPad can be read in 설정 › 진단 정보 and copied into a report. Nothing leaves the device.
const KEY = 'alleditor.diag'
const MAX = 120

export interface DiagEntry { t: number; page: string; kind: string; msg: string }

export function readDiag(): DiagEntry[] { try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] } }
export function clearDiag() { try { localStorage.removeItem(KEY) } catch {} }

let installed = false, pageName = ''
/** a measurement kept with the errors (how long a big PDF's save or stroke took), for 진단 정보 */
export function note(msg: string) {
  try {
    const all = readDiag(); all.push({ t: Date.now(), page: pageName, kind: 'perf', msg: String(msg).slice(0, 600) })
    localStorage.setItem(KEY, JSON.stringify(all.slice(-MAX)))
  } catch {}
}
export function installDiag(page: string) {
  if (installed) return
  installed = true
  pageName = page
  let last = ''
  const keep = (kind: string, msg: string) => {
    msg = String(msg || '').slice(0, 600)
    if (!msg || msg === last) return // the same error repeating is kept once
    last = msg
    try {
      const all = readDiag(); all.push({ t: Date.now(), page, kind, msg })
      localStorage.setItem(KEY, JSON.stringify(all.slice(-MAX)))
    } catch {}
  }
  addEventListener('error', (e) => keep('error', `${e.message}${e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : ''}`))
  addEventListener('unhandledrejection', (e) => { const r: any = e.reason; keep('promise', r?.stack ? String(r.stack).split('\n').slice(0, 3).join(' ← ') : String(r?.message ?? r)) })
  const ce = console.error.bind(console)
  console.error = (...a: any[]) => { ce(...a); keep('console', a.map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : (() => { try { return JSON.stringify(x) } catch { return String(x) } })())).join(' ')) }
}

/**
 * 입력 진단 (받아쓰기 등): what the editor's text field receives that ordinary typing does not — composition,
 * replacement and dictation input, multi-character insertions, focus lost while typing. Only the kind of event and the
 * number of characters are kept, never the text. At most 40 per page.
 */
let traced = 0
export function traceInput(doc: Document, where: string) {
  const keep = (m: string) => { if (traced++ < 40) note(`입력 ${where}: ${m}`) }
  const field = (t: EventTarget | null) => { const el = t as HTMLElement | null; return !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable) }
  const tag = (t: EventTarget | null) => { const el = t as HTMLElement | null; return el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}` : '?' }
  for (const type of ['compositionstart', 'compositionend'] as const) {
    doc.addEventListener(type, (e) => { if (field(e.target)) keep(`${type} ${(e as CompositionEvent).data?.length ?? 0}자 (${tag(e.target)})`) }, true)
  }
  doc.addEventListener('beforeinput', (e) => {
    const ie = e as InputEvent
    if (!field(e.target)) return
    const n = ie.data?.length ?? 0
    const usual = (ie.inputType === 'insertText' && n <= 1) || ie.inputType === 'deleteContentBackward' || ie.inputType === 'insertCompositionText'
    if (!usual) keep(`beforeinput ${ie.inputType} ${n}자${ie.isComposing ? ' (조합 중)' : ''}${e.defaultPrevented ? ' (막힘)' : ''} (${tag(e.target)})`)
  }, true)
  // focus leaving a field, and the window losing focus or the keyboard area changing, right after a field got it
  // (dictation that starts and stops at once: what interrupted it)
  let focusedAt = 0
  doc.addEventListener('focusin', (e) => { if (field(e.target)) focusedAt = Date.now() }, true)
  const recent = () => focusedAt && Date.now() - focusedAt < 60000
  doc.addEventListener('focusout', (e) => { if (field(e.target) && recent()) keep(`focusout (${tag(e.target)}) → ${tag((e as FocusEvent).relatedTarget)}`) }, true)
  const win = doc.defaultView
  win?.addEventListener('blur', () => { if (recent()) keep('창 포커스 잃음') })
  win?.addEventListener('focus', () => { if (recent()) keep('창 포커스 돌아옴') })
  let lastH = 0
  win?.visualViewport?.addEventListener('resize', () => {
    const h = Math.round(win.visualViewport!.height)
    if (recent() && Math.abs(h - lastH) > 40) keep(`화면 높이 ${lastH} → ${h}`)
    lastH = h
  })
}
