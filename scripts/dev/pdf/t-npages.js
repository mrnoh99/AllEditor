const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), 'bigw'], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true, deviceScaleFactor: 2 })
  await ctx.addInitScript(() => { window.webkit = { messageHandlers: { aePages: { postMessage: (m) => { (window.top.__pagesLog ||= []).push(JSON.parse(JSON.stringify(m))) } }, aeInk: { postMessage: () => {} } } } })
  const p = await ctx.newPage(); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: '큰자료.pdf' }).first().locator('button.file').click()
    let f; for (let i = 0; i < 90; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f) await f.locator('button:visible', { hasText: /^버리기$/ }).click({ timeout: 200 }).catch(() => {}); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page img, .pdf-page canvas').length > 0).catch(() => false)) break }
    await p.waitForTimeout(3000)
    const log = () => p.evaluate(() => window.__pagesLog ?? [])
    let L = await log(); const last = L[L.length - 1]
    console.log('messages', L.length, 'last:', JSON.stringify(last).slice(0, 300))
    // coordinates: page in top-window px = scroller rect + (content y - scrollTop)
    const chk = await f.evaluate((m) => { const sc = document.querySelector('.pdf-scroll'); const fe = window.frameElement.getBoundingClientRect(); return m.pages.slice(0, 2).map(([i, x, y, w, h]) => { const r = document.querySelector(`.pdf-page[data-page="${i}"]`).getBoundingClientRect(); return [i, Math.round(fe.left + r.left), Math.round(m.sc[0] + x - sc.scrollLeft), Math.round(fe.top + r.top), Math.round(m.sc[1] + y - sc.scrollTop)] }) }, last)
    console.log('page top-left actual vs from message [i, x, x\', y, y\']:', JSON.stringify(chk))
    // the app answers: it draws them
    await f.evaluate(() => window.postMessage({ type: 'ae-pages', mode: 'embed', reason: '' }, '*')); await p.waitForTimeout(500)
    console.log('web pictures hidden:', await f.evaluate(() => [...document.querySelectorAll('.pdf-page.ae-nshown')].map(pe => pe.dataset.page + ':' + getComputedStyle(pe.querySelector('.pdf-page-content > img, .pdf-page-content > canvas') ?? pe).visibility + '/' + getComputedStyle(pe).backgroundColor).join(' ')))
    // stage 3: pages coming into view while the app draws: no picture made by the web, the text layer kept
    await f.evaluate(() => { document.querySelector('.pdf-scroll').scrollTop += 2200 }); await p.waitForTimeout(2500)
    console.log('stage 3, pages in view:', await f.evaluate(() => [...document.querySelectorAll('.pdf-page')].filter(pe => { const r = pe.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }).map(pe => { const h = pe.querySelector('.pdf-page-content'); return pe.dataset.page + ':skip=' + h.dataset.aeSkipped + ' pics=' + h.querySelectorAll(':scope > img, :scope > canvas').length + ' text=' + !!h.querySelector('.textLayer') }).join(' | ')))
    // a pinch: the app is told the zoom with the fingers, the pages are sent again once laid out at the new zoom
    const n1 = (await log()).length
    await f.evaluate(async () => {
      const sc = document.querySelector('.pdf-scroll'), r = sc.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
      const t = (id, x, y) => new Touch({ identifier: id, target: sc, clientX: x, clientY: y })
      const fire = (type, d) => { const a = [t(1, cx - d, cy), t(2, cx + d, cy)]; sc.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : a, targetTouches: type === 'touchend' ? [] : a, changedTouches: a })) }
      fire('touchstart', 50); for (let d = 55; d <= 100; d += 5) { fire('touchmove', d); await new Promise(z => setTimeout(z, 16)) } fire('touchend', 100)
    })
    await p.waitForTimeout(2500)
    const L2 = (await log()).slice(n1)
    console.log('during pinch: pinch messages', L2.filter(m => m.pinch).length, 'last k', L2.filter(m => m.pinch).pop()?.pinch?.[0]?.toFixed(2), '| page messages after:', L2.filter(m => m.pages).length, 'first page size', L2.filter(m => m.pages).pop()?.pages?.[0]?.slice(3).map(Math.round).join('x'))
    // a small scroll within the listed range: no message
    const n0 = (await log()).length
    await f.evaluate(() => { document.querySelector('.pdf-scroll').scrollTop += 60 }); await p.waitForTimeout(400)
    console.log('messages for a 60px scroll:', (await log()).length - n0)
    await f.evaluate(() => { document.querySelector('.pdf-scroll').scrollTop += 3000 }); await p.waitForTimeout(600)
    L = await log(); console.log('after a long scroll, pages listed:', L[L.length - 1].pages.map(q => q[0]).join(','))
    // zoom: re-laid at the new size
    await f.evaluate(() => window.__aeZoomTo?.(2, 400, 400)); await p.waitForTimeout(1500)
    L = await log(); console.log('after zoom, first page size:', L[L.length - 1].pages[0]?.slice(3).map(Math.round).join('x'), 'moving', L[L.length - 1].moving)
    // the app says it cannot: the web draws again
    await f.evaluate(() => window.postMessage({ type: 'ae-pages', mode: 'none', reason: 'no native scroll view' }, '*')); await p.waitForTimeout(400)
    console.log('after none: hidden pages', await f.evaluate(() => document.querySelectorAll('.pdf-page.ae-nshown').length), 'class', await f.evaluate(() => document.documentElement.classList.contains('ae-native-pages')))
    await p.waitForTimeout(3000)
    console.log('after none, pages in view drawn by the web again:', await f.evaluate(() => [...document.querySelectorAll('.pdf-page')].filter(pe => { const r = pe.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }).map(pe => pe.dataset.page + ':' + pe.querySelectorAll('.pdf-page-content > img, .pdf-page-content > canvas').length).join(' ')))
    const diag = await f.evaluate(() => JSON.parse(localStorage.getItem('alleditor.diag') || '[]').map(x => x.msg).filter(m => m.includes('기기 페이지')))
    console.log('diag:', diag.slice(-3).join(' | '))
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
