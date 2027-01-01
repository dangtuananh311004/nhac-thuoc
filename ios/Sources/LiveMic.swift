import ActivityKit
import AVFoundation
import Speech
import UIKit

/// Micro mở suốt một cuộc live chat. iOS không cho app đang ở nền mở micro mới, nên các lượt nghe và nói chen
/// dùng chung một lần mở này, không tắt mở theo từng câu.
final class LiveMic {
    private var engine = AVAudioEngine()
    private(set) var running = false
    /// Có khử tiếng loa hay không. Không khử được thì chỉ nghe khi AI không nói.
    private(set) var cancelsEcho = true
    private var heard = false
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?   // đọc ở luồng âm thanh, ghi ở luồng chính
    private var check: Timer?
    private var watcher: NSObjectProtocol?
    private let onPCM: (String) -> Void
    private let onLost: () -> Void

    init(onPCM: @escaping (String) -> Void, onLost: @escaping () -> Void) { self.onPCM = onPCM; self.onLost = onLost }

    /// Bộ nghe của Apple đang cần âm thanh, hoặc nil khi xong câu.
    func feed(_ r: SFSpeechAudioBufferRecognitionRequest?) { lock.lock(); request = r; lock.unlock() }

    func start() throws {
        do { try open(echo: cancelsEcho) } catch {
            guard cancelsEcho else { throw error }
            cancelsEcho = false
            try open(echo: false)
        }
    }

    private func open(echo: Bool) throws {
        close()
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.playAndRecord, mode: echo ? .voiceChat : .default, options: [.defaultToSpeaker, .allowBluetooth])
        try audio.setActive(true, options: .notifyOthersOnDeactivation)
        engine = AVAudioEngine()
        let input = engine.inputNode
        if echo {
            try input.setVoiceProcessingEnabled(true)
            if #available(iOS 17.0, *) {
                input.voiceProcessingOtherAudioDuckingConfiguration =
                    AVAudioVoiceProcessingOtherAudioDuckingConfiguration(enableAdvancedDucking: false, duckingLevel: .min)
            }
            _ = engine.mainMixerNode
        }
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0, let pcm = PCMConverter(from: format) else {
            throw NSError(domain: "LiveMic", code: 1, userInfo: [NSLocalizedDescriptionKey: "Không mở được micro"])
        }
        heard = false
        let current = engine
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
            guard let self, let mono = pcm.mono(buffer) else { return }
            self.lock.lock(); let r = self.request; self.lock.unlock()
            r?.append(mono)
            guard let chunk = PCMConverter.base64(mono) else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.running, self.engine === current else { return }
                self.heard = true
                self.onPCM(chunk)
            }
        }
        engine.prepare()
        do { try engine.start() } catch { input.removeTap(onBus: 0); throw error }
        running = true
        // Cắm tai nghe hay đổi loa làm iPhone dừng bộ thu: mở lại.
        watcher = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            guard let self, self.running, !self.engine.isRunning else { return }
            self.reopen()
        }
        // Có máy bật khử tiếng loa xong thì micro im hẳn: chuyển sang thu thường.
        check = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: false) { [weak self] _ in
            guard let self, self.running, !self.heard else { return }
            if self.cancelsEcho { self.cancelsEcho = false; self.reopen() } else { self.stop(); self.onLost() }
        }
    }

    private func reopen() { do { try start() } catch { stop(); onLost() } }

    private func close() {
        check?.invalidate(); check = nil
        if let w = watcher { NotificationCenter.default.removeObserver(w); watcher = nil }
        if running { engine.inputNode.removeTap(onBus: 0); engine.stop() }
        running = false
    }

    func stop() {
        guard running else { return }
        close()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

/// Live Activity của live chat: mở, đổi trạng thái, đóng. iOS dưới 17 thì không làm gì.
final class Island {
    static var supported: Bool {
        if #available(iOS 17.0, *) { return UIDevice.current.userInterfaceIdiom == .phone }
        return false
    }
    private var activity: Any?
    private var tail: Task<Void, Never>?   // giữ đúng thứ tự cập nhật

    private func queue(_ work: @escaping () async -> Void) {
        let before = tail
        tail = Task { await before?.value; await work() }
    }

    /// Dọn đảo còn sót từ lần chạy trước (app bị tắt giữa chừng).
    func clean() {
        guard #available(iOS 17.0, *) else { return }
        let old = Activity<MicAttributes>.activities
        queue { for a in old { await a.end(nil, dismissalPolicy: .immediate) } }
    }

    func start(doc: String) {
        guard #available(iOS 17.0, *), Self.supported else { return }
        end()
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }   // người dùng tắt trong Cài đặt: live chat vẫn chạy
        do {
            activity = try Activity.request(attributes: MicAttributes(doc: String(doc.prefix(80)), started: .now), content: content("listen", ""))
        } catch { NSLog("DocPDF: không mở được Dynamic Island: %@", error.localizedDescription) }
    }

    func update(_ phase: String, _ line: String, alert: Bool = false) {
        guard #available(iOS 17.0, *), let a = activity as? Activity<MicAttributes> else { return }
        let c = content(phase, line)
        queue { await a.update(c, alertConfiguration: alert ? AlertConfiguration(title: "Live chat", body: "Live chat", sound: .default) : nil) }
    }

    func end() {
        guard #available(iOS 17.0, *), let a = activity as? Activity<MicAttributes> else { return }
        activity = nil
        queue { await a.end(nil, dismissalPolicy: .immediate) }
    }

    @available(iOS 17.0, *)
    private func content(_ phase: String, _ line: String) -> ActivityContent<MicAttributes.ContentState> {
        ActivityContent(state: .init(phase: phase, line: String(line.prefix(160))), staleDate: .now + 180)
    }
}
