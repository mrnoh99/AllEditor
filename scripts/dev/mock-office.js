// Usage: node scripts/dev/mock-office.js <docs-dir>  (port 8766). Stand-in for office:// of the Tauri app (src-tauri/src/office.rs).
// Mimics src-tauri/src/office.rs: static files from office/ + POST /__ae/<plugin>/<method>.
const http = require('http'), fs = require('fs'), path = require('path')
const ROOT = require('path').join(__dirname, '../../office'), DOCS = process.argv[2], SUP = DOCS + '-support'
fs.mkdirSync(DOCS, { recursive: true }); fs.mkdirSync(SUP, { recursive: true })
const log = []
const ai = { selected: 'auto', keys: {}, models: {} } // stand-in for the sealed 이음오피스 AI store
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf' }
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const p = decodeURIComponent(u.pathname)
  res.setHeader('Access-Control-Allow-Origin', '*')
  // documents as raw bytes (office.rs AEFiles/readFileRaw, writeFileRaw): path and dir in the query
  // a page drawn by the device (office.rs AEFiles/pageImage, PDFKit there): poppler here, when installed
  // the writing screen (AllEditorPdfNative.swift): here only accepted, so the tab's hosting can be tested
  if (p === '/__ae/AEFiles/openPdfNative') { log.push('AEFiles.openPdfNative ' + (u.searchParams.get('path') ?? '')); res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end('{"ok":true}'); return }
  if (p === '/__ae/AEFiles/pageImage') {
    const base = u.searchParams.get('dir') === 'support' ? SUP : DOCS, f = path.join(base, u.searchParams.get('path') ?? '')
    const n = Number(u.searchParams.get('page') ?? 0) + 1, w = Math.round(Number(u.searchParams.get('width') ?? 800))
    const crop = (u.searchParams.get('crop') ?? '').split(',').map(Number)
    log.push('AEFiles.pageImage ' + n + (crop.length === 4 ? ' crop' : ''))
    const send = (args) => require('child_process').execFile('pdftoppm', args, { encoding: 'buffer', maxBuffer: 64 << 20 }, (err, out) => {
      if (err || !out.length) { res.writeHead(404); res.end(); return }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'access-control-allow-origin': '*' }); res.end(out)
    })
    if (crop.length !== 4 || crop.some((v) => !Number.isFinite(v))) { send(['-f', String(n), '-l', String(n), '-scale-to-x', String(w), '-scale-to-y', '-1', '-jpeg', '-singlefile', f]); return }
    // a part of the page: the whole page scaled so the part is w wide, then cut out (the page's size from pdfinfo)
    require('child_process').execFile('pdfinfo', ['-f', String(n), '-l', String(n), f], (err, info) => {
      const m = /Page\s+\d+\s+size:\s+([\d.]+) x ([\d.]+)/.exec(String(info ?? '')), rot = /Page\s+\d+\s+rot:\s+(\d+)/.exec(String(info ?? ''))
      if (err || !m) { res.writeHead(404); res.end(); return }
      let [pw, ph] = [Number(m[1]), Number(m[2])]
      if (rot && Number(rot[1]) % 180) [pw, ph] = [ph, pw]
      const fullW = Math.round(w / crop[2]), fullH = Math.round(fullW * ph / pw)
      send(['-f', String(n), '-l', String(n), '-scale-to-x', String(fullW), '-scale-to-y', String(fullH), '-x', String(Math.round(crop[0] * fullW)), '-y', String(Math.round(crop[1] * fullH)), '-W', String(w), '-H', String(Math.round(crop[3] * fullH)), '-jpeg', '-singlefile', f])
    })
    return
  }
  if (p === '/__ae/AEFiles/readFileRaw' || p === '/__ae/AEFiles/writeFileRaw' || p === '/__ae/AEFiles/appendFileRaw') {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const base = u.searchParams.get('dir') === 'support' ? SUP : DOCS, rel = u.searchParams.get('path') ?? ''
      let f = path.join(base, rel)
      if (!fs.existsSync(f)) for (const form of ['NFC', 'NFD']) { const r = f.normalize(form); if (fs.existsSync(r)) { f = r; break } }
      log.push('AEFiles.' + p.split('/').pop() + ' ' + rel)
      try {
        if (p.endsWith('readFileRaw')) {
          const ph = path.join(path.dirname(f), '.' + path.basename(f) + '.icloud')
          if (!fs.existsSync(f) && fs.existsSync(ph)) fs.renameSync(ph, f)
          const off = u.searchParams.get('offset'), len = u.searchParams.get('length')
          let b
          if (off != null && len != null) { const fd = fs.openSync(f, 'r'); b = Buffer.alloc(Number(len)); const n = fs.readSync(fd, b, 0, Number(len), Number(off)); fs.closeSync(fd); b = b.subarray(0, n) }
          else b = fs.readFileSync(f)
          res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(b)
        } else if (p.endsWith('appendFileRaw')) {
          const at = Number(u.searchParams.get('at')), len = fs.statSync(f).size
          if (len !== at) throw new Error(`append: the file changed (${len} bytes, expected ${at})`)
          fs.appendFileSync(f, Buffer.concat(chunks)); res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end()
        } else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.concat(chunks)); res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end() }
      } catch (e) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message) })) }
    })
    return
  }
  if (p.startsWith('/__ae/')) {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      const [plugin, method] = p.slice(6).split('/'); const a = body ? JSON.parse(body) : {}
      log.push(plugin + '.' + method + ' ' + (a.path ?? ''))
      const base = a.dir === 'support' ? SUP : DOCS
      // like the iPad's file system (APFS): a name in either Unicode form (composed / decomposed) is the same file
      const apfs = (q) => { if (fs.existsSync(q)) return q; for (const form of ['NFC', 'NFD']) { const r = q.normalize(form); if (r !== q && fs.existsSync(r)) return r } return q }
      const f = apfs(path.join(base, a.path ?? ''))
      let out = {}
      try {
        // iCloud stand-in (office.rs): ".name.icloud" is a file not downloaded yet; reading the file "downloads" it
        const ph = path.join(path.dirname(f), '.' + path.basename(f) + '.icloud')
        if (method === 'readFile' && !fs.existsSync(f) && fs.existsSync(ph)) fs.renameSync(ph, f)
        if (method === 'readFile') out = { data: fs.readFileSync(f).toString('base64') }
        else if (method === 'writeFile') { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(a.data, 'base64')) }
        else if (method === 'rename') { const to = apfs(path.join(base, a.to)); if (fs.existsSync(to)) throw new Error('exists'); fs.renameSync(f, to) }
        else if (method === 'deleteFile') fs.rmSync(f, { recursive: true })
        else if (method === 'readdir') out = { files: fs.existsSync(f) ? fs.readdirSync(f).map((n) => { const st = fs.statSync(path.join(f, n)); const cloud = /^\..+\.icloud$/.test(n); return { name: cloud ? n.slice(1, -7) : n, type: st.isDirectory() ? 'directory' : 'file', size: cloud ? 0 : st.size, mtime: st.mtimeMs, ...(cloud ? { cloud: true } : {}) } }) : [] }
        else if (plugin === 'AEAi' && method === 'get') out = { selectedProvider: ai.selected, modelByProvider: ai.models, configuredProviders: Object.fromEntries(Object.keys(ai.keys).map((k) => [k, { hasKey: !!ai.keys[k], models: [] }])) }
        else if (plugin === 'AEAi' && method === 'set') { ai.selected = a.provider; if (a.apiKey !== undefined) ai.keys[a.provider] = a.apiKey; if (a.model) ai.models[a.provider] = a.model; out = { selectedProvider: ai.selected, modelByProvider: ai.models, configuredProviders: Object.fromEntries(Object.keys(ai.keys).map((k) => [k, { hasKey: !!ai.keys[k], models: [] }])) } }
        else if (plugin === 'AEAi' && method === 'export') { const ids = [...new Set([...Object.keys(ai.keys), ...Object.keys(ai.models)])]; out = { provider: ['auto', 'chatgpt'].includes(ai.selected) ? (Object.keys(ai.keys)[0] ?? 'gemini') : ai.selected, providers: Object.fromEntries(ids.map((k) => [k, { apiKey: ai.keys[k] ?? '', model: ai.models[k] ?? '' }])) } }
        else if (plugin === 'AEApp' && method === 'version') out = { version: '1.0.0', build: 'mock' }
        // 설정 › 문서 저장 위치, and the device's memory (AE_MOCK_MEMORY_GB: a phone of that size; the open-size limit)
        else if (plugin === 'AEDictation') out = { ok: true } // the test posts the recognized words itself
        else if (plugin === 'AEStorage' && method === 'info') out = { kind: 'local', chosen: 'local', path: DOCS, label: 'mock', icloudAvailable: false, ...(process.env.AE_MOCK_MEMORY_GB ? { memory: Number(process.env.AE_MOCK_MEMORY_GB) * 2 ** 30 } : {}) }
        else if (plugin === 'AEPdf') out = { data: Buffer.from('%PDF-1.4 mock').toString('base64') }
        else if (plugin === 'AEPrint') out = { via: 'mock', completed: true }
        // stand-in for the picker: "picks" a file from outside the AllEditor folder (env AE_MOCK_PICK=<path>), copied in
        else if (plugin === 'AEPick' && method === 'open') { const src = process.env.AE_MOCK_PICK; if (!src) out = { canceled: true }; else { const name = require('path').basename(src); require('fs').copyFileSync(src, require('path').join(DOCS, name)); out = { name, copied: true } } }
        else if (plugin === 'AEShare') { log.push('share ' + a.name + ' ' + a.mime + ' ' + Buffer.from(a.data, 'base64').length + 'B') }
        res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out))
      } catch (e) { res.statusCode = 500; res.end(JSON.stringify({ error: String(e.message) })) }
    }); return
  }
  if (p === '/__log') { res.end(JSON.stringify(log)); return }
  const file = path.join(ROOT, p.endsWith('/') ? p + 'index.html' : p)
  fs.readFile(file, (err, buf) => {
    if (err) { res.statusCode = 404; res.end('nf'); return }
    const ext = path.extname(file); res.setHeader('content-type', mime[ext] ?? 'application/octet-stream')
    // stand-in for the office:// origin check
    if (ext === '.html') buf = Buffer.from(String(buf).replace('<head>', '<head><script>window.__AE_NATIVE__="tauri"</script>'))
    res.end(buf)
  })
}).listen(8766, () => console.log('mock office on 8766'))
