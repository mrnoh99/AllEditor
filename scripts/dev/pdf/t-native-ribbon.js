// HANDOFF-PDF §9 stage 1: the PDF tab on the iPad keeps the 이음오피스 ribbon, the writing screen sits under it, and the
// ribbon's mapped buttons go to the screen as {action:'cmd', cmd, ...} (a stub webkit handler logs them) instead of
// running in the hidden web editor. The screen's state ({type:'ae-native-pdf', action:'state'}) is painted on the ribbon.
//   node t-native-ribbon.js <folder with PDFs> <file.pdf>
const { chromium } = require('playwright'); const { spawn } = require('child_process')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1194, height: 834 }, locale: 'ko-KR', hasTouch: true })
  await ctx.addInitScript(() => { const log = (m) => { (window.top.__hostLog ||= []).push(JSON.parse(JSON.stringify(m))) }; window.webkit = { messageHandlers: { aeNativePdf: { postMessage: log }, aePages: { postMessage: () => {} }, aeInk: { postMessage: () => {} } } } })
  const p = await ctx.newPage(); p.on('dialog', d => d.accept())
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++ }
  try {
    await p.goto('http://localhost:8766/index.html'); await p.evaluate(() => { localStorage.setItem('alleditor.guideSeen', '1'); localStorage.removeItem('alleditor.tabs') }); await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(3000)
    await p.locator('#homePane .row', { hasText: file }).first().locator('button.file').click()
    let f; for (let i = 0; i < 40; i++) { await p.waitForTimeout(500); f = p.frames().find(x => x.url().includes('/pdf/index.html')); if (f) await f.locator('button:visible', { hasText: /^버리기$/ }).click({ timeout: 200 }).catch(() => {}); if (f && await f.evaluate(() => !!document.querySelector('.app-main')).catch(() => false)) break }
    await p.waitForTimeout(3000)
    const log = () => p.evaluate(() => window.__hostLog ?? [])
    const cmds = async () => (await log()).filter(m => m.action === 'cmd')
    const last = async () => (await log()).filter(m => m.action === 'place').pop()
    ok(await f.evaluate(() => document.documentElement.classList.contains('ae-native-host')), 'hosted')
    ok((await log()).some(m => m.action === 'ribbon' && m.on === true), 'ribbon announced to Swift')
    const geo = await f.evaluate(() => { const r = document.querySelector('.ribbon')?.getBoundingClientRect(); const m = document.querySelector('.app-main')?.getBoundingClientRect(); const c = document.querySelector('.app-content'); return { ribbon: r && [Math.round(r.top), Math.round(r.bottom), getComputedStyle(document.querySelector('.ribbon')).display], main: m && [Math.round(m.top), Math.round(m.bottom)], content: c && getComputedStyle(c).display } })
    console.log('geometry', JSON.stringify(geo))
    ok(geo.ribbon && geo.ribbon[2] !== 'none' && geo.ribbon[1] > geo.ribbon[0], 'ribbon visible')
    ok(geo.content === 'none', 'web pages hidden')
    const pl = await last(); console.log('place', JSON.stringify(pl))
    const [fx, fy] = await f.evaluate(() => { const fe = window.frameElement; const r = fe?.getBoundingClientRect(); return [r?.left ?? 0, r?.top ?? 0] })
    ok(pl && Math.abs(pl.rect[1] - (fy + geo.main[0])) <= 2, 'screen starts under the ribbon (rect.top = .app-main top)')
    // open the annotate tab so the pen / eraser / marks show; the pen strip is always on
    await f.locator('button.ribbon-tab', { hasText: /^주석$/ }).first().click().catch(() => {}); await p.waitForTimeout(800)
    // (el.click(): a ribbon button scrolled out of the visible ribbon is still clicked)
    const click = async (sel, nth = 0) => { const n = await f.locator(sel).count(); if (!n) return false; await f.locator(sel).nth(nth).evaluate((e) => e.click()); await p.waitForTimeout(250); return true }
    const expect = async (sel, cmd, extra) => {
      const before = (await cmds()).length
      const found = await click(sel)
      const c = (await cmds()).slice(before)[0]
      ok(found && c && c.cmd === cmd && (!extra || Object.entries(extra).every(([k, v]) => JSON.stringify(c[k]) === JSON.stringify(v))), `${sel} → ${cmd}${extra ? ' ' + JSON.stringify(extra) : ''} ${found ? '' : '(button missing)'} ${c ? JSON.stringify(c) : ''}`)
    }
    await expect('.ae-rb-pen', 'tool', { tool: 'pen' })
    await expect('.ae-rb-eraser:not(.ae-rb-caret)', 'tool', { tool: 'eraser' })
    await expect('.ae-rb-lasso', 'tool', { tool: 'lasso' })
    await expect('.ae-rb-stop', 'stop')
    await expect('.ae-q-width[data-w="4"]', 'width', { w: 4 })
    await expect('.ae-q-color', 'color')
    await expect('.rb-highlight-main', 'mark', { kind: 'highlight' })
    await expect('[data-ae-mark="underline"]', 'mark', { kind: 'underline' })
    await expect('[data-ae-mark="squiggly"]', 'mark', { kind: 'squiggly' })
    await expect('[data-ae-mark="strikeout"]', 'mark', { kind: 'strikeout' })
    // 텍스트 넣기 is on the edit tab
    await f.locator('button.ribbon-tab', { hasText: /^편집$/ }).first().click().catch(() => {}); await p.waitForTimeout(600)
    await expect('[data-ae-cmd="text"]', 'text')
    await f.locator('button.ribbon-tab', { hasText: /^주석$/ }).first().click().catch(() => {}); await p.waitForTimeout(600)
    await expect('.ribbon-tabs > .qa-btn >> nth=0', 'save')
    await expect('.ribbon-tabs > .qa-btn >> nth=1', 'undo')
    await expect('.ribbon-tabs > .qa-btn >> nth=2', 'redo')
    // stage 2: page and view tabs, told by the editor's own labels (__aeT)
    const byKey = async (tab, key, cmd, extra) => {
      await f.locator('button.ribbon-tab', { hasText: new RegExp('^' + tab + '$') }).first().click().catch(() => {}); await p.waitForTimeout(700)
      const label = await f.evaluate((k) => window.__aeT?.(k), key)
      const before = (await cmds()).length
      const sel = (k) => f.locator('.ribbon-body button', { hasText: label }).or(f.locator(`.ribbon-body button[data-tip^="${label}"]`))
      const n = await sel().count()
      if (n) await sel().first().evaluate((e) => e.click())
      await p.waitForTimeout(250)
      const c = (await cmds()).slice(before)[0]
      ok(n > 0 && c && c.cmd === cmd && (!extra || Object.entries(extra).every(([k, v]) => JSON.stringify(c[k]) === JSON.stringify(v))), `[${tab}] ${key} "${label}" → ${cmd}${extra ? ' ' + JSON.stringify(extra) : ''} ${n ? '' : '(button missing)'} ${c ? JSON.stringify(c) : ''}`)
    }
    ok(!!(await f.evaluate(() => typeof window.__aeT === 'function')), '__aeT exposed by the editor')
    await byKey('페이지', 'rotateLeft', 'rotate', { deg: -90 })
    await byKey('페이지', 'rotateRight', 'rotate', { deg: 90 })
    await byKey('페이지', 'deletePage', 'deletePage')
    await byKey('페이지', 'insertBlankPage', 'addPage')
    await byKey('페이지', 'insertPdf', 'importPdf')
    await byKey('주석', 'sign', 'sign')
    // the screen's own menus put on the ribbon (native-host.ts NATIVE_BUTTONS)
    const byCmd = async (tab, cmd) => {
      // (clicking the tab on show would fold the ribbon)
      const cur = await f.evaluate(() => (document.querySelector('.ribbon-tabs .ribbon-tab.active')?.textContent ?? '').trim())
      if (cur !== tab) { await f.locator('button.ribbon-tab', { hasText: new RegExp('^' + tab + '$') }).first().click().catch(() => {}); await p.waitForTimeout(900) }
      const before = (await cmds()).length
      const n = await f.locator(`.ribbon-body [data-ae-cmd="${cmd}"]`).count()
      if (n) await f.locator(`.ribbon-body [data-ae-cmd="${cmd}"]`).first().evaluate((e) => e.click())
      await p.waitForTimeout(250)
      const c = (await cmds()).slice(before)[0]
      ok(n > 0 && c && c.cmd === cmd, `[${tab}] injected ${cmd} → ${cmd} ${n ? '' : '(button missing)'} ${c ? JSON.stringify(c) : ''}`)
    }
    await byCmd('주석', 'select')
    await byCmd('페이지', 'organize'); await byCmd('페이지', 'dupPage'); await byCmd('페이지', 'goto')
    await byCmd('보기', 'direction'); await byCmd('보기', 'pencilOnly')
    await f.locator('button.ribbon-tab', { hasText: /^홈$/ }).first().click().catch(() => {}); await p.waitForTimeout(700)
    ok((await f.locator('.ribbon-body .ae-rb-native').count()) === 0, 'no injected group on the 홈 tab')
    await byKey('보기', 'thumbs', 'thumbs')
    await byKey('보기', 'outline', 'outline')
    await byKey('보기', 'zoomIn', 'zoom', { by: 1 })
    await byKey('보기', 'zoomOut', 'zoom', { by: -1 })
    await byKey('보기', 'fitWidth', 'fit', { mode: 'width' })
    await byKey('보기', 'fitPage', 'fit', { mode: 'page' })
    await byKey('보기', 'search', 'find')
    // the page buttons were disabled by the hidden editor's state: enabled by the host
    await f.locator('button.ribbon-tab', { hasText: /^페이지$/ }).first().click().catch(() => {}); await p.waitForTimeout(700)
    ok(await f.evaluate(() => { const l = window.__aeT('deletePage'); const b = [...document.querySelectorAll('.ribbon-body button')].find((x) => (x.textContent || '').trim() === l); return !!b && !b.disabled }), 'page buttons are enabled while hosted')
    // the web editor did not run any of them: no web pen layer armed
    ok(!(await f.evaluate(() => document.documentElement.classList.contains('ae-ink-armed') || !!document.querySelector('.ae-pen-layer.on'))), 'the hidden web pen was not armed')
    // state from Swift paints the ribbon (the pen buttons are on the 홈 tab)
    await f.locator('button.ribbon-tab', { hasText: /^홈$/ }).first().click().catch(() => {}); await p.waitForTimeout(800)
    await f.evaluate(() => window.postMessage({ type: 'ae-native-pdf', action: 'state', id: window.__aeDocPath(), tool: 'eraser', writing: true, color: [0.16, 0.42, 1], width: 4, page: 2, pages: 5, canUndo: true, canRedo: false, dirty: true }, '*')); await p.waitForTimeout(300)
    ok(await f.evaluate(() => document.querySelector('.ae-rb-eraser')?.classList.contains('active') === true && !document.querySelector('.ae-rb-pen')?.classList.contains('active')), 'state: eraser shown as active, pen not')
    const rgb0 = await f.evaluate(() => String(document.querySelector('.ae-q-color')?.dataset.rgb ?? '0,0,0').split(',').map(Number))
    await f.evaluate((rgb) => window.postMessage({ type: 'ae-native-pdf', action: 'state', id: window.__aeDocPath(), tool: 'pen', writing: true, color: rgb, width: 4, page: 2, pages: 5 }, '*'), rgb0); await p.waitForTimeout(300)
    ok(await f.evaluate(() => [...document.querySelectorAll('.ae-q-width.active')].map(e => e.dataset.w).join() === '4'), 'state: width 4 active')
    ok(await f.evaluate(() => document.querySelectorAll('.ae-q-color.active').length === 1), 'state: one color active')
    // stage 3: a command only the web engine can do: flush the screen first, the editor reads the file, then the click runs
    await f.evaluate(() => { window.__t3 = { reload: 0, clicks: [], save: 0 }; let r = window.__aeReloadDoc, sv = window.__aeSaveDoc /* the editor re-assigns both on every render: count through accessors */; Object.defineProperty(window, '__aeReloadDoc', { configurable: true, get: () => async () => { window.__t3.reload++; return r?.() }, set: (v) => { r = v } }); Object.defineProperty(window, '__aeSaveDoc', { configurable: true, get: () => async (a) => { window.__t3.save++; return sv?.(a) }, set: (v) => { sv = v } })
      window.addEventListener('click', (e) => { if (e.target.closest?.('.ribbon-body button') && !e.isTrusted) window.__t3.clicks.push(e.target.closest('button').textContent.trim().slice(0, 12)) }, true) })
    await f.evaluate(() => window.postMessage({ type: 'ae-native-pdf', action: 'saved', id: window.__aeDocPath(), size: 123 }, '*')) // the screen saved: the editor's copy is stale
    await f.locator('button.ribbon-tab', { hasText: /^홈$/ }).first().click().catch(() => {}); await p.waitForTimeout(600)
    const nflush0 = (await log()).filter(m => m.action === 'flush').length
    await f.locator('.ribbon-body button', { hasText: 'AI 요약' }).first().evaluate((e) => e.click()); await p.waitForTimeout(500)
    ok((await log()).filter(m => m.action === 'flush').length === nflush0 + 1, 'unmapped AI 요약: the screen is asked to flush first')
    ok(await f.evaluate(() => window.__t3.clicks.length === 0), 'the web click has not run before the screen answered')
    await f.evaluate(() => window.postMessage({ type: 'ae-native-pdf', action: 'flushed', id: window.__aeDocPath(), ok: true }, '*')); await p.waitForTimeout(1500)
    const t3 = await f.evaluate(() => window.__t3)
    ok(t3.reload === 1, 'the editor re-read the file (stale after the screen saved): ' + JSON.stringify(t3))
    ok(t3.clicks.length === 1 && /AI 요약/.test(t3.clicks[0]), 'then the click ran in the web editor')
    await f.waitForTimeout(3200)
    ok(await f.evaluate(() => window.__t3.save >= 1), 'afterwards the editor saves what the command changed')
    // a failed flush: the command does not run
    const c0 = t3.clicks.length
    await f.locator('.ribbon-body button', { hasText: 'AI 핵심 요점' }).first().evaluate((e) => e.click()); await p.waitForTimeout(300)
    await f.evaluate(() => window.postMessage({ type: 'ae-native-pdf', action: 'flushed', id: window.__aeDocPath(), ok: false }, '*')); await p.waitForTimeout(800)
    ok(await f.evaluate((n) => window.__t3.clicks.length === n, c0), 'flush failed → the command is not run')
    // an unmapped button (AI / convert / anything else) is left to the web editor
    const n0 = (await cmds()).length
    await f.locator('button.ribbon-tab').first().click().catch(() => {}); await p.waitForTimeout(300)
    ok((await cmds()).length === n0, 'ribbon tab buttons are not mapped (the web editor handles them)')
  } finally { console.log('errors', errs); await b.close(); mock.kill(); console.log(fail ? `${fail} FAILED` : 'ALL PASSED'); process.exitCode = fail ? 1 : 0 }
})()
