// a long PDF (over 150 pages): rows far from the screen are light boxes; scrolling far draws the pages there; a pen
// stroke put in does not go over every page (its commit time is printed)
const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true }); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 60; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f) await f.locator('button:visible', { hasText: /^버리기$/ }).click({ timeout: 200 }).catch(() => {}); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page canvas').length > 0).catch(() => false)) break }
    await p.waitForTimeout(2000)
    if (await f.locator('.autosave-toggle.on').count()) { await f.locator('.autosave-toggle').click(); await p.waitForTimeout(300) }
    const stat = () => f.evaluate(() => { const ps = [...document.querySelectorAll('.pdf-scroll .pdf-page')]; return { pages: ps.length, light: ps.filter(x => x.children.length === 1 && !x.querySelector('canvas, .textLayer, svg')).length, height: document.querySelector('.pdf-scroll').scrollHeight } })
    console.log('at open:', JSON.stringify(await stat()))
    await f.evaluate(() => { const s = document.querySelector('.pdf-scroll'); s.scrollTop = s.scrollHeight * 0.6 }); await p.waitForTimeout(2500)
    console.log('scrolled to 60%:', JSON.stringify(await stat()), 'pages drawn in view:', await f.evaluate(() => [...document.querySelectorAll('.pdf-page')].filter(pe => { const r = pe.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }).map(pe => pe.dataset.page + ':' + !!pe.querySelector('canvas')).join(' ')), 'indicator:', await f.evaluate(() => document.body.innerText.match(/\d+\s*\/\s*\d+\s*페이지/)?.[0]))
    await f.locator('.ae-rb-pen:visible').first().click(); await p.waitForTimeout(300)
    for (let k = 0; k < 3; k++) {
      await f.evaluate(async (k) => { const pe = [...document.querySelectorAll('.pdf-page')].find(x => { const r = x.getBoundingClientRect(); return r.top > 0 && r.top < 300 }) ?? [...document.querySelectorAll('.pdf-page')].find(x => x.getBoundingClientRect().bottom > 300); const r = pe.getBoundingClientRect(); const y = Math.max(r.top, 0) + 150 + k * 40
        const ev = (t, x) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'pen', isPrimary: true, clientX: x, clientY: y, pressure: .5, buttons: t === 'pointerup' ? 0 : 1 }))
        ev('pointerdown', r.left + 100); for (let x = 100; x < 400; x += 10) { ev('pointermove', r.left + x); await new Promise(z => setTimeout(z, 6)) } ev('pointerup', r.left + 400) }, k)
      await p.waitForTimeout(200)
    }
    const t = await f.evaluate(() => { const t0 = performance.now(); window.__aeFlushInk?.(); return performance.now() - t0 })
    await p.waitForTimeout(1500)
    console.log('3 strokes put in:', Math.round(t), 'ms (synchronous part); strokes on page:', await f.evaluate(() => document.querySelectorAll('.pdf-scroll .pdf-draw-layer [data-ae-id]').length))
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
