// 홈 › 폴더별 and 내용 검색: every folder of AllEditor as a tree, and the words inside documents.
// Text comes from the document's own XML (한글 .hwpx, Word .docx, PowerPoint .pptx, Excel .xlsx); nothing is
// sent anywhere and nothing is saved: the text of a document is kept in memory while the app runs.
import JSZip from 'jszip'
import fs, { DOCS_ROOT } from '../runtime/fs'
import { isTauriOffice, Filesystem, Directory } from '../runtime/native-files'

export type Row = { n: string; size: number; m: number; cloud?: boolean; snip?: string }

/** folders that are not documents: the backup copies, and anything hidden */
const SKIP_DIRS = new Set(['Backup'])
const MAX_DEPTH = 6, MAX_ENTRIES = 4000

/** every document below AllEditor (the path below it in r.n), Backup and hidden folders left out */
export async function walkAll(isDoc: (n: string) => boolean): Promise<Row[]> {
  const out: Row[] = []
  let seen = 0
  const native = isTauriOffice()
  const list = async (d: string): Promise<Array<{ name: string; dir: boolean; size: number; m: number; cloud?: boolean }>> => {
    if (native) {
      const { files } = await Filesystem.readdir({ path: d, directory: Directory.Documents }).catch(() => ({ files: [] as any[] }))
      return (files as any[]).map((f) => ({ name: String(f.name), dir: f.type === 'directory', size: Number(f.size ?? 0), m: Number(f.mtime ?? 0), cloud: !!f.cloud }))
    }
    try {
      return fs.readdirSync(d ? `${DOCS_ROOT}/${d}` : DOCS_ROOT).map(String).map((name: string) => {
        const st = fs.statSync(`${DOCS_ROOT}/${d ? d + '/' : ''}${name}`)
        return { name, dir: st.isDirectory(), size: Number(st.size), m: Number(st.mtimeMs ?? 0) }
      })
    } catch { return [] }
  }
  const walk = async (d: string, depth: number) => {
    for (const f of await list(d)) {
      if (++seen > MAX_ENTRIES || f.name.startsWith('.')) continue
      const rel = d ? `${d}/${f.name}` : f.name
      if (f.dir) { if (depth < MAX_DEPTH && !(depth === 0 && SKIP_DIRS.has(f.name))) await walk(rel, depth + 1) }
      else if (isDoc(f.name)) out.push({ n: rel, size: f.size, m: f.m, cloud: f.cloud })
    }
  }
  await walk('', 0)
  return out
}

// ---- 내용 검색 ----
const PARTS: Record<string, RegExp> = {
  hwpx: /^Contents\/section\d+\.xml$/,
  docx: /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/,
  pptx: /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/,
  xlsx: /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/,
}
export const SEARCHABLE = Object.keys(PARTS)
const MAX_BYTES = 30 * 1024 * 1024
const ext = (n: string) => n.slice(n.lastIndexOf('.') + 1).toLowerCase()
export const canSearchInside = (r: Row) => ext(r.n) in PARTS && !r.cloud && r.size <= MAX_BYTES

const decode = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
/** the words of one XML part: paragraphs on their own lines, runs joined (a word can be split over runs) */
function xmlText(xml: string, kind: string): string {
  if (kind === 'xlsx') {
    // cell text: shared strings and inline strings (numbers and formulas are left out)
    const parts = xml.match(/<(?:si|is)\b[\s\S]*?<\/(?:si|is)>/g) ?? []
    return parts.map((p) => decode(p.replace(/<[^>]+>/g, ''))).join('\n')
  }
  return decode(xml
    .replace(/<\/(?:w|a|hp):p>/g, '\n')
    .replace(/<(?:w:tab|w:br|a:br|hp:tab|hp:lineBreak)\b[^>]*\/?>/g, ' ')
    .replace(/<[^>]+>/g, ''))
}

const cache = new Map<string, string>()
async function bytesOf(rel: string): Promise<Uint8Array> {
  if (isTauriOffice()) {
    const { data } = await Filesystem.readFile({ path: rel, directory: Directory.Documents })
    return Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  }
  return fs.readFileSync(`${DOCS_ROOT}/${rel}`) as Uint8Array
}
/** the text of a document, '' when it cannot be read */
export async function docText(r: Row): Promise<string> {
  const key = `${r.n}|${r.size}|${r.m}`
  const hit = cache.get(key); if (hit != null) return hit
  let text = ''
  try {
    const kind = ext(r.n), zip = await JSZip.loadAsync(await bytesOf(r.n))
    const names = Object.keys(zip.files).filter((n) => PARTS[kind].test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    const out: string[] = []
    for (const n of names) out.push(xmlText(await zip.files[n].async('string'), kind))
    text = out.join('\n').normalize('NFC')
  } catch { text = '' }
  if (cache.size > 400) cache.delete(cache.keys().next().value!)
  cache.set(key, text)
  return text
}

/** the line around the first word found, for showing under the document's name */
export function snippetOf(text: string, words: string[]): string {
  const low = text.toLowerCase()
  let at = -1, len = 0
  for (const w of words) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) { at = i; len = w.length } }
  if (at < 0) return ''
  const start = Math.max(0, at - 28), end = Math.min(text.length, at + len + 48)
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '')
}

/**
 * documents whose name and text together hold every word, found a few at a time (onFound redraws the list).
 * Returns early when isStale() turns true (the words were changed meanwhile).
 */
export async function searchInside(rows: Row[], words: string[], onProgress: (done: number, total: number, found: Row[]) => void, isStale: () => boolean): Promise<Row[]> {
  const todo = rows.filter(canSearchInside), found: Row[] = []
  let done = 0
  const one = async (r: Row) => {
    const name = r.n.slice(r.n.lastIndexOf('/') + 1).normalize('NFC').toLowerCase()
    const text = await docText(r)
    if (isStale()) return
    const low = text.toLowerCase()
    if (words.every((w) => name.includes(w) || low.includes(w))) found.push({ ...r, snip: snippetOf(text, words.filter((w) => low.includes(w))) })
  }
  for (let i = 0; i < todo.length; i += 2) {
    if (isStale()) return found
    await Promise.all(todo.slice(i, i + 2).map(one))
    done = Math.min(todo.length, i + 2)
    onProgress(done, todo.length, found)
    await new Promise((r) => setTimeout(r, 0)) // keeps the page responsive between documents
  }
  return found
}
