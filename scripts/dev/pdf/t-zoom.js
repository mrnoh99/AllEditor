const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true }); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 60; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f) await f.locator('button:visible', { hasText: /^버리기$/ }).click({ timeout: 200 }).catch(() => {}); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page canvas, .pdf-page img').length > 0).catch(() => false)) break }
    await p.waitForTimeout(1500)
    if (await f.locator('.autosave-toggle.on').count()) { await f.locator('.autosave-toggle').click(); await p.waitForTimeout(300) }
    // color ring moves at once
    await f.locator('.ae-rb-pen:visible').first().click(); await p.waitForTimeout(300)
    const cols = f.locator('.ae-rb-quick .ae-q-color:visible')
    if (await cols.count() > 2) { await cols.nth(2).click(); console.log('ring on clicked color at once:', await cols.nth(2).evaluate(x => x.classList.contains('active'))) }
    await f.locator('.ae-rb-zoom:visible').first().click(); await p.waitForTimeout(600)
    const geo = () => f.evaluate(() => { const r = (s) => { const x = document.querySelector(s).getBoundingClientRect(); return { l: x.left, t: x.top, w: x.width, h: x.height } }; return { box: r('.ae-zoom-box'), pad: r('.ae-zoom-pad') } })
    let g = await geo(); console.log('aspect box', (g.box.w / g.box.h).toFixed(3), 'pad', (g.pad.w / g.pad.h).toFixed(3))
    const write = (fx0, fx1, fy) => f.evaluate(async ([fx0, fx1, fy]) => {
      const pad = document.querySelector('.ae-zoom-pad'), r = pad.getBoundingClientRect()
      const ev = (t, x, y) => pad.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 5, pointerType: 'pen', clientX: r.left + x * r.width, clientY: r.top + y * r.height, pressure: .5, buttons: t === 'pointerup' ? 0 : 1 }))
      ev('pointerdown', fx0, fy); for (let k = 1; k <= 12; k++) { ev('pointermove', fx0 + (fx1 - fx0) * k / 12, fy); await new Promise(q => requestAnimationFrame(q)) } ev('pointerup', fx1, fy)
    }, [fx0, fx1, fy])
    // bigger box with the corner
    const grip = await f.evaluate(() => { const x = document.querySelector('.ae-zoom-grip').getBoundingClientRect(); return [x.left + x.width / 2, x.top + x.height / 2] })
    await p.mouse.move(grip[0] + 8, grip[1] + 120); // frame offset is 0? fallback to dispatch
    await f.evaluate(([x, y]) => { const box = document.querySelector('.ae-zoom-box'), gr = document.querySelector('.ae-zoom-grip')
      const ev = (t, el, xx, yy) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'touch', clientX: xx, clientY: yy, buttons: 1 }))
      ev('pointerdown', gr, x, y); ev('pointermove', box, x + 60, y + 40); ev('pointerup', box, x + 60, y + 40) }, grip)
    await p.waitForTimeout(300); const g2 = await geo(); console.log('after corner drag box', Math.round(g.box.w), 'x', Math.round(g.box.h), '->', Math.round(g2.box.w), 'x', Math.round(g2.box.h), 'pad h', Math.round(g.pad.h), '->', Math.round(g2.pad.h))
    await f.locator('.ae-zoom-bar button[aria-label="더 확대"]').click(); await p.waitForTimeout(300)
    g = await geo(); console.log('after +: box', Math.round(g.box.w), 'x', Math.round(g.box.h), 'aspect box', (g.box.w / g.box.h).toFixed(3), 'pad', (g.pad.w / g.pad.h).toFixed(3))
    await write(0.2, 0.6, 0.5); await p.waitForTimeout(300); console.log('box above pad:', await f.evaluate(() => document.querySelector('.ae-zoom-box').getBoundingClientRect().bottom <= document.querySelector('.ae-zoom-panel').getBoundingClientRect().top))
    await p.screenshot({ path: 'zoom-fix.png' })
    await f.locator('.ae-zoom-bar button[aria-label="확대 쓰기 닫기"]').click(); await p.waitForTimeout(1500)
    const st = await f.evaluate(() => { const els = [...document.querySelectorAll('.pdf-draw-layer [data-ae-id]')]; const x = els[els.length - 1]?.getBoundingClientRect(); return x && { l: x.left, t: x.top, w: x.width, h: x.height } })
    console.log('expected x', Math.round(g.box.l + 0.2 * g.box.w), '-', Math.round(g.box.l + 0.6 * g.box.w), 'y', Math.round(g.box.t + 0.5 * g.box.h))
    console.log('stroke    x', st && Math.round(st.l), '-', st && Math.round(st.l + st.w), 'y', st && Math.round(st.t + st.h / 2))
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
