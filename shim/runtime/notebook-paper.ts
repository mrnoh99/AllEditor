// 필기 노트: a PDF made for writing with the Pencil. Its pages carry the paper (lines, a grid or dots) as part of the
// page itself, so the eraser never takes it away and every PDF reader shows it; the catalog names the paper
// (/AENotebook), so a page added later (the ribbon's 페이지 추가) gets the same one (pdf-pencil.ts).
export type Paper = 'plain' | 'lined' | 'grid' | 'dots'
export const PAPERS: Paper[] = ['plain', 'lined', 'grid', 'dots']
/** A4 in PDF points */
export const A4: [number, number] = [595.28, 841.89]

const f = (n: number) => (Math.round(n * 100) / 100).toString()

/** the page's drawing (PDF content-stream operators) for a paper on a page of this size */
export function paperOps(paper: Paper, w: number, h: number): string {
  const ops: string[] = []
  if (paper === 'lined') {
    // ruled lines 8 mm apart under a wider top margin, a light blue as on paper
    const gap = 22.68, top = h - 64, bottom = 36
    ops.push('0.72 0.82 0.93 RG 0.6 w')
    for (let y = top; y >= bottom; y -= gap) ops.push(`36 ${f(y)} m ${f(w - 36)} ${f(y)} l S`)
    ops.push('0.95 0.62 0.62 RG 0.6 w', `64 ${f(h - 20)} m 64 20 l S`) // the margin line
  } else if (paper === 'grid') {
    // 5 mm squares
    const s = 14.17, x0 = 22, y0 = 22, x1 = w - 22, y1 = h - 22
    ops.push('0.84 0.86 0.9 RG 0.4 w')
    for (let x = x0; x <= x1 + 0.01; x += s) ops.push(`${f(x)} ${f(y0)} m ${f(x)} ${f(y1)} l S`)
    for (let y = y0; y <= y1 + 0.01; y += s) ops.push(`${f(x0)} ${f(y)} m ${f(x1)} ${f(y)} l S`)
  } else if (paper === 'dots') {
    // a dot every 5 mm (a round cap on a line of no length is a dot)
    const s = 14.17
    ops.push('0.55 0.57 0.62 RG 1.5 w 1 J')
    for (let y = 22; y <= h - 22; y += s) for (let x = 22; x <= w - 22; x += s) ops.push(`${f(x)} ${f(y)} m ${f(x)} ${f(y)} l`)
    ops.push('S')
  }
  return ops.join('\n')
}

/** a new notebook: one page of the paper, as PDF file bytes */
export function notebookPdf(paper: Paper, landscape: boolean): Uint8Array {
  const [w, h] = landscape ? [A4[1], A4[0]] : A4
  const content = paperOps(paper, w, h)
  const objs = [
    `<< /Type /Catalog /Pages 2 0 R /AENotebook /${paper} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(w)} ${f(h)}] /Contents 4 0 R /Resources << >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Title (Notebook) /Creator (AllEditor) /Producer (AllEditor) >>`,
  ]
  let out = '%PDF-1.4\n'
  const offs: number[] = []
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f\r\n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n\r\n`).join('')
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  const u = new Uint8Array(out.length)
  for (let i = 0; i < out.length; i++) u[i] = out.charCodeAt(i)
  return u
}
