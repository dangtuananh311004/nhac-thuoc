import UIKit
import WebKit
let env = ProcessInfo.processInfo.environment
let OUT = env["OUT"] ?? "/tmp/thu.log", ACK = "/tmp/thu.ack"
func ghi(_ s: String) {
    if !FileManager.default.fileExists(atPath: OUT) { FileManager.default.createFile(atPath: OUT, contents: nil) }
    if let h = FileHandle(forWritingAtPath: OUT) { h.seekToEndOfFile(); h.write((s + "\n").data(using: .utf8)!); try? h.close() }
}
// giống WebViewController của app thật: cùng cách dựng khung web
class VC: UIViewController, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    var web: WKWebView!, n = 0
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override func viewDidLoad() {
        super.viewDidLoad()
        let c = WKWebViewConfiguration(); c.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "lam")
        c.allowsInlineMediaPlayback = true
        web = WKWebView(frame: view.bounds, configuration: c)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]; web.isOpaque = false
        web.scrollView.contentInsetAdjustmentBehavior = .never; web.scrollView.bounces = false
        web.navigationDelegate = self; view.addSubview(web)
        let html = try! String(contentsOf: Bundle.main.url(forResource: env["BAN"] ?? "moi", withExtension: "html")!, encoding: .utf8)
        web.loadHTMLString(html, baseURL: URL(string: "https://dangtuananh311004.github.io/nhac-thuoc/pdf-reader/")!)
    }
    func webView(_ w: WKWebView, didFinish _: WKNavigation!) {
        let pdf = try! Data(contentsOf: Bundle.main.url(forResource: "h", withExtension: "pdf")!).base64EncodedString()
        let js = try! String(contentsOf: Bundle.main.url(forResource: "do", withExtension: "js")!, encoding: .utf8)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            w.callAsyncJavaScript(js, arguments: ["d": pdf, "phan": env["PHAN"] ?? "", "ban": env["BAN"] ?? ""], in: nil, in: .page) { r in
                if case .failure(let e) = r { ghi("LOI JS \((e as NSError).userInfo)") }; ghi("HET") }
        }
    }
    func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let s = "\(m.body)"
        if !s.hasPrefix("@") { ghi(s); return replyHandler(1, nil) }
        n += 1; let k = n; ghi("@\(k) " + s.dropFirst())
        func cho(_ i: Int) {
            let a = Int(((try? String(contentsOfFile: ACK, encoding: .utf8)) ?? "0").trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
            if a >= k || i > 300 { return replyHandler(1, nil) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { cho(i + 1) }
        }
        cho(0)
    }
}
class AD: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ a: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds); window!.rootViewController = VC(); window!.makeKeyAndVisible(); return true
    }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AD.self))
