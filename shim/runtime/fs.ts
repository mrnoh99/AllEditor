// memfs-backed `fs` for the in-WebView "main process". Everything under DOCS_ROOT is
// mirrored to the app's iOS Documents folder (Files app > AllEditor) via the native bridge.
import { createFsFromVolume, Volume } from 'memfs'
import { Directory, Filesystem, appendFileBytes, isNative, readFileBytes, readFileRange, tauriBase, writeFileBytes } from './native-files'

export const DOCS_ROOT = '/Documents'
export const vol = new Volume()
const fs: any = createFsFromVolume(vol)
for (const d of [DOCS_ROOT, '/tmp', '/userData', '/home']) vol.mkdirSync(d, { recursive: true })

// Browser preview (no native bridge): IndexedDB plays the role of the app's file storage,
// so tabs (iframes) still share files like they do on device.
const idbOpen = () => new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('alleditor-fs', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
const idbTx = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => { const db = await idbOpen(); return new Promise<T>((res, rej) => { const r = f(db.transaction('f', mode).objectStore('f')); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) }) }
const native = isNative
export const USER_ROOT = '/userData'
const DOC_EXT_ROOT = () => DOCS_ROOT + '/'
const rootOf = (p: string) => (p.startsWith(USER_ROOT + '/') ? USER_ROOT : DOCS_ROOT)
const dirOfRoot = (r: string) => (r === USER_ROOT ? Directory.Support : Directory.Documents)
const rel = (p: string) => p.slice(rootOf(p).length + 1)
const dirty = new Set<string>()
let timer: any = null
const norm = (p: unknown) => (typeof p === 'string' ? (p.startsWith('/') ? p : '/' + p) : null)
// the document this page (one tab = one document) edits: the file it opened, else the last office file it saved
const DOC_EXT = /\.(docx|dotx|doc|odt|pptx|potx|ppt|odp|xlsx|xlsm|xls|ods|csv|tsv|pdf|hwp|hwpx)$/i
let docPath: string | null = (() => { try { const o = new URLSearchParams(location.search).get('open'); return o && DOC_EXT.test(o) ? o : null } catch { return null } })()
;(globalThis as any).__aeDocPath = () => docPath
;(globalThis as any).__aeReadFile = (p: string) => new Uint8Array(fs.readFileSync(p))
/** paths that live only in this page's memory (never mirrored to the device), e.g. the AI settings with keys */
const memoryOnly = new Set<string>()
/** how many times this page has written a document (the home's "save before closing?" waits for the next one) */
let docWrites = 0
export const documentWrites = () => docWrites
export const keepInMemory = (p: string) => { memoryOnly.add(p) }
function mark(...ps: unknown[]) {
  for (const p of ps) {
    const n = norm(p)
    if (n && memoryOnly.has(n)) continue
    if (n && lazy.has(n) && inVol(n)) lazy.delete(n)
    if (n && n.startsWith(DOC_EXT_ROOT()) && DOC_EXT.test(n) && !n.split('/').pop()!.startsWith('.')) { docPath = n; docWrites++ }
    if (n && (n.startsWith(DOCS_ROOT + '/') && !n.includes('/.') || n.startsWith(USER_ROOT + '/'))) dirty.add(n)
  }
  if (dirty.size && !timer) timer = setTimeout(flush, 250)
}
export async function flush() {
  timer = null
  const paths = [...dirty]; dirty.clear()
  if (!native()) {
    for (const p of paths) {
      try {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) await idbTx('readwrite', (st) => st.put(new Uint8Array(fs.readFileSync(p)), p))
        else if (!fs.existsSync(p)) await idbTx('readwrite', (st) => st.delete(p))
      } catch (e) { console.warn('[idb mirror]', p, e) }
    }
    return
  }
  for (const p of paths) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile())
        await writeFileBytes(rel(p), fs.readFileSync(p) as Uint8Array, dirOfRoot(rootOf(p)))
      // only a path that is really gone is deleted natively: a (re)created directory must never wipe
      // the files already stored in it (mkdirSync marks its path dirty too)
      else if (!fs.existsSync(p)) await Filesystem.deleteFile({ path: rel(p), directory: dirOfRoot(rootOf(p)) }).catch(() => {})
    } catch (e) { console.warn('[fs mirror]', p, e) }
  }
}
// wrap mutating calls (first arg = path; rename/copy also touch second)
const wrap = (obj: any, name: string, two = false) => {
  const orig = obj[name]
  if (!orig) return
  obj[name] = function (this: any, ...a: any[]) {
    const r = orig.apply(this, a)
    const m = () => mark(a[0], two ? a[1] : undefined)
    if (r && typeof r.then === 'function') return r.then((v: any) => (m(), v))
    m(); return r
  }
}
for (const n of ['writeFileSync', 'appendFileSync', 'unlinkSync', 'rmSync', 'mkdirSync']) wrap(fs, n)
for (const n of ['renameSync', 'copyFileSync']) wrap(fs, n, true)
for (const n of ['writeFile', 'appendFile', 'unlink', 'rm', 'mkdir']) wrap(fs.promises, n)
for (const n of ['rename', 'copyFile']) wrap(fs.promises, n, true)
const cws = fs.createWriteStream
fs.createWriteStream = (p: any, ...a: any[]) => { const s = cws.call(fs, p, ...a); s.on('close', () => mark(p)); return s }

/** load Documents from iOS into memfs (call once before any IPC is served) */
export async function hydrate() {
  const openedDoc = docPath // loading the stored files below is not "saving a document"
  try { await hydrateInner() } finally { docPath = openedDoc }
}
let openedDoc: string | null = null
async function hydrateInner() {
  openedDoc = docPath
  // dev/test hook: files injected by the page before boot
  const seed = (globalThis as any).__seedFiles
  if (seed) for (const [n, d] of Object.entries<string>(seed)) { const bin = atob(d); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); fs.writeFileSync(`${DOCS_ROOT}/${n}`, u) }
  if (!native()) {
    try {
      const keys = (await idbTx('readonly', (st) => st.getAllKeys())) as string[]
      for (const k of keys) {
        const v = (await idbTx('readonly', (st) => st.get(k))) as Uint8Array
        fs.mkdirSync(String(k).slice(0, String(k).lastIndexOf('/')), { recursive: true }); fs.writeFileSync(String(k), v)
      }
    } catch (e) { console.warn('[idb hydrate]', e) }
    dirty.clear(); return
  }
  const walk = async (base: string, directory: typeof Directory[keyof typeof Directory], dir: string) => {
    const { files } = await Filesystem.readdir({ path: dir, directory }).catch(() => ({ files: [] as any[] }))
    for (const f of files) {
      const p = dir ? `${dir}/${f.name}` : f.name
      // in memory every name is composed (NFC), whatever form the device keeps (see "Korean names" below)
      const key = `${base}/${p}`.normalize('NFC')
      if (f.name.startsWith('.')) continue
      if (f.type === 'directory') {
        // save backups are written there, never read back by the app
        if (base === DOCS_ROOT && !dir && f.name === 'Backup') continue
        vol.mkdirSync(key, { recursive: true }); await walk(base, directory, p)
      } else if (base === USER_ROOT && (/^originals\//.test(p) || (f.size ?? 0) > 1048576)) {
        // the app's own store: Word's archive of originals (written, never read back) and anything large are only
        // listed; the settings and small records every page needs still load at start
        lazy.set(key, { size: f.size ?? 0, mtime: f.mtime ?? 0 })
      } else if (base === DOCS_ROOT && key !== openedDoc?.normalize('NFC')) {
        // memory and time: the other documents are only listed; their bytes load when a page needs them (ensureLoaded).
        // A file iCloud has not downloaded yet is listed the same way (cloud) and downloads when it is opened.
        lazy.set(key, { size: f.size ?? 0, mtime: f.mtime ?? 0 })
      } else if ((f.size ?? 0) <= 30e6) {
        const u = await readFileBytes(p, directory)
        vol.mkdirSync(key.slice(0, key.lastIndexOf('/')), { recursive: true })
        vol.writeFileSync(key, u)
      } else lazy.set(key, { size: f.size ?? 0, mtime: f.mtime ?? 0 }) // the opened document, big: see loadOpenedDocument

    }
  }
  const saved = new Set(dirty); await walk(DOCS_ROOT, Directory.Documents, ''); await walk(USER_ROOT, Directory.Support, '')
  for (const p of saved) dirty.add(p)
  dirty.clear()
}

// ---- Korean names in two Unicode forms ----
// iCloud Drive and the Mac keep a name as it was typed, often decomposed (NFD: 한 = ㅎ+ㅏ+ㄴ), while the app writes
// composed names (NFC). The device file system treats both as the same file; this in-memory one does not, so a
// name in the other form found nothing and the editor opened a blank document. A path that does not exist as
// given is looked up in the other form too.
{
  const f: any = fs
  const raw = { ex: f.existsSync.bind(f) }
  // the name as given when it exists, else its other form when that exists, else the composed form that memory keeps
  const alt = (p: any): any => {
    if (typeof p !== 'string' || raw.ex(p)) return p
    const c = p.normalize('NFC'); if (raw.ex(c)) return c
    const d = p.normalize('NFD'); if (raw.ex(d)) return d
    return c
  }
  const one = ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'openSync', 'accessSync', 'writeFileSync', 'appendFileSync',
    'mkdirSync', 'unlinkSync', 'rmSync', 'rmdirSync', 'readdirSync', 'realpathSync', 'utimesSync', 'truncateSync', 'createReadStream',
    'createWriteStream', 'readFile', 'writeFile', 'appendFile', 'stat', 'lstat', 'access', 'open', 'mkdir', 'unlink', 'rm', 'readdir']
  const two = ['renameSync', 'copyFileSync', 'cpSync', 'rename', 'copyFile']
  const patch = (o: any, names: string[], both: boolean) => {
    for (const name of names) {
      const orig = o?.[name]; if (typeof orig !== 'function') continue
      o[name] = both
        ? function (this: any, x: any, y: any, ...rest: any[]) { return orig.call(this, alt(x), alt(y), ...rest) }
        : function (this: any, x: any, ...rest: any[]) { return orig.call(this, alt(x), ...rest) }
    }
  }
  patch(f, one, false); patch(f, two, true)
  patch(f.promises, ['readFile', 'writeFile', 'appendFile', 'stat', 'lstat', 'access', 'open', 'mkdir', 'unlink', 'rm', 'readdir', 'truncate', 'utimes', 'realpath'], false)
  patch(f.promises, ['rename', 'copyFile', 'cp'], true)
}

// ---- lazily loaded documents --------------------------------------------------------------------------------
// Every page (the office home and each tab) has its own in-memory file system. Loading the whole Documents folder
// into each of them costs (size of all documents) × (open tabs) of memory, which a large iPad library cannot afford.
// A page loads at start only the document it opens; the others are listed (name, size, date) until it needs them.
const lazy = new Map<string, { size: number; mtime: number }>()
/** big documents read in slices from the device (loadOpenedDocument) */
const remote = new Set<string>()
/** a big document read in slices (the PDF editor leaves out what would parse all of it) */
;(globalThis as any).__aeBigDoc = (p: unknown) => remote.has(npath(p))
const npath = (p: unknown) => (typeof p === 'string' ? p.replace(/\/+$/, '').normalize('NFC') : '')
const inVol = (p: string) => { try { vol.statSync(p); return true } catch { return false } }
const lazyStat = (p: string) => {
  const m = lazy.get(p)!; const t = new Date(m.mtime)
  return { size: m.size, mtimeMs: m.mtime, mtime: t, ctimeMs: m.mtime, ctime: t, birthtimeMs: m.mtime, birthtime: t, atimeMs: m.mtime, atime: t,
    mode: 0o100644, isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false, isFIFO: () => false, isSocket: () => false, isBlockDevice: () => false, isCharacterDevice: () => false }
}
/** the last big document read whole (wholeRemote), kept for half a minute: a few previews in a row read it once */
let wholeCache: { path: string; size: number; bytes: Promise<Uint8Array>; timer: any } | null = null
function wholeRemote(p: string): Promise<Uint8Array> {
  const size = lazy.get(p)?.size ?? -1
  if (!wholeCache || wholeCache.path !== p || wholeCache.size !== size) {
    if (wholeCache) clearTimeout(wholeCache.timer)
    const bytes = readFileBytes(rel(p), dirOfRoot(rootOf(p)))
    wholeCache = { path: p, size, bytes, timer: 0 }
    bytes.catch(() => { if (wholeCache?.bytes === bytes) wholeCache = null })
  }
  clearTimeout(wholeCache.timer)
  wholeCache.timer = setTimeout(() => { wholeCache = null }, 30000)
  return wholeCache.bytes
}
/** a file on the device this page lists without its bytes (they load with ensureLoaded when needed) */
export function listOnly(path: string, size: number, mtime = Date.now()) {
  const p = npath(path)
  if (p && !inVol(p)) lazy.set(p, { size, mtime })
}
/** loads a listed-only document's bytes from the device (call before reading it) */
export async function ensureLoaded(path: string) {
  const p = npath(path)
  if (!lazy.has(p) || inVol(p)) { lazy.delete(p); return }
  remote.delete(p)
  const u = await readFileBytes(rel(p), dirOfRoot(rootOf(p)))
  vol.mkdirSync(p.slice(0, p.lastIndexOf('/')), { recursive: true }); vol.writeFileSync(p, u) // not a change: no mirror write
  lazy.delete(p)
}
/** the document a tab opens is read from the device itself when memory does not hold its bytes: listed-only, or kept
 *  under its name in the other Unicode form, or not seen by the listing at all (iCloud still placing it) */
export async function loadOpenedDocument(path: string) {
  const p = npath(path)
  if (!p || !native()) return
  // a big PDF (a 200 MB scan) stays on the device: the PDF editor reads it in 8 MB slices (fs.promises.open below,
  // read straight from the file), so this page does not hold a whole copy as well; a reader that wants all of it
  // still gets it (ensureLoaded)
  if (/\.pdf$/i.test(p) && (lazy.get(p)?.size ?? 0) > 30e6) { remote.add(p); return }
  try { await ensureLoaded(p) } catch (e) { console.warn('[open] lazy load', e) }
  try { if (vol.statSync(p).size > 0) return } catch {}
  const root = rootOf(p); if (!root) return
  for (const name of [rel(p), rel(p).normalize('NFD')]) {
    try {
      const u = await readFileBytes(name, dirOfRoot(root))
      if (!u.length) continue
      vol.mkdirSync(p.slice(0, p.lastIndexOf('/')), { recursive: true }); vol.writeFileSync(p, u); lazy.delete(p)
      return
    } catch (e) { console.warn('[open] device read', name, e) }
  }
}
{
  const f: any = fs
  const ex = f.existsSync, st = f.statSync, ls = f.lstatSync, rd = f.readdirSync, ul = f.unlinkSync
  f.existsSync = (p: any) => ex.call(f, p) || lazy.has(npath(p))
  f.statSync = (p: any, o?: any) => { const n = npath(p); return lazy.has(n) && !inVol(n) ? lazyStat(n) : st.call(f, p, o) }
  f.lstatSync = (p: any, o?: any) => { const n = npath(p); return lazy.has(n) && !inVol(n) ? lazyStat(n) : ls.call(f, p, o) }
  f.readdirSync = (p: any, o?: any) => {
    const out = rd.call(f, p, o); const dir = npath(p)
    if (o && typeof o === 'object' && o.withFileTypes) return out
    const have = new Set(out.map(String))
    for (const k of lazy.keys()) if (k.slice(0, k.lastIndexOf('/')) === dir) { const n = k.slice(dir.length + 1); if (!have.has(n)) out.push(n) }
    return out
  }
  f.unlinkSync = (p: any) => { const n = npath(p); if (lazy.has(n) && !inVol(n)) { lazy.delete(n); mark(n); return } return ul.call(f, p) }
  const pst = f.promises.stat
  f.promises.stat = async (p: any, o?: any) => { const n = npath(p); return lazy.has(n) && !inVol(n) ? lazyStat(n) : pst.call(f.promises, p, o) }
  const prf = f.promises.readFile, rf = f.readFile
  // async readers can wait for the bytes
  f.promises.readFile = async (p: any, o?: any) => {
    const n = npath(p)
    // a big document kept on the device (the PDF editor's page preview reads all of it): read whole when asked, but
    // not kept in this page's file system, which would stop the save that appends to it (pdf-append.ts)
    if (remote.has(n) && lazy.has(n) && !inVol(n) && (o == null || (typeof o === 'object' && !o.encoding))) { const u = await wholeRemote(n); return Buffer.from(u.buffer, u.byteOffset, u.byteLength) }
    if (lazy.has(n)) await ensureLoaded(n)
    return prf.call(f.promises, p, o)
  }
  f.readFile = (p: any, ...a: any[]) => { if (lazy.has(npath(p))) { ensureLoaded(npath(p)).then(() => rf.call(f, p, ...a), (e) => a[a.length - 1]?.(e)); return } return rf.call(f, p, ...a) }
  // a big document kept on the device (remote): opened for reading, its handle reads each slice from the file itself
  const pop = f.promises.open
  f.promises.open = async (p: any, flags?: any, ...rest: any[]) => {
    const n = npath(p)
    if (remote.has(n) && lazy.has(n) && !inVol(n) && (flags == null || flags === 'r')) {
      const where = rel(n), d = dirOfRoot(rootOf(n))
      return {
        fd: -1,
        async read(buf: Uint8Array | { buffer: Uint8Array; offset?: number; length?: number; position?: number }, offset = 0, length?: number, position?: number | null) {
          if (!(buf instanceof Uint8Array)) { const o = buf; buf = o.buffer; offset = o.offset ?? 0; length = o.length; position = o.position }
          const len = length ?? (buf as Uint8Array).byteLength - offset
          const got = await readFileRange(where, Number(position ?? 0), len, d)
          ;(buf as Uint8Array).set(got, offset)
          return { bytesRead: got.length, buffer: buf }
        },
        async stat() { return lazyStat(n) },
        async close() {},
      }
    }
    return pop.call(f.promises, p, flags, ...rest)
  }
}

/**
 * A big document kept on the device (remote), for a save that adds its changes at the end (pdf-append.ts): its
 * length, and commit(bytes) puts them there; null when the document is not one read in slices.
 */
export function remoteAppendTarget(path: string): { size: number; commit(bytes: Uint8Array): Promise<void> } | null {
  const n = npath(path)
  if (!native() || !remote.has(n) || !lazy.has(n) || inVol(n)) return null
  const size = lazy.get(n)!.size
  return {
    size,
    async commit(bytes: Uint8Array) {
      await appendFileBytes(rel(n), bytes, size, dirOfRoot(rootOf(n)))
      lazy.set(n, { size: size + bytes.length, mtime: Date.now() })
      if (wholeCache?.path === n) { clearTimeout(wholeCache.timer); wholeCache = null }
      docPath = n; docWrites++
    },
  }
}

/** a page of a big document kept on the device, drawn by the iPad (office.rs AEFiles/pageImage) at a pixel width; the
 *  file's length keys it, so a saved version draws anew. null for any other document */
/** a document changed on the device by the app itself (the writing screen saved it): this page's copy is let go,
 *  and the file is read anew from the device when a page opens it */
export function changedOnDevice(path: string, size: number) {
  const p = npath(path)
  try { if (inVol(p)) vol.unlinkSync(p) } catch {} // the page's copy only: nothing is mirrored for it
  lazy.set(p, { size, mtime: Date.now() })
}
/** where a document lives on the device: its path below the documents (or support) folder and which of the two */
export function deviceRef(path: string): { rel: string; dir: string } {
  const n = npath(path)
  return { rel: rel(n), dir: dirOfRoot(rootOf(n)) }
}
export function devicePageUrl(path: string, pageIndex: number, width: number): string | null {
  const n = npath(path)
  if (!native() || !remote.has(n) || !lazy.has(n) || inVol(n)) return null
  return `${tauriBase()}AEFiles/pageImage?path=${encodeURIComponent(rel(n))}&dir=${dirOfRoot(rootOf(n))}&page=${pageIndex}&width=${Math.round(width)}&key=${lazy.get(n)!.size}`
}

export default fs
export const promises = fs.promises
export const constants = fs.constants
export const {
  existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, lstatSync, unlinkSync,
  rmSync, rmdirSync, renameSync, copyFileSync, appendFileSync, accessSync, realpathSync, openSync,
  closeSync, readSync, writeSync, fstatSync, ftruncateSync, utimesSync, chmodSync, mkdtempSync,
  watch, watchFile, unwatchFile, createReadStream, createWriteStream, readFile, writeFile, readdir,
  stat, lstat, mkdir, unlink, rm, rmdir, rename, copyFile, appendFile, access, realpath, open, close,
  read, write, fstat, utimes, chmod, exists, mkdtemp, truncate, truncateSync, symlinkSync, symlink,
  readlinkSync, readlink, fsyncSync, fdatasyncSync, fsync, fdatasync, chownSync, lchownSync, linkSync, link, cpSync, cp, statfsSync, opendirSync, opendir,
} = fs
