// 확대 쓰기: strokes already put into the document show in the pad (not only the page picture and the stroke being written)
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
    await f.locator('.ae-rb-zoom:visible').first().click(); await p.waitForTimeout(800)
    const box = await f.evaluate(() => { const r = document.querySelector('.ae-zoom-box').getBoundingClientRect(); return [r.left, r.top, r.width, r.height] })
    await f.locator('.ae-zoom-bar button[aria-label="확대 쓰기 닫기"]').click(); await p.waitForTimeout(400)
    // three circles inside where the box will be, with the pen on the page, put into the document
    await f.locator('.ae-rb-pen:visible').first().click(); await p.waitForTimeout(300)
    for (const k of [0.25, 0.5, 0.75]) await f.evaluate(async ([b, k]) => {
      const cx = b[0] + b[2] * k, cy = b[1] + b[3] / 2, r = Math.min(b[3] / 3, 14)
      const ev = (t, x, y) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 8, pointerType: 'pen', isPrimary: true, clientX: x, clientY: y, pressure: .5, buttons: t === 'pointerup' ? 0 : 1 }))
      ev('pointerdown', cx + r, cy); for (let a = 0; a <= 24; a++) { ev('pointermove', cx + r * Math.cos(a / 24 * 6.3), cy + r * Math.sin(a / 24 * 6.3)); await new Promise(z => setTimeout(z, 8)) } ev('pointerup', cx + r, cy)
    }, [box, k])
    await f.evaluate(() => window.__aeFlushInk?.()); await p.waitForTimeout(1500)
    console.log('strokes in the document:', await f.evaluate(() => document.querySelectorAll('.pdf-scroll .pdf-draw-layer [data-ae-id]').length))
    await f.locator('.ae-rb-zoom:visible').first().click(); await p.waitForTimeout(1500)
    // the pad's page layer: blobs of the pen's red where the circles are
    const red = await f.evaluate(() => { const c = document.querySelector('.ae-zoom-pad canvas'); const x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; const cols = new Set(); for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 110 && d[i + 2] < 110) { n++; cols.add(Math.floor((i / 4 % c.width) / (c.width / 12))) } return [n, [...cols].sort((a, b) => a - b).join(',')] })
    console.log('pen-red pixels in the pad:', red[0], 'in twelfths across:', red[1])
    await p.screenshot({ path: require('path').join(process.cwd(), 'zoom-strokes.png') })
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
