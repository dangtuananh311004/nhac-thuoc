import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct IslandBundle: WidgetBundle {
    var body: some Widget { MicIsland() }
}

private struct Look {
    let color: Color, dark: Color, icon: String, short: String, title: String
    var turn = 0.0   // hành tinh đứng ở đâu trên quỹ đạo: đổi trạng thái là nó chạy sang chỗ mới

    init(_ c: ActivityViewContext<MicAttributes>) {
        // App bị iPhone tắt giữa chừng thì đảo không còn được cập nhật: nói thật là đã dừng.
        if c.isStale { self.init(.gray, .black, "pause.fill", "Dừng", "Đã tạm dừng, chạm để mở app", 130); return }
        switch c.state.phase {
        case "think": self.init(Color(red: 0.73, green: 0.65, blue: 1), Color(red: 0.42, green: 0.33, blue: 0.8), "ellipsis", "Nghĩ", "Đang nghĩ…", 200)
        case "speak": self.init(Color(red: 0.38, green: 0.78, blue: 1), Color(red: 0.16, green: 0.5, blue: 0.85), "speaker.wave.2.fill", "Nói", "Đang trả lời", 335)
        case "none": self.init(Color(red: 0.95, green: 0.45, blue: 0.36), Color(red: 0.5, green: 0.17, blue: 0.13), "questionmark", "Chưa có", "Không có câu trả lời", 130)
        default: self.init(Color(red: 1, green: 0.82, blue: 0.4), Color(red: 0.85, green: 0.6, blue: 0.17), "waveform", "Nghe", "Đang nghe, bạn nói đi", 40)
        }
    }
    private init(_ c: Color, _ d: Color, _ i: String, _ s: String, _ t: String, _ a: Double) { color = c; dark = d; icon = i; short = s; title = t; turn = a }
}

/// Mặt trời và hành tinh bay quanh, cùng kiểu với hệ mặt trời trong app.
private struct Planet: View {
    let look: Look
    let size: CGFloat
    var body: some View {
        let w = size * 1.16, h = size * 0.52, a = look.turn * .pi / 180
        ZStack {
            Ellipse().stroke(look.color.opacity(0.6), lineWidth: max(1, size * 0.045)).frame(width: w, height: h)
            Circle().fill(RadialGradient(colors: [.white, look.color, look.dark], center: UnitPoint(x: 0.42, y: 0.38), startRadius: 0, endRadius: size * 0.36))
                .frame(width: size * 0.56, height: size * 0.56)
                .shadow(color: look.color.opacity(0.9), radius: size * 0.12)
            Circle().fill(.white).frame(width: size * 0.2, height: size * 0.2)
                .offset(x: cos(a) * w / 2, y: sin(a) * h / 2)
        }
        .rotationEffect(.degrees(-16))
        .frame(width: size * 1.3, height: size)
        .accessibilityLabel(look.title)
    }
}

private struct StateIcon: View {
    let look: Look
    var body: some View {
        Image(systemName: look.icon).font(.system(size: 16, weight: .bold)).foregroundStyle(look.color)
            .contentTransition(.symbolEffect(.replace)).accessibilityLabel(look.title)
    }
}

private struct Words: View {
    let context: ActivityViewContext<MicAttributes>
    let look: Look
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(look.title).font(.system(size: 16, weight: .bold)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.8)
            // Câu hỏi và câu trả lời là chuyện riêng: màn hình đang khoá thì iPhone che lại.
            Text(context.state.line.isEmpty ? context.attributes.doc : context.state.line)
                .font(.system(size: 14, weight: .medium)).foregroundStyle(.white.opacity(0.7)).lineLimit(2).privacySensitive()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct StopButton: View {
    var body: some View {
        Button(intent: StopMicIntent()) {
            Label("Dừng", systemImage: "stop.fill").font(.system(size: 15, weight: .bold)).foregroundStyle(.white)
                .padding(.horizontal, 14).frame(height: 40)
                .background(Color(red: 0.9, green: 0.22, blue: 0.3), in: Capsule())
        }
        .buttonStyle(.plain)
    }
}

private struct Clock: View {
    let from: Date
    var body: some View {
        Text(timerInterval: from...from.addingTimeInterval(8 * 3600), countsDown: false)
            .font(.system(size: 16, weight: .semibold)).monospacedDigit().multilineTextAlignment(.trailing).frame(maxWidth: 64)
    }
}

struct MicIsland: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: MicAttributes.self) { context in
            let look = Look(context)
            HStack(spacing: 12) {
                Planet(look: look, size: 40)
                Words(context: context, look: look)
                if !context.isStale { StopButton() }
            }
            .padding(14)
            .activityBackgroundTint(Color(red: 0.05, green: 0.06, blue: 0.16))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let look = Look(context)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Planet(look: look, size: 36).padding(.leading, 4) }
                DynamicIslandExpandedRegion(.trailing) { Clock(from: context.attributes.started).foregroundStyle(look.color).padding(.trailing, 4) }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 12) {
                        Words(context: context, look: look)
                        if !context.isStale { StopButton() }
                    }
                }
            } compactLeading: {
                Planet(look: look, size: 24)
            } compactTrailing: {
                StateIcon(look: look)
            } minimal: {
                Planet(look: look, size: 21)
            }
            .keylineTint(look.color)
        }
    }
}
