import PDFKit
import UIKit
import WebKit

// Native pages (HANDOFF-PDF.md §4, stage 1): a big PDF's pages drawn by UIKit/PDFKit the way GoodNotes and the Files app
// draw them — in tiles, sharp at any zoom — under the web page's own content. WebKit backs the PDF editor's scrolling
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

/// CATiledLayer without its fade-in: a tile appears as soon as it is drawn, over the page's small picture
final class AEFastTiledLayer: CATiledLayer {
    override class func fadeDuration() -> CFTimeInterval { 0 }
}

/// a page's sharp drawing, tile by tile on background threads, at the size it has on the screen
final class AETiledPageView: UIView {
    override class var layerClass: AnyClass { AEFastTiledLayer.self }
    private let lock = NSLock()
    private var _page: PDFPage?
    private var _size = CGSize.zero
    func set(page: PDFPage, size: CGSize) {
        lock.lock(); _page = page; _size = size; lock.unlock()
    }
    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        isUserInteractionEnabled = false
        contentScaleFactor = UIScreen.main.scale
        let t = layer as! CATiledLayer
        t.tileSize = CGSize(width: 512, height: 512)
        t.levelsOfDetail = 1
        t.levelsOfDetailBias = 0
    }
    required init?(coder: NSCoder) { fatalError() }
    override func draw(_ rect: CGRect) {
        lock.lock(); let page = _page, size = _size; lock.unlock()
        guard let page, size.width > 0, let cg = UIGraphicsGetCurrentContext() else { return }
        cg.setFillColor(UIColor.white.cgColor)
        cg.fill(rect)
        aeDrawPage(page, in: cg, size: size)
    }
}

/// one page: its small picture (at once) and the tiled sharp drawing over it
final class AEPageCell: UIView {
    let thumb = UIImageView()
    let tiles = AETiledPageView(frame: .zero)
    var index = -1
    var laidSize = CGSize.zero
    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .white
        thumb.contentMode = .scaleToFill
        addSubview(thumb)
        addSubview(tiles)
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

    /// moving (a pinch): the cell is only scaled, its tiles kept; settled: laid out at its size, tiles drawn anew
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
                cell.tiles.frame = cell.bounds
                cell.tiles.set(page: page, size: frame.size)
                cell.tiles.layer.contents = nil
                cell.tiles.setNeedsDisplay()
                // a zoomed page: a sharper picture under the tiles while they are drawn again (half the screen's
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

    private func teardown(report r: Bool) {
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
