import Cocoa
import WebKit
import UserNotifications

@MainActor
final class Chatr: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate, NSWindowDelegate {
    private let home = URL(string: "https://app.chatr-app.online/")!
    private let web: WKWebView = {
        let configuration = WKWebViewConfiguration()
        if #available(macOS 14, *) {
            configuration.preferences.inactiveSchedulingPolicy = .none
        }
        return WKWebView(frame: .zero, configuration: configuration)
    }()
    private let window = NSWindow(contentRect: NSMakeRect(0, 0, 1160, 780),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable],
                                  backing: .buffered, defer: false)

    private var locationObserver: NSKeyValueObservation?
    private var unseen = 0
    private let notifications = UNUserNotificationCenter.current()
    private let visitorAlert = "new-visitors"

    private func configureVisitors() {
        let controller = web.configuration.userContentController
        let script = Bundle.main.url(forResource: "visitor-alerts", withExtension: "js")!
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "visitors")
        controller.addUserScript(WKUserScript(source: try! String(contentsOf: script, encoding: .utf8),
            injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        locationObserver = web.observe(\.url, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.clearIfViewed() }
        }
        window.delegate = self
        notifications.delegate = self
        UserDefaults.standard.register(defaults: ["visitorAlertsEnabled": true])
    }

    private func permissionState() async -> String {
        let settings = await notifications.notificationSettings()
        switch settings.authorizationStatus {
        case .denied: return "denied"
        case .notDetermined: return "undetermined"
        case .authorized, .provisional:
            guard UserDefaults.standard.bool(forKey: "visitorAlertsEnabled") else { return "disabled" }
            return settings.alertSetting == .enabled ? "enabled" : "quiet"
        @unknown default: return "denied"
        }
    }

    private var viewingVisitors: Bool {
        window.isKeyWindow && !window.isMiniaturized && web.url?.path == "/app/admin"
    }

    private func clearIfViewed() {
        guard viewingVisitors || web.url?.path == "/login" else { return }
        unseen = 0
        NSApp.dockTile.badgeLabel = nil
        notifications.removeDeliveredNotifications(withIdentifiers: [visitorAlert])
    }

    func windowDidBecomeKey(_ notification: Notification) { clearIfViewed() }
    func windowDidDeminiaturize(_ notification: Notification) { clearIfViewed() }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        let notice = message.body as? [String: String]
        guard message.frameInfo.isMainFrame, origin.protocol == "https", origin.host == home.host,
              origin.port == 0 || origin.port == 443, let command = (message.body as? String) ?? notice?["command"] else {
            replyHandler(nil, "Unsupported notification request")
            return
        }
        Task {
            do {
                switch command {
                case "status": break
                case "enable":
                    if try await notifications.requestAuthorization(options: [.alert, .sound, .badge]) {
                        UserDefaults.standard.set(true, forKey: "visitorAlertsEnabled")
                    }
                case "disable":
                    UserDefaults.standard.set(false, forKey: "visitorAlertsEnabled")
                    unseen = 0
                    NSApp.dockTile.badgeLabel = nil
                    notifications.removeDeliveredNotifications(withIdentifiers: [visitorAlert])
                case "message":
                    guard let id = notice?["id"], !id.isEmpty, id.count <= 128,
                          let guest = notice?["guestId"], guest.count <= 128 else {
                        replyHandler(nil, "Invalid message notification")
                        return
                    }
                    let state = await permissionState()
                    if state == "enabled" || state == "quiet" {
                        try await presentMessage(id: id, guest: guest)
                    }
                    replyHandler(state, nil)
                    return
                case "arrival", "test":
                    let state = await permissionState()
                    if state == "enabled" || state == "quiet" {
                        try await presentVisitorAlert(test: command == "test")
                    }
                    replyHandler(state, nil)
                    return
                default:
                    replyHandler(nil, "Unknown notification command")
                    return
                }
                replyHandler(await permissionState(), nil)
            } catch {
                NSLog("Chatr visitor alert failed: %@", error.localizedDescription)
                replyHandler(nil, "macOS could not update visitor alerts")
            }
        }
    }

    private func presentMessage(id: String, guest: String, test: Bool = false) async throws {
        let content = UNMutableNotificationContent()
        content.title = test ? "Chatr message notification test" : guest.isEmpty ? "New Chatr message" : "New visitor message"
        content.body = test ? "Incoming message alerts are enabled on this Mac." :
            guest.isEmpty ? "Open Chats to read your message." : "Open Live Visitors to reply."
        content.sound = .default
        content.userInfo = ["guestId": guest]
        try await notifications.add(UNNotificationRequest(identifier: "message-" + id, content: content, trigger: nil))
    }

    // Exercise the installed bundle's real notification permission and delivery, without opening a chat.
    private func checkMessageDelivery() async {
        let state = await permissionState()
        print("Mac notification permission:", state)
        guard state == "enabled" || state == "quiet" else { exit(2) }
        let id = UUID().uuidString
        do {
            try await presentMessage(id: id, guest: "", test: true)
            for _ in 0..<20 {
                if await notifications.deliveredNotifications().contains(where: { $0.request.identifier == "message-" + id }) {
                    print("macOS Notification Center delivered the message test")
                    exit(0)
                }
                try await Task.sleep(for: .milliseconds(250))
            }
            print("macOS accepted the test request; delivery was not confirmed")
        } catch { print("Message test failed:", error.localizedDescription) }
        exit(1)
    }

    private func presentVisitorAlert(test: Bool) async throws {
        if !test && !viewingVisitors {
            unseen += 1
            NSApp.dockTile.badgeLabel = unseen > 99 ? "99+" : String(unseen)
        }
        let content = UNMutableNotificationContent()
        content.title = test ? "Chatr test notification" : "New live visitor"
        content.body = test ? "Visitor alerts are enabled on this Mac." : "Open Live Visitors in Chatr."
        content.sound = .default
        let id = test ? "visitor-alert-test" : visitorAlert
        try await notifications.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let content = response.notification.request.content
        if let guest = content.userInfo["guestId"] as? String {
            await showMessage(guest: guest)
        } else {
            await showVisitors()
        }
    }

    private func showMessage(guest: String) {
        var target = URLComponents(url: home.appendingPathComponent(guest.isEmpty ? "app" : "app/admin"),
                                   resolvingAgainstBaseURL: false)!
        if !guest.isEmpty { target.queryItems = [URLQueryItem(name: "guestId", value: guest)] }
        showPage(target.url!)
    }

    @objc private func showVisitors() { showPage(home.appendingPathComponent("app/admin")) }

    private func showPage(_ target: URL) {
        NSApp.unhide(nil)
        window.deminiaturize(nil)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if web.url != target {
            web.load(URLRequest(url: target))
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if CommandLine.arguments.contains("--test-message-notification") {
            notifications.delegate = self
            UserDefaults.standard.register(defaults: ["visitorAlertsEnabled": true])
            Task { await checkMessageDelivery() }
            return
        }
        let bar = NSMenu()
        func menu(_ name: String, _ items: [(String, Selector, String)]) {
            let group = bar.addItem(withTitle: name, action: nil, keyEquivalent: "")
            let submenu = NSMenu(title: name)
            group.submenu = submenu
            for (title, action, key) in items {
                submenu.addItem(withTitle: title, action: action, keyEquivalent: key)
            }
        }
        menu("Chatr", [("Hide Chatr", #selector(NSApplication.hide(_:)), "h"),
                       ("Quit Chatr", #selector(NSApplication.terminate(_:)), "q")])
        menu("File", [("Close Window", #selector(NSWindow.performClose(_:)), "w")])
        menu("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"),
                      ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"),
                      ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        menu("View", [("Live Visitors", #selector(showVisitors), "1"), ("Reload", #selector(reload), "r"), ("Back", #selector(back), "["),
                      ("Forward", #selector(forward), "]")])
        NSApp.mainMenu = bar
        window.title = "Chatr"
        window.minSize = NSSize(width: 400, height: 460)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("Chatr")
        configureVisitors()
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        web.load(URLRequest(url: home))
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }
    @objc func back() { web.goBack() }
    @objc func forward() { web.goForward() }
    @objc func reload() { web.load(URLRequest(url: web.url ?? home)) }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        let internalPage = url.scheme == "https" && url.host == home.host && (url.port ?? 443) == 443
        if action.shouldPerformDownload && ["https", "blob", "data"].contains(url.scheme ?? "") {
            return decisionHandler(.download)
        }
        if internalPage {
            if action.targetFrame != nil { return decisionHandler(.allow) }
            view.load(action.request)
        } else if ["http", "https", "mailto", "tel"].contains(url.scheme ?? ""),
                  action.navigationType == .linkActivated || action.targetFrame == nil {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.url : nil) }
    }

    func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        let alert = NSAlert(error: error)
        alert.messageText = "Couldn’t connect to Chatr"
        alert.addButton(withTitle: "Retry")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { if $0 == .alertFirstButtonReturn { self.reload() } }
    }

    func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        let alert = NSAlert()
        alert.messageText = frame.securityOrigin.host
        alert.informativeText = message
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "OK")
        return await alert.beginSheetModal(for: window) == .alertSecondButtonReturn
    }

    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { reload() }
}

let app = NSApplication.shared
let delegate = Chatr()
app.setActivationPolicy(CommandLine.arguments.contains("--test-message-notification") ? .accessory : .regular)
app.delegate = delegate
app.run()
