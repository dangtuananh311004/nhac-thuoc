import Foundation
import OnnxRuntimeBindings

/// Bộ nghe tiếng Việt ChunkFormer (khanhld/chunkformer-ctc-large-vie) chạy ngay trên máy, không cần mạng.
/// File ONNX nhận thẳng PCM 16 kHz thang 16 bit và trả về mã chữ của từng khung 80 ms (xem ios/model/export.py).
final class ChunkFormer {
    static let shared = ChunkFormer()
    static let modelURL = Bundle.main.url(forResource: "chunkformer", withExtension: "onnx")
    static var available: Bool { modelURL != nil && vocabURL != nil }
    private static let vocabURL = Bundle.main.url(forResource: "chunkformer-vocab", withExtension: "txt")

    private let queue = DispatchQueue(label: "chunkformer", qos: .userInitiated)
    private var env: ORTEnv?
    private var session: ORTSession?
    private var vocab: [Int64: String] = [:]

    /// Nạp sẵn model để câu đầu tiên không phải chờ.
    func warm() { queue.async { try? self.load() } }

    /// Trả nhớ khi iPhone thiếu bộ nhớ; lần nghe sau tự nạp lại.
    func unload() { queue.async { self.session = nil } }

    func transcribe(_ pcm: Data, done: @escaping (Result<String, Error>) -> Void) {
        queue.async {
            let r = Result { try self.run(pcm) }
            DispatchQueue.main.async { done(r) }
        }
    }

    private func load() throws {
        if session != nil { return }
        guard let model = Self.modelURL, let words = Self.vocabURL else {
            throw NSError(domain: "ChunkFormer", code: 1, userInfo: [NSLocalizedDescriptionKey: "app không có file model"])
        }
        if vocab.isEmpty {
            // mỗi dòng: "chữ mã"
            for line in try String(contentsOf: words, encoding: .utf8).split(separator: "\n") {
                guard let cut = line.lastIndex(of: " "), let id = Int64(line[line.index(after: cut)...]) else { continue }
                vocab[id] = String(line[..<cut])
            }
        }
        let env = try self.env ?? ORTEnv(loggingLevel: .warning)
        self.env = env
        let options = try ORTSessionOptions()
        try options.setIntraOpNumThreads(2)      // iPhone có 2 nhân nhanh
        session = try ORTSession(env: env, modelPath: model.path, sessionOptions: options)
    }

    private func run(_ pcm: Data) throws -> String {
        try load()
        guard let session else { return "" }
        let count = min(pcm.count / 2, 16000 * 60)
        guard count >= 16000 * 3 / 10 else { return "" }     // dưới 0,3 giây thì chưa có chữ nào
        var samples = [Float](repeating: 0, count: count)
        pcm.withUnsafeBytes { raw in
            for i in 0..<count { samples[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) }
        }
        let data = samples.withUnsafeBytes { NSMutableData(bytes: $0.baseAddress!, length: $0.count) }
        let input = try ORTValue(tensorData: data, elementType: .float, shape: [NSNumber(value: count)])
        let out = try session.run(withInputs: ["pcm": input], outputNames: ["ids"], runOptions: nil)
        guard let ids = try out["ids"]?.tensorData() as Data? else { return "" }
        // CTC: gộp mã lặp liền nhau, bỏ mã 0 (khung không có chữ)
        var text = "", last: Int64 = 0
        ids.withUnsafeBytes { raw in
            for i in 0..<(raw.count / 8) {
                let id = raw.loadUnaligned(fromByteOffset: i * 8, as: Int64.self)
                if id != last, id != 0, let w = vocab[id], !w.hasPrefix("<") { text += w }
                last = id
            }
        }
        return text.replacingOccurrences(of: "\u{2581}", with: " ").trimmingCharacters(in: .whitespaces)
    }
}
