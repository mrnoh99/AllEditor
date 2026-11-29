// 받아쓰기 into a document (the home's 🎤, home.ts): the text goes where the cursor is — the field focused in this page
// or in a frame inside it (the 한글 editor's studio), else the field focused last — as typing would put it there.
const FIELD = (el: Element | null): el is HTMLElement =>
  !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|url|email|)$/i.test((el as HTMLInputElement).type)) || (el as HTMLElement).isContentEditable)

const lastField = new WeakMap<Document, HTMLElement>()
function watch(doc: Document) {
  doc.addEventListener('focusin', (e) => { if (FIELD(e.target as Element)) lastField.set(doc, e.target as HTMLElement) }, true)
}
/** the field to write into: focused (looking into same-origin frames), else the one focused last */
function target(doc: Document): { doc: Document; el: HTMLElement } | null {
  let a = doc.activeElement
  if (a && a.tagName === 'IFRAME') {
    try { const d = (a as HTMLIFrameElement).contentDocument; if (d) { const t = target(d); if (t) return t } } catch {}
  }
  if (FIELD(a)) return { doc, el: a as HTMLElement }
  for (const f of Array.from(doc.querySelectorAll('iframe'))) {
    try { const d = f.contentDocument; if (d) { const t = target(d); if (t) return t } } catch {}
  }
  const last = lastField.get(doc)
  return last && last.isConnected ? { doc, el: last } : null
}
export function insertDictated(text: string): boolean {
  const t = target(document)
  if (!t || !text) return false
  const { doc, el } = t
  try { el.focus({ preventScroll: true }) } catch {}
  // execCommand gives the field the same beforeinput / input events as typing (the editors listen to those)
  let ok = false
  try { ok = doc.execCommand('insertText', false, text) } catch {}
  if (!ok && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) {
    const f = el as HTMLTextAreaElement
    const s = f.selectionStart ?? f.value.length, e = f.selectionEnd ?? s
    f.setRangeText(text, s, e, 'end')
    f.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
    ok = true
  }
  return ok
}
export function installDictationInsert() {
  watch(document)
  new MutationObserver(() => {
    for (const f of Array.from(document.querySelectorAll('iframe'))) {
      try { const d = f.contentDocument; if (d && !(d as any).__aeDictWatch) { (d as any).__aeDictWatch = true; watch(d) } } catch {}
    }
  }).observe(document.documentElement, { childList: true, subtree: true })
  addEventListener('message', (e) => {
    const m = e.data as { type?: string; text?: string; id?: string } | null
    if (m?.type !== 'ae-dictation-insert' || typeof m.text !== 'string') return
    const ok = insertDictated(m.text)
    try { (e.source as Window | null)?.postMessage({ type: 'ae-dictation-inserted', id: m.id, ok }, '*') } catch {}
  })
}
