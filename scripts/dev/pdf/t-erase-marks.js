// 밑줄 · 물결 밑줄 · 취소선 made with the Pencil over text, then rubbed out with the eraser (before and after a save)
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
    await p.waitForTimeout(2000)
    if (await f.locator('.autosave-toggle.on').count()) { await f.locator('.autosave-toggle').click(); await p.waitForTimeout(300) }
    const text = await f.evaluate(() => { const s = [...document.querySelectorAll('.textLayer span')].find(x => x.textContent.includes('Hello')); const r = s.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })
    const stroke = (y, type = 'pen') => f.evaluate(async ([t, y]) => {
      const ev = (ty, x) => { const el = document.elementFromPoint(x, y); el.dispatchEvent(new PointerEvent(ty, { bubbles: true, cancelable: true, pointerId: 6, pointerType: 'pen', isPrimary: true, clientX: x, clientY: y, pressure: .5, buttons: ty === 'pointerup' ? 0 : 1 })) }
      ev('pointerdown', t[0] + 2); for (let x = t[0] + 2; x <= t[2] - 2; x += 6) { ev('pointermove', x); await new Promise(z => setTimeout(z, 8)) } ev('pointerup', t[2] - 2)
    }, [text, y])
    const marks = () => f.evaluate(() => document.querySelectorAll('.pdf-scroll .pdf-markup').length)
    for (const kind of ['underline', 'squiggly', 'strikeout']) {
      await f.evaluate((k) => document.querySelector(`[data-ae-mark="${k}"]`)?.click(), kind); await p.waitForTimeout(300)
      await stroke((text[1] + text[3]) / 2); await p.waitForTimeout(800)
      console.log(kind, 'made, marks on page:', await marks())
      await f.locator('.ae-rb-eraser:visible').first().click(); await p.waitForTimeout(300)
      await stroke(kind === 'strikeout' ? (text[1] + text[3]) / 2 : text[3] - 2); await p.waitForTimeout(1200)
      const ask = await f.evaluate(() => document.querySelector('.ae-pick-ask')?.innerText.replace(/\s+/g, ' '))
      await f.locator('.ae-pick-ask button.yes').click().catch(() => {}); await p.waitForTimeout(800)
      console.log(kind, 'eraser asked:', ask, '→ marks after 지우기:', await marks())
      await f.locator('.ae-rb-eraser:visible').first().click(); await p.waitForTimeout(300)
    }
    // saved marks
    await f.evaluate((k) => document.querySelector(`[data-ae-mark="underline"]`)?.click()); await p.waitForTimeout(300)
    await stroke((text[1] + text[3]) / 2); await p.waitForTimeout(800)
    await f.evaluate(() => window.__aeSave?.()); await p.waitForTimeout(4000)
    const count = () => require('child_process').execFileSync('python3', ['-c', `import pypdf;r=pypdf.PdfReader('${D}/PDF/${file}');a=r.pages[0].get('/Annots') or [];print(sum(1 for x in a if x.get_object()['/Subtype'] in ('/Underline','/Squiggly','/StrikeOut')))`]).toString().trim()
    const savedBefore = count()
    await f.locator('.ae-rb-eraser:visible').first().click(); await p.waitForTimeout(300)
    await stroke(text[3] - 2); await p.waitForTimeout(1200)
    console.log('saved mark, eraser asked:', await f.evaluate(() => document.querySelector('.ae-pick-ask')?.innerText.replace(/\s+/g, ' ')))
    await f.locator('.ae-pick-ask button.yes').click().catch(() => {}); await p.waitForTimeout(800)
    await f.evaluate(() => window.__aeSave?.()); await p.waitForTimeout(4000)
    console.log('text marks in the file: before rubbing', savedBefore, '→ after rubbing + save:', count())
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
