// 확대 쓰기: several strokes written in the pad one after another all stay in the pad (none put into the document
// between them, none missing)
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
    const before = await f.evaluate(() => document.querySelectorAll('.pdf-scroll .pdf-draw-layer [data-ae-id]').length)
    for (let k = 0; k < 4; k++) {
      await f.evaluate(async (k) => {
        const pad = document.querySelector('.ae-zoom-pad'), r = pad.getBoundingClientRect(), x0 = r.left + 40 + k * 120, y = r.top + r.height / 2
        const ev = (t, x, yy) => pad.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 20 + k, pointerType: 'pen', isPrimary: true, clientX: x, clientY: yy, pressure: .5, buttons: t === 'pointerup' ? 0 : 1 }))
        ev('pointerdown', x0, y); for (let j = 1; j <= 10; j++) { ev('pointermove', x0 + j * 8, y + Math.sin(j) * 20); await new Promise(z => setTimeout(z, 8)) } ev('pointerup', x0 + 80, y)
      }, k)
      await p.waitForTimeout(150)
    }
    await p.waitForTimeout(1300) // the pad redraws itself once a second
    const inDoc = await f.evaluate(() => document.querySelectorAll('.pdf-scroll .pdf-draw-layer [data-ae-id]').length) - before
    const inked = await f.evaluate(() => { const c = document.querySelectorAll('.ae-zoom-pad canvas')[1]; const x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; const cols = new Set(); for (let i = 3; i < d.length; i += 4) if (d[i] > 100) cols.add(Math.floor(((i - 3) / 4 % c.width) / (c.width / 10))); return [...cols].sort((a, b) => a - b).join(',') })
    console.log('strokes put into the document while writing:', inDoc, '| tenths of the pad with ink:', inked)
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
