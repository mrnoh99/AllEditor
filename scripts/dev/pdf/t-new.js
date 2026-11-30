const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true }); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 60; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page canvas').length > 0).catch(() => false)) break }
    await p.waitForTimeout(1500)
    if (await f.locator('.autosave-toggle.on').count()) { await f.locator('.autosave-toggle').click(); await p.waitForTimeout(300) }
    await f.locator('.ae-rb-pen:visible').first().click(); await p.waitForTimeout(400)
    // a wobbly rectangle with the Pencil, held still at its end
    const draw = (kind, type, hold) => f.evaluate(async ([kind, type, hold]) => {
      const pg = document.querySelector('.pdf-page'), r = pg.getBoundingClientRect(), cx = r.left + 300, cy = r.top + 110
      let pts = []
      if (kind === 'rect') { const c = [[0, 0], [160, 0], [160, 100], [0, 100], [0, 4]]; for (let i = 0; i < 4; i++) for (let k = 0; k < 20; k++) { const a = c[i], b = c[i + 1], t = k / 20; pts.push([cx + a[0] + (b[0] - a[0]) * t + Math.sin(k) * 2, cy + a[1] + (b[1] - a[1]) * t + Math.cos(k) * 2]) } pts.push([cx + 2, cy + 3]) }
      if (kind === 'circle') for (let k = 0; k <= 60; k++) { const a = k / 60 * Math.PI * 2 * 0.97; pts.push([cx + 80 + 70 * Math.cos(a) + Math.sin(k * 3) * 2, cy + 200 + 50 * Math.sin(a)]) }
      if (kind === 'line') for (let k = 0; k <= 30; k++) pts.push([cx + k * 8, cy + 330 + Math.sin(k) * 3])
      const el = (x, y) => document.elementFromPoint(x, y)
      const ev = (t, x, y) => el(x, y).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 7, pointerType: type, isPrimary: true, clientX: x, clientY: y, pressure: .5, buttons: t === 'pointerup' ? 0 : 1 }))
      ev('pointerdown', ...pts[0])
      for (const q of pts.slice(1)) { ev('pointermove', ...q); await new Promise(z => setTimeout(z, 8)) }
      if (hold) { await new Promise(z => setTimeout(z, 700)); ev('pointermove', pts[pts.length - 1][0] + 1, pts[pts.length - 1][1]) }
      ev('pointerup', ...pts[pts.length - 1])
    }, [kind, type, hold])
    await draw('rect', 'pen', true); await p.waitForTimeout(300)
    await draw('circle', 'pen', true); await p.waitForTimeout(300)
    await draw('line', 'pen', false); await p.waitForTimeout(300)
    await f.evaluate(() => window.__aeFlushInk?.()); await p.waitForTimeout(1500)
    console.log('pen strokes (points each):', await f.evaluate(() => [...document.querySelectorAll('.pdf-draw-layer [data-ae-id]')].map(g => { const pl = g.querySelector('polyline, path'); return pl?.getAttribute('points')?.trim().split(/\s+/).length ?? (pl?.getAttribute('d')?.match(/[ML]/g)?.length) }).join(', ')))
    await p.screenshot({ path: 'shapes.png' })
    // 텍스트 넣기 on the page itself
    await f.locator('.ae-rb-pen:visible').first().click(); await p.waitForTimeout(300)
    await f.locator('button.rb-big:visible', { hasText: '텍스트 넣기' }).first().click().catch(async () => { await f.locator('.ribbon-tab', { hasText: '홈' }).click(); await f.locator('button.rb-big:visible', { hasText: '텍스트 넣기' }).first().click() })
    await p.waitForTimeout(300)
    console.log('dialog opened instead?', await f.evaluate(() => !!document.querySelector('textarea.pdf-modal-textarea')), 'hint', await f.evaluate(() => document.querySelector('.ae-insert-hint')?.textContent))
    const pt = await f.evaluate(() => { const r = document.querySelector('.pdf-page').getBoundingClientRect(); return [r.left + 120, r.top + 560] })
    await f.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); for (const t of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 4, pointerType: 'pen', clientX: x, clientY: y, buttons: t === 'pointerdown' ? 1 : 0 })) }, pt)
    await p.waitForTimeout(300)
    console.log('box open:', await f.evaluate(() => !!document.querySelector('.ae-text-edit textarea')), 'focused:', await f.evaluate(() => document.activeElement?.closest?.('.ae-text-edit') != null))
    await f.locator('.ae-text-edit textarea').type('바로 쓴 글'); await p.waitForTimeout(200)
    await f.locator('.ae-text-done').click(); await p.waitForTimeout(1500)
    console.log('text put in at', pt.map(Math.round), await f.evaluate(() => { const n = [...document.querySelectorAll('.pdf-page *')].find(e => e.children.length === 0 && e.textContent.includes('바로 쓴 글') && !e.closest('.ae-text-edit')); const r = n?.getBoundingClientRect(); return r && [Math.round(r.left), Math.round(r.top)] }))
    await p.screenshot({ path: 'textplace.png' })
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
