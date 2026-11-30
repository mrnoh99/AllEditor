// native pages on a big PDF of more than 150 pages (light rows): after scrolling away and back, every page on screen
// that the web leaves to the app (no picture of its own) is in the list sent to the app (stub webkit handler)
const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true })
  await ctx.addInitScript(() => { window.webkit = { messageHandlers: { aePages: { postMessage: (m) => { (window.top.__pagesLog ||= []).push(JSON.parse(JSON.stringify(m))) } }, aeInk: { postMessage: () => {} } } } })
  const p = await ctx.newPage(); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 90; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f) await f.locator('button:visible', { hasText: /^버리기$/ }).click({ timeout: 200 }).catch(() => {}); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page img, .pdf-page canvas').length > 0).catch(() => false)) break }
    await p.waitForTimeout(3000)
    await f.evaluate(() => window.postMessage({ type: 'ae-pages', mode: 'embed', reason: '' }, '*')); await p.waitForTimeout(1500)
    const check = async (label) => {
      const last = (await p.evaluate(() => window.__pagesLog ?? [])).filter(m => m.pages).pop()
      const listed = new Set((last?.pages ?? []).map(q => q[0]))
      const r = await f.evaluate(() => [...document.querySelectorAll('.pdf-page')].filter(pe => { const r = pe.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }).map(pe => ({ i: Number(pe.dataset.page), skipped: pe.querySelector('.pdf-page-content')?.dataset.aeSkipped === '1', pics: pe.querySelectorAll('.pdf-page-content > img, .pdf-page-content > canvas').length })))
      const lost = r.filter(x => !x.pics && !listed.has(x.i))
      console.log(label, 'on screen:', r.map(x => `${x.i}${x.skipped ? 's' : ''}${listed.has(x.i) ? '✓' : ''}`).join(' '), '| neither drawn nor listed:', lost.map(x => x.i).join(',') || 'none')
    }
    await check('at open')
    for (const frac of [0.6, 0.02, 0.3, 0.6]) { await f.evaluate((fr) => { const s = document.querySelector('.pdf-scroll'); s.scrollTop = s.scrollHeight * fr }, frac); await p.waitForTimeout(2500); await check(`at ${frac * 100}%`) }
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
