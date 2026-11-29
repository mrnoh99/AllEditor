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
/* the ribbon is folded: the header's Aa opens it (it takes a fifth to a third of a phone's height) */
html[data-device='phone']:not(.ae-ribbon-open) .ribbon-collapsible,
html[data-device='phone']:not(.ae-ribbon-open) .hwp-topbar { display: none !important; }
/* Excel lays out ribbon and sheet as two grid rows: with the ribbon folded the sheet takes the one row left */
html[data-device='phone']:not(.ae-ribbon-open) main.app-shell { grid-template-rows: minmax(0, 1fr) !important; }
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
const STUDIO_CSS = `html[data-device='phone']:not(.ae-ribbon-open) #studio-header { display: none !important; }`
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

export function applyPhoneLayer() {
  if (!isPhone()) return
  document.documentElement.dataset.device = 'phone'
  // the header's Aa (home.ts) folds and unfolds the ribbon
  let open = false
  addEventListener('message', (e) => {
    const d = e.data as { type?: string; toggle?: boolean; open?: boolean } | null
    if (d?.type !== 'ae-ribbon') return
    open = d.toggle ? !open : !!d.open
    document.documentElement.classList.toggle('ae-ribbon-open', open)
    syncStudio(open)
    for (const ms of [60, 300]) setTimeout(() => dispatchEvent(new Event('resize')), ms)
  })
  setInterval(() => syncStudio(open), 1500) // the studio frame appears after the page
  const add = () => {
    const s = document.createElement('style'); s.id = 'ae-phone'; s.textContent = CSS
    document.head.appendChild(s)
  }
  if (document.head) add(); else addEventListener('DOMContentLoaded', add)
}
