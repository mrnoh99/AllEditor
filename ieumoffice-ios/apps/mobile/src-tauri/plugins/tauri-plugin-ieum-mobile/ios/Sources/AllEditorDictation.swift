import AVFoundation
import Speech
import Tauri
import UIKit
import WebKit

// 받아쓰기 (the 🎤 in the app's top bar, shim/home/home.ts): iPadOS's own dictation started inside the app's web view
// (its sound played) and wrote nothing, in every editor. The app listens itself instead, with Apple's speech
// recognition, and the words it hears go to every frame of the page as {type:'ae-dictation', text, final}; the home
// page shows them as they come and puts the finished text at the document's cursor.
//
// The iPadOS shortcuts bar (B I U, ⌃ ⌄, 🎤 under the document) is taken away: it covered the editor's status bar and
// its buttons repeat the ribbon's; its dictation is the one that did not work.

final class AEDictation: NSObject {
    static let shared = AEDictation()
    weak var webView: WKWebView?
    /// the writing screen listening (AllEditorPdfNative.swift): the words come to it instead of the web page
    var nativeListener: ((String, Bool) -> Void)?
    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?

    func post(_ body: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: body), let json = String(data: data, encoding: .utf8) else { return }
        let js = "(function f(w){try{w.postMessage(\(json),'*')}catch(e){}for(var i=0;i<w.frames.length;i++)f(w.frames[i])})(window)"
        DispatchQueue.main.async { self.webView?.evaluateJavaScript(js, completionHandler: nil) }
    }

    /// asks for the microphone and speech recognition the first time, then listens; `done(nil)` once listening
    func start(lang: String, done: @escaping (String?) -> Void) {
        SFSpeechRecognizer.requestAuthorization { status in
            guard status == .authorized else { done("speech-denied"); return }
            AVAudioSession.sharedInstance().requestRecordPermission { granted in
                guard granted else { done("mic-denied"); return }
                DispatchQueue.main.async {
                    do { try self.begin(lang: lang); done(nil) } catch { self.cleanup(); done(error.localizedDescription) }
                }
            }
        }
    }

    private func begin(lang: String) throws {
        task?.cancel()
        cleanup()
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: lang)) ?? SFSpeechRecognizer(), recognizer.isAvailable else {
            throw NSError(domain: "AllEditor", code: 1, userInfo: [NSLocalizedDescriptionKey: "speech recognition is not available"])
        }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: .duckOthers)
        try session.setActive(true, options: .notifyOthersOnDeactivation)
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        if #available(iOS 16, *) { req.addsPunctuation = true }
        request = req
        let input = engine.inputNode
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { [weak req] buffer, _ in req?.append(buffer) }
        engine.prepare()
        try engine.start()
        task = recognizer.recognitionTask(with: req) { [weak self] result, error in
            guard let self else { return }
            if let r = result {
                if let l = self.nativeListener { let t = r.bestTranscription.formattedString, f = r.isFinal; DispatchQueue.main.async { l(t, f) } }
                else { self.post(["type": "ae-dictation", "text": r.bestTranscription.formattedString, "final": r.isFinal]) }
            }
            if error != nil || result?.isFinal == true {
                if let e = error, result == nil {
                    // the writing screen listening: it ends its listening box (the web page would never hear of it)
                    if let l = self.nativeListener { DispatchQueue.main.async { l("", true) } }
                    else { self.post(["type": "ae-dictation", "error": e.localizedDescription, "final": true]) }
                }
                self.cleanup()
            }
        }
    }

    /// stop listening: the last words are recognized and sent with final: true
    func stop() {
        if engine.isRunning { engine.stop(); engine.inputNode.removeTap(onBus: 0) }
        request?.endAudio()
        if task == nil {
            if let l = nativeListener { DispatchQueue.main.async { l("", true) } } else { post(["type": "ae-dictation", "text": "", "final": true]) }
        }
    }

    private func cleanup() {
        if engine.isRunning { engine.stop() }
        engine.inputNode.removeTap(onBus: 0)
        request = nil
        task = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

struct AEDictationArgs: Decodable { let lang: String? }

extension AllEditorOfficePlugin {
    @objc public func dictationStart(_ invoke: Invoke) throws {
        let lang = (try? invoke.parseArgs(AEDictationArgs.self))?.lang ?? "ko-KR"
        AEDictation.shared.start(lang: lang) { err in
            if let err { invoke.reject(err) } else { invoke.resolve(["ok": true]) }
        }
    }

    @objc public func dictationStop(_ invoke: Invoke) throws {
        DispatchQueue.main.async { AEDictation.shared.stop() }
        invoke.resolve(["ok": true])
    }
}

/// the dictation's page, and no shortcuts bar under the text being edited
private var aeBarObservers: [Any] = []
func aeInstallDictation(_ webView: WKWebView) {
    let start = {
        AEDictation.shared.webView = webView
        let clear = { [weak webView] in
            guard let wv = webView, let content = wv.scrollView.subviews.first(where: { String(describing: type(of: $0)).contains("ContentView") }) else { return }
            let item = content.inputAssistantItem
            if !item.leadingBarButtonGroups.isEmpty { item.leadingBarButtonGroups = [] }
            if !item.trailingBarButtonGroups.isEmpty { item.trailingBarButtonGroups = [] }
        }
        for t in [0.0, 0.5, 1.5, 3.0] { DispatchQueue.main.asyncAfter(deadline: .now() + t, execute: clear) }
        // the bar's groups come back with each field the web view starts editing
        for name in [UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillChangeFrameNotification, UITextInputMode.currentInputModeDidChangeNotification] {
            aeBarObservers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in clear() })
        }
    }
    if Thread.isMainThread { start() } else { DispatchQueue.main.async(execute: start) }
}
