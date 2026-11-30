const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true })
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 90; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page canvas, .pdf-page img').length > 0).catch(() => false)) break }
    await p.waitForTimeout(3000)
    for (let k = 0; k < 6; k++) {
      await f.evaluate(() => { const s = document.querySelector('.pdf-scroll'); s.scrollTop += s.clientHeight })
      await p.waitForTimeout(2500)
      console.log('step', k, await f.evaluate(() => { const s = document.querySelector('.pdf-scroll'), sr = s.getBoundingClientRect(); const vis = [...document.querySelectorAll('.pdf-page')].filter(e => { const r = e.getBoundingClientRect(); return r.bottom > sr.top && r.top < sr.bottom }); return vis.map(e => e.dataset.page + ':' + ([...e.querySelector('.pdf-page-content').children].map(c => c.tagName + (c.className ? '.' + c.className : '') + (c.width !== undefined ? '(' + c.width + ')' : '')).join(','))).join(' | ') }))
    }
    await p.screenshot({ path: 'flip.png' })
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
