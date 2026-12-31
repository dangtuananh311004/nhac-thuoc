import UIKit
import WebKit

/// Màn chờ lúc mở app: chòm sao chữ P tự vẽ ra, hiện ngay cả khi trang web chưa tải xong.
/// Hình, màu và vị trí khớp với #splash của pdf-reader/index.html. Sửa bên đó thì sửa cả ở đây.
final class SplashView: UIView {
    private static let stars: [(x: CGFloat, y: CGFloat, big: Bool)] = [
        (18, 16, false), (30, 12, true), (44, 18, false), (46, 30, true), (34, 36, false), (20, 32, false), (22, 50, false),
    ]
    private static let box = CGRect(x: 12, y: 8, width: 40, height: 46)
    private static let gap: CGFloat = 14
    private static let shortest: TimeInterval = 1.2     // đủ để chòm sao vẽ xong

    override class var layerClass: AnyClass { CAGradientLayer.self }

    private let shown = Date()
    private let sky = CALayer()     // toạ độ bên trong là toạ độ của hình gốc 40 × 46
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
        title.text = "Đọc PDF"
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
        let points = Self.stars.map { CGPoint(x: $0.x - Self.box.minX, y: $0.y - Self.box.minY) }
        let path = CGMutablePath()
        path.addLines(between: points)

        let line = stroke(path, Self.color(0xFFD166).withAlphaComponent(0.6), 0.9)
        if !still {
            line.add(Self.animation("strokeEnd", 0, 1, begin: now + 0.1, length: 0.9), forKey: nil)
            // vệt sáng chạy dọc chòm sao trong lúc còn chờ
            let run = stroke(path, Self.color(0xFFF3CF), 1.1)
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
        for (i, star) in Self.stars.enumerated() {
            let group = CALayer()
            group.position = points[i]
            sky.addSublayer(group)
            for (radius, color) in [(star.big ? 3.2 : 2, Self.color(0xFFD166).withAlphaComponent(0.25)), (star.big ? 1.6 : 1.1, .white)] as [(CGFloat, UIColor)] {
                let dot = CAShapeLayer()
                dot.path = CGPath(ellipseIn: CGRect(x: -radius, y: -radius, width: radius * 2, height: radius * 2), transform: nil)
                dot.fillColor = color.cgColor
                group.addSublayer(dot)
            }
            if !still {
                let begin = now + 0.05 + 0.14 * Double(i)
                group.add(Self.animation("opacity", 0, 1, begin: begin, length: 0.4), forKey: nil)
                group.add(Self.animation("transform.scale", 0.2, 1, begin: begin, length: 0.4), forKey: nil)
            }
        }
    }

    private func stroke(_ path: CGPath, _ color: UIColor, _ width: CGFloat) -> CAShapeLayer {
        let l = CAShapeLayer()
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
