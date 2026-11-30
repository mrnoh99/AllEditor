import PDFKit
import Tauri
import UIKit

// A big PDF's page drawn by the iPad itself (PDFKit), for the PDF editor (office.rs AEFiles/pageImage): the scanned
// picture is decoded by the system (in hardware) instead of by JavaScript, as GoodNotes and the Files app draw a PDF.
// The document is opened once per file version (the key) and memory-mapped, so a 200 MB file costs little memory.

final class AEPageDocs {
    static let shared = AEPageDocs()
    private var path = "", key = "", doc: PDFDocument?
    private let lock = NSLock()
    func doc(_ p: String, key k: String) -> PDFDocument? {
        lock.lock(); defer { lock.unlock() }
        if p != path || k != key || doc == nil {
            doc = PDFDocument(url: URL(fileURLWithPath: p))
            path = p; key = k
        }
        return doc
    }
    /// the document open for this key (file version), if it is the one open now; nil otherwise
    func current(key k: String) -> PDFDocument? {
        lock.lock(); defer { lock.unlock() }
        return k == key ? doc : nil
    }
}

/// a PDF page drawn into a context of `size` (its crop box as shown, /Rotate applied), on white
func aeDrawPage(_ page: PDFPage, in cg: CGContext, size: CGSize) {
    let box = page.bounds(for: .cropBox)
    let turned = page.rotation % 180 != 0
    let shown = turned ? CGSize(width: box.height, height: box.width) : box.size
    cg.saveGState()
    cg.translateBy(x: 0, y: size.height)
    cg.scaleBy(x: 1, y: -1)
    cg.scaleBy(x: size.width / max(1, shown.width), y: size.height / max(1, shown.height))
    page.draw(with: .cropBox, to: cg)
    cg.restoreGState()
}

struct AEPageImageArgs: Decodable {
    let path: String
    let page: Int
    let width: Double
    let key: String?
    /// a part of the page only: "x,y,w,h" as fractions of the page as shown (a zoomed page's visible part, drawn sharp)
    let crop: String?
}

extension AllEditorOfficePlugin {
    @objc public func renderPageImage(_ invoke: Invoke) throws {
        let a = try invoke.parseArgs(AEPageImageArgs.self)
        DispatchQueue.global(qos: .userInitiated).async {
            autoreleasepool {
                guard let doc = AEPageDocs.shared.doc(a.path, key: a.key ?? ""), let page = doc.page(at: a.page) else {
                    invoke.reject("no such page"); return
                }
                // the crop box as the page is shown (its /Rotate applied), at the width asked for
                let box = page.bounds(for: .cropBox)
                let turned = page.rotation % 180 != 0
                let shown = turned ? CGSize(width: box.height, height: box.width) : box.size
                let w = max(16, min(a.width, 4096))
                // the part asked for (the whole page unless a crop is given)
                var part = CGRect(x: 0, y: 0, width: 1, height: 1)
                if let c = a.crop?.split(separator: ",").compactMap({ Double($0) }), c.count == 4, c[2] > 0, c[3] > 0 {
                    part = CGRect(x: max(0, c[0]), y: max(0, c[1]), width: min(1, c[2]), height: min(1, c[3]))
                }
                let partW = part.width * shown.width, partH = part.height * shown.height
                let size = CGSize(width: w, height: max(1, (w * partH / max(1, partW)).rounded()))
                let image: UIImage
                if a.crop == nil && w <= 480 {
                    // a small picture (a page coming into view, a neighbour drawn ahead): PDFKit's own thumbnail, which
                    // decodes a scan at the size needed instead of in full
                    // (laid on white: a JPEG has no see-through, and a clear thumbnail would come out black)
                    let thumb = page.thumbnail(of: size, for: .cropBox)
                    let format = UIGraphicsImageRendererFormat()
                    format.scale = 1
                    format.opaque = true
                    image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
                        UIColor.white.setFill()
                        ctx.fill(CGRect(origin: .zero, size: size))
                        thumb.draw(in: CGRect(origin: .zero, size: size))
                    }
                } else {
                    let format = UIGraphicsImageRendererFormat()
                    format.scale = 1
                    format.opaque = true
                    image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
                        UIColor.white.setFill()
                        ctx.fill(CGRect(origin: .zero, size: size))
                        let cg = ctx.cgContext
                        cg.saveGState()
                        // PDF space is y-up: flip, then scale the page (its display box) so the part fills the picture
                        cg.translateBy(x: 0, y: size.height)
                        cg.scaleBy(x: 1, y: -1)
                        let s = size.width / partW
                        cg.scaleBy(x: s, y: s)
                        cg.translateBy(x: -part.minX * shown.width, y: -(shown.height * (1 - part.maxY)))
                        page.draw(with: .cropBox, to: cg)
                        cg.restoreGState()
                    }
                }
                guard let data = image.jpegData(compressionQuality: 0.85) else { invoke.reject("no image"); return }
                invoke.resolve(["data": data.base64EncodedString()])
            }
        }
    }
}
