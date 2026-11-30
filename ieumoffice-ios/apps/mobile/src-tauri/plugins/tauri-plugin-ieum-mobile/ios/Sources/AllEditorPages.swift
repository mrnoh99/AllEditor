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
}

struct AEPageImageArgs: Decodable {
    let path: String
    let page: Int
    let width: Double
    let key: String?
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
                let w = max(16, min(a.width, 4096))
                let ratio = turned ? box.width / max(1, box.height) : box.height / max(1, box.width)
                let size = CGSize(width: w, height: (w * ratio).rounded())
                let format = UIGraphicsImageRendererFormat()
                format.scale = 1
                format.opaque = true
                let image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
                    UIColor.white.setFill()
                    ctx.fill(CGRect(origin: .zero, size: size))
                    let cg = ctx.cgContext
                    cg.saveGState()
                    // PDF space is y-up: flip, then scale the page (its display box) into the picture
                    cg.translateBy(x: 0, y: size.height)
                    cg.scaleBy(x: 1, y: -1)
                    let shown = turned ? CGSize(width: box.height, height: box.width) : box.size
                    cg.scaleBy(x: size.width / shown.width, y: size.height / shown.height)
                    page.draw(with: .cropBox, to: cg)
                    cg.restoreGState()
                }
                guard let data = image.jpegData(compressionQuality: 0.85) else { invoke.reject("no image"); return }
                invoke.resolve(["data": data.base64EncodedString()])
            }
        }
    }
}
