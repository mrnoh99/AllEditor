import UIKit
import WebKit

// The pen stroke being written, drawn by the iPad itself (as PencilKit draws ink): the PDF editor's pen layer
// (shim/runtime/pdf-pencil.ts) tells where the pages are, the pen's color and width, and whether the pen is out
// (message "aeInk"); while it is, the Pencil's touches over the pages are also followed here and the line is drawn
// on a layer over the web view at once, with the Pencil's predicted points ahead of it — no waiting for the page's
// events. The web view still gets every touch and keeps the stroke; this layer lets go of it as the stroke ends.

final class AEInkRecognizer: UIGestureRecognizer {
    var onTouches: ((Set<UITouch>, UIEvent, UITouch.Phase) -> Void)?
    override init(target: Any?, action: Selector?) {
        super.init(target: target, action: action)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
        allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
    }
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { onTouches?(touches, event, .began) }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) { onTouches?(touches, event, .moved) }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { onTouches?(touches, event, .ended); state = .failed }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { onTouches?(touches, event, .cancelled); state = .failed }
    override func reset() { super.reset() }
}

final class AELiveInk: NSObject, WKScriptMessageHandler, UIGestureRecognizerDelegate {
    static let shared = AELiveInk()
    weak var webView: WKWebView?
    private let layer = CAShapeLayer()
    private var on = false
    private var area = CGRect.zero
    private var color = UIColor.red.cgColor
    private var width: CGFloat = 2
    private var points: [CGPoint] = []
    private var drawing = false

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any] else { return }
        // the stroke being written became a shape (held still at its end): the page draws the shape, this layer lets go
        if (m["clear"] as? Bool) == true { drawing = false; clear(); return }
        on = (m["on"] as? Bool) ?? false
        if let r = m["rect"] as? [Double], r.count == 4 { area = CGRect(x: r[0], y: r[1], width: r[2], height: r[3]) }
        if let w = m["width"] as? Double { width = CGFloat(max(0.5, w)) }
        if let c = m["color"] as? [Double], c.count >= 3 { color = UIColor(red: c[0], green: c[1], blue: c[2], alpha: 1).cgColor }
        if !on { clear() }
    }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    func install(_ webView: WKWebView) {
        self.webView = webView
        layer.fillColor = nil
        layer.lineCap = .round
        layer.lineJoin = .round
        layer.zPosition = 1000
        webView.layer.addSublayer(layer)
        let rec = AEInkRecognizer(target: nil, action: nil)
        rec.delegate = self
        rec.onTouches = { [weak self] touches, event, phase in self?.handle(touches, event, phase) }
        webView.addGestureRecognizer(rec)
    }

    private func handle(_ touches: Set<UITouch>, _ event: UIEvent, _ phase: UITouch.Phase) {
        guard let wv = webView, let t = touches.first else { return }
        switch phase {
        case .began:
            let p = t.location(in: wv)
            guard on, area.contains(p) else { drawing = false; return }
            drawing = true
            points = [p]
            layer.strokeColor = color
            layer.lineWidth = width
            redraw(predicted: [])
        case .moved:
            guard drawing else { return }
            for c in event.coalescedTouches(for: t) ?? [t] { points.append(c.location(in: wv)) }
            let ahead = (event.predictedTouches(for: t) ?? []).map { $0.location(in: wv) }
            redraw(predicted: ahead)
        default:
            guard drawing else { return }
            drawing = false
            // the page draws the kept stroke from its next frame: this one goes a moment later
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in
                guard let self, !self.drawing else { return }
                self.clear()
            }
        }
    }

    private func redraw(predicted: [CGPoint]) {
        let path = UIBezierPath()
        guard let first = points.first else { return }
        path.move(to: first)
        for p in points.dropFirst() { path.addLine(to: p) }
        for p in predicted { path.addLine(to: p) }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.path = path.cgPath
        CATransaction.commit()
    }

    private func clear() {
        points = []
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.path = nil
        CATransaction.commit()
    }
}

func aeInstallLiveInk(_ webView: WKWebView) {
    let start = {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "aeInk")
        webView.configuration.userContentController.add(AELiveInk.shared, name: "aeInk")
        AELiveInk.shared.install(webView)
    }
    if Thread.isMainThread { start() } else { DispatchQueue.main.async(execute: start) }
}
