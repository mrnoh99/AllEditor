// A big PDF's save as an incremental update: the annotations a save adds (pen strokes, highlights, shapes, notes) and
// the ones it removes go at the end of the file, after what is already there, instead of the whole file being read,
// parsed and written again. On a 200 MB scan the full save read 200 MB, rebuilt every object and wrote 200 MB back;
// this one reads the file's index (xref), the pages it touches, and writes a few kilobytes.
//
// The PDF format allows this (ISO 32000 §7.5.6, "incremental updates"): changed and new objects follow the old ones,
// and a new cross-reference section that points back to the previous one (/Prev) says where they are. Every reader
// sees the updated document; the earlier one is still there underneath (as in any Acrobat save).
//
// Anything this cannot do exactly (an encrypted file, a damaged index, a page it cannot find, an annotation it does
// not know) answers false, and the editor's own full save runs as before.
import {
  PDFArray, PDFContext, PDFDict, PDFName, PDFNumber, PDFObjectParser, PDFRawStream, PDFRef, decodePDFRawStream, degrees,
} from 'pdf-lib'
import fs, { remoteAppendTarget } from './fs'
import { note } from './diag'
import { readFileRange, appendFileBytes } from './native-files'
import { PAPERS, paperOps, type Paper } from './notebook-paper'

type Handle = { read(buf: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>; close(): Promise<void> }
type Entry = { type: 1; offset: number; gen: number } | { type: 2; stream: number; index: number }

// a few thousand characters at a time: a long argument list overflows the stack (an iPad, "Maximum call stack size exceeded")
const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode.apply(null, b.subarray(i, i + 4096) as unknown as number[]); return s }
const ascii = (s: string) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u }

class Reader {
  /** 256 KB blocks of the file already read (page objects usually sit near each other) */
  private blocks = new Map<number, Uint8Array>()
  constructor(private h: Handle, readonly size: number) {}
  async bytes(pos: number, len: number): Promise<Uint8Array> {
    const B = 262144, end = Math.min(this.size, pos + len), out = new Uint8Array(Math.max(0, end - pos))
    for (let b = Math.floor(pos / B); b * B < end; b++) {
      let blk = this.blocks.get(b)
      if (!blk) {
        const n = Math.min(B, this.size - b * B), buf = new Uint8Array(n)
        const { bytesRead } = await this.h.read(buf, 0, n, b * B)
        blk = buf.subarray(0, bytesRead)
        if (this.blocks.size > 64) this.blocks.delete(this.blocks.keys().next().value!)
        this.blocks.set(b, blk)
      }
      const from = Math.max(pos, b * B), to = Math.min(end, b * B + blk.length)
      if (to > from) out.set(blk.subarray(from - b * B, to - b * B), from - pos)
    }
    return out
  }
}

class Doc {
  readonly xref = new Map<number, Entry>()
  trailer!: PDFDict
  lastXref = 0
  lastWasStream = false
  private objs = new Map<number, unknown>()
  private objStreams = new Map<number, { data: Uint8Array; offsets: Map<number, number>; first: number }>()
  constructor(readonly r: Reader, readonly ctx: PDFContext) {}

  /** the index read for the file at this length before (the last save's update is in it): not read again */
  useCached(c: XrefCache) {
    for (const [n, e] of c.xref) this.xref.set(n, e)
    this.trailer = c.trailer; this.lastXref = c.lastXref; this.lastWasStream = c.lastWasStream
  }
  async load() {
    const tail = latin1(await this.r.bytes(Math.max(0, this.r.size - 2048), 2048))
    const m = /startxref\s+(\d+)\s*%%EOF\s*$/.exec(tail.replace(/[\0\s]+$/, '')) ?? [...tail.matchAll(/startxref\s+(\d+)/g)].pop()
    if (!m) throw new Error('no startxref')
    this.lastXref = Number(m[1])
    const seen = new Set<number>()
    let at: number | undefined = this.lastXref, first = true
    while (at != null && !seen.has(at)) {
      seen.add(at)
      const t = await this.section(at, first)
      if (first) this.trailer = t
      first = false
      const stm = t.get(PDFName.of('XRefStm'))
      if (stm instanceof PDFNumber && !seen.has(stm.asNumber())) { seen.add(stm.asNumber()); await this.section(stm.asNumber(), false) }
      const prev = t.get(PDFName.of('Prev'))
      at = prev instanceof PDFNumber ? prev.asNumber() : undefined
    }
  }

  /** one cross-reference section (a table or a stream); entries already known (newer) win */
  private async section(at: number, newest: boolean): Promise<PDFDict> {
    const head = latin1(await this.r.bytes(at, 32))
    if (head.startsWith('xref')) {
      let pos = at + 4
      for (;;) {
        const line = latin1(await this.r.bytes(pos, 64))
        const sub = /^\s*(\d+)\s+(\d+)\s*?(\r\n|\r|\n)/.exec(line)
        if (!sub) {
          const tr = /^\s*trailer\s*/.exec(line)
          if (!tr) throw new Error('bad xref table')
          const dict = await this.parseAt(pos + tr[0].length)
          if (!(dict instanceof PDFDict)) throw new Error('bad trailer')
          if (newest) this.lastWasStream = false
          return dict
        }
        const start = Number(sub[1]), count = Number(sub[2])
        pos += sub[0].length
        // 20-byte rows "oooooooooo ggggg n\r\n", read as bytes (a big file has hundreds of thousands)
        const rb = await this.r.bytes(pos, count * 20)
        const digits = (at: number, len: number) => { let v = 0; for (let k = at; k < at + len; k++) { const c = rb[k]! - 48; if (c < 0 || c > 9) return -1; v = v * 10 + c } return v }
        for (let i = 0; i < count; i++) {
          const b = i * 20, off = digits(b, 10), gen = digits(b + 11, 5), t = rb[b + 17]
          if (off < 0 || gen < 0 || rb[b + 10] !== 32 || (t !== 110 && t !== 102)) throw new Error('bad xref row')
          const n = start + i
          if (this.xref.has(n)) continue
          this.xref.set(n, t === 110 ? { type: 1, offset: off, gen } : { type: 1, offset: -1, gen })
        }
        pos += count * 20
      }
    }
    const obj = await this.objectAt(at)
    if (!(obj instanceof PDFRawStream)) throw new Error('bad xref stream')
    const dict = obj.dict
    if (dict.get(PDFName.of('Type'))?.toString() !== '/XRef') throw new Error('not an xref stream')
    const data = this.decode(obj)
    const W = (dict.get(PDFName.of('W')) as PDFArray).asArray().map((x) => (x as PDFNumber).asNumber())
    const size = (dict.get(PDFName.of('Size')) as PDFNumber).asNumber()
    const idx = (dict.get(PDFName.of('Index')) as PDFArray | undefined)?.asArray().map((x) => (x as PDFNumber).asNumber()) ?? [0, size]
    const rowLen = W[0] + W[1] + W[2]
    let p = 0
    const field = (w: number, dflt: number) => { if (w === 0) return dflt; let v = 0; for (let i = 0; i < w; i++) v = v * 256 + data[p++]; return v }
    for (let k = 0; k < idx.length; k += 2) {
      for (let i = 0; i < idx[k + 1]; i++) {
        if (p + rowLen > data.length) throw new Error('short xref stream')
        const n = idx[k] + i, t = field(W[0], 1), a = field(W[1], 0), b = field(W[2], 0)
        if (this.xref.has(n)) continue
        if (t === 1) this.xref.set(n, { type: 1, offset: a, gen: b })
        else if (t === 2) this.xref.set(n, { type: 2, stream: a, index: b })
        else this.xref.set(n, { type: 1, offset: -1, gen: b })
      }
    }
    if (newest) this.lastWasStream = true
    return dict
  }

  /** a stream's decoded bytes (FlateDecode with the PNG predictors xref and object streams use) */
  decode(s: PDFRawStream): Uint8Array {
    const filter = s.dict.get(PDFName.of('Filter'))
    let data = filter ? decodePDFRawStream(s).decode() : s.contents
    const parms = s.dict.lookupMaybe(PDFName.of('DecodeParms'), PDFDict)
    const pred = (parms?.get(PDFName.of('Predictor')) as PDFNumber | undefined)?.asNumber() ?? 1
    if (pred >= 10) {
      const cols = (parms?.get(PDFName.of('Columns')) as PDFNumber | undefined)?.asNumber() ?? 1
      const out = new Uint8Array(Math.floor(data.length / (cols + 1)) * cols)
      const prev = new Uint8Array(cols)
      for (let r = 0, o = 0; (r + 1) * (cols + 1) <= data.length; r++) {
        const t = data[r * (cols + 1)], row = data.subarray(r * (cols + 1) + 1, (r + 1) * (cols + 1))
        for (let i = 0; i < cols; i++) {
          const left = i > 0 ? out[o + i - 1] : 0, up = prev[i], ul = i > 0 ? prev[i - 1] : 0
          let v = row[i]
          if (t === 1) v += left
          else if (t === 2) v += up
          else if (t === 3) v += (left + up) >> 1
          else if (t === 4) { const pp = left + up - ul, pa = Math.abs(pp - left), pb = Math.abs(pp - up), pc = Math.abs(pp - ul); v += pa <= pb && pa <= pc ? left : pb <= pc ? up : ul }
          out[o + i] = v & 255
        }
        prev.set(out.subarray(o, o + cols)); o += cols
      }
      data = out
    } else if (pred !== 1) throw new Error('predictor ' + pred)
    return data
  }

  /** the object written at a byte offset ("N G obj …") */
  private async objectAt(at: number): Promise<unknown> {
    for (const len of [65536, 1 << 20, 16 << 20]) {
      const b = await this.r.bytes(at, len)
      const h = /^\s*(\d+)\s+(\d+)\s+obj\b/.exec(latin1(b.subarray(0, 64)))
      if (!h) throw new Error('no object at ' + at)
      try {
        const o = PDFObjectParser.forBytes(b.subarray(h[0].length), this.ctx).parseObject()
        if (o instanceof PDFRawStream) {
          const L = o.dict.get(PDFName.of('Length'))
          if (L instanceof PDFNumber && o.contents.length !== L.asNumber() && b.length === len) continue
        }
        return o
      } catch (e) { if (b.length < len) throw e }
    }
    throw new Error('object too big at ' + at)
  }
  private async parseAt(at: number): Promise<unknown> {
    for (const len of [65536, 1 << 20]) {
      const b = await this.r.bytes(at, len)
      try { return PDFObjectParser.forBytes(b, this.ctx).parseObject() } catch (e) { if (b.length < len) throw e }
    }
    throw new Error('object too big at ' + at)
  }

  genOf(n: number) { const e = this.xref.get(n); return e?.type === 1 ? e.gen : 0 }
  /** an object by number, parsed into the update's context under its own reference */
  async get(n: number): Promise<unknown> {
    if (this.objs.has(n)) return this.objs.get(n)
    const e = this.xref.get(n)
    if (!e || (e.type === 1 && e.offset < 0)) return undefined
    let o: unknown
    if (e.type === 1) o = await this.objectAt(e.offset)
    else {
      let os = this.objStreams.get(e.stream)
      if (!os) {
        const s = await this.get(e.stream)
        if (!(s instanceof PDFRawStream)) throw new Error('bad object stream')
        const data = this.decode(s)
        const N = (s.dict.get(PDFName.of('N')) as PDFNumber).asNumber(), first = (s.dict.get(PDFName.of('First')) as PDFNumber).asNumber()
        const nums = latin1(data.subarray(0, first)).trim().split(/\s+/).map(Number), offsets = new Map<number, number>()
        for (let i = 0; i < N; i++) offsets.set(nums[2 * i], nums[2 * i + 1])
        os = { data, offsets, first }
        this.objStreams.set(e.stream, os)
      }
      const off = os.offsets.get(n)
      if (off == null) return undefined
      o = PDFObjectParser.forBytes(os.data.subarray(os.first + off), this.ctx).parseObject()
    }
    this.objs.set(n, o)
    this.ctx.assign(PDFRef.of(n, this.genOf(n)), o as any)
    return o
  }
  async resolve(v: unknown): Promise<unknown> { return v instanceof PDFRef ? this.get(v.objectNumber) : v }

  /** the page at an index: its reference, its dictionary and its rotation (inherited from the tree when not its own) */
  async page(index: number): Promise<{ ref: PDFRef; dict: PDFDict; rotate: number } | null> {
    const root = await this.resolve(this.trailer.get(PDFName.of('Root')))
    if (!(root instanceof PDFDict)) return null
    let nodeRef = root.get(PDFName.of('Pages'))
    let rotate: number | undefined
    let left = index
    for (let depth = 0; depth < 64; depth++) {
      if (!(nodeRef instanceof PDFRef)) return null
      const node = await this.get(nodeRef.objectNumber)
      if (!(node instanceof PDFDict)) return null
      const rot = node.get(PDFName.of('Rotate'))
      if (rot instanceof PDFNumber) rotate = rot.asNumber()
      const kids = node.get(PDFName.of('Kids'))
      if (node.get(PDFName.of('Type'))?.toString() !== '/Pages' || !kids) {
        return left === 0 ? { ref: nodeRef, dict: node, rotate: rotate ?? 0 } : null
      }
      const list = ((await this.resolve(kids)) as PDFArray).asArray()
      const count = (node.get(PDFName.of('Count')) as PDFNumber | undefined)?.asNumber()
      if (count === list.length) { nodeRef = list[left]; left = 0; continue } // one page under each kid
      let next: unknown = null
      for (const k of list) {
        const kid = await this.resolve(k)
        if (!(kid instanceof PDFDict)) return null
        const isTree = kid.get(PDFName.of('Type'))?.toString() === '/Pages' && kid.has(PDFName.of('Kids'))
        const c = isTree ? ((kid.get(PDFName.of('Count')) as PDFNumber | undefined)?.asNumber() ?? 0) : 1
        if (left < c) { next = k; break }
        left -= c
      }
      if (!next) return null
      nodeRef = next
    }
    return null
  }
}

type XrefCache = { key: string; size: number; xref: Map<number, Entry>; trailer: PDFDict; lastXref: number; lastWasStream: boolean }
let xrefCache: XrefCache | null = null

export type AppendApply = (pdfDoc: { context: PDFContext }, pageOf: (i: number) => unknown) => void
export type AppendDelete = { pageIndex: number; objNum: number }

/**
 * The update for one save: the changed and new objects, a cross-reference section for them and the trailer, as the
 * bytes to add at the end of the file; null when the file is not one this can update.
 */
export const appendTimes = { load: 0, build: 0 }
/** `cacheKey`: the file (its path), whose index is kept for its next save; `done()` after the bytes are written keeps it */
export async function buildAppend(h: Handle, size: number, pageIndices: number[], deletes: AppendDelete[], apply: AppendApply, cacheKey?: string, dropInkOn?: number[]): Promise<(Uint8Array & { done?: () => void }) | null> {
  const t0 = performance.now()
  const ctx = PDFContext.create()
  const doc = new Doc(new Reader(h, size), ctx)
  if (cacheKey && xrefCache?.key === cacheKey && xrefCache.size === size) doc.useCached(xrefCache)
  else await doc.load()
  appendTimes.load = performance.now() - t0
  if (doc.trailer.has(PDFName.of('Encrypt'))) return null
  const sizeObj = doc.trailer.get(PDFName.of('Size'))
  if (!(sizeObj instanceof PDFNumber)) return null
  // the highest object number in use (a loop: a big file's index has more entries than a call can take as arguments)
  let oldSize = sizeObj.asNumber()
  for (const n of doc.xref.keys()) if (n + 1 > oldSize) oldSize = n + 1
  const pages = new Map<number, { ref: PDFRef; dict: PDFDict; rotate: number }>()
  for (const i of new Set([...pageIndices, ...deletes.map((d) => d.pageIndex)])) {
    const p = await doc.page(i)
    if (!p) return null
    pages.set(i, p)
  }
  /** objects the update rewrites (pages, an /Annots array kept as its own object) */
  const changed = new Set<number>()
  for (const p of pages.values()) {
    changed.add(p.ref.objectNumber)
    const annots = p.dict.get(PDFName.of('Annots'))
    if (annots instanceof PDFRef) {
      const arr = await doc.get(annots.objectNumber)
      if (!(arr instanceof PDFArray)) return null
      changed.add(annots.objectNumber)
    }
  }
  // the writing screen rewrites a page's whole ink: its Ink annotations leave the page's /Annots (AllEditorPdfNative.swift)
  for (const i of dropInkOn ?? []) {
    const p = pages.get(i)
    const arr = p?.dict.lookupMaybe(PDFName.of('Annots'), PDFArray)
    if (!arr) continue
    const refs = arr.asArray()
    for (let k = refs.length - 1; k >= 0; k--) {
      const r = refs[k]
      if (!(r instanceof PDFRef)) continue
      const o = await doc.get(r.objectNumber)
      if (o instanceof PDFDict && o.get(PDFName.of('Subtype'))?.toString() === '/Ink') arr.remove(k)
    }
  }
  // removals: the annotation's reference (and its pop-up's) leaves the page's /Annots
  for (const d of deletes) {
    const p = pages.get(d.pageIndex)!
    const arr = p.dict.lookupMaybe(PDFName.of('Annots'), PDFArray)
    if (!arr) return null
    const refs = arr.asArray()
    const at = refs.findIndex((r) => r instanceof PDFRef && r.objectNumber === d.objNum)
    if (at < 0) return null
    const annot = await doc.get(d.objNum)
    const popup = annot instanceof PDFDict ? annot.get(PDFName.of('Popup')) : undefined
    for (let i = refs.length - 1; i >= 0; i--) {
      const r = refs[i]
      if (r instanceof PDFRef && (r.objectNumber === d.objNum || (popup instanceof PDFRef && r.objectNumber === popup.objectNumber))) arr.remove(i)
    }
  }
  ctx.largestObjectNumber = oldSize - 1
  const pageOf = (i: number) => {
    const p = pages.get(i)
    return p ? { ref: p.ref, node: p.dict, getRotation: () => degrees(p.rotate) } : undefined
  }
  apply({ context: ctx }, pageOf)

  // the objects, then the index
  const parts: Uint8Array[] = []
  let pos = size
  const push = (u: Uint8Array) => { parts.push(u); pos += u.length }
  push(ascii('\n'))
  const offsets = new Map<number, { off: number; gen: number }>()
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    const n = ref.objectNumber
    if (n < oldSize && !changed.has(n)) continue
    offsets.set(n, { off: pos, gen: ref.generationNumber })
    push(ascii(`${n} ${ref.generationNumber} obj\n`))
    const body = new Uint8Array(obj.sizeInBytes()); obj.copyBytesInto(body, 0); push(body)
    push(ascii('\nendobj\n'))
  }
  const newSize = ctx.largestObjectNumber + 1
  const keep = (key: string) => { const v = doc.trailer.get(PDFName.of(key)); return v ? `/${key} ${v.toString()} ` : '' }
  // a hex ID is written as pdf-lib prints it (<…>); a literal one keeps its bytes
  const ids = (() => { const v = doc.trailer.get(PDFName.of('ID')); if (!v) return ''; const b = new Uint8Array(v.sizeInBytes()); v.copyBytesInto(b, 0); return '/ID ' + latin1(b) + ' ' })()
  const common = `${keep('Root')}${keep('Info')}${ids}/Prev ${doc.lastXref}`
  const nums = [...offsets.keys()].sort((a, b) => a - b)
  const runs: Array<[number, number]> = []
  for (const n of nums) { const last = runs[runs.length - 1]; if (last && last[0] + last[1] === n) last[1]++; else runs.push([n, 1]) }
  const xrefAt = pos
  if (!doc.lastWasStream) {
    // the free-list head first, as most writers start every section (some readers expect a section to start at 0)
    let t = 'xref\n0 1\n0000000000 65535 f\r\n'
    for (const [start, count] of runs) {
      t += `${start} ${count}\n`
      for (let n = start; n < start + count; n++) { const o = offsets.get(n)!; t += `${String(o.off).padStart(10, '0')} ${String(o.gen).padStart(5, '0')} n\r\n` }
    }
    t += `trailer\n<< /Size ${newSize} ${common} >>\nstartxref\n${xrefAt}\n%%EOF\n`
    push(ascii(t))
  } else {
    // the file indexes itself with cross-reference streams: the update does too (uncompressed, 1+4+2 byte rows)
    const self = newSize
    offsets.set(self, { off: xrefAt, gen: 0 })
    if (runs.length && runs[runs.length - 1][0] + runs[runs.length - 1][1] === self) runs[runs.length - 1][1]++
    else runs.push([self, 1])
    const rows: number[] = []
    for (const [start, count] of runs) for (let n = start; n < start + count; n++) {
      const o = offsets.get(n)!
      rows.push(1, (o.off >>> 24) & 255, (o.off >>> 16) & 255, (o.off >>> 8) & 255, o.off & 255, (o.gen >>> 8) & 255, o.gen & 255)
    }
    const index = runs.map(([s, c]) => `${s} ${c}`).join(' ')
    push(ascii(`${self} 0 obj\n<< /Type /XRef /Size ${self + 1} /W [1 4 2] /Index [${index}] /Length ${rows.length} ${common} >>\nstream\n`))
    push(Uint8Array.from(rows))
    push(ascii(`\nendstream\nendobj\nstartxref\n${xrefAt}\n%%EOF\n`))
  }
  if (pos > 0xffffffff) return null
  const out: Uint8Array & { done?: () => void } = new Uint8Array(pos - size)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  appendTimes.build = performance.now() - t0 - appendTimes.load
  // written: the index of the file as it now is, for the next save (its new objects, the new section and its size)
  out.done = () => {
    if (!cacheKey) return
    for (const [n, e] of offsets) doc.xref.set(n, { type: 1, offset: e.off, gen: e.gen })
    const trailer = doc.trailer
    trailer.set(PDFName.of('Size'), PDFNumber.of(doc.lastWasStream ? newSize + 1 : newSize))
    xrefCache = { key: cacheKey, size: pos, xref: doc.xref, trailer, lastXref: xrefAt, lastWasStream: doc.lastWasStream }
  }
  return out
}

// ---- the PDF editor's save (scripts/build-web.mjs: save-pdf.ts aeAppendSave, pdf-main.ts) ----

/** drawings a save can add this way: the pen and the shapes; not images, links, measures, signatures or replies */
const DRAW_KINDS = new Set(['ink', 'rect', 'ellipse', 'line', 'arrow', 'caret', 'polygon', 'note'])
const DELETE_KINDS = new Set(['ink', 'line', 'square', 'circle', 'polyline', 'polygon', 'highlight', 'underline', 'strikeout', 'squiggly'])
const empty = (v: unknown) => v == null || (Array.isArray(v) && v.length === 0)

/** what in a request keeps it from being appended (for 진단 정보) */
function whyNot(q: any): string {
  const out: string[] = []
  for (const [k, v] of Object.entries(q ?? {})) {
    if (['path', 'auto', 'annotationAuthor', 'markups', 'drawings', 'annotDeletes', 'protectionDirty'].includes(k)) continue
    if (v == null || v === false || v === 'keep' || (Array.isArray(v) && !v.length)) continue
    out.push(k)
  }
  const odd = (q?.drawings ?? []).filter((d: any) => !DRAW_KINDS.has(d.kind) || d.formFieldName || d.replyToSaved || d.replyToLocalId).map((d: any) => 'drawing:' + d.kind)
  const del = (q?.annotDeletes ?? []).filter((d: any) => !DELETE_KINDS.has(d.subtype)).map((d: any) => 'delete:' + d.subtype)
  return [...out, ...odd, ...del].join(', ') || '?'
}

/** whether a save request only adds and removes annotations (what an appended update can hold exactly) */
export function appendable(q: any): boolean {
  if (!q || (q.annotations ?? 'keep') !== 'keep' || q.copyOnly || q.protectionDirty === true || q.encryption || q.decryption) return false
  for (const k of ['noteEdits', 'formValues', 'stamps', 'textEdits', 'textInserts', 'imageEdits', 'redactions', 'formWidgetEdits', 'formFields', 'blankPages', 'rotations', 'deletedPages', 'pageOrder', 'staticFormFills', 'outline']) {
    if (!empty(q[k])) return false
  }
  if (q.metadata !== undefined || q.attachments !== undefined) return false
  if (!(q.drawings ?? []).every((d: any) => DRAW_KINDS.has(d.kind) && !d.formFieldName && !d.replyToSaved && !d.replyToLocalId)) return false
  if (!(q.annotDeletes ?? []).every((d: any) => DELETE_KINDS.has(d.subtype) && Number.isInteger(d.objNum))) return false
  return (q.drawings?.length ?? 0) + (q.markups?.length ?? 0) + (q.annotDeletes?.length ?? 0) > 0
}

;(globalThis as any).__aePdfAppend = async (path: string, request: any, apply: AppendApply): Promise<boolean> => {
  const target = remoteAppendTarget(path)
  if (!target) { if ((globalThis as any).__aeBigDoc?.(path)) note('저장: 큰 파일이 메모리에 올라가 있어 전체 저장'); return false }
  if (!appendable(request)) { note(`저장: 주석 외 변경이 있어 전체 저장 (${whyNot(request)})`); return false }
  const t0 = Date.now()
  const h: Handle = await (fs as any).promises.open(path, 'r')
  let bytes: Uint8Array | null
  try {
    const pages = [...(request.markups ?? []), ...(request.drawings ?? [])].map((x: any) => Number(x.pageIndex))
    bytes = await buildAppend(h, target.size, pages, (request.annotDeletes ?? []).map((d: any) => ({ pageIndex: d.pageIndex, objNum: d.objNum })), apply, path)
  } catch (e) {
    console.warn('[pdf append] full save instead:', e)
    note(`저장: 덧붙이기 불가 (${String((e as Error)?.message ?? e).slice(0, 120)}) → 전체 저장`)
    return false
  } finally { await h.close().catch(() => {}) }
  if (!bytes) { console.warn('[pdf append] full save instead'); note('저장: 덧붙이기 불가 → 전체 저장'); return false }
  const tw = Date.now()
  await target.commit(bytes)
  bytes.done?.()
  lastAppend = { path, oldSize: target.size, tail: bytes }
  console.info(`[pdf append] ${bytes.length} bytes added in ${Date.now() - t0} ms`)
  note(`저장: 덧붙이기 ${bytes.length} B, ${Date.now() - t0} ms (목록 읽기 ${Math.round(appendTimes.load)} · 만들기 ${Math.round(appendTimes.build)} · 쓰기 ${Date.now() - tw} ms)`)
  return true
}

/**
 * A big PDF's index read ahead, while nothing else goes on after it opens: its first save then only writes (it read
 * the index first: 7.5 s for a 200 MB file on an iPad, 진단 정보). Once per file version.
 */
let warmed = ''
;(globalThis as any).__aeWarmAppend = async (path: string): Promise<void> => {
  const target = remoteAppendTarget(path)
  if (!target) return
  const key = `${path}:${target.size}`
  if (warmed === key || (xrefCache?.key === path && xrefCache.size === target.size)) return
  warmed = key
  const t0 = Date.now()
  let h: Handle | null = null
  try {
    h = await (fs as any).promises.open(path, 'r')
    const doc = new Doc(new Reader(h!, target.size), PDFContext.create())
    await doc.load()
    if (!(xrefCache?.key === path && xrefCache.size === target.size)) {
      xrefCache = { key: path, size: target.size, xref: doc.xref, trailer: doc.trailer, lastXref: doc.lastXref, lastWasStream: doc.lastWasStream }
    }
    note(`저장 준비: 목록 미리 읽기 ${Date.now() - t0} ms`)
  } catch (e) {
    note(`저장 준비 실패: ${String((e as Error)?.message ?? e).slice(0, 100)}`)
  } finally { await h?.close().catch(() => {}) }
}

/**
 * The editor reopens the document after every save (App.tsx loadDoc). After an appended save the new file is the old
 * one plus the update: the bytes come from the document still open (pdf.js keeps them) and the update just written,
 * instead of 200 MB read from the device again. null: read the file as usual.
 */
let lastAppend: { path: string; oldSize: number; tail: Uint8Array } | null = null
;(globalThis as any).__aeReloadBytes = async (path: string, previous: any): Promise<Uint8Array | null> => {
  const a = lastAppend
  lastAppend = null
  if (!a || a.path !== path || typeof previous?.getData !== 'function') return null
  const t0 = Date.now()
  try {
    const old: Uint8Array = await previous.getData()
    if (old.length !== a.oldSize) return null
    const out = new Uint8Array(a.oldSize + a.tail.length)
    out.set(old, 0); out.set(a.tail, a.oldSize)
    note(`저장 후 다시 열기: 읽지 않고 이어 붙임 ${Date.now() - t0} ms`)
    return out
  } catch { return null }
}

// no OCR engine in the app: the PDF editor's automatic recognition pass does not run (App.tsx edit)
;(globalThis as any).__aeNoOcr = true

// ---- 필기 노트 (notebook-paper.ts) ----
/** a page added to a notebook (save-pdf.ts appendBlankPages) gets the notebook's paper */
;(globalThis as any).__aeNotebookPage = (doc: any, page: any) => {
  // the editor's own pdf-lib objects: its names are looked up through its own PDFName (a key of the catalog)
  const entries: Array<[any, any]> = doc?.catalog?.entries?.() ?? []
  const hit = entries.find(([k]) => String(k) === '/AENotebook')
  const paper = hit ? String(hit[1]).slice(1) : ''
  if (!PAPERS.includes(paper as Paper) || paper === 'plain') return
  const Name = hit![0].constructor as { of(n: string): unknown }
  const { width, height } = page.getSize()
  page.node.set(Name.of('Contents'), doc.context.register(doc.context.stream(paperOps(paper as Paper, width, height))))
}
/** the paper of a notebook ('lined', 'grid', …), null for any other PDF; read from the file's catalog only */
;(globalThis as any).__aeNotebookPaper = async (path: string): Promise<string | null> => {
  let h: any = null
  try {
    h = await (fs as any).promises.open(path, 'r')
    const size = Number((await h.stat()).size)
    const doc = new Doc(new Reader(h, size), PDFContext.create())
    await doc.load()
    const root = await doc.resolve(doc.trailer.get(PDFName.of('Root')))
    const v = root instanceof PDFDict ? root.get(PDFName.of('AENotebook')) : undefined
    return v ? String(v.toString()).slice(1) : null
  } catch { return null } finally { await h?.close?.().catch?.(() => {}) }
}

// ---- 필기 화면 (AllEditorPdfNative.swift): its pen strokes saved as an update at the end of the file ----
// The screen sends, for each page whose ink changed, all its strokes (PDF space): the page's Ink annotations are
// replaced by them. A few kilobytes are written instead of the whole file (PDFKit's own write took 11 s on 200 MB).
type InkStroke = { pts: number[]; color: number[]; width: number; marker?: boolean }
const n2 = (v: number) => (Math.round(v * 100) / 100).toString()
;(globalThis as any).__aeAppendInk = async (rel: string, dir: string, size: number, pages: Array<{ index: number; strokes: InkStroke[] }>): Promise<{ ok: boolean; size?: number; error?: string; ms?: number }> => {
  const t0 = Date.now()
  try {
    const h: Handle = {
      async read(buf, offset, length, position) { const got = await readFileRange(rel, position, length, dir); buf.set(got, offset); return { bytesRead: got.length } },
      async close() {},
    }
    const indices = pages.map((p) => p.index)
    const bytes = await buildAppend(h, size, indices, [], (pdfDoc, pageOf) => {
      const ctx = pdfDoc.context
      for (const pg of pages) {
        const page = pageOf(pg.index) as { ref: PDFRef; node: PDFDict } | undefined
        if (!page) continue
        for (const s of pg.strokes) {
          if (s.pts.length < 4) continue
          const xs = s.pts.filter((_, i) => i % 2 === 0), ys = s.pts.filter((_, i) => i % 2 === 1)
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
          for (const x of xs) { if (x < x0) x0 = x; if (x > x1) x1 = x }
          for (const y of ys) { if (y < y0) y0 = y; if (y > y1) y1 = y }
          const pad = s.width + 2
          const rect = [x0 - pad, y0 - pad, x1 + pad, y1 + pad]
          const [r, g, b] = s.color
          const ops = [`${n2(s.width)} w 1 J 1 j ${n2(r ?? 0)} ${n2(g ?? 0)} ${n2(b ?? 0)} RG`, `${n2(xs[0]!)} ${n2(ys[0]!)} m`]
          for (let i = 1; i < xs.length; i++) ops.push(`${n2(xs[i]!)} ${n2(ys[i]!)} l`)
          ops.push('S')
          if (s.marker) ops.unshift('/AEHL gs')
          const ap = ctx.stream(ops.join('\n'), {
            Type: 'XObject', Subtype: 'Form', BBox: rect,
            ...(s.marker ? { Resources: { ExtGState: { AEHL: { Type: 'ExtGState', CA: 0.35, ca: 0.35, BM: 'Multiply' } } } } : {}),
          })
          const annot = ctx.obj({
            Type: 'Annot', Subtype: 'Ink', Rect: rect, C: [r ?? 0, g ?? 0, b ?? 0], F: 4, P: page.ref, BS: { W: s.width },
            AP: { N: ctx.register(ap) }, InkList: [s.pts.map((v) => Math.round(v * 100) / 100)],
          })
          const ref = ctx.register(annot)
          const arr = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
          if (arr) arr.push(ref); else page.node.set(PDFName.of('Annots'), ctx.obj([ref]))
        }
      }
    }, 'native:' + rel, indices)
    if (!bytes) return { ok: false, error: 'not appendable' }
    await appendFileBytes(rel, bytes, size, dir)
    bytes.done?.()
    note(`필기 화면 덧붙여 저장: ${pages.length}쪽, ${bytes.length} B, ${Date.now() - t0} ms`)
    return { ok: true, size: size + bytes.length, ms: Date.now() - t0 }
  } catch (e) {
    note(`필기 화면 덧붙여 저장 실패: ${String((e as Error)?.message ?? e).slice(0, 160)}`)
    return { ok: false, error: String((e as Error)?.message ?? e) }
  }
}
