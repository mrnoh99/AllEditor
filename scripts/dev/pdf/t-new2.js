const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, small, big] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true, deviceScaleFactor: 2 }); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  const reqs = []; p.on('request', r => { if (r.url().includes('pageImage')) reqs.push(r.url()) })
  const open = async (file) => {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 90; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f) await f.locator('button:visible', { hasText: /^버리기$/ }).click({ timeout: 200 }).catch(() => {}); if (f && await f.evaluate(() => document.querySelectorAll('.pdf-page canvas, .pdf-page img').length > 0).catch(() => false)) break }
    await p.waitForTimeout(1500); return f
  }
  try {
    let f = await open(small)
    if (await f.locator('.autosave-toggle.on').count()) { await f.locator('.autosave-toggle').click(); await p.waitForTimeout(300) }
    console.log('frame', await f.evaluate(() => document.querySelectorAll('.pdf-page').length + ' ' + document.body.innerText.slice(0, 300).replace(/\s+/g, ' '))); await f.evaluate(() => window.__aeHighlighterClick()); await p.waitForTimeout(400); console.log('hl armed', await f.evaluate(() => !!document.querySelector('.pdf-draw-active')))
    await f.evaluate(async () => {
      const pg = document.querySelector('.pdf-page'), r = pg.getBoundingClientRect(), cx = r.left + 100, cy = r.top + 500
      const pts = []; for (let k = 0; k <= 30; k++) pts.push([cx + k * 10, cy + Math.sin(k / 2) * 6])
      const ev = (t, x, y) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 8, pointerType: 'pen', isPrimary: true, clientX: x, clientY: y, pressure: .5, buttons: t === 'pointerup' ? 0 : 1 }))
      ev('pointerdown', ...pts[0]); for (const q of pts.slice(1)) { ev('pointermove', ...q); await new Promise(z => setTimeout(z, 10)) }
      await new Promise(z => setTimeout(z, 700)); ev('pointerup', ...pts[pts.length - 1])
    })
    await f.evaluate(() => window.__aeFlushInk?.()); await p.waitForTimeout(1500)
    console.log('highlighter stroke points:', await f.evaluate(() => [...document.querySelectorAll('.pdf-draw-layer [data-ae-id]')].map(g => g.querySelector('polyline')?.getAttribute('points')?.trim().split(/\s+/).length).join(', ')))
    // big PDF: small picture first, then sharp; zoomed: a sharp part on screen
    reqs.length = 0
    f = await open(big)
    await p.waitForTimeout(3000)
    console.log('first requests:', reqs.slice(0, 4).map(u => 'w=' + new URL(u).searchParams.get('width') + (new URL(u).searchParams.get('crop') ? ' crop' : '')).join(' '))
    await f.evaluate(() => window.__aeZoomTo?.(3, 400, 400)); await p.waitForTimeout(6000)
    console.log('detail:', await f.evaluate(() => [...document.querySelectorAll('img.ae-page-detail')].map(i => i.naturalWidth + 'x' + i.naturalHeight + ' @' + i.style.left + ',' + i.style.top + ' ' + i.style.width).join(' | ')), 'base', await f.evaluate(() => document.querySelector('img.ae-native-page')?.naturalWidth))
    console.log('alignment (correlation at 0 vs shifted):', await f.evaluate(() => {
      const d = document.querySelector('img.ae-page-detail'), bimg = document.querySelector('img.ae-native-page'); if (!d) return 'none'
      const fx = parseFloat(d.style.left) / 100, fy = parseFloat(d.style.top) / 100, fw = parseFloat(d.style.width) / 100, fh = parseFloat(d.style.height) / 100
      const W = 600, H = Math.round(600 * d.naturalHeight / d.naturalWidth)
      const grab = (img, sx, sy, sw, sh) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(img, sx, sy, sw, sh, 0, 0, W, H); const a = x.getImageData(0, 0, W, H).data; const g = new Float32Array(W * H); for (let i = 0; i < W * H; i++) g[i] = a[i * 4] + a[i * 4 + 1] + a[i * 4 + 2]; return g }
      const A = grab(d, 0, 0, d.naturalWidth, d.naturalHeight)
      const bw = bimg.naturalWidth, bh = bimg.naturalHeight
      const corr = (dx) => { const B = grab(bimg, fx * bw + dx, fy * bh, fw * bw, fh * bh); let ma = 0, mb = 0; for (let i = 0; i < A.length; i++) { ma += A[i]; mb += B[i] } ma /= A.length; mb /= A.length; let n = 0, da = 0, db = 0; for (let i = 0; i < A.length; i++) { n += (A[i] - ma) * (B[i] - mb); da += (A[i] - ma) ** 2; db += (B[i] - mb) ** 2 } return (n / Math.sqrt(da * db)).toFixed(3) }
      return corr(0) + ' vs ' + corr(6)
    }))
    await p.screenshot({ path: 'detail.png' })
    await p.waitForTimeout(8000)
    await f.evaluate(() => window.__aeSave?.()).catch(() => {})
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
