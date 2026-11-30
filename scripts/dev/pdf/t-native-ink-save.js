// the writing screen's quick save (pdf-append.ts __aeAppendInk, called from the home page): a page's Ink annotations
// are replaced by the strokes sent, appended at the end of the file (mock office endpoints)
const { chromium } = require('playwright'); const { spawn } = require('child_process'); const fs = require('fs')
;(async () => {
  const [D, file] = process.argv.slice(2)
  const f = `${D}/PDF/${file}`
  const count = () => require('child_process').execFileSync('python3', ['-c', `import pypdf;r=pypdf.PdfReader('${f}');a=r.pages[0].get('/Annots') or [];print(sum(1 for x in a if x.get_object()['/Subtype']=='/Ink'))`]).toString().trim()
  const before = count(), size0 = fs.statSync(f).size
  const mock = spawn(process.execPath, [require('path').join(__dirname, '..', 'mock-office.js'), D], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500))
  const b = await chromium.launch(); const p = await b.newPage()
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)))
  try {
    await p.goto('http://localhost:8766/index.html'); await p.waitForTimeout(2500)
    const strokes = [0, 1, 2].map(k => ({ pts: Array.from({ length: 20 }, (_, i) => i % 2 ? 600 - k * 30 + Math.sin(i) * 5 : 100 + i * 10), color: [0.1, 0.3, 0.9], width: 2 }))
    strokes.push({ pts: [100, 500, 300, 500], color: [1, 0.85, 0.2], width: 14, marker: true })
    const r = await p.evaluate(([file, size, strokes]) => window.__aeAppendInk(`PDF/${file}`, 'documents', size, [{ index: 0, strokes }]), [file, size0, strokes])
    console.log('result', JSON.stringify(r))
    console.log('Ink on page 1: before', before, '→ after', count(), '| file grew', fs.statSync(f).size - size0, 'B')
    require('child_process').execFileSync('pdftoppm', ['-r', '30', '-png', '-singlefile', f, require('path').join(process.cwd(), 'native-ink')])
    console.log('renders ok')
  } finally { console.log('errors', errs); await b.close(); mock.kill() }
})()
