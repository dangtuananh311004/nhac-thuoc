import CryptoKit
import UIKit

/// Tải model Qwen (1,8 GB) về máy một lần, tải tiếp được khi mất mạng hoặc khi app chạy ngầm.
/// Model nằm trong dữ liệu của app nên cài đè bản mới không phải tải lại; xoá app là mất.
final class QwenStore: NSObject, URLSessionDownloadDelegate {
    static let shared = QwenStore()
    static let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("qwen3-asr-1.7b", isDirectory: true)

    private static let remote = "https://huggingface.co/craigandrews/qwen3-asr-1.7b-onnx-int4-merged/resolve/53a0e329002df640ef95e069ac1d21c877bd02d7/"
    private static let files: [(name: String, size: Int64, sha: String)] = [
        ("encoder.int4.onnx", 355_775, "76504307ee4e85f340c52486b7c1914dc4c0011455f00b4f62dd8c375e4df289"),
        ("decoder_gqa.int4.onnx", 594_621, "1d7b7500776d990cd2787fe4c1f0f01491e1d4b9e731c490812b3a67cb2545f1"),
        ("encoder.int4.onnx.data", 196_471_296, "71e87254d564e6efbb19dec6f769cd9dc0b8a845df347610b3e1687fe10fe4b4"),
        ("embed_tokens.bin", 622_329_856, "1489075dbd08fcd6b87bc69c5feca278014d29fa5693bd4aa61e47c1a3a160d4"),
        ("decoder_merged.int4.onnx.data", 981_661_696, "bc56ddffd80fa0e3a0229298444c38f6d03b7a7169000db197df33b0f89d46b8"),
    ]
    private static let total = files.reduce(0) { $0 + $1.size }
    private static let wanted = "qwenDangTai"        // người dùng đã bấm tải, chưa xong

    private static func url(_ name: String) -> URL { folder.appendingPathComponent(name) }
    /// File chỉ mang tên thật sau khi đúng mã băm, nên có đủ file đúng cỡ là dùng được.
    private static func has(_ f: (name: String, size: Int64, sha: String)) -> Bool {
        (try? FileManager.default.attributesOfItem(atPath: url(f.name).path)[.size] as? Int64) == f.size
    }
    var ready: Bool { Qwen.available && Self.files.allSatisfy(Self.has) }

    // Từ đây xuống chỉ dùng trên luồng chính
    private var got: [String: Int64] = [:]
    private var tries: [String: Int] = [:]
    private var checking = Set<String>()
    private var changed: (_ ready: Bool, _ chosen: Bool) -> Void = { _, _ in }
    private var finished: ((String?) -> Void)?
    private var woken: (() -> Void)?
    private let pill = UIButton(type: .system)

    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.background(withIdentifier: "com.docpdf.reader.qwen")
        c.allowsCellularAccess = false
        c.sessionSendsLaunchEvents = true
        return URLSession(configuration: c, delegate: self, delegateQueue: .main)
    }()

    private var running: Bool { UserDefaults.standard.bool(forKey: Self.wanted) }

    /// Gắn dòng báo tiến độ vào màn hình; đang tải dở từ lần mở trước thì tải tiếp.
    func attach(to view: UIView, changed: @escaping (_ ready: Bool, _ chosen: Bool) -> Void) {
        self.changed = changed
        var look = UIButton.Configuration.filled()
        look.cornerStyle = .capsule
        look.baseBackgroundColor = UIColor(white: 0.12, alpha: 0.92)
        look.baseForegroundColor = .white
        look.contentInsets = .init(top: 7, leading: 14, bottom: 7, trailing: 14)
        pill.configuration = look
        pill.isHidden = true
        pill.translatesAutoresizingMaskIntoConstraints = false
        pill.addAction(UIAction { [weak self] _ in self?.askStop() }, for: .touchUpInside)
        view.addSubview(pill)
        NSLayoutConstraint.activate([
            pill.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 4),
            pill.centerXAnchor.constraint(equalTo: view.centerXAnchor),
        ])
        if running { start() }
    }

    func wokenUp(_ done: @escaping () -> Void) { woken = done; _ = session }

    // MARK: - Hỏi người dùng

    private weak var presenter: UIViewController?

    private func alert(_ title: String, _ message: String, _ action: String? = nil, danger: Bool = false, _ run: @escaping () -> Void = {}) {
        let a = UIAlertController(title: title, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: action == nil ? "Đóng" : "Thôi", style: .cancel))
        if let action { a.addAction(UIAlertAction(title: action, style: danger ? .destructive : .default) { _ in run() }) }
        (presenter ?? pill.window?.rootViewController)?.present(a, animated: true)
    }

    func ask(from vc: UIViewController?) {
        presenter = vc
        if ready { return changed(true, true) }
        if running { return alert("Đang tải Qwen", "Xong thì app tự chuyển sang Qwen. Cần có Wi-Fi.") }
        let missing = Self.files.filter { !Self.has($0) }.reduce(Int64(0)) { $0 + $1.size }
        let free = (try? URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?
            .volumeAvailableCapacityForImportantUsage ?? Int64.max
        guard free > missing + 500_000_000 else {
            return alert("Không đủ chỗ trống", String(format: "Qwen cần khoảng %.1f GB, iPhone còn %.1f GB.", Double(missing + 500_000_000) / 1e9, Double(free) / 1e9))
        }
        alert("Tải bộ nghe Qwen 1.7B?", String(format: "Cần tải %.1f GB qua Wi-Fi, chỉ một lần. Bạn vẫn dùng app bình thường trong lúc tải.", Double(missing) / 1e9), "Tải") { self.start() }
    }

    func askRemove(from vc: UIViewController?) {
        presenter = vc
        alert("Xoá Qwen khỏi máy?", "Lấy lại 1,8 GB. Muốn dùng lại thì phải tải lại.", "Xoá", danger: true) {
            Qwen.shared.unload { self.clear(); self.changed(false, false) }
        }
    }

    private func askStop() {
        alert("Dừng tải Qwen?", "Phần đang tải dở sẽ bị xoá.", "Dừng tải", danger: true) { self.stop("đã dừng") }
    }

    // MARK: - Tải

    func start(_ done: ((String?) -> Void)? = nil) {
        if let done { finished = done }
        guard !ready else { return complete() }
        UserDefaults.standard.set(true, forKey: Self.wanted)
        do {
            try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
            var folder = Self.folder, v = URLResourceValues()
            v.isExcludedFromBackup = true       // đừng đưa 1,8 GB lên iCloud
            try folder.setResourceValues(v)
        } catch { return stop(error.localizedDescription) }
        session.getAllTasks { tasks in
            DispatchQueue.main.async {
                guard self.running else { return }
                let going = Set(tasks.filter { $0.state == .running || $0.state == .suspended }.compactMap(\.taskDescription))
                for f in Self.files where !Self.has(f) && !going.contains(f.name) && !self.checking.contains(f.name) { self.fetch(f.name) }
                self.paint()
            }
        }
    }

    private func fetch(_ name: String, resume: Data? = nil) {
        let task = resume.map { session.downloadTask(withResumeData: $0) } ?? session.downloadTask(with: URL(string: Self.remote + name)!)
        task.taskDescription = name
        task.resume()
    }

    func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didWriteData: Int64, totalBytesWritten n: Int64, totalBytesExpectedToWrite: Int64) {
        guard let name = t.taskDescription else { return }
        got[name] = n
        paint()
    }

    func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didFinishDownloadingTo tmp: URL) {
        guard running, let f = Self.files.first(where: { $0.name == t.taskDescription }) else { return }
        let part = Self.url(f.name + ".part")
        try? FileManager.default.removeItem(at: part)
        // iOS xoá file tạm ngay khi hàm này xong, nên phải chuyển chỗ trước
        guard (t.response as? HTTPURLResponse)?.statusCode ?? 0 < 300, (try? FileManager.default.moveItem(at: tmp, to: part)) != nil else {
            return again(f.name, "máy chủ trả lỗi \((t.response as? HTTPURLResponse)?.statusCode ?? 0)")
        }
        checking.insert(f.name)
        DispatchQueue.global(qos: .utility).async {
            let good = Self.hash(part) == f.sha
            DispatchQueue.main.async {
                self.checking.remove(f.name)
                guard self.running else { try? FileManager.default.removeItem(at: part); return }
                try? FileManager.default.removeItem(at: Self.url(f.name))
                guard good, (try? FileManager.default.moveItem(at: part, to: Self.url(f.name))) != nil else {
                    try? FileManager.default.removeItem(at: part)
                    return self.again(f.name, "file tải về bị hỏng")
                }
                if self.ready { self.complete() } else { self.paint() }
            }
        }
    }

    func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard running, let error = error as NSError?, let name = task.taskDescription else { return }
        again(name, error.localizedDescription, resume: error.userInfo[NSURLSessionDownloadTaskResumeData] as? Data)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) { woken?(); woken = nil }

    private func again(_ name: String, _ why: String, resume: Data? = nil) {
        tries[name, default: 0] += 1
        guard tries[name]! <= 5 else { return stop(why) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if self.running { self.fetch(name, resume: resume) } }
    }

    private static func hash(_ url: URL) -> String {
        guard let f = try? FileHandle(forReadingFrom: url) else { return "" }
        defer { try? f.close() }
        var h = SHA256()
        while autoreleasepool(invoking: {
            guard let d = try? f.read(upToCount: 4 << 20), !d.isEmpty else { return false }
            h.update(data: d)
            return true
        }) {}
        return h.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private func paint() {
        guard running else { return pill.isHidden = true }
        let n = Self.files.reduce(Int64(0)) { $0 + (Self.has($1) || checking.contains($1.name) ? $1.size : min(got[$1.name] ?? 0, $1.size)) }
        let title = n >= Self.total ? "Đang kiểm tra Qwen…" : "Đang tải Qwen \(n * 100 / Self.total)%" + (n == 0 ? " · cần Wi-Fi" : "")
        if pill.configuration?.title != title { pill.configuration?.title = title }
        pill.isHidden = false
    }

    private func complete() {
        UserDefaults.standard.removeObject(forKey: Self.wanted)
        tries = [:]; got = [:]
        paint()
        changed(true, true)
        finished?(nil); finished = nil
    }

    private func stop(_ why: String) {
        UserDefaults.standard.removeObject(forKey: Self.wanted)
        session.getAllTasks { $0.forEach { $0.cancel() } }
        clear()
        paint()
        if why != "đã dừng" { alert("Chưa tải được Qwen", why + ". Bạn chọn Qwen lần nữa để tải lại.") }
        finished?(why); finished = nil
    }

    private func clear() {
        tries = [:]; got = [:]
        try? FileManager.default.removeItem(at: Self.folder)
    }
}
