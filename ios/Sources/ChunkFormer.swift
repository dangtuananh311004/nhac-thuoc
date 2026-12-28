import Foundation

/// Bộ nghe tiếng Việt ChunkFormer (khanhld/chunkformer-ctc-large-vie) chạy ngay trên máy, không cần mạng.
/// File ONNX nhận thẳng PCM 16 kHz thang 16 bit và trả về mã chữ của từng khung 80 ms (xem ios/model/export.py).
final class ChunkFormer {
    static let shared = ChunkFormer()
    static let modelURL = Bundle.main.url(forResource: "chunkformer", withExtension: "onnx")
    static var available: Bool { modelURL != nil && vocabURL != nil }
    private static let vocabURL = Bundle.main.url(forResource: "chunkformer-vocab", withExtension: "txt")

    private let queue = DispatchQueue(label: "chunkformer", qos: .userInitiated)
    private var runner: OpaquePointer?
    private var vocab: [Int64: String] = [:]

    /// Nạp sẵn model để câu đầu tiên không phải chờ.
    func warm() { queue.async { try? self.load() } }

    /// Trả nhớ khi iPhone thiếu bộ nhớ; lần nghe sau tự nạp lại.
    func unload() { queue.async { ort_runner_close(self.runner); self.runner = nil } }

    func transcribe(_ pcm: Data, done: @escaping (Result<String, Error>) -> Void) {
        queue.async {
            let r = Result { try self.run(pcm) }
            DispatchQueue.main.async { done(r) }
        }
    }

    private static func error(_ why: String) -> NSError {
        NSError(domain: "ChunkFormer", code: 1, userInfo: [NSLocalizedDescriptionKey: why])
    }

    private func load() throws {
        if runner != nil { return }
        guard let model = Self.modelURL, let words = Self.vocabURL else {
            throw Self.error("app không có file model")
        }
        if vocab.isEmpty {
            // mỗi dòng: "chữ mã"
            for line in try String(contentsOf: words, encoding: .utf8).split(separator: "\n") {
                guard let cut = line.lastIndex(of: " "), let id = Int64(line[line.index(after: cut)...]) else { continue }
                vocab[id] = String(line[..<cut])
            }
        }
        var why = [CChar](repeating: 0, count: 400)
        runner = ort_runner_open(model.path, 2, &why, why.count)     // iPhone có 2 nhân nhanh
        if runner == nil { throw Self.error(String(cString: why)) }
    }

    private func run(_ pcm: Data) throws -> String {
        try load()
        guard let runner else { return "" }
        let count = min(pcm.count / 2, 16000 * 60)
        guard count >= 16000 * 3 / 10 else { return "" }     // dưới 0,3 giây thì chưa có chữ nào
        // thêm 0,3 giây im lặng ở cuối để không cụt chữ cuối khi nhả tay sớm
        let padded = count + 4800
        var samples = [Float](repeating: 0, count: padded)
        pcm.withUnsafeBytes { raw in
            for i in 0..<count { samples[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) }
        }
        var ids = [Int64](repeating: 0, count: padded / 1280 + 8)
        var why = [CChar](repeating: 0, count: 400)
        let n = ort_runner_run(runner, samples, padded, &ids, ids.count, &why, why.count)
        if n < 0 { throw Self.error(String(cString: why)) }
        // CTC: gộp mã lặp liền nhau, bỏ mã 0 (khung không có chữ)
        var text = "", last: Int64 = 0
        for id in ids.prefix(n) {
            if id != last, id != 0, let w = vocab[id], !w.hasPrefix("<") { text += w }
            last = id
        }
        return text.replacingOccurrences(of: "\u{2581}", with: " ").trimmingCharacters(in: .whitespaces)
    }
}
