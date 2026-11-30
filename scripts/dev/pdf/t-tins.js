const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true }); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 160)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 60; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page canvas').length > 0).catch(() => false)) break }
    await p.waitForTimeout(1500)
    if (await f.locator('.autosave-toggle.on').count()) { await f.locator('.autosave-toggle').click(); await p.waitForTimeout(300) }
    await f.locator('.ae-rb-pen:visible').first().click(); await p.waitForTimeout(400)  // pen out, as on the iPad
    await f.locator('.ae-rb-add:visible').first().click(); await p.waitForTimeout(300)
    await f.locator('.ae-pop .ae-pop-item', { hasText: '텍스트 상자' }).click(); await p.waitForTimeout(800)
    await f.locator('textarea.pdf-modal-textarea').first().fill('여기에 들어갑니다'); await p.waitForTimeout(300)
    await f.locator('button:visible', { hasText: /^확인$/ }).last().click(); await p.waitForTimeout(1200)
    console.log('waiting to place:', await f.evaluate(() => !!document.querySelector('.pdf-inserting-text')), 'hint:', await f.evaluate(() => document.querySelector('.ae-insert-hint')?.textContent))
    const pt = await f.evaluate(() => { const r = document.querySelector('.pdf-page').getBoundingClientRect(); return [r.left + 200, r.top + 420] })
    await f.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); for (const t of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 3, pointerType: 'pen', clientX: x, clientY: y, buttons: t === 'pointerdown' ? 1 : 0 })) }, pt)
    await p.waitForTimeout(1200)
    console.log('placed (waiting ended):', await f.evaluate(() => !document.querySelector('.pdf-inserting-text')), 'hint gone:', await f.evaluate(() => !document.querySelector('.ae-insert-hint')))
    console.log('text at', pt.map(Math.round), await f.evaluate(() => { const n = [...document.querySelectorAll('.pdf-page *')].find(e => e.children.length === 0 && e.textContent.includes('여기에 들어갑니다')); const r = n?.getBoundingClientRect(); return r && [Math.round(r.left), Math.round(r.top)] }))
    console.log('pen strokes made:', await f.evaluate(() => document.querySelectorAll('.pdf-draw-layer [data-ae-id]').length))
    await p.screenshot({ path: 'tins.png' })
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
