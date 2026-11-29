// iPhone: while the keyboard is up, a row of the commands one needs most sits right above it (the ribbon is out of
// reach then): undo, redo, bold, italic, underline, and hiding the keyboard. Each sends the editor its own shortcut
// (⌘Z, ⌘⇧Z, ⌘B, ⌘I, ⌘U) where the caret is, so it works the same in every editor. As 이음오피스's mobile app has.
// The app keeps to the space above the keyboard (home.ts), so the bottom of this page is the keyboard's top.
import { isPhone } from './phone'

const CSS = `#ae-kb-bar{position:fixed;left:0;right:0;bottom:0;z-index:2147482000;display:none;gap:2px;align-items:center;
  padding:4px calc(env(safe-area-inset-right,0px) + 6px) 4px calc(env(safe-area-inset-left,0px) + 6px);
  background:rgba(242,242,247,.96);border-top:1px solid rgba(0,0,0,.12);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
#ae-kb-bar.on{display:flex}
#ae-kb-bar button{flex:1;min-width:0;height:40px;border:0;border-radius:8px;background:transparent;color:#111;font:600 17px -apple-system,system-ui,sans-serif;
  -webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
#ae-kb-bar button:active{background:rgba(0,0,0,.08)}
#ae-kb-bar button[hidden]{display:none}
#ae-kb-bar .sep{width:1px;height:24px;background:rgba(0,0,0,.15);flex:none}
@media (prefers-color-scheme:dark){#ae-kb-bar{background:rgba(44,44,46,.96);border-top-color:rgba(255,255,255,.12)}#ae-kb-bar button{color:#f2f2f7}#ae-kb-bar button:active{background:rgba(255,255,255,.12)}}`

// the editors read ⌘ or Ctrl from the platform (as ProseMirror's Mod does), so the shortcut follows the same test
const mac = () => /Mac|iP(hone|[oa]d)/.test(navigator.platform)
const editable = (el: Element | null) => !!el && (el.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button])') || (el as HTMLElement).isContentEditable)

export function installKeyboardBar() {
  if (!isPhone()) return
  const start = () => {
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st)
    const bar = document.createElement('div'); bar.id = 'ae-kb-bar'; bar.setAttribute('role', 'toolbar')
    const ko = (() => { try { return (JSON.parse(localStorage.getItem('alleditor.settings') || '{}').language ?? 'ko') !== 'en' } catch { return true } })()
    /** the element taking the keys: this page's focus, or the focus inside the editor's own frame (한글) */
    const target = (): Element | null => {
      let doc: Document = document, el: Element | null = document.activeElement
      for (let i = 0; i < 3 && el?.tagName === 'IFRAME'; i++) { try { doc = (el as HTMLIFrameElement).contentDocument!; el = doc.activeElement } catch { break } }
      return el
    }
    // the 한글 editor takes its commands from its menu bar's items (as the ribbon does), not from synthetic keys
    const HWP_CMD: Record<string, string> = { z: 'edit:undo', Z: 'edit:redo', b: 'format:bold', i: 'format:italic', u: 'format:underline' }
    const send = (k: string, shift = false) => {
      const el = target(); if (!el) return
      const sel = `#menu-bar [data-cmd="${HWP_CMD[shift ? k.toUpperCase() : k]}"]`
      // the menu's own item (the ribbon's quick-access copy may still show a stale disabled state)
      const item = el.ownerDocument.querySelector<HTMLElement>(`${sel}.md-item:not(.ae-qa):not(.disabled)`) ?? el.ownerDocument.querySelector<HTMLElement>(sel)
      if (item) { item.click(); return }
      const init: KeyboardEventInit = { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true, composed: true, shiftKey: shift, metaKey: mac(), ctrlKey: !mac() }
      el.dispatchEvent(new KeyboardEvent('keydown', init)); el.dispatchEvent(new KeyboardEvent('keyup', init))
    }
    const items: Array<[string, string, string, () => void] | null> = [
      ['↶', '되돌리기', 'Undo', () => send('z')], ['↷', '다시 실행', 'Redo', () => send('z', true)], null,
      ['B', '굵게', 'Bold', () => send('b')], ['I', '기울임', 'Italic', () => send('i')], ['U', '밑줄', 'Underline', () => send('u')], null,
      // AI: the keyboard goes down and the AI sheet comes up (the editor's own AI handle, ai-toggle.ts)
      ['AI', 'AI 도우미', 'AI assistant', () => { (target() as HTMLElement | null)?.blur?.(); setTimeout(() => document.getElementById('ae-ai-toggle')?.click(), 300) }],
      ['⌄', '키보드 내리기', 'Hide keyboard', () => { (target() as HTMLElement | null)?.blur?.() }],
    ]
    for (const it of items) {
      if (!it) { const s = document.createElement('span'); s.className = 'sep'; bar.append(s); continue }
      const [glyph, k, e, run] = it
      const b = document.createElement('button'); b.type = 'button'; b.textContent = glyph; b.setAttribute('aria-label', ko ? k : e)
      if (glyph === 'I') b.style.fontStyle = 'italic'
      if (glyph === 'U') b.style.textDecoration = 'underline'
      if (glyph === 'AI') { b.className = 'ai'; b.style.color = '#2b6cd4'; b.style.fontSize = '15px' }
      // the keyboard stays up: a press neither takes the focus nor ends the editing
      b.addEventListener('pointerdown', (ev) => ev.preventDefault())
      b.addEventListener('mousedown', (ev) => ev.preventDefault())
      b.addEventListener('click', (ev) => { ev.preventDefault(); run() })
      bar.append(b)
    }
    document.body.append(bar)
    const update = () => {
      const el = target()
      const on = editable(el) && !document.documentElement.classList.contains('ae-viewer') && !(el && el.closest?.('#ae-kb-bar'))
      bar.classList.toggle('on', on)
      // the AI button only where the editor has its AI panel
      const ai = bar.querySelector<HTMLElement>('button.ai'); if (ai) ai.hidden = !document.getElementById('ae-ai-toggle')
    }
    const watch = (d: Document) => { d.addEventListener('focusin', () => setTimeout(update, 0), true); d.addEventListener('focusout', () => setTimeout(update, 50), true) }
    watch(document)
    // the 한글 editor types into its own frame: its focus changes are watched too, as the frame appears
    const seen = new WeakSet<Document>()
    setInterval(() => { for (const f of Array.from(document.querySelectorAll('iframe'))) { try { const d = f.contentDocument; if (d && !seen.has(d)) { seen.add(d); watch(d) } } catch {} } }, 1500)
  }
  if (document.body) start(); else addEventListener('DOMContentLoaded', start)
}
