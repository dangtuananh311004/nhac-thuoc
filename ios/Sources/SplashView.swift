import UIKit
import WebKit

/// Màn chờ lúc mở app: chòm sao hình trang giấy tự vẽ ra, hiện ngay cả khi trang web chưa tải xong.
/// Hình, màu và vị trí khớp với #splash của pdf-reader/index.html. Sửa bên đó thì sửa cả ở đây.
final class SplashView: UIView {
    /// Sao, theo thứ tự hiện ra: turn × 0,14 giây.
    private static let stars: [(x: CGFloat, y: CGFloat, big: Bool, turn: Double)] = [
        (17, 53, true, 0), (17, 11, false, 2), (37, 11, false, 3), (48, 22, true, 3.6), (37, 22, false, 4.6),
        (25, 32, false, 4.8), (48, 53, false, 5), (25, 42, false, 5.4), (40, 32, false, 5.6), (35, 42, false, 6),
    ]
    /// Nét nối, theo giây bắt đầu và độ dài: viền trang, góc gấp, hai dòng chữ.
    private static let lines: [(points: [(x: CGFloat, y: CGFloat)], begin: Double, length: Double)] = [
        ([(17, 53), (17, 11), (37, 11), (48, 22), (48, 53), (17, 53)], 0.1, 0.9),
        ([(37, 11), (37, 22), (48, 22)], 0.6, 0.3),
        ([(25, 32), (40, 32)], 0.75, 0.25),
        ([(25, 42), (35, 42)], 0.85, 0.25),
    ]
    private static let box = CGRect(x: 11, y: 7, width: 43, height: 50)
    private static let gap: CGFloat = 14
    #if DEBUG
    /// -manCho <giây>: giữ màn chờ lâu hơn để chụp ảnh trên máy giả lập
    private static let shortest = max(1.2, UserDefaults.standard.double(forKey: "manCho"))
    #else
    private static let shortest: TimeInterval = 1.2     // đủ để chòm sao vẽ xong
    #endif

    override class var layerClass: AnyClass { CAGradientLayer.self }

    private let shown = Date()
    private let sky = CALayer()     // toạ độ bên trong là toạ độ của hình gốc trong khung box
    private let texts = UIStackView()
    private var leaving = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        let gradient = layer as! CAGradientLayer
        gradient.type = .radial
        gradient.colors = [0x161A3D, 0x090B1C, 0x05060F].map { Self.color($0).cgColor }
        gradient.locations = [0, 0.55, 1]
        gradient.startPoint = CGPoint(x: 0.5, y: 0.35)
        gradient.endPoint = CGPoint(x: 1.7, y: 1.05)

        sky.bounds = CGRect(origin: .zero, size: Self.box.size)
        sky.anchorPoint = CGPoint(x: 0.5, y: 1)
        layer.addSublayer(sky)
        draw()

        let title = UILabel(), note = UILabel()
        title.text = "PDF"
        title.font = .systemFont(ofSize: 26, weight: .bold)
        title.textColor = .white
        note.text = "Đang mở thư viện…"
        note.font = .systemFont(ofSize: 14)
        note.textColor = Self.color(0xDCE1FF).withAlphaComponent(0.7)
        texts.axis = .vertical
        texts.alignment = .center
        texts.spacing = 6
        texts.addArrangedSubview(title)
        texts.addArrangedSubview(note)
        texts.translatesAutoresizingMaskIntoConstraints = false
        addSubview(texts)
        NSLayoutConstraint.activate([
            texts.centerXAnchor.constraint(equalTo: centerXAnchor),
            texts.topAnchor.constraint(equalTo: centerYAnchor, constant: Self.gap),
        ])
        isAccessibilityElement = true
        accessibilityLabel = "Đang mở thư viện"
    }

    required init?(coder: NSCoder) { fatalError("không dùng storyboard") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let scale = min(bounds.width * 0.46, bounds.height * 0.24, 190) / Self.box.width
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        sky.position = CGPoint(x: bounds.midX, y: bounds.midY - Self.gap)
        sky.transform = CATransform3DMakeScale(scale, scale, 1)
        // lớp vẽ được phóng to nên phải vẽ ở độ phân giải cao hơn cho nét
        for l in sky.sublayers ?? [] {
            for shape in [l] + (l.sublayers ?? []) { shape.contentsScale = traitCollection.displayScale * scale }
        }
        CATransaction.commit()
    }

    /// Trang đã sẵn sàng: đợi chòm sao vẽ xong rồi tan vào bầu trời thư viện.
    func finish() {
        guard !leaving else { return }
        leaving = true
        let wait = max(0, Self.shortest + shown.timeIntervalSinceNow)
        UIView.animate(withDuration: 0.45, delay: wait, options: .curveEaseInOut) {
            self.alpha = 0
            self.transform = CGAffineTransform(scaleX: 1.12, y: 1.12)
        } completion: { _ in self.removeFromSuperview() }
    }

    private func draw() {
        let still = UIAccessibility.isReduceMotionEnabled
        let now = CACurrentMediaTime()
        let place = { (x: CGFloat, y: CGFloat) in CGPoint(x: x - Self.box.minX, y: y - Self.box.minY) }
        for l in Self.lines {
            let line = stroke(l.points.map { place($0.x, $0.y) }, Self.color(0xFFD166).withAlphaComponent(0.6), 0.9)
            if !still { line.add(Self.animation("strokeEnd", 0, 1, begin: now + l.begin, length: l.length), forKey: nil) }
        }
        if !still {
            // vệt sáng chạy dọc viền trang trong lúc còn chờ
            let run = stroke(Self.lines[0].points.map { place($0.x, $0.y) }, Self.color(0xFFF3CF), 1.1)
            run.strokeStart = 0
            run.strokeEnd = 0
            let head = CAKeyframeAnimation(keyPath: "strokeEnd"), tail = CAKeyframeAnimation(keyPath: "strokeStart")
            head.values = [0, 1, 1]
            head.keyTimes = [0, 0.91, 1]
            tail.values = [0, 0, 1]
            tail.keyTimes = [0, 0.09, 1]
            let loop = CAAnimationGroup()
            loop.animations = [head, tail]
            loop.duration = 1.7
            loop.repeatCount = .infinity
            loop.beginTime = now + 1.1
            run.add(loop, forKey: nil)
        }
        for star in Self.stars {
            let group = CALayer()
            group.position = place(star.x, star.y)
            sky.addSublayer(group)
            for (radius, color) in [(star.big ? 3.2 : 2, Self.color(0xFFD166).withAlphaComponent(0.25)), (star.big ? 1.6 : 1.1, .white)] as [(CGFloat, UIColor)] {
                let dot = CAShapeLayer()
                dot.path = CGPath(ellipseIn: CGRect(x: -radius, y: -radius, width: radius * 2, height: radius * 2), transform: nil)
                dot.fillColor = color.cgColor
                group.addSublayer(dot)
            }
            if !still {
                let begin = now + 0.05 + 0.14 * star.turn
                group.add(Self.animation("opacity", 0, 1, begin: begin, length: 0.4), forKey: nil)
                group.add(Self.animation("transform.scale", 0.2, 1, begin: begin, length: 0.4), forKey: nil)
            }
        }
    }

    private func stroke(_ points: [CGPoint], _ color: UIColor, _ width: CGFloat) -> CAShapeLayer {
        let l = CAShapeLayer()
        let path = CGMutablePath()
        path.addLines(between: points)
        l.path = path
        l.fillColor = nil
        l.strokeColor = color.cgColor
        l.lineWidth = width
        l.lineCap = .round
        l.lineJoin = .round
        sky.addSublayer(l)
        return l
    }

    private static func animation(_ key: String, _ from: CGFloat, _ to: CGFloat, begin: CFTimeInterval, length: CFTimeInterval) -> CABasicAnimation {
        let a = CABasicAnimation(keyPath: key)
        a.fromValue = from
        a.toValue = to
        a.beginTime = begin
        a.duration = length
        a.fillMode = .backwards     // trước giờ bắt đầu thì giữ trạng thái đầu
        a.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        return a
    }

    private static func color(_ rgb: Int) -> UIColor {
        UIColor(red: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
}

/// Trang web báo thư viện đã đọc xong: webkit.messageHandlers.splash.postMessage('done')
final class SplashBridge: NSObject, WKScriptMessageHandler {
    var done: () -> Void = {}
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.frameInfo.isMainFrame { done() }
    }
}
