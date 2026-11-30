import PDFKit
import UIKit
import WebKit

// Native pages (HANDOFF-PDF.md §4, stage 1): a big PDF's pages drawn by UIKit/PDFKit the way GoodNotes and the Files app
// draw them — sharp at any zoom — under the web page's own content. WebKit backs the PDF editor's scrolling
// element (.pdf-scroll) with a native UIScrollView; a container put at the back of that scroll view moves with it,
// frame for frame, without any JavaScript while scrolling. The web keeps everything else on top: ink, annotations, the
// text layer, the lasso, menus.
//
// Messages "aePages" from shim/runtime/native-pages.ts:
//   {on:false}  — nothing to show (another tab, a small PDF, night mode, switched off)
//   {on:true, key, sc:[x,y,w,h] (the scroller in the top page's CSS px), sh, sw (its scroll size),
//    pages:[[index, x, y, w, h], ...] (in the scroller's content), moving (a pinch is going on)}
// Answers to every frame: {type:'ae-pages', mode:'embed'|'none', reason}. Only on 'embed' does the web hide its own
// page pictures; on 'none' it keeps drawing them, so nothing is lost if the scroll view cannot be found.

/// one page: its small picture (at once), and over it the part on the screen drawn at the screen's resolution once the
/// pages stop moving (a CATiledLayer drew no tiles inside WebKit's scroll view on the iPad: pages stayed blurry or white)
final class AEPageCell: UIView {
    let thumb = UIImageView()
    let detail = UIImageView()
    var index = -1
    var laidSize = CGSize.zero
    var detailKey = ""
    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .white
        thumb.contentMode = .scaleToFill
        detail.contentMode = .scaleToFill
        addSubview(thumb)
        addSubview(detail)
    }
    required init?(coder: NSCoder) { fatalError() }
}

final class AENativePages: NSObject, WKScriptMessageHandler {
    static let shared = AENativePages()
    weak var webView: WKWebView?
    private weak var host: UIScrollView?
    private var container: UIView?
    private var cells: [Int: AEPageCell] = [:]
    private var doc: PDFDocument?
    private var key = ""
    private var reported = ""
    private let thumbQueue = DispatchQueue(label: "alleditor.pages.thumbs", qos: .userInitiated)
    private let detailQueue = DispatchQueue(label: "alleditor.pages.detail", qos: .userInitiated)
    private var scrollWatch: NSKeyValueObservation?
    private var detailWork: DispatchWorkItem?
    private var detailGen = 0
    private var notes = 0

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any], let wv = webView else { return }
        // stage 2: a pinch going on (shim/runtime/pinch.ts): the whole page layer zoomed with the fingers about their
        // point, as the editor stretches its own pages; laid out anew with the next ordinary message
        if let pz = m["pinch"] as? [Double], pz.count == 3 {
            guard let c = container else { return }
            let k = CGFloat(pz[0]), o = CGPoint(x: pz[1], y: pz[2]), mid = CGPoint(x: c.bounds.midX, y: c.bounds.midY)
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            c.transform = CGAffineTransform(translationX: o.x - mid.x, y: o.y - mid.y).scaledBy(x: k, y: k).translatedBy(x: mid.x - o.x, y: mid.y - o.y)
            CATransaction.commit()
            return
        }
        guard (m["on"] as? Bool) == true else { teardown(report: true); return }
        guard let k = m["key"] as? String, let d = AEPageDocs.shared.current(key: k) else {
            teardown(report: false); report("none", "the document is not open on the device yet"); return
        }
        if d !== doc || k != key {
            for c in cells.values { c.removeFromSuperview() }
            cells = [:]; doc = d; key = k
        }
        let sc = (m["sc"] as? [Double]) ?? []
        let sh = (m["sh"] as? Double) ?? 0
        if host == nil || container?.superview !== host || host?.window == nil {
            container?.removeFromSuperview(); container = nil; host = nil
            guard sc.count == 4, let found = findScroller(in: wv, rect: sc, scrollHeight: sh) else {
                report("none", "no native scroll view for the pages"); return
            }
            host = found
            let c = UIView(frame: CGRect(origin: .zero, size: found.contentSize))
            c.isUserInteractionEnabled = false
            c.backgroundColor = .clear
            // always behind the web content of the scroll view, whatever order WebKit gives its own views
            c.layer.zPosition = -1000
            found.insertSubview(c, at: 0)
            container = c
            scrollWatch = found.observe(\.contentOffset, options: []) { [weak self] _, _ in self?.detailLater() }
        }
        guard let c = container else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        c.transform = .identity
        c.frame = CGRect(origin: .zero, size: host?.contentSize ?? c.bounds.size)
        CATransaction.commit()
        let moving = (m["moving"] as? Bool) ?? false
        var keep = Set<Int>()
        for case let p as [Double] in (m["pages"] as? [Any]) ?? [] where p.count == 5 {
            let i = Int(p[0])
            guard let page = d.page(at: i) else { continue }
            keep.insert(i)
            let frame = CGRect(x: p[1], y: p[2], width: p[3], height: p[4])
            let cell = cells[i] ?? makeCell(i, page)
            place(cell, frame, page, moving)
        }
        for (i, cell) in cells where !keep.contains(i) { cell.removeFromSuperview(); cells[i] = nil }
        report("embed", "")
        detailLater()
    }

    private func makeCell(_ i: Int, _ page: PDFPage) -> AEPageCell {
        let cell = AEPageCell(frame: .zero)
        cell.index = i
        container?.addSubview(cell)
        cells[i] = cell
        // the small picture first (PDFKit's thumbnail decodes a scan at the size needed)
        thumbQueue.async { [weak cell] in
            let box = page.bounds(for: .cropBox)
            let turned = page.rotation % 180 != 0
            let ratio = turned ? box.width / max(1, box.height) : box.height / max(1, box.width)
            let img = page.thumbnail(of: CGSize(width: 360, height: (360 * ratio).rounded()), for: .cropBox)
            DispatchQueue.main.async { if let cell, (cell.thumb.image?.size.width ?? 0) < img.size.width { cell.thumb.image = img } }
        }
        return cell
    }

    /// moving (a pinch): the cell is only scaled; settled: laid out at its size, its sharp part drawn anew (drawDetail)
    private func place(_ cell: AEPageCell, _ frame: CGRect, _ page: PDFPage, _ moving: Bool) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if moving && cell.laidSize.width > 0 {
            cell.bounds = CGRect(origin: .zero, size: cell.laidSize)
            cell.transform = CGAffineTransform(scaleX: frame.width / cell.laidSize.width, y: frame.height / max(1, cell.laidSize.height))
            cell.center = CGPoint(x: frame.midX, y: frame.midY)
        } else {
            cell.transform = .identity
            cell.frame = frame
            if cell.laidSize != frame.size {
                cell.laidSize = frame.size
                cell.thumb.frame = cell.bounds
                cell.detail.image = nil
                cell.detailKey = ""
                // a zoomed page: a sharper picture under the sharp part while it is drawn again (half the screen's
                // resolution, at most 1400 px), so the page never goes back to the small first one
                let want = min(1400, frame.width * UIScreen.main.scale * 0.5)
                if want > 380 && (cell.thumb.image?.size.width ?? 0) < want * 0.9 {
                    let size = frame.size
                    thumbQueue.async { [weak cell] in
                        let img = page.thumbnail(of: CGSize(width: want, height: (want * size.height / max(1, size.width)).rounded()), for: .cropBox)
                        DispatchQueue.main.async {
                            guard let cell, cell.laidSize == size else { return }
                            cell.thumb.image = img
                        }
                    }
                }
            }
        }
        CATransaction.commit()
    }

    /// the UIScrollView WebKit made for the pages' scrolling element: where the element is, as big as its content
    private func findScroller(in wv: WKWebView, rect sc: [Double], scrollHeight: Double) -> UIScrollView? {
        let z = wv.scrollView.zoomScale, off = wv.scrollView.contentOffset
        let target = CGRect(x: sc[0] * z - off.x, y: sc[1] * z - off.y, width: sc[2] * z, height: sc[3] * z)
        var best: (UIScrollView, CGFloat)?
        func walk(_ v: UIView) {
            for s in v.subviews {
                if let sv = s as? UIScrollView, sv !== wv.scrollView {
                    let f = sv.convert(sv.bounds, to: wv)
                    let d = abs(f.minX - target.minX) + abs(f.minY - target.minY) + abs(f.width - target.width) + abs(f.height - target.height)
                    let hOK = scrollHeight <= 0 || abs(sv.contentSize.height - CGFloat(scrollHeight) * z) <= max(8, CGFloat(scrollHeight) * z * 0.02)
                    if d < 24 && hOK && (best == nil || d < best!.1) { best = (sv, d) }
                }
                walk(s)
            }
        }
        walk(wv.scrollView)
        return best?.0
    }

    /// the visible part of each page, drawn sharp a moment after the pages stop moving
    private func detailLater() {
        detailWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.drawDetail() }
        detailWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15, execute: w)
    }

    private func drawDetail() {
        guard let host, let c = container, c.transform.isIdentity, let d = doc else { return }
        let scale = UIScreen.main.scale
        let view = host.bounds // the visible part, in the scroll view's content (= the container's) coordinates
        let around = view.insetBy(dx: -view.width * 0.15, dy: -view.height * 0.25)
        detailGen += 1
        let gen = detailGen
        for cell in cells.values {
            let f = cell.frame
            guard f.intersects(around), cell.laidSize.width > 0, let page = d.page(at: cell.index) else { continue }
            // the small picture is sharp enough for a page shown small
            if f.width * scale <= (cell.thumb.image?.size.width ?? 0) * 1.1 { cell.detail.image = nil; cell.detailKey = ""; continue }
            let part = f.intersection(around).offsetBy(dx: -f.minX, dy: -f.minY).integral.intersection(CGRect(origin: .zero, size: f.size))
            guard part.width > 1, part.height > 1 else { continue }
            var k = scale
            if part.width * part.height * k * k > 20_000_000 { k = (20_000_000 / (part.width * part.height)).squareRoot() }
            let key = "\(Int(part.minX)),\(Int(part.minY)),\(Int(part.width)),\(Int(part.height)),\(Int(f.width))"
            if cell.detailKey == key { continue }
            let full = CGSize(width: f.width * k, height: f.height * k)
            let px = CGSize(width: (part.width * k).rounded(), height: (part.height * k).rounded())
            let laid = cell.laidSize
            detailQueue.async { [weak self, weak cell] in
                guard let self, self.detailGen == gen else { return }
                let t0 = CACurrentMediaTime()
                let format = UIGraphicsImageRendererFormat()
                format.scale = 1
                format.opaque = true
                let img = UIGraphicsImageRenderer(size: px, format: format).image { ctx in
                    UIColor.white.setFill()
                    ctx.fill(CGRect(origin: .zero, size: px))
                    let cg = ctx.cgContext
                    cg.translateBy(x: -part.minX * k, y: -part.minY * k)
                    aeDrawPage(page, in: cg, size: full)
                }
                let ms = Int((CACurrentMediaTime() - t0) * 1000)
                DispatchQueue.main.async {
                    guard let cell, cell.laidSize == laid, self.detailGen == gen || cell.detailKey.isEmpty else { return }
                    CATransaction.begin()
                    CATransaction.setDisableActions(true)
                    cell.detail.frame = part
                    cell.detail.image = img
                    CATransaction.commit()
                    cell.detailKey = key
                    if self.notes < 8 { self.notes += 1; self.note("기기 페이지 선명하게: \(Int(px.width))×\(Int(px.height)) px, \(ms) ms") }
                }
            }
        }
    }

    /// a line in 진단 정보 (shim/runtime/native-pages.ts writes it)
    private func note(_ text: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["type": "ae-pages-note", "text": text]),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "(function f(w){try{w.postMessage(\(json),'*')}catch(e){}for(var i=0;i<w.frames.length;i++)f(w.frames[i])})(window)"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private func teardown(report r: Bool) {
        scrollWatch = nil
        detailWork?.cancel()
        for c in cells.values { c.removeFromSuperview() }
        cells = [:]
        container?.removeFromSuperview(); container = nil; host = nil
        if r { report("none", "off") }
    }

    private func report(_ mode: String, _ reason: String) {
        let sig = mode + "|" + reason
        if sig == reported { return }
        reported = sig
        guard let data = try? JSONSerialization.data(withJSONObject: ["type": "ae-pages", "mode": mode, "reason": reason]),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "(function f(w){try{w.postMessage(\(json),'*')}catch(e){}for(var i=0;i<w.frames.length;i++)f(w.frames[i])})(window)"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }
}

func aeInstallNativePages(_ webView: WKWebView) {
    let start = {
        AENativePages.shared.webView = webView
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "aePages")
        webView.configuration.userContentController.add(AENativePages.shared, name: "aePages")
    }
    if Thread.isMainThread { start() } else { DispatchQueue.main.async(execute: start) }
}
