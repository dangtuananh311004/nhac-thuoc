import AVFoundation
import Speech
import UIKit
import WebKit

/// Bộ nghe gốc của Apple cho trang web: nhận lệnh start/stop/auto/abort từ speech-shim.js và gửi chữ về.
final class SpeechBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?
    weak var presenter: UIViewController?
    private let allowedHost: String

    private final class Session {
        let id: Int
        var autoStop: Bool
        let record: Bool        // trang cần cả âm thanh để gửi máy chủ AI chép; bộ nghe của Apple chỉ cho chữ nháp
        let duplex: Bool        // live chat: thu âm ngay trong lúc app đang đọc to, có khử tiếng loa
        let engine = AVAudioEngine()
        let request = SFSpeechAudioBufferRecognitionRequest()
        var task: SFSpeechRecognitionTask?
        var committed = ""      // các câu trước, khi bộ nghe tách câu sau khoảng lặng
        var current = ""
        var boundary = false
        var alternatives: [String] = []
        var stopping = false
        var canDraft = false
        var audioOn = false
        var shared = false      // dùng micro chung của live chat, không tự mở tắt
        var silence: Timer?
        var deadline: Timer?
        var text: String { [committed, current].filter { !$0.isEmpty }.joined(separator: " ") }
        init(id: Int, autoStop: Bool, record: Bool, duplex: Bool) {
            self.id = id; self.autoStop = autoStop; self.record = record; self.duplex = duplex
        }
    }
    private var session: Session?
    private lazy var speaker = Speaker { [weak self] id, ok in self?.spoken(id, ok) }

    // Live chat trên Dynamic Island: micro mở suốt cuộc nói chuyện, kể cả khi app ở nền
    let island = Island()
    private(set) var liveOn = false
    private var tick: Timer?
    private var waiting = 0             // số nhịp trang chưa trả lời
    private var answered = Date()
    private lazy var mic = LiveMic(onPCM: { [weak self] chunk in
        guard let self, let s = self.session, s.shared, s.audioOn else { return }
        self.send(s, "pcm", ["b64": chunk])
    }, onLost: { [weak self] in self?.stopLive(tell: "Micro bị ngắt nên live chat đã dừng.") })

    init(allowedHost: String) {
        self.allowedHost = allowedHost
        super.init()
        island.clean()
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(interrupted), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(audioInterrupted), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(foreground), name: UIApplication.willEnterForegroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(stoppedOnIsland), name: .stopMic, object: nil)
    }

    // MARK: - Live chat và Dynamic Island

    /// tell khác nil: báo trang tắt live chat theo.
    func stopLive(tell: String?) {
        guard liveOn else { return }
        liveOn = false
        tick?.invalidate(); tick = nil
        if let tell {
            speaker.stop()
            webView?.callAsyncJavaScript("window.__islandStop && window.__islandStop(msg)", arguments: ["msg": tell], in: nil, in: .page, completionHandler: nil)
        }
        if let s = session, s.shared { end(s) }
        mic.stop()
        island.end()
    }

    @objc private func stoppedOnIsland() { stopLive(tell: "Đã tắt live chat.") }

    /// App ở nền thì iOS làm chậm đồng hồ của trang web. App gõ nhịp thay, để trang vẫn nghe và trả lời kịp.
    private func startTicking() {
        waiting = 0; answered = Date()
        tick?.invalidate()
        tick = Timer.scheduledTimer(withTimeInterval: 0.06, repeats: true) { [weak self] _ in
            guard let self, self.liveOn else { return }
            // Trang bị iOS cho ngủ: tắt micro và đảo, không để micro mở mà không ai nghe.
            if -self.answered.timeIntervalSinceNow > 15 { return self.stopLive(tell: "iPhone đã tạm dừng app nên live chat tắt.") }
            guard self.waiting < 4 else { return }
            self.waiting += 1
            self.webView?.callAsyncJavaScript("window.__docpdfTick && window.__docpdfTick()", arguments: [:], in: nil, in: .page) { [weak self] _ in
                guard let self else { return }
                self.waiting = max(0, self.waiting - 1); self.answered = Date()
            }
        }
    }

    @objc private func foreground() { tick?.invalidate(); tick = nil }

    /// Xin quyền ngay lần mở đầu, để hộp hỏi quyền không cắt ngang thao tác giữ nút.
    static func requestPermissions(_ done: @escaping (_ mic: Bool, _ speech: Bool) -> Void) {
        let askMic = { (speech: Bool) in
            AVAudioSession.sharedInstance().requestRecordPermission { mic in
                DispatchQueue.main.async { done(mic, speech) }
            }
        }
        // Máy giả lập không có ai bấm hộp hỏi quyền
        if UserDefaults.standard.bool(forKey: "skipPermissions") { return askMic(false) }
        SFSpeechRecognizer.requestAuthorization { askMic($0 == .authorized) }
    }

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == allowedHost,
              let body = message.body as? [String: Any],
              let cmd = body["cmd"] as? String, let id = body["id"] as? Int else { return }
        if cmd == "start" {
            speaker.stop()             // đang đọc to mà mở micro: ngừng đọc, để không nghe lại chính mình
            if let old = session { end(old) }
            let s = Session(id: id, autoStop: !(body["continuous"] as? Bool ?? false),
                            record: body["record"] as? Bool ?? false,
                            duplex: body["duplex"] as? Bool ?? false)
            session = s
            let lang = body["lang"] as? String ?? "vi-VN"
            let hints = body["hints"] as? [String] ?? []
            Self.requestPermissions { [weak self] mic, speech in
                guard let self, self.session === s else { return }
                s.canDraft = speech && !s.duplex
                // Thu âm cho máy chủ AI chỉ cần micro; chữ nháp thì cần thêm quyền nhận dạng giọng nói.
                if mic && (speech || s.record) { self.begin(s, lang: lang, hints: hints) } else { self.denied(s) }
            }
            return
        }
        if cmd == "live" {           // trang bật hoặc tắt live chat
            stopLive(tell: nil)
            if body["on"] as? Bool == true { liveOn = true; island.start(doc: body["doc"] as? String ?? "") }
            return
        }
        if cmd == "bar" {            // khung micro nở ra hai bên đảo thì giờ và pin nhường chỗ
            (presenter as? WebViewController)?.hidesBar = !(body["on"] as? Bool ?? true)
            return
        }
        if cmd == "state" {          // nghe, nghĩ, trả lời
            if liveOn { island.update(body["phase"] as? String ?? "listen", body["line"] as? String ?? "") }
            return
        }
        if cmd == "warm" {           // trang vừa chọn bộ nghe này: nạp sẵn để câu đầu không phải chờ
            switch body["engine"] as? String {
            case "cohere": ChunkFormer.shared.unload(); Qwen.shared.unload(); Cohere.shared.warm()
            case "qwen": ChunkFormer.shared.unload(); Cohere.shared.unload(); Qwen.shared.warm()
            default: break
            }
            return
        }
        if cmd == "speak" {          // live chat: đọc to một câu trả lời
            let duplex = session?.duplex == true || mic.running     // micro đang mở kèm khử tiếng loa: để yên, đọc luôn
            if let s = session, !duplex { end(s) }
            speaker.say(id, body["text"] as? String ?? "", lang: body["lang"] as? String ?? "vi-VN", keepSession: duplex)
            return
        }
        if cmd == "hush" {           // người dùng ngắt lời hoặc tắt live chat
            speaker.stop()
            if session == nil && !mic.running { speaker.release() }
            return
        }
        if cmd == "getQwen" { return QwenStore.shared.ask(from: presenter) }
        if cmd == "removeQwen" { return QwenStore.shared.askRemove(from: presenter) }
        if cmd == "transcribe" {     // trang gửi đoạn đã thu, model trong máy chép thành chữ
            guard let b64 = body["b64"] as? String, let pcm = Data(base64Encoded: b64) else { return }
            let done: (Result<String, Error>) -> Void = { [weak self] result in
                switch result {
                case .success(let text): self?.reply(id, ["text": text])
                case .failure(let e): self?.reply(id, ["error": e.localizedDescription])
                }
            }
            let engine = body["engine"] as? String
            // Các bộ nghe nặng không giữ trong bộ nhớ cùng lúc
            if engine != "cohere" { Cohere.shared.unload() }
            if engine != "chunk" { ChunkFormer.shared.unload() }
            if engine != "qwen" { Qwen.shared.unload() }
            if engine == "qwen" {
                Qwen.shared.transcribe(pcm, hints: body["hints"] as? String ?? "", done: done)
            } else if engine == "cohere" {
                Cohere.shared.transcribe(pcm, done: done)
            } else if engine == "tiny" {
                TinyASR.shared.transcribe(pcm, hints: body["hints"] as? String ?? "", done: done)
            } else {
                ChunkFormer.shared.transcribe(pcm, done: done)
            }
            return
        }
        guard let s = session, s.id == id else { return }
        switch cmd {
        case "stop": finish(s)
        case "auto": s.autoStop = true; armSilence(s)
        case "abort": end(s)
        default: break
        }
    }

    // MARK: - Một phiên nghe

    private func begin(_ s: Session, lang: String, hints: [String]) {
        if s.stopping { return fail(s, "no-speech") }   // đã nhả tay trước khi micro kịp mở
        let recognizer = SFSpeechRecognizer(locale: Locale(identifier: lang))
        if !s.record {
            guard let recognizer else { return fail(s, "iPhone chưa hỗ trợ nghe tiếng Việt") }
            guard recognizer.isAvailable else { return fail(s, "network") }
        }
        if liveOn {
            do { if !mic.running { try mic.start() } } catch { return fail(s, "audio-capture", error.localizedDescription) }
            // Nói chen cần khử tiếng loa; không có thì báo lỗi để trang bỏ qua phần nói chen.
            if s.duplex && !mic.cancelsEcho { return fail(s, "audio-capture") }
            s.shared = true
            s.audioOn = true
            if !s.record, let recognizer {   // bộ nghe của Apple: nhận âm thanh từ micro chung
                s.request.shouldReportPartialResults = true
                s.request.taskHint = .dictation
                s.request.contextualStrings = hints
                mic.feed(s.request)
                recognize(s, recognizer)
            }
            began(s)
            return
        }
        do {
            let audio = AVAudioSession.sharedInstance()
            if s.duplex {
                try audio.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
            } else {
                try audio.setCategory(.record, mode: s.record ? .default : .measurement, options: .duckOthers)
            }
            try audio.setActive(true, options: .notifyOthersOnDeactivation)
            let input = s.engine.inputNode
            if s.duplex {
                // Khử tiếng loa bằng bộ xử lý thoại của iPhone. Không bật được thì báo lỗi luôn:
                // thu mà không khử thì app sẽ nghe lại chính mình.
                try input.setVoiceProcessingEnabled(true)
                if #available(iOS 17.0, *) {   // mặc định iPhone hạ nhỏ mọi tiếng khác, làm giọng đọc bé đi
                    input.voiceProcessingOtherAudioDuckingConfiguration =
                        AVAudioVoiceProcessingOtherAudioDuckingConfiguration(enableAdvancedDucking: false, duckingLevel: .min)
                }
                _ = s.engine.mainMixerNode     // bộ xử lý thoại cần cả đường ra
            }
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { return fail(s, "audio-capture") }
            s.request.shouldReportPartialResults = true
            s.request.taskHint = .dictation
            s.request.contextualStrings = hints
            let pcm = s.record ? PCMConverter(from: format) : nil
            input.installTap(onBus: 0, bufferSize: s.record ? 4096 : 1024, format: format) { [weak self, weak s, request = s.request] buffer, _ in
                if s?.canDraft == true { request.append(buffer) }
                guard let chunk = pcm?.convert(buffer) else { return }
                DispatchQueue.main.async {
                    guard let self, let s, self.session === s else { return }
                    self.send(s, "pcm", ["b64": chunk])
                }
            }
            s.audioOn = true
            s.engine.prepare()
            try s.engine.start()
        } catch {
            return fail(s, "audio-capture", error.localizedDescription)
        }
        if s.canDraft, let recognizer, recognizer.isAvailable { recognize(s, recognizer) }
        began(s)
    }

    private func recognize(_ s: Session, _ recognizer: SFSpeechRecognizer) {
        s.task = recognizer.recognitionTask(with: s.request) { [weak self, weak s] result, error in
            DispatchQueue.main.async {
                guard let self, let s, self.session === s else { return }
                if let result { self.received(s, result) }
                if let error, self.session === s { self.failed(s, error as NSError) }
            }
        }
    }

    private func began(_ s: Session) {
        send(s, "start")
        send(s, "audiostart")
        armSilence(s)
        if s.record { return }
        // Trang web coi phiên không có gì sau 4 giây là treo; báo "vẫn đang nghe" để người dùng kịp nghĩ.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self, weak s] in
            guard let self, let s, self.session === s, s.text.isEmpty, !s.stopping else { return }
            self.send(s, "result", ["alts": [""], "final": false])
        }
    }

    private func received(_ s: Session, _ r: SFSpeechRecognitionResult) {
        let t = r.bestTranscription.formattedString
        if !t.isEmpty {
            // Sau một khoảng lặng, bộ nghe có thể bắt đầu lại từ câu mới: giữ câu cũ.
            if s.boundary, !s.current.isEmpty, !t.lowercased().hasPrefix(s.current.prefix(6).lowercased()) {
                s.committed = s.text
            }
            s.boundary = false
            s.current = t
            s.alternatives = r.transcriptions.dropFirst().prefix(4).map(\.formattedString)
        }
        if r.speechRecognitionMetadata != nil { s.boundary = true }
        if r.isFinal {
            if s.record && !s.stopping { return draftEnded(s) }
            return deliverFinal(s)
        }
        guard !t.isEmpty else { return }
        send(s, "result", ["alts": [s.text], "final": false])
        armSilence(s)
    }

    /// Bộ nghe của Apple dừng trước (lỗi, hết giờ) khi đang thu âm: giữ chữ nháp, vẫn thu tiếp.
    private func draftEnded(_ s: Session) {
        s.task = nil
        if !s.text.isEmpty { send(s, "result", ["alts": [s.text], "final": false]) }
    }

    private func failed(_ s: Session, _ e: NSError) {
        if s.record { return s.stopping ? deliverFinal(s) : draftEnded(s) }
        if !s.text.isEmpty { return deliverFinal(s) }
        if e.localizedDescription.localizedCaseInsensitiveContains("dictation") {
            return fail(s, "hãy bật Đọc chính tả trong Cài đặt › Cài đặt chung › Bàn phím", e.localizedDescription)
        }
        if s.stopping || [203, 1110].contains(e.code) { return fail(s, "no-speech") }
        if e.domain == NSURLErrorDomain { return fail(s, "network", e.localizedDescription) }
        fail(s, "\(e.domain) \(e.code)", e.localizedDescription)
    }

    /// Chế độ chạm: ngừng nói thì tự chốt câu.
    private func armSilence(_ s: Session) {
        s.silence?.invalidate()
        guard s.autoStop, !s.stopping else { return }
        s.silence = Timer.scheduledTimer(withTimeInterval: s.text.isEmpty ? 7 : 1.8, repeats: false) { [weak self, weak s] _ in
            guard let self, let s, self.session === s else { return }
            self.finish(s)
        }
    }

    /// Nhả tay: tắt micro ngay, đợi bộ nghe trả nốt chữ cuối, tối đa 1,2 giây.
    private func finish(_ s: Session) {
        guard !s.stopping else { return }
        s.stopping = true
        if s.record {
            // Thu thêm một chút để không cụt chữ cuối, rồi mới tắt micro.
            guard s.audioOn else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self, weak s] in
                guard let self, let s, self.session === s else { return }
                self.stopAudio(s)
                // Máy chủ AI mới là bên chép chữ chính, nên không chờ bộ nghe của Apple; để khối âm thanh cuối kịp tới trang.
                DispatchQueue.main.async { if self.session === s { self.deliverFinal(s) } }
            }
            return
        }
        guard s.task != nil else { return }
        stopAudio(s)
        s.request.endAudio()
        s.deadline = Timer.scheduledTimer(withTimeInterval: 1.2, repeats: false) { [weak self, weak s] _ in
            guard let self, let s, self.session === s else { return }
            self.deliverFinal(s)
        }
    }

    private func deliverFinal(_ s: Session) {
        guard !s.text.isEmpty else { return s.record ? end(s) : fail(s, "no-speech") }
        let alts = s.committed.isEmpty ? s.alternatives : []
        send(s, "result", ["alts": [s.text] + alts, "final": true])
        end(s)
    }

    private func fail(_ s: Session, _ code: String, _ message: String = "") {
        send(s, "error", ["error": code, "message": message])
        end(s)
    }

    private func end(_ s: Session) {
        stopAudio(s)
        s.silence?.invalidate()
        s.deadline?.invalidate()
        s.task?.cancel()
        s.task = nil
        if session === s { session = nil }
        send(s, "end")
    }

    private func stopAudio(_ s: Session) {
        guard s.audioOn else { return }
        s.audioOn = false
        if s.shared { mic.feed(nil); return }
        s.engine.inputNode.removeTap(onBus: 0)
        s.engine.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func denied(_ s: Session) {
        fail(s, "aborted")
        let a = UIAlertController(title: "App chưa được phép nghe",
                                  message: "Mở Cài đặt rồi bật Micrô và Nhận dạng giọng nói cho app PDF.",
                                  preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Để sau", style: .cancel))
        a.addAction(UIAlertAction(title: "Mở Cài đặt", style: .default) { _ in
            if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
        })
        presenter?.present(a, animated: true)
    }

    @objc private func interrupted() {
        if liveOn {
            if mic.running { return startTicking() }   // rời app giữa cuộc live chat: nghe và trả lời tiếp
            stopLive(tell: "Đã tắt live chat.")
        }
        speaker.stop()
        if let s = session { finish(s) }
    }

    @objc private func audioInterrupted(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
        DispatchQueue.main.async {       // cuộc gọi đến, Siri…
            self.stopLive(tell: "Live chat đã dừng vì app khác cần micro.")
            self.interrupted()
        }
    }

    private func reply(_ id: Int, _ data: [String: Any]) {
        webView?.callAsyncJavaScript("window.__chunkformer && window.__chunkformer(id, data)",
                                     arguments: ["id": id, "data": data], in: nil, in: .page, completionHandler: nil)
    }

    private func spoken(_ id: Int, _ ok: Bool) {
        webView?.callAsyncJavaScript("window.__spoken && window.__spoken(id, ok)",
                                     arguments: ["id": id, "ok": ok], in: nil, in: .page, completionHandler: nil)
    }

    private func send(_ s: Session, _ type: String, _ data: [String: Any] = [:]) {
        webView?.callAsyncJavaScript("window.__nativeSpeech && window.__nativeSpeech(id, type, data)",
                                     arguments: ["id": s.id, "type": type, "data": data],
                                     in: nil, in: .page, completionHandler: nil)
    }
}

/// Đọc to câu trả lời của AI bằng giọng có sẵn trong iPhone.
private final class Speaker: NSObject, AVSpeechSynthesizerDelegate {
    private let synth = AVSpeechSynthesizer()
    private let done: (Int, Bool) -> Void
    private var current: (id: Int, utterance: AVSpeechUtterance)?

    init(done: @escaping (Int, Bool) -> Void) {
        self.done = done
        super.init()
        synth.delegate = self
    }

    func say(_ id: Int, _ text: String, lang: String, keepSession: Bool = false) {
        stop()
        guard !text.isEmpty else { return done(id, true) }
        if !keepSession { do {
            // Phiên thu âm để loa ở chế độ chỉ ghi: phải đổi sang phát thì mới có tiếng.
            // .playback còn giúp nghe được khi iPhone đang gạt nút im lặng.
            let audio = AVAudioSession.sharedInstance()
            try audio.setCategory(.playback, mode: .spokenAudio, options: .duckOthers)
            try audio.setActive(true)
        } catch { return done(id, false) } }
        let u = AVSpeechUtterance(string: text)
        u.voice = Self.voice(lang)
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.05
        current = (id, u)
        synth.speak(u)
    }

    /// Báo cho trang là đã xong ngay, không chờ bộ đọc trả lời.
    func stop() {
        guard let c = current else { return }
        current = nil
        synth.stopSpeaking(at: .immediate)
        done(c.id, false)
    }

    /// Trả loa lại cho app khác (nhạc đang phát…).
    func release() { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }

    /// Giọng hay nhất đã tải về máy cho ngôn ngữ này.
    private static func voice(_ lang: String) -> AVSpeechSynthesisVoice? {
        let all = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == lang }
        return all.max { $0.quality.rawValue < $1.quality.rawValue } ?? AVSpeechSynthesisVoice(language: lang)
    }

    private func ended(_ u: AVSpeechUtterance, _ ok: Bool) {
        DispatchQueue.main.async {
            guard let c = self.current, c.utterance === u else { return }
            self.current = nil
            self.done(c.id, ok)
        }
    }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { ended(u, true) }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { ended(u, false) }
}

/// Đổi âm thanh micro về 16 kHz, một kênh, 16 bit cho máy chủ AI.
final class PCMConverter {
    private let converter: AVAudioConverter
    private let output: AVAudioFormat

    init?(from input: AVAudioFormat) {
        guard let output = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: input, to: output) else { return nil }
        if input.channelCount > 1 { converter.channelMap = [0] }   // bộ xử lý thoại có thể trả nhiều kênh, tiếng nói ở kênh đầu
        self.converter = converter
        self.output = output
    }

    func convert(_ buffer: AVAudioPCMBuffer) -> String? { mono(buffer).flatMap(Self.base64) }

    static func base64(_ b: AVAudioPCMBuffer) -> String? {
        b.int16ChannelData.map { Data(bytes: $0[0], count: Int(b.frameLength) * 2).base64EncodedString() }
    }

    func mono(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 16000 / buffer.format.sampleRate) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: capacity) else { return nil }
        var used = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if used { status.pointee = .noDataNow; return nil }
            used = true
            status.pointee = .haveData
            return buffer
        }
        return error == nil && out.frameLength > 0 ? out : nil
    }
}
