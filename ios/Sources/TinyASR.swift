import Foundation

/// Bộ nghe tiếng Việt TinyASR của Telegram (github.com/dkaraush/tinyasr, GPL-3.0) chạy ngay trên máy, không cần mạng.
/// Thư viện Rust được biên dịch từ mã nguồn lúc đóng gói (xem .github/workflows/ios.yml).
final class TinyASR {
    static let shared = TinyASR()
    private static let modelPath = Bundle.main.path(forResource: "tinyasr-vi", ofType: "tzf")
    private static let vadPath = Bundle.main.path(forResource: "tinyasr-vad", ofType: "onnx")
    static var available: Bool { modelPath != nil && vadPath != nil }

    private let queue = DispatchQueue(label: "tinyasr", qos: .userInitiated)
    private var models: OpaquePointer?

    /// Nạp sẵn model để câu đầu tiên không phải chờ.
    func warm() { queue.async { try? self.load() } }

    /// Trả nhớ khi iPhone thiếu bộ nhớ; lần nghe sau tự nạp lại.
    func unload() { queue.async { tinyasr_free(self.models); self.models = nil } }

    /// hints: tên file, thư mục, thuật ngữ. Bộ nghe nghiêng về các từ này khi âm gần giống.
    func transcribe(_ pcm: Data, hints: String, done: @escaping (Result<String, Error>) -> Void) {
        queue.async {
            let r = Result { try self.run(pcm, hints) }
            DispatchQueue.main.async { done(r) }
        }
    }

    private static func error(_ why: String) -> NSError {
        NSError(domain: "TinyASR", code: 1, userInfo: [NSLocalizedDescriptionKey: why])
    }

    private func load() throws {
        if models != nil { return }
        guard let model = Self.modelPath, let vad = Self.vadPath else { throw Self.error("app không có file model") }
        var why = [CChar](repeating: 0, count: 400)
        models = tinyasr_load_file(model, vad, &why, why.count)
        guard let models else { throw Self.error(String(cString: why)) }
        var fast: Int32 = 0, size = MemoryLayout<Int32>.size     // số nhân nhanh của máy
        if sysctlbyname("hw.perflevel0.physicalcpu", &fast, &size, nil, 0) != 0 || fast < 1 { fast = 2 }
        tinyasr_set_threads(models, UInt32(min(fast, 4)))
    }

    private struct Word: Decodable { let text: String }

    private func run(_ pcm: Data, _ hints: String) throws -> String {
        try load()
        let count = min(pcm.count / 2, 16000 * 60)
        guard count >= 16000 * 3 / 10 else { return "" }         // dưới 0,3 giây thì chưa có chữ nào
        // thêm 0,3 giây im lặng ở cuối để không cụt chữ cuối khi nhả tay sớm
        var samples = [Float](repeating: 0, count: count + 4800)
        pcm.withUnsafeBytes { raw in
            for i in 0..<count {
                samples[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) / 32768
            }
        }
        var why = [CChar](repeating: 0, count: 400)
        guard let file = tinyasr_file_new(models, "vi", 0, &why, why.count) else { throw Self.error(String(cString: why)) }
        defer { tinyasr_file_free(file) }
        if !hints.isEmpty { tinyasr_file_set_context(file, nil, hints, nil, 0) }
        tinyasr_file_push(file, samples, samples.count)
        tinyasr_file_finish(file)
        var words: [String] = []
        while let json = tinyasr_file_next(file) {
            words += try JSONDecoder().decode([Word].self, from: Data(String(cString: json).utf8)).map(\.text)
        }
        return words.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
