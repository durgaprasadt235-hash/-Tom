import AppKit
import WebKit
import Speech
import AVFoundation

struct VoiceInput {
    static func command(afterWake text: String) -> String? {
        guard let range = text.range(of: #"\b(?:hey|hi|okay|ok)\s+(?:tom|thom|thomas)\b[\s,.:!?-]*"#, options: .regularExpression.union(.caseInsensitive)) else { return nil }
        return String(text[range.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    static func trustedPage(_ url: URL?, base: URL) -> Bool {
        guard let url else { return false }
        return url.scheme == base.scheme && url.host == base.host && url.port == base.port &&
            (url.path == "/assistant" || url.path.hasPrefix("/assistant/"))
    }
    static func isStop(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).range(of: #"^(?:tom[, ]+)?(?:stop|cancel|go away|dismiss|close)(?:[.!?])?$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }
    static func spoken(_ text: String) -> String {
        let cleaned = text.replacingOccurrences(of: #"```[\s\S]*?```"#, with: " Code is shown in the TOM window. ", options: .regularExpression)
            .replacingOccurrences(of: #"[\*#`]|https?://\S+"#, with: "", options: .regularExpression)
        return cleaned.count > 900 ? String(cleaned.prefix(900)) + ". The rest is in the TOM window." : cleaned
    }
}

enum CompanionState: String { case idle, wake, listen, think, speak, happy, error, sleep }

class FloatingPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

final class Companion: NSObject, NSApplicationDelegate, AVSpeechSynthesizerDelegate, NSTextFieldDelegate, WKScriptMessageHandler, WKNavigationDelegate, @unchecked Sendable {
    let base = URL(string: Bundle.main.object(forInfoDictionaryKey: "TOMBackendURL") as? String ?? "http://127.0.0.1:3197")!
    let engine = AVAudioEngine()
    let synth = AVSpeechSynthesizer()
    var recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
    var request: SFSpeechAudioBufferRecognitionRequest?
    var recognition: SFSpeechRecognitionTask?
    var generation = 0
    var tapInstalled = false
    var listening = false
    var paused = false
    var active = false
    var busy = false
    var speechUtterance: AVSpeechUtterance?
    var awaitingCommandAfterSpeech = false
    var failureCount = 0
    var taskID: String?
    var taskState = ""
    var taskView: [String: Any] = [:]
    var conversationID: String?
    var muted = false
    var historyPinned = false
    var history: [[String: String]] = []
    var network: URLSessionDataTask?
    var turn = 0
    var debounce: Timer?
    var rotation: Timer?
    var commandDeadline: Timer?
    var retry: Timer?
    var hideTimer: Timer?
    var taskPoll: Timer?
    var status: NSStatusItem!
    var panel: FloatingPanel!
    var webView: WKWebView!
    var overlayState: CompanionState = .idle
    var lastQuestion = ""
    var lastAnswer = ""
    var webReady = false
    var inputLevel: Float = 0
    var heading: NSTextField!
    var transcript: NSTextView!
    var input: NSTextField!
    var pauseItem: NSMenuItem!
    var projectName = "Connecting to workspace…"
    var projectLabel: NSTextField!
    var quitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        synth.delegate = self
        buildPanel()
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.title = "◉ TOM"
        let menu = NSMenu()
        menu.addItem(withTitle: "Show TOM Overlay", action: #selector(show), keyEquivalent: "")
        menu.addItem(withTitle: "Enable / Retry Voice", action: #selector(enableVoice), keyEquivalent: "")
        pauseItem = menu.addItem(withTitle: "Pause Listening", action: #selector(togglePause), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Open Connected Workspace", action: #selector(openWorkspace), keyEquivalent: "")
        menu.addItem(withTitle: "Open Browser Voice Interface", action: #selector(openJarvis), keyEquivalent: "")
        menu.addItem(withTitle: "Reload Overlay", action: #selector(reloadOverlay), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit TOM Companion", action: #selector(quit), keyEquivalent: "q")
        for item in menu.items { item.target = self }
        status.menu = menu
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(woke), name: NSWorkspace.didWakeNotification, object: nil)
        hidePanel()
        refreshConnection()
        if AVCaptureDevice.authorizationStatus(for: .audio) == .authorized && SFSpeechRecognizer.authorizationStatus() == .authorized {
            beginListening()
        } else {
            setText("Enable voice to use ‘Hey Tom’ across your Mac. Click Enable Voice, then allow microphone and speech recognition. You can also type below.", title: "TOM · Voice setup")
        }
        if CommandLine.arguments.contains("--show-overlay") { show() }
    }

    @objc func reloadOverlay() { webReady = false; webView.load(URLRequest(url: base.appendingPathComponent("assistant/"))) }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { show(); return true }

    func buildPanel() {
        let frame = NSScreen.main?.visibleFrame.insetBy(dx: 18, dy: 18) ?? NSRect(x: 0, y: 0, width: 1100, height: 740)
        panel = FloatingPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.title = "TOM · Desktop Assistant"
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .canJoinAllApplications]
        panel.hidesOnDeactivate = false; panel.isReleasedWhenClosed = false
        panel.isOpaque = false; panel.backgroundColor = .clear
        panel.hasShadow = true; panel.alphaValue = 0.98
        // Hidden native fields retain diagnostic state without a second window.
        heading = NSTextField(labelWithString: "TOM")
        transcript = NSTextView(); input = NSTextField(); projectLabel = NSTextField(labelWithString: projectName)
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "tomDesktop")
        config.userContentController.addUserScript(WKUserScript(source: "window.__TOM_DESKTOP__ = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: NSRect(origin: .zero, size: frame.size), configuration: config)
        webView.navigationDelegate = self
        webView.autoresizingMask = [.width, .height]
        panel.contentView = webView
        webView.load(URLRequest(url: base.appendingPathComponent("assistant/")))
    }
    func transition(_ state: CompanionState) { overlayState = state; publishOverlay() }
    func publishOverlay() {
        guard webReady else { return }
        let snapshot: [String: Any] = ["state": overlayState.rawValue, "question": lastQuestion,
            "answer": lastAnswer, "project": projectName, "status": heading.stringValue,
            "turn": turn, "visible": panel.isVisible, "level": inputLevel,
            "conversationId": conversationID ?? "", "paused": paused, "muted": muted, "task": taskView,
            "notice": (overlayState == .error || heading.stringValue.contains("setup")) ? transcript.string : ""]
        guard let data = try? JSONSerialization.data(withJSONObject: snapshot), let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tom-native-state', {detail: " + json + "}));", completionHandler: nil)
    }
    func trustedPage(_ url: URL?) -> Bool { VoiceInput.trustedPage(url, base: base) }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, trustedPage(message.frameInfo.request.url),
              let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "ready": webReady = true; publishOverlay()
        case "ask": if let text = body["text"] as? String, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { ask(text) }
        case "stop", "hide": recordUI("hide"); historyPinned = false; stopAndListen()
        case "listen": recordUI("listen"); listenNow()
        case "pauseMic": recordUI(paused ? "resumeMic" : "pauseMic"); togglePause()
        case "mute": muted.toggle(); recordUI(muted ? "mute" : "unmute"); if muted && synth.isSpeaking { speechUtterance = nil; synth.stopSpeaking(at: .immediate); finishedSpeaking() }; publishOverlay()
        case "historyOpen": historyPinned = true; hideTimer?.invalidate(); recordUI("showHistory")
        case "historyClose": historyPinned = false; dismissAfterInteraction()
        case "newConversation": newConversation()
        case "continueConversation": if let id = body["text"] as? String { restoreConversation(id) }
        case "exportConversation": if let id = body["text"] as? String { exportConversation(id) }
        case "pauseTask": taskControl("pause")
        case "resumeTask": taskControl("resume")
        case "enableVoice": enableVoice()
        case "openWorkspace": openWorkspace()
        default: break
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webReady = true; publishOverlay()
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(trustedPage(navigationAction.request.url) ? .allow : .cancel)
    }

    func refreshConnection() {
        URLSession.shared.dataTask(with: base.appendingPathComponent("project")) { data, response, error in
            DispatchQueue.main.async {
                guard error == nil, let response = response as? HTTPURLResponse, response.statusCode == 200,
                      let data, let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                      let name = json["project"] as? String else {
                    self.projectLabel.stringValue = "Workspace unavailable · " + self.base.absoluteString
                    return
                }
                self.projectName = name
                self.projectLabel.stringValue = "Workspace: " + name + " · " + self.base.absoluteString
                self.projectLabel.toolTip = json["root"] as? String
                self.publishOverlay()
            }
        }.resume()
    }
    func setText(_ text: String, title: String) {
        if title.contains("Listening") { transition(.listen) }
        else if title.contains("Thinking") { transition(.think) }
        else if title.contains("Speaking") { transition(.speak) }
        else if title.contains("Paused") { transition(.sleep) }
        else if title.contains("failed") || title.contains("error") || title.contains("needed") || title.contains("unavailable") { transition(.error) }
        heading.stringValue = title
        transcript.string = text
        status?.button?.toolTip = title
        publishOverlay()
    }
    @objc func show() { hideTimer?.invalidate(); if let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) {
            panel.setFrame(screen.visibleFrame.insetBy(dx: 18, dy: 18), display: true)
        }
        panel.orderFrontRegardless(); publishOverlay() }
    @objc func hidePanel() { panel.orderOut(nil); publishOverlay() }
    func dismissAfterInteraction(delay: TimeInterval = 1.5) {
        hideTimer?.invalidate()
        hideTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            guard let self, !self.active, !self.busy, !self.synth.isSpeaking, !self.historyPinned else { return }
            self.hidePanel()
        }
    }
    func voiceIssue() {
        // Background recognition/setup errors belong in the menu, not an unsolicited overlay.
        if active { active = false; show(); dismissAfterInteraction(delay: 4) }
        else { hidePanel() }
    }
    @objc func openWorkspace() { NSWorkspace.shared.open(base) }
    @objc func openJarvis() { NSWorkspace.shared.open(base.appendingPathComponent("assistant/")) }
    @objc func quit() { quitting = true; paused = true; stopAnswer(); stopListening(); NSApp.terminate(nil) }
    @objc func woke() { if !paused { failureCount = 0; beginListening() } }
    @objc func togglePause() {
        paused.toggle()
        pauseItem.title = paused ? "Resume Listening" : "Pause Listening"
        if paused { active = false; stopListening(); status.button?.title = "◌ TOM"; setText("Voice listening is paused. You can still type a question.", title: "TOM · Mic paused"); transition(.sleep); publishOverlay() }
        else { failureCount = 0; beginListening() }
    }
    @objc func enableVoice() {
        paused = false; pauseItem.title = "Pause Listening"
        AVCaptureDevice.requestAccess(for: .audio) { allowed in
            guard allowed else { DispatchQueue.main.async { self.permissionError("Microphone") }; return }
            SFSpeechRecognizer.requestAuthorization { result in
                DispatchQueue.main.async {
                    if result == .authorized { self.failureCount = 0; self.beginListening() }
                    else { self.permissionError("Speech Recognition") }
                }
            }
        }
    }
    func permissionError(_ permission: String) {
        setText("Allow TOM Companion under System Settings → Privacy & Security → \(permission), then choose Enable / Retry Voice in TOM’s menu. Typed questions are still available.", title: "TOM · Permission needed")
        voiceIssue()
    }
    func stopListening() {
        generation += 1
        debounce?.invalidate(); rotation?.invalidate(); retry?.invalidate(); commandDeadline?.invalidate()
        engine.stop()
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        request?.endAudio(); recognition?.cancel()
        request = nil; recognition = nil; listening = false; inputLevel = 0
    }
    func beginListening() {
        stopListening()
        guard !paused && !busy && !quitting && !synth.isSpeaking else { return }
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized && SFSpeechRecognizer.authorizationStatus() == .authorized else { permissionError("Microphone and Speech Recognition"); return }
        guard let recognizer, recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else {
            setText("On-device English speech recognition is unavailable. Enable English dictation in macOS settings and download its speech assets, then retry. Wake listening does not send background audio to a server. You can type below.", title: "TOM · Speech model needed")
            voiceIssue(); return
        }
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        req.requiresOnDeviceRecognition = true
        req.contextualStrings = ["Hey Tom", "TOM"]
        request = req
        let format = engine.inputNode.outputFormat(forBus: 0)
        guard format.sampleRate > 0 && format.channelCount > 0 else { setText("No microphone is available. Connect one and retry voice.", title: "TOM · Microphone unavailable"); voiceIssue(); return }
        let token = generation
        var lastMeter: TimeInterval = 0
        engine.inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            req.append(buffer)
            let now = ProcessInfo.processInfo.systemUptime
            guard now - lastMeter > 0.1, let channel = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            lastMeter = now
            var energy: Float = 0
            for frame in 0..<Int(buffer.frameLength) { energy += channel[frame] * channel[frame] }
            let level = min(1, sqrt(energy / Float(buffer.frameLength)) * 8)
            DispatchQueue.main.async {
                guard self.generation == token else { return }
                self.inputLevel = level; self.publishOverlay()
            }
        }
        tapInstalled = true
        recognition = recognizer.recognitionTask(with: req) { result, error in
            DispatchQueue.main.async {
                guard token == self.generation else { return }
                if let result {
                    self.failureCount = 0
                    self.heard(result.bestTranscription.formattedString)
                    if result.isFinal { self.rotate(token: token) }
                } else if let error {
                    self.failedRecognition(error, token: token)
                }
            }
        }
        do { engine.prepare(); try engine.start(); listening = true }
        catch { stopListening(); setText(error.localizedDescription, title: "TOM · Microphone error"); voiceIssue(); return }
        status.button?.title = "◉ TOM"
        if active {
            setText("Listening for your question…", title: "TOM · Listening")
            commandDeadline = Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { _ in
                self.active = false; self.beginListening(); self.hidePanel()
            }
        } else { heading.stringValue = "◉ TOM · Say ‘Hey Tom’"; transition(.idle) }
        rotation = Timer.scheduledTimer(withTimeInterval: 50, repeats: false) { _ in self.rotate(token: token) }
    }
    func heard(_ text: String) {
        if active {
            let command = VoiceInput.command(afterWake: text) ?? text
            scheduleCommand(command)
        } else if let trailing = VoiceInput.command(afterWake: text) {
            lastQuestion = ""; lastAnswer = ""
            active = true
            transition(.wake)
            show()
            if trailing.isEmpty {
                stopListening()
                awaitingCommandAfterSpeech = true
                speak("I'm listening.")
            } else { scheduleCommand(trailing) }
        }
    }
    func scheduleCommand(_ text: String) {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        if VoiceInput.isStop(clean) { stopAndListen(); return }
        commandDeadline?.invalidate()
        setText(clean, title: "TOM · Listening")
        debounce?.invalidate()
        debounce = Timer.scheduledTimer(withTimeInterval: 1.1, repeats: false) { _ in self.ask(clean) }
    }
    func rotate(token: Int) {
        guard token == generation else { return }
        // Finish a pending command before restarting a one-minute recognition session.
        if active && debounce?.isValid == true { return }
        beginListening()
    }
    func failedRecognition(_ error: Error, token: Int) {
        guard token == generation else { return }
        failureCount += 1
        stopListening()
        if failureCount >= 4 {
            setText("Speech recognition stopped: \(error.localizedDescription). Choose Enable / Retry Voice from TOM’s menu, or type below.", title: "TOM · Voice unavailable")
            voiceIssue(); return
        }
        retry = Timer.scheduledTimer(withTimeInterval: Double(failureCount * 2), repeats: false) { _ in self.beginListening() }
    }
    @objc func sendTyped() {
        let text = input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        input.stringValue = ""
        ask(text)
    }
    func post(_ path: String, _ body: [String: Any], track: Bool = true, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        var req = URLRequest(url: base.appendingPathComponent(path))
        req.httpMethod = "POST"; req.timeoutInterval = 60
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        do { req.httpBody = try JSONSerialization.data(withJSONObject: body) } catch { completion(.failure(error)); return }
        let call = URLSession.shared.dataTask(with: req) { data, response, error in
            let result: Result<[String: Any], Error>
            if let error { result = .failure(error) }
            else if let data, let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
                if let response = response as? HTTPURLResponse, response.statusCode >= 400 {
                    result = .failure(NSError(domain: "TOM", code: response.statusCode, userInfo: [NSLocalizedDescriptionKey: json["error"] as? String ?? "TOM request failed"]))
                } else { result = .success(json) }
            } else { result = .failure(NSError(domain: "TOM", code: 0, userInfo: [NSLocalizedDescriptionKey: "TOM returned an invalid response."])) }
            DispatchQueue.main.async { completion(result) }
        }
        if track { network = call }; call.resume()
    }
    func ask(_ text: String) {
        if VoiceInput.isStop(text) { stopAndListen(); return }
        stopAnswer(cancelTask: busy)
        stopListening(); active = false; busy = true
        refreshConnection()
        turn += 1; let token = turn
        lastQuestion = text; lastAnswer = ""
        show(); setText("You: \(text)\n\nWaiting for TOM…", title: "TOM · Thinking")
        if taskID == nil || ["COMPLETED", "FAILED", "CANCELLED"].contains(taskState) {
            post("task", ["label": String(text.prefix(120))]) { result in
                guard token == self.turn else { return }
                switch result {
                case .success(let json):
                    guard let task = json["task"] as? [String: Any], let id = task["taskId"] as? String else { self.failed("TOM did not create a task."); return }
                    self.taskID = id; self.taskState = "IDLE"; self.taskView = task; self.publishOverlay()
                    self.chat(text, token: token)
                case .failure(let error): self.failed(error.localizedDescription)
                }
            }
        } else { chat(text, token: token) }
    }
    func chat(_ text: String, token: Int) {
        taskPoll?.invalidate()
        taskPoll = Timer.scheduledTimer(withTimeInterval: 0.75, repeats: true) { [weak self] _ in
            guard let self, let id = self.taskID, self.busy, self.turn == token else { return }
            URLSession.shared.dataTask(with: self.base.appendingPathComponent("task/\(id)")) { data, _, _ in
                DispatchQueue.main.async {
                    guard self.turn == token, let data, let json = (try? JSONSerialization.jsonObject(with: data)) as? [String:Any], let task = json["task"] as? [String:Any] else { return }
                    self.taskView = task; self.taskState = task["state"] as? String ?? self.taskState; self.publishOverlay()
                }
            }.resume()
        }
        var body: [String: Any] = ["message": text, "history": Array(history.suffix(16)), "taskId": taskID ?? "", "surface": "desktop-voice"]
        if let id = conversationID { body["conversationId"] = id }
        post("chat", body) { result in
            guard token == self.turn else { return }
            self.busy = false
            self.taskPoll?.invalidate()
            switch result {
            case .failure(let error): self.failed(error.localizedDescription)
            case .success(let json):
                if let conversation = json["conversation"] as? [String: Any] { self.conversationID = conversation["id"] as? String }
                if let task = json["task"] as? [String: Any] { self.taskView = task }
                if let workspace = json["workspace"] as? [String: Any], let name = workspace["name"] as? String {
                    self.projectName = name
                    self.projectLabel.stringValue = "Workspace: " + name + " · " + self.base.absoluteString
                    self.projectLabel.toolTip = workspace["root"] as? String
                }
                if let task = json["task"] as? [String: Any] { self.taskID = task["taskId"] as? String; self.taskState = task["state"] as? String ?? "" }
                let answer = json["reply"] as? String ?? json["error"] as? String ?? "No answer was returned."
                self.lastAnswer = answer
                self.history.append(["role": "user", "content": text]); self.history.append(["role": "assistant", "content": answer])
                self.history = Array(self.history.suffix(16))
                self.setText("You: \(text)\n\nTOM: \(answer)", title: "TOM · Speaking")
                self.speak(VoiceInput.spoken(answer))
            }
        }
    }
    func failed(_ message: String) {
        busy = false; taskID = nil; taskState = ""
        lastAnswer = message
        setText(message + "\n\nTOM’s background server must be running. Use the menu to open the workspace.", title: "TOM · Request failed")
        speak("I couldn't get an answer. The error is shown in the TOM window.")
    }
    func speak(_ text: String) {
        guard !text.isEmpty && !muted else { finishedSpeaking(); return }
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = AVSpeechSynthesisVoice(language: "en-GB")
        utterance.rate = 0.48
        speechUtterance = utterance
        synth.speak(utterance)
    }
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard self.speechUtterance === utterance, !self.quitting else { return }
            self.transition(.speak)
            self.heading.stringValue = "TOM · Speaking"
            self.publishOverlay()
        }
    }
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard self.speechUtterance === utterance else { return }
            self.speechUtterance = nil
            if !self.busy && !self.synth.isSpeaking { self.finishedSpeaking() }
        }
    }
    func finishedSpeaking() {
        guard !quitting else { return }
        if paused { transition(.idle); dismissAfterInteraction(); return }
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized && SFSpeechRecognizer.authorizationStatus() == .authorized else {
            heading.stringValue = "TOM · Enable Voice for ‘Hey Tom’"
            active = false; dismissAfterInteraction()
            return
        }
        if awaitingCommandAfterSpeech { awaitingCommandAfterSpeech = false; active = true; beginListening() }
        else {
            active = false; beginListening()
            transition(taskState == "FAILED" ? .error : taskState == "COMPLETED" ? .happy : .idle)
            let completedTurn = turn
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                guard let self, self.turn == completedTurn, !self.active, !self.busy, !self.paused, self.overlayState == .happy else { return }
                self.transition(.idle)
            }
            dismissAfterInteraction()
        }
    }
    @objc func stopAndListen() { stopAnswer(); active = false; beginListening(); hidePanel() }
    func stopAnswer(cancelTask: Bool = true) {
        taskPoll?.invalidate()
        turn += 1
        network?.cancel(); network = nil
        if cancelTask, let id = taskID, !["COMPLETED", "FAILED", "CANCELLED"].contains(taskState) {
            // Cancel the authoritative server task, not just its HTTP client.
            var req = URLRequest(url: base.appendingPathComponent("task/\(id)/stop"))
            req.httpMethod = "POST"; req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.httpBody = Data("{}".utf8)
            URLSession.shared.dataTask(with: req).resume()
            taskID = nil; taskState = ""
        }
        speechUtterance = nil
        synth.stopSpeaking(at: .immediate)
        awaitingCommandAfterSpeech = false; busy = false
    }
    func recordUI(_ action: String) {
        guard let id = conversationID else { return }
        post("api/conversations/\(id)/controls", ["action": action, "surface": "desktop-voice"], track: false) { result in
            if case .failure = result { self.status.button?.toolTip = "Control applied; history sync unavailable" }
        }
    }
    func listenNow() {
        stopAnswer(cancelTask: busy); paused = false; pauseItem.title = "Pause Listening"; active = true
        show()
        if AVCaptureDevice.authorizationStatus(for: .audio) != .authorized || SFSpeechRecognizer.authorizationStatus() != .authorized { enableVoice() }
        else { beginListening() }
    }
    func newConversation() {
        recordUI("newConversation"); stopAnswer(); historyPinned = false
        conversationID = nil; taskID = nil; taskState = ""; taskView = [:]; history = []
        lastQuestion = ""; lastAnswer = ""; active = false
        setText("", title: "TOM · New conversation"); transition(.idle); show(); publishOverlay()
    }
    func taskControl(_ action: String) {
        guard let id = taskID else { return }
        post("task/\(id)/\(action)", ["surface":"desktop-voice"], track: false) { result in
            switch result {
            case .success(let json):
                if let task = json["task"] as? [String: Any] { self.taskView = task; self.taskState = task["state"] as? String ?? "" }
                self.setText("", title: "TOM · Task " + self.taskState.lowercased()); self.publishOverlay()
            case .failure(let error): self.setText(error.localizedDescription, title: "TOM · Task control error")
            }
        }
    }
    func restoreConversation(_ id: String) {
        guard UUID(uuidString: id) != nil else { return }
        if id != conversationID { stopAnswer() }
        URLSession.shared.dataTask(with: base.appendingPathComponent("api/conversations/\(id)")) { data, response, error in
            DispatchQueue.main.async {
                guard error == nil, (response as? HTTPURLResponse)?.statusCode == 200, let data,
                    let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                    let messages = json["messages"] as? [[String: Any]] else { self.setText("Conversation unavailable in this project.", title: "TOM · History error"); return }
                self.conversationID = id
                self.history = messages.suffix(16).compactMap { message in
                    guard let role = message["role"] as? String, let content = message["content"] as? String else { return nil }
                    return ["role": role, "content": content]
                }
                self.lastQuestion = self.history.last(where: { $0["role"] == "user" })?["content"] ?? ""
                self.lastAnswer = self.history.last(where: { $0["role"] == "assistant" })?["content"] ?? ""
                self.taskView = json["liveTask"] as? [String: Any] ?? [:]
                self.taskID = self.taskView["taskId"] as? String; self.taskState = self.taskView["state"] as? String ?? ""
                self.historyPinned = false; self.recordUI("continueConversation")
                self.setText("", title: "TOM · Conversation loaded"); self.transition(.idle); self.show()
            }
        }.resume()
    }
    func exportConversation(_ id: String) {
        guard UUID(uuidString: id) != nil else { return }
        URLSession.shared.dataTask(with: base.appendingPathComponent("api/conversations/\(id)/export")) { data, response, error in
            DispatchQueue.main.async {
                guard error == nil, (response as? HTTPURLResponse)?.statusCode == 200, let data else { self.setText("Export unavailable.", title: "TOM · Export error"); return }
                let save = NSSavePanel(); save.nameFieldStringValue = "tom-conversation-" + id + ".json"
                save.beginSheetModal(for: self.panel) { result in
                    guard result == .OK, let url = save.url else { return }
                    do { try data.write(to: url, options: .atomic) }
                    catch { self.setText(error.localizedDescription, title: "TOM · Export error") }
                }
            }
        }.resume()
    }
    func applicationWillTerminate(_ notification: Notification) { paused = true; stopListening(); network?.cancel() }
}

if CommandLine.arguments.contains("--self-test") {
    assert(VoiceInput.command(afterWake: "Hey Tom, what time is it?") == "what time is it?")
    assert(VoiceInput.command(afterWake: "hey tomorrow is Monday") == nil)
    assert(VoiceInput.command(afterWake: "Hey Tom") == "")
    assert(VoiceInput.spoken("**Hello**") == "Hello")
    assert(VoiceInput.isStop("stop"))
    assert(VoiceInput.isStop("Tom, cancel"))
    assert(!VoiceInput.isStop("stop the server after approval"))
    _ = NSApplication.shared
    let backend = URL(string: "http://127.0.0.1:3197")!
    assert(VoiceInput.trustedPage(URL(string: "http://127.0.0.1:3197/assistant/"), base: backend))
    assert(!VoiceInput.trustedPage(URL(string: "https://example.com/assistant/"), base: backend))
    assert(!VoiceInput.trustedPage(URL(string: "http://127.0.0.1:3197/"), base: backend))
    assert(Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") != nil)
    assert(Bundle.main.object(forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription") != nil)
    print("TOM Companion: wake/stop parsing, native web bridge origin checks, spoken text and privacy metadata passed. No microphone opened.")
} else {
    let app = NSApplication.shared
    let delegate = Companion()
    app.delegate = delegate
    app.setActivationPolicy(.accessory)
    app.run()
}
