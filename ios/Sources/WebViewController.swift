import ActivityKit
import AuthenticationServices
import UIKit
import WebKit

/// Mở app web Đọc PDF toàn màn hình. App web cập nhật thì bản cài cũng có bản mới, không cần cài lại.
final class WebViewController: UIViewController {
    private static let home = URL(string: "https://dangtuananh311004.github.io/nhac-thuoc/pdf-reader/")!
    private static let host = "dangtuananh311004.github.io"
    private static let authScheme = "docpdf"

    private var webView: WKWebView!
    private let speech = SpeechBridge(allowedHost: WebViewController.host)
    private var authSession: ASWebAuthenticationSession?
    private var downloads: [ObjectIdentifier: URL] = [:]
    private let failure = UIStackView()
    private let failureLabel = UILabel()
    private let splashBridge = SplashBridge()
    private weak var splash: SplashView?
    private var triedCache = false
    private var watchdog: Timer?
    private var crashes: [Date] = []

    var hidesBar = false {
        didSet { if hidesBar != oldValue { UIView.animate(withDuration: 0.25) { self.setNeedsStatusBarAppearanceUpdate() } } }
    }
    override var prefersStatusBarHidden: Bool { hidesBar }
    override var preferredStatusBarUpdateAnimation: UIStatusBarAnimation { .fade }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let bg = UIColor(named: "LaunchBG")
        view.backgroundColor = bg

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let ears = "window.__docpdfIsland = \(Island.supported); window.__docpdfChunk = \(ChunkFormer.available); window.__docpdfTiny = \(TinyASR.available); window.__docpdfCohere = \(Cohere.available); window.__docpdfQwen = \(QwenStore.shared.ready ? "'ready'" : "'none'")"
        config.userContentController.addUserScript(
            WKUserScript(source: ears, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        // Chỉ nạp sẵn bộ nghe mặc định; ChunkFormer và Cohere nặng hơn nhiều nên chỉ nạp khi người dùng chọn.
        if TinyASR.available { TinyASR.shared.warm() } else if ChunkFormer.available { ChunkFormer.shared.warm() }
        if let url = Bundle.main.url(forResource: "speech-shim", withExtension: "js"),
           let js = try? String(contentsOf: url, encoding: .utf8) {
            config.userContentController.addUserScript(
                WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        }
        config.userContentController.add(speech, contentWorld: .page, name: "speech")
        // App tự vẽ màn chờ, nên trang bỏ màn chờ của mình và chỉ báo khi thư viện đã sẵn sàng.
        config.userContentController.addUserScript(
            WKUserScript(source: "window.__docpdfSplash = true", injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        config.userContentController.add(splashBridge, contentWorld: .page, name: "splash")
        splashBridge.done = { [weak self] in self?.splash?.finish() }

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = bg
        webView.scrollView.backgroundColor = bg
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view.addSubview(webView)
        speech.webView = webView
        speech.presenter = self

        buildFailureView()
        QwenStore.shared.attach(to: view) { [weak self] ready, chosen in
            self?.webView.callAsyncJavaScript("window.__qwenReady && window.__qwenReady(ready, chosen)",
                                              arguments: ["ready": ready, "chosen": chosen], in: nil, in: .page, completionHandler: nil)
        }
        loadHome()
    }

    override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        if speech.liveOn { return }   // đang live chat: giữ bộ nghe, dỡ ra là câu đang nói bị mất
        ChunkFormer.shared.unload()
        Cohere.shared.unload()
        Qwen.shared.unload()
        TinyASR.shared.unload()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !UserDefaults.standard.bool(forKey: "skipPermissions") { SpeechBridge.requestPermissions { _, _ in } }
    }

    private func loadHome(cache: URLRequest.CachePolicy = .useProtocolCachePolicy) {
        failure.isHidden = true
        showSplash()
        watch()
        webView.load(URLRequest(url: Self.home, cachePolicy: cache, timeoutInterval: 20))
    }

    private func showSplash() {
        if splash != nil { return }     // đang hiện sẵn, ví dụ khi thử lại bằng bản đã lưu
        let s = SplashView(frame: view.bounds)
        view.addSubview(s)
        splash = s
    }

    /// Quá 25 giây mà trang chưa hiện thì báo rõ, không để màn hình trống.
    private func watch() {
        watchdog?.invalidate()
        watchdog = Timer.scheduledTimer(withTimeInterval: 25, repeats: false) { [weak self] _ in
            guard let self else { return }
            self.showFailure("quá 25 giây, đã tải \(Int(self.webView.estimatedProgress * 100))%")
        }
    }

    private func showFailure(_ detail: String) {
        NSLog("DocPDF lỗi: %@", detail)
        watchdog?.invalidate()
        splash?.removeFromSuperview()
        failureLabel.text = "Không tải được app.\nKiểm tra mạng rồi thử lại.\n\nChi tiết: \(detail)\niOS \(UIDevice.current.systemVersion)"
        failure.isHidden = false
    }

    private func buildFailureView() {
        let label = failureLabel
        label.numberOfLines = 0
        label.textAlignment = .center
        label.textColor = .white
        let button = UIButton(type: .system)
        button.setTitle("Thử lại", for: .normal)
        button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        button.addAction(UIAction { [weak self] _ in self?.triedCache = false; self?.loadHome() }, for: .touchUpInside)
        failure.axis = .vertical
        failure.spacing = 16
        failure.addArrangedSubview(label)
        failure.addArrangedSubview(button)
        failure.isHidden = true
        failure.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(failure)
        NSLayoutConstraint.activate([
            failure.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            failure.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            failure.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
    }

    // MARK: - Đăng nhập Google

    /// Google không cho đăng nhập trong khung web nhúng, nên đăng nhập qua trình duyệt hệ thống.
    /// Google trả kết quả về trang web; trang thấy state bắt đầu bằng "app-" thì chuyển tiếp về docpdf://
    private func signIn(_ url: URL) {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        var items = parts.queryItems ?? []
        let state = items.first { $0.name == "state" }?.value ?? ""
        // Gia hạn ngầm: không tự bật cửa sổ đăng nhập, để app web hiện nút "Đăng nhập lại".
        if items.contains(where: { $0.name == "prompt" && $0.value == "none" }) {
            return returnToPage(fragment: "error=login_required&state=" + state)
        }
        items = items.map { $0.name == "state" ? URLQueryItem(name: "state", value: "app-" + state) : $0 }
        parts.queryItems = items
        guard let start = parts.url else { return }
        let s = ASWebAuthenticationSession(url: start, callbackURLScheme: Self.authScheme) { [weak self] back, _ in
            guard let self else { return }
            self.authSession = nil
            guard let fragment = back.flatMap({ URLComponents(url: $0, resolvingAgainstBaseURL: false)?.percentEncodedFragment }) else { return }
            self.returnToPage(fragment: fragment.replacingOccurrences(of: "state=app-", with: "state="))
        }
        s.presentationContextProvider = self
        authSession = s
        s.start()
    }

    private func returnToPage(fragment: String) {
        webView.callAsyncJavaScript(
            "history.replaceState(null, '', location.pathname + location.search + '#' + f); location.reload()",
            arguments: ["f": fragment], in: nil, in: .page, completionHandler: nil)
    }

    private func share(_ url: URL) {
        let a = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        a.popoverPresentationController?.sourceView = view
        a.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 40, width: 1, height: 1)
        present(a, animated: true)
    }
}

extension WebViewController: ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { view.window ?? ASPresentationAnchor() }
}

extension WebViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { return decisionHandler(.download) }
        guard let url = action.request.url, action.targetFrame?.isMainFrame == true,
              url.scheme != "blob", url.scheme != "about" else { return decisionHandler(.allow) }
        if url.host == Self.host { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        if url.host == "accounts.google.com" { signIn(url) } else { UIApplication.shared.open(url) }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        NSLog("DocPDF đã tải xong trang")
        triedCache = false
        watchdog?.invalidate()
        failure.isHidden = true
        // Trang bản cũ trong bộ nhớ đệm không biết báo, hoặc trang gặp lỗi: màn chờ vẫn tự tắt.
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self, weak old = splash] in
            if let old, old === self?.splash { old.finish() }
        }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "skipPermissions") { UserDefaults.standard.bool(forKey: "thuDao") ? islandTest() : selfTest() }
        #endif
    }

    #if DEBUG
    /// Chạy trên máy giả lập khi đóng gói: trang có hiện không, micro gốc có trả âm thanh về trang không.
    private func selfTest() {
        var wav = ""
        // Câu mẫu cho bộ nghe trong máy: -thuWav <file wav 16 kHz, 16 bit, một kênh, đầu file 44 byte>
        if let p = UserDefaults.standard.string(forKey: "thuWav"), let d = FileManager.default.contents(atPath: p), d.count > 44 {
            wav = d.subdata(in: 44..<d.count).base64EncodedString()
            let pcm = d.subdata(in: 44..<d.count), t0 = Date()
            // Lượt mới thay lượt cũ, nên gọi lượt hai sau khi lượt một xong
            Cohere.shared.transcribe(pcm) {
                self.report(String(format: "Cohere (cả nạp model) %.2f giây: %@", -t0.timeIntervalSinceNow, String(describing: $0)))
                let t = Date()
                Cohere.shared.transcribe(pcm) {
                    self.report(String(format: "Cohere %.2f giây: %@", -t.timeIntervalSinceNow, String(describing: $0)))
                    self.qwenTest(pcm, wav)
                }
            }
            for _ in 0..<2 {
                let t = Date()
                TinyASR.shared.transcribe(d.subdata(in: 44..<d.count), hints: "pump list, drawing") { self.report(String(format: "TinyASR %.2f giây: %@", -t.timeIntervalSinceNow, String(describing: $0))) }
                ChunkFormer.shared.transcribe(d.subdata(in: 44..<d.count)) { self.report(String(format: "ChunkFormer %.2f giây: %@", -t.timeIntervalSinceNow, String(describing: $0))) }
            }
        } else { pageTest(wav) }
    }

    /// -taiQwen YES: tải thật model Qwen về máy giả lập rồi nghe câu mẫu.
    private func qwenTest(_ pcm: Data, _ wav: String) {
        guard UserDefaults.standard.bool(forKey: "taiQwen") else { return pageTest(wav) }
        let t0 = Date()
        QwenStore.shared.start { why in
            self.report(String(format: "tải Qwen %.0f giây: %@", -t0.timeIntervalSinceNow, why ?? "xong"))
            Cohere.shared.unload(); ChunkFormer.shared.unload()
            let t1 = Date()
            Qwen.shared.transcribe(pcm, hints: "pump list, drawing") {
                self.report(String(format: "Qwen (cả nạp model) %.2f giây: %@", -t1.timeIntervalSinceNow, String(describing: $0)))
                let t = Date()
                Qwen.shared.transcribe(pcm, hints: "pump list, drawing") {
                    self.report(String(format: "Qwen %.2f giây: %@", -t.timeIntervalSinceNow, String(describing: $0)))
                    self.pageTest(wav)
                }
            }
        }
    }

    /// -thuDao YES: mở live chat giả, để workflow chuyển sang app khác rồi xem đảo và trang còn chạy không.
    private func islandTest() {
        webView.evaluateJavaScript("""
            window.__dao = { nhip: 0, khung: 0, doc: [], dung: '' };
            (async () => {
              const ngu = ms => new Promise(r => setTimeout(r, ms));
              DocPDFIsland.onstop = m => { __dao.dung = m || 'có'; };
              DocPDFIsland.start('KMDD-P-001.pdf'); DocPDFIsland.state('listen', '');
              const R = pcmRec(); try { await R.ready; __dao.mic = 'mở'; } catch (e) { __dao.mic = 'lỗi ' + e.message; }
              (async () => { while (!__dao.dung) { await ngu(60); if (document.hidden) __dao.nhip++; __dao.giay = R.seconds().toFixed(1); } })();
              (function f() { if (document.hidden) __dao.khung++; if (!__dao.dung) requestAnimationFrame(f); })();
              DocPDFIsland.state('speak', 'Câu này đang đọc dở thì rời app.');
              const t0 = performance.now(), cau = DocPDFSpeak.say('Câu này khá dài, đang đọc dở thì người dùng thoát ra màn hình chính. '.repeat(6), 'vi-VN').then(ok => __dao.doc.push('đọc dở rồi rời app: ' + ok + ' · ' + Math.round(performance.now() - t0) + ' ms'));
              while (!document.hidden) await ngu(100);
              await ngu(9000); DocPDFIsland.state('listen', '');
              await ngu(9000); DocPDFIsland.state('think', 'Van này dùng để làm gì?');
              await ngu(10000); DocPDFIsland.state('speak', 'Đây là van xả của bơm, dùng để xả nước khi bảo trì.');
              __dao.doc.push(await Promise.race([DocPDFSpeak.say('Đây là van xả của bơm.', 'vi-VN'), ngu(15000).then(() => 'quá giờ')]));
            })(); 0
            """)
        report("DAO-SAN")
        let t0 = Date()
        if #available(iOS 17.0, *) {
            Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in
                let ds = Activity<MicAttributes>.activities.map { "\($0.activityState) \($0.content.state.phase) cu=\(String(describing: $0.content.staleDate))" }
                self?.report(String(format: "%.0fs nen=%d live=%@ dao=%@", -t0.timeIntervalSinceNow, UIApplication.shared.applicationState.rawValue, String(self?.speech.liveOn ?? false), ds.joined(separator: "|")))
            }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 48) {   // bung đảo ra để chụp
                self.report("DAO-BUNG")
                self.speech.island.update("speak", "Đây là van xả của bơm, dùng để xả nước khi bảo trì.", alert: true)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 75) {
                self.webView.evaluateJavaScript("JSON.stringify(__dao)") { r, e in
                    self.report(String(format: "sau %.0f giây ở nền: ", -t0.timeIntervalSinceNow) + String(describing: r ?? e))
                    guard #available(iOS 17.0, *) else { return self.report("DAO-XONG") }
                    Task { @MainActor in   // đúng việc nút Dừng trên đảo làm
                        _ = try? await StopMicIntent().perform()
                        try? await Task.sleep(for: .seconds(2))
                        self.webView.evaluateJavaScript("JSON.stringify(__dao)") { r, e in
                            self.report("bấm Dừng: \(String(describing: r ?? e)) · live còn bật: \(self.speech.liveOn)\nDAO-XONG")
                        }
                    }
                }
            }
        }
    }

    private func pageTest(_ wav: String) {
        webView.callAsyncJavaScript("""
            const lines = [], report = t => lines.push(t);
            report('trang đã mở · bộ nghe: ' + Ask.voiceSource());
            for (const [ten, tai] of [['TinyASR', window.DocPDFTiny], ['ChunkFormer', window.DocPDFChunk], ['Cohere', window.DocPDFCohere], ['Qwen', window.DocPDFQwen && DocPDFQwen.ready && DocPDFQwen]]) if (wav && tai) {
              const b = Uint8Array.from(atob(wav), c => c.charCodeAt(0)), pcm = Float32Array.from(new Int16Array(b.buffer), v => v / 32768), t = performance.now();
              report('trang nhờ ' + ten + ' nghe: ' + await tai.transcribe(pcm, 'pump list').catch(e => 'lỗi ' + e.message) + ' · ' + Math.round(performance.now() - t) + ' ms');
            }
            const out = { chu: document.body.innerText.length, nut: !!document.querySelector('#ptt'), thuAm: pcmRec.name, lan: [] };
            for (let i = 0; i < 3; i++) {
              const R = pcmRec();
              try { await R.ready; await new Promise(r => setTimeout(r, 1500)); R.close(); await R.ended; const p = R.snap(); out.lan.push(R.seconds().toFixed(2) + 's đỉnh ' + Math.max(...p.slice(0, 60000)).toFixed(3)); }
              catch (e) { out.lan.push('lỗi ' + e.message); }
            }
            if (window.DocPDFSpeak) {   // live chat: đọc to sau khi vừa thu âm, ngắt giữa chừng, rồi thu âm lại
              const t1 = performance.now(), a = await Promise.race([DocPDFSpeak.say('Xin chào, đây là câu đọc thử của live chat.', 'vi-VN'), new Promise(r => setTimeout(r, 20000, 'quá 20 giây'))]);
              report('đọc to: ' + a + ' · ' + Math.round(performance.now() - t1) + ' ms');
              const t2 = performance.now(), p = DocPDFSpeak.say('Câu này dài và sẽ bị ngắt giữa chừng, nên không được đọc hết.', 'vi-VN');
              await new Promise(r => setTimeout(r, 700)); DocPDFSpeak.stop();
              report('ngắt lời: ' + await p + ' · ' + Math.round(performance.now() - t2) + ' ms');
              const R = pcmRec();
              try { await R.ready; await new Promise(r => setTimeout(r, 1000)); R.close(); await R.ended; report('thu âm lại sau khi đọc: ' + R.seconds().toFixed(2) + 's'); }
              catch (e) { report('thu âm lại sau khi đọc: lỗi ' + e.message); }
              const D = pcmRec({ duplex: true });   // nói chen: micro mở trong lúc đang đọc
              try {
                await D.ready; const t3 = performance.now(), q = await DocPDFSpeak.say('Micro vẫn mở trong lúc đọc câu này.', 'vi-VN');
                const d3 = Math.round(performance.now() - t3); D.close(); await D.ended;
                report('vừa đọc vừa thu: đọc ' + q + ' · ' + d3 + ' ms, thu được ' + D.seconds().toFixed(2) + 's');
              } catch (e) { D.close(); report('vừa đọc vừa thu: lỗi ' + e.message); }
              const E = pcmRec();
              try { await E.ready; await new Promise(r => setTimeout(r, 1000)); E.close(); await E.ended; report('thu âm thường sau đó: ' + E.seconds().toFixed(2) + 's'); }
              catch (e) { report('thu âm thường sau đó: lỗi ' + e.message); }
            }
            report('sau khi tải Qwen · bộ nghe: ' + Ask.voiceSource());
            localStorage.setItem('pdfr:ear', 'co');
            report('chọn Cohere · bộ nghe: ' + Ask.voiceSource());
            return lines.join('\\n') + '\\n' + JSON.stringify(out);
            """, arguments: ["wav": wav], in: nil, in: .page) { self.report(String(describing: $0) + "\nXONG") }
    }

    /// Ghi kết quả ra file trong app để workflow đọc, vì "log show" trên máy giả lập iOS 27 không trả dòng nào.
    private func report(_ line: String) {
        let f = FileManager.default.temporaryDirectory.appendingPathComponent("tutest.txt")
        let old = (try? String(contentsOf: f, encoding: .utf8)) ?? ""
        try? (old + line + "\n").write(to: f, atomically: true, encoding: .utf8)
    }
    #endif

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        NSLog("DocPDF tải lỗi: %@ %ld %@", e.domain, e.code, e.localizedDescription)
        // Do chính app chặn để chuyển sang đăng nhập Google hoặc tải file xuống
        if e.code == NSURLErrorCancelled || (e.domain == "WebKitErrorDomain" && e.code == 102) { return }
        // Mất mạng: thử bản đã lưu trong máy trước khi báo lỗi.
        if !triedCache { triedCache = true; return loadHome(cache: .returnCacheDataDontLoad) }
        showFailure("\(e.domain) \(e.code) \(e.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.code != NSURLErrorCancelled { showFailure("\(e.domain) \(e.code) \(e.localizedDescription)") }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        NSLog("DocPDF: tiến trình trang web bị tắt")
        speech.stopLive(tell: nil)
        crashes = crashes.filter { $0.timeIntervalSinceNow > -60 } + [Date()]
        // Tắt liên tục thì dừng và báo, không tải lại mãi.
        if crashes.count > 2 { return showFailure("trang web bị iPhone tắt \(crashes.count) lần liên tiếp") }
        loadHome()
    }
}

extension WebViewController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent((suggestedFilename as NSString).lastPathComponent)
        downloads[ObjectIdentifier(download)] = url
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) { share(url) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads[ObjectIdentifier(download)] = nil
        let a = UIAlertController(title: "Không lưu được file", message: error.localizedDescription, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Đóng", style: .cancel))
        present(a, animated: true)
    }
}

extension WebViewController: WKUIDelegate {
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == Self.host && frame.isMainFrame && type == .microphone ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, ["https", "http", "mailto"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Huỷ", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
}
