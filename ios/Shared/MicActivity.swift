import ActivityKit
import AppIntents
import Foundation

extension Notification.Name {
    /// Người dùng bấm Dừng trên Dynamic Island hoặc màn hình khoá.
    static let stopMic = Notification.Name("com.docpdf.stopMic")
}

/// Dữ liệu của live chat trên Dynamic Island. App và phần mở rộng cùng dùng file này, nên không cần App Group
/// (Apple ID miễn phí có thể không được cấp App Group).
@available(iOS 17.0, *)
struct MicAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var phase: String   // listen, think, speak, none
        var line: String    // câu bạn hỏi hoặc câu đang đọc
    }
    var doc: String
    var started: Date
}

/// Nút Dừng. LiveActivityIntent chạy ngay trong tiến trình của app, kể cả khi app ở nền.
@available(iOS 17.0, *)
struct StopMicIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Dừng live chat"
    static var isDiscoverable: Bool { false }

    func perform() async throws -> some IntentResult {
        await MainActor.run { NotificationCenter.default.post(name: .stopMic, object: nil) }
        // App đã bị tắt từ trước thì không còn ai nghe thông báo trên: vẫn dọn đảo.
        for a in Activity<MicAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
        return .result()
    }
}
