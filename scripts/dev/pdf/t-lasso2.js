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
    await p.waitForTimeout(1500)
    if (await f.locator('.autosave-toggle.on').count()) { await f.locator('.autosave-toggle').click(); await p.waitForTimeout(300) }
    await f.locator('.ae-rb-pen:visible').first().click(); await p.waitForTimeout(300)
    const ev = (pts, type = 'pen', id = 7) => f.evaluate(async ([pts, type, id]) => {
      const e = (t, x, y) => { x = Math.min(x, innerWidth - 3); y = Math.min(y, innerHeight - 3); const el = document.elementFromPoint(x, y); if (!el) throw new Error('offscreen ' + Math.round(x) + ',' + Math.round(y)); return el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: id, pointerType: type, isPrimary: true, clientX: x, clientY: y, pressure: .5, buttons: t === 'pointerup' ? 0 : 1 })) }
      e('pointerdown', ...pts[0]); for (const q of pts.slice(1)) { e('pointermove', ...q); await new Promise(z => setTimeout(z, 6)) } e('pointerup', ...pts[pts.length - 1])
    }, [pts, type, id])
    const o = await f.evaluate(() => { const r = document.querySelector('.pdf-page').getBoundingClientRect(); return [r.left, r.top] })
    const P = (x, y) => [o[0] + x, o[1] + y]
    const wave = (x0, y0) => Array.from({ length: 25 }, (_, k) => P(x0 + k * 6, y0 + Math.sin(k / 2) * 12))
    await ev(wave(150, 420)); await p.waitForTimeout(150); await ev(wave(150, 470)); await p.waitForTimeout(150)
    await f.evaluate(() => window.__aeFlushInk?.()); await p.waitForTimeout(1200)
    const strokes = () => f.evaluate(() => [...document.querySelectorAll('.pdf-scroll .pdf-draw-layer [data-ae-id]')].map(g => { const r = g.getBoundingClientRect(); const c = [...g.querySelectorAll('polyline,path,polygon,rect,ellipse')].map(x => x.getAttribute('stroke')).filter(x => x && x !== 'transparent')[0]; return `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} ${c}` }))
    console.log('before', await strokes())
    // lasso around both
    await f.locator('.ae-rb-lasso:visible').first().click(); await p.waitForTimeout(300)
    const loop = []; for (let k = 0; k <= 40; k++) { const a = k / 40 * Math.PI * 2; loop.push(P(225 + 130 * Math.cos(a), 450 + 75 * Math.sin(a))) }
    await ev(loop); await p.waitForTimeout(800)
    console.log('menu:', await f.evaluate(() => document.querySelector('.ae-pick-ask')?.innerText.replace(/\s+/g, ' ')))
    // bigger by the corner
    const h = await f.evaluate(() => { const r = document.querySelector('.ae-ls-scale').getBoundingClientRect(); return [r.left + 12, r.top + 12] })
    await f.evaluate(([x, y]) => { const box = document.querySelector('.ae-lasso-box'), hd = document.querySelector('.ae-ls-scale'); const e = (el, t, xx, yy) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 11, pointerType: 'pen', clientX: xx, clientY: yy, buttons: 1 })); e(hd, 'pointerdown', x, y); e(box, 'pointermove', x + 80, y + 40); e(box, 'pointerup', x + 80, y + 40) }, h)
    await p.waitForTimeout(1200); console.log('scaled', await strokes())
    // select again, turn 90°
    await ev(loop.map(([x, y]) => [x + 20, y + 10])); await p.waitForTimeout(800)
    const big = [...loop.map(([x, y]) => [x, y])]
    let sel = await f.evaluate(() => !!document.querySelector('.ae-lasso-box'))
    if (!sel) { const l2 = []; for (let k = 0; k <= 40; k++) { const a = k / 40 * Math.PI * 2; l2.push(P(260 + 200 * Math.cos(a), 480 + 120 * Math.sin(a))) } await ev(l2); await p.waitForTimeout(800) }
    const rh = await f.evaluate(() => { const r = document.querySelector('.ae-ls-rot').getBoundingClientRect(), b = document.querySelector('.ae-lasso-box').getBoundingClientRect(); return [r.left + 12, r.top + 12, b.left + b.width / 2, b.top + b.height / 2] })
    await f.evaluate(([x, y, cx, cy]) => { const box = document.querySelector('.ae-lasso-box'), hd = document.querySelector('.ae-ls-rot'); const e = (el, t, xx, yy) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 12, pointerType: 'pen', clientX: xx, clientY: yy, buttons: 1 })); const d = cy - y; e(hd, 'pointerdown', x, y); e(box, 'pointermove', cx + d, cy); e(box, 'pointerup', cx + d, cy) }, rh)
    await p.waitForTimeout(1200); console.log('turned', await strokes())
    // select again: blue, then duplicate, then copy + paste
    const bb = await f.evaluate(() => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const g of document.querySelectorAll('.pdf-scroll .pdf-draw-layer [data-ae-id]')) { const r = g.getBoundingClientRect(); x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom) } return [x0, y0, x1, y1] })
    const l3 = []; for (let k = 0; k <= 40; k++) { const a = k / 40 * Math.PI * 2; l3.push([(bb[0] + bb[2]) / 2 + ((bb[2] - bb[0]) / 2 + 40) * 1.42 * Math.cos(a), (bb[1] + bb[3]) / 2 + ((bb[3] - bb[1]) / 2 + 30) * 1.42 * Math.sin(a)]) }
    console.log('l3 y range', Math.round(Math.min(...l3.map(q => q[1]))), Math.round(Math.max(...l3.map(q => q[1]))))
    await ev(l3); await p.waitForTimeout(800)
    await f.locator('.ae-pick-ask .ae-ls-dot').nth(3).click(); await p.waitForTimeout(1000); console.log('recolored', await strokes())
    await ev(l3); await p.waitForTimeout(800)
    await f.locator('.ae-pick-ask button', { hasText: '복제' }).click(); await p.waitForTimeout(1000); console.log('duplicated', (await strokes()).length)
    await ev(l3); await p.waitForTimeout(800)
    await f.locator('.ae-pick-ask button', { hasText: '복사' }).click(); await p.waitForTimeout(400)
    await ev([P(600, 250), P(600, 250), P(601, 250), P(601, 251), P(601, 251)]); await p.waitForTimeout(400)
    console.log('paste ask:', await f.evaluate(() => document.querySelector('.ae-pick-ask')?.innerText.replace(/\s+/g, ' ')))
    await f.locator('.ae-pick-ask button', { hasText: '붙여넣기' }).click(); await p.waitForTimeout(1000); console.log('pasted', (await strokes()).length)
    await p.screenshot({ path: 'lasso2.png' })
    console.log('save', await f.evaluate(() => window.__aeSave?.())); await p.waitForTimeout(4000)
    const savedCount = () => f.evaluate(async () => (await window.__aeLassoSelect?.([[0,0]]) , document.querySelectorAll('.pdf-scroll .pdf-draw-layer [data-ae-id]').length))
    console.log('session strokes after save', await savedCount())
    await f.locator('.ae-rb-lasso:visible').first().click().catch(() => {}); await p.waitForTimeout(200)
    if (!(await f.evaluate(() => document.querySelector('.ae-rb-lasso')?.classList.contains('active')))) await f.locator('.ae-rb-lasso:visible').first().click()
    const pg = await f.evaluate(() => { const r = document.querySelector('.pdf-scroll .pdf-page').getBoundingClientRect(); return [r.left, r.top, r.width, Math.min(r.height, innerHeight - r.top - 4)] })
    const big2 = []; for (let k = 0; k <= 40; k++) { const a = k / 40 * Math.PI * 2; big2.push([pg[0] + pg[2] / 2 + pg[2] * 0.49 * Math.cos(a), pg[1] + pg[3] / 2 + pg[3] * 0.49 * Math.sin(a)]) }
    await ev(big2); await p.waitForTimeout(1200)
    console.log('saved selection:', await f.evaluate(() => document.querySelector('.ae-pick-ask')?.innerText.replace(/\s+/g, ' ')))
    const rh2 = await f.evaluate(() => { const r = document.querySelector('.ae-ls-rot')?.getBoundingClientRect(), b = document.querySelector('.ae-lasso-box')?.getBoundingClientRect(); return r && [r.left + 12, r.top + 12, b.left + b.width / 2, b.top + b.height / 2] })
    if (rh2) { await f.evaluate(([x, y, cx, cy]) => { const box = document.querySelector('.ae-lasso-box'), hd = document.querySelector('.ae-ls-rot'); const e = (el, t, xx, yy) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 13, pointerType: 'pen', clientX: xx, clientY: yy, buttons: 1 })); const d = cy - y; e(hd, 'pointerdown', x, y); e(box, 'pointermove', cx - d, cy); e(box, 'pointerup', cx - d, cy) }, rh2); await p.waitForTimeout(1500) }
    console.log('saved ones turned, now in session:', await f.evaluate(() => document.querySelectorAll('.pdf-scroll .pdf-draw-layer [data-ae-id]').length))
    console.log('save2', await f.evaluate(() => window.__aeSave?.())); await p.waitForTimeout(4000)
    await p.screenshot({ path: 'lasso3.png' })
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
