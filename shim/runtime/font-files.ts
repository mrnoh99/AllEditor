// The editors' "installed fonts" (packages/font-metrics: the PDF editor's 텍스트 넣기 / 텍스트 편집 and the Word
// editor's measurements read font files from the system font folders). An app on the iPad has none it can read, so
// Korean text could not be put into a PDF ("설치된 글꼴 중에 이 텍스트를 PDF에 그릴 수 있는 것이 없습니다"). The bundled
// 나눔고딕 (TrueType, Korean and Latin) is placed in the in-page file system's font folder the first time the font list is
// built (scripts/build-web.mjs: sfnt.ts systemFontFiles calls this); read synchronously, as that list is built.
import fs from './fs'
import { woff2ToSfnt } from '@genoffice/font-metrics'
import { FONT_BASE } from './fonts'

const DIR = '/usr/share/fonts/alleditor'
const FILES = ['NanumGothic-Regular', 'NanumGothic-Bold']
let done = false
;(globalThis as any).__aeEnsureFonts = () => {
  if (done) return
  done = true
  try { fs.mkdirSync(DIR, { recursive: true }) } catch {}
  for (const name of FILES) {
    const out = `${DIR}/${name}.ttf`
    try {
      if (fs.existsSync(out)) continue
      const x = new XMLHttpRequest()
      x.open('GET', `${FONT_BASE}embed/${name}.woff2`, false) // glyf kept untransformed (fonts/embed/README.md)
      x.overrideMimeType('text/plain; charset=x-user-defined')
      x.send()
      if (x.status !== 200 && x.status !== 0) continue
      const s = x.responseText, u = new Uint8Array(s.length)
      for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255
      const ttf = woff2ToSfnt(Buffer.from(u))
      if (ttf) fs.writeFileSync(out, ttf)
      else console.warn('[fonts] bundled font not read', name, u.length)
    } catch (e) { console.warn('[fonts] bundled font', name, e) }
  }
}
