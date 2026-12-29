import UIKit
import WebKit
let env = ProcessInfo.processInfo.environment
func ghi(_ s: String) {
    let p = env["OUT"] ?? "/tmp/thu.log"
    if !FileManager.default.fileExists(atPath: p) { FileManager.default.createFile(atPath: p, contents: nil) }
    if let h = FileHandle(forWritingAtPath: p) { h.seekToEndOfFile(); h.write((s + "\n").data(using: .utf8)!); try? h.close() }
}
class VC: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    var web: WKWebView!
    override func viewDidLoad() {
        super.viewDidLoad()
        let c = WKWebViewConfiguration(); c.userContentController.add(self, name: "ghi")
        web = WKWebView(frame: view.bounds, configuration: c)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.scrollView.contentInsetAdjustmentBehavior = .never; web.scrollView.bounces = false
        web.navigationDelegate = self; view.addSubview(web)
        let html = try! String(contentsOf: Bundle.main.url(forResource: env["BAN"] ?? "moi", withExtension: "html")!, encoding: .utf8)
        web.loadHTMLString(html, baseURL: URL(string: "https://dangtuananh311004.github.io/nhac-thuoc/pdf-reader/")!)
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        let pdf = try! Data(contentsOf: Bundle.main.url(forResource: "h", withExtension: "pdf")!).base64EncodedString()
        let js = try! String(contentsOf: Bundle.main.url(forResource: "do", withExtension: "js")!, encoding: .utf8)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            w.callAsyncJavaScript(js, arguments: ["d": pdf], in: nil, in: .page) { r in ghi("JS \(r)") }
        }
    }
    func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) { ghi("\(m.body)") }
}
class AD: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ a: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds); window!.rootViewController = VC(); window!.makeKeyAndVisible(); return true
    }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AD.self))
