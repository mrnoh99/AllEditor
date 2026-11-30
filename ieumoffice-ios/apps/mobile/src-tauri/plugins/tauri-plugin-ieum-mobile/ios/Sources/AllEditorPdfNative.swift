import PDFKit
import PencilKit
import Tauri
import UIKit
import WebKit

// 필기 화면: a PDF opened in the app's own screen, the way GoodNotes shows one (HANDOFF-PDF.md §7). The pages are
// PDFKit's (PDFView: tiled drawing, smooth paging and zoom, any size of file); the ink is PencilKit's, one canvas over
// each page (PDFPageOverlayViewProvider), with Apple's tool picker (pen, highlighter, eraser, lasso, ruler). The pen
// strokes already in the file (Ink annotations) are taken into the canvases when a page shows, so the eraser and the
// lasso work on them too; saving writes every canvas back as Ink annotations (PDFDocument.write, then a coordinated
// replace for iCloud). 편집기 hands the file to the web editor (AI, text, forms): shim/home/home.ts.
//
// Messages to the home page: {type:'ae-native-pdf', action:'closed'|'editor', saved, size} and
// {type:'ae-native-note', text} (진단 정보).

struct AEOpenPdfArgs: Decodable {
    let path: String
    let title: String?
    let coordinated: Bool?
}

enum AEPdfNative {
    static weak var webView: WKWebView?

    static func post(_ body: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: body), let json = String(data: data, encoding: .utf8) else { return }
        let js = "(function f(w){try{w.postMessage(\(json),'*')}catch(e){}for(var i=0;i<w.frames.length;i++)f(w.frames[i])})(window)"
        DispatchQueue.main.async { webView?.evaluateJavaScript(js, completionHandler: nil) }
    }

    static func note(_ text: String) { post(["type": "ae-native-note", "text": text]) }

    /// `from` put in place of `to` under a file coordinator (iCloud sees one finished change), else moved directly
    static func replace(_ from: URL, _ to: URL, coordinated: Bool) throws {
        let fm = FileManager.default
        if coordinated {
            let coordinator = NSFileCoordinator(filePresenter: nil)
            var coordError: NSError?
            var opError: Error?
            coordinator.coordinate(writingItemAt: to, options: .forReplacing, error: &coordError) { dest in
                do {
                    if fm.fileExists(atPath: dest.path) { _ = try fm.replaceItemAt(dest, withItemAt: from) } else { try fm.moveItem(at: from, to: dest) }
                } catch { opError = error }
            }
            if let e = coordError ?? (opError as NSError?) { try? fm.removeItem(at: from); throw e }
            return
        }
        if fm.fileExists(atPath: to.path) { _ = try fm.replaceItemAt(to, withItemAt: from) } else { try fm.moveItem(at: from, to: to) }
    }
}

func aeInstallNativePdf(_ webView: WKWebView) {
    AEPdfNative.webView = webView
}

extension AllEditorOfficePlugin {
    @objc public func openPdfNative(_ invoke: Invoke) throws {
        let a = try invoke.parseArgs(AEOpenPdfArgs.self)
        DispatchQueue.main.async {
            guard #available(iOS 16.0, *) else { invoke.reject("needs iPadOS 16"); return }
            guard let root = AEPdfNative.webView?.window?.rootViewController else { invoke.reject("no window"); return }
            let t0 = CACurrentMediaTime()
            guard let doc = PDFDocument(url: URL(fileURLWithPath: a.path)) else { invoke.reject("cannot open the PDF"); return }
            if doc.isLocked { invoke.reject("locked"); return } // a password: the web editor asks for it
            let vc = AEPdfNoteController(doc: doc, path: a.path, title: a.title ?? "", coordinated: a.coordinated ?? false)
            vc.modalPresentationStyle = .fullScreen
            var top = root
            while let p = top.presentedViewController { top = p }
            top.present(vc, animated: false)
            AEPdfNative.note("필기 화면 열기: \(doc.pageCount)쪽, \(Int((CACurrentMediaTime() - t0) * 1000)) ms")
            invoke.resolve(["ok": true])
        }
    }
}

@available(iOS 16.0, *)
final class AEPdfNoteController: UIViewController, PDFPageOverlayViewProvider, PKCanvasViewDelegate {
    enum Tool { case pen, eraser, marker, lasso }
    let doc: PDFDocument
    let path: String
    let titleText: String
    let coordinated: Bool
    private let pdfView = PDFView()
    private let thumbs = PDFThumbnailView()
    private var thumbsWidth: NSLayoutConstraint?
    private let top = UIView()
    private let toolRow = UIStackView()
    private let optionRow = UIStackView()
    private let status = UILabel()
    private let titleButton = UIButton(configuration: .plain())
    private var writeButton: UIButton?
    private var toolButtons: [Tool: UIButton] = [:]
    /// a canvas per page while it shows, the drawing of every page touched, the pages whose Ink was taken in —
    /// all by the page itself (pages are copied, moved and deleted)
    private var canvases: [ObjectIdentifier: PKCanvasView] = [:]
    private var drawings: [ObjectIdentifier: PKDrawing] = [:]
    private var taken = Set<ObjectIdentifier>()
    private var dirty = false
    private var writing = true
    private var pencilOnly = true
    private var tool: Tool = .pen
    private var penColor = UIColor(red: 0.86, green: 0.22, blue: 0.18, alpha: 1)
    private var penWidth: CGFloat = 2
    private var markerColor = UIColor(red: 1, green: 0.85, blue: 0.2, alpha: 1)
    private var markerWidth: CGFloat = 14
    private let penColors: [UIColor] = [.black, UIColor(red: 0.86, green: 0.22, blue: 0.18, alpha: 1), UIColor(red: 0.16, green: 0.42, blue: 1, alpha: 1), UIColor(red: 0.13, green: 0.6, blue: 0.3, alpha: 1), UIColor(red: 1, green: 0.6, blue: 0, alpha: 1)]
    private let markerColors: [UIColor] = [UIColor(red: 1, green: 0.85, blue: 0.2, alpha: 1), UIColor(red: 0.5, green: 0.9, blue: 0.4, alpha: 1), UIColor(red: 1, green: 0.5, blue: 0.75, alpha: 1), UIColor(red: 0.45, green: 0.8, blue: 1, alpha: 1)]

    init(doc: PDFDocument, path: String, title: String, coordinated: Bool) {
        self.doc = doc; self.path = path; self.titleText = title; self.coordinated = coordinated
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(white: 0.16, alpha: 1)
        buildTop()
        thumbs.translatesAutoresizingMaskIntoConstraints = false
        pdfView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(thumbs)
        view.addSubview(pdfView)
        thumbsWidth = thumbs.widthAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            thumbs.topAnchor.constraint(equalTo: top.bottomAnchor),
            thumbs.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            thumbs.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            thumbsWidth!,
            pdfView.topAnchor.constraint(equalTo: top.bottomAnchor),
            pdfView.leadingAnchor.constraint(equalTo: thumbs.trailingAnchor),
            pdfView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            pdfView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        pdfView.backgroundColor = UIColor(white: 0.16, alpha: 1)
        pdfView.pageOverlayViewProvider = self
        pdfView.isInMarkupMode = true // the Pencil draws on the page overlays, a finger scrolls and zooms
        pdfView.displayMode = .singlePageContinuous
        pdfView.displayDirection = .vertical
        pdfView.pageShadowsEnabled = true
        pdfView.document = doc
        pdfView.autoScales = true
        pdfView.maxScaleFactor = 8
        thumbs.pdfView = pdfView
        thumbs.layoutMode = .vertical
        thumbs.thumbnailSize = CGSize(width: 90, height: 120)
        thumbs.backgroundColor = UIColor(white: 0.12, alpha: 1)
        NotificationCenter.default.addObserver(self, selector: #selector(pageChanged), name: .PDFViewPageChanged, object: pdfView)
        NotificationCenter.default.addObserver(self, selector: #selector(appLeaving), name: UIApplication.didEnterBackgroundNotification, object: nil)
        pageChanged()
        applyTool()
    }

    // MARK: the bars (GoodNotes' layout: navigation and document actions above, the tools under them)

    private func icon(_ symbol: String, _ label: String, _ action: Selector) -> UIButton {
        var c = UIButton.Configuration.plain()
        c.image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .regular))
        c.baseForegroundColor = UIColor.systemBlue
        let b = UIButton(configuration: c)
        b.accessibilityLabel = label
        b.addTarget(self, action: action, for: .touchUpInside)
        b.widthAnchor.constraint(equalToConstant: 44).isActive = true
        return b
    }

    private func buildTop() {
        top.translatesAutoresizingMaskIntoConstraints = false
        top.backgroundColor = UIColor(red: 0.2, green: 0.25, blue: 0.35, alpha: 1)
        view.addSubview(top)
        let nav = UIView()
        nav.translatesAutoresizingMaskIntoConstraints = false
        let tools = UIView()
        tools.translatesAutoresizingMaskIntoConstraints = false
        tools.backgroundColor = UIColor(white: 0.2, alpha: 1)
        top.addSubview(nav); top.addSubview(tools)
        NSLayoutConstraint.activate([
            top.topAnchor.constraint(equalTo: view.topAnchor),
            top.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            top.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            nav.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            nav.leadingAnchor.constraint(equalTo: top.safeAreaLayoutGuide.leadingAnchor, constant: 6),
            nav.trailingAnchor.constraint(equalTo: top.safeAreaLayoutGuide.trailingAnchor, constant: -6),
            nav.heightAnchor.constraint(equalToConstant: 50),
            tools.topAnchor.constraint(equalTo: nav.bottomAnchor),
            tools.leadingAnchor.constraint(equalTo: top.leadingAnchor),
            tools.trailingAnchor.constraint(equalTo: top.trailingAnchor),
            tools.heightAnchor.constraint(equalToConstant: 54),
            tools.bottomAnchor.constraint(equalTo: top.bottomAnchor),
        ])
        // left: back, pages, share · middle: the title (its menu) · right: undo, redo, add page, writing off, more
        let left = UIStackView(arrangedSubviews: [
            icon("chevron.left", "홈", #selector(closeTapped)),
            icon("square.grid.2x2", "페이지 목록", #selector(thumbsTapped)),
            icon("square.and.arrow.up", "공유", #selector(shareTapped)),
        ])
        let write = icon("pencil.slash", "쓰기 끄기", #selector(writeTapped))
        writeButton = write
        let more = icon("ellipsis", "더 보기", #selector(noop))
        more.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in done(self?.moreMenu() ?? []) }])
        more.showsMenuAsPrimaryAction = true
        status.textColor = UIColor(white: 0.85, alpha: 1)
        status.font = .systemFont(ofSize: 13)
        let right = UIStackView(arrangedSubviews: [status, icon("arrow.uturn.backward", "실행 취소", #selector(undoTapped)),
                                                   icon("arrow.uturn.forward", "다시 실행", #selector(redoTapped)),
                                                   icon("doc.badge.plus", "페이지 추가", #selector(addPageTapped)), write, more])
        for r in [left, right] { r.axis = .horizontal; r.alignment = .center; r.spacing = 4; r.translatesAutoresizingMaskIntoConstraints = false; nav.addSubview(r) }
        var tc = UIButton.Configuration.plain()
        tc.title = titleText
        tc.baseForegroundColor = .white
        tc.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { a in var a = a; a.font = .systemFont(ofSize: 17, weight: .semibold); return a }
        titleButton.configuration = tc
        titleButton.translatesAutoresizingMaskIntoConstraints = false
        titleButton.titleLabel?.lineBreakMode = .byTruncatingMiddle
        titleButton.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in done(self?.moreMenu() ?? []) }])
        titleButton.showsMenuAsPrimaryAction = true
        nav.addSubview(titleButton)
        NSLayoutConstraint.activate([
            left.leadingAnchor.constraint(equalTo: nav.leadingAnchor), left.centerYAnchor.constraint(equalTo: nav.centerYAnchor),
            right.trailingAnchor.constraint(equalTo: nav.trailingAnchor), right.centerYAnchor.constraint(equalTo: nav.centerYAnchor),
            titleButton.centerXAnchor.constraint(equalTo: nav.centerXAnchor), titleButton.centerYAnchor.constraint(equalTo: nav.centerYAnchor),
            titleButton.leadingAnchor.constraint(greaterThanOrEqualTo: left.trailingAnchor, constant: 8),
            titleButton.trailingAnchor.constraint(lessThanOrEqualTo: right.leadingAnchor, constant: -8),
        ])
        // the tools: pen, eraser, highlighter, lasso | the chosen tool's colors and widths
        for (t, symbol, label) in [(Tool.pen, "pencil.tip", "펜"), (.eraser, "eraser", "지우개"), (.marker, "highlighter", "형광펜"), (.lasso, "lasso", "올가미")] {
            var c = UIButton.Configuration.plain()
            c.image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .regular))
            c.baseForegroundColor = .white
            c.background.cornerRadius = 8
            let b = UIButton(configuration: c, primaryAction: UIAction { [weak self] _ in self?.choose(t) })
            b.accessibilityLabel = label
            b.widthAnchor.constraint(equalToConstant: 50).isActive = true
            toolButtons[t] = b
            toolRow.addArrangedSubview(b)
        }
        let sep = UIView(); sep.backgroundColor = UIColor(white: 0.4, alpha: 1)
        sep.widthAnchor.constraint(equalToConstant: 1).isActive = true
        sep.heightAnchor.constraint(equalToConstant: 26).isActive = true
        let row = UIStackView(arrangedSubviews: [toolRow, sep, optionRow])
        for r in [toolRow, optionRow, row] { r.axis = .horizontal; r.alignment = .center; r.spacing = 10 }
        row.spacing = 16
        row.translatesAutoresizingMaskIntoConstraints = false
        tools.addSubview(row)
        NSLayoutConstraint.activate([row.centerXAnchor.constraint(equalTo: tools.centerXAnchor), row.centerYAnchor.constraint(equalTo: tools.centerYAnchor),
                                     row.leadingAnchor.constraint(greaterThanOrEqualTo: tools.leadingAnchor, constant: 8)])
    }

    /// the chosen tool's colors and widths beside the tools (as GoodNotes shows them)
    private func buildOptions() {
        for v in optionRow.arrangedSubviews { optionRow.removeArrangedSubview(v); v.removeFromSuperview() }
        guard tool == .pen || tool == .marker else { return }
        let colors = tool == .pen ? penColors : markerColors
        let current = tool == .pen ? penColor : markerColor
        for col in colors {
            let b = UIButton(primaryAction: UIAction { [weak self] _ in
                guard let self else { return }
                if self.tool == .pen { self.penColor = col } else { self.markerColor = col }
                self.applyTool()
            })
            b.backgroundColor = col
            b.layer.cornerRadius = 13
            b.layer.borderWidth = col.isEqual(current) ? 3 : 1
            b.layer.borderColor = col.isEqual(current) ? UIColor.white.cgColor : UIColor(white: 0.5, alpha: 1).cgColor
            b.widthAnchor.constraint(equalToConstant: 26).isActive = true
            b.heightAnchor.constraint(equalToConstant: 26).isActive = true
            optionRow.addArrangedSubview(b)
        }
        let widths: [CGFloat] = tool == .pen ? [1, 2, 4] : [8, 14, 22]
        let now = tool == .pen ? penWidth : markerWidth
        for (n, w) in widths.enumerated() {
            var c = UIButton.Configuration.plain()
            c.background.cornerRadius = 8
            c.background.backgroundColor = w == now ? UIColor(white: 1, alpha: 0.18) : .clear
            let b = UIButton(configuration: c, primaryAction: UIAction { [weak self] _ in
                guard let self else { return }
                if self.tool == .pen { self.penWidth = w } else { self.markerWidth = w }
                self.applyTool()
            })
            let bar = UIView(); bar.backgroundColor = .white; bar.isUserInteractionEnabled = false
            bar.layer.cornerRadius = CGFloat(2 + n * 2) / 2
            bar.translatesAutoresizingMaskIntoConstraints = false
            b.addSubview(bar)
            NSLayoutConstraint.activate([bar.centerXAnchor.constraint(equalTo: b.centerXAnchor), bar.centerYAnchor.constraint(equalTo: b.centerYAnchor),
                                         bar.widthAnchor.constraint(equalToConstant: 22), bar.heightAnchor.constraint(equalToConstant: CGFloat(2 + n * 2))])
            b.widthAnchor.constraint(equalToConstant: 38).isActive = true
            b.heightAnchor.constraint(equalToConstant: 34).isActive = true
            optionRow.addArrangedSubview(b)
        }
    }

    private func choose(_ t: Tool) {
        tool = t
        if !writing { writeTapped() }
        applyTool()
    }

    private func currentPKTool() -> PKTool {
        switch tool {
        case .pen: return PKInkingTool(.pen, color: penColor, width: penWidth * 1.6)
        case .marker: return PKInkingTool(.marker, color: markerColor, width: markerWidth)
        case .eraser: return PKEraserTool(.vector)
        case .lasso: return PKLassoTool()
        }
    }

    private func applyTool() {
        let t = currentPKTool()
        for c in canvases.values { c.tool = t; c.isUserInteractionEnabled = writing; c.drawingPolicy = pencilOnly ? .pencilOnly : .anyInput }
        for (k, b) in toolButtons {
            b.configuration?.background.backgroundColor = (k == tool && writing) ? UIColor(white: 1, alpha: 0.2) : .clear
            if k == .pen { b.configuration?.baseForegroundColor = penColor == .black ? .white : penColor }
            if k == .marker { b.configuration?.baseForegroundColor = markerColor }
        }
        writeButton?.configuration?.baseForegroundColor = writing ? UIColor.systemBlue : UIColor.systemRed
        buildOptions()
    }

    @objc private func noop() {}

    @objc private func pageChanged() {
        guard let page = pdfView.currentPage else { return }
        let i = doc.index(for: page)
        titleButton.configuration?.subtitle = "\(i + 1) / \(doc.pageCount)"
    }

    @objc private func writeTapped() {
        writing.toggle()
        applyTool()
    }

    @objc private func thumbsTapped() {
        guard let w = thumbsWidth else { return }
        w.constant = w.constant > 0 ? 0 : 120
        UIView.animate(withDuration: 0.2) { self.view.layoutIfNeeded() }
    }

    @objc private func undoTapped() { activeCanvas()?.undoManager?.undo() }
    @objc private func redoTapped() { activeCanvas()?.undoManager?.redo() }

    private func activeCanvas() -> PKCanvasView? {
        guard let page = pdfView.currentPage else { return canvases.values.first }
        return canvases[ObjectIdentifier(page)] ?? canvases.values.first
    }

    // MARK: 더 보기 (GoodNotes' menu: the page, then the settings, then the document)

    private func moreMenu() -> [UIMenuElement] {
        guard let page = pdfView.currentPage else { return [] }
        let i = doc.index(for: page)
        let pageItems = UIMenu(title: "페이지 \(i + 1)", options: .displayInline, children: [
            UIAction(title: "페이지 복사", image: UIImage(systemName: "doc.on.doc")) { [weak self] _ in self?.duplicatePage(page) },
            UIMenu(title: "페이지 회전", image: UIImage(systemName: "rotate.right"), children: [
                UIAction(title: "오른쪽으로 90°", image: UIImage(systemName: "rotate.right")) { [weak self] _ in self?.rotate(page, 90) },
                UIAction(title: "왼쪽으로 90°", image: UIImage(systemName: "rotate.left")) { [weak self] _ in self?.rotate(page, -90) },
                UIAction(title: "180°", image: UIImage(systemName: "arrow.triangle.2.circlepath")) { [weak self] _ in self?.rotate(page, 180) },
            ]),
            UIAction(title: "페이지로 이동 (1 – \(doc.pageCount))", image: UIImage(systemName: "arrow.right.doc.on.clipboard")) { [weak self] _ in self?.askGoTo() },
            UIAction(title: "페이지 지우기", image: UIImage(systemName: "xmark.circle.fill"), attributes: .destructive) { [weak self] _ in self?.deletePage(page) },
        ])
        let settings = UIMenu(title: "설정", options: .displayInline, children: [
            UIMenu(title: "스크롤 방향", subtitle: pdfView.displayDirection == .vertical ? "세로" : "가로", image: UIImage(systemName: "arrow.up.and.down.and.arrow.left.and.right"), children: [
                UIAction(title: "세로", state: pdfView.displayDirection == .vertical ? .on : .off) { [weak self] _ in self?.setDirection(.vertical) },
                UIAction(title: "가로", state: pdfView.displayDirection == .horizontal ? .on : .off) { [weak self] _ in self?.setDirection(.horizontal) },
            ]),
            UIAction(title: "펜슬로만 쓰기 (손가락은 넘기기)", image: UIImage(systemName: "applepencil"), state: pencilOnly ? .on : .off) { [weak self] _ in
                guard let self else { return }
                self.pencilOnly.toggle(); self.applyTool()
            },
        ])
        let document = UIMenu(title: "문서", options: .displayInline, children: [
            UIAction(title: "저장", image: UIImage(systemName: "square.and.arrow.down")) { [weak self] _ in self?.save { _ in } },
            UIAction(title: "편집기에서 열기 (AI · 글자 · 양식)", image: UIImage(systemName: "doc.text.magnifyingglass")) { [weak self] _ in self?.editorTapped() },
        ])
        return [pageItems, settings, document]
    }

    private func setDirection(_ d: PDFDisplayDirection) {
        let page = pdfView.currentPage
        pdfView.displayDirection = d
        pdfView.usePageViewController(d == .horizontal) // 가로: one page at a time, swiped like a book
        if let page { pdfView.go(to: page) }
    }

    private func askGoTo() {
        let a = UIAlertController(title: "페이지로 이동", message: "1 – \(doc.pageCount)", preferredStyle: .alert)
        a.addTextField { $0.keyboardType = .numberPad }
        a.addAction(UIAlertAction(title: "취소", style: .cancel))
        a.addAction(UIAlertAction(title: "이동", style: .default) { [weak self, weak a] _ in
            guard let self, let n = Int(a?.textFields?.first?.text ?? ""), let p = self.doc.page(at: max(0, min(self.doc.pageCount - 1, n - 1))) else { return }
            self.pdfView.go(to: p)
        })
        present(a, animated: true)
    }

    @objc private func addPageTapped() {
        guard let cur = pdfView.currentPage else { return }
        let i = doc.index(for: cur)
        let blank = PDFPage()
        blank.setBounds(cur.bounds(for: .mediaBox), for: .mediaBox)
        doc.insert(blank, at: i + 1)
        markDirty()
        pdfView.go(to: blank)
        pageChanged()
    }

    private func duplicatePage(_ page: PDFPage) {
        flushCanvases()
        guard let copy = page.copy() as? PDFPage else { return }
        doc.insert(copy, at: doc.index(for: page) + 1)
        // the copy has the page's own content; its ink (in the canvas) goes with it
        let id = ObjectIdentifier(page)
        if let d = drawings[id] { drawings[ObjectIdentifier(copy)] = d; taken.insert(ObjectIdentifier(copy)) }
        markDirty()
        pdfView.go(to: copy)
        pageChanged()
    }

    private func deletePage(_ page: PDFPage) {
        guard doc.pageCount > 1 else { return }
        let a = UIAlertController(title: "페이지를 지울까요?", message: "저장하면 파일에서도 지워집니다.", preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "취소", style: .cancel))
        a.addAction(UIAlertAction(title: "지우기", style: .destructive) { [weak self] _ in
            guard let self else { return }
            let id = ObjectIdentifier(page)
            self.drawings[id] = nil; self.taken.remove(id); self.canvases[id] = nil
            self.doc.removePage(at: self.doc.index(for: page))
            self.markDirty()
            self.pageChanged()
        })
        present(a, animated: true)
    }

    /// a turned page: its ink goes back onto the page as annotations first (the canvas follows the page unturned)
    private func rotate(_ page: PDFPage, _ deg: Int) {
        flushCanvases()
        let id = ObjectIdentifier(page)
        if taken.contains(id), let d = drawings[id] { _ = writeInk(d, to: page) }
        drawings[id] = nil; taken.remove(id)
        page.rotation = ((page.rotation + deg) % 360 + 360) % 360
        markDirty()
        pdfView.layoutDocumentView()
    }

    @objc private func shareTapped() {
        save { [weak self] ok in
            guard let self, ok else { return }
            let vc = UIActivityViewController(activityItems: [URL(fileURLWithPath: self.path)], applicationActivities: nil)
            vc.popoverPresentationController?.sourceView = self.top
            vc.popoverPresentationController?.sourceRect = CGRect(x: 120, y: self.top.bounds.height - 60, width: 1, height: 1)
            self.present(vc, animated: true)
        }
    }

    @objc private func closeTapped() {
        save { [weak self] ok in
            guard let self, ok else { return }
            self.finish(action: "closed")
        }
    }

    @objc private func editorTapped() {
        save { [weak self] ok in
            guard let self, ok else { return }
            self.finish(action: "editor")
        }
    }

    @objc private func appLeaving() { if dirty { save { _ in } } }

    private func finish(action: String) {
        let size = (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? NSNumber)?.intValue ?? 0
        dismiss(animated: false) {
            AEPdfNative.post(["type": "ae-native-pdf", "action": action, "size": size])
        }
    }

    // MARK: the ink on each page

    func pdfView(_ view: PDFView, overlayViewFor page: PDFPage) -> UIView? {
        let id = ObjectIdentifier(page)
        if let c = canvases[id] { return c }
        let c = PKCanvasView()
        c.backgroundColor = .clear
        c.isOpaque = false
        c.drawingPolicy = pencilOnly ? .pencilOnly : .anyInput // a finger scrolls the pages and pinches them
        c.isScrollEnabled = false
        c.isUserInteractionEnabled = writing
        c.tool = currentPKTool()
        c.drawing = drawings[id] ?? takeInk(of: page)
        c.delegate = self
        canvases[id] = c
        return c
    }

    func pdfView(_ pdfView: PDFView, willEndDisplayingOverlayView overlayView: UIView, for page: PDFPage) {
        guard let c = overlayView as? PKCanvasView else { return }
        let id = ObjectIdentifier(page)
        drawings[id] = c.drawing
        canvases[id] = nil
    }

    func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) { markDirty() }
    func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
        // a change by the user (a stroke, undo, erase, lasso); setting the page's ink at first is not one
        if canvasView.window != nil, settled.contains(ObjectIdentifier(canvasView)) { markDirty() }
        settled.insert(ObjectIdentifier(canvasView))
    }
    private var settled = Set<ObjectIdentifier>()

    private func markDirty() {
        if !dirty { dirty = true; status.text = "저장 안 됨" }
    }

    private func flushCanvases() {
        for (id, c) in canvases { drawings[id] = c.drawing }
    }

    /// the page's box as shown (crop box)
    private func box(_ page: PDFPage) -> CGRect { page.bounds(for: pdfView.displayBox) }

    /// a page's pen strokes (Ink annotations) taken into its canvas: drawn by PencilKit, erasable and movable; they go
    /// back into the file as Ink annotations when it is saved
    private func takeInk(of page: PDFPage) -> PKDrawing {
        guard page.rotation % 360 == 0 else { return PKDrawing() } // a turned page keeps its ink as it is
        let b = box(page)
        var strokes: [PKStroke] = []
        for a in page.annotations where a.type == "Ink" {
            let width = max(0.5, a.border?.lineWidth ?? 1)
            var color = a.color
            if let raw = a.value(forAnnotationKey: .color) as? [NSNumber], raw.count >= 3 {
                color = UIColor(red: CGFloat(truncating: raw[0]), green: CGFloat(truncating: raw[1]), blue: CGFloat(truncating: raw[2]), alpha: 1)
            }
            // a wide stroke is the highlighter's (AllEditor writes its see-through only in the appearance)
            let marker = width >= 8 || color.cgColor.alpha < 0.99
            var lists: [[CGPoint]] = []
            if let raw = a.value(forAnnotationKey: .inklist) as? [[NSNumber]] {
                for l in raw {
                    var pts: [CGPoint] = []
                    var k = 0
                    while k + 1 < l.count { pts.append(CGPoint(x: CGFloat(truncating: l[k]), y: CGFloat(truncating: l[k + 1]))); k += 2 }
                    lists.append(pts)
                }
            } else {
                for p in a.paths ?? [] {
                    var pts: [CGPoint] = []
                    p.cgPath.applyWithBlock { el in
                        let e = el.pointee
                        let n: Int
                        switch e.type { case .moveToPoint, .addLineToPoint: n = 1; case .addQuadCurveToPoint: n = 2; case .addCurveToPoint: n = 3; default: n = 0 }
                        if n > 0 { let q = e.points[n - 1]; pts.append(CGPoint(x: q.x + a.bounds.minX, y: q.y + a.bounds.minY)) }
                    }
                    lists.append(pts)
                }
            }
            for pts in lists where pts.count >= 2 {
                // PDF space (y up) → the canvas (the page's box, y down)
                let points = pts.enumerated().map { (n, q) in
                    PKStrokePoint(location: CGPoint(x: q.x - b.minX, y: b.maxY - q.y), timeOffset: TimeInterval(n) * 0.01,
                                  size: CGSize(width: width, height: width), opacity: 1, force: 1, azimuth: 0, altitude: .pi / 2)
                }
                let ink = PKInk(marker ? .marker : .pen, color: color.withAlphaComponent(1))
                strokes.append(PKStroke(ink: ink, path: PKStrokePath(controlPoints: points, creationDate: Date())))
            }
            page.removeAnnotation(a)
        }
        taken.insert(ObjectIdentifier(page))
        return PKDrawing(strokes: strokes)
    }

    /// a drawing put onto its page as Ink annotations (the ones added, to take off again after a save)
    private func writeInk(_ drawing: PKDrawing, to page: PDFPage) -> [PDFAnnotation] {
        let b = box(page)
        var added: [PDFAnnotation] = []
        for s in drawing.strokes {
            let pts = s.path.interpolatedPoints(by: .distance(1.5)).map { $0.location.applying(s.transform) }
            guard pts.count >= 2 else { continue }
            let sizes = s.path.map { $0.size.width }
            let width = max(0.5, sizes.isEmpty ? 2 : sizes.reduce(0, +) / CGFloat(sizes.count))
            let a = PDFAnnotation(bounds: b, forType: .ink, withProperties: nil)
            let path = UIBezierPath()
            // the canvas (y down) → PDF space relative to the annotation's bounds
            path.move(to: CGPoint(x: pts[0].x, y: b.height - pts[0].y))
            for q in pts.dropFirst() { path.addLine(to: CGPoint(x: q.x, y: b.height - q.y)) }
            a.add(path)
            let marker = s.ink.inkType == .marker
            a.color = marker ? s.ink.color.withAlphaComponent(0.35) : s.ink.color
            let border = PDFBorder()
            border.lineWidth = width
            a.border = border
            page.addAnnotation(a)
            added.append(a)
        }
        return added
    }

    // MARK: saving

    /// every touched page's ink written as Ink annotations, the file written aside and put in place
    private func save(_ done: @escaping (Bool) -> Void) {
        flushCanvases()
        guard dirty else { done(true); return }
        status.text = "저장 중…"
        view.isUserInteractionEnabled = false
        // a moment for the label to show: the write holds the screen (PDFKit is not to be written while it draws)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [self] in
            let t0 = CACurrentMediaTime()
            var added: [(PDFPage, PDFAnnotation)] = []
            for n in 0..<doc.pageCount {
                guard let page = doc.page(at: n), let drawing = drawings[ObjectIdentifier(page)] else { continue }
                for a in writeInk(drawing, to: page) { added.append((page, a)) }
            }
            let url = URL(fileURLWithPath: path)
            let aside = FileManager.default.temporaryDirectory.appendingPathComponent("ae-\(UUID().uuidString)-\(url.lastPathComponent)")
            var ok = doc.write(to: aside)
            let tw = CACurrentMediaTime()
            if ok {
                do { try AEPdfNative.replace(aside, url, coordinated: coordinated) } catch {
                    ok = false
                    AEPdfNative.note("필기 화면 저장 실패: \(error.localizedDescription)")
                }
            } else { try? FileManager.default.removeItem(at: aside) }
            // the strokes stay the canvases' (drawn once, still erasable): out of the pages again
            for (page, a) in added { page.removeAnnotation(a) }
            view.isUserInteractionEnabled = true
            if ok { dirty = false; status.text = "저장됨" } else { status.text = "저장 실패" }
            AEPdfNative.note("필기 화면 저장: \(added.count)획, 쓰기 \(Int((tw - t0) * 1000)) ms · 바꾸기 \(Int((CACurrentMediaTime() - tw) * 1000)) ms")
            if !ok {
                let alert = UIAlertController(title: "저장하지 못했습니다", message: "다시 시도하거나 편집기에서 저장해 보세요.", preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "확인", style: .default))
                present(alert, animated: true)
            }
            done(ok)
        }
    }
}
