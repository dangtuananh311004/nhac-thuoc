import Foundation

/// Bộ nghe Qwen3-ASR 1.7B (Alibaba Qwen, Apache-2.0), bản nén 4 bit, chạy ngay trên máy sau khi đã tải model.
/// Phần tính nằm trong Qwen.c, phần tải nằm trong QwenStore.swift.
final class Qwen {
    static let shared = Qwen()
    private static let tokens = Bundle.main.path(forResource: "qwen-tokens", ofType: "bin")
    static var available: Bool { tokens != nil }

    private let queue = DispatchQueue(label: "qwen", qos: .userInitiated)
    private var model: OpaquePointer?
    private var ticket = 0      // chỉ đổi trên luồng chính

    /// Nạp sẵn model để câu đầu tiên không phải chờ.
    func warm() { queue.async { try? self.load() } }

    /// Trả nhớ khi iPhone thiếu bộ nhớ hoặc khi đổi bộ nghe; lần nghe sau tự nạp lại.
    func unload(_ done: (() -> Void)? = nil) {
        queue.async { qwen_close(self.model); self.model = nil; if let done { DispatchQueue.main.async(execute: done) } }
    }

    /// Gọi trên luồng chính. Lượt mới thay lượt cũ. hints: tên file, thuật ngữ cách nhau bằng dấu phẩy.
    func transcribe(_ pcm: Data, hints: String, done: @escaping (Result<String, Error>) -> Void) {
        ticket += 1
        let mine = ticket
        qwen_newest(mine)
        queue.async {
            let r = Result { try self.run(pcm, hints, mine) }
            DispatchQueue.main.async { done(r) }
        }
    }

    private static func error(_ why: String) -> NSError {
        NSError(domain: "Qwen", code: 1, userInfo: [NSLocalizedDescriptionKey: why])
    }

    private func load() throws {
        if model != nil { return }
        guard let tokens = Self.tokens, QwenStore.shared.ready else { throw Self.error("chưa tải model Qwen về máy") }
        var fast: Int32 = 0, size = MemoryLayout<Int32>.size     // số nhân nhanh của máy
        if sysctlbyname("hw.perflevel0.physicalcpu", &fast, &size, nil, 0) != 0 || fast < 1 { fast = 2 }
        var why = [CChar](repeating: 0, count: 400)
        model = qwen_open(QwenStore.folder.path, tokens, min(fast, 4), &why, why.count)
        if model == nil { throw Self.error(String(cString: why)) }
    }

    private func run(_ pcm: Data, _ hints: String, _ mine: Int) throws -> String {
        try load()
        let count = min(pcm.count / 2, 16000 * 60)
        guard count >= 16000 * 3 / 10 else { return "" }         // dưới 0,3 giây thì chưa có chữ nào
        var samples = [Float](repeating: 0, count: count)
        pcm.withUnsafeBytes { raw in
            for i in 0..<count {
                samples[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) / 32768
            }
        }
        var out = [CChar](repeating: 0, count: 16000), why = [CChar](repeating: 0, count: 400)
        // Tên file trên iPhone có thể tách dấu khỏi chữ; ghép lại cho đúng cách model đã học
        let n = qwen_run(model, mine, samples, count, hints.precomposedStringWithCanonicalMapping, &out, out.count, &why, why.count)
        if n == -2 { throw Self.error("đã có lượt nghe mới hơn") }
        if n < 0 { throw Self.error(String(cString: why)) }
        return String(cString: out).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
