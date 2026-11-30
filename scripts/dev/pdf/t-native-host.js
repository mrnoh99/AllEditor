// the PDF tab hosting the writing screen (runtime/native-host.ts) with a stub webkit handler: the editor's pages and
// ribbon hide, the AI panel keeps the left strip, the screen's rect is the rest of the tab; 'ai' toggles the panel
// and moves the rect; 'editor' reopens the tab as the web editor
const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true })
  await ctx.addInitScript(() => { const log = (m) => { (window.top.__hostLog ||= []).push(JSON.parse(JSON.stringify(m))) }; window.webkit = { messageHandlers: { aeNativePdf: { postMessage: log }, aePages: { postMessage: () => {} }, aeInk: { postMessage: () => {} } } } })
  const p = await ctx.newPage(); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 40; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f) await f.locator('button:visible', { hasText: /^버리기$/ }).click({ timeout: 200 }).catch(() => {}); if (f && await f.evaluate(() => !!document.querySelector('.app-main')).catch(() => false)) break }
    await p.waitForTimeout(2500)
    const last = async () => (await p.evaluate(() => window.__hostLog ?? [])).filter(m => m.action === 'place').pop()
    console.log('hosted:', await f.evaluate(() => document.documentElement.classList.contains('ae-native-host')), '| tab bar still there:', await p.evaluate(() => !!document.querySelector('.tab, .tabs, #tabs, [class*=tab]')))
    // HANDOFF-PDF §9: the ribbon stays, only the editor's pages are hidden
    console.log('pages hidden:', await f.evaluate(() => [...document.querySelectorAll('.app-content')].every(e => getComputedStyle(e).display === 'none')), '| ribbon visible:', await f.evaluate(() => getComputedStyle(document.querySelector('.ribbon')).display !== 'none'))
    let m = await last(); console.log('place', JSON.stringify(m), '| AI dock right edge:', await f.evaluate(() => Math.round(document.querySelector('.ai-dock')?.getBoundingClientRect().right ?? -1)))
    await f.evaluate(() => window.postMessage({ type: 'ae-native-pdf', action: 'ai', id: window.__aeDocPath() }, '*')); await p.waitForTimeout(800)
    m = await last(); console.log('after AI toggle', JSON.stringify(m))
    await p.locator('.tab, [class*=tab]').first().click().catch(() => {}); await p.waitForTimeout(500)
    await p.locator('.tab.pdf').first().click(); await p.waitForTimeout(500)
    // the app's 받아쓰기 on a hosted PDF tab: the writing screen listens (no web box, which would be under the screen)
    await p.evaluate(() => [...document.querySelectorAll('button')].find(b => /받아쓰기/.test((b.title || '') + (b.getAttribute('aria-label') || '') + b.textContent))?.click()); await p.waitForTimeout(600)
    console.log('dictate sent:', (await p.evaluate(() => window.__hostLog ?? [])).some(x => x.action === 'dictate'), '| web box:', await p.evaluate(() => !!document.querySelector('.ae-dict')))
    await f.evaluate(() => window.postMessage({ type: 'ae-native-pdf', action: 'editor', id: window.__aeDocPath() }, '*')); await p.waitForTimeout(4000)
    f = p.frames().find(x => x.url().includes('/pdf/index.html'))
    console.log('editor:', f.url().includes('web=1'), 'hosted after:', await f.evaluate(() => document.documentElement.classList.contains('ae-native-host')), '| close sent:', (await p.evaluate(() => window.__hostLog ?? [])).some(x => x.action === 'close'))
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
