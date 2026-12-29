import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    /// iOS đánh thức app khi phần tải model chạy ngầm đã xong.
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        QwenStore.shared.wokenUp(completionHandler)
    }
}

/// iOS 27 cần app dùng vòng đời theo scene.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: scene)
        w.rootViewController = WebViewController()
        w.makeKeyAndVisible()
        window = w
    }
}
