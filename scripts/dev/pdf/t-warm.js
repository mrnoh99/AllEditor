const { chromium } = require('playwright'); const { spawn } = require('child_process'); const fs = require('fs')
;(async () => {
  const D = 'bigw', file = '큰자료.pdf'
  const orig = fs.statSync(D + '/PDF/' + file).size
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true }); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 90; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f) await f.locator('button:visible', { hasText: /^버리기$/ }).click({ timeout: 200 }).catch(() => {}); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page img, .pdf-page canvas').length > 0).catch(() => false)) break }
    if (await f.locator('.autosave-toggle.on').count()) { await f.locator('.autosave-toggle').click(); await p.waitForTimeout(300) }
    await p.waitForTimeout(12000)
    await f.locator('.ae-rb-pen:visible').first().click(); await p.waitForTimeout(400)
    await f.evaluate(async () => { const r = document.querySelector('.pdf-page').getBoundingClientRect(); const x = r.left + 200, y = r.top + 200
      const ev = (t, xx, yy) => document.elementFromPoint(xx, yy).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 3, pointerType: 'pen', clientX: xx, clientY: yy, buttons: t === 'pointerup' ? 0 : 1 }))
      ev('pointerdown', x, y); for (let k = 1; k < 20; k++) { ev('pointermove', x + k * 5, y + Math.sin(k) * 9); await new Promise(z => setTimeout(z, 10)) } ev('pointerup', x + 100, y) })
    await p.waitForTimeout(300)
    await f.evaluate(() => window.__aeSave?.()); await p.waitForTimeout(8000)
    const all = [...p.frames()].map(fr => fr)
    const notes = await f.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.includes('diag')) return JSON.parse(localStorage.getItem(k)).map(x => x.msg).filter(m => /저장/.test(m)); return [] })
    console.log(notes.slice(-4).join('\n'))
    console.log('file grew by', fs.statSync(D + '/PDF/' + file).size - orig)
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
