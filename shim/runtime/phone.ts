// iPhone layer: iPad (and desktop preview) keep the Mac UI untouched.
export const isPhone = () => Math.min(screen.width, screen.height) < 600

const CSS = `
html[data-device='phone'] { -webkit-text-size-adjust: 100%; }
/* AI panel: a sheet from the bottom when opened (the document stays visible above it), as in 이음오피스's mobile app */
html[data-device='phone'] .ai-dock:not(.collapsed),
html[data-device='phone'] .copilot:not(.collapsed) {
  position: fixed !important; left: 0 !important; right: 0 !important; bottom: 0 !important; top: auto !important;
  height: 72% !important; width: 100% !important; max-width: none !important;
  z-index: 2000 !important; background: var(--chrome-bg, var(--surface, #fff));
  border-radius: 16px 16px 0 0; box-shadow: 0 -8px 30px rgba(0,0,0,.22); overflow: hidden;
}
/* the ribbon is folded (the full one takes a fifth to a third of a phone's height; the header's Aa opens it): what
   stays is one short row of the 홈 tab's text formatting (글꼴, 크기, 굵게 …, 맞춤, 목록), as 이음오피스's mobile app keeps
   a few formatting buttons on screen. The groups of that row are marked data-ae-short (markShort below). */
html[data-device='phone']:not(.ae-ribbon-open):not(.ae-short-ok) .ribbon-collapsible,
html[data-device='phone']:not(.ae-ribbon-open) .hwp-topbar { display: none !important; }
/* Word and PowerPoint: .ribbon-tabs + .ribbon-body; Excel: its tab row + .ribbon (inside header.ribbon-collapsible) */
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > :not(.ribbon-body):not(.ribbon),
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > :not([data-ae-short]),
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > :not([data-ae-short]),
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > [data-ae-short] > :not(.ribbon-group-items):not(.ribbon-group-content),
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > [data-ae-short] > :not(.ribbon-group-items):not(.ribbon-group-content) { display: none !important; }
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon {
  height: auto !important; min-height: 0 !important; max-height: none !important; padding: 3px 6px !important;
  display: flex !important; flex-wrap: nowrap !important; align-items: center !important;
  overflow-x: auto !important; overflow-y: hidden !important; scrollbar-width: none; -webkit-overflow-scrolling: touch;
}
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body::-webkit-scrollbar,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon::-webkit-scrollbar { display: none; }
/* the marked groups give up their own boxes: their rows (Word / PowerPoint .rb-row, Excel .inline-tools) line up in the
   one strip, in the order markShort ranks them: 굵게 · 기울임 · 밑줄 first, then 맞춤, 목록, and 글꼴 · 크기 last */
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > [data-ae-short],
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > [data-ae-short],
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > [data-ae-short] > .ribbon-group-items,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > [data-ae-short] > .ribbon-group-items,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > [data-ae-short] > .ribbon-group-content,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > [data-ae-short] > .ribbon-group-content,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > [data-ae-short] .rb-col,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > [data-ae-short] .rb-col,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > [data-ae-short] .ribbon-rows,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > [data-ae-short] .ribbon-rows { display: contents !important; }
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > [data-ae-short] .rb-row,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > [data-ae-short] .rb-row,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-body > [data-ae-short] .inline-tools,
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible > .ribbon > [data-ae-short] .inline-tools {
  display: flex !important; flex: none !important; flex-direction: row !important; flex-wrap: nowrap !important; align-items: center !important;
  gap: 2px !important; height: auto !important; margin: 0 !important; padding: 0 6px !important; border-right: 1px solid rgba(128,128,128,.25);
}
html[data-device='phone']:not(.ae-ribbon-open) [data-ae-rank='1'] { order: 1; } html[data-device='phone']:not(.ae-ribbon-open) [data-ae-rank='2'] { order: 2; } html[data-device='phone']:not(.ae-ribbon-open) [data-ae-rank='3'] { order: 3; }
html[data-device='phone']:not(.ae-ribbon-open) [data-ae-rank='4'] { order: 4; } html[data-device='phone']:not(.ae-ribbon-open) [data-ae-rank='5'] { order: 5; }
/* Excel lays out ribbon and sheet as two grid rows: with the ribbon gone the sheet takes the one row left */
html[data-device='phone']:not(.ae-ribbon-open):not(.ae-short-ok) main.app-shell { grid-template-rows: minmax(0, 1fr) !important; }
/* the reading view's way out is the header's 편집 */
html[data-device='phone'] #ae-viewer-exit.ae-edit { display: none !important; }
html[data-device='phone'] .ai-panel-resizer { display: none !important; }
/* one scrollable tab row instead of wrapping into a tall block */
html[data-device='phone'] .ribbon-tabs {
  flex-wrap: nowrap !important; overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
  padding-left: 8px !important; padding-right: 8px !important; -webkit-overflow-scrolling: touch;
}
html[data-device='phone'] .ribbon-tabs::-webkit-scrollbar { display: none; }
html[data-device='phone'] .ribbon-tabs > *, html[data-device='phone'] .ribbon-tab,
html[data-device='phone'] .ribbon-tab-file, html[data-device='phone'] .file-tab-wrap button { flex-shrink: 0; white-space: nowrap; word-break: keep-all; }
html[data-device='phone'] .ribbon-file { display: none; }
/* slide thumbnails: narrow rail */
html[data-device='phone'] .slide-list { width: 76px !important; padding: 6px !important; }
html[data-device='phone'] .thumb-resizer { display: none !important; }
html[data-device='phone'] .pdf-thumbs { width: 84px !important; }
/* PowerPoint's slide list and the PDF's page list are folded: the page gets the screen's width; ⋯ › 슬라이드 목록 /
   쪽 목록 opens them (a slide or page is picked there, or by swiping the page) */
html[data-device='phone']:not(.ae-thumbs-open) .slide-list:not(.master-list),
html[data-device='phone']:not(.ae-thumbs-open) .thumb-resizer,
html[data-device='phone']:not(.ae-thumbs-open) .pdf-thumbs:has(> .pdf-thumbs-header),
html[data-device='phone']:not(.ae-thumbs-open) .pdf-thumbs:has(> .pdf-thumbs-header) + .pdf-side-resizer { display: none !important; }
/* with the slide list folded, ‹ › at the foot of the page turn the slides (the reading view turns them by swiping) */
#ae-slide-pager { display: none; }
html[data-device='phone'].ae-app-slides:not(.ae-thumbs-open):not(.ae-viewer) #ae-slide-pager {
  display: flex; position: fixed; left: 50%; bottom: calc(40px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%);
  z-index: 1500; gap: 2px; padding: 3px; border-radius: 22px; background: rgba(30, 30, 32, .72); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px);
}
#ae-slide-pager button { width: 44px; height: 36px; border: 0; border-radius: 18px; background: none; color: #fff; font-size: 22px; line-height: 1; }
#ae-slide-pager button:active { background: rgba(255, 255, 255, .18); }
/* bigger touch targets in the ribbon / tab strip */
html[data-device='phone'] .ribbon-tab, html[data-device='phone'] .ribbon-tabs button { min-height: 40px; padding-left: 12px; padding-right: 12px; }
html[data-device='phone'] .ribbon-body { -webkit-overflow-scrolling: touch; overscroll-behavior-x: contain; }
html[data-device='phone'] body { overscroll-behavior: none; }
/* Excel holds its page at least 720 px wide: on a phone the page is the screen, and its bars scroll sideways */
html[data-device='phone'] body { min-width: 0 !important; }
/* a folded AI panel keeps a 34 px rail; the AI handle at the screen's edge opens the panel, so that column goes to
   the document */
html[data-device='phone'] .ai-dock.collapsed, html[data-device='phone'] .copilot.collapsed {
  width: 0 !important; min-width: 0 !important; max-width: 0 !important; flex-basis: 0 !important;
  overflow: hidden !important; border: 0 !important; padding: 0 !important;
}
/* the AI panel is a sheet over the page (open) or the edge handle (folded): its column always goes to the grid */
html[data-device='phone'] .sheet-body { grid-template-columns: 0 1fr !important; }
html[data-device='phone'] .sheet-body > .sheet-main { grid-column: 2 !important; }
`

/** the 한글 editor draws its own bars inside its frame: they fold with the ribbon too */
/** the 한글 editor's folded ribbon keeps its formatting bar (글꼴, 크기, 굵게 …, 맞춤) as the short row */
const STUDIO_CSS = `html[data-device='phone']:not(.ae-ribbon-open) #menu-bar,
html[data-device='phone']:not(.ae-ribbon-open) #icon-toolbar { display: none !important; }
html[data-device='phone']:not(.ae-ribbon-open) #style-bar { display: flex !important; flex-wrap: nowrap !important; overflow-x: auto !important; overflow-y: hidden; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
html[data-device='phone']:not(.ae-ribbon-open) #style-bar::-webkit-scrollbar { display: none; }
html[data-device='phone']:not(.ae-ribbon-open) #style-bar > * { flex-shrink: 0; }
/* 굵게 · 기울임 · 밑줄 … first, the style / font / size fields after them */
html[data-device='phone']:not(.ae-ribbon-open) #style-bar > .sb-command-track { order: -1; }`
function studioDocs(): Document[] {
  const out: Document[] = []
  for (const f of Array.from(document.querySelectorAll('iframe'))) { try { const d = f.contentDocument; if (d?.documentElement) out.push(d) } catch {} }
  return out
}
function syncStudio(open: boolean) {
  for (const d of studioDocs()) {
    d.documentElement.dataset.device = 'phone'
    d.documentElement.classList.toggle('ae-ribbon-open', open)
    if (!d.getElementById('ae-phone-studio')) { const st = d.createElement('style'); st.id = 'ae-phone-studio'; st.textContent = STUDIO_CSS; (d.head ?? d.documentElement).append(st) }
  }
}

/** PowerPoint: ↑ / ↓ turn the slides when nothing is selected and the page has the focus (keyboard-actions.ts) */
function slidePager() {
  const bar = document.createElement('div'); bar.id = 'ae-slide-pager'
  const turn = (key: 'PageUp' | 'PageDown') => {
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    for (const k of ['Escape', key]) dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true }))
  }
  for (const [txt, key, ko, en] of [['‹', 'PageUp', '이전 슬라이드', 'Previous slide'], ['›', 'PageDown', '다음 슬라이드', 'Next slide']] as const) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = txt
    b.setAttribute('aria-label', /^en/i.test(navigator.language) ? en : ko)
    b.addEventListener('pointerdown', (e) => e.preventDefault()) // keeps the focus off the button
    b.onclick = () => turn(key)
    bar.append(b)
  }
  return bar
}

/** the controls of the short row: a ribbon group holding one of them is shown while the ribbon is folded */
const SHORT = /^(글꼴|Font|굵게|Bold|기울임|Italic|밑줄|Underline|왼쪽 맞춤|가운데 맞춤|오른쪽 맞춤|양쪽 맞춤|Align|글머리|Bullet|번호 매기기|Numbering)/i
function markShort() {
  let any = false
  // the PDF's ribbon is tools, not text formatting: it stays folded
  if (document.documentElement.classList.contains('ae-app-pdf')) { document.documentElement.classList.remove('ae-short-ok'); return }
  for (const g of Array.from(document.querySelectorAll<HTMLElement>('.ribbon-body > .ribbon-group, .ribbon-collapsible > .ribbon > .ribbon-group'))) {
    const on = !g.querySelector('.ai-entry') && Array.from(g.querySelectorAll('button, select, input, [role=combobox]'))
      .some((c) => SHORT.test((c.getAttribute('aria-label') || c.getAttribute('title') || c.getAttribute('data-tip') || '').trim()))
    if (on) { any = true; if (!g.hasAttribute('data-ae-short')) g.setAttribute('data-ae-short', '') } else if (g.hasAttribute('data-ae-short')) g.removeAttribute('data-ae-short')
  }
  document.documentElement.classList.toggle('ae-short-ok', any)
  // the rows of the strip, ranked (CSS order): the buttons used most come first on a narrow screen
  for (const r of Array.from(document.querySelectorAll<HTMLElement>('[data-ae-short] .rb-row, [data-ae-short] .inline-tools'))) {
    const labels = Array.from(r.querySelectorAll('button, input, select')).map((c) => (c.getAttribute('aria-label') || c.getAttribute('title') || c.getAttribute('data-tip') || '').trim()).join('|')
    const rank = /(^|\|)(굵게|Bold)/i.test(labels) ? '1' : /(^|\|)(왼쪽 맞춤|Align left)/i.test(labels) ? '2' : /(^|\|)(글머리|Bullet)/i.test(labels) ? '3' : /(^|\|)(글꼴|Font)/i.test(labels) ? '4' : '5'
    if (r.getAttribute('data-ae-rank') !== rank) r.setAttribute('data-ae-rank', rank)
  }
}
/** the 홈 tab (the short row is made of its groups) */
function homeTab() {
  const tabs = Array.from(document.querySelectorAll<HTMLElement>('.ribbon-tabs .ribbon-tab:not(.ribbon-tab-file)'))
  if (tabs[0] && !tabs[0].classList.contains('active')) tabs[0].click()
}
/** the page fills the phone's width: each editor's own 폭 맞춤 (the status bar's button, or 한글's) */
function fitWidth() {
  const b = document.querySelector<HTMLButtonElement>('.ae-fit-width')
  if (b && !b.disabled) { b.click(); return true }
  for (const d of studioDocs()) { const s = d.getElementById('sb-zoom-fit-width'); if (s) { (s as HTMLElement).click(); return true } }
  return false
}
function installFit() {
  // once the document is on screen (a page shown at 100% on a phone is wider than the screen), when the phone turns,
  // and when the reading view gives the page back to the editor
  let done = 0
  const first = setInterval(() => {
    if (document.getElementById('ae-loading') || !document.body) return
    if (fitWidth() && ++done >= 2) clearInterval(first) // twice: the first layout of a page can still change
  }, 2500)
  setTimeout(() => clearInterval(first), 60000)
  let w = innerWidth, t = 0
  addEventListener('resize', () => {
    if (Math.abs(innerWidth - w) < 60) return
    w = innerWidth; clearTimeout(t); t = window.setTimeout(fitWidth, 500)
  })
  let viewing = false
  new MutationObserver(() => {
    const v = document.documentElement.classList.contains('ae-viewer')
    if (viewing && !v) setTimeout(fitWidth, 500)
    viewing = v
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
}

export function applyPhoneLayer() {
  if (!isPhone()) return
  document.documentElement.dataset.device = 'phone'
  // the header's Aa (home.ts) folds and unfolds the ribbon
  let open = false
  addEventListener('message', (e) => {
    const d = e.data as { type?: string; toggle?: boolean; open?: boolean } | null
    if (d?.type === 'ae-thumbs') {
      document.documentElement.classList.toggle('ae-thumbs-open')
      for (const ms of [60, 300]) setTimeout(() => dispatchEvent(new Event('resize')), ms)
      return
    }
    if (d?.type !== 'ae-ribbon') return
    open = d.toggle ? !open : !!d.open
    document.documentElement.classList.toggle('ae-ribbon-open', open)
    if (!open) homeTab() // the short row is the 홈 tab's
    syncStudio(open)
    for (const ms of [60, 300]) setTimeout(() => dispatchEvent(new Event('resize')), ms)
  })
  setInterval(() => syncStudio(open), 1500) // the studio frame appears after the page
  setInterval(markShort, 1000) // the ribbon redraws its groups (tab changes, its own updates)
  installFit()
  const add = () => {
    const s = document.createElement('style'); s.id = 'ae-phone'; s.textContent = CSS
    document.head.appendChild(s)
    const pager = () => document.body.append(slidePager())
    if (document.body) pager(); else addEventListener('DOMContentLoaded', pager)
  }
  if (document.head) add(); else addEventListener('DOMContentLoaded', add)
}
