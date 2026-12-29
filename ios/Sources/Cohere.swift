import Foundation

/// Bộ nghe Cohere Transcribe 2.0 Nano (Cohere Labs, Apache-2.0), bản nén 4 bit, chạy ngay trên máy, không cần mạng.
/// Nghe câu trộn Việt – Anh đúng hơn TinyASR nhưng nặng hơn nhiều. Phần tính nằm trong Cohere.c.
final class Cohere {
    static let shared = Cohere()
    private static let folder = Bundle.main.path(forResource: "Cohere", ofType: nil)
    static var available: Bool { folder.map { FileManager.default.fileExists(atPath: $0 + "/encoder/model.onnx") } ?? false }

    private let queue = DispatchQueue(label: "cohere", qos: .userInitiated)
    private var model: OpaquePointer?
    private var ticket = 0      // chỉ đổi trên luồng chính

    /// Nạp sẵn model để câu đầu tiên không phải chờ.
    func warm() { queue.async { try? self.load() } }

    /// Trả nhớ khi iPhone thiếu bộ nhớ hoặc khi đổi bộ nghe; lần nghe sau tự nạp lại.
    func unload() { queue.async { cohere_close(self.model); self.model = nil } }

    /// Gọi trên luồng chính. Lượt mới thay lượt cũ: nhả tay thì bỏ dở chữ nháp đang chép để chép câu cuối ngay.
    func transcribe(_ pcm: Data, done: @escaping (Result<String, Error>) -> Void) {
        ticket += 1
        let mine = ticket
        cohere_newest(mine)
        queue.async {
            let r = Result { try self.run(pcm, mine) }
            DispatchQueue.main.async { done(r) }
        }
    }

    private static func error(_ why: String) -> NSError {
        NSError(domain: "Cohere", code: 1, userInfo: [NSLocalizedDescriptionKey: why])
    }

    private func load() throws {
        if model != nil { return }
        guard let folder = Self.folder else { throw Self.error("app không có file model") }
        var fast: Int32 = 0, size = MemoryLayout<Int32>.size     // số nhân nhanh của máy
        if sysctlbyname("hw.perflevel0.physicalcpu", &fast, &size, nil, 0) != 0 || fast < 1 { fast = 2 }
        var why = [CChar](repeating: 0, count: 400)
        model = cohere_open(folder, min(fast, 4), &why, why.count)
        if model == nil { throw Self.error(String(cString: why)) }
    }

    private func run(_ pcm: Data, _ mine: Int) throws -> String {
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
        let n = cohere_run(model, mine, samples, count, &out, out.count, &why, why.count)
        if n == -2 { throw Self.error("đã có lượt nghe mới hơn") }
        if n < 0 { throw Self.error(String(cString: why)) }
        return String(cString: out).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
