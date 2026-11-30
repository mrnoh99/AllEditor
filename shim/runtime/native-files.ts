// Native bridge of the office suite: the Tauri app (ieumoffice-ios/) serves the suite on office:// and answers
// POST office://localhost/__ae/<plugin>/<method> (src-tauri/src/office.rs + AllEditorOfficePlugin.swift).
// In a desktop browser (development) there is no native host: files live in IndexedDB, PDF/print are unavailable.
// Directory.Documents = app Documents (visible in Files.app); Directory.Support = private app data.

/** true inside the Tauri app (pages loaded from the office:// scheme, or forced for tests) */
export const isTauriOffice = () => {
  const g = globalThis as any
  if (g.__AE_NATIVE__ === 'tauri') return true
  try { return location.protocol === 'office:' || location.hostname === 'office.localhost' } catch { return false }
}
/** a native host is present */
export const isNative = () => isTauriOffice()

export const tauriBase = () => ((globalThis as any).__AE_NATIVE_BASE__ as string | undefined) ?? '/__ae/'
async function tauriCall(plugin: string, method: string, args: object): Promise<any> {
  const r = await fetch(tauriBase() + plugin + '/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) })
  let body: any = null
  try { body = await r.json() } catch {}
  if (!r.ok || body?.error) throw new Error(body?.error ?? `${plugin}.${method} failed (${r.status})`)
  return body ?? {}
}
/** plugin proxy: office:// fetch on the Tauri app */
function bridge<T extends object>(name: string): T {
  return new Proxy({} as T, {
    get: (_t, method: string) => (args: object = {}) => {
      if (isTauriOffice()) return tauriCall(name, method, args)
      return Promise.reject(new Error(`${name}.${method}: needs the iOS app`))
    },
  })
}

type Dir = 'documents' | 'support'
interface AEFiles {
  readFile(o: { path: string; dir: Dir }): Promise<{ data: string }>
  writeFile(o: { path: string; data: string; dir: Dir }): Promise<void>
  deleteFile(o: { path: string; dir: Dir }): Promise<void>
  readdir(o: { path: string; dir: Dir }): Promise<{ files: Array<{ name: string; type: string; size: number; mtime: number }> }>
}
const plugin = bridge<AEFiles>('AEFiles')

export const Directory = { Documents: 'documents', Support: 'support' } as const
type D = (typeof Directory)[keyof typeof Directory]
const dir = (d?: string): Dir => (d === 'support' ? 'support' : 'documents')
/** rename a document inside its folder (Documents) */
export const nativeRename = (from: string, to: string) => (plugin as any).rename({ path: from.replace(/^\/Documents\/?/, ''), to: to.replace(/^\/Documents\/?/, ''), dir: 'documents' }) as Promise<unknown>
/** a document's bytes as they are (office.rs AEFiles/readFileRaw): no base64 text or JSON around them, which for a
 *  200 MB PDF took several times its size in the page's memory at once (more than an iPhone gives a web view) */
async function rawCall(method: 'readFileRaw' | 'writeFileRaw' | 'appendFileRaw', path: string, d: Dir, body?: Uint8Array, range?: [number, number], at?: number): Promise<Uint8Array> {
  const q = `?path=${encodeURIComponent(path)}&dir=${d}` + (range ? `&offset=${range[0]}&length=${range[1]}` : '') + (at != null ? `&at=${at}` : '')
  const r = await fetch(tauriBase() + 'AEFiles/' + method + q, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: body as BodyInit | undefined })
  if (!r.ok) { let e = ''; try { e = (await r.json())?.error ?? '' } catch {} throw new Error(e || `AEFiles.${method} failed (${r.status})`) }
  return new Uint8Array(await r.arrayBuffer())
}
const fromB64 = (data: string) => { const bin = atob(data); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u }
const bytesToB64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
/** read a file's bytes (raw; the base64 call when the app has no raw one) */
export async function readFileBytes(path: string, directory?: string): Promise<Uint8Array> {
  if (!isTauriOffice()) throw new Error('readFileBytes: needs the iOS app')
  try { return await rawCall('readFileRaw', path, dir(directory)) } catch (e) {
    if (!/\((404|405)\)|failed \(/.test(String((e as Error)?.message))) throw e
    return fromB64((await plugin.readFile({ path, dir: dir(directory) })).data)
  }
}
/** a PDF opened in the app's own writing screen (AllEditorPdfNative.swift); false: not here (the web editor opens it) */
export async function openNativePdf(path: string, title: string, directory?: string, id?: string): Promise<boolean> {
  if (!isTauriOffice()) return false
  try {
    const r = await fetch(tauriBase() + `AEFiles/openPdfNative?path=${encodeURIComponent(path)}&dir=${dir(directory)}&title=${encodeURIComponent(title)}` + (id ? `&id=${encodeURIComponent(id)}&embedded=1` : ''), { method: 'POST' })
    if (!r.ok) return false
    return !!(await r.json().catch(() => null))?.ok
  } catch { return false }
}
/** a slice of a file (offset, length) read from the device: a big document is read piece by piece, never whole */
export async function readFileRange(path: string, offset: number, length: number, directory?: string): Promise<Uint8Array> {
  return rawCall('readFileRaw', path, dir(directory), undefined, [offset, length])
}
/** bytes added at the end of a file still `at` bytes long (a big PDF's incremental save); refused when the file changed */
export async function appendFileBytes(path: string, bytes: Uint8Array, at: number, directory?: string): Promise<void> {
  await rawCall('appendFileRaw', path, dir(directory), bytes, undefined, at)
}
/** write a file's bytes (raw; the base64 call when the app has no raw one) */
export async function writeFileBytes(path: string, bytes: Uint8Array, directory?: string): Promise<void> {
  if (!isTauriOffice()) throw new Error('writeFileBytes: needs the iOS app')
  try { await rawCall('writeFileRaw', path, dir(directory), bytes) } catch (e) {
    if (!/\((404|405)\)|failed \(/.test(String((e as Error)?.message))) throw e
    await plugin.writeFile({ path, data: bytesToB64(bytes), dir: dir(directory) })
  }
}
export const Filesystem = {
  readFile: (o: { path: string; directory?: D }) => plugin.readFile({ path: o.path, dir: dir(o.directory) }),
  writeFile: (o: { path: string; directory?: D; data: string; recursive?: boolean }) => plugin.writeFile({ path: o.path, data: o.data, dir: dir(o.directory) }),
  deleteFile: (o: { path: string; directory?: D }) => plugin.deleteFile({ path: o.path, dir: dir(o.directory) }),
  readdir: (o: { path: string; directory?: D }) => plugin.readdir({ path: o.path, dir: dir(o.directory) }),
}

// ---- AEPdf: HTML -> PDF through an offscreen WKWebView + UIPrintPageRenderer ----
interface AEPdf { render(o: { html: string; width: number; height: number }): Promise<{ data: string }> }
const pdfPlugin = bridge<AEPdf>('AEPdf')
/** page size in points; returns the PDF bytes */
export async function renderPdfNative(html: string, widthPt: number, heightPt: number): Promise<Uint8Array> {
  const { data } = await pdfPlugin.render({ html, width: widthPt, height: heightPt })
  const bin = atob(data); const u = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return u
}

// ---- AEPrint: iOS print dialog and direct network printing (IPP / raw 9100) ----
interface AEPrint {
  printPdf(o: { data: string; jobName: string }): Promise<{ completed: boolean }>
  directPrint(o: { host: string; port?: number; protocol: string; data: string; jobName: string; copies?: number; sides?: string }): Promise<{ via: string }>
}
const printPlugin = bridge<AEPrint>('AEPrint')
const toB64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
export const nativePrintDialog = (pdf: Uint8Array, jobName: string) => printPlugin.printPdf({ data: toB64(pdf), jobName })
export const nativeDirectPrint = (o: { host: string; port?: number; protocol: string; pdf: Uint8Array; jobName: string; copies?: number; sides?: string }) =>
  printPlugin.directPrint({ host: o.host, port: o.port, protocol: o.protocol, data: toB64(o.pdf), jobName: o.jobName, copies: o.copies, sides: o.sides })

// ---- AEShare: iOS share sheet (send a document to Pages / Keynote / Numbers, Files, Mail, …) ----
interface AEShare { share(o: { name: string; mime: string; data: string; openIn?: boolean }): Promise<unknown> }
const sharePlugin = bridge<AEShare>('AEShare')
export const nativeShare = (name: string, mime: string, bytes: Uint8Array, openIn = false) => sharePlugin.share({ name, mime, data: toB64(bytes), ...(openIn ? { openIn: true } : {}) })

// ---- AEPick.open: 파일 열기 with the system picker, opening at the AllEditor folder (iCloud Drive › AllEditor) ----
interface AEPick { open(o: Record<string, never>): Promise<{ canceled?: boolean; name?: string; copied?: boolean }> }
const pickPlugin = bridge<AEPick>('AEPick')
export const nativePickDocument = () => pickPlugin.open({})

// ---- AEStorage: where the AllEditor folder lives (iCloud Drive / On My iPad / inside a picked folder) ----
export interface StorageInfo { kind: 'icloud' | 'local' | 'custom'; label: string; path: string; icloudAvailable: boolean }
interface AEStorage {
  info(o: Record<string, never>): Promise<StorageInfo>
  set(o: { kind: string; copy: boolean }): Promise<{ ok?: boolean; canceled?: boolean; label?: string; copied?: number; failed?: number }>
}
const storagePlugin = bridge<AEStorage>('AEStorage')
export const nativeStorageInfo = () => storagePlugin.info({})
export const nativeSetStorage = (kind: string, copy: boolean) => storagePlugin.set({ kind, copy })

// ---- AEApp.openUrl: open a link in Safari (key pages of the AI providers, help links) ----
interface AEApp { openUrl(o: { url: string }): Promise<unknown> }
const appPlugin = bridge<AEApp>('AEApp')
export const nativeOpenUrl = (url: string) => appPlugin.openUrl({ url })
/** version (tauri.conf.json) and build number (CI) of the app */
export const nativeAppVersion = () => (appPlugin as any).version() as Promise<{ version: string; build: string }>

// ---- AEAi: the app's one AI setting (이음오피스 store in Rust, keys sealed); see src-tauri/src/office.rs ----
export interface AiSnapshot { selectedProvider: string; modelByProvider: Record<string, string>; configuredProviders: Record<string, { hasKey: boolean; models: string[] }> }
interface AEAi { get(): Promise<AiSnapshot>; set(o: { provider: string; apiKey?: string; model?: string }): Promise<AiSnapshot>; export(): Promise<{ provider: string; providers: Record<string, { apiKey: string; model: string }> }> }
// 받아쓰기: the app listens with Apple's speech recognition; words come as window messages {type:'ae-dictation'}
interface AEDictation { start(o: { lang: string }): Promise<unknown>; stop(): Promise<unknown> }
export const nativeDictation = bridge<AEDictation>('AEDictation')
const aiPlugin = bridge<AEAi>('AEAi')
export const nativeAi = { get: () => aiPlugin.get(), set: (o: { provider: string; apiKey?: string; model?: string }) => aiPlugin.set(o), export: () => aiPlugin.export() }
